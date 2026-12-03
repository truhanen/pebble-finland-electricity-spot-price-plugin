// The price logic: windows, the cheap threshold, parsing and the fetch throttle.
const test = require('node:test');
const assert = require('node:assert');
const { load } = require('./harness.cjs');

const E = load().context;
const plain = (value) => JSON.parse(JSON.stringify(value));

test('formatPrice: 0.01 c -> x.x', () => {
  assert.strictEqual(E.formatPrice(523, '.'), '5.2');
  assert.strictEqual(E.formatPrice(525, '.'), '5.3');
  assert.strictEqual(E.formatPrice(-30, '.'), '-0.3');
  assert.strictEqual(E.formatPrice(8000, '.'), '80.0');
  assert.strictEqual(E.formatPrice(0, ','), '0,0');
});

test('oneDecimal rounds halves away from zero', () => {
  assert.strictEqual(E.oneDecimal(525), 5.3);
  assert.strictEqual(E.oneDecimal(-35), -0.4);
  assert.strictEqual(E.oneDecimal(1234), 12.3);
});

test('currentIndex', () => {
  assert.strictEqual(E.currentIndex(1000, 4, 1000), 0);
  assert.strictEqual(E.currentIndex(1000, 4, 2850), 2);
  assert.strictEqual(E.currentIndex(1000, 4, 4599), 3);
  assert.strictEqual(E.currentIndex(1000, 4, 999), -1);
  assert.strictEqual(E.currentIndex(1000, 4, 4600), -1);
  assert.strictEqual(E.currentIndex(1000, 0, 1000), -1);
});

test('hourInQuiet', () => {
  assert.ok(E.hourInQuiet(23, 23, 7));
  assert.ok(E.hourInQuiet(2, 23, 7));
  assert.ok(!E.hourInQuiet(7, 23, 7));
  assert.ok(!E.hourInQuiet(12, 23, 7));
  assert.ok(E.hourInQuiet(13, 12, 18));
  assert.ok(!E.hourInQuiet(18, 12, 18));
  assert.ok(!E.hourInQuiet(3, 8, 8));
});

test('cheapBar', () => {
  assert.strictEqual(E.cheapBar(1000, 70, 200, 800), 700);
  assert.strictEqual(E.cheapBar(200, 70, 200, 800), 200);
  assert.strictEqual(E.cheapBar(3000, 70, 200, 800), 800);
  assert.strictEqual(E.cheapBar(0, 70, 200, 800), 200);
});

test('eligibleMean', () => {
  const em = [100, 200, 300, 400, 500, 600];
  assert.strictEqual(E.eligibleMean(em, [true, true, true, true, true, true], 0), 350);
  assert.strictEqual(E.eligibleMean(em, [true, true, true, true, true, true], 4), 550);
  assert.strictEqual(E.eligibleMean(em, [false, false, true, true, false, false], 0), 350);
  assert.strictEqual(E.eligibleMean(em, [false, false, false, false, false, false], 0), null);
});

test('findNextCheap', () => {
  const e8 = [true, true, true, true, true, true, true, true];
  let w = E.findNextCheap([100, 100, 100, 900, 200, 200, 200, 200], e8, 0, 500, 4);
  assert.deepStrictEqual([w.found, w.startIdx, w.len, w.avgCenti], [true, 4, 4, 200]);
  const e9 = [true, true, true, true, true, true, true, true, true];
  w = E.findNextCheap([300, 300, 300, 300, 900, 100, 100, 100, 100], e9, 0, 500, 4);
  assert.deepStrictEqual([w.found, w.startIdx, w.len, w.avgCenti], [true, 0, 4, 300]);
  const p3 = [100, 100, 100, 100, 100, 100, 100, 100];
  w = E.findNextCheap(p3, [true, true, false, true, true, true, true, true], 0, 500, 4);
  assert.deepStrictEqual([w.found, w.startIdx, w.len], [true, 3, 5]);
  assert.ok(!E.findNextCheap([900, 900, 900, 900, 900, 900, 900, 900], e8, 0, 500, 4).found);
  assert.ok(!E.findNextCheap(p3, e8, 5, 500, 4).found);
});

test('findCheapest', () => {
  const ce = [true, true, true, true, true, true, true, true];
  let c = E.findCheapest([500, 500, 100, 100, 100, 100, 500, 500], ce, 0, 4);
  assert.deepStrictEqual([c.found, c.startIdx, c.len, c.avgCenti], [true, 2, 4, 100]);
  c = E.findCheapest([100, 100, 100, 100, 100, 100, 100, 100], ce, 0, 4);
  assert.ok(c.found && c.startIdx === 0);
  c = E.findCheapest([10, 10, 10, 900, 900, 900, 900, 900], [true, true, false, true, true, true, true, true], 0, 4);
  assert.ok(c.found && c.startIdx === 3 && c.avgCenti === 900);
  assert.ok(!E.findCheapest([10, 10, 10], [true, true, true], 0, 4).found);
});

