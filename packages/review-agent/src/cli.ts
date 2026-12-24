// Usage: pnpm review --pr <number>   (in CI)    |   pnpm review --diff <file> [--dry]   (local)
// REVIEW_LLM=claude-cli runs the model through Claude Code headless instead of the API.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { MekoClient } from '@rulerecall/meko-client';
import { claudeCliLlm } from './claude-cli-llm.js';
import { claudeLlm } from './llm.js';
import { compareWithPrevious, formatSince, type Since } from './history.js';
import { COMMENT_MARKER, formatComment, review } from './review.js';
import { ReviewStore } from './store.js';
import { reviewTrace } from './trace.js';

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required`);
  return v;
};

const pr = arg('pr');
const diffFile = arg('diff');
const dry = process.argv.includes('--dry');
const diff = diffFile ? readFileSync(diffFile, 'utf8') : execFileSync('gh', ['pr', 'diff', pr ?? ''], { encoding: 'utf8' });

const meko = await MekoClient.connect({ apiKey: need('MEKO_API_KEY'), datapackId: need('MEKO_DATAPACK_ID'), agentId: 'review_agent:onecontext' });
// Local and dry runs never touch the database.
const store = ReviewStore.open(pr && !dry ? process.env.DATABASE_URL : undefined);
try {
  const conv = await meko.conversationCreate(pr ? `review PR #${pr}` : 'review local diff');
  const out = await review(diff, { search: (q) => meko.teamSearch(conv, q, 6), llm: process.env.REVIEW_LLM === 'claude-cli' ? claudeCliLlm() : claudeLlm(need('ANTHROPIC_API_KEY')) });

  // Read the previous report of this PR back from Meko by its hash and say what changed since.
  let since: Since | null = null;
  const prevHash = pr && store.enabled ? await store.lastArtifactHash(Number(pr)) : null;
  if (prevHash) {
    try {
      since = compareWithPrevious(prevHash, await meko.artifactGet(conv, prevHash), out.violations);
    } catch (e) {
      console.warn(`could not read the previous report ${prevHash.slice(0, 12)}: ${(e as Error).message}`);
    }
  }
  const body = formatComment(out, since ? formatSince(since) : undefined);

  await meko.trackTokenUsage(conv, { name: 'pr_review', input_tokens: out.usage.input_tokens, output_tokens: out.usage.output_tokens, model: out.model });
  const artifactHash = await meko.artifactPut(conv, `review-${pr ?? 'local'}.md`, body);
  // The decision trace costs one conversation turn per review.
  try {
    await meko.conversationAddMessage(conv, reviewTrace(pr ? `PR #${pr}` : 'a local diff', diff, out, artifactHash, since));
  } catch (e) {
    console.warn(`could not write the decision trace: ${(e as Error).message}`);
  }
  if (pr) {
    await store.saveReview({
      pr_number: Number(pr),
      verdict: out.verdict,
      violations: out.violations.length,
      memories_used: out.memoriesUsed.map((m) => ({ kind: m.kind, id: m.id })),
      tokens: out.usage.input_tokens + out.usage.output_tokens,
      model: out.model,
      meko_conversation_id: conv,
      artifact_hash: artifactHash,
      previous_artifact_hash: since?.hash ?? null,
    });
  }

  if (dry || !pr) {
    console.log(body);
  } else {
    // Edit the previous review comment instead of stacking new ones.
    const comments = JSON.parse(execFileSync('gh', ['api', `repos/{owner}/{repo}/issues/${pr}/comments`], { encoding: 'utf8' })) as { id: number; body: string }[];
    const prev = comments.find((c) => c.body.includes(COMMENT_MARKER));
    if (prev) execFileSync('gh', ['api', '-X', 'PATCH', `repos/{owner}/{repo}/issues/comments/${prev.id}`, '-f', `body=${body}`]);
    else execFileSync('gh', ['pr', 'comment', pr, '--body', body]);
    console.log(`review posted on PR #${pr}: ${out.verdict}, ${out.violations.length} violation(s)`);
  }
  console.log(JSON.stringify({ verdict: out.verdict, violations: out.violations.length, tokens: out.usage, conversation: conv, artifact: artifactHash, since, quota: meko.quotaSnapshot() }));
  if (out.verdict === 'request_changes' && process.env.REVIEW_FAIL_ON_VIOLATION === '1') process.exitCode = 1;
} finally {
  await store.close();
  await meko.close();
}
