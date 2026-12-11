"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const handler = require("../api/national-aurora.js");
const T = handler._test;

const html = fs.readFileSync(path.join(__dirname, "..", "public", "national-tools", "aurora", "index.html"), "utf8");
const now = Date.parse("2026-12-11T12:00:00Z");
const iso = (ms) => new Date(now + ms).toISOString().replace("T", " ").replace(/\.\d+Z$/, "");

const kpForecast = [
  ["time_tag", "kp", "observed", "noaa_scale"],
  [iso(-3 * 3600000), "2.67", "observed", null],
  [iso(3 * 3600000), "3.33", "predicted", null],
  [iso(20 * 3600000), "4.00", "predicted", null],
  [iso(50 * 3600000), "5.67", "predicted", "G1"],
];
const kpCurrent = [
  ["time_tag", "Kp", "a_running", "station_count"],
  [iso(-2 * 3600000), "2.67", "12", "8"],
];

test("visitors see NOAA's national picture before choosing a location", () => {
  const result = html.indexOf('<div id="result" class="result" hidden>');
  const national = html.indexOf('id="national-now"');
  const oval = html.indexOf('class="aurora-oval-panel"');
  assert.ok(result > 0 && national > 0 && oval > 0);
  assert.ok(national < result, "national reading sits outside the hidden local result");
  assert.ok(oval < result, "NOAA auroral oval map sits outside the hidden local result");
  assert.match(html, /<img id="national-oval-img" src="https:\/\/services\.swpc\.noaa\.gov\/images\/aurora-forecast-northern-hemisphere\.jpg"/);
  assert.match(html, /fetch\("\/api\/national-aurora\?scope=national"\)/);
  assert.match(html, /Kp is country-wide context, not a local forecast/);
});

test("a new local search clears the previous place's overhead reading", () => {
  const reset = html.match(/function resetResult\(\)\{[\s\S]*?\n \}/);
  assert.ok(reset);
  assert.match(reset[0], /resetOvalLocal\(\)/);
});

test("national summary reports fresh Kp context without a local verdict", () => {
  const s = T.nationalSummary(kpForecast, kpCurrent, now);
  assert.equal(s.current_kp, 2.67);
  assert.equal(s.peak_24h_kp, 4);
  assert.equal(s.peak_72h_kp, 5.67);
  assert.equal(s.storm_scale_72h, "G1");
  assert.match(s.headline, /G1/);
  assert.equal("verdict" in s, false);
});

test("stale observed Kp is withheld and missing feeds stay null", () => {
  const stale = [["time_tag", "Kp"], [iso(-7 * 3600000), "6.00"]];
  assert.equal(T.nationalSummary(kpForecast, stale, now).current_kp, null);
  const empty = T.nationalSummary(null, null, now);
  assert.equal(empty.current_kp, null);
  assert.equal(empty.peak_24h_kp, null);
  assert.equal(empty.headline, null);
});

test("storm scale follows NOAA's Kp to G mapping", () => {
  assert.equal(T.stormScale(4.67), null);
  assert.equal(T.stormScale(5), "G1");
  assert.equal(T.stormScale(6.33), "G2");
  assert.equal(T.stormScale(9), "G5");
  assert.equal(T.stormScale(null), null);
});

test("national scope needs no coordinates", async () => {
  const realFetch = global.fetch;
  global.fetch = async (url) => ({
    ok: true,
    json: async () => (String(url).includes("forecast") ? kpForecast : kpCurrent),
  });
  try {
    const res = { headers: {}, code: 0, body: null,
      setHeader(k, v) { this.headers[k] = v; },
      status(c) { this.code = c; return this; },
      json(b) { this.body = b; return this; } };
    await handler({ method: "GET", query: { scope: "national" } }, res);
    assert.equal(res.code, 200);
    assert.equal(res.body.scope, "national");
    assert.equal(res.headers["X-Robots-Tag"], "noindex, nofollow");
    assert.equal("verdict" in res.body, false);
    assert.ok("peak_24h_kp" in res.body.geomagnetic);
  } finally {
    global.fetch = realFetch;
  }
});

function nationalHarness() {
  const vm = require("node:vm");
  const start = html.indexOf("// A national reading older than 20 minutes");
  const end = html.indexOf(" loadNational();setInterval(loadNational");
  assert.ok(start > 0 && end > start);
  const els = {};
  const el = (id) => (els[id] ||= { id, textContent: "", innerHTML: "" });
  let clock = now;
  let respond = null;
  const ctx = {
    document: { getElementById: el },
    N: { fmtDate: (v) => v },
    fetch: async () => respond(),
    Date: class extends Date { static now() { return clock; } },
  };
  vm.createContext(ctx);
  vm.runInContext(html.slice(start, end) + "\nthis.loadNational=loadNational;this.expireNational=expireNational;", ctx);
  return {
    els, ctx,
    setClock: (t) => { clock = t; },
    ok: (kp) => { respond = async () => ({ ok: true, json: async () => ({ retrieved_at: new Date(clock).toISOString(), geomagnetic: { current_kp: kp, peak_24h_kp: kp, peak_72h_kp: kp, headline: "h" } }) }); },
    fail: () => { respond = async () => { throw new Error("network"); }; },
  };
}

test("a failed refresh withdraws the previous national Kp readings", async () => {
  const h = nationalHarness();
  h.ok(6.33);
  await h.ctx.loadNational();
  assert.equal(h.els["nat-kp-now"].textContent, "6.33");
  h.fail();
  await h.ctx.loadNational();
  for (const id of ["nat-kp-now", "nat-kp-24", "nat-kp-72"]) assert.equal(h.els[id].textContent, "Unavailable");
  assert.match(h.els["national-headline"].textContent, /unavailable/);
});

test("national Kp readings expire after 20 minutes without a fresh refresh", async () => {
  const h = nationalHarness();
  h.ok(5);
  await h.ctx.loadNational();
  h.setClock(now + 19 * 60000);
  h.ctx.expireNational();
  assert.equal(h.els["nat-kp-24"].textContent, "5");
  h.setClock(now + 21 * 60000);
  h.ctx.expireNational();
  assert.equal(h.els["nat-kp-24"].textContent, "Unavailable");
});
