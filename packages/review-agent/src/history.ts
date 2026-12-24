// Compares this review with the previous report of the same PR, read back from Meko by its hash.
import type { Violation } from './review.js';
import { violationsFromComment } from './review.js';

export interface Since {
  hash: string;
  fixed: string[];
  added: string[];
  still: string[];
}

const key = (rule: string, file: string): string => `${rule} ${file.replace(/:\d+$/, '')}`;

/** Rule and file of each violation in a previous comment; line numbers move between pushes, so they are ignored. */
export function previousKeys(previousBody: string): string[] {
  return [...previousBody.matchAll(/^\| (R0\d) \| `([^`]+)` \|/gm)].map((m) => key(m[1] ?? '', m[2] ?? ''));
}

export function compareWithPrevious(hash: string, previousBody: string, current: Violation[]): Since {
  const before = new Set(previousKeys(previousBody));
  const now = new Set(current.map((v) => key(v.rule_id, v.file)));
  return {
    hash,
    fixed: [...before].filter((k) => !now.has(k)),
    added: [...now].filter((k) => !before.has(k)),
    still: [...now].filter((k) => before.has(k)),
  };
}

export function formatSince(s: Since): string {
  const list = (xs: string[]): string => (xs.length ? xs.join(', ') : 'none');
  return `**Since the previous review** (report \`${s.hash.slice(0, 12)}\` read back from Meko): fixed ${list(s.fixed)} · new ${list(s.added)} · still open ${list(s.still)}.`;
}

