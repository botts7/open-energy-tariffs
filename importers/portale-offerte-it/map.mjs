// Pure mapping: Portale Offerte free-market offers -> canonical v1 entries (Italy).
//
// Only fixed-price offers for homes, sold nationwide, whose price is fully described by codes
// the operator documents (README.md). Limits on who can take one go to meta.restrictions. Everything else is left out and counted by reason.
//
// Price scope: the seller's own components. Dispatching, network and system charges, excise
// and VAT are set by others and are not in these entries.

import { slug as asciiSlug, round, assignRoles } from '../_lib/canonical.mjs';
import { DATA_PAGE } from './fetch.mjs';

const weekdayF1 = { days: 'weekday', from: '08:00', to: '19:00', band: 'f1' };
/** TIPOLOGIA_FASCE -> the bands a price per kWh must have (FASCIA_COMPONENTE), and when they apply. */
const BAND_TYPES = {
  '01': { label: 'monorario', bands: [['01']] },
  '91': {
    label: 'biorario',
    bands: [['01', 'f1', 'F1'], ['91', 'f23', 'F23']],
    schedule: [
      weekdayF1,
      { days: 'weekday', from: '00:00', to: '08:00', band: 'f23' },
      { days: 'weekday', from: '19:00', to: '24:00', band: 'f23' },
      { days: 'weekend', from: '00:00', to: '24:00', band: 'f23' },
    ],
  },
  '03': {
    label: 'triorario',
    bands: [['01', 'f1', 'F1'], ['02', 'f2', 'F2'], ['03', 'f3', 'F3']],
    schedule: [
      weekdayF1,
      { days: 'weekday', from: '07:00', to: '08:00', band: 'f2' },
      { days: 'weekday', from: '19:00', to: '23:00', band: 'f2' },
      { days: 'weekday', from: '00:00', to: '07:00', band: 'f3' },
      { days: 'weekday', from: '23:00', to: '24:00', band: 'f3' },
      { days: ['sat'], from: '07:00', to: '23:00', band: 'f2' },
      { days: ['sat'], from: '00:00', to: '07:00', band: 'f3' },
      { days: ['sat'], from: '23:00', to: '24:00', band: 'f3' },
      { days: ['sun'], from: '00:00', to: '24:00', band: 'f3' },
    ],
  },
};

// MACROAREA -> the unit its price must have: 01 = EUR/year, 03 = EUR/kWh.
const UNIT = { '01': '01', '02': '03', '04': '03', '06': '03' };
const ENERGY = new Set(['04', '06']); // energy, and energy from renewable sources

// What sellers state only in the offer's name or description, while the price fields say otherwise.
// Such an offer would be stored with a wrong price.
const WRONG_PRICE = [
  [/\bgratis\b|pari a 0 ?€ ?\/ ?kWh/i, 'the text announces free energy that the prices do not show'],
  [/rata fissa mensile comprensiva di tutte le voci/i, 'the text announces one monthly payment that covers everything, taxes included'],
];

