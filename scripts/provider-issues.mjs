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
  return path === want ? [] : [`id "${provider.id}" belongs in ${want}`];
}

/** Problems with the provider a tariff entry points to; `providerIds` is a Set. */
export function providerRefIssues(meta, providerIds) {
  if (meta.providerId === undefined || providerIds.has(meta.providerId)) return [];
  return [`meta.providerId "${meta.providerId}" has no valid record (expected ${providerPath(meta.providerId)})`];
}
