const MAP: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't' };
const RESERVED = ['commons', 'ianfounder'];

export const GENESIS = [
  {
    id: 'genesis-commons',
    sub: 'genesis:commons',
    handle: 'commons',
    name: 'Commons',
    bio: '系統更新與安全公告。',
    founder: 0,
    post: '歡迎。系統更新與安全公告發在這裡。',
  },
  {
    id: 'genesis-ian',
    sub: 'genesis:ian_founder',
    handle: 'ian_founder',
    name: 'Ian',
    bio: 'Commons 創辦人。',
    founder: 1,
    post: 'Commons 從這裡開始。',
  },
] as const;

export const GENESIS_OWNER: Record<string, string> = {
  commons: 'genesis-commons',
  ian_founder: 'genesis-ian',
};

export function foldHandle(input: string): string {
  let out = '';
  for (const ch of input.trim().toLowerCase().replace(/^@+/, '')) {
    if (ch === '_' || ch === '.' || ch === '-' || ch === ' ') continue;
    const mapped = MAP[ch] ?? ch;
    if (mapped >= 'a' && mapped <= 'z') out += mapped;
  }
  return out;
}

function squeeze(value: string): string {
  return value.replace(/(.)\1+/g, '$1');
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

/** Reserved genesis handles and confusable or lookalike spellings. */
export function isLookalikeHandle(input: string): boolean {
  const folded = foldHandle(input);
  if (!folded) return false;
  const squeezed = squeeze(folded);
  for (const reserved of RESERVED) {
    const flat = squeeze(reserved);
    if (folded === reserved || folded.includes(reserved)) return true;
    if (squeezed === flat) return true;
    if (levenshtein(folded, reserved) <= 1) return true;
  }
  return false;
}

export async function fingerprintOf(seed: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 32).replace(/(.{4})/g, '$1 ').trim();
}

export function resolveBadge(input: { genesis: boolean; founder: boolean; status: string; badge: string | null; frozen: boolean }): {
  badge: string | null;
  founder: boolean;
} {
  if (input.status === 'circuit') return { badge: null, founder: false };
  if (input.frozen && !input.genesis) return { badge: null, founder: false };
  if (input.genesis) return { badge: 'genesis', founder: input.founder };
  if (input.badge === 'personal' || input.badge === 'team_project' || input.badge === 'team_org') return { badge: input.badge, founder: false };
  return { badge: null, founder: false };
}
