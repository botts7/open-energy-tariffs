// Pure mapping: OSINERGMIN regulated tariff schedules (Peru) -> canonical v1 entries.
// Only option BT5B for non-residential customers (one energy price, one meter reading).
// Residential BT5B has consumption classes and steps, which v1 cannot hold; see README.md.
import { slug as asciiSlug, round, requireRate } from '../_lib/canonical.mjs';

const SOURCE_URL = 'https://www.datosabiertos.gob.pe/dataset/pliegos-tarifarios-electricidad-aplicables-al-cliente-final';
const PLAN = 'BT5B No Residencial';

// CO_EMPRESA -> the distributor, which is also the retailer of regulated customers. The
// file's dictionary does not name the codes: README.md says how each was identified. A code
// that is not here is skipped and reported, never guessed.
export const COMPANIES = {
  CHAV: 'Chavimochic',
  COEL: 'Coelvisac',
  EDLN: 'Pluz Energía Perú',
  EGEP: 'Egepsa',
  EILH: 'Eilhicha',
  ELC: 'Electrocentro',
  ELN: 'Electronorte',
  ELNM: 'Hidrandina',
  ELNO: 'Electronoroeste',
  ELOR: 'Electro Oriente',
  ELPU: 'Electro Puno',
  ELS: 'Electrosur',
  ELSE: 'Electro Sur Este',
  ELSM: 'Electro Dunas',
  ELTO: 'Electro Tocache',
  ELUC: 'Electro Ucayali',
  EMPA: 'Esempat',
  EMSE: 'Emsemsa',
  EMSU: 'Emseusa',
  EPA2: 'Edelsa',
  EPAN: 'Electro Pangoa',
  LDS: 'Luz del Sur',
  SEAL: 'SEAL',
  SERS: 'Sersa',
};

// Distributors left out on purpose until their prices are checked: README.md, "Adinelsa".
const WITHHELD = new Set(['ADIL']); // Adinelsa

const GRIDS = { SEIN: 'the national grid (SEIN)', AISL: 'an isolated system' };

/** kebab-case slug that keeps the base letter of accented ones: CAÑETE -> canete. */
export const slug = (s) => asciiSlug(String(s).normalize('NFD').replace(/\p{M}/gu, ''));

const startOf = (row) => {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(row.FE_FECHA)?.[0];
  if (!day) throw new Error(`${row.CO_EMPRESA} ${row.NO_PLIEGO}: unreadable FE_FECHA ${JSON.stringify(row.FE_FECHA)}`);
  return day;
};

/**
 * Map one CSV row to a canonical entry.
 * @throws on a missing or zero price, an unknown company or an unknown grid.
 */
export function mapRow(row, { updated }) {
  const { CO_EMPRESA: code, CO_SECTOR: sector, NO_PLIEGO: schedule, TI_INTERCONEXION: grid } = row;
  const where = `${code} ${schedule}`;
  const provider = COMPANIES[code];
  if (!provider) throw new Error(`${where}: unknown company`);
  if (!GRIDS[grid]) throw new Error(`${where}: unknown TI_INTERCONEXION ${JSON.stringify(grid)}`);
  const plan = `${PLAN} - ${schedule}`;

  return {
    meta: {
      id: ['pe', provider, plan].map(slug).join('-'),
      schemaVersion: '1',
      country: 'PE',
      distributor: provider,
      provider,
      plan,
      customerType: 'business',
      currency: 'PEN',
      taxBasis: 'excluded', // README.md, "Tax"
      unit: 'kWh',
      timezone: 'America/Lima',
      source: 'other',
      sourceUrl: SOURCE_URL,
      license: 'other',
      sourceId: [code, sector, schedule, grid].join('|'),
      updated,
      verified: false,
      notes:
        `Regulated maximum price (Peru, option BT5B, non-residential) for tariff schedule ${schedule}, sector ${sector}, on ${GRIDS[grid]}. It applies only in that schedule's area. ` +
        'Prices exclude VAT (IGV). Other items of the bill, such as public lighting, are not included. ' +
        'Contains information from "Pliegos Tarifarios Electricidad aplicables al Cliente Final" by OSINERGMIN, made available under the Open Data Commons Attribution License (https://opendatacommons.org/licenses/by/1-0/). Changed by open-energy-tariffs: céntimos to soles, monthly fixed charge to a daily one (x 12 / 365).',
    },
    tariff: {
      kind: 'flat',
      validFrom: startOf(row),
      // Nine decimals give the monthly charge back; a tenth would fail the PII scan.
      supply: { daily: round((requireRate(row.MO_C53, `${where} MO_C53`) * 12) / 365, 9) },
      import: { flatRate: round(requireRate(row.MO_C55, `${where} MO_C55`) / 100, 6) },
    },
  };
}

/**
 * The schedules in force, each as its versions in date order: the newest one is the current
 * price. A schedule is in force when it has a row on the newest date of the file. The others
 * were renamed, merged or moved to another company.
 * @returns {{ schedules: object[][], skipped: string[] }}
 */
export function mapRows(rows, { updated }) {
  if (!rows.length) throw new Error('no rows');
  const newest = rows.map(startOf).sort().at(-1);
  const byKey = Map.groupBy(rows, (r) => `${r.CO_EMPRESA}|${r.NO_PLIEGO}`);
  const schedules = [], skipped = [];
  for (const [key, group] of byKey) {
    if (!group.some((r) => startOf(r) === newest)) continue;
    if (WITHHELD.has(group[0].CO_EMPRESA)) continue;
    if (!COMPANIES[group[0].CO_EMPRESA]) { skipped.push(key); continue; }
    schedules.push(group.sort((a, b) => startOf(a).localeCompare(startOf(b))).map((r) => mapRow(r, { updated })));
  }
  const ids = schedules.map((s) => s.at(-1).meta.id);
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice) throw new Error(`two schedules share the id ${twice}`);
  return { schedules, skipped };
}

/** The versions to write over a stored entry: all since its price, or the current one if new. */
export const pending = (versions, stored) =>
  stored ? versions.filter((v) => v.tariff.validFrom >= stored.tariff.validFrom) : versions.slice(-1);
