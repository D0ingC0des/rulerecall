// Reviews a pull request diff against the team memory stored in Meko.
import type { ContextSearchResult } from '@rulerecall/meko-client';

export const RULE_IDS = ['R01', 'R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R08'] as const;
export type RuleId = (typeof RULE_IDS)[number];

export interface Violation {
  rule_id: RuleId;
  file: string;
  line: number | null;
  detail: string;
  /** Which ADR or memory the reviewer relied on (e.g. "ADR-001" or a memory id). */
  memory_ref: string;
}

export interface ReviewResult {
  verdict: 'approve' | 'request_changes';
  summary: string;
  violations: Violation[];
}

export interface ReviewOutput extends ReviewResult {
  memoriesUsed: { kind: 'memory' | 'knowledge'; id: string; text: string }[];
  usage: { input_tokens: number; output_tokens: number };
  model: string;
}

/** What the reviewer needs from Meko and from the LLM; injected so tests run offline. */
export interface ReviewDeps {
  search(query: string): Promise<ContextSearchResult>;
  llm(system: string, user: string): Promise<{ result: ReviewResult; usage: { input_tokens: number; output_tokens: number }; model: string }>;
}

const MAX_DIFF_CHARS = 60_000;

/** Files touched by a unified diff. */
export function changedFiles(diff: string): string[] {
  return [...diff.matchAll(/^\+\+\+ b\/(.+)$/gm)].map((m) => m[1] ?? '').filter(Boolean);
}

/** One retrieval query built from what the diff touches. */
export function buildQuery(diff: string): string {
  const files = changedFiles(diff);
  const added = diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).join('\n');
  const topics: string[] = [];
  if (/throw |onError|ApiError|status\(/.test(added)) topics.push('error format');
  if (/req\.(json|query|param)|z\.|schema/.test(added)) topics.push('input validation');
  if (/delete|deleted_at/i.test(added)) topics.push('deletes');
  if (/Date|timestamp|_at\b|dueDate/.test(added)) topics.push('dates');
  if (/limit|cursor|offset|page/i.test(added)) topics.push('pagination');
  if (/app\.(get|post|put|patch|delete)\(/.test(added)) topics.push('route naming');
  if (/\bany\b/.test(added)) topics.push('typescript any');
  if (files.some((f) => f.includes('/routes/')) && !files.some((f) => f.includes('/test/'))) topics.push('tests per feature');
  return `Team standards for a change to ${files.join(', ') || 'the codebase'}${topics.length ? ` touching ${topics.join(', ')}` : ''}.`;
}

const ROUTE_ADDED = /^\+(?!\+\+).*\bapp\.(get|post|put|patch|delete)\(/m;

/**
 * R08 is about a test that is missing, so no added line "breaks" it and the model never reports it.
 * Checked here instead: a diff that adds a route under apps/taskapi/src must also touch apps/taskapi/test.
 */
export function missingTestsViolation(diff: string): Violation | null {
  const files = changedFiles(diff);
  const touchesSrc = files.some((f) => f.startsWith('apps/taskapi/src/'));
  const touchesTests = files.some((f) => f.startsWith('apps/taskapi/test/'));
  if (!touchesSrc || touchesTests || !ROUTE_ADDED.test(diff)) return null;
  const file = files.find((f) => f.includes('/routes/')) ?? files.find((f) => f.startsWith('apps/taskapi/src/')) ?? '';
  return {
    rule_id: 'R08',
    file,
    line: null,
    detail: 'New endpoint without a happy-path and an error-path test in apps/taskapi/test.',
    memory_ref: 'ADR-008',
  };
}

export const SYSTEM_PROMPT = `You are the code reviewer for the RuleRecall TaskAPI team.
You review a pull request diff ONLY against the team standards and decisions given to you from the team memory.
Rules have ids R01-R08. Report a violation only when an added line (+) breaks a rule you were given.
Never invent rules. Cite the ADR id or memory you relied on in memory_ref.
If there are no violations, the verdict is "approve".`;

export function buildUserPrompt(diff: string, ctx: ContextSearchResult): string {
  const knowledge = ctx.knowledge_base.map((k) => `- ${k.chunk_text.replace(/\s+/g, ' ').trim()}`).join('\n');
  const memory = ctx.memory.map((m) => `- [memory ${m.id}] ${m.memory}`).join('\n');
  const clipped = diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n... (diff truncated)` : diff;
  return `## Team standards (knowledge base)\n${knowledge || '(none found)'}\n\n## Team memory (decisions and learnings)\n${memory || '(none found)'}\n\n## Pull request diff\n\`\`\`diff\n${clipped}\n\`\`\``;
}

export async function review(diff: string, deps: ReviewDeps): Promise<ReviewOutput> {
  const ctx = await deps.search(buildQuery(diff));
  const { result, usage, model } = await deps.llm(SYSTEM_PROMPT, buildUserPrompt(diff, ctx));
  const violations = result.violations.filter((v) => (RULE_IDS as readonly string[]).includes(v.rule_id));
  const r08 = missingTestsViolation(diff);
  if (r08 && !violations.some((v) => v.rule_id === 'R08')) violations.push(r08);
  return {
    verdict: violations.length > 0 ? 'request_changes' : 'approve',
    summary: result.summary,
    violations,
    memoriesUsed: [
      ...ctx.knowledge_base.map((k) => ({ kind: 'knowledge' as const, id: k.id, text: k.chunk_text.slice(0, 160) })),
      ...ctx.memory.map((m) => ({ kind: 'memory' as const, id: m.id, text: m.memory.slice(0, 160) })),
    ],
    usage,
    model,
  };
}

export const COMMENT_MARKER = '<!-- onecontext-review -->';

/** sinceLine: the comparison with the previous report of the same PR, when there is one. */
export function formatComment(out: ReviewOutput, sinceLine?: string): string {
  const head = out.verdict === 'approve' ? '✅ **RuleRecall review: approved**' : `❌ **RuleRecall review: ${out.violations.length} violation(s) of team standards**`;
  const rows = out.violations.map((v) => `| ${v.rule_id} | \`${v.file}${v.line ? `:${v.line}` : ''}\` | ${v.detail.replace(/\|/g, '\\|')} | ${v.memory_ref} |`);
  const table = rows.length ? `\n\n| Rule | Where | Problem | Source |\n|---|---|---|---|\n${rows.join('\n')}` : '';
  const sources = out.memoriesUsed.slice(0, 6).map((m) => `- ${m.kind}: ${m.text.replace(/\s+/g, ' ')}`).join('\n');
  return `${COMMENT_MARKER}\n${head}\n\n${out.summary}${sinceLine ? `\n\n${sinceLine}` : ''}${table}\n\n<details><summary>Team memory used (from Meko)</summary>\n\n${sources || '- none'}\n</details>\n\n<sub>${out.model} · ${out.usage.input_tokens + out.usage.output_tokens} tokens · 👍 this comment to save the fix as a team learning</sub>`;
}

/** Pull "| Rxx | where | problem | source |" rows back out of a review comment. */
export function violationsFromComment(body: string): string[] {
  return [...body.matchAll(/^\| (R0\d) \| `([^`]+)` \| (.+?) \| (.+?) \|$/gm)].map((m) => `${m[1]} learning: ${m[3]} (seen in ${m[2]}; source ${m[4]}).`);
}
