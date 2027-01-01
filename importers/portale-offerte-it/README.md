# Portale Offerte importer (Italy)

Maps the open data of the [Portale Offerte](https://www.ilportaleofferte.it/portaleOfferte/it/open-data.page),
the official Italian comparator run by Acquirente Unico for ARERA, into canonical v1 entries.

- **Licence:** no standard licence is named. The
  [legal notice](https://www.ilportaleofferte.it/portaleOfferte/it/informazioni-legali.page) says the use
  of the "Open data" section is free ("il cui uso è libero"), and asks to cite the source as
  "Portale Offerte". Entries carry `license: other` and the credit in `meta.notes`.
- **Imported:** free-market electricity offers at a fixed price, for homes, sold nationwide.
- **Price scope:** the seller's own prices only, as the file gives them: the yearly fee and the price
  per kWh, which already includes grid losses. Dispatching (CDISPd), network and system charges, excise
  and VAT are billed on top and are **not** included (`taxBasis: excluded`). Each entry says so in its notes.

## Run

```
node importers/portale-offerte-it/run.mjs --updated 2027-01-01
node importers/portale-offerte-it/run.mjs --updated 2027-01-01 --dir <folder>
```

The site refuses some automated clients. When it does, download the three files in a browser (free-market
electricity XML, and the two PLACET offer CSVs, electricity and gas) and pass their folder with `--dir`.
The importer is not in the monthly refresh for that reason. Use the files as published: a shortened copy
can lose a condition, such as the provinces of an offer.

## Withdrawing plans

Offers close to new customers after a few weeks. A run removes the stored plans of this importer that it
did not import again. Between two runs, this removes those whose subscription period is over, and downloads nothing:

```
node importers/portale-offerte-it/run.mjs --expired
```

The closing date is read from the sentence "For contracts signed from … to …" in `meta.notes`. No plan is removed
when the files give none to import.

## Codes

Meanings come from the operator's own documents, linked on the site:
[annual cost rules v3.02](https://www.ilportaleofferte.it/portaleOfferte/resources/cms/documents/0454630f91f697f68d9613308b0803dc.pdf) (A) and
[price indicator rules v2.0](https://www.ilportaleofferte.it/portaleOfferte/resources/cms/documents/0f7a9b80925931637af9050c90350ee2.pdf) (B).

| Field | Code | Meaning | From |
|---|---|---|---|
| `TIPOLOGIA_FASCE` | 01, 91, 03 | one band, two (F1, F23), three (F1, F2, F3) | A §3.3.1 |
| `FASCIA_COMPONENTE` | 01, 02, 03, 91 | F1 (or the single band), F2, F3, F23 | read from the files: each band type uses one set |
| `MACROAREA` | 01, 02, 04, 06 | fixed fee, fee per kWh, energy, renewable energy; the operator adds them up | A §3.3 |
| `UNITA_MISURA` | 01, 03 | EUR/year, EUR/kWh | A §3.3.1; 01 also from the sellers' descriptions |
| `TIPO_DISPACCIAMENTO` | 14 | the regulated CDISPd charge | B §6.1 |
| `TIPO_CLIENTE`, `TIPO_OFFERTA` | 01, 01 | home; fixed price | read from the offers' descriptions |
| F1, F2, F3 | | hours of each band | A §3 |

The operator's technical specification of the file, which lists every code, was not reachable on
1 January 2027. An offer with a code outside this table is left out, never guessed.

## Left out

A run prints how many offers it left out, and why: variable prices; prices that depend on consumption or
change during the contract; regional and local offers; offers for some levels of consumption, or sold only
with another product; free energy, limits on consumption and limits on who can sign that a seller states only in the offer's
name or description; `TIPOLOGIA` 02 components, whose meaning is in none of the documents above; sellers the
files name only by VAT number; a band priced at a fraction of the others.

When a seller has several offers of one name on sale, the one with the latest start date is kept. If two start
that day with different terms, none is kept.

## Caveats

- On national public holidays the whole day is charged at F3 (or F23). The schedule cannot express this.
- `sourceId` is the offer code. It names one version and changes with the price; `meta.id` does not.
- Discounts and bonuses are not stored; the notes say when a seller lists some.
- The text rules are a list of phrases found in the files of 1 January 2027 (`IN_NAME` and `IN_TEXT` in `map.mjs`).
  A seller can word a condition differently, so read the names and descriptions of new offers before committing them.
- Limits on the contracted power have no field: they are in the notes.
