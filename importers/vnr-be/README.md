# V-test importer (Belgium, Flanders)

Maps the fixed-price household electricity offers of the
[V-test data](https://www.vlaamsenutsregulator.be/cijfers/v-test-data-en-energieprijscurves) into
canonical v1 entries. The Vlaamse Nutsregulator, the Flemish energy regulator, publishes them every
month as one workbook with every product of its comparison tool since January 2025.

- **Licence:** Gratis Open Data Licentie (Modellicentie voor gratis hergebruik Vlaanderen v1.0), for
  the datasets under "Cijfers" ([disclaimer](https://www.vlaamsenutsregulator.be/disclaimer)).
  Adapting, publishing and commercial use are allowed, with the regulator's name and the date, and
  without suggesting that it endorses the result.
- **Imported:** fixed products of the latest month. One entry for a single-rate meter, and one for a
  day/night meter when its two rates differ or once did. Earlier months go in `history[]`.
- **Left out:** variable and dynamic products (the schema can't hold an index formula), business
  products, the social tariff and Fluvius's supply of last resort, and injection-only products.

## Run

```
node importers/vnr-be/run.mjs --updated 2027-01-01
```

The monthly refresh (`scheduled-tariffs.yml`) runs it. It prints the products it skipped and why, and
warns about stored plans that are no longer in the V-test. `xlsx.mjs` reads the workbook, so
there is no new dependency.

## Check

```
node importers/vnr-be/check-run.mjs
```

Changes no file. It compares the stored rates with the suppliers' own price sheets, as
[Energieplatform Vlaanderen](https://energieplatform-vlaanderen.be/datasets) reads them (CC BY 4.0, an
independent project), and exits 1 when one differs by more than 0.01 c€/kWh. The monthly refresh runs
it after the import, as a warning that does not block.

- It covers the rates, not the yearly fee, which that dataset doesn't have. The certificate costs
  come from the workbook, unless the sheet has them in its price.
- Only a sheet of the same month as the stored prices is compared. Early in a month some sheets can
  already be newer than the workbook: the run lists the plans it could not compare.
- Nothing from that dataset is stored: its fixed offers are already in the V-test.

## Prices

| Entry | Workbook |
|---|---|
| `import` | energy price + `Kosten groene stroom` + `Kosten WKK`, c€ to € |
| `supply.daily` | `Vaste vergoeding` / 365 |
| `export` | injection price of the product with the same name |
| `controlledLoad` | `Uitsluitend nachtmeter` + the same two costs |

The certificate costs for green power (`groene stroom`) and combined heat and power (`WKK`) come on
top of the energy price for every kWh. Luminus has had 0 there since November 2026, so its
prices can be compared with the others only with the costs added.

The workbook doesn't say what period the fee covers. It is a year: for Bolt Vast in December 2025,
124.4151 € with 6% VAT is 12 times the 10.99 € a month of the supplier's
[price sheet](https://files.boltenergie.be/pricelists/fix/fix_res_el_nl_202512.pdf).

## Caveats

- **Energy part only, excluding VAT.** Network tariffs (with the Flemish capacity charge) and levies
  come on top: `meta.priceScope` is `energy` and `meta.taxBasis` is `excluded`.
- Prices are those of contracts signed in a month. Consecutive months at the same price are one
  period; a month without a usable price is a gap. `history[]` is rebuilt from the workbook on
  each run, so the regulator's corrections get in.
- Day/night hours are not in the workbook. The entries use
  [Fluvius's usual ones](https://www.fluvius.be/nl/aansluitingen/uren-van-het-dag-en-nachttarief),
  weekdays 07:00-22:00 for day, marked `scheduleIsDefault`: some municipalities use 06:00-21:00.
- A negative injection price, or one with a yearly fee, is left out. A fixed product can also have a
  variable injection price, which is not imported.
- Group purchases (`groepsaankoop`) are in the V-test too, and only open to those who signed up;
  the notes of those plans say so. Mega's Testaankoop offer is not one of them: it is open to
  everybody, without membership ([conditions](https://www.test-aankoop.be/woning-energie/gas-elektriciteit-mazout-pellets/simulator/speciale-actie-faq)).
