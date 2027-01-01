// Which plan is which. A CDR planId names one VERSION of an offer: a retailer that
// changes a price publishes a new planId. Pure (no I/O) so the rules are testable.
import { slug } from '../_lib/canonical.mjs';

/**
 * Split a planId into the offer it belongs to and its version.
 *   RED552800MRE22@EME -> offer RED552800MRE, version 22 (the next one is ...MRE23)
 *   OR2801692SS@VEC    -> Victoria issues a new number each time, so the whole id
 */
export function parsePlanId(planId) {
  const eme = /^(.*\d[A-Z]+)(\d+)@EME$/.exec(planId);
  if (eme) return { offer: eme[1], version: Number(eme[2]), type: /[A-Z]+$/.exec(eme[1])[0] };
  const other = /^.*\d([A-Z]+)@[A-Z]+$/.exec(planId);
  return { offer: planId.replace(/@.*$/, ''), version: 0, type: other ? other[1] : '' };
}

/** Is `b` the version straight after `a`? Never true in Victoria, whose ids have no version. */
export function isNextVersion(a, b) {
  const x = parsePlanId(a), y = parsePlanId(b);
  return x.version > 0 && x.offer === y.offer && y.version === x.version + 1;
}

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne', year: 'numeric', month: '2-digit', day: '2-digit' });
/** CDR timestamp -> Australian calendar date. Victoria sends local midnight as UTC. */
export function auDate(ts) {
  const d = ts ? new Date(ts) : null;
  return d && !Number.isNaN(d.getTime()) ? day.format(d) : undefined;
}

/**
 * The plans really on offer on `today`: the "CURRENT" list also holds plans whose
 * effectiveTo has passed, and older versions next to the one that replaced them.
 */
export function currentOffers(plans, today) {
  const byOffer = new Map();
  for (const p of plans) {
    const to = auDate(p.effectiveTo);
    if (to && to < today) continue;
    const { offer, version } = parsePlanId(p.planId);
    const other = byOffer.get(offer);
    if (!other || version > parsePlanId(other.planId).version) byOffer.set(offer, p);
  }
  return [...byOffer.values()];
}

/** The name-based id: au-<state>-<network>-<retailer>-<plan>. Several offers can share it. */
export function nameId({ region, distributor, provider, plan }) {
  return ['au', region, distributor, provider, plan].filter(Boolean).map(slug).filter(Boolean).join('-');
}

/** Id for an offer not stored yet: its name plus its offer number. Never reassigned. */
export const newPlanId = (meta, planId) => `${nameId(meta)}-${slug(parsePlanId(planId).offer)}`;

// Everything two plan numbers must have in common to be read as the same product.
function productKey(entry, planId) {
  return [nameId(entry.meta), parsePlanId(planId).type, entry.tariff.kind, entry.tariff.controlledLoad ? 'cl' : ''].join('|');
}

/**
 * Link plans that got a new number to the stored plan they replace. Only when there is
 * no other candidate: one stored plan and one plan on offer with that name and network,
 * and the stored one is gone. A missed link shows as one plan withdrawn and one added;
 * a wrong link would show a price change that never happened.
 *
 * @param {{offer, planId, entry}[]} stored   committed plans
 * @param {{offer, planId, entry}[]} added    plans on offer whose offer is not stored
 * @param {{offer, provider, plan, distributors}[]} onOffer  every plan on offer
 * @returns {Map<string, object>} added offer -> the stored plan it continues
 */
export function linkSuccessors(stored, added, onOffer) {
  const storedNames = new Map(); // nameId -> how many stored plans have it
  for (const { entry: { meta } } of stored) storedNames.set(nameId(meta), (storedNames.get(nameId(meta)) || 0) + 1);
  const brandPlan = (m) => `${slug(m.provider)}|${slug(m.plan)}`;
  const sameBrandPlan = new Map(); // retailer + plan name -> the plans on offer
  for (const o of onOffer) {
    if (!sameBrandPlan.has(brandPlan(o))) sameBrandPlan.set(brandPlan(o), []);
    sameBrandPlan.get(brandPlan(o)).push(o);
  }
  // No network given counts as a possible match: when unsure, don't link.
  const namesakes = ({ meta }) => (sameBrandPlan.get(brandPlan(meta)) || [])
    .filter((o) => !o.distributors?.length || o.distributors.includes(meta.distributor)).length;
  const live = new Set(onOffer.map((o) => o.offer));
  const gone = new Map();
  for (const s of stored) {
    if (!live.has(s.offer) && storedNames.get(nameId(s.entry.meta)) === 1) gone.set(productKey(s.entry, s.planId), s);
  }
  const links = new Map();
  for (const a of added) {
    const s = gone.get(productKey(a.entry, a.planId));
    if (s && namesakes(a.entry) === 1) links.set(a.offer, s);
  }
  return links;
}

/**
 * Id of the provider record (providers/AU) for a CDR plan, from the feed's `brand` code:
 * GloBird writes its brandName in two ways, but brand is always "globird". The code can
 * hold stray spaces. Undefined when `ids` (a Set) has no such record, so a new retailer
 * can still be imported.
 */
export function providerIdOf(plan, ids) {
  const id = `au-${slug(plan.brand || '')}`;
  return ids?.has(id) ? id : undefined;
}
