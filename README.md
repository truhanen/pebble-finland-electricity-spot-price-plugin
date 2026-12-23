# Spot Price Finland (Pebble plugin)

Finnish electricity spot prices from [porssisahko.net](https://porssisahko.net), for watchfaces and
apps. It's a Pebble [plugin](https://developer.repebble.com/guides/plugins/preview/): JavaScript that
runs on the phone and serves `electricity/spot_price`, read with `Pebble.subscribeToSource`.

## Data

- **Source**: `https://api.porssisahko.net/v2/latest-prices.json`, 15-minute prices in c/kWh
  **including VAT**. It returns 48 hours of the **day-ahead market's days, which are CET days**: 01:00
  to 01:00 Finnish time. Before tomorrow's prices are out (around 14:00) that is yesterday and today;
  after, today and tomorrow.
- **Fetching**: at most every 11 hours while the prices reach as far as expected (today's end before
  14:00, tomorrow's end from 14:00 on), every 15 minutes while tomorrow's are expected but missing.
  Between fetches the cached prices are used. If a fetch fails, the cached prices are used as long as they
  cover the current quarter; after that the source answers `UNKNOWN`.
- **History**: the cache keeps the quarters the API stops returning (yesterday, once tomorrow's are
  out), so the series reach 24 hours back. On a first run after 14:00 the history starts at 01:00
  today and fills in over the following day.

## Properties

One instance, `default`. Prices in `c/kWh`.

| Property | Shapes | What |
|---|---|---|
| `price` | `numericValue`, `shortText` | The price of the current quarter hour (one decimal; the text is e.g. `4.5 c/kWh`) |
| `next_cheap` | `timestamp` | Start of the next cheap hour (see [Cheap hours](#cheap-hours)) |
| `next_cheap_price` | `numericValue`, `shortText` | Its mean price |
| `cheapest_hour` | `timestamp` | Start of the cheapest hour ahead, outside the quiet hours |
| `cheapest_hour_price` | `numericValue`, `shortText` | Its mean price |
| `prices` | `series.numericValue` | 15-minute prices (`stepSec` 900) |
| `hourly_prices` | `series.numericValue` | Hourly means of the 15-minute prices (`stepSec` 3600) |

`next_cheap*` and `cheapest_hour*` are left out when no hour qualifies (e.g. everything left is in
the quiet hours). The "hours" are any four consecutive quarters, so they may start at :15, :30 or :45.

### Series

- **Both series start in the past**: `prices` at the start of the local hour 24 hours before the
  current one (or at the first price known, if later), `hourly_prices` at the start of that hour.
  Both run to the end of the published prices.
- **Readers must find the current point from `start` and `stepSec`**:
  `index = floor((now - start) / stepSec)`. Never assume `values[0]` is now.
- An hourly value is the mean of the hour's quarters that are known, so a first hour that the
  15-minute series starts in the middle of is the mean of its known quarters.
- Finland's UTC offset is whole hours, so hours line up with `start + k * 3600` across the changes
  of clocks (a 23- or 25-hour day is just 23 or 25 points).
- The response's `validUntilMs` is the end of the current quarter.

## Settings

The plugin's settings page (in the Pebble app) has these settings. They apply to
every watchface and app that uses the plugin. Changes are saved as they're made (shortly after
typing stops, or when a field is left), and the sources are refreshed after each save.

- **Quiet hours** (start, end; 0-23, default 23-7): hours never offered as the next cheap or the
  cheapest hour. The same start and end turns them off.
- **Cheap hours**: an hour is cheap when all its quarters are at or below a threshold:
  *threshold* = mean upcoming price (quiet hours excluded) × **cheap factor** (1-100 %, default 70),
  kept within **cheap floor** … **cheap ceiling** (c/kWh, default 2.0 … 8.0).
  `next_cheap` is the first such hour; if there's none, it is the cheapest hour.

## Layout

- `package.json`: the manifest (`pebble.plugin`, `configPage`) and the Internet permission.
- `src/plugin/index.js`: the plugin.
- `src/config.html`: the settings page. It talks to the plugin with `Pebble.sendMessage('plugin', …)`;
  the plugin answers `get` and `set` in `Pebble.registerConfigHandler`.
- `test/`: tests (`calc.test.cjs` covers the price logic), a harness, and a recorded API response.
- `appstore/`: the appstore listing (see its README).

## Building and testing

```sh
make build                       # build/pebble-finland-electricity-spot-price-plugin.pbw
make install_emulator            # emery; set PEBBLE_VNC=1 for a headless emulator
make install_watch               # through the phone's CloudPebble connection
npm test                         # offline tests (run in Europe/Helsinki time)
TZ=Europe/Helsinki node test/harness.cjs   # one live read, printed as JSON, size on stderr
pebble logs                      # the plugin's console output
scripts/publish.sh               # publish to the appstore (see appstore/README.md)
```

## License

[GNU General Public License v3.0 only](LICENSE) (GPL-3.0-only).

## Attribution

Prices from [porssisahko.net](https://porssisahko.net).
