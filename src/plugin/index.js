// SPDX-License-Identifier: GPL-3.0-only
//
// Finnish electricity spot prices (porssisahko.net) for Pebble watchfaces and apps: the price now,
// the next cheap hour and the cheapest hour ahead, and the prices as 15-minute and hourly series
// from 24 hours back to the end of the published prices.
//
// Prices are kept in centi-cents (0.01 c/kWh) as integers while computing.

var SOURCE_KEY = 'electricity/spot_price';
var PRICES_URL = 'https://api.porssisahko.net/v2/latest-prices.json';
var UNIT = 'c/kWh';
var CACHE_KEY = 'elec_prices_v1';
var SETTINGS_KEY = 'elec_settings_v1';

var QUARTER_S = 900;
var HOUR_S = 3600;
var WIN_QUARTERS = 4;            // the cheap / cheapest windows are one hour long
var HISTORY_S = 24 * HOUR_S;     // how far back the series reach
var KEEP_S = 25 * HOUR_S;        // how far back the cache keeps quarters
var MAX_QUARTERS = 192;          // what latest-prices.json returns (48 h)

var FULL_INTERVAL_S = 11 * HOUR_S;    // refetch interval when the table has what is expected
var STALE_INTERVAL_S = 1 * HOUR_S;    // ...and while tomorrow's prices are expected but missing
var PUBLISH_HOUR_LOCAL = 15;          // tomorrow's prices are expected from this local hour on

var DEFAULT_SETTINGS = {
  quietStart: 23,
  quietEnd: 7,
  factorPct: 70,
  floorCenti: 200,
  ceilingCenti: 800,
};

var NOT_FOUND = { found: false, startIdx: 0, len: 0, avgCenti: 0 };

// -------------------------------------------------------------------------------- price logic

function roundedAvg(sum, n) {
  var half = Math.floor(n / 2);
  return sum >= 0 ? Math.floor((sum + half) / n) : -Math.floor((-sum + half) / n);
}

/** The index of the quarter `now` is in, or -1 outside the table. */
function currentIndex(startEpoch, count, now) {
  if (count === 0 || now < startEpoch) return -1;
  var idx = Math.floor((now - startEpoch) / QUARTER_S);
  return idx >= count ? -1 : idx;
}

/** Centi-cents to one decimal of c/kWh, rounding halves away from zero. */
function oneDecimal(centi) {
  var deci = centi >= 0 ? Math.floor((centi + 5) / 10) : -Math.floor((-centi + 5) / 10);
  return deci / 10;
}

/** Centi-cents as text with one decimal, e.g. 523 -> '5.2'. */
function formatPrice(centi, sep) {
  var deci = Math.round(oneDecimal(centi) * 10);
  var neg = deci < 0;
  var a = neg ? -deci : deci;
  return (neg ? '-' : '') + Math.floor(a / 10) + sep + (a % 10);
}

function hourInQuiet(hour, quietStart, quietEnd) {
  if (quietStart === quietEnd) return false;
  if (quietStart < quietEnd) return hour >= quietStart && hour < quietEnd;
  return hour >= quietStart || hour < quietEnd;
}

/** The cheap threshold: the mean times the factor, kept within floor..ceiling. */
function cheapBar(meanCenti, factorPct, floorCenti, ceilingCenti) {
  var bar = Math.trunc(meanCenti * factorPct / 100);
  if (bar < floorCenti) bar = floorCenti;
  if (bar > ceilingCenti) bar = ceilingCenti;
  return bar;
}

function eligibleMean(prices, eligible, fromIdx) {
  var sum = 0, n = 0;
  for (var i = Math.max(fromIdx, 0); i < prices.length; i++) {
    if (eligible[i]) { sum += prices[i]; n++; }
  }
  return n === 0 ? null : roundedAvg(sum, n);
}

/** The first run of at least `minQuarters` eligible quarters at or below `bar`. */
function findNextCheap(prices, eligible, fromIdx, bar, minQuarters) {
  var runStart = -1;
  for (var i = Math.max(fromIdx, 0); i <= prices.length; i++) {
    var cheap = i < prices.length && eligible[i] && prices[i] <= bar;
    if (cheap) {
      if (runStart < 0) runStart = i;
    } else if (runStart >= 0) {
      var len = i - runStart;
      if (len >= minQuarters) {
        var sum = 0;
        for (var j = runStart; j < i; j++) sum += prices[j];
        return { found: true, startIdx: runStart, len: len, avgCenti: roundedAvg(sum, len) };
      }
      runStart = -1;
    }
  }
  return NOT_FOUND;
}

