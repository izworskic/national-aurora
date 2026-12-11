const {
  parseCurrentKp,
  parseKpForecast,
  parseMoon,
  parseOvation,
  parseSkyCover,
  skyCoverAt,
} = require("../lib/aurora");
const {
  bestCloudWindow,
  finite,
  localDateKey,
  sourceMeta,
  utcOffsetHours,
} = require("@izworskic/national-outdoor-core");

const SWPC = Object.freeze({
  kpForecast: "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json",
  kpCurrent: "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json",
  ovation: "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json",
});
const UA = "ChrisIzworskiNationalAurora/2.0 (+https://chrisizworski.com/national-tools/aurora/)";

async function json(url) {
  const r = await fetch(url, {
    headers: { accept: "application/geo+json, application/json", "user-agent": UA },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`${new URL(url).hostname} returned ${r.status}`);
  return r.json();
}
async function nwsFor(lat, lon) {
  const points = await json(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}`);
  const gridUrl = points?.properties?.forecastGridData;
  const hourlyUrl = points?.properties?.forecastHourly;
  if (!gridUrl || !hourlyUrl) throw new Error("NWS point has no forecast endpoints");
  const [grid, hourly] = await Promise.all([json(gridUrl), json(hourlyUrl)]);
  return { points, grid, hourly };
}
function nightCandidates(hourly, skyCover, now = Date.now()) {
  return (hourly?.properties?.periods || [])
    .filter((p) => {
      const t = Date.parse(p.startTime);
      return Number.isFinite(t) && t >= now - 3600000 && t <= now + 30 * 3600000 && p.isDaytime === false;
    })
    .map((p) => ({
      time: p.startTime,
      temperature_f: p.temperature,
      cloud_percent: skyCoverAt(skyCover, p.startTime),
      short_forecast: p.shortForecast || null,
    }));
}
function moonUrl(lat, lon, timeZone, now = new Date()) {
  const date = localDateKey(now, timeZone || "UTC");
  const offset = utcOffsetHours(now, timeZone || "UTC");
  return {
    date,
    url: `https://aa.usno.navy.mil/api/rstt/oneday?date=${date}&coords=${lat.toFixed(3)},${lon.toFixed(3)}&tz=${offset}&dst=false&id=CIzw`,
  };
}
function verdict({ ovation, peakKp, nights, bestWindow, darknessKnown = true }) {
  const bounded=(v,min,max)=>typeof v==="number"&&Number.isFinite(v)&&v>=min&&v<=max?v:null;
  const signal=bounded(ovation,0,100),kp=bounded(peakKp,0,9),cloud=bounded(bestWindow?.average_cloud_percent,0,100);
  const result=(level,label,detail,confidence="medium")=>({level,label,detail,confidence});
  if(!nights.length)return darknessKnown
    ?result("daylight","No darkness in the near-term window","The forecast has no dark viewing period in the next 30 hours.","high")
    :result("unavailable","Local darkness unavailable","The local forecast is missing or expired. Check NOAA and local weather before making plans.","low");
  if(signal===null&&kp===null)return result("unavailable","Aurora signal unavailable","No usable NOAA signal or Kp outlook is available.","low");
  const elevated=(signal!==null&&signal>=5)||(kp!==null&&kp>=6);
  if(!elevated)return result("low","Low viewing potential","Available space-weather signals are limited; a clearer dark-weather window alone is not an aurora forecast.");
  if(cloud===null)return result("watch","Aurora activity worth monitoring; sky unknown","The NOAA signal or outlook is elevated, but a usable local dark-weather window has not been established.","low");
  if(cloud>=85)return result("cloudy","Clouds are the limiting factor","The best nearby dark-weather window is cloud-heavy. Do not assume the aurora will be visible.");
  if(signal!==null&&signal>=10)return result("strong","Strong short-term aurora signal","NOAA's nowcast is elevated. A separate dark-weather window is shown below; the signal may change before it starts.");
  return result("watch","Aurora activity worth monitoring","Monitor NOAA's short-term signal and local weather. The dark-weather window is not a predicted aurora viewing time.");
}
function reasons({ signal, peakKp, bestWindow, moon }) {
  const out = [];
  if (signal != null) out.push({
    label: "Aurora signal",
    value: signal >= 10 ? "Elevated now" : signal >= 5 ? "Watchable" : "Limited",
    detail: `OVATION grid value ${Math.round(signal)}. This is a modeled signal, not a sighting probability.`,
  });
  if (bestWindow) out.push({
    label: "Sky",
    value: `${bestWindow.average_cloud_percent}% average cloud`,
    detail: "Best three-hour dark-weather window in the next 30 hours from the NWS sky-cover forecast.",
  });
  if (peakKp != null) out.push({
    label: "Geomagnetic outlook",
    value: `Peak Kp ${peakKp}`,
    detail: "Broad 24-hour space-weather context; Kp is not a local visibility forecast.",
  });
  if (moon?.illumination_percent != null) out.push({
    label: "Moon",
    value: `${Math.round(moon.illumination_percent)}% illuminated`,
    detail: moon.phase || "Moonlight is supporting context and can reduce contrast.",
  });
  return out.slice(0, 4);
}

