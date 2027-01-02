# Contributing a tariff

Plans are public information — but **never include personal data** (account
number, NMI/MPAN/meter id, address, name). Only the plan *structure*.

## Add a plan

1. Copy an existing entry under `tariffs/<COUNTRY>/<REGION>/<provider>/<plan>.json`.
2. Fill `meta`: `id` (kebab `country-region-distributor-provider-planslug`,
   unique), `schemaVersion` `"1"`, country ISO-2, provider, plan, currency ISO-4217,
   `source`, `license`, `timezone` (IANA), `updated` YYYY-MM-DD.
3. Fill `tariff` (interval-based — see `schema/v1/tariff.schema.json`):
   - `kind`: `flat` (then `import.flatRate`) or `tou` (then `import.bands` +
     `import.schedule`).
   - `import.schedule[]` paints bands by **time intervals**:
     `{ "days": "all"|"weekday"|"weekend"|["mon",…], "from": "HH:MM", "to": "HH:MM",
     "band": "<band id>" }`. Times are local to `meta.timezone`; `from > to` wraps
     midnight. This is lossless — use real boundaries (e.g. `15:30`), not rounded.
   - Optional: `supply.daily` (daily charge), `export` (solar feed-in),
     `controlledLoad[]`, `seasons[]`.
4. Validate + build: `npm install` then `npm run check`
   (runs tests + `pii` scan + `validate` = ajv + unique-id + compliance, then
   `build` regenerates `index.json`). CI runs all of this on every PR; the **PII
   scan** rejects any account/meter/identity data.
5. Set `meta.verified: true` only if you confirmed the rates against an
   authoritative source/bill, and add `meta.verifiedAgainst`; otherwise leave `false`.

## Describe a provider (optional)

`meta.provider` is the retailer's name as free text. To say which company it is, add
`providers/<COUNTRY>/<slug>.json` (see `schema/v1/provider.schema.json` and
`providers/FR/edf.json`) and point to it with `meta.providerId`, e.g. `"fr-edf"`.

- The id is the country and the slug, so `fr-edf` is always `providers/FR/edf.json`.
- Only `id` and `name` are required. `name` is the brand; `legalName`, `country` and
  `identifiers` describe the company behind it. Two brands of one company are two
  records with the same number.
- Take company numbers from the official register or the retailer's legal notice.
- The Swiss, Danish and US importers find the record from the provider's name
  (`importers/_lib/providers.mjs`). After adding a record for entries that already exist, run
  `node scripts/backfill-provider-id.mjs`.
- `logo` is a link. Don't copy logo files into the repo.
- `energyMixes` is where the electricity comes from, for everything the retailer sells, with
  one item per year. Add a year, don't replace the previous one. Copy the published shares
  and link the page in `sourceUrl`. Leave out what is not published: a missing source is
  unknown, not 0. Use `other-green` and `other-fossil` only for what is not broken down.
  The mix of a single plan goes in the plan's `meta.energyMixes`, with the same sources; its
  `year` and `sourceUrl` are optional. Use it only when the source gives a share for that plan:
  a plan name such as "Green" is not one.

`npm run validate` fails if a `meta.providerId` has no matching record.

## Rules

- One plan per file. `meta.id` is unique across the repo; file path mirrors
  country/region/provider/plan.
- Every band `id` must be referenced by the schedule; leave no time unpainted.
- Live prices (Amber, Tibber, Nord Pool, Octopus Agile) are **not** accepted as
  presets (see `SOURCES.md`).
- A price that follows an index (monthly, quarterly, hourly or quarter-hourly) is stored
  as its formula (`kind: "indexed"`), never as the price of one period. A plan that needs
  more than one index per band, a floor, a cap or an extra term is not accepted. Don't store index values or
  forecasts. The formula is before taxes (`meta.taxBasis: "excluded"`).
- Keep rates in the plan's native currency (`meta.currency`); the display symbol
  is the consuming app's concern.
- When the prices are only one part of the bill, set `meta.priceScope`: `energy` (network
  charges come on top) or `network` (the energy comes on top). The map then leaves the
  plan out of its comparisons with complete prices. Leave it out when the source doesn't say.
