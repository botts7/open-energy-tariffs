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

const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/**
 * Band that prices `instant` for a daytype entry, given observed calendar values.
 * Returns { band, rate }, or { gap: true, reason, ... } when the price is unknown:
 * - 'before-valid-from': the instant's local date is before tariff.validFrom;
 * - 'missing-value': a covering interval depends on a day with no observed value;
 * - 'undeclared-value': that day's value is not one of the calendar's values.
 * A gap is never filled by another band: guessing the day's value could price a
 * red day as blue. Returns null only when no interval covers the instant, which
 * dayTypeIssues rejects for a valid plan.
 */
export function bandAt(entry, observations, instant) {
  const { tariff, meta } = entry;
  if (tariff.kind !== 'daytype') throw new Error(`bandAt: kind "${tariff.kind}" is not daytype`);
  // Without a zone, Intl would silently use the host's: refuse instead.
  if (!meta?.timezone) throw new Error('bandAt: a daytype plan needs meta.timezone');
  const local = localParts(instant, meta.timezone);
  if (tariff.validFrom && local.date < tariff.validFrom)
    return { gap: true, reason: 'before-valid-from', validFrom: tariff.validFrom };
  const calendars = Object.fromEntries(tariff.calendars.map((c) => [c.id, c]));
  let band = null;
  for (const iv of tariff.import.schedule) {
    if (!daysMatch(iv.days, local.weekday) || !timeMatch(iv, local.minute)) continue;
    if (iv.dayType) {
      const cal = calendars[iv.dayType.calendar];
      const day = calendarDay(local, cal);
      const value = observations?.[cal.id]?.[day];
      if (value === undefined) return { gap: true, reason: 'missing-value', calendar: cal.id, day };
      if (!cal.values.includes(value)) return { gap: true, reason: 'undeclared-value', calendar: cal.id, day, value };
      if (!iv.dayType.values.includes(value)) continue;
    }
    band = iv.band;
  }
  if (band === null) return null;
  return { band, rate: tariff.import.bands.find((b) => b.id === band).rate };
}

/**
 * Rules the JSON Schema cannot express; [] when the entry is sound. For a daytype
 * plan, every value of its calendar must price each minute of the week exactly
 * once, so no value falls through to nothing or depends on interval order, and
 * the plan carries nothing bandAt does not read (seasons, tiers, dayType outside
 * import.schedule).
 */
export function dayTypeIssues(tariff) {
  const issues = [];
  const elsewhere = [
    ...(tariff.export?.schedule || []),
    ...(tariff.controlledLoad || []).flatMap((cl) => cl.schedule || []),
  ];
  const schedule = tariff.import?.schedule || [];
  if (tariff.kind !== 'daytype') {
    if ([...schedule, ...elsewhere].some((iv) => iv.dayType)) issues.push(`interval.dayType needs kind "daytype" (kind is "${tariff.kind}")`);
    return issues;
  }
  if (elsewhere.some((iv) => iv.dayType)) issues.push('dayType is only read in import.schedule');
  if (tariff.seasons) issues.push('a daytype plan cannot have seasons');
  for (const b of tariff.import?.bands || []) {
    if (b.seasonRates) issues.push(`band "${b.id}": a daytype plan cannot have seasonRates`);
    if (b.tiers) issues.push(`band "${b.id}": a daytype plan cannot have tiers`);
  }
  const calendars = Object.fromEntries((tariff.calendars || []).map((c) => [c.id, c]));
  if (Object.keys(calendars).length !== (tariff.calendars || []).length) issues.push('duplicate calendars[].id');
  const withDayType = schedule.filter((iv) => iv.dayType);
  if (!withDayType.length) issues.push('a daytype plan needs at least one interval with dayType');
  let refsOk = true;
  for (const iv of withDayType) {
    const cal = calendars[iv.dayType.calendar];
    if (!cal) { issues.push(`dayType references calendar "${iv.dayType.calendar}" not in calendars`); refsOk = false; continue; }
    for (const v of iv.dayType.values)
      if (!cal.values.includes(v)) { issues.push(`dayType value "${v}" is not a value of calendar "${cal.id}"`); refsOk = false; }
  }
  const used = [...new Set(withDayType.map((iv) => iv.dayType.calendar).filter((id) => calendars[id]))];
  if (used.length > 1) { issues.push(`intervals depend on ${used.length} calendars (${used.join(', ')}); one per plan is supported`); refsOk = false; }
  if (!refsOk || !used.length) return issues;

  const cal = calendars[used[0]];
  for (const value of cal.values) {
    const applies = schedule.filter((iv) => !iv.dayType || iv.dayType.values.includes(value));
    let reported = false;
    for (const weekday of WEEK) {
      for (let m = 0; m < 24 * 60 && !reported; m++) {
        const n = applies.filter((iv) => daysMatch(iv.days, weekday) && timeMatch(iv, m)).length;
        if (n !== 1) {
          issues.push(`calendar "${cal.id}" value "${value}": ${weekday} ${hhmm(m)} is covered by ${n} intervals (exactly 1 needed)`);
          reported = true;
        }
      }
    }
  }
  return issues;
}
