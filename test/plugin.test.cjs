// The plugin end to end: fetching, caching with history, the readings, the series and settings.
// Run with TZ=Europe/Helsinki (npm test sets it): quiet hours and hour starts are local.
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./harness.cjs');
const MORNING = require('./fixtures/latest-prices-morning.json');

const Q = 900;
const H = 3600;
const RECORDED = Date.parse('2026-12-03T07:22:58Z');   // 09:22 in Helsinki
const at = (iso) => Date.parse(iso) / 1000;

assert.strictEqual(new Date(RECORDED).getHours(), 9, 'run the tests with TZ=Europe/Helsinki');

/** The price (c/kWh) of the quarter starting at `iso` in a latest-prices response. */
function priceAt(json, iso) {
  const p = json.prices.find((q) => Date.parse(q.startDate) === Date.parse(iso));
  return p ? p.price : undefined;
}

/**
 * What latest-prices.json would answer after tomorrow's prices are out: the recorded today, and
 * a made-up tomorrow (the recorded today plus 1 c/kWh, a day later).
 */
function afternoon() {
  const today = MORNING.prices.filter((q) => Date.parse(q.startDate) >= Date.parse('2026-12-02T23:00:00Z'));
  const shift = (iso) => new Date(Date.parse(iso) + 24 * H * 1000).toISOString();
  const tomorrow = today.map((q) => ({ price: Math.round((q.price + 1) * 1000) / 1000, startDate: shift(q.startDate), endDate: shift(q.endDate) }));
  return { prices: tomorrow.concat(today) };
}

