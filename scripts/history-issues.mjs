/**
 * Rules on history[] that the JSON Schema cannot express; [] when it is sound.
 * Dates are YYYY-MM-DD strings, so they compare chronologically.
 */
export function historyIssues(entry) {
  const history = entry.history || [];
  const issues = [];
  if (!history.length) return issues;
  const current = entry.tariff.validFrom;
  // Without it the current tariff applies "always", so history would never be read.
  if (!current) issues.push('history needs tariff.validFrom');
  const sorted = [...history].sort((a, b) => a.validFrom.localeCompare(b.validFrom));
  sorted.forEach((h, i) => {
    const label = `history ${h.validFrom}..${h.validTo}`;
    if (h.validFrom > h.validTo) issues.push(`${label}: validFrom is after validTo`);
    if (current && h.validTo >= current) issues.push(`${label}: overlaps the current tariff (validFrom ${current})`);
    if (i && h.validFrom <= sorted[i - 1].validTo) issues.push(`${label}: overlaps ${sorted[i - 1].validFrom}..${sorted[i - 1].validTo}`);
    if (h.tariff.validFrom && h.tariff.validFrom !== h.validFrom) issues.push(`${label}: tariff.validFrom is ${h.tariff.validFrom}`);
    // The build publishes daytype entries apart, by the kind of the current tariff.
    if ((h.tariff.kind === 'daytype') !== (entry.tariff.kind === 'daytype')) issues.push(`${label}: kind "${h.tariff.kind}" cannot be mixed with "${entry.tariff.kind}"`);
  });
  return issues;
}
