// The kinds every released client understands. Do NOT add a kind here: clients that
// predate it would fetch its plans and misprice them (see ARCHITECTURE.md §5).
export const BASE_KINDS = new Set(['flat', 'tou']);

/**
 * Can one entry hold both kinds, in tariff and history[]? The build publishes each
 * other kind apart, by the kind of the current tariff.
 */
export const sameBundle = (a, b) => a === b || (BASE_KINDS.has(a) && BASE_KINDS.has(b));