- When only some customers can take the plan (members, new customers, homes under 5,000 kWh a
  year), list the conditions in `meta.restrictions`, and in `meta.notes` too. The map then shows them
  and doesn't mark the plan as cheapest. Write a condition that fits no type as `other`, with its text.
- When the source says until when new customers can take the plan, set `meta.availableUntil`.
  Don't use it for the end of a price or the length of a contract.
- **Licensing:** `manual`/`urdb` entries are `CC0-1.0`; `cdr` (AER) entries are
  `other` (public CDR Product Reference Data — see `LICENSING.md`). **Never** paste
  Octopus (or other non-redistributable) data into a stored entry — `source:
  "octopus"` is rejected by the schema; real Octopus rates are imported on-device
  only. **Copyleft / share-alike data (CC-BY-SA, ODbL) is rejected from core** — it
  belongs in the [extended repo](https://github.com/botts7/open-energy-tariffs-extended).
  See `ATTRIBUTION.md`.

## Keeping a plan private

Don't want to share it? Don't PR it — your app stores your own tariff locally.
This repo is only for plans you choose to contribute.

## Add a whole data source (an endpoint to import)

This is how coverage scales — point us at a regulator / open-data portal / utility
feed and we build a reproducible importer (like the AU/CH/DK/FR/TW/CO ones).
**You describe the source; you don't submit code our build runs.** Either:

1. **Issue form** — *New issue → "Add a data source"* (easiest), or
2. **Manifest PR** — add `sources/<country>-<name>.json` matching
   `schema/source-manifest.schema.json` (see `sources/_example.json`). CI's
   `submission` workflow validates it (`npm run validate:submission`).

### Licence decides routing

| Bucket | Licences | Goes to |
|---|---|---|
| **Permissive** | CC0, CC-BY, ODC-By, Etalab 2.0, OGL, OGDL, opendata.swiss open, public-domain | **core** |
| **Share-alike** | CC-BY-SA, ODbL | **extended** repo (opt-in) |
| **Rejected** | non-commercial, all-rights-reserved, unknown | not accepted |

### What happens next (review pipeline)

1. **Automated gate** — manifest schema + **licence allow-list** + HTTPS; then for
   the importer: `schema/v1` + **PII scan** + **cross-check** vs the Eurostat / EIA /
   World-Bank reference (wild divergence is flagged).
2. **Human review** — a maintainer confirms the licence, attribution, and sanity.
   **Nothing auto-merges.**
3. Data enters **badged `experimental`/`beta` (unverified)** — shown with the data
   warning until corroborated, so it's never presented as gospel.

We never run submitter-authored code in the trusted build; importers are written /
reviewed by maintainers (or a declarative `fieldMap`), fetched over HTTPS with
size/time limits, every gate green before merge.

### Building the importer (maintainers)

1. **Find the table or API** and check you can reach it. Most national statistics
   offices have a key-less one (PxWeb, OData, SPARQL, CKAN, Socrata, REST/JSON, CSV).
2. **Build** `importers/<name>/{fetch,map,run}.mjs` + `map.test.mjs`, mirroring an
   existing importer. Keep `map` pure and unit-tested; `fetch` does the I/O.
   Write files with `writeEntryIfChanged` (`importers/_lib/write.mjs`), which keeps old
   prices in `history[]`; for statistics, pass the length of a period as `periodMonths`.
3. **Pick where it runs:**
   - *Reachable from your machine* → run
     `node importers/<name>/run.mjs --updated YYYY-MM-DD`, then `npm run check`, and
     commit `tariffs/**` + `index.json`.
   - *Only reachable from CI* → add a step to `.github/workflows/import-data.yml`,
     unit-test the parser with a synthetic fixture, then run the **import-data**
     workflow and review the data PR it opens.
   - *Copyleft (CC-BY-SA / ODbL)* → build it in the
     [extended repo](https://github.com/botts7/open-energy-tariffs-extended) instead;
     core CI rejects copyleft licences.
4. **Replace** any "calibrated estimate" placeholder for that country.
