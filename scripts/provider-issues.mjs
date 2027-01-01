/** Where a provider record must live: fr-edf -> providers/FR/edf.json. */
export function providerPath(id) {
  return `providers/${id.slice(0, 2).toUpperCase()}/${id.slice(3)}.json`;
}

/**
 * Rules on a schema-valid provider record that the JSON Schema cannot express; [] when
 * it is sound. `path` is relative to the repo root, with forward slashes. Ids decide
 * paths, so this also keeps ids unique.
 */
export function providerIssues(path, provider) {
  const want = providerPath(provider.id);
  return [
    ...(path === want ? [] : [`id "${provider.id}" belongs in ${want}`]),
    ...energyMixIssues(provider.energyMixes ?? []),
  ];
}

// Published shares are rounded, so a full mix can add up to slightly more than 100.
const MAX_TOTAL_PERCENT = 101;

/** The same rules for the mixes of a provider and of a plan, where the year is optional. */
export function energyMixIssues(mixes) {
  const label = (year) => year ?? 'without a year';
  const issues = repeated(mixes.map((m) => m.year)).map((y) => `energyMixes: ${label(y)} is listed twice`);
  for (const { year, sources } of mixes) {
    for (const s of repeated(sources.map((x) => x.source))) issues.push(`energyMixes ${label(year)}: "${s}" is listed twice`);
    const total = sources.reduce((sum, s) => sum + s.percentage, 0);
    if (total > MAX_TOTAL_PERCENT) issues.push(`energyMixes ${label(year)}: shares add up to ${total.toFixed(2)} %`);
  }
  return issues;
}

const repeated = (values) => [...new Set(values.filter((v, i) => values.indexOf(v) !== i))];

/** Problems with the provider a tariff entry points to; `providerIds` is a Set. */
export function providerRefIssues(meta, providerIds) {
  if (meta.providerId === undefined || providerIds.has(meta.providerId)) return [];
  return [`meta.providerId "${meta.providerId}" has no valid record (expected ${providerPath(meta.providerId)})`];
}
