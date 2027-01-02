import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { DATA_PAGE, fileLinks, parseOffers, sellerNames } from './fetch.mjs';
import { mapOffers, withdrawn } from './map.mjs';

// The shape of the real files, with invented sellers and prices.
const price = (value, unit, band, extra = '') =>
  `<IntervalloPrezzi>${band ? `<FASCIA_COMPONENTE>${band}</FASCIA_COMPONENTE>` : ''}<PREZZO>${value}</PREZZO><UNITA_MISURA>${unit}</UNITA_MISURA>${extra}</IntervalloPrezzi>`;
const component = (area, prices, kind = '01') =>
  `<ComponenteImpresa><NOME>x</NOME><TIPOLOGIA>${kind}</TIPOLOGIA><MACROAREA>${area}</MACROAREA>${prices}</ComponenteImpresa>`;
const FEE = component('01', price('146.0', '01'));
const offer = ({
  code = 'A1', seller = '00000000001', name = 'Luce &amp; Casa', text = '', client = '01', type = '01', alone = 'SI', bands = '01', from = '01/12/2026', to = '31/01/2027',
  components = FEE + component('04', price('0.20', '03', '01')), dispatching = '<TIPO_DISPACCIAMENTO>14</TIPO_DISPACCIAMENTO><NOME>CDISPd</NOME>', extra = '<ZoneOfferta/><CaratteristicheOfferta/>',
} = {}) => `<offerta>
  <IdentificativiOfferta><PIVA_UTENTE>${seller}</PIVA_UTENTE><COD_OFFERTA>${code}</COD_OFFERTA></IdentificativiOfferta>
  <DettaglioOfferta><OFFERTA_SINGOLA>${alone}</OFFERTA_SINGOLA><TIPO_CLIENTE>${client}</TIPO_CLIENTE><TIPO_OFFERTA>${type}</TIPO_OFFERTA><NOME_OFFERTA>${name}</NOME_OFFERTA><DESCRIZIONE>${text}</DESCRIZIONE><DURATA>12</DURATA></DettaglioOfferta>
  <ValiditaOfferta><DATA_INIZIO>${from}_00:00:00</DATA_INIZIO><DATA_FINE>${to}_23:59:59</DATA_FINE></ValiditaOfferta>
  <TipoPrezzo><TIPOLOGIA_FASCE>${bands}</TIPOLOGIA_FASCE></TipoPrezzo><Dispacciamento>${dispatching}</Dispacciamento>${components}${extra}</offerta>`;
const xml = (...offers) => `<?xml version="1.0" encoding="UTF-8"?>\n<ListaOfferteMercatoLibero xmlns="urn:x">${offers.join('')}</ListaOfferteMercatoLibero>`;
const sellers = sellerNames('denominazione,codice_fiscale,p_iva\r\nSocietà Luce S.p.A.,00000000001,00000000001\r\n');
const TODAY = '2027-01-01';
const run = (offers, today = TODAY) => mapOffers({ offers: parseOffers(xml(...offers.map(offer))), sellers }, { today });
const one = (o) => { const { entries, skipped } = run([o]); assert.equal(entries.length, 1, JSON.stringify(skipped)); return entries[0]; };

const energy = (...bands) => FEE + component('06', bands.map(([b, p]) => price(p, '03', b)).join(''));
const TRI = { bands: '03', components: energy(['01', '0.22'], ['02', '0.21'], ['03', '0.19']) };
const BI = { bands: '91', components: energy(['01', '0.22'], ['91', '0.19']) };

test('one band: a flat plan that states its scope and its source', () => {
  const { meta, tariff } = one({});
  assert.equal(meta.id, 'it-societa-luce-s-p-a-luce-casa-monorario');
  assert.equal(meta.plan, 'Luce & Casa (monorario)');
  assert.equal(meta.sourceId, 'A1');
  assert.equal(meta.license, 'other');
  assert.equal(meta.taxBasis, 'excluded');
  for (const text of ['Source: Portale Offerte', 'NOT included', 'CDISPd', 'VAT', 'from 2026-12-01 to 2027-01-31', '12 months']) assert.ok(meta.notes.includes(text), text);
  assert.deepEqual(tariff, { kind: 'flat', validFrom: '2026-12-01', supply: { daily: 0.4 }, import: { flatRate: 0.2 } });
});

test('the seller components are added up', () => {
  const { tariff } = one({ components: FEE + FEE + component('04', price('0.20', '03', '01')) + component('02', price('0.01', '03', '01')) + component('06', price('0.005', '03', '01')) });
  assert.equal(tariff.supply.daily, 0.8);
  assert.equal(tariff.import.flatRate, 0.215);
});

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const onDay = (days, d) => days === 'all' || (days === 'weekday' ? DAYS.indexOf(d) < 5 : days === 'weekend' ? DAYS.indexOf(d) > 4 : days.includes(d));
const bandsAt = (tariff, d, time) => tariff.import.schedule.filter((i) => onDay(i.days, d) && i.from <= time && time < i.to).map((i) => i.band).join();

