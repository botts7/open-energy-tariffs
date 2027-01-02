# Portale Offerte importer (Italy)

Maps the open data of the [Portale Offerte](https://www.ilportaleofferte.it/portaleOfferte/it/open-data.page),
the official Italian comparator run by Acquirente Unico for ARERA, into canonical v1 entries.

- **Licence:** no standard licence is named. The
  [legal notice](https://www.ilportaleofferte.it/portaleOfferte/it/informazioni-legali.page) says the use
  of the "Open data" section is free ("il cui uso è libero"), and asks to cite the source as
  "Portale Offerte". Entries carry `license: other` and the credit in `meta.notes`.
- **Imported:** free-market electricity offers at a fixed price, for homes, sold nationwide.
- **Who can take an offer:** members, new customers, second homes, a yearly consumption or a contracted power, or
  buying something else too: in `meta.restrictions`, and in the notes.
- **Price scope:** the seller's own prices only, as the file gives them: the yearly fee and the price
  per kWh, which already includes grid losses. Dispatching (CDISPd), network and system charges, excise
  and VAT are billed on top and are **not** included (`priceScope: energy`, `taxBasis: excluded`). Each entry says so in its notes.

## Refresh, every week or two

The site answers 403 to cloud servers, GitHub's runners included, so no workflow can add plans. Run the
importer on your own computer: from a home connection in France, it needed no manual step.

```
git switch main && git pull
git switch -c data/it-refresh
npm install
node importers/portale-offerte-it/run.mjs > it-run.txt
npm run check
```

1. Read `it-run.txt`. For each new or changed plan it gives the conditions found and the seller's own text.
   If the text states a condition that is not listed, or a price that the entry doesn't show, add the phrase to
   `restrictions()` or `WRONG_PRICE` in `map.mjs` and run again. At the end come the offers left out, and why.
2. Commit `tariffs/IT` and `index.json`, not `it-run.txt`, and open the pull request.

If the site answers 403 to you too, open the [data page](https://www.ilportaleofferte.it/portaleOfferte/it/open-data.page)
in a browser, download the three files of the day into one folder (`PO_Offerte_E_MLIBERO_*.xml`,
`PO_Offerte_E_PLACET_*.csv`, `PO_Offerte_G_PLACET_*.csv`) and add `--dir <folder>` to the command. Use them as
published: a shortened copy can lose a condition, such as the provinces of an offer.

`--dry` writes nothing. `--updated 2027-01-01` runs for another day than today.

## Withdrawing plans

Offers close to new customers after a few weeks: on 1 January 2027, half of the plans imported closed
within ten days and all of them within a month. A refresh removes the stored plans of this importer that it did
not import again. Between two refreshes, the `italy-closed-plans` workflow removes those whose subscription
period is over, every Monday. It downloads nothing:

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
| `OFFERTA_SINGOLA` | SI, NO | sold on its own; only with another offer | the field's name, and the descriptions of electricity and gas offers |
| `CONSUMO_MIN`, `CONSUMO_MAX` | | yearly consumption in kWh, 0 = no limit | the descriptions that repeat it |
| `POTENZA_MIN`, `POTENZA_MAX` | | contracted power in kW, 0 = no limit | read from the values |
| F1, F2, F3 | | hours of each band | A §3 |

The operator's technical specification of the file, which lists every code, was not reachable on
1 January 2027. An offer with a code outside this table is left out, never guessed.

## Left out

A run prints how many offers it left out, and why: variable prices; prices that depend on consumption or
change during the contract; regional and local offers; free energy, or one monthly payment that covers everything,
that a seller states only in the offer's name or description; a level of consumption in the name that doesn't say
what it limits; `TIPOLOGIA` 02 components, whose meaning is in none of the documents above; sellers the
files name only by VAT number; a band priced at a fraction of the others.

When a seller has several offers of one name on sale, the one with the latest start date is kept. If two start
that day with different terms, none is kept.

## Caveats

- On national public holidays the whole day is charged at F3 (or F23). The schedule cannot express this.
- `sourceId` is the offer code. It names one version and changes with the price; `meta.id` does not.
- Discounts and bonuses are not stored; the notes say when a seller lists some.
- Many conditions are only in the offer's name or description. They are found with phrases read in the files of
  1 January 2027 (`WRONG_PRICE` and `restrictions()` in `map.mjs`), and quoted in Italian when they need a description.
  A seller can word a condition differently, so read the texts that a run prints before committing.
- Conditions anybody can meet are not restrictions: signing up online, paying by direct debit, a bill by email.
- `TIPOLOGIA_ATT_CONTR` seems to say for which kind of activation an offer is open (change of supplier, new
  connection...), but no document read gives its codes, so it is not used.