const MAX_KP_OBS_AGE_MS = 6 * 3600000;
const MAX_OVATION_AGE_MS = 2 * 3600000;
const MAX_NWS_SKY_AGE_MS = 12 * 3600000;
function sourceTimeFresh(value, maxAgeMs, now = Date.now(), futureToleranceMs = 600000) {
  const stamp = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(stamp) && stamp >= now - maxAgeMs && stamp <= now + futureToleranceMs;
}
function ovationFresh(value, now = Date.now()) {
  return Boolean(value && sourceTimeFresh(value.observation_time, MAX_OVATION_AGE_MS, now) &&
    sourceTimeFresh(value.forecast_time, MAX_OVATION_AGE_MS, now, 2 * 3600000));
}

// National context for visitors who have not chosen a location yet. Kp is
// country-wide geomagnetic context only: no local verdict is derived from it.
function stormScale(kp) {
  if (typeof kp !== "number" || !Number.isFinite(kp) || kp < 5) return null;
  return `G${Math.min(5, Math.floor(kp) - 4)}`;
}
function nationalHeadline(kp) {
  if (typeof kp !== "number" || !Number.isFinite(kp)) return null;
  if (kp >= 5) return `Geomagnetic storm level ${stormScale(kp)} is forecast.`;
  if (kp >= 4) return "Geomagnetic activity is forecast to be active, below storm level.";
  return "Geomagnetic activity is forecast to stay quiet to unsettled.";
}
function nationalSummary(kpForecastPayload, kpCurrentPayload, now = Date.now()) {
  const forecast = kpForecastPayload ? parseKpForecast(kpForecastPayload, now) : { peak_24h: null, peak_24h_at: null, peak_72h: null, peak_72h_at: null };
  const currentRaw = kpCurrentPayload ? parseCurrentKp(kpCurrentPayload) : null;
  const current = sourceTimeFresh(currentRaw?.observed_at, MAX_KP_OBS_AGE_MS, now) ? currentRaw : null;
  const peak = forecast.peak_72h ?? forecast.peak_24h;
  return {
    current_kp: current?.kp ?? null,
    current_observed_at: current?.observed_at ?? null,
    peak_24h_kp: forecast.peak_24h,
    peak_24h_at: forecast.peak_24h_at,
    peak_72h_kp: forecast.peak_72h ?? null,
    peak_72h_at: forecast.peak_72h_at ?? null,
    storm_scale_72h: stormScale(peak),
    headline: nationalHeadline(peak),
  };
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=900");

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (req.query?.scope === "national") {
    const [kpF, kpC] = await Promise.allSettled([json(SWPC.kpForecast), json(SWPC.kpCurrent)]);
    const geomagnetic = nationalSummary(
      kpF.status === "fulfilled" ? kpF.value : null,
      kpC.status === "fulfilled" ? kpC.value : null,
    );
    return res.status(200).json({
      retrieved_at: new Date().toISOString(),
      scope: "national",
      degraded: kpF.status === "rejected" || geomagnetic.current_kp == null,
      geomagnetic,
      notes: {
        kp: "Kp describes broad geomagnetic activity across the country. It is context, not a local visibility forecast.",
      },
      sources: [
        sourceMeta({
          name: "NOAA Space Weather Prediction Center: Kp",
          url: "https://www.swpc.noaa.gov/products/planetary-k-index",
          updatedAt: geomagnetic.current_observed_at || geomagnetic.peak_24h_at || null,
          staleAfterMinutes: 180,
          available: kpF.status === "fulfilled" || kpC.status === "fulfilled",
          status: "geomagnetic context",
        }),
      ],
    });
  }
  const lat = finite(req.query?.lat, -90, 90), lon = finite(req.query?.lon, -180, 180);
  if (lat == null || lon == null) return res.status(400).json({ error: "Valid latitude and longitude are required" });

  const first = await Promise.allSettled([
    json(SWPC.kpForecast),
    json(SWPC.kpCurrent),
    json(SWPC.ovation),
    nwsFor(lat, lon),
  ]);
  const [kpF, kpC, ov, nws] = first;

  const forecast = kpF.status === "fulfilled"
    ? parseKpForecast(kpF.value)
    : { peak_24h: null, peak_24h_at: null, periods: [] };
  const currentRaw = kpC.status === "fulfilled" ? parseCurrentKp(kpC.value) : null;
  const current = sourceTimeFresh(currentRaw?.observed_at, MAX_KP_OBS_AGE_MS) ? currentRaw : null;
  const ovationRaw = ov.status === "fulfilled" ? parseOvation(ov.value) : null;
  const parsedOv = ovationFresh(ovationRaw) ? ovationRaw : null;
  const ovationValue = parsedOv ? parsedOv.valueAt(lat, lon) : null;

  let sky = { updated_at: null, periods: [] };
  let nights = [];
  let timeZone = "UTC";
  if (nws.status === "fulfilled") {
    sky = parseSkyCover(nws.value.grid);
    if (!sourceTimeFresh(sky.updated_at, MAX_NWS_SKY_AGE_MS)) sky = { updated_at: sky.updated_at, periods: [] };
    nights = nightCandidates(nws.value.hourly, sky);
    timeZone = nws.value.points?.properties?.timeZone || "UTC";
  }
  const skyFresh = sourceTimeFresh(sky.updated_at, MAX_NWS_SKY_AGE_MS);
  const bestWindow = bestCloudWindow(nights, 3);

  let moon = null;
  let moonAvailable = false;
  try {
    const moonRequest = moonUrl(lat, lon, timeZone);
    const payload = await json(moonRequest.url);
    moon = parseMoon(payload, moonRequest.date);
    moonAvailable = Boolean(moon);
  } catch {}

  const resultVerdict = verdict({
    ovation: ovationValue,
    peakKp: forecast.peak_24h,
    nights,
    bestWindow,
    darknessKnown: skyFresh && nights.length>0 || (skyFresh && Array.isArray(nws.value?.hourly?.properties?.periods) && nws.value.hourly.properties.periods.filter(p=>{const dt=Date.parse(p?.startTime);return Number.isFinite(dt)&&dt>=Date.now()&&dt<=Date.now()+30*3600000&&typeof p.isDaytime==="boolean";}).length>=29),
  });
  const retrievedAt = new Date().toISOString();

  return res.status(200).json({
    retrieved_at: retrievedAt,
    degraded: first.some((x) => x.status === "rejected") || !current || !parsedOv || !skyFresh,
    source_freshness: { kp_observed_fresh: Boolean(current), ovation_fresh: Boolean(parsedOv), nws_sky_fresh: skyFresh },
    location: {
      latitude: lat,
      longitude: lon,
      nearbyState: nws.status === "fulfilled" ? nws.value.points?.properties?.relativeLocation?.properties?.state || null : null,
      timeZone,
    },
    verdict: resultVerdict,
    reasons: reasons({
      signal: ovationValue,
      peakKp: forecast.peak_24h,
      bestWindow,
      moon,
    }),
    local_signal: {
      ovation_value: ovationValue,
      ovation_forecast_at: parsedOv?.forecast_time ? new Date(parsedOv.forecast_time).toISOString() : null,
      best_dark_window: bestWindow,
      night_hours: nights.slice(0, 18),
    },
    geomagnetic: {
      current_kp: current?.kp ?? null,
      current_observed_at: current?.observed_at ?? null,
      peak_24h_kp: forecast.peak_24h,
      peak_24h_at: forecast.peak_24h_at,
    },
    sky_cover_updated_at: sky.updated_at,
    moon,
    notes: {
      ovation: "OVATION is NOAA's 30–90 minute modeled aurora signal. The grid value is not a percent chance of seeing aurora.",
      kp: "Kp describes broad geomagnetic activity and is context, not a local visibility probability.",
      visibility: "Clouds, darkness, moonlight, light pollution and horizon quality can prevent a sighting even when space-weather signals are elevated.",
      best_window: "The best window ranks NWS cloud cover only among dark hours; it does not assume the current aurora signal will persist for the whole window.",
    },
    sources: [
      sourceMeta({
        name: "NOAA Space Weather Prediction Center — OVATION",
        url: "https://www.swpc.noaa.gov/products/aurora-30-minute-forecast",
        updatedAt: parsedOv?.forecast_time ? new Date(parsedOv.forecast_time).toISOString() : null,
        staleAfterMinutes: 120,
        available: Boolean(parsedOv),
        status: "short-term modeled aurora signal",
      }),
      sourceMeta({
        name: "NOAA Space Weather Prediction Center — Kp",
        url: "https://www.swpc.noaa.gov/products/planetary-k-index",
        updatedAt: current?.observed_at || forecast.peak_24h_at || null,
        staleAfterMinutes: 180,
        available: kpF.status === "fulfilled" || kpC.status === "fulfilled",
        status: "geomagnetic context",
      }),
      sourceMeta({
        name: "National Weather Service forecast API",
        url: "https://www.weather.gov/documentation/services-web-API",
        updatedAt: sky.updated_at,
        staleAfterMinutes: 720,
        available: skyFresh,
        status: "local cloud and darkness context",
      }),
      sourceMeta({
        name: "U.S. Naval Observatory Astronomical Applications Department",
        url: "https://aa.usno.navy.mil/data/api",
        updatedAt: moon?.date || null,
        available: moonAvailable,
        status: "moon context",
      }),
    ],
  });
};

module.exports._test = { moonUrl, nightCandidates, reasons, verdict, sourceTimeFresh, ovationFresh, nationalSummary, stormScale };
