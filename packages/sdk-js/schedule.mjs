// Reading a weekly schedule at an instant: shared by the kinds priced instant by
// instant (daytype, indexed). Internal to the SDK.

const WEEK = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WD = ['mon', 'tue', 'wed', 'thu', 'fri'];

export const minutes = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };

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

/** Does `interval` cover this local weekday and minute? */
export const covers = (interval, { weekday, minute }) => daysMatch(interval.days, weekday) && timeMatch(interval, minute);

/**
 * The first minute of the week that `schedule` does not cover exactly once, as
 * "sun 06:00 is covered by 0 intervals (exactly 1 needed)"; null when there is none.
 */
export function coverageIssue(schedule) {
  for (const weekday of WEEK) {
    for (let minute = 0; minute < 24 * 60; minute++) {
      const n = schedule.filter((iv) => covers(iv, { weekday, minute })).length;
      if (n !== 1) return `${weekday} ${hhmm(minute)} is covered by ${n} intervals (exactly 1 needed)`;
    }
  }
  return null;
}
