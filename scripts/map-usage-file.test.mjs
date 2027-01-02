// The map's scripts are classic browser scripts, so run them in a vm with a stub window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ console });
ctx.window = ctx;
for (const f of ['cost.js', 'usage-file.js', 'bill-pdf.js']) vm.runInContext(readFileSync(new URL(`../map/${f}`, import.meta.url), 'utf8'), ctx);
const { OET } = ctx;

// A full year of half hours: 0.5 kWh from 15:00 to 21:00, else 0.1, and 0.2 kWh sold 10:00-14:00.
const two = (n) => String(n).padStart(2, '0');
const DAYS = Array.from({ length: 365 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)));
const iso = (d) => d.toISOString().slice(0, 10), dmy = (d) => iso(d).split('-').reverse().join('/');
const load = (min) => (min >= 900 && min < 1260 ? 0.5 : 0.1), sold = (min) => (min >= 600 && min < 840 ? 0.2 : 0);
const YEAR = 365 * (12 * 0.5 + 36 * 0.1), SOLD = 365 * 8 * 0.2;
const time = (min) => `${two(Math.floor(min / 60) % 24)}:${two(min % 60)}`;
const starts = (step) => Array.from({ length: 1440 / step }, (_, i) => i * step);
const perReading = (row) => DAYS.flatMap((d) => starts(30).map((m) => row(d, m))).join('\n');
const span = (f, min, step) => { let v = 0; for (let m = min; m < min + step; m += 5) v += f(Math.floor(m / 30) * 30) / 6; return +v.toFixed(5); };
const nem12 = (suffix, f, step, unit = 'kWh', x = 1) => `200,6123456789,B1E1,${suffix},${suffix},N1,METER,${unit},${step},\n`
  + DAYS.map((d) => `300,${iso(d).replaceAll('-', '')},${starts(step).map((m) => span(f, m, step) * x).join(',')},A,,,20270101000000,`).join('\n');
const wide = (step) => `NMI,CON/GEN,DATE,${starts(step).map((m) => `${time(m)} - ${time(m + step)}`).join(',')}\n`
  + DAYS.flatMap((d) => [['Consumption', load], ['Generation', sold]].map(([t, f]) => `1,${t},${dmy(d)},${starts(step).map((m) => span(f, m, step)).join(',')}`)).join('\n');
const head = '100,NEM12,202701010000,MDP,RET\n';

const read = (text) => { const r = OET.parseUsageFile(text); assert.ok(r, OET.usageFileError); return r; };
function check(r, { exported = 0, kwh = YEAR } = {}) {
  assert.ok(Math.abs(r.annualKwh - kwh) <= 2, `${r.annualKwh} kWh is not ${kwh}`);
  assert.ok(Math.abs(r.exportKwh - exported) <= 2, `${r.exportKwh} kWh sold is not ${exported}`);
  assert.equal(r.days, 365);
}
const evening = (r) => r.profile.weekday.slice(15, 21).every((v) => Math.abs(v - 1) < 0.001) && Math.abs(r.profile.weekday[14] - 0.2) < 0.001;

const SAME = {
  'timestamp, kWh': perReading((d, m) => `${iso(d)} ${time(m)},${load(m)}`),
  'day/month dates': `Date,kWh\n${perReading((d, m) => `${dmy(d)} ${time(m)},${load(m)}`)}`,
  'month/day dates': `Date,kWh\n${perReading((d, m) => `${iso(d).slice(5).replace('-', '/')}/2026 ${time(m)},${load(m)}`)}`,
  'quoted cells': `"Date","Usage (kWh)"\n${perReading((d, m) => `"${iso(d)}T${time(m)}:00","${load(m)}"`)}`,
  'separate date and time': `date,time,kWh\n${perReading((d, m) => `${iso(d)},${time(m)},${load(m)}`)}`,
  'start and end': `start,end,kwh,cost\n${perReading((d, m) => `${iso(d)} ${time(m)},${iso(d)} ${time(m + 29)},${load(m)},0.3`)}`,
  'semicolons and decimal commas': `Datum;kWh\n${perReading((d, m) => `${dmy(d).replaceAll('/', '.')} ${time(m)};${String(load(m)).replace('.', ',')}`)}`,
  'watt-hours': `time,Wh\n${perReading((d, m) => `${iso(d)} ${time(m)},${load(m) * 1000}`)}`,
  'power in kW': `time,kW\n${perReading((d, m) => `${iso(d)} ${time(m)},${load(m) * 2}`)}`,
};
for (const [name, text] of Object.entries(SAME)) test(`reads ${name}`, () => { const r = read(text); check(r); assert.ok(evening(r)); });