/** The sentence of a text that a pattern matches, in the seller's words. */
const sentence = (text, re) => text.split(/(?<=[a-zà-ù0-9)][.;])\s*(?=[A-ZÀ-Ù])/).find((s) => re.test(s))?.trim();
const MEMBERS = /riservat[ao] ai soci|aderi(re|scono) alla fondazione/i;
const PURCHASE = /clienti domestici che acquistano|prevede l['’]acquisto|e' subordinata alla condizione|riservat[ao] ai clienti che sottoscrivono contestualmente/i;
const NEW = /(riservat[ao]|rivolt[ao]|dedicat[ao]) (solamente |esclusivamente )?ai? nuovi clienti|riservat[ao] a clienti che non sono già/i;
const EXISTING_TOO = /già clienti (finali|vivi)[^.]*(trasferiscono|rinegozia)|clienti vivi energia che desiderano/i;

/**
 * Who can take an offer (meta.restrictions): from its fields, and from what sellers state only in
 * the name or the description. Conditions anybody can meet, such as paying by direct debit, are left out.
 */
function restrictions(offer, name) {
  const text = (at(offer, 'DettaglioOfferta', 'DESCRIZIONE')[0] ?? '').replace(/\s+/g, ' ').trim();
  const list = [], add = (type, more) => list.push({ type, ...more });
  const quote = (type, re) => { if (re.test(text)) add(type, { description: sentence(text, re) }); };
  if (/esclusivamente per nuova attivazione/i.test(text)) quote('other', /esclusivamente per nuova attivazione/i);
  else if (/destinat[ao] ai clienti che desiderano rinegoziare/i.test(text)) add('existing-customer');
  else if (NEW.test(text) && !EXISTING_TOO.test(text)) add('new-customer');
  quote('membership', MEMBERS);
  quote('other-purchase', PURCHASE);
  if (at(offer, 'DettaglioOfferta', 'OFFERTA_SINGOLA')[0] !== 'SI')
    add('other-purchase', { description: 'Another offer of the same seller, often gas: this one is not sold on its own' });
  const inName = /\bmax (\d+) ?mwh\/anno/i.exec(name);
  if (!inName && /\d\s*[km]wh\b/i.test(name)) skip('the name states a level of consumption, without saying what it limits');
  const min = limit(offer, 'CONSUMO_MIN'), max = limit(offer, 'CONSUMO_MAX') || (inName ? inName[1] * 1000 : 0);
  if (min) add('min-consumption', { value: min, unit: 'kWh/year' });
  if (max) add('max-consumption', { value: max, unit: 'kWh/year' });
  const inText = /potenza (?:impegnata|contrattuale) (?:massima entro|non superiore ai?) ?(\d+(?:[.,]\d+)?) ?kW/i.exec(text);
  const from = limit(offer, 'POTENZA_MIN'), to = limit(offer, 'POTENZA_MAX') || (inText ? Number(inText[1].replace(',', '.')) : 0);
  if (from) add('min-power', { value: from, unit: 'kW' });
  if (to) add('max-power', { value: to, unit: 'kW' });
  if (/second[ae] cas[ae]/i.test(name)) add('second-home');
  return list;
}
const IN_WORDS = {
  'new-customer': 'new customers of the seller', 'existing-customer': 'existing customers of the seller', 'second-home': 'second homes',
  'min-consumption': 'at least', 'max-consumption': 'at most', 'min-power': 'a contracted power of at least', 'max-power': 'a contracted power of at most',
};
const inWords = (r) => [IN_WORDS[r.type], r.value, r.unit, r.description && `"${r.description.replace(/\.$/, '')}"`].filter((x) => x !== undefined).join(' ');

/** kebab-case slug that keeps accented letters. */
export const slug = (s) => asciiSlug(String(s ?? '').normalize('NFD').replace(/\p{M}/gu, ''));

/** "23/12/2026_00:00:00" -> "2026-12-23" */
export const day = (s) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})_/.exec(s ?? '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
};

/** Every occurrence of the element at a path: at(offer, 'ValiditaOfferta', 'DATA_FINE'). */
const at = (node, ...path) => path.reduce((nodes, tag) => nodes.flatMap((n) => n?.[tag] ?? []), [node]);
const limit = (offer, tag) => Number(at(offer, 'CaratteristicheOfferta', tag)[0]) || 0; // 0 = no limit

class Skip extends Error {}
const skip = (reason) => { throw new Skip(reason); };

