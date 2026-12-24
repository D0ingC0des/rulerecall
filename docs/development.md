# Development

## Setup

You need pnpm 12 and Node 20.18.1 or later. CI uses Node 22, and the dashboard's snapshot scripts need a version that runs
TypeScript directly, such as 24.

```bash
git clone https://github.com/D0ingC0des/rulerecall.git
cd rulerecall
pnpm install
pnpm lint
pnpm test
```

Lint and tests need no keys or database.

## Environment variables

`.env.example` lists the main ones. **The scripts do not load `.env` by themselves**, so export the variables or use your own loader.

| Variable | Used by |
|---|---|
| `MEKO_API_KEY` | CLI, review agent, benchmark, memory timeline, both agents |
| `MEKO_DATAPACK_ID` | CLI, review agent, benchmark, memory timeline |
| `MEKO_API_URL` | `upload` only. Default `https://api.mekodata.ai/api/v1` |
| `ANTHROPIC_API_KEY` | Review agent, benchmark |
| `DATABASE_URL` | TaskAPI, benchmark, dashboard, review agent and learnings (optional there) |
| `PORT` | TaskAPI. Default 8787 |

Options for a single part are on its own page: [review agent](review-agent.md#run-it) and [benchmark](benchmark.md#run-it).

If you keep `MEKO_DATAPACK_ID` exported, `init` uses that datapack in new repositories instead of creating one.

## Commands

| Command | Where | Effect |
|---|---|---|
| `pnpm lint`, `pnpm test`, `pnpm build` | root | Runs it in every package that has it |
| `node scripts/upload-context.mjs` | root | Uploads `context/` to the datapack |
| `pnpm smoke` | `packages/meko-client` | Calls the real Meko service. May use quota |
| `pnpm review`, `pnpm learnings` | `packages/review-agent` | [Reviews](review-agent.md) |
| `pnpm bench`, `pnpm realworld` | `packages/bench` | [Benchmark](benchmark.md) |

## Database

Postgres on Supabase, schema `onecontext`. Migrations are in `supabase/migrations`, in order of file name.

| Tables | Content |
|---|---|
| `projects`, `tasks`, `comments` | TaskAPI. `comments` is there for benchmark task T01 |
| `bench_tasks`, `bench_runs`, `rule_violations` | Benchmark |
| `reviews`, `learnings_log` | One row per PR review (verdict, source ids, conversation id, report hash) and the learning cycle (pending, promoted, private) |
| `v_learning_cycle` | Counts of reviews and learnings by status, no text, for the dashboard |
| `v_bench_summary` | View with averages per agent and mode |

The apps connect with `onecontext_app`, a role limited to this schema. The migrations grant it some rights but do not create it, so a
new database needs that role, its policies and its remaining rights set up first. Use `prepare: false` behind Supabase's
transaction pooler.

## CI

| Workflow | When | What |
|---|---|---|
| `ci.yml` | Pull requests and pushes to `main` | Lint and tests |
| `review.yml` | Pull requests that change `apps/taskapi/**` or `packages/review-agent/**` | Review against the team memory |
| `memory-snapshot.yml` | Every 6 hours, or by hand | Refreshes the dashboard's timeline |

GitHub secrets: `MEKO_API_KEY`, `ANTHROPIC_API_KEY` and `DATABASE_URL` (review records; the review runs without it).

## Contributing

1. Branch from an up-to-date `main`.
2. Follow the rules in [`context/STYLE_GUIDE.md`](../context/STYLE_GUIDE.md). Agents get them from the datapack.
3. Add tests for new behaviour.
4. Run `pnpm lint` and `pnpm test`.
5. Open a pull request and merge once the `test` check passes.
6. If `context/` changed, upload it after the merge.

## Publishing the CLI

The CLI is on npm as `rulerecall`. For a new version:

1. Raise the version in `packages/cli/package.json`.
2. Run `npm publish --dry-run` inside `packages/cli` and read the file list.
3. Run `npm login`, then `npm publish` in an interactive terminal: npm asks for two-factor confirmation in the browser.
4. Check it from an empty folder with `npx rulerecall@latest init --dry-run`.
