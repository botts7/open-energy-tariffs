# OSINERGMIN importer (Peru, regulated tariff schedules)

Maps OSINERGMIN's [tariff schedules for final customers](https://www.datosabiertos.gob.pe/dataset/pliegos-tarifarios-electricidad-aplicables-al-cliente-final)
(one CSV, no key) into canonical v1 entries, one per distributor and schedule.

- **Licence:** Open Data Commons Attribution License (ODC-By), as shown on the dataset page.
  Recorded as `meta.license: "other"`, with the notice and our changes in `meta.notes`
  (LICENSING.md §10).
- **In scope:** option **BT5B, non-residential** (`MO_C53` fixed charge, `MO_C55` energy), for every
  schedule that has a row on the newest date of the file, except Adinelsa's (see below).
- **Not in scope:** residential BT5B, whose price depends on the month's consumption (0-30, 31-140 and
  over 140 kWh, with a step inside the second class), which v1 cannot store; time-of-use options
  BT5F and BT5I, whose hours are not in the file; options with a demand charge.

## Run

```
node importers/pe-osinergmin/run.mjs --updated 2027-01-01
node importers/pe-osinergmin/run.mjs --csv path/to/tarifas_electricidad_0.csv   # offline
```

The portal refuses some automated requests (HTTP 418), so the monthly workflow may not reach it. In
that case, download the CSV from the dataset page in a browser and pass it with `--csv`.

Writes `tariffs/PE/national/<distributor>/<plan>.json`. It reports schedules that are stored but no
longer in force, and does not remove them.

## Units

The file's dictionary gives the energy price in céntimos per kWh and the fixed charge in soles per
month. We store soles per kWh, and the fixed charge as `x 12 / 365` with nine decimals.

## Tax

The file does not say whether it includes VAT (IGV). Two published schedules show that it does not:

- OSINERGMIN's own page for [Pluz Energía Perú](https://www.osinergmin.gob.pe/Tarifas/Electricidad/PliegoTarifario?Id=150000),
  marked "Sin IGV", has the values of the `LIMA NORTE` row of 4 December 2026: 2.18 and 64.57.
- [Luz del Sur's price list](https://cdn.luzdelsur.com.pe/weblds/nuestraempresa/lds_tarifas.pdf) of
  4 November 2026, marked "incluye IGV", gives 2.44 and 72.02 for Lima Sur. Without the 18 % tax that
  is 2.07 and 61.03, the values of the `LIMA SUR` row of the same day.

Hence `taxBasis: "excluded"`.

## Distributor names

The dictionary does not name the codes of `CO_EMPRESA`. `COMPANIES` in `map.mjs` matches them by
code and schedule names with OSINERGMIN's lists of distributors
([resolution 185-2026-OS/CD](https://busquedas.elperuano.pe/dispositivo/EX/2565592-1), article 1,
and the [2023 distribution yearbook](https://cdn.www.gob.pe/uploads/document/file/7549014/6411602-capitulo-5-distribucion-de-energia-electrica-2023.pdf), section 5.1).
For Pluz and Luz del Sur the prices above confirm the match. `PME` (one schedule, COPAL URCO) is in
neither list, so it is skipped and reported.

## Adinelsa

Adinelsa (`ADIL`) is left out (`WITHHELD` in `map.mjs`) until its current prices are checked against a
published price list. Its 23 energy prices (2.01 to 2.28 PEN/kWh) are far above those of the other distributors (at
most 1.33). The file itself explains this by the cost of its networks, which serve rural systems. On
4 December 2026, for option BT2, which prices energy and networks apart:

| | Adinelsa | Other imported distributors |
|---|---|---|
| Off-peak energy, `MO_C25` (céntimos/kWh) | 24.78 to 30.93 | 25.12 to 59.72 |
| Distribution capacity, `MO_C27` (soles/kW-month) | 289.08 to 295.44 | 56.16 to 127.29 |

BT5B puts both in one price per kWh. Adinelsa's prices are at this level in every version since January
2024.

Adinelsa publishes its own schedules as spreadsheets on its
[tariff page](https://qasportal.adinelsa.com.pe/adinelsaweb/gestion-comercial/tarifas/) (filter
"Pliego Tarifario"; the copy read on 2 January 2027 stops at May 2024). Their regulated sheets ("Reg")
were compared with the same dates in this file, for the 23 schedules:

- 4 January, 4 February and 4 April 2024: both charges are identical.
- 1 and 4 May 2024: fixed charges are identical, energy prices differ by at most 0.10 céntimos/kWh.

The same spreadsheets have a second sheet ("MCTER") with much lower prices. They include the
compensation of [decree 027-2016-EM](https://www.congreso.gob.pe/Docs/DGP/DIDP/files/ds_027-2016-em.pdf),
which applies to residential customers only, so it does not change the non-residential prices here.

## Old prices

The file goes back to January 2024 but lacks some months: it has no row for March or June 2026, for
example. The first import therefore stores the current price only. Later runs add each newer version
to `history[]` and record it for one month at most, so a month absent from the file has no
known price instead of a guessed one.
