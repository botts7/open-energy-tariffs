// Decide which committed AU files describe plans that are no longer on offer.
// Pure (no I/O) so the rules that guard against deleting live plans are testable.

/**
 * @param {object} o
 * @param {{file, sourceId?, provider?}[]} o.files  the files as they are on disk NOW,
 *   after this run's writes (a rewritten file carries its new sourceId)
 * @param {Set<string>} o.listedIds  every planId in the retailers' current lists,
 *   including plans whose detail was skipped or failed: listed means on offer
 * @param {Map<string,string>} [o.currentFile]  planId -> the file written this run, so a
 *   renamed plan's old file goes even though its planId is still listed
 * @param {Set<string>} [o.confirmed]  files written or reused this run
 * @param {boolean} [o.pruneUnmarked]  also remove files without a sourceId that this
 *   run did not confirm. Only safe when every listed plan's detail was read.
 * @param {string[]} [o.allowEmpty]  providers that may lose all their files
 * @returns {{remove: string[], held: Record<string, number>}}  held = providers left
 *   alone because nothing of theirs is on offer. The AER host answers an unknown or
 *   renamed retailer code with an empty list, not an error, so that needs a person.
 */
export function planPrune({
  files, listedIds, currentFile = new Map(), confirmed = new Set(), pruneUnmarked = false, allowEmpty = [],
}) {
  const byProvider = new Map();
  for (const f of files) {
    const p = byProvider.get(f.provider) || { keep: 0, gone: [] };
    byProvider.set(f.provider, p);
    let gone;
    if (confirmed.has(f.file)) gone = false;
    else if (!f.sourceId) gone = pruneUnmarked;
    else if (!listedIds.has(f.sourceId)) gone = true;
    else gone = currentFile.has(f.sourceId) && currentFile.get(f.sourceId) !== f.file;
    if (gone) p.gone.push(f.file); else p.keep++;
  }
  const remove = [], held = {};
  for (const [provider, p] of byProvider) {
    if (p.gone.length && !p.keep && !allowEmpty.includes(provider)) held[provider] = p.gone.length;
    else remove.push(...p.gone);
  }
  return { remove, held };
}
