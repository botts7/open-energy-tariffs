// Foreign-exchange snapshot so rates COLOUR-compare and the ranking's nominal
// 'sticker price' lens convert to USD. USD per 1 unit of each currency. FX rates
// are facts (not copyrightable); refreshed at build time and DATE-STAMPED below.
// Displayed plan rates always stay in their local currency. Note: market FX is
// noisy; the ranking's PPP lens is the fairer cross-country comparison.
// Source: open.er-api.com (exchangerate-api.com free endpoint), USD base.
// Regenerate: node scripts/refresh-fx.mjs
window.OET = window.OET || {};
OET.FX_AS_OF = '2026-12-14';
OET.FX_SOURCE = 'exchangerate-api.com';
OET.FX = {
  USD: 1, AUD: 0.6524, EUR: 1.079, GBP: 1.292, CAD: 0.6957, NZD: 0.5386, SGD: 0.7713,
  ZAR: 0.05727, BRL: 0.1741, JPY: 0.006196, INR: 0.0108, PLN: 0.2415, CHF: 1.16, MXN: 0.05038,
  SEK: 0.09574, NOK: 0.1004, DKK: 0.1445, KRW: 0.0007545, THB: 0.02945, MYR: 0.2396, PHP: 0.01561,
  IDR: 0.00005431, CNY: 0.1495, VND: 0.00003835, CLP: 0.0009662, COP: 0.0002841, PEN: 0.2877, ARS: 0.0006138,
  TWD: 0.03025, HKD: 0.1277, AED: 0.2723, SAR: 0.2667, ILS: 0.3007, TRY: 0.01952, CZK: 0.04407,
  HUF: 0.002934, RON: 0.2023, EGP: 0.01849, NGN: 0.000726, KES: 0.007678, PKR: 0.00361, UAH: 0.02204,
};

// rate (local) -> USD-equivalent number (or the rate unchanged if currency unknown).
OET.toUsd = function (v, cur) {
  if (typeof v !== 'number') return v;
  const fx = OET.FX[cur];
  return fx != null ? v * fx : v;
};

// Colour for a local rate, normalised to USD so buckets compare globally.
OET.rateColorFor = function (rate, cur) {
  return OET.rateColor(OET.toUsd(rate, cur));
};
