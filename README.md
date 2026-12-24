# RuleRecall

**One project memory for every coding agent, built on [Meko](https://mekodata.ai).**

Teams now run several coding agents at once. Each one starts from zero. The team's standards get copied into separate rules files
(`CLAUDE.md`, `AGENTS.md`, …) that drift apart, and a decision made in one session is lost to the next.

RuleRecall keeps the team's standards, architecture decisions and learnings in **one Meko datapack**. Claude Code and Codex read from
it and write to it. A review agent checks pull requests against that same memory, and a person decides which learnings to share.

- **Results dashboard:** https://rulerecall.vercel.app
- **Documentation:** [docs/](docs/README.md)
- **Demo video (3 min):** https://youtu.be/kCBIDmeSOQI

Built for **ContextCon: Remember Everything**, theme 1, *One Memory, Every Coding Agent*.

## Does it work?

On [ofetch](https://github.com/unjs/ofetch), a real open-source library, agents got tasks whose prompts left out the team's
conventions. Hidden checks then tested whether the code followed them.

| | Without Meko | With Meko |
|---|---|---|
| **Team rules followed** (Sonnet 5.5, Haiku 5.5 and Codex) | 3 of 15 checks | **15 of 15** |
| **Cost per task** (Claude) | Lower | About 1.4× to 2.8× higher |

These are first results, not a statistic: two tasks, one run per task, mode and model. Memory costs more per task. What it buys is
following rules that no agent can guess. The full benchmark (10 tasks × 2 modes × 2 agents) runs in January.
See the [method and limits](docs/benchmark.md) and the [full results](bench/realworld/ofetch/RESULTS.md).

## Use it in your repository

You need Node 20.18.1 or later, a free [Meko Cloud](https://mekodata.ai) account and its API key exported as `MEKO_API_KEY`.

```bash
npx rulerecall init
```

It creates the Meko datapack, writes `CLAUDE.md`, `AGENTS.md` and a `context/` folder for your standards, and connects Claude Code
(`.mcp.json`) and Codex (`.codex/config.toml`).

Write your standards in `context/`, then upload them:

```bash
npx rulerecall upload
```

Open Claude Code or Codex in the repository. Claude Code asks once to approve the server, and Codex asks once to trust the folder.

- **Your text is never overwritten.** Existing agent files get one section appended. A second run changes nothing.
- **Your key is never written to a file.** The config only names `MEKO_API_KEY`.
- **`--dry-run` shows the plan first.** `--datapack <id>` uses a datapack you already have.

Step by step: [Getting started](docs/getting-started.md).

## How it works

1. **One memory.** Standards live in `context/` and are uploaded to the datapack. The agent files hold no rules, only instructions
   to search the datapack first.
2. **Every agent reads it.** Before editing, the agent asks one short question per topic and applies the rules it gets back.
3. **Every agent writes to it.** Decisions and corrections are saved, so the next agent can find them.
4. **Reviews cite it.** The review agent comments with the rule, file, line, problem and source.
5. **A person decides.** A 👍 on a review marks its problems for saving as learnings. Someone promotes them or keeps them private.
6. **Every review leaves a trace.** The verdict, the sources and the report are stored in Meko, and the next review of the same
   pull request reads the last report back and says what was fixed.

## One file per agent, or one shared memory?

| | A rules file per agent | RuleRecall |
|---|---|---|
| **Where standards live** | A copy in each agent's file | Once, in the datapack |
| **Keeping agents in sync** | Repeat each change in every file | Every agent reads the same source |
| **A decision made in one session** | Lost unless someone writes it down | Saved, and found by the next agent |
| **A human correction** | Fixed in that chat only | Saved as a memory |
| **What gets loaded** | The whole file, on every task | What the search returns for the task |
| **Code review** | Needs its own copy of the rules | Cites the same memory |

## One change, start to finish

PR #58 went through every step:

1. **Before editing**, the coding agent followed the protocol in its agent file: search the datapack first, then apply the
   rules that come back.
2. **On push**, the review agent read the diff, searched the team memory with `teamSearch` and posted its comment with the rules
   it checked.
3. **In Meko**, the review left a trace turn (request, source ids, plan, verdict) and the full report as an artifact.
4. **On the next push**, the review agent read that report back with `artifact_get`, compared it and wrote what was fixed, added
   or still open. Both runs are rows in `reviews`, the second with `previous_artifact_hash` set.
5. **After merge**, a 👍 would turn its findings into pending learnings for a person to promote or keep private.

The trace itself: [Decision trace](docs/meko.md).

## How Meko is used

Every part of Meko the challenge names, and where RuleRecall uses it. Only what the code really does.

```mermaid
flowchart LR
  ctx[context/ standards] -->|upload| dp[(Meko datapack)]
  a1[Claude Code] <-->|search, memory_add| dp
  a2[Codex / other agents] <-->|search, memory_add| dp
  rv[Review agent] -->|teamSearch| dp
  rv -->|trace turn + artifact_put| dp
  rv -->|comment| pr[Pull request]
  pr -->|thumbs up| lr[learnings harvest]
  lr -->|pending| hu{Person}
  hu -->|promote| dp
  hu -->|keep private| pv[Private]
```

| Meko part | What RuleRecall does with it | Where |
|---|---|---|
| **Datapack** | One workspace for standards, decisions and history, shared by every agent | [`packages/cli/src/init.mjs`](packages/cli/src/init.mjs) |
| **Knowledge base** | Style guide, conventions, 8 ADRs and a generated FAQ | [`packages/cli/src/upload.mjs`](packages/cli/src/upload.mjs), [`faq.mjs`](packages/cli/src/faq.mjs) |
| **Context search** | `context_search` and `knowledgebase_search` before any edit and in every review | Agent protocol in [`init.mjs`](packages/cli/src/init.mjs), [`review.ts`](packages/review-agent/src/review.ts) |
| **Memory** | `memory_add` for decisions and human corrections | Agent protocol, [`learnings-cli.ts`](packages/review-agent/src/learnings-cli.ts) |
| **Sharing and collaboration** | Each agent writes under its own `agent_id` (`claude_code:…`, `codex:…`, `review_agent:…`) into the same datapack; a promoted memory is read by every agent, and `teamSearch` brings promoted memories back even when `context_search` drops them | [`init.mjs`](packages/cli/src/init.mjs), [`mcp.ts`](packages/meko-client/src/mcp.ts) (`teamSearch`) |
| **Learning** | 👍 on a review → pending learning → a person promotes it or keeps it private; each step logged in `learnings_log` | [`learnings-cli.ts`](packages/review-agent/src/learnings-cli.ts), [`store.ts`](packages/review-agent/src/store.ts) |
| **Conversations** | One conversation per session or review, with token usage | Agent protocol, [`cli.ts`](packages/review-agent/src/cli.ts) |
| **Decision tracing** | Each review writes one turn with the request, the sources it relied on (by id), its plan, the verdict and the report hash | [`trace.ts`](packages/review-agent/src/trace.ts) |
| **Artifacts** | Each review report stored whole with `artifact_put`; the next review of the same PR reads it back with `artifact_get` and says what was fixed | [`cli.ts`](packages/review-agent/src/cli.ts), [`history.ts`](packages/review-agent/src/history.ts) |
| **Self-learning** | Finding weak searches and proving a fix: one went from 0.738 to 0.843 | By hand, see [Meko integration](docs/meko.md) |
| **Postgres in the context** | **Not used.** The Supabase database ([`supabase/migrations`](supabase/migrations)) holds the dashboard, benchmark and review records, not Meko context | — |

Sharing a datapack with other Meko accounts (`datapack_share`) is not used yet.

Limits, endpoints and traps: [Meko integration](docs/meko.md).

## What is in this repository

```
packages/cli           init and upload, the part you use in your own repository
packages/meko-client   typed Meko client with rate limit and quota guard
packages/review-agent  pull request review and learnings
packages/bench         benchmark runner, with and without Meko
apps/taskapi           demo API that the benchmark tasks change
apps/dashboard         public results page
context/               TaskAPI's standards, uploaded to the datapack
bench/                 tasks, hidden checks and the code agents wrote
docs/                  documentation
```

## Work on this repository

```bash
pnpm install
pnpm lint
pnpm test
```

No keys are needed for that. [Development](docs/development.md) covers environment variables, the database and CI.

## License

[MIT](LICENSE). Built by [InovaTech Web IA](https://inovatechwebia.com.br). Not affiliated with Meko or YugabyteDB.