/** The cheapest window of `winQuarters` eligible quarters (the earliest on a tie). */
function findCheapest(prices, eligible, fromIdx, winQuarters) {
  if (winQuarters <= 0) return NOT_FOUND;
  var found = false, bestIdx = 0, bestSum = 0;
  for (var i = Math.max(fromIdx, 0); i + winQuarters <= prices.length; i++) {
    var ok = true, sum = 0;
    for (var j = i; j < i + winQuarters; j++) {
      if (!eligible[j]) { ok = false; break; }
      sum += prices[j];
    }
    if (!ok) continue;
    if (!found || sum < bestSum) { found = true; bestIdx = i; bestSum = sum; }
  }
  return found ? { found: true, startIdx: bestIdx, len: winQuarters, avgCenti: roundedAvg(bestSum, winQuarters) } : NOT_FOUND;
}

function findNextCheapOrCheapest(prices, eligible, fromIdx, bar, winQuarters) {
  var w = findNextCheap(prices, eligible, fromIdx, bar, winQuarters);
  return w.found ? w : findCheapest(prices, eligible, fromIdx, winQuarters);
}

/** Everything the single readings need, for the quarter `now` is in; null outside the table. */
function snapshot(prices, startEpoch, now, p) {
  var idx = currentIndex(startEpoch, prices.length, now);
  if (idx < 0) return null;
  var eligible = [];
  for (var i = 0; i < prices.length; i++) {
    var hour = new Date((startEpoch + i * QUARTER_S) * 1000).getHours();
    eligible.push(!hourInQuiet(hour, p.quietStart, p.quietEnd));
  }
  var next = NOT_FOUND;
  var mean = eligibleMean(prices, eligible, idx);
  if (mean !== null) {
    next = findNextCheapOrCheapest(prices, eligible, idx,
      cheapBar(mean, p.factorPct, p.floorCenti, p.ceilingCenti), WIN_QUARTERS);
  }
  var cheapest = findCheapest(prices, eligible, idx, WIN_QUARTERS);
  return {
    nowIdx: idx,
    nowCenti: prices[idx],
    next: next,
    cheapest: cheapest,
    nextStartEpoch: next.found ? startEpoch + next.startIdx * QUARTER_S : 0,
    cheapestStartEpoch: cheapest.found ? startEpoch + cheapest.startIdx * QUARTER_S : 0,
  };
}

// ------------------------------------------------------------------------------- fetching

/** latest-prices.json -> { startEpoch, count, prices (centi-cents, ascending) }. */
function parseLatestPrices(json) {
  var prices = json && Array.isArray(json.prices) ? json.prices.slice() : [];
  prices.sort(function (a, b) { return Date.parse(a.startDate) - Date.parse(b.startDate); });
  var count = Math.min(prices.length, MAX_QUARTERS);
  var startEpoch = count ? Math.floor(Date.parse(prices[0].startDate) / 1000) : 0;
  var out = [];
  for (var i = 0; i < count; i++) out.push(Math.round(prices[i].price * 100));
  return { startEpoch: startEpoch, count: count, prices: out };
}

/** Where the table should end: tomorrow's end from the publish hour on, else today's. */
function expectedTableEndEpoch(localMidnightSec, localHour) {
  return localMidnightSec + (localHour >= PUBLISH_HOUR_LOCAL ? 2 : 1) * 86400;
}

function fetchDue(forceUpdate, now, lastFetch, tableEndEpoch, expectedEndEpoch) {
  if (forceUpdate) return true;
  var interval = tableEndEpoch < expectedEndEpoch ? STALE_INTERVAL_S : FULL_INTERVAL_S;
  return now - lastFetch >= interval;
}

