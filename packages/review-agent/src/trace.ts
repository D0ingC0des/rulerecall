// The decision trace of one review: one conversation_add_message turn with the request, the rules used and the verdict.
import type { TraceTurn } from '@rulerecall/meko-client';
import type { Since } from './history.js';
import type { ReviewOutput } from './review.js';
import { changedFiles } from './review.js';

export function reviewTrace(target: string, diff: string, out: ReviewOutput, artifactHash: string, since: Since | null): TraceTurn {
  const sources = out.memoriesUsed.map((m) => `${m.kind}:${m.id}`);
  const verdict = out.verdict === 'approve' ? 'approve' : `request_changes (${out.violations.map((v) => `${v.rule_id} ${v.file}`).join('; ')})`;
  return {
    input: `Review ${target} against the team rules. Files: ${changedFiles(diff).join(', ') || 'none'}.`,
    output: `Verdict: ${verdict}. ${out.summary}`.slice(0, 4000),
    plan: [
      'Search the team memory for the rules this diff touches.',
      'Check every added line against the rules returned.',
      since ? 'Compare with the previous report read back from Meko.' : 'Store the report as an artifact for the next review.',
    ],
    reasoning: `Relied on ${sources.length} team sources (${out.memoriesUsed.filter((m) => m.kind === 'memory').length} memories). ${out.violations.length} violation(s) cited ${[...new Set(out.violations.map((v) => v.memory_ref))].join(', ') || 'no rule'}.`,
    metadata: {
      sources,
      verdict: out.verdict,
      violations: out.violations.map((v) => ({ rule: v.rule_id, file: v.file, line: v.line, ref: v.memory_ref })),
      tokens: out.usage.input_tokens + out.usage.output_tokens,
      model: out.model,
      artifact_sha256: artifactHash,
      previous_artifact_sha256: since?.hash ?? null,
      fixed_since_previous: since?.fixed ?? null,
    },
  };
}
