// Pure rule: which stored Swiss entries no longer have a price in ElCom's latest year.

// Operators merge or stop: 1 to 3 % leave the list each year. A list that is shorter than this
// share of the stored entries is a failed or unfinished publication, not a wave of departures.
const MIN_SHARE = 0.9;

/**
 * @param {string[]} stored   ids of the entries in tariffs/CH
 * @param {Set<string>} listed  ids of the entries made from the latest year's list
 * @returns {{departed: string[], tooShort: boolean}} nothing is departed when the list is too short
 */
export function departedEntries(stored, listed) {
  const tooShort = listed.size === 0 || listed.size < stored.length * MIN_SHARE;
  return { departed: tooShort ? [] : stored.filter((id) => !listed.has(id)).sort(), tooShort };
}
