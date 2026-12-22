// Day-type tariffs (tariff.kind = "daytype"): intervals that also depend on the
// value of a named day calendar, such as EDF Tempo (blue / white / red). The
// observed values are a live signal and never live in tariff files: callers pass
// them in as { [calendarId]: { 'YYYY-MM-DD': value } }.

const WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WD = ['mon', 'tue', 'wed', 'thu', 'fri'];

const minutes = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };

function previousDay(day) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Local date, weekday and minute of `instant` in `timeZone`. */
export function localParts(instant, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  });
  const p = Object.fromEntries(fmt.formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    weekday: p.weekday.slice(0, 3).toLowerCase(),
    minute: Number(p.hour) * 60 + Number(p.minute),
  };
}

/** The calendar day an instant belongs to, given the calendar's dayStartsAt. */
export function calendarDay(local, calendar) {
  return local.minute < minutes(calendar.dayStartsAt) ? previousDay(local.date) : local.date;
}

function daysMatch(days, weekday) {
  if (days === 'all') return true;
  if (days === 'weekday') return WD.includes(weekday);
  if (days === 'weekend') return !WD.includes(weekday);
  return Array.isArray(days) && days.includes(weekday);
}

function timeMatch(iv, minute) {
  const from = minutes(iv.from);
  let to = minutes(iv.to);
  if (to === 0) to = 24 * 60;
  return from < to ? minute >= from && minute < to : minute >= from || minute < to;
}

/**
 * Band that prices `instant` for a daytype entry, given observed calendar values.
 * Returns { band, rate }, { gap: true, calendar, day } when a covering interval
 * depends on a day whose value is unknown, or null when no interval covers it.
 * Later intervals override earlier ones, as in hourlyRates. A gap is never
 * filled by another band: guessing the day's value could price a red day as blue.
 */
export function bandAt(entry, observations, instant) {
  const { tariff, meta } = entry;
  if (tariff.kind !== 'daytype') throw new Error(`bandAt: kind "${tariff.kind}" is not daytype`);
  const local = localParts(instant, meta.timezone);
  if (!WEEK.includes(local.weekday)) throw new Error(`bandAt: unexpected weekday ${local.weekday}`);
  const calendars = Object.fromEntries(tariff.calendars.map((c) => [c.id, c]));
  let band = null;
  for (const iv of tariff.import.schedule) {
    if (!daysMatch(iv.days, local.weekday) || !timeMatch(iv, local.minute)) continue;
    if (iv.dayType) {
      const cal = calendars[iv.dayType.calendar];
      const day = calendarDay(local, cal);
      const value = observations?.[cal.id]?.[day];
      if (value === undefined) return { gap: true, calendar: cal.id, day };
      if (!iv.dayType.values.includes(value)) continue;
    }
    band = iv.band;
  }
  if (band === null) return null;
  return { band, rate: tariff.import.bands.find((b) => b.id === band).rate };
}

/** Structural rules the JSON Schema cannot express; [] when the entry is sound. */
export function dayTypeIssues(tariff) {
  const issues = [];
  const intervals = [
    ...(tariff.import?.schedule || []),
    ...(tariff.export?.schedule || []),
    ...(tariff.controlledLoad || []).flatMap((cl) => cl.schedule || []),
  ];
  const withDayType = intervals.filter((iv) => iv.dayType);
  if (tariff.kind !== 'daytype') {
    if (withDayType.length) issues.push(`interval.dayType needs kind "daytype" (kind is "${tariff.kind}")`);
    return issues;
  }
  const calendars = Object.fromEntries((tariff.calendars || []).map((c) => [c.id, c]));
  if (Object.keys(calendars).length !== (tariff.calendars || []).length) issues.push('duplicate calendars[].id');
  if (!withDayType.length) issues.push('a daytype plan needs at least one interval with dayType');
  for (const iv of withDayType) {
    const cal = calendars[iv.dayType.calendar];
    if (!cal) { issues.push(`dayType references calendar "${iv.dayType.calendar}" not in calendars`); continue; }
    for (const v of iv.dayType.values)
      if (!cal.values.includes(v)) issues.push(`dayType value "${v}" is not a value of calendar "${cal.id}"`);
  }
  return issues;
}
