import { describe, expect, it } from 'vitest';
import { compareWithPrevious, formatSince } from '../src/history.js';
import type { ReviewOutput, Violation } from '../src/review.js';
import { formatComment } from '../src/review.js';
import { ReviewStore } from '../src/store.js';
import { reviewTrace } from '../src/trace.js';

const v = (rule_id: Violation['rule_id'], file: string): Violation => ({ rule_id, file, line: 3, detail: 'x', memory_ref: 'ADR-001' });
const out = (violations: Violation[]): ReviewOutput => ({
  verdict: violations.length ? 'request_changes' : 'approve',
  summary: 'ok',
  violations,
  memoriesUsed: [{ kind: 'memory', id: 'm1', text: 'secret-ish text' }, { kind: 'knowledge', id: 'k1', text: 't' }],
  usage: { input_tokens: 10, output_tokens: 5 },
  model: 'm',
});

describe('comparing with the previous report', () => {
  const previous = formatComment(out([v('R01', 'apps/taskapi/src/a.ts'), v('R03', 'apps/taskapi/src/b.ts')]));

  it('splits violations into fixed, new and still open, ignoring line numbers', () => {
    const s = compareWithPrevious('abc', previous, [{ ...v('R03', 'apps/taskapi/src/b.ts'), line: 40 }, v('R05', 'apps/taskapi/src/c.ts')]);
    expect(s.fixed).toEqual(['R01 apps/taskapi/src/a.ts']);
    expect(s.added).toEqual(['R05 apps/taskapi/src/c.ts']);
    expect(s.still).toEqual(['R03 apps/taskapi/src/b.ts']);
  });

  it('puts the comparison in the comment', () => {
    const line = formatSince(compareWithPrevious('0123456789abcdef', previous, []));
    expect(formatComment(out([]), line)).toContain('report `0123456789ab` read back from Meko');
  });
});

describe('decision trace', () => {
  it('records sources by id, the verdict and the artifact hash, without memory text', () => {
    const t = reviewTrace('PR #7', '+++ b/apps/taskapi/src/a.ts\n+x', out([v('R01', 'apps/taskapi/src/a.ts')]), 'h1', null);
    expect(t.input).toContain('apps/taskapi/src/a.ts');
    expect(t.output).toContain('request_changes');
    expect(t.metadata).toMatchObject({ sources: ['memory:m1', 'knowledge:k1'], artifact_sha256: 'h1', previous_artifact_sha256: null });
    expect(JSON.stringify(t)).not.toContain('secret-ish');
  });
});

describe('store without a database', () => {
  it('skips every write and read instead of failing the review', async () => {
    const s = ReviewStore.open(undefined);
    expect(s.enabled).toBe(false);
    expect(await s.lastArtifactHash(1)).toBeNull();
    expect(await s.logLearnings([{ meko_memory_id: 'a', text: 't', origin: 'human', pr_number: null }])).toBe(0);
    await s.close();
  });
});
