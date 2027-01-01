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

## Add a supplier

Once its rows have a `source_url`, open the price sheet, compare a few prices, and add the
supplier and its web domain to `SHEET_HOSTS` in `map.mjs`.

## Caveats

- `meta.updated` is the day MyElectricalData read the price sheet; `meta.sourceSha256`
  is the SHA-256 of the file, since the same address can later serve another edition.
- The dates are those between which a contract can be signed at these prices. When an offer ends, its
  entry stays as it is: remove it, or let the next prices move it to `history[]`.
- The source rounds the monthly subscription to the cent, so the yearly amount can differ from the
  price sheet by a few cents.
- Off-peak hours are not stated: the default 22:00-06:00 is used and marked `scheduleIsDefault`.
