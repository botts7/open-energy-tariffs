// Best-effort PDF bill parser: extract the total kWh from an uploaded electricity
// bill to pre-fill the usage for the cost comparison. Bill layouts vary wildly,
// so this is a heuristic ASSIST (the user verifies/adjusts), not a guarantee.
// pdf.js is lazy-loaded (pinned + SRI) only when a PDF is actually uploaded.
window.OET = window.OET || {};

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
const PDFJS_SRI = 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e';

OET._pdfjs = null;
function ensurePdfjs() {
  if (OET._pdfjs) return OET._pdfjs;
  OET._pdfjs = new Promise((resolve) => {
    if (window.pdfjsLib) { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; return resolve(window.pdfjsLib); }
    const s = document.createElement('script');
    s.src = PDFJS; s.integrity = PDFJS_SRI; s.crossOrigin = 'anonymous';
    s.onload = () => { if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; resolve(window.pdfjsLib || null); };
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
  return OET._pdfjs;
}

// PDF text -> { totalKwh, totalCost, days }, each null when not found.
//  totalKwh  = the largest "<n> kWh" figure (usually the period's total usage).
//  totalCost = the bill's total amount (near "total"/"amount due"; else largest $).
//  days      = length of the billing period, as a count ("91 days") or from its two dates.
OET.readBillText = function (text) {
  const number = (s) => parseFloat(s.replace(/,/g, ''));
  const kwh = Array.from(text.matchAll(/([\d][\d,]*(?:\.\d+)?)\s*kwh/gi)).map((m) => number(m[1])).filter((n) => n > 0);
  // total amount: prefer figures labelled total/amount due/payable, else largest money value
  const labelled = Array.from(text.matchAll(/(?:total|amount\s*(?:due|payable)|balance\s*due)[^\d$€£]{0,30}[$€£]?\s*([\d,]+\.\d{2})/gi)).map((m) => number(m[1]));
  const money = labelled.length ? labelled : Array.from(text.matchAll(/[$€£]\s*([\d,]+\.\d{2})/g)).map((m) => number(m[1]));
  const max = (list) => (list.length ? Math.max.apply(null, list) : null);
  return { totalKwh: max(kwh), totalCost: max(money), days: billDays(text) };
};

// Bills run from about a month to a year; other day counts ("due in 14 days") are not the period.
const isPeriod = (n) => n >= 25 && n <= 370;
function billDays(text) {
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const DATE = '(\\d{1,2})(?:st|nd|rd|th)?[ ./-]([a-z]{3,9}|\\d{1,2})[ ./-](\\d{4}|\\d{2})\\b';
  const range = text.match(new RegExp(`${DATE}\\s*(?:to|until|-|–|—)\\s*${DATE}`, 'i'));
  if (range) {
    const day = (d, m, y) => Date.UTC(+y < 100 ? 2000 + +y : +y, /^\d/.test(m) ? +m - 1 : MONTHS.indexOf(m.slice(0, 3).toLowerCase()), +d);
    const days = Math.round((day(range[4], range[5], range[6]) - day(range[1], range[2], range[3])) / 864e5) + 1;
    if (isPeriod(days)) return days;
  }
  const counts = Array.from(text.matchAll(/\b(\d{2,3})\s*days\b/gi)).map((m) => +m[1]).filter(isPeriod);
  return counts.length && counts.every((n) => n === counts[0]) ? counts[0] : null;
}

// arrayBuffer -> what readBillText finds in it.
OET.parseBillPdf = async function (arrayBuffer) {
  const lib = await ensurePdfjs();
  if (!lib) throw new Error('pdf.js failed to load');
  const pdf = await lib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
  let text = '';
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    text += tc.items.map((it) => it.str).join(' ') + ' ';
  }
  return OET.readBillText(text);
};