const WITH_SOLAR = {
  'NEM12, 30 minutes': `${head}${nem12('E1', load, 30)}\n${nem12('B1', sold, 30)}\n900`,
  'NEM12, 5 minutes, in Wh': `${head}${nem12('E1', load, 5, 'Wh', 1000)}\n${nem12('B1', sold, 5, 'Wh', 1000)}\n900`,
  'one row a day, 24 columns': wide(60), 'one row a day, 48 columns': wide(30), 'one row a day, 288 columns': wide(5),
  'usage and export columns': `time,Consumption kWh,Generation kWh\n${perReading((d, m) => `${iso(d)} ${time(m)},${load(m)},${sold(m)}`)}`,
  'a bought or sold column': `time,type,kWh\n${perReading((d, m) => `${iso(d)} ${time(m)},Import,${load(m)}\n${iso(d)} ${time(m)},Export,${sold(m)}`)}`,
};
for (const [name, text] of Object.entries(WITH_SOLAR)) test(`reads ${name}`, () => { const r = read(text); check(r, { exported: SOLD }); assert.ok(evening(r)); });

test('the highest power is measured from the file', () => {
  for (const text of [SAME['timestamp, kWh'], WITH_SOLAR['NEM12, 30 minutes'], wide(30)]) {
    const { peaks } = read(text).profile;
    assert.equal(peaks.length, 12);
    assert.ok(peaks.every((m) => Math.abs(m.weekday[18] - 1) < 0.001 && Math.abs(m.weekday[3] - 0.2) < 0.001));
  }
});

test('a second meter counts and is named; reactive power does not', () => {
  const r = read(`${head}${nem12('E1', load, 30)}\n${nem12('E2', () => 0.1, 30)}\n${nem12('Q1', () => 9, 30)}\n900`);
  check(r, { kwh: YEAR + 365 * 4.8 });
  assert.match(OET.usageFileText(r), /2 consumption meters \(E1, E2\)/);
});

test('a corrected NEM12 day replaces the first one, and repeated rows count once', () => {
  check(read(`${head}${nem12('E1', () => 9, 30)}\n${nem12('E1', load, 30)}\n900`));
  const text = SAME['timestamp, kWh'];
  const r = read(`${text}\n${text}`);
  check(r);
  assert.equal(r.duplicates, 365 * 48);
});

test('part of a year and daily totals are read, with a warning', () => {
  const quarter = read(SAME['timestamp, kWh'].split('\n').slice(0, 90 * 48).join('\n'));
  assert.ok(Math.abs(quarter.annualKwh - YEAR) <= 2);
  assert.match(OET.usageFileText(quarter), /covers 90 days/);
  const daily = read(`date,kwh\n${DAYS.map((d) => `${iso(d)},9.6`).join('\n')}`);
  check(daily);
  assert.match(OET.usageFileText(daily), /one total per day/);
});

test('files that can’t be read safely are refused with the reason', () => {
  const refused = (text, why) => { assert.equal(OET.parseUsageFile(text), null); assert.match(OET.usageFileError, why); };
  refused('hello\nworld', /no rows with a date/);
  refused(`time,kWh\n${DAYS.map((d, i) => `${iso(d)},${1000 + i * 9}`).join('\n')}`, /meter readings/);
  refused(`time,Usage one,Usage two\n${perReading((d, m) => `${iso(d)} ${time(m)},1,2`)}`, /more than one usage column/);
  refused(perReading((d, m) => `${iso(d)} ${time(m)},1,2`), /no header/);
  refused(`${head}${nem12('E1', load, 30).replace(',kWh,30,', ',kWh,60,')}\n900`, /more readings than/);
  refused('date,kWh\n2026-01-01,900\n2026-04-01,800\n2026-07-01,950', /more than a day apart/);
  refused(`time,kWh\n13/01/2026 00:00,1\n01/13/2026 00:30,1\n`, /mix day\/month/);
});

test('a bill is read with its period, and without one when it is not clear', () => {
  const bill = (text) => JSON.parse(JSON.stringify(OET.readBillText(text)));
  assert.deepEqual(bill('Billing period 1 Jul 2026 to 30 Sep 2026 Usage 1,012.5 kWh Total amount due $412.30 pay within 14 days'), { totalKwh: 1012.5, totalCost: 412.3, days: 92 });
  assert.deepEqual(bill('01/07/2026 - 31/07/2026 300 kWh Amount due $99.00'), { totalKwh: 300, totalCost: 99, days: 31 });
  assert.equal(bill('Your usage over 91 days: 1,000 kWh').days, 91);
  assert.equal(bill('1,000 kWh, last bill 91 days, this bill 89 days').days, null);
  assert.equal(bill('1,000 kWh, pay within 14 days').days, null);
});
