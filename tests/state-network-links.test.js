const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const html = fs.readFileSync('public/national-tools/aurora/index.html', 'utf8');

test('national aurora hub links the established state network', () => {
  assert.match(html, /data-aurora-state-network="2026-10-01"/);
  for (const href of [
    '/national-tools/aurora/alaska/',
    '/national-tools/aurora/minnesota/',
    '/national-tools/aurora/north-dakota/',
    '/national-tools/aurora/montana/',
    '/national-tools/aurora/maine/',
    '/northern-lights-michigan/',
  ]) {
    assert.match(html, new RegExp(`href="${href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  }
});

test('national aurora keeps its own canonical and preserves Michigan ownership', () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/chrisizworski\.com\/national-tools\/aurora\/">/);
  assert.doesNotMatch(html, /<link rel="canonical" href="https:\/\/chrisizworski\.com\/northern-lights-michigan\/">/);
  assert.equal((html.match(/data-aurora-state-network="2026-10-01"/g) || []).length, 1);
});

test('national entry answers the local tonight decision and offers a crawlable state guide and official fallback',()=>{
  assert.match(html,/Can you see the northern lights tonight where you live\?/);
  assert.match(html,/latest NOAA aurora signal with local darkness, cloud cover and moonlight/);
  assert.match(html,/not a promise that an aurora will occur at that hour/);
  assert.ok(html.indexOf('href="#state-aurora-heading"')<html.indexOf('id="state-aurora-heading"'));
  assert.match(html,/<noscript>[\s\S]*?https:\/\/www\.spaceweather\.gov\/communities\/aurora-dashboard-experimental/);
  assert.match(html,/<title>Northern Lights Forecast Tonight by City or ZIP \| Chris Izworski<\/title>/);
});
