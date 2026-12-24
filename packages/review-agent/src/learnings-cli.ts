// Human-in-the-loop learnings.
//   pnpm learnings harvest --pr <n>   save the violations of a 👍-approved review comment as learnings
//   pnpm learnings add "<text>"       save a human correction as a learning
//   pnpm learnings list               learnings waiting for a decision
//   pnpm learnings promote <id...>    share with every agent (collective knowledge)
//   pnpm learnings keep <id...>       keep as private memory
import { execFileSync } from 'node:child_process';
import { userInfo } from 'node:os';
import { MekoClient, MekoRest } from '@rulerecall/meko-client';
import { COMMENT_MARKER, violationsFromComment } from './review.js';
import { type LearningRow, ReviewStore } from './store.js';

const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required`);
  return v;
};
const [cmd, ...rest] = process.argv.slice(2);
const rest$ = new MekoRest(need('MEKO_API_KEY'), need('MEKO_DATAPACK_ID'));
// Every pending learning and every decision is also logged in onecontext.learnings_log (skipped without DATABASE_URL).
const store = ReviewStore.open(process.env.DATABASE_URL);
const decidedBy = process.env.LEARNINGS_DECIDED_BY ?? userInfo().username;


async function withMeko<T>(fn: (m: MekoClient, conv: string) => Promise<T>): Promise<T> {
  const meko = await MekoClient.connect({ apiKey: need('MEKO_API_KEY'), datapackId: need('MEKO_DATAPACK_ID'), agentId: 'review_agent:onecontext' });
  try {
    return await fn(meko, await meko.conversationCreate(`learnings ${cmd}`));
  } finally {
    await meko.close();
  }
}

if (cmd === 'harvest') {
  const pr = rest[rest.indexOf('--pr') + 1];
  const comments = JSON.parse(execFileSync('gh', ['api', `repos/{owner}/{repo}/issues/${pr}/comments`], { encoding: 'utf8' })) as { body: string; reactions?: { '+1'?: number } }[];
  const approved = comments.filter((c) => c.body.includes(COMMENT_MARKER) && (c.reactions?.['+1'] ?? 0) > 0);
  const lessons = approved.flatMap((c) => violationsFromComment(c.body));
  const logged: LearningRow[] = [];
  await withMeko(async (m, conv) => {
    for (const l of lessons) {
      const id = await m.memoryAdd(conv, l, { origin: 'review', pr });
      if (id) logged.push({ meko_memory_id: id, text: l, origin: 'review', pr_number: Number(pr) });
    }
  });
  await store.logLearnings(logged);
  console.log(`saved ${lessons.length} learning(s) from PR #${pr}`);
} else if (cmd === 'add') {
  const text = rest.join(' ');
  const id = await withMeko((m, conv) => m.memoryAdd(conv, text, { origin: 'human' }));
  if (id) await store.logLearnings([{ meko_memory_id: id, text, origin: 'human', pr_number: null }]);
  console.log('learning saved');
} else if (cmd === 'list') {
  for (const l of await rest$.listLearnings()) console.log(`${l.id}  ${l.memory}`);
} else if (cmd === 'promote') {
  console.log(JSON.stringify(await rest$.promote(rest)));
  await store.decide(rest, 'promoted', decidedBy);
} else if (cmd === 'keep') {
  console.log(JSON.stringify(await rest$.keepPrivate(rest)));
  await store.decide(rest, 'private', decidedBy);
} else {
  console.log('usage: learnings harvest --pr <n> | add "<text>" | list | promote <id...> | keep <id...>');
}
await store.close();