/** Yearly fee and price per band. Throws Skip on anything the codes above do not cover. */
function prices(offer, type) {
  let yearly = 0, hasFee = false, hasEnergy = false;
  const perBand = Object.fromEntries(type.bands.map(([b]) => [b, 0]));
  for (const component of at(offer, 'ComponenteImpresa')) {
    const [kind] = at(component, 'TIPOLOGIA'), [area] = at(component, 'MACROAREA');
    const ranges = at(component, 'IntervalloPrezzi');
    if (kind !== '01') skip(`component type (TIPOLOGIA) ${kind}: meaning not documented in the sources read`);
    if (!Object.hasOwn(UNIT, area)) skip(`component area (MACROAREA) ${area} not supported`);
    if (ranges.some((r) => r.CONSUMO_DA || r.CONSUMO_A)) skip('price depends on consumption');
    if (ranges.some((r) => r.PeriodoValidita)) skip('price changes during the contract');
    for (const r of ranges) {
      const raw = at(r, 'PREZZO')[0], price = Number(raw);
      if (at(r, 'UNITA_MISURA')[0] !== UNIT[area]) skip(`unexpected unit for component area ${area}`);
      if (!raw || !Number.isFinite(price) || price < 0) skip('missing or negative price');
      if (UNIT[area] === '01') { yearly += price; hasFee = true; }
    }
    if (UNIT[area] === '03') {
      const bands = ranges.map((r) => at(r, 'FASCIA_COMPONENTE')[0]);
      if ([...bands].sort().join() !== Object.keys(perBand).sort().join()) skip('bands of a price do not match the band type');
      ranges.forEach((r, i) => { perBand[bands[i]] += Number(at(r, 'PREZZO')[0]); });
      if (ENERGY.has(area)) hasEnergy = true;
    }
  }
  const rates = Object.values(perBand);
  if (!hasEnergy || rates.some((r) => r <= 0)) skip('no energy price');
  if (!hasFee) skip('no fixed fee');
  // One band at a fraction of the others is a slip in the seller's file, not a price.
  if (Math.min(...rates) < Math.max(...rates) / 4) skip('one band far below the others (likely a typing error)');
  return { yearly, perBand };
}

/** Map one offer, or throw a Skip whose message is the reason it is left out. */
function mapOffer(offer, sellers, { today, updated }) {
  const detail = (tag) => at(offer, 'DettaglioOfferta', tag)[0];
  if (detail('TIPO_CLIENTE') !== '01') skip('not for homes');
  if (detail('TIPO_OFFERTA') !== '01') skip('not a fixed price');
  if (at(offer, 'RiferimentiPrezzoEnergia').length) skip('declared fixed, but refers to a price index');
  const name = detail('NOME_OFFERTA').replace(/\s+/g, ' '), text = `${name} ${detail('DESCRIZIONE') ?? ''}`.replace(/\s+/g, ' ');
  for (const [re, reason] of WRONG_PRICE) if (re.test(text)) skip(reason);
  const from = day(at(offer, 'ValiditaOfferta', 'DATA_INIZIO')[0]), to = day(at(offer, 'ValiditaOfferta', 'DATA_FINE')[0]);
  if (!from || !to) skip('no subscription dates');
  if (from > today || to < today) skip('not on offer today');
  if (![undefined, '03'].includes(detail('DOMESTICO_RESIDENTE'))) skip('only for main homes, or only for second homes');
  if (at(offer, 'ZoneOfferta').some((z) => z !== '')) skip('not nationwide');
  if (at(offer, 'ComponentiRegolate', 'CODICE').length) skip('adds a regulated component');
  const dispatching = at(offer, 'Dispacciamento');
  if (dispatching.length !== 1 || dispatching[0].TIPO_DISPACCIAMENTO?.[0] !== '14' || Number(dispatching[0].VALORE_DISP?.[0] ?? 0))
    skip('dispatching charge other than the standard one (type 14)');
  const code = at(offer, 'TipoPrezzo', 'TIPOLOGIA_FASCE')[0];
  if (!Object.hasOwn(BAND_TYPES, code)) skip(`band type (TIPOLOGIA_FASCE) ${code} not supported`);
  const type = BAND_TYPES[code];
  const { yearly, perBand } = prices(offer, type);
  const provider = sellers.get(at(offer, 'IdentificativiOfferta', 'PIVA_UTENTE')[0]);
  if (!provider) skip('seller not named in the files');

  const limits = restrictions(offer, name);
  // A seller can list an offer twice under one name: sold alone, and only with another one.
  const plan = `${name} (${type.label}${detail('OFFERTA_SINGOLA') === 'SI' ? '' : ', solo con un\'altra offerta'})`;
  const months = Number(detail('DURATA'));
  const notes = [
    'Source: Portale Offerte.',
    "Only the seller's own prices: the yearly fixed fee, converted to a daily charge, and the price per kWh including grid losses.",
    'NOT included, and billed on top: the dispatching charge (CDISPd), network and system charges, excise and VAT. Do not compare these prices with an all-inclusive tariff.',
    `For contracts signed from ${from} to ${to}. The seller may set other conditions.`,
    months > 0 ? `Contract length stated by the seller: ${months} months.` : '',
    limits.length ? `Who can take it, all conditions together: ${limits.map(inWords).join('; ')}.` : '',
    at(offer, 'Sconto').length ? 'The seller also lists discounts or bonuses, which are not included.' : '',
    at(offer, 'ProdottiServiziAggiuntivi').length ? 'The seller also lists additional products or services, which are not included.' : '',
    type.schedule ? `On Italian national public holidays the whole day is charged at the ${type.bands.at(-1)[2]} price, which the schedule cannot express.` : '',
  ].filter(Boolean).join(' ');

  const kwh = (n) => round(n, 8);
  return {
    meta: {
      id: ['it', provider, plan].map(slug).join('-'),
      schemaVersion: '1',
      country: 'IT',
      provider,
      plan,
      customerType: 'residential',
      currency: 'EUR',
      taxBasis: 'excluded',
      priceScope: 'energy',
      ...(limits.length ? { restrictions: limits } : {}),
      availableUntil: to,
      unit: 'kWh',
      timezone: 'Europe/Rome',
      source: 'other',
      sourceUrl: DATA_PAGE,
      license: 'other',
      sourceId: at(offer, 'IdentificativiOfferta', 'COD_OFFERTA')[0],
      updated,
      verified: false,
      notes,
      coverage: { national: true },
    },
    tariff: {
      kind: type.schedule ? 'tou' : 'flat',
      validFrom: from,
      // Eight decimals give the yearly fee back; the PII scan takes ten digits for a meter number.
      supply: { daily: round(yearly / 365, 8) },
      import: type.schedule
        ? {
            bands: assignRoles(type.bands.map(([b, id, name]) => ({ id, name, rate: kwh(perBand[b]) }))),
            schedule: type.schedule,
          }
        : { flatRate: kwh(perBand['01']) },
    },
  };
}

