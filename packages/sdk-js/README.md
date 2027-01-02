# @open-energy-tariffs/sdk

Thin, dependency-free JS client for the
[open-energy-tariffs](../../README.md) database. Encapsulates the bits every
consumer would otherwise reinvent: ETag-cached fetch, a bundled-snapshot offline
fallback, plan lookup by id, effective-date version resolution, and a pluggable
adapter step. Raw JSON consumption still works — this is sugar, not a gate.

## Use

```js
import { createClient } from '@open-energy-tariffs/sdk';
import snapshot from './bundled-tariffs.json' assert { type: 'json' }; // optional offline fallback

const client = createClient({
  base: 'https://botts7.github.io/open-energy-tariffs', // set at publish
  bundled: { index: snapshot.index, countries: snapshot.countries },
});

// pick-lists
const index = await client.fetchIndex();              // country -> region -> provider -> [{id,plan,verified}]

// fetch a plan + apply it
const entry = await client.getPlan('au-nsw-ausgrid-agl-night-saver-ev');
const generic = await client.apply(entry, 'generic'); // { ...entry, tariff: <effective> }

// historical billing: resolve the version effective on a date
const lastYear = await client.apply(entry.meta.id, 'raw', { at: '2025-06-01' });
if (!lastYear) { /* no known price on that date */ }
```

### Dates without a price

`resolveEffective(entry, at)` and `apply(..., { at })` return `null` when neither the
current tariff nor `history[]` covers the date (default: today). This also applies to a
plan whose `validFrom` is still in the future.

**Changed:** they used to return the current tariff in that case. Check for `null`
before you use the result. To read the published tariff whatever the date, use
`entry.tariff`.

## Indexed plans

The price of a plan of kind `indexed` follows an index that has one value per month, quarter,
hour or quarter-hour. These plans are published apart, so ask for them with `countryPath` and `indexPath`, and pass the
index values yourself, in the unit of the index:

```js
import { createClient, indexedRateAt } from '@open-energy-tariffs/sdk';

const indexed = createClient({
  indexPath: () => 'dist/canonical/indexed/index.json',
  countryPath: (cc) => `dist/canonical/indexed/tariffs.${cc}.json`,
});
const entry = await indexed.apply(id, 'generic', { at: '2027-01-15' });
const values = { 'example-month': { '2027-01': 100 } }; // quarters: '2027-Q1'

indexedRateAt(entry, values, '2027-01-15T12:00:00+01:00');           // { band, rate }
indexedRateAt(entry, values, '2027-01-15T12:00:00+01:00', 'export'); // null if the plan has none
indexedRateAt(entry, values, '2027-02-15T12:00:00+01:00');           // { gap: true, reason: 'missing-index', ... }
```

An hour or a quarter-hour is named by its start in UTC, because local 02:00 comes twice on the
last Sunday of October:

```js
const spot = { 'example-15min': { '2027-01-15T11:00Z': 76.4, '2027-01-15T11:15Z': 71.9 } };
indexedRateAt(dynamicEntry, spot, '2027-01-15T12:07:00+01:00');      // uses 11:00Z
```

Pass final values only: the average of a month or quarter is known when the period is over, and a
day-ahead price once the auction has published it. Where a quarter-hourly plan meets a missing
quarter-hour, the answer is a gap, never the price of the hour.
`estimateAnnualCost` returns `null` for these plans.

## Adapters

Built-in: `generic` (entry with its effective tariff) and `raw` (just the tariff).
Register app-specific shapes — the **Wallbox** 24-hour-array adapter is **not**
shipped here (it lives with the Wallbox consumer):

```js
import { toWallbox } from 'wallbox-tariff-adapter';   // provided by that app
client.registerAdapter('wallbox', toWallbox);
const wb = await client.apply(id, 'wallbox');
```

## API

| Method | Returns |
|---|---|
| `createClient({ base, fetch?, store?, bundled?, indexPath?, countryPath? })` | client |
| `fetchIndex()` | the index manifest (bundled fallback) |
| `fetchCountry(cc)` | `{ schemaMajor, count, entries }` for a country |
| `getPlan(id)` | full canonical entry, or `null` |
| `apply(idOrEntry, adapter='generic', { at })` | adapter output, or `null` (unknown plan, or no price on that date) |
| `registerAdapter(name, fn)` | `this` (chainable) |

Also exported: `resolveEffective(entry, at)`, `countryOf(id)`, `dayString(d)`.

- **Caching:** pass `store` (`{ get, set }`, e.g. wrapping `localStorage`) to
  persist ETags + bodies across sessions; defaults to in-memory.
- **Offline:** on fetch error the client returns the last-good cache, then
  `bundled`; ship a snapshot with your app so it works with no network.
- **Pinning:** point `base` at a versioned GitHub Release instead of `latest`.
