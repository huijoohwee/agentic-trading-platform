import pack from './playbook-policy.json' with { type: 'json' };
import { canonical, digest } from './rules.mjs';

export const playbookProfileIds = Object.freeze(Object.keys(pack.profiles));
export const policyValue = (profile, key) => profile.keys[key]?.value ?? null;

export async function playbookProfile(id) {
  if (!playbookProfileIds.includes(id)) throw Error('Choose the cloud or desk playbook profile');
  const profile = structuredClone({ schema: 'playbook-policy/v1', id, source: pack.source,
    ...pack.profiles[id], keys: { ...pack.profiles[id].keys, ...pack.entryRules } });
  return { ...profile, digest: await digest(canonical(profile)) };
}

// Management rules are versioned in the PB5 record. PB4 profile digests still restore old archives.
export function playbookManagementRules(id) {
  if (!playbookProfileIds.includes(id)) throw Error('Choose the cloud or desk playbook profile');
  const { lossCount, reducedRiskPct, takeProfitR } = pack.managementRules;
  return structuredClone({ lossCount, reducedRiskPct, takeProfitR, ...pack.managementRules[id] });
}

// The overlay keeps its own rules so previously saved profile digests still verify.
export function playbookLongCallRules() {
  return structuredClone(pack.longCallRules);
}

export const playbookSetupNames = Object.freeze([
  'Reversal Extension', 'Wedge Pop', 'EMA Crossback', 'Base n’ Break', 'CAN SLIM breakout',
  'Buyable gap-up', 'Ignite Bar', 'Volatility contraction',
]);