test('findNextCheapOrCheapest', () => {
  const fe9 = [true, true, true, true, true, true, true, true, true];
  let f = E.findNextCheapOrCheapest([300, 300, 300, 300, 900, 100, 100, 100, 100], fe9, 0, 500, 4);
  assert.ok(f.found && f.startIdx === 0 && f.avgCenti === 300);
  const fe8 = [true, true, true, true, true, true, true, true];
  f = E.findNextCheapOrCheapest([900, 900, 900, 900, 800, 800, 800, 800], fe8, 0, 500, 4);
  assert.deepStrictEqual([f.found, f.startIdx, f.len, f.avgCenti], [true, 4, 4, 800]);
  assert.ok(!E.findNextCheapOrCheapest([10, 10, 10], [true, true, true], 0, 500, 4).found);
});

test('snapshot: now price, windows and their start epochs', () => {
  // 8 quarters of a table starting at 2026-06-01 12:00 UTC; quiet hours disabled (start == end)
  const start = Date.UTC(2026, 5, 1, 12, 0, 0) / 1000;
  const prices = [500, 500, 100, 100, 100, 100, 500, 500];
  const p = { quietStart: 0, quietEnd: 0, factorPct: 70, floorCenti: 200, ceilingCenti: 800 };
  const s = E.snapshot(prices, start, start + 900 + 5, p);
  assert.strictEqual(s.nowIdx, 1);
  assert.strictEqual(s.nowCenti, 500);
  assert.strictEqual(s.cheapest.startIdx, 2);
  assert.strictEqual(s.cheapestStartEpoch, start + 2 * 900);
  assert.strictEqual(s.next.startIdx, 2);          // bar = clamp(mean 300*0.7=210) -> 210: the 100 run
  assert.strictEqual(E.snapshot(prices, start, start + 8 * 900, p), null);
});

test('parseLatestPrices: centi-cents with startEpoch', () => {
  const r = E.parseLatestPrices({
    prices: [
      { price: 5.23, startDate: '2025-09-19T22:00:00.000Z', endDate: 'x' },
      { price: -0.30, startDate: '2025-09-19T22:15:00.000Z', endDate: 'x' },
    ],
  });
  assert.strictEqual(r.count, 2);
  assert.strictEqual(r.startEpoch, Date.parse('2025-09-19T22:00:00.000Z') / 1000);
  assert.deepStrictEqual(plain(r.prices), [523, -30]);
});

test('parseLatestPrices: caps at 192 quarters', () => {
  const prices = [];
  for (let i = 0; i < 200; i++) prices.push({ price: 1.0, startDate: '2025-09-19T22:00:00.000Z', endDate: '' });
  const r = E.parseLatestPrices({ prices });
  assert.strictEqual(r.count, 192);
  assert.strictEqual(r.prices.length, 192);
});

test('parseLatestPrices: empty / missing prices', () => {
  assert.strictEqual(E.parseLatestPrices({}).count, 0);
  assert.strictEqual(E.parseLatestPrices({ prices: [] }).startEpoch, 0);
  assert.strictEqual(E.parseLatestPrices(null).count, 0);
});

test('parseLatestPrices: sorts ascending by startDate (the API gives newest first)', () => {
  const r = E.parseLatestPrices({
    prices: [
      { price: 2.00, startDate: '2025-09-19T22:15:00.000Z', endDate: 'x' },
      { price: 1.00, startDate: '2025-09-19T22:00:00.000Z', endDate: 'x' },
    ],
  });
  assert.strictEqual(r.startEpoch, Date.parse('2025-09-19T22:00:00.000Z') / 1000);
  assert.deepStrictEqual(plain(r.prices), [100, 200]);
});

const H = 3600;
const DAY = 86400;
const NOW = 1781787680;
const MIDNIGHT = 1781733600;

test('expectedTableEndEpoch: today before the publish hour, tomorrow from it on', () => {
  assert.strictEqual(E.expectedTableEndEpoch(MIDNIGHT, E.PUBLISH_HOUR_LOCAL - 1), MIDNIGHT + DAY);
  assert.strictEqual(E.expectedTableEndEpoch(MIDNIGHT, E.PUBLISH_HOUR_LOCAL), MIDNIGHT + 2 * DAY);
  assert.strictEqual(E.expectedTableEndEpoch(MIDNIGHT, 23), MIDNIGHT + 2 * DAY);
});

test('fetchDue', () => {
  // forced
  assert.strictEqual(E.fetchDue(true, NOW, NOW - 60, NOW + 48 * H, NOW + 48 * H), true);
  // the table reaches the expected end: the normal interval
  assert.strictEqual(E.fetchDue(false, NOW, NOW - 1 * H, NOW + 30 * H, NOW + 24 * H), false);
  assert.strictEqual(E.fetchDue(false, NOW, NOW - (E.FULL_INTERVAL_S + 60), NOW + 30 * H, NOW + 24 * H), true);
  // tomorrow expected but missing: the stale interval
  assert.strictEqual(E.fetchDue(false, NOW, NOW - (E.STALE_INTERVAL_S - 60), NOW + 8 * H, NOW + 24 * H), false);
  assert.strictEqual(E.fetchDue(false, NOW, NOW - (E.STALE_INTERVAL_S + 60), NOW + 8 * H, NOW + 24 * H), true);
  // nothing known yet
  assert.strictEqual(E.fetchDue(false, NOW, 0, 0, NOW + 24 * H), true);
  assert.ok(E.STALE_INTERVAL_S < E.FULL_INTERVAL_S);
});
