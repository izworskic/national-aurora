const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../api/national-aurora.js")._test;

const html = fs.readFileSync(path.join(__dirname, "..", "public", "national-tools", "aurora", "index.html"), "utf8");

test("national aurora page owns the national canonical and decision endpoint", () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/chrisizworski\.com\/national-tools\/aurora\/">/);
  assert.match(html, /\/api\/national-aurora/);
  assert.match(html, /aurora/i);
});

test("moon request remains deterministic and source-specific", () => {
  const result = T.moonUrl(43.594, -83.89, "America/Detroit", new Date("2026-09-03T12:00:00Z"));
  const url = new URL(result.url);
  assert.equal(url.hostname, "aa.usno.navy.mil");
  assert.equal(result.date, "2026-09-03");
  assert.match(url.searchParams.get("coords"), /^43\.594,-83\.890$/);
});

test("no near-term darkness produces an explicit daylight state instead of a visibility promise", () => {
  const result = T.verdict({ ovation: 25, peakKp: 7, nights: [], bestWindow: null });
  assert.equal(result.level, "daylight");
  assert.match(result.label, /No darkness/i);
  assert.equal(result.confidence, "high");
});

test("national aurora module exposes only bounded decision helpers to tests", () => {
  for (const key of ["moonUrl", "nightCandidates", "reasons", "verdict"]) {
    assert.equal(typeof T[key], "function", key);
  }
});

test("missing weather is not daylight or a confirmed viewing window",()=>{
  assert.equal(T.verdict({ovation:30,peakKp:7,nights:[],bestWindow:null,darknessKnown:false}).level,"unavailable");
  assert.equal(T.verdict({ovation:30,peakKp:7,nights:[{}],bestWindow:null}).level,"watch");
  assert.equal(T.verdict({ovation:null,peakKp:null,nights:[{}],bestWindow:{average_cloud_percent:0}}).level,"unavailable");
  assert.equal(T.verdict({ovation:30,peakKp:7,nights:[{}],bestWindow:{average_cloud_percent:100}}).level,"cloudy");
  assert.equal(T.verdict({ovation:0,peakKp:2,nights:[{}],bestWindow:{average_cloud_percent:0}}).level,"low");
  assert.match(T.verdict({ovation:30,peakKp:7,nights:[{}],bestWindow:{average_cloud_percent:0}}).detail,/signal may change/);
});
test("national first screen offers regional links without automatic location access",()=>{
  assert.match(html,/Northern Lights Tonight Near Me/);
  assert.match(html,/aria-label="Quick state forecasts"/);
  assert.match(html,/function expireResult/);
});
