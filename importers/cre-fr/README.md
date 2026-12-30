# CRE-FR importer (France — regulated Tarif Bleu)

Maps the French **Tarif réglementé de vente** (EDF *Tarif Bleu*) — published by the
**CRE** as open data on **data.gouv.fr** — into canonical v1 entries.

- **Coverage:** national (Enedis network). One entry per *option × subscribed power*
  (kVA): **Base** (flat), **HP/HC** (two-band Heures Pleines / Heures Creuses) and
  **Tempo** (`kind: "daytype"`: HP/HC rates for blue, white and red days).
- **Licence:** none stated. data.gouv.fr lists the dataset as `notspecified`, so
  entries are written with `meta.license: "other"` + CRE source, date and terms in
  `meta.notes`. See [LICENSING.md §8](../../LICENSING.md).
- **Source:** <https://www.data.gouv.fr/datasets/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels>

## Run

```
node importers/cre-fr/run.mjs --option BASE --updated 2026-06-22
node importers/cre-fr/run.mjs --option HPHC --updated 2026-06-22
node importers/cre-fr/run.mjs --option TEMPO --updated 2026-06-22
```

The CRE CSV URLs are built in, so `--base` is optional (override only if they move).
Writes to `tariffs/FR/national/edf/<plan>.json` — currently **13 plans** (Base 3-15
kVA + HP/HC 6-36 kVA).

## Confirmed against the live files (Feb 2026)

- Columns: `DATE_DEBUT;DATE_FIN;P_SOUSCRITE;PART_FIXE_HT;PART_FIXE_TTC;…` — Base adds
  `PART_VARIABLE_TTC`; HP/HC adds `PART_VARIABLE_HC_TTC` + `PART_VARIABLE_HP_TTC`.
- Dates are **DD/MM/YYYY** (converted to ISO); prices are already **€/kWh** (TTC =
  incl. tax); the fixed part is **€/year**. Only current rows (empty `DATE_FIN`) are
  kept, latest per subscribed power.

## Caveats

- **Heures Creuses windows** aren't in the CRE file (Enedis sets them per
  connection) → the default `22:00–06:00` is used, and the entry says so
  (`import.scheduleIsDefault` and `meta.notes`). The hours
  are also changing for many customers until the end of 2027
  ([CRE FAQ](https://www.cre.fr/fileadmin/Documents/Communiques_de_presse/2025/250206_FAQ_HP-HC.pdf)). Pass real windows via
  `normaliseRows(rows, 'HPHC', { 6: [{from,to}] })` if known.
- **Tempo** off-peak hours are 22:00–06:00 nationwide, so no per-connection caveat
  applies. The entries hold no day colours: clients get those from RTE. They are
  published in `dist/canonical/daytype/`, not in the default bundles.
