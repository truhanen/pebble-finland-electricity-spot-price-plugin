# Test fixtures

`latest-prices-morning.json`: `https://api.porssisahko.net/v2/latest-prices.json` recorded on
3 Dec 2026 at 07:22:58 UTC (09:22 in Helsinki), before tomorrow's prices were out: 192 quarters from
2026-12-01T23:00Z to 2026-12-03T23:00Z (01:00 to 01:00 Finnish time; the market's days are CET days).
The tests run the plugin at that time.

The afternoon response (today and tomorrow) is made up from it in `plugin.test.cjs` (`afternoon()`).

To re-record: `curl -s https://api.porssisahko.net/v2/latest-prices.json -o test/fixtures/latest-prices-morning.json`
before 14:00 Finnish time, and update `RECORDED` and the dates in `plugin.test.cjs`.
