/**
 * Turns a KataGo humanSLProfile id into something a player can read:
 * `rank_5k` -> "5 kyu", `preaz_1d` -> "1 dan (pre-AlphaGo style)",
 * `proyear_1950` -> "Pro, 1950".
 */
export function describeHumanProfile(profile: string): string {
  if (profile.startsWith('proyear_')) {
    const year = profile.slice('proyear_'.length);
    return `Pro, ${year}`;
  }
  const preAz = profile.startsWith('preaz_');
  if (!preAz && !profile.startsWith('rank_')) return profile;
  const rank = profile.slice(preAz ? 'preaz_'.length : 'rank_'.length);
  const parts = rank.split('_');
  const label = parts.map(readRank).join(' vs ');
  return preAz ? `${label} (pre-AlphaGo style)` : label;
}

function readRank(rank: string): string {
  const match = /^(\d+)([kd])$/.exec(rank);
  if (!match) return rank;
  return `${match[1]} ${match[2] === 'k' ? 'kyu' : 'dan'}`;
}

/**
 * The profiles a picker offers: the shipped list, plus the current profile if
 * it is a plain rank the list skips (6k, say, set by "match my level" or the
 * adaptive bot), so the picker shows what is really set.
 */
export function humanProfileOptions(shipped: readonly string[], current: string): string[] {
  if (shipped.includes(current)) return [...shipped];
  const rank = /^rank_(\d{1,2})([kd])$/.exec(current);
  if (!rank) return [...shipped];
  // Kyu ranks count down toward 1k and dan ranks up from 1d.
  const strength = (k: string, kd: string) => (kd === 'k' ? -Number(k) : Number(k) - 1);
  const target = strength(rank[1]!, rank[2]!);
  const out = [...shipped];
  const at = out.findIndex((p) => {
    const m = /^rank_(\d{1,2})([kd])$/.exec(p);
    return m !== null && strength(m[1]!, m[2]!) > target;
  });
  const lastRank = out.reduce((last, p, i) => (p.startsWith('rank_') ? i : last), -1);
  out.splice(at >= 0 ? at : lastRank + 1, 0, current);
  return out;
}