/**
 * All the entries of the files, and how many offers were left out for each reason.
 * A seller can have several offers of one name on sale: the one on sale since the latest date
 * is kept, and none of them when two with different terms start that day.
 */
export function mapOffers({ offers, sellers }, { today, updated = today }) {
  const byId = new Map(), skipped = {}, texts = {};
  const count = (reason, n = 1) => { if (n) skipped[reason] = (skipped[reason] || 0) + n; };
  for (const offer of offers) {
    try {
      const entry = mapOffer(offer, sellers, { today, updated });
      byId.set(entry.meta.id, [...(byId.get(entry.meta.id) ?? []), entry]);
      texts[entry.meta.sourceId] = (at(offer, 'DettaglioOfferta', 'DESCRIZIONE')[0] ?? '').replace(/\s+/g, ' ').trim();
    } catch (e) {
      if (!(e instanceof Skip)) throw e;
      count(e.message);
    }
  }
  const entries = [];
  const terms = ({ meta: { sourceId, ...meta }, tariff }) => JSON.stringify([meta, tariff]);
  for (const same of byId.values()) {
    const start = same.map((e) => e.tariff.validFrom).sort().at(-1);
    const latest = same.filter((e) => e.tariff.validFrom === start).sort((a, b) => (a.meta.sourceId < b.meta.sourceId ? -1 : 1));
    count('older version of an offer of the same name', same.length - latest.length);
    if (new Set(latest.map(terms)).size > 1) { count('same name and start date as another offer, different terms', latest.length); continue; }
    count('same offer listed twice', latest.length - 1);
    entries.push(latest[0]);
  }
  return { entries, skipped, texts };
}

/** Last day a stored plan can be signed. Entries written before the field say it in their notes. */
const closesOn = ({ meta }) => meta.availableUntil ?? /For contracts signed from \S+ to (\d{4}-\d{2}-\d{2})/.exec(meta.notes ?? '')?.[1];

/**
 * Ids of this importer's stored plans to remove: closed to new customers before today or, when the
 * day's entries are given, not among them. A plan with no readable closing date counts as closed.
 */
export function withdrawn(stored, { today, entries }) {
  const offered = entries && new Set(entries.map((e) => e.meta.id));
  return stored
    .filter((e) => e.meta.sourceUrl === DATA_PAGE && (offered ? !offered.has(e.meta.id) : !(closesOn(e) >= today)))
    .map((e) => e.meta.id)
    .sort();
}
