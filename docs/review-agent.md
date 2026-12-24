# Review agent and learnings

The review agent checks a pull request against the team's memory and cites its source for each problem.

## How a review works

1. Read the diff with `gh pr diff`, or from a file.
2. Build one question, asked with `context_search` and `knowledgebase_search`, from the files and topics the diff touches: errors, input, deletes, dates, lists, routes, types, tests.
3. Ask Meko for the matching standards and memories.
4. Send both to Claude with a fixed answer format. Diffs over 60,000 characters are cut.
5. Drop any violation whose rule id is not R01–R08.
6. Check R08 in code: a change that adds a route without touching the tests is reported even if the model misses it.
7. If this pull request was reviewed before, read the last report back from Meko with `artifact_get` and add a line with what was
   fixed, what is new and what is still open.
8. Store the report in Meko with `artifact_put`, with its token usage, and write the decision trace (see [Meko integration](meko.md#decision-trace)).
9. Record the review in `onecontext.reviews`: verdict, number of violations, source ids, tokens, model, conversation id and report hash.
10. Post one comment, or update the earlier one.

The comment lists each rule, file and line, problem and source.

## Run it

From `packages/review-agent`:

```bash
pnpm review --diff my.diff     # local file, prints the review
pnpm review --pr 12            # posts on the pull request
pnpm review --pr 12 --dry      # prints instead of posting
```

| Variable | Needed | Purpose |
|---|---|---|
| `MEKO_API_KEY`, `MEKO_DATAPACK_ID` | yes | Team memory |
| `ANTHROPIC_API_KEY` | unless using Claude Code | Claude API |
| `REVIEW_MODEL` | no | Default `claude-sonnet-5-5` |
| `REVIEW_LLM=claude-cli` | no | Uses Claude Code headless instead of the API |
| `CLAUDE_BIN` | no | Path to the Claude Code program |
| `REVIEW_FAIL_ON_VIOLATION=1` | no | Exits with an error when a rule is broken |
| `DATABASE_URL` | no | Role `onecontext_app`. Records reviews and learnings; without it they are skipped with a warning |
| `LEARNINGS_DECIDED_BY` | no | Name saved with a promote or keep decision. Default: the system user |

`--dry` only stops the comment and the database record. The search, the model call and the records in Meko still happen.
A database error never fails the review: it prints a warning.

## In CI

`.github/workflows/review.yml` runs only when `apps/taskapi/**` or the reviewer itself (`packages/review-agent/**`) changes. Reviews of other folders spent searches that could not match
any rule. The check fails when the review asks for changes
(`REVIEW_FAIL_ON_VIOLATION=1`) or when the job itself breaks. It is skipped on pull requests from forks, which get no secrets.

## Learnings

From `packages/review-agent`:

```bash
pnpm learnings harvest --pr 12      # save the problems from a review comment that got a 👍
pnpm learnings add "R04: ..."       # save a correction by hand
pnpm learnings list                 # what is waiting for a decision
pnpm learnings promote <id...>      # share with every agent
pnpm learnings keep <id...>         # keep private
```

`harvest` does not check for repeats in Meko, so run it once per pull request. Each learning is also logged in
`onecontext.learnings_log` as `pending`, and `promote` or `keep` sets its status, who decided and when.

## Use it with your own rules

The review agent is written for this repository. The ids R01–R08, the topic patterns, the prompt and the test check in
`src/review.ts` describe TaskAPI. To reuse it, change those and the workflow's `paths`.
