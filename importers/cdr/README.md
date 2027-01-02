# AU-CDR importer (AER generic plans)

Maps Australian **Consumer Data Right** energy *generic plan* data into the
canonical schema (`schema/v1`). This is the **first importer** and the strongest
data source for AU (no auth, covers AGL + every NECF retailer + VIC).

## Source & licence

- **Host:** per-retailer under the AER, e.g. `https://cdr.energymadeeasy.gov.au/<retailer>`.
  Discover base URIs from the AER *"Energy Retailer Base URIs and CDR Brands"*
  list, or the community list `github.com/jxeeno/energy-cdr-prd-endpoints`.
- **Endpoints:** `GET /cds-au/v1/energy/plans` (**`x-v: 1`**) and
  `GET /cds-au/v1/energy/plans/{planId}` (**`x-v: 3`** — a lower version 406s).
  **No auth.** The base URI includes the retailer code, e.g.
  `https://cdr.energymadeeasy.gov.au/ergon`.
- **Licence:** AER plan data comes via the public CDR Product Reference Data API; public data, not a formal open licence (recorded as `other`, *not* CC BY 4.0). Imported entries are written with
  `meta.source: "cdr"`, `meta.license: "other"`, and the AER attribution
  notice in `meta.notes`. See `../../ATTRIBUTION.md`.

## Files

| File | Role |
|---|---|
| `map.mjs` | **Pure** `mapPlanDetail(detail, {updated}) -> canonical entry` (+ helpers). No I/O — testable, also reusable by the SDK on-device. |
| `fetch.mjs` | `fetchPlans(baseUri)` / `fetchPlanDetail(baseUri, planId)` — sets `x-v:1`. |
| `run.mjs` | Build-time CLI: fetch → map → write under `tariffs/AU/`. |
| `fixtures/` | A **real** capture (Ergon Tariff 12D) + its expected canonical output. |
| `map.test.mjs` | Asserts the mapping, the inclusive→exclusive end-time rule, **and** schema/v1 validity. |

## Run

```sh
npm install
node importers/cdr/run.mjs --base https://cdr.energymadeeasy.gov.au/<retailer> \
     --updated 2026-06-20 [--limit 50] [--dry]
npm run validate    # schema + unique-id + compliance
npm run build       # regenerate dist/ + index.json
```

## Which retailers

`run-au.mjs` imports every code in the AER's list that returns electricity plans. Plans
whose price follows the wholesale market are left out, because the feed only holds an
estimate for them: Amber Electric's and Flow Power's market plans and Ezi Power's "Ezi Market" plans.

## Which provider is which

The importer sets `meta.providerId` from the feed's `brand` code (`globird` gives
`au-globird`), because one retailer can write its `brandName` in several ways.
`meta.provider` keeps the name as published. A brand with no record in `providers/AU/` is
imported without `providerId`; once the record is added, the next run fills it in.

Company names and numbers in `providers/AU/` come from the AER's public register of
authorised retailers. They are left out when a brand belongs to several companies (AGL,
ENGIE, Lumo, ActewAGL) or when the register doesn't name the brand.

## Green share of a plan

`intrinsicGreenPower.greenPercentage` goes in `meta.energyMixes` as `other-green`. It is a
fraction, so `"1"` is 100 %. Most GreenPower plans leave it out: that means unknown, not 0 %,
and the importer doesn't guess it from the plan's name or text. An incremental run doesn't
re-read unchanged plans, so it only picks up a share the retailer adds when the plan's
`lastUpdated` changes too.

## Last day to sign up

`effectiveTo` goes in `meta.availableUntil`, also for unchanged plans. About 6 % of the plans on
offer have one. It often means "renewed then", not "gone": on 2 January 2027 all 1,276 plans in the lists
with a past `effectiveTo` had a newer version on sale. So the map shows the date, and only an import
removes or renews a plan.

## Which plan is which

Rules in `identity.mjs`, used by `run-au.mjs`:
- Outside Victoria a planId is an offer number plus a version (`RED552800MRE` + `22`).
  The offer number is the plan's identity: a new version or a new name updates the same
  file and keeps its `meta.id`.
- Victoria issues a new number for every change. A renumbered plan continues the stored
  one only if nothing else could be meant: one stored plan and one plan on sale with that
  name and network, the same customer type, and the same kind of tariff. Otherwise it is
  one plan withdrawn and another added.
- A new plan's id is its name plus its offer number, because retailers sell one name as
  several offers (customer type, controlled load, tariff type). Ids given out before this
  rule are kept.
- The retailers' "current" lists also hold ended plans and replaced versions. Those are
  not imported.
- `tariff.validFrom` is the retailer's `effectiveFrom`, as an Australian date. It stays the
  same when a new version keeps the price, because it says since when the price applies.

## Old prices

When a new version changes the price, the old price moves to `history[]`
(rules: `../_lib/history.mjs`):
- it ends the day before the new price starts if the new version directly follows the old
  one (`...MRE22`, then `...MRE23`);
- otherwise a version may have been missed, so it ends no later than the last import that
  saw it on sale. The days in between have no known price;
- a difference within the same planId is a correction and is not recorded.

## Removing withdrawn plans

`run-au.mjs --prune` (used by the weekly workflow) deletes files for plans that are no
longer in the retailers' current lists; `--prune-only` does that without importing.
The rules are in `prune.mjs`:
- nothing is deleted if any retailer's list failed or came back incomplete;
- a listed plan is kept even if its detail was skipped or failed;
- a provider with nothing left on offer is kept and reported, because the AER host
  answers an unknown retailer code with an empty list. Check it, then pass
  `--allow-empty "<provider>"`.

## Demand charges

`demand.mjs` maps `demandCharges[]` to `tariff.demand[]`. The structured fields are
unreliable, so it reads the name and description first:
- season, days and hours in the text win over `startDate`, `days` and `startTime`;
- the amount decides between a daily and a monthly price, because `chargePeriod` and the
  labels contradict each other (daily prices stay under $1 per kW, monthly ones are over $2);
- a charge of 0 is not stored. Kogan, Powershop, Lumo and Red Energy publish plans like that.

Hours that the source doesn't give are left out of the entry.

## Verified against a real capture (2026-06-20)

Tested against a live Ergon plan detail. Real-shape fixes already folded in:
- `tariffPeriod[].dailySupplyCharge` is **singular** (not `dailySupplyCharges`).
- `timeOfUse.endTime` is **inclusive** (`"20:59"` ⇒ exclusive `"21:00"`; wraps
  past midnight are kept as `from > to`).
- Detail endpoint requires **`x-v: 3`**; the list uses `x-v: 1`.
- Solar `singleTariff` carries `rates[].unitPrice` (handled).
- `geography.includedPostcodes`/`excludedPostcodes` → `meta.coverage` (for maps).

Read by `charges.mjs` and `map.mjs`:

- `tariffPeriod[]` after the first become `seasonal[]` where they charge something else.
  Periods with only a demand charge go to `demand[]`.
- `rates[]` with several blocks become `tiers[]`. A first step under 365 kWh "per year" is per day.
- `GUARANTEED` discounts become `discounts[]`; conditional ones are left out. Rates stay before the discount.
- `MEMBERSHIP` fees become `fees[]`, without GST. Fees are the only amounts the feed gives with GST.

Not read yet: time-varying and stepped solar feed-in, and steps or times within controlled load.