test('two and three bands follow the official hours and cover the week once', () => {
  const tri = one(TRI).tariff, bi = one(BI).tariff;
  assert.deepEqual(tri.import.bands.map((b) => [b.id, b.rate, b.role]), [['f1', 0.22, 'peak'], ['f2', 0.21, 'shoulder'], ['f3', 0.19, 'offpeak']]);
  assert.deepEqual(bi.import.bands.map((b) => [b.id, b.rate]), [['f1', 0.22], ['f23', 0.19]]);
  for (const d of DAYS) for (let h = 0; h < 24; h++) {
    const time = `${String(h).padStart(2, '0')}:00`, week = DAYS.indexOf(d) < 5;
    const expected = week && h >= 8 && h < 19 ? 'f1' : d !== 'sun' && h >= 7 && h < 23 ? 'f2' : 'f3';
    assert.equal(bandsAt(tri, d, time), expected, `${d} ${time}`);
    assert.equal(bandsAt(bi, d, time), expected === 'f1' ? 'f1' : 'f23', `${d} ${time}`);
  }
  assert.match(one(TRI).meta.notes, /public holidays/);
  assert.doesNotMatch(one({}).meta.notes, /public holidays/);
});

test('whatever the model or the documented codes do not cover is left out, with its reason', () => {
  const cases = [
    [{ client: '02' }, /not for homes/],
    [{ type: '02' }, /not a fixed price/],
    [{ extra: '<RiferimentiPrezzoEnergia><IDX_PREZZO_ENERGIA>12</IDX_PREZZO_ENERGIA></RiferimentiPrezzoEnergia>' }, /price index/],
    [{ alone: 'NO' }, /not sold on its own/],
    [{ extra: '<ZoneOfferta><REGIONE>01</REGIONE></ZoneOfferta>' }, /not nationwide/],
    [{ extra: '<ZoneOfferta><PROVINCIA>021</PROVINCIA></ZoneOfferta>' }, /not nationwide/],
    [{ extra: '<CaratteristicheOfferta><CONSUMO_MAX>2000</CONSUMO_MAX></CaratteristicheOfferta>' }, /levels of consumption/],
    [{ extra: '<ComponentiRegolate><CODICE>01</CODICE></ComponentiRegolate>' }, /regulated component/],
    [{ dispatching: '<TIPO_DISPACCIAMENTO>99</TIPO_DISPACCIAMENTO><VALORE_DISP>0.01</VALORE_DISP>' }, /dispatching/],
    [{ bands: '07' }, /TIPOLOGIA_FASCE\) 07/],
    [{ seller: '00000000002' }, /seller not named/],
    [{ components: component('01', price('120', '01'), '02') + component('04', price('0.2', '03', '01')) }, /TIPOLOGIA\) 02/],
    [{ components: FEE + component('05', price('10', '05')) }, /MACROAREA\) 05/],
    [{ components: component('01', price('120', '05')) + component('04', price('0.2', '03', '01')) }, /unexpected unit/],
    [{ components: FEE + component('04', price('0.2', '03', '01', '<CONSUMO_DA>0</CONSUMO_DA>')) }, /depends on consumption/],
    [{ components: FEE + component('04', price('0.2', '03', '01', '<PeriodoValidita><DURATA>12</DURATA></PeriodoValidita>')) }, /changes during/],
    [{ components: FEE }, /no energy price/],
    [{ components: FEE + component('02', price('0.2', '03', '01')) }, /no energy price/],
    [{ components: FEE + component('04', price('', '03', '01')) }, /missing or negative/],
    [{ components: component('04', price('0.2', '03', '01')) }, /no fixed fee/],
    [{ ...TRI, bands: '91' }, /do not match the band type/],
    [{ bands: '03', components: energy(['01', '0.22'], ['02', '0.21'], ['03', '0.019']) }, /typing error/],
  ];
  for (const [o, reason] of cases) {
    const { entries, skipped } = run([o]);
    assert.equal(entries.length, 0, String(reason));
    assert.match(Object.keys(skipped).join(), reason);
  }
});

