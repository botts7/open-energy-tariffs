import { loadProviderIds } from '../_lib/providers.mjs';

/** Ids of the provider records in providers/AU, for providerIdOf (./identity.mjs). */
export const auProviderIds = () => loadProviderIds('AU');
