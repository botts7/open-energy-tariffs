// Pure mapping: an operator as ElCom describes it on LINDAS -> a provider record (providers/CH).
import { providerIdFromName } from '../_lib/providers.mjs';

// Check digit of the Swiss company number (UID), eCH-0097.
const WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4];

/** "CHE-108.954.978" -> "CHE108954978"; undefined when it is not a real number. */
export function uidNumber(uid) {
  const digits = /^CHE-(\d{3})\.(\d{3})\.(\d{3})$/.exec(uid ?? '')?.slice(1).join('');
  // ElCom files the other supply areas of one company under made-up 999.999.xxx numbers.
  if (!digits || digits.startsWith('999999')) return undefined;
  const check = (11 - (WEIGHTS.reduce((sum, w, i) => sum + w * digits[i], 0) % 11)) % 11;
  return check === Number(digits[8]) ? `CHE${digits}` : undefined;
}

/** Host name of the address ElCom lists, or undefined. Its deep links are often out of date. */
export function siteHost(url) {
  const host = /^(?:https?:\/\/)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?:[/?#]|$)/i.exec((url ?? '').trim())?.[1];
  return host?.toLowerCase();
}

/** @param {{name: string, uid?: string}} operator  @param {string} [website] an address that answers */
export function mapOperator({ name, uid }, website) {
  const value = uidNumber(uid);
  return {
    id: providerIdFromName('CH', name),
    name,
    country: 'CH',
    ...(website ? { website } : {}),
    ...(value ? { identifiers: [{ scheme: 'CH-UID', value }] } : {}),
  };
}