/** The start of the local hour `epochS` is in. */
function localHourStart(epochS) {
  var d = new Date(epochS * 1000);
  d.setMinutes(0, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

/**
 * Merges a freshly fetched table into the cached one, so the quarters that latest-prices.json
 * no longer returns (yesterday, once tomorrow's prices are out) stay for the history. The fresh
 * values win. The result is the contiguous run around the fresh table, from `cutoff` on.
 */
function mergeTables(cached, fresh, cutoff) {
  var byStart = {};
  var i;
  if (cached && Array.isArray(cached.prices) && typeof cached.start === 'number') {
    for (i = 0; i < cached.prices.length; i++) byStart[cached.start + i * QUARTER_S] = cached.prices[i];
  }
  for (i = 0; i < fresh.prices.length; i++) byStart[fresh.start + i * QUARTER_S] = fresh.prices[i];
  var has = function (s) { return Object.prototype.hasOwnProperty.call(byStart, s); };
  var from = fresh.start;
  while (from - QUARTER_S >= cutoff && has(from - QUARTER_S)) from -= QUARTER_S;
  while (from < cutoff) from += QUARTER_S;
  var end = fresh.start + fresh.prices.length * QUARTER_S;
  while (has(end)) end += QUARTER_S;
  var prices = [];
  for (var s = from; s < end; s += QUARTER_S) prices.push(byStart[s]);
  return { at: fresh.at, start: from, prices: prices };
}

function fetchText(url, done) {
  var settled = false;
  var finish = function (err, text) {
    if (settled) return;
    settled = true;
    done(err, text);
  };
  fetch(url).then(function (resp) {
    if (!resp.ok) { finish('HTTP ' + resp.status, ''); return undefined; }
    return resp.text().then(function (text) { finish(null, text); });
  }).then(undefined, function (e) {
    finish(String((e && e.message) || e || 'network error'), '');
  });
}

// -------------------------------------------------------------------------------- settings

function intIn(raw, lo, hi, dflt) {
  var n = typeof raw === 'number' ? raw : parseInt(raw, 10);
  return isNaN(n) || n !== Math.floor(n) || n < lo || n > hi ? dflt : n;
}

/** '2,5' / '2.5' / 2.5 c/kWh -> 250 centi-cents; anything else -> dflt. */
function centiOf(raw, dflt) {
  if (raw === undefined || raw === null || raw === '') return dflt;
  var f = parseFloat(String(raw).replace(',', '.'));
  if (isNaN(f)) return dflt;
  var c = Math.round(f * 100);
  return c < -32768 || c > 32767 ? dflt : c;
}

/** Valid settings from anything, each bad or missing field replaced by its default. */
function normalizeSettings(raw) {
  var d = DEFAULT_SETTINGS;
  var r = raw && typeof raw === 'object' ? raw : {};
  return {
    quietStart: intIn(r.quietStart, 0, 23, d.quietStart),
    quietEnd: intIn(r.quietEnd, 0, 23, d.quietEnd),
    factorPct: intIn(r.factorPct, 1, 100, d.factorPct),
    floorCenti: intIn(r.floorCenti, -32768, 32767, d.floorCenti),
    ceilingCenti: intIn(r.ceilingCenti, -32768, 32767, d.ceilingCenti),
  };
}

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch (e) {
    return null;
  }
}

function loadSettings() {
  return normalizeSettings(readJson(SETTINGS_KEY));
}

/** Settings as the config page shows them: prices in c/kWh. */
function settingsForPage(s) {
  return {
    quietStart: s.quietStart,
    quietEnd: s.quietEnd,
    factorPct: s.factorPct,
    floor: s.floorCenti / 100,
    ceiling: s.ceilingCenti / 100,
  };
}

/** The config page's values (prices in c/kWh, as text or numbers) -> stored settings. */
function settingsFromPage(page) {
  var p = page && typeof page === 'object' ? page : {};
  return normalizeSettings({
    quietStart: p.quietStart,
    quietEnd: p.quietEnd,
    factorPct: p.factorPct,
    floorCenti: centiOf(p.floor, DEFAULT_SETTINGS.floorCenti),
    ceilingCenti: centiOf(p.ceiling, DEFAULT_SETTINGS.ceilingCenti),
  });
}

// ---------------------------------------------------------------------------------- output

function priceShapes(centi) {
  return {
    numericValue: { value: oneDecimal(centi), unit: UNIT },
    shortText: { text: formatPrice(centi, '.') + ' ' + UNIT },
  };
}

/**
 * The series: 15-minute prices from the local hour 24 h before the current one (or the first
 * quarter known, if later) to the end of the table, and the hourly means over the same span.
 */
function buildSeries(t, nowS) {
  var from = localHourStart(nowS) - HISTORY_S;
  var i0 = Math.max(0, Math.ceil((from - t.start) / QUARTER_S));
  var start = t.start + i0 * QUARTER_S;
  var end = t.start + t.prices.length * QUARTER_S;
  var quarters = [];
  for (var i = i0; i < t.prices.length; i++) quarters.push(t.prices[i] / 100);

  var hourStart = localHourStart(start);
  var hourly = [];
  for (var h = hourStart; h < end; h += HOUR_S) {
    var sum = 0, n = 0;
    for (var s = Math.max(h, start); s < h + HOUR_S && s < end; s += QUARTER_S) {
      sum += t.prices[(s - t.start) / QUARTER_S];
      n++;
    }
    hourly.push(n ? Math.round(sum / n * 100) / 10000 : null);
  }
  return {
    prices: { series: { start: start, stepSec: QUARTER_S, numericValue: { values: quarters, unit: UNIT } } },
    hourly_prices: { series: { start: hourStart, stepSec: HOUR_S, numericValue: { values: hourly, unit: UNIT } } },
  };
}

/** The source's response for the table `t` at `nowMs`, or null when now is outside it. */
function envelope(t, settings, nowMs) {
  var nowS = Math.floor(nowMs / 1000);
  var snap = snapshot(t.prices, t.start, nowS, settings);
  if (!snap) return null;
  var props = { price: priceShapes(snap.nowCenti) };
  if (snap.next.found) {
    props.next_cheap = { timestamp: { value: snap.nextStartEpoch } };
    props.next_cheap_price = priceShapes(snap.next.avgCenti);
  }
  if (snap.cheapest.found) {
    props.cheapest_hour = { timestamp: { value: snap.cheapestStartEpoch } };
    props.cheapest_hour_price = priceShapes(snap.cheapest.avgCenti);
  }
  var series = buildSeries(t, nowS);
  props.prices = series.prices;
  props.hourly_prices = series.hourly_prices;
  return {
    // the price now changes at the next quarter boundary
    validUntilMs: (t.start + (snap.nowIdx + 1) * QUARTER_S) * 1000,
    instances: [{ instanceId: 'default', properties: props }],
  };
}

function validTable(t) {
  return !!(t && Array.isArray(t.prices) && t.prices.length > 0 && typeof t.start === 'number');
}

function serve(respond) {
  var settings = loadSettings();
  var cached = readJson(CACHE_KEY);
  var hasCache = validTable(cached);
  var nowMs = Date.now();
  var nowS = Math.floor(nowMs / 1000);
  var local = new Date(nowMs);
  var midnight = new Date(local.getFullYear(), local.getMonth(), local.getDate());
  var expectedEnd = expectedTableEndEpoch(Math.floor(midnight.getTime() / 1000), local.getHours());
  var tableEnd = hasCache ? cached.start + cached.prices.length * QUARTER_S : 0;

  var finish = function (t) {
    var e = t ? envelope(t, settings, nowMs) : null;
    if (e) respond.data(e);
    else respond.error('UNKNOWN', 'no electricity prices for now');
  };

  if (hasCache && !fetchDue(false, nowS, cached.at || 0, tableEnd, expectedEnd)) {
    finish(cached);
    return;
  }
  fetchText(PRICES_URL, function (err, text) {
    var table = null;
    if (!err) {
      try {
        var parsed = parseLatestPrices(JSON.parse(text));
        if (parsed.count > 0) {
          table = mergeTables(hasCache ? cached : null,
            { at: nowS, start: parsed.startEpoch, prices: parsed.prices },
            localHourStart(nowS) - KEEP_S);
        }
      } catch (e) {
        table = null;
      }
    } else {
      console.log('porssisahko.net: ' + err);
    }
    if (table) localStorage.setItem(CACHE_KEY, JSON.stringify(table));
    finish(table || (hasCache ? cached : null));
  });
}

Pebble.registerSourceHandler(function (request, respond) {
  var key = request ? String(request.category) + '/' + String(request.item) : '';
  if (key !== SOURCE_KEY) {
    respond.error('INVALID_REQUEST', 'unknown source ' + key);
    return;
  }
  serve(respond);
});

// ----------------------------------------------------------------------------- config page

Pebble.registerConfigHandler(function (message, respond) {
  switch (message && message.type) {
    case 'get':
      respond({ settings: settingsForPage(loadSettings()), defaults: settingsForPage(DEFAULT_SETTINGS) });
      return;
    case 'set': {
      var saved = settingsFromPage(message.settings);
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(saved));
      Pebble.refreshSources([SOURCE_KEY]);
      respond({ settings: settingsForPage(saved), defaults: settingsForPage(DEFAULT_SETTINGS) });
      return;
    }
    default:
      respond({ error: 'unknown message type' });
  }
});
