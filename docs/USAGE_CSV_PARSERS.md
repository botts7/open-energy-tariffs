# Adding a usage-CSV parser (community)

The map's "Compare to my usage" uploader reads most files with one general reader,
`map/usage-file.js`:

- Australian **NEM12** files (any interval length, kWh, Wh or MWh, several registers);
- **one row per day** with a column per interval (24, 48, 96 or 288 columns);
- **one row per reading**, with the date and time in one or two columns, `DD/MM/YYYY`,
  `MM/DD/YYYY` or ISO dates, commas, semicolons or tabs, decimal commas, and a separate
  column or row type for solar export.

It refuses a file it can't be sure about and says why, because a wrong guess gives a wrong
yearly cost. For a format it can't read, add a parser. The uploader tries added parsers first.

## What a parser is

```js
OET.registerUsageParser({
  id: 'my-distributor',                 // unique slug
  label: 'My Distributor interval export',
  detect(text) { return /* true if this file is your format */; },
  parse(text)  { return /* a result object, or null */; },
});
```

`detect(text)` gets the raw file text and returns `true`/`false` (keep it cheap —
look at the header row). `parse(text)` returns:

```js
{
  profile: { weekday: [24], weekend: [24] },  // REQUIRED: avg kWh per hour-of-day
  annualKwh,                                   // REQUIRED: estimated total kWh/yr
  exportKwh,        // optional: annual solar export kWh (feed-in credit)
  days,             // optional: number of days in the file
  warnings,         // optional: sentences without the full stop, shown to the user
  duplicates,       // optional: count of duplicate rows you skipped (shown to the user)
  hasExport,        // optional: bool
}
```

The cost engine does the rest — it costs your `profile` against **each plan's own**
time-of-use bands. You only have to turn the file into that profile.

### Helpers you can reuse
- `OET.readUsageText(text)` — the general reader. Often enough after you rename a header or
  drop a few lines from the text.
- The `profile` is **average kWh in each hour** (weekday & weekend separately); the
  engine annualises with ~261 weekdays + ~104 weekend days.
- Optional `profile.peaks`: the highest kW per month (index 0-11), as
  `{ weekday: [24], weekend: [24] }`. The helpers above fill it in. It prices plans with a
  demand charge; without it, a typical peak for the yearly kWh is used.

## How to contribute

1. Add `map/usage-parsers/<your-format>.js` with a single `OET.registerUsageParser({…})`.
2. Add a `<script src="usage-parsers/<your-format>.js"></script>` line in `map/index.html`
   (after `usage-file.js`).
3. Include a **small, anonymised** sample file under `map/usage-parsers/samples/`
   (strip NMI / meter serial / address) so reviewers can verify it.
4. Open a PR describing the distributor/retailer and where the export comes from.

`map/usage-file.js` is the reference example. Keep parsers pure (no network, no DOM) so they stay testable.