/** A fetch answering with `json` (or failing when it is an Error), counting its calls. */
function api(json) {
  const f = async (url) => {
    f.calls.push(url);
    if (f.json instanceof Error) throw f.json;
    return { ok: true, status: 200, text: async () => JSON.stringify(f.json) };
  };
  f.calls = [];
  f.json = json;
  return f;
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

test('the readings and the series in the morning, from a first fetch', async () => {
  const fetch = api(MORNING);
  const { read } = load({ fetch, now: RECORDED });
  const r = await read();
  assert.strictEqual(fetch.calls.length, 1);
  assert.strictEqual(fetch.calls[0], 'https://api.porssisahko.net/v2/latest-prices.json');
  const [inst] = r.data.instances;
  assert.strictEqual(inst.instanceId, 'default');
  const p = inst.properties;

  const now = priceAt(MORNING, '2026-12-03T07:15:00Z');
  assert.strictEqual(p.price.numericValue.unit, 'c/kWh');
  assert.ok(Math.abs(p.price.numericValue.value - now) <= 0.05);
  assert.match(p.price.shortText.text, /^-?\d+\.\d c\/kWh$/);
  assert.strictEqual(r.data.validUntilMs, Date.parse('2026-12-03T07:30:00Z'));

  // the 15-minute series: from 09:00 yesterday (local) to the end of today's CET day (01:00 local)
  const s = p.prices.series;
  assert.strictEqual(s.start, at('2026-12-02T07:00:00Z'));
  assert.strictEqual(s.stepSec, Q);
  assert.strictEqual(s.numericValue.unit, 'c/kWh');
  assert.strictEqual(s.numericValue.values.length, (at('2026-12-03T23:00:00Z') - s.start) / Q);
  assert.ok(Math.abs(s.numericValue.values[0] - priceAt(MORNING, '2026-12-02T07:00:00Z')) < 0.006);
  const idxNow = Math.floor((RECORDED / 1000 - s.start) / s.stepSec);
  assert.ok(Math.abs(s.numericValue.values[idxNow] - now) < 0.006);

  // the hourly series: the same span, each value the mean of its four quarters
  const h = p.hourly_prices.series;
  assert.strictEqual(h.start, s.start);
  assert.strictEqual(h.stepSec, H);
  assert.strictEqual(h.numericValue.values.length, s.numericValue.values.length / 4);
  h.numericValue.values.forEach((v, i) => {
    assert.ok(Math.abs(v - mean(s.numericValue.values.slice(4 * i, 4 * i + 4))) < 1e-4, 'hour ' + i);
  });

  // next cheap and cheapest hour: ahead, outside the default quiet hours 23-7, with their means
  for (const [time, price] of [['next_cheap', 'next_cheap_price'], ['cheapest_hour', 'cheapest_hour_price']]) {
    const t = p[time].timestamp.value;
    assert.ok(t >= at('2026-12-03T07:15:00Z') && t < at('2026-12-03T23:00:00Z'), time);
    const hour = new Date(t * 1000).getHours();
    assert.ok(hour >= 7 && hour <= 22, time + ' at ' + hour);
    const i = (t - s.start) / Q;
    assert.ok(Math.abs(p[price].numericValue.value - mean(s.numericValue.values.slice(i, i + 4))) <= 0.051, price);
  }
  // the cheapest hour is no dearer than the next cheap
  assert.ok(p.cheapest_hour_price.numericValue.value <= p.next_cheap_price.numericValue.value);
});

test('the cache answers until a fetch is due', async () => {
  const fetch = api(MORNING);
  const { read, setNow } = load({ fetch, now: RECORDED });
  await read();
  setNow(RECORDED + 30 * 60 * 1000);
  const r = await read();
  assert.strictEqual(fetch.calls.length, 1);
  assert.ok(Math.abs(r.data.instances[0].properties.price.numericValue.value - priceAt(MORNING, '2026-12-03T07:45:00Z')) <= 0.05);
  // from 14:00 tomorrow's prices are expected, and the table lacks them: fetch again
  setNow(Date.parse('2026-12-03T12:00:00Z'));
  await read();
  assert.strictEqual(fetch.calls.length, 2);
});

test('tomorrow is in the series soon after it is published at about 14', async () => {
  const fetch = api(MORNING);
  const { read, setNow } = load({ fetch, now: RECORDED });
  await read();
  const ahead = async (iso) => {
    setNow(Date.parse(iso));
    const s = (await read()).data.instances[0].properties.hourly_prices.series;
    const hour = Math.floor(at(iso) / H) * H;
    return s.numericValue.values.length - (hour - s.start) / H;
  };
  assert.strictEqual(await ahead('2026-12-03T12:02:00Z'), 11);   // 14:02, not out yet: to 01:00
  fetch.json = afternoon();
  assert.strictEqual(await ahead('2026-12-03T12:42:00Z'), 35);   // 14:42: to 01:00 the day after
  assert.strictEqual(fetch.calls.length, 3);
});

test('yesterday stays in the series after the API has dropped it', async () => {
  const fetch = api(MORNING);
  const { read, setNow } = load({ fetch, now: RECORDED });
  await read();
  fetch.json = afternoon();
  setNow(Date.parse('2026-12-03T13:30:00Z'));   // 15:30
  const r = await read();
  assert.strictEqual(fetch.calls.length, 2);
  const s = r.data.instances[0].properties.prices.series;
  assert.strictEqual(s.start, at('2026-12-02T13:00:00Z'));   // 15:00 yesterday
  assert.ok(Math.abs(s.numericValue.values[0] - priceAt(MORNING, '2026-12-02T13:00:00Z')) < 0.006);
  assert.strictEqual(s.numericValue.values.length, (at('2026-12-04T23:00:00Z') - s.start) / Q);
  const last = s.numericValue.values[s.numericValue.values.length - 1];
  assert.ok(Math.abs(last - (priceAt(MORNING, '2026-12-03T22:45:00Z') + 1)) < 0.006);
  assert.strictEqual(r.data.instances[0].properties.hourly_prices.series.numericValue.values.length, s.numericValue.values.length / 4);
});

test('a first fetch in the afternoon: the series start where the API does', async () => {
  const { read } = load({ fetch: api(afternoon()), now: Date.parse('2026-12-03T13:30:00Z') });
  const s = (await read()).data.instances[0].properties.prices.series;
  assert.strictEqual(s.start, at('2026-12-02T23:00:00Z'));   // 01:00 today: the API's days are CET days
});

test('a failed fetch falls back to the cache, and to an error without one', async () => {
  const fetch = api(MORNING);
  const { read, setNow } = load({ fetch, now: RECORDED });
  await read();
  fetch.json = new TypeError('fetch failed');
  setNow(Date.parse('2026-12-03T15:00:00Z'));
  const r = await read();
  assert.strictEqual(fetch.calls.length, 2);
  assert.ok(r.data, 'served from the cache');

  const empty = load({ fetch: api(new TypeError('fetch failed')), now: RECORDED });
  assert.strictEqual((await empty.read()).error, 'UNKNOWN');
  const bad = load({ fetch: api({ prices: [] }), now: RECORDED });
  assert.strictEqual((await bad.read()).error, 'UNKNOWN');
});

test('past the end of the prices there is nothing to serve', async () => {
  const fetch = api(MORNING);
  const { read, setNow } = load({ fetch, now: RECORDED });
  await read();
  setNow(Date.parse('2026-12-03T23:30:00Z'));
  assert.strictEqual((await read()).error, 'UNKNOWN');
});

test('other sources are refused', async () => {
  const { read } = load({ now: RECORDED });
  assert.strictEqual((await read({ category: 'weather', item: 'location' })).error, 'INVALID_REQUEST');
});

test('settings: defaults, saving, validation', async () => {
  const { config, local, refreshed } = load({ now: RECORDED });
  const defaults = { quietStart: 23, quietEnd: 7, factorPct: 70, floor: 2, ceiling: 8 };
  assert.deepStrictEqual(await config({ type: 'get' }), { settings: defaults, defaults });

  const r = await config({ type: 'set', settings: { quietStart: '22', quietEnd: '6', factorPct: '60', floor: '2,5', ceiling: '10.25' } });
  assert.deepStrictEqual(r.settings, { quietStart: 22, quietEnd: 6, factorPct: 60, floor: 2.5, ceiling: 10.25 });
  assert.deepStrictEqual(JSON.parse(local.get('elec_settings_v1')),
    { quietStart: 22, quietEnd: 6, factorPct: 60, floorCenti: 250, ceilingCenti: 1025 });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(refreshed)), [['electricity/spot_price']]);
  assert.deepStrictEqual((await config({ type: 'get' })).settings, r.settings);

  // anything out of range goes back to its default
  const bad = await config({ type: 'set', settings: { quietStart: '24', quietEnd: '-1', factorPct: '0', floor: 'x', ceiling: '' } });
  assert.deepStrictEqual(bad.settings, defaults);
  assert.ok((await config({ type: 'nope' })).error);
});

