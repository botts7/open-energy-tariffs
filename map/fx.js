// Foreign-exchange snapshot so rates COLOUR-compare and the ranking's nominal
// 'sticker price' lens convert to USD. USD per 1 unit of each currency. FX rates
// are facts (not copyrightable); refreshed at build time and DATE-STAMPED below.
// Displayed plan rates always stay in their local currency. Note: market FX is
// noisy; the ranking's PPP lens is the fairer cross-country comparison.
// Source: open.er-api.com (exchangerate-api.com free endpoint), USD base.
// Regenerate: node scripts/refresh-fx.mjs
window.OET = window.OET || {};
OET.FX_AS_OF = '2026-12-07';
OET.FX_SOURCE = 'exchangerate-api.com';
OET.FX = {
  USD: 1, AUD: 0.6583, EUR: 1.082, GBP: 1.298, CAD: 0.7027, NZD: 0.5379, SGD: 0.7718,
  ZAR: 0.05738, BRL: 0.1754, JPY: 0.006222, INR: 0.01073, PLN: 0.2431, CHF: 1.172, MXN: 0.05059,
  SEK: 0.09636, NOK: 0.1008, DKK: 0.1446, KRW: 0.0007589, THB: 0.02942, MYR: 0.2388, PHP: 0.0156,
  IDR: 0.00005433, CNY: 0.1498, VND: 0.00003837, CLP: 0.0009701, COP: 0.0002834, PEN: 0.287, ARS: 0.0006176,
  TWD: 0.03028, HKD: 0.1277, AED: 0.2723, SAR: 0.2667, ILS: 0.3051, TRY: 0.01961, CZK: 0.04436,
  HUF: 0.002928, RON: 0.2021, EGP: 0.01855, NGN: 0.0007333, KES: 0.00768, PKR: 0.003618, UAH: 0.02215,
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