test('conditions stated only in the name or the description leave the offer out', () => {
  const cases = [
    [{ name: 'DOM FIX 24m - 5000kWh' }, /level of consumption/],
    [{ name: 'FIX Smart - Max 5 Mwh/anno' }, /level of consumption/],
    [{ name: 'SECONDA CASA LUCE' }, /second homes/],
    [{ name: 'LUCE DOMENICA GRATIS' }, /free energy/],
    [{ text: 'La domenica il prezzo della componente energia è scontato del 100% e pertanto pari a 0 €/kWh.' }, /free energy/],
    [{ text: 'Offerta riservata ai Soci Coop.' }, /members/],
    [{ text: 'Offerta per clienti che aderiscono alla Fondazione X' }, /members/],
    [{ text: 'Offerta dedicata ai soli clienti domestici che acquistano il prodotto assicurativo X' }, /another product/],
    [{ text: "Offerta dedicata a nuovi clienti domestici che prevede l'acquisto della Smart TV" }, /another product/],
    [{ text: 'Offerta riservata ai clienti che sottoscrivono contestualmente il contratto Fibra.' }, /another product/],
    [{ text: 'offerta destinata ai clienti che desiderano rinegoziare le loro condizioni' }, /some customers/],
  ];
  for (const [o, reason] of cases) {
    const { entries, skipped } = run([o]);
    assert.equal(entries.length, 0, String(reason));
    assert.match(Object.keys(skipped).join(), reason);
  }
  one({ text: 'Energia 100% da fonti rinnovabili, prezzo pari a 0,209 €/kWh, riservata ai clienti finali domestici. Sconto per chi acquista online.' });
});

test('only offers on sale that day; zero limits mean no limit, a power limit is in the notes', () => {
  assert.equal(run([{}], '2026-11-30').entries.length, 0);
  assert.equal(run([{}], '2027-01-31').entries.length, 1);
  assert.equal(run([{}], '2027-02-01').entries.length, 0);
  const limits = (min, max) => one({ extra: `<CaratteristicheOfferta><CONSUMO_MIN>0</CONSUMO_MIN><POTENZA_MIN>${min}</POTENZA_MIN><POTENZA_MAX>${max}</POTENZA_MAX></CaratteristicheOfferta>` }).meta.notes;
  assert.match(limits('1.5', '6.0'), /power from 1\.5 up to 6 kW/);
  assert.doesNotMatch(limits('0', '0'), /contracted power/);
});

test('offers of one name: the latest is kept, a tie with different terms is not', () => {
  const cheaper = FEE + component('04', price('0.18', '03', '01'));
  const later = run([{ code: 'B' }, { code: 'C', from: '01/01/2027', components: cheaper }]);
  assert.deepEqual(later.entries.map((e) => e.meta.sourceId), ['C']);
  assert.deepEqual(run([{ code: 'C' }, { code: 'B' }]).entries.map((e) => e.meta.sourceId), ['B']);
  const tie = run([{ code: 'B' }, { code: 'C', components: cheaper }]);
  assert.equal(tie.entries.length, 0);
  assert.deepEqual(Object.values(tie.skipped), [2]);
  assert.equal(run([{}, BI]).entries.length, 2);
});

test('XML the parser does not read, or a page without the links, fails loudly', () => {
  for (const bad of ['<a><b></a></b>', '<a>', xml('<offerta><X><![CDATA[x]]></X></offerta>'), xml()]) assert.throws(() => parseOffers(bad), /Portale Offerte/);
  const link = (f) => `<a href="/portaleOfferte/resources/opendata/csv/x/2027_1/${f}">`;
  const files = ['PO_Offerte_E_MLIBERO_20270101.xml', 'PO_Offerte_E_PLACET_20270101.csv', 'PO_Offerte_G_PLACET_20270101.csv'];
  assert.deepEqual(fileLinks([...files].reverse().map(link).join('')).map((u) => u.split('/').at(-1)), files);
  assert.throws(() => fileLinks(link(files[0])), /no link to/);
});

test('output validates against schema/v1', () => {
  const ajv = new Ajv({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(JSON.parse(readFileSync(new URL('../../schema/v1/tariff.schema.json', import.meta.url), 'utf8')));
  for (const o of [{}, BI, TRI]) assert.ok(validate(one(o)), JSON.stringify(validate.errors, null, 2));
});

test('a plan nobody can sign any more is withdrawn, and only from this importer', () => {
  const stored = [one({}), { meta: { id: 'it-other', sourceUrl: 'https://example.org' } }];
  const { id } = stored[0].meta;
  assert.equal(stored[0].meta.sourceUrl, DATA_PAGE);
  // With the files of the day: what they do not return.
  assert.deepEqual(withdrawn(stored, { today: TODAY, entries: [] }), [id]);
  assert.deepEqual(withdrawn(stored, { today: TODAY, entries: run([{}]).entries }), []);
  // Without them: what closed, the last day included in the offer.
  assert.deepEqual(withdrawn(stored, { today: '2027-01-31' }), []);
  assert.deepEqual(withdrawn(stored, { today: '2027-02-01' }), [id]);
  assert.deepEqual(withdrawn([{ meta: { ...stored[0].meta, notes: 'edited' } }], { today: TODAY }), [id]);
});
