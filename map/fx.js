// Foreign-exchange snapshot so rates COLOUR-compare and the ranking's nominal
// 'sticker price' lens convert to USD. USD per 1 unit of each currency. FX rates
// are facts (not copyrightable); refreshed at build time and DATE-STAMPED below.
// Displayed plan rates always stay in their local currency. Note: market FX is
// noisy; the ranking's PPP lens is the fairer cross-country comparison.
// Source: open.er-api.com (exchangerate-api.com free endpoint), USD base.
// Regenerate: node scripts/refresh-fx.mjs
window.OET = window.OET || {};
OET.FX_AS_OF = '2026-11-30';
OET.FX_SOURCE = 'exchangerate-api.com';
OET.FX = {
  USD: 1, AUD: 0.6645, EUR: 1.094, GBP: 1.31, CAD: 0.7017, NZD: 0.5464, SGD: 0.7748,
  ZAR: 0.05758, BRL: 0.1804, JPY: 0.006268, INR: 0.01073, PLN: 0.2448, CHF: 1.195, MXN: 0.05093,
  SEK: 0.09745, NOK: 0.102, DKK: 0.1466, KRW: 0.0007495, THB: 0.02948, MYR: 0.2426, PHP: 0.01567,
  IDR: 0.00005452, CNY: 0.1501, VND: 0.00003872, CLP: 0.0009635, COP: 0.0002841, PEN: 0.2882, ARS: 0.0006247,
  TWD: 0.03034, HKD: 0.1277, AED: 0.2723, SAR: 0.2667, ILS: 0.3018, TRY: 0.01969, CZK: 0.0448,
  HUF: 0.002956, RON: 0.2051, EGP: 0.01829, NGN: 0.0007353, KES: 0.007679, PKR: 0.003617, UAH: 0.02221,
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