test('the quiet hours steer the next cheap and the cheapest hour', async () => {
  const fetch = api(MORNING);
  const { read, config } = load({ fetch, now: RECORDED });
  // quiet from 0 to 20: only 20:00-24:00 is left
  await config({ type: 'set', settings: { quietStart: 0, quietEnd: 20, factorPct: 70, floor: 2, ceiling: 8 } });
  const p = (await read()).data.instances[0].properties;
  for (const key of ['next_cheap', 'cheapest_hour']) {
    const hour = new Date(p[key].timestamp.value * 1000).getHours();
    assert.ok(hour >= 20 && hour <= 22, key + ' at ' + hour);
  }
});

test('mergeTables keeps the contiguous run from the cutoff', () => {
  const { context: E } = load();
  const plain = (v) => JSON.parse(JSON.stringify(v));
  const old = { at: 1, start: 0, prices: [1, 2, 3, 4, 5, 6] };
  // the fresh table overlaps the end of the old one and wins there
  assert.deepStrictEqual(plain(E.mergeTables(old, { at: 2, start: 4 * Q, prices: [50, 60, 70] }, Q)),
    { at: 2, start: Q, prices: [2, 3, 4, 50, 60, 70] });
  // a gap: the old part before it is dropped
  assert.deepStrictEqual(plain(E.mergeTables(old, { at: 2, start: 8 * Q, prices: [9] }, 0)),
    { at: 2, start: 8 * Q, prices: [9] });
  // no cache; a fresh table reaching back past the cutoff is cut
  assert.deepStrictEqual(plain(E.mergeTables(null, { at: 2, start: 0, prices: [1, 2, 3] }, 2 * Q)),
    { at: 2, start: 2 * Q, prices: [3] });
});

test('the hourly series over the change of clocks (25-hour day)', () => {
  const { context: E } = load();
  // Sunday 25 Oct 2026 in Helsinki: 00:00 EEST = 24 Oct 21:00 UTC, 25 hours to 00:00 EET.
  const start = at('2026-10-24T21:00:00Z');
  const prices = [];
  for (let i = 0; i < 100; i++) prices.push(100 * Math.floor(i / 4) + (i % 4));   // hour k: 100k..100k+3
  const series = JSON.parse(JSON.stringify(E.buildSeries({ start, prices }, at('2026-10-25T12:00:00Z'))));
  const h = series.hourly_prices.series;
  assert.strictEqual(h.start, start);
  assert.strictEqual(h.numericValue.values.length, 25);
  h.numericValue.values.forEach((v, k) => assert.ok(Math.abs(v - (k + 0.015)) < 1e-9, "hour " + k));
  // the quiet hours 23-7 are local: 03:00-04:00 EEST and 03:00-04:00 EET are both quiet
  const s = E.snapshot(prices, start, at('2026-10-25T12:00:00Z'), { quietStart: 3, quietEnd: 4, factorPct: 70, floorCenti: 0, ceilingCenti: 0 });
  assert.ok(s);
  const hours = [];
  for (let i = 0; i < 100; i += 4) hours.push(new Date((start + i * Q) * 1000).getHours());
  assert.deepStrictEqual(hours.filter((x) => x === 3).length, 2);
});

test('a partial first hour is the mean of the quarters there', () => {
  const { context: E } = load();
  const start = at('2026-12-03T07:30:00Z');   // 09:30
  const series = JSON.parse(JSON.stringify(E.buildSeries({ start, prices: [100, 300, 500, 500, 500, 500] }, at('2026-12-03T08:00:00Z'))));
  assert.strictEqual(series.prices.series.start, start);
  assert.strictEqual(series.hourly_prices.series.start, at('2026-12-03T07:00:00Z'));
  assert.deepStrictEqual(series.hourly_prices.series.numericValue.values, [2, 5]);
});
