# Instructions for AI agents

## Commands

Use the scripts in `package.json`, not the tools directly. CI installs with Yarn (`corepack enable`). The Node version is in `.node-version`.

- Format and lint: `yarn lint` fixes (ESLint, then Prettier); `yarn format:ci` only checks, and is what CI runs.
- Type check: `yarn typecheck` (CI runs it).
- Test: `yarn test` (Vitest, which watches in a terminal; use `yarn vitest run <path>` to run once; the script first generates the parser). CI runs `yarn test-coverage`.
- Build: `yarn build` (the React application).
- The Conductor evaluator for the Source Academy Playground is in `src/conductor`. `yarn build:conductor` bundles it to `dist/conductor/GoEvaluator.js`, and `yarn test:conductor` builds and tests the bundle; CI runs it, and pushes to `main` publish it. It runs the single-threaded runtime, without `SharedArrayBuffer`.
- The parser `src/go-virtual-machine-main/virtual-machine/compiler/golang_parser.js` is generated from `parser.peggy` by `yarn generate-parser` (the test and build scripts run it). Change the grammar, never the generated file.
- In a git worktree, run `yarn install` there first.

## Comments

- Write no comment by default. Add one only to say why: a constraint, a non-obvious decision, a workaround, an invariant, or a trap.
- Never say what the code already says. Never tell history: no issue or pull request numbers (a TODO is the exception, below), review findings, "used to" or "previously". That belongs in the commit message and the pull request.
- No commented-out code. Delete it; git remembers.
- A TODO links an issue: `TODO(#123): ...`. This is the one place for an issue number in a comment, because the link is what keeps the TODO from rotting.
- When you change or delete code, fix or delete the comments about it.
- Generated, never hand-edited: `golang_parser.js` and `golang_parser.d.ts` (see above).
- To clean up existing comments, follow the guide <https://docs.sourceacademy.org/developer/comment-cleanup> (source: `app/developer/comment-cleanup.md` in the `docs` repository).
