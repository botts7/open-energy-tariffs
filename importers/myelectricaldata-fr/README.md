# MyElectricalData importer (France, market offers)

Maps the [MyElectricalData](https://www.myelectricaldata.fr) catalogue of French offers into
canonical v1 entries.

- **Licence:** CC BY 4.0, for the rights MyElectricalData holds only
  ([LICENSE-DATA.md](https://github.com/MyElectricalData/myelectricaldata_new/blob/main/LICENSE-DATA.md),
  [LICENSING.md §9](../../LICENSING.md)).
- **Imported:** Base and HP/HC offers on sale that day, one entry per option and subscribed power.
- **Left out:** rows with no `source_url`, or one that is not on the supplier's own site; EDF's
  regulated tariffs (`importers/cre-fr`); weekend, seasonal and other options; past prices.
  A run prints how many rows it left out, and why.

## Run

```
node importers/myelectricaldata-fr/run.mjs --updated 2027-01-01
```

The monthly refresh (`scheduled-tariffs.yml`) runs it. One warning lists the stored plans that
today's catalogue no longer returns.

## Check

```
node importers/myelectricaldata-fr/check-run.mjs
```

Changes no file. It compares two independent readings of EDF's regulated tariffs, the CRE entries and
MyElectricalData's reading of EDF's own sheets, and exits 1 when they disagree. It also downloads
each price sheet and says whether its address still serves the file the prices were read in. The monthly
refresh runs it last, as a warning that does not block.

A supplier can replace a sheet at the same address. The checksum shows it, but does not keep the
old edition: a `source_url` that is a dated copy on web.archive.org does, and the importer accepts
one when the copied address is on the supplier's own site.

## Add a supplier

Once its rows have a `source_url`, open the price sheet, compare a few prices, and add the
supplier and its web domain to `SHEET_HOSTS` in `map.mjs`. If it has a record in `providers/FR`,
add its id to `PROVIDER_IDS` too, so that its plans get `meta.providerId`.

## Caveats

- `meta.updated` is the day MyElectricalData read the price sheet; `meta.sourceSha256`
  is the SHA-256 of the file, since the same address can later serve another edition.
- The dates are those between which a contract can be signed at these prices. When an offer ends, its
  entry stays as it is: remove it, or let the next prices move it to `history[]`.
- The source rounds the monthly subscription to the cent, so the yearly amount can differ from the
  price sheet by a few cents.
- Off-peak hours are not stated: the default 22:00-06:00 is used and marked `scheduleIsDefault`.
