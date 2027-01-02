# Licensing register

The single place that tracks **every** licence we rely on — data sources, runtime
libraries, map tiles, boundary data, and our own outputs — with the obligation it
imposes and our compliance status. Update this whenever a source or dependency is
added. Display rules + the per-entry model live in [ATTRIBUTION.md](ATTRIBUTION.md);
source research in [SOURCES.md](SOURCES.md).

## 1. Our own outputs

| Artefact | Licence | Notes |
|---|---|---|
| Code / scripts / map | **MIT** | `LICENSE` |
| Community-submitted tariff data | **CC0-1.0** | facts; per-entry `meta.license` |
| Imported tariff data | source's licence | tracked per entry in `meta.license` |

## 2. Tariff data sources

| Source | `meta.source` | Licence | May we redistribute? | Obligation | Status |
|---|---|---|---|---|---|
| AER CDR (AU generic plans) | `cdr` | **`other`** — public Product Reference Data via the AER's sanctioned Consumer Data Right API (no formal open licence; see §7) | ✅ yes (store + display) | **Attribution** "© AER, via CDR Product Reference Data, not endorsed by the AER" wherever shown | ✅ importer + map show it |
| OpenEI URDB / IURDB (US/intl) | `urdb` | **CC0-1.0** | ✅ yes | none (cite OpenEI/NREL as courtesy) | ✅ |
| Octopus Energy (UK) | `octopus` | **No open licence** (ToS forbids distributing content) | ❌ **never** store/redistribute | display only via **on-device runtime fetch**; fixtures/sample use **illustrative** rates | ✅ no real rates committed |
| CRE regulated tariffs (France, EDF Tarif Bleu) | `provider` | **`other`** — no licence stated on data.gouv.fr (`notspecified`); CRE legal notice applies (see §8) | ⚠️ on the CRE notice's terms; confirmation from the CRE outstanding | cite **CRE** + date, link the source, keep the data's integrity | ⚠️ terms carried in `meta.notes` |
| MyElectricalData (France, market offers) | `other` | **CC BY 4.0**, for the rights it holds only (see §9) | ✅ rows whose `source_url` is the supplier's own price sheet | **Attribution** "Source: MyElectricalData (https://www.myelectricaldata.fr), CC BY 4.0, modified" in `meta.notes` | ✅ importer |
| OSINERGMIN (Peru, regulated schedules) | `other` | **ODC-By 1.0** (see §10) | ✅ yes | **Notice** naming the dataset, OSINERGMIN and the licence, in `meta.notes` | ✅ importer |
| Portale Offerte (Italy, fixed-price market offers) | `other` | **`other`** — no standard licence named; the [legal notice](https://www.ilportaleofferte.it/portaleOfferte/it/informazioni-legali.page) says the use of the "Open data" section is free ("il cui uso è libero") | ⚠️ on those terms; accepted by the maintainer (#159) | cite the source as **"Portale Offerte"**; no logos or trademarks | ✅ importer, credit in `meta.notes` |
| Vlaamse Nutsregulator V-test (Belgium, Flanders) | `other` | **`other`** — [Gratis Open Data Licentie](https://www.vlaamsenutsregulator.be/disclaimer) (Modellicentie voor gratis hergebruik Vlaanderen v1.0), for its "Cijfers" datasets only | ✅ yes (adapt, publish, commercial use) | **Attribution** regulator's name + date, no suggestion of endorsement | ✅ importer, in `meta.notes` |
| Community / your own plan | `manual` | **CC0-1.0** | ✅ yes | none | ✅ |

Dynamic providers (Amber, Tibber, Nord Pool, aWATTar, Octopus Agile) are **not
stored** — consumed live from the user's HA price entity (not a licence question).

## 3. Map runtime dependencies (loaded by `map/`)

| Dependency | Licence | How used | Obligation | Status |
|---|---|---|---|---|
| Leaflet (CDN, pinned 1.9.4 + SRI) | **BSD-2-Clause** | map library | keep notice | ✅ |
| d3-delaunay (CDN, pinned 6.0.4 + SRI) | **ISC** | Voronoi polygons | keep notice | ✅ |
| AU postcode centroids + suburb→postcode (`map/au-postcodes.js`, `map/au-suburbs.js`) | **G-NAF Open EULA** (data) / MIT (the [joelkoen/postcodes-au](https://github.com/joelkoen/postcodes-au) tooling) | resolve `coverage.postcodes` → points; suburb search | **attribution**: "Incorporates G-NAF © Geoscape Australia, licensed by the Commonwealth" (shown in map control) | ✅ attributed |
| World country + province polygons (`map/world-countries.js`, `map/provinces.js`) | **Natural Earth — public domain** | shade `coverage.national` plans by country / province | none required (credited as courtesy) | ✅ credited |
| World Bank income/PPP reference (`map/income.js`: PPP factor `PA.NUS.PPP` + GNI/capita PPP `NY.GNP.PCAP.PP.CD`) | **CC BY 4.0** (World Bank Open Data) | PPP-adjusted + affordability lenses in the country ranking | **attribution** "Income/PPP: World Bank (CC BY 4.0)" (shown in the ranking panel) | ✅ attributed |
| Eurostat household electricity prices (`map/baseline.js`: `nrg_pc_204`, band DC, all-taxes-incl, EUR/kWh) | **CC BY 4.0** (Eurostat / European Union) | reference baseline + cross-validation (✓/⚠ ref) in the ranking | **attribution** "Baseline: Eurostat nrg_pc_204 (CC BY 4.0)" (shown in the ranking panel) | ✅ attributed |
| U.S. EIA residential prices (`map/baseline-us.js`: retail-sales sector RES, national + per-state) | **US public domain** (EIA API ToS: attribution, no implied endorsement, no logo, no misrepresentation — all met) | US cross-validation (national in ranking, per-state in modal) | **attribution** "derived from U.S. EIA" (shown) | ⏳ wired; needs `EIA_API_KEY` to bake |
| Foreign-exchange snapshot (`map/fx.js`, dated, build-baked) | rates are **facts** (uncopyrightable); source acknowledged | USD-equiv colour buckets + nominal ranking lens | source "exchangerate-api.com" + `FX_AS_OF` date shown | ✅ attributed |
| OpenStreetMap **tiles** (`tile.openstreetmap.org`) | tiles served under OSM's [tile usage policy](https://operations.osmfoundation.org/policies/tiles/); map **data** ODbL | base map (Street) | **attribution** "© OpenStreetMap contributors" (shown); policy = no heavy/commercial use | ✅ attributed · ⚠️ see §6 |
| CARTO **tiles** (`basemaps.cartocdn.com`, light) | CARTO basemaps, free tier; data ODbL/OSM | base map (Light) | **attribution** "© OpenStreetMap, © CARTO" (shown); free-tier limits | ✅ attributed · ⚠️ see §6 |
| Esri World Imagery **tiles** (`server.arcgisonline.com`) | Esri ArcGIS Online basemap, free for non-commercial web maps | base map (Satellite) | **attribution** "Tiles © Esri" (shown); check Esri terms for commercial use | ✅ attributed · ⚠️ see §6 |
| **ABS POA 2021** postcode boundaries (`geo.abs.gov.au` ArcGIS, fetched on demand) | **CC BY 4.0** (© Commonwealth of Australia, ABS) | real postcode polygon + real plan coverage on focus | **attribution** "© ABS POA 2021 (CC BY 4.0)" (shown) | ✅ attributed |
| **Nominatim / OSM** address geocoding (`nominatim.openstreetmap.org`, button/Enter fallback) | data ODbL; Nominatim [usage policy](https://operations.osmfoundation.org/policies/nominatim/) (low volume, identify via Referer, **on-submit only — NO autocomplete**) | resolve a typed street address → postcode + pin | **attribution** "Address search: Nominatim/OSM" (shown) | ✅ attributed · ⚠️ see §6 |
| **Photon (Komoot) / OSM** address autocomplete (`photon.komoot.io`, debounced typeahead) | data ODbL; Photon is free + built for autocomplete (the per-keystroke path Nominatim forbids) | live address suggestions as the user types | data © OpenStreetMap contributors (covered by the OSM attribution shown); free public instance — heavy/commercial use should self-host | ✅ attributed · ⚠️ see §6 |

## 4. Boundary data (optional, for exact region polygons — `map/boundaries/`)

Only applies once `scripts/build-boundaries.mjs` is run. **Adding a source adds an
attribution obligation** — record it here and surface it in `render.js`.

| Coverage | Source | Licence | Obligation | Status |
|---|---|---|---|---|
| `gsp` (UK DNO) | NESO "GB DNO Licence Areas" | NESO open data | attribute NESO | ⬜ not yet bundled |
| `utility` (US) | EIA / HIFLD service territories | US Gov public domain | cite EIA/HIFLD | ⬜ not yet bundled |
| `postcode` (AU) | ABS POA 2021 | **CC BY 4.0** | attribute ABS | ✅ used LIVE on demand (not bundled) — see §3 |

## 5. Build / dev dependencies

| Package | Licence | Use |
|---|---|---|
| ajv, ajv-formats | **MIT** | schema validation (CI) |
| proj4 | **MIT** | reproject boundary GeoJSON (optional, CI) |

(Nominatim is now also a SHIPPED runtime feature — address search — see §3. Used
on explicit submit only, within the usage policy, attributed in the map.)

## 6. Known follow-ups / watch-items

- **OSM tiles at scale:** the public tile server is fine for a demo but its usage
  policy discourages heavy/commercial traffic. For a popular deployed map, switch
  to a proper tile provider (MapTiler/Stadia/Carto/self-host) — attribution stays.
- **Boundary attributions:** when §4 sources are bundled, add their attribution to
  the map control and tick the status here.
- **AER attribution must travel with the data:** any consumer (not just our map)
  that displays `cdr` entries must show the AER source notice — `meta.notes` carries
  it and `dist` can emit it.

## How we stay within the licences (checklist)

- [x] Per-entry `meta.license`; CI rejects `source: octopus` (never stored) and
      `cdr` without `license: other` (AER CDR PRD; attribute in `meta.notes`).
- [x] No real Octopus rates committed (fixtures/sample use illustrative values).
- [x] AER source attribution shown in the map; recorded in `meta.notes`.
- [x] CDN libs pinned + SRI; OSM attribution shown.
- [ ] Add boundary-source attributions when bundled (§4).
- [ ] Swap tile provider before high-traffic production (§6).

## 7. Why AER CDR data is `other`, not CC BY 4.0

The AER's *website* material is CC BY 4.0, but the **energy plan data** is delivered
through the **Consumer Data Right (CDR) Product Reference Data (PRD) APIs** and is not
attached to a formal open licence. The AER's statement that it is "prevented … from
releasing or broadly sharing this data" and offers "no file-based delivery" is about
the **access method** — it won't publish bulk file dumps — and it explicitly built the
**public, unauthenticated CDR PRD APIs** "to share the Energy Made Easy plan data … to
help developers integrate energy plan information into their applications." That API is
the sanctioned channel and is what our importer uses (`cdr.energymadeeasy.gov.au`).

So we **may** store and display this data (public, non-personal Product Reference Data,
obtained via the sanctioned API; the plan facts are also on retailers' Energy Fact
Sheets), but we must **not** overstate the licence as CC BY 4.0. We therefore record
`license: other`, attribute the AER + CDR, and state we are not endorsed by the AER.

## 8. Why CRE (France) data is `other`, not Etalab 2.0

Entries imported from the CRE's regulated-tariff CSVs used to say the data was under
Licence Ouverte / Etalab 2.0. We have no source for that. data.gouv.fr lists the
[dataset](https://www.data.gouv.fr/datasets/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels)
with `license: notspecified`, and the CRE's
[open-data page](https://www.cre.fr/documents/open-data) calls its datasets freely
reusable ("réutilisables librement") without naming a licence.

What we rely on instead is the CRE's
[legal notice](https://www.cre.fr/mentions-legales-et-politique-de-confidentialite.html),
which allows reproduction of its published pages and documents provided their integrity
is respected and the source and date are cited with a link. We therefore record
`license: other`, name the CRE and the retrieval date, and disclose our one numeric
change (annual fixed charge converted to a daily one). Record Etalab 2.0 only if the CRE
confirms it in writing or on the dataset page.

## 9. MyElectricalData (France): CC BY 4.0 with a condition

[MyElectricalData](https://www.myelectricaldata.fr) puts the prices, subscriptions and dates of its
catalogue under CC BY 4.0
([LICENSE-DATA.md](https://github.com/MyElectricalData/myelectricaldata_new/blob/main/LICENSE-DATA.md)).
The licence covers only the rights it holds: it does not guarantee those of the suppliers, and it
excludes their documents, marketing texts, brands and logos.

We therefore import a price only when its row has a `source_url` on the supplier's own site
([#120](https://github.com/botts7/open-energy-tariffs/issues/120)), and we keep that address, the
reading date and the SHA-256 of the document. EDF's regulated tariffs still come from the CRE (§8).

## 10. OSINERGMIN (Peru): ODC-By

The [dataset page](https://www.datosabiertos.gob.pe/dataset/pliegos-tarifarios-electricidad-aplicables-al-cliente-final)
names the "Open Data Commons Attribution License", without a version; we read it as
[ODC-By 1.0](https://opendatacommons.org/licenses/by/1-0/), the only one published. It is an
attribution licence without share-alike, unlike ODbL from the same publisher. `meta.license` has no
value for it, so entries say `other` and carry the licence's notice and our changes in `meta.notes`.
