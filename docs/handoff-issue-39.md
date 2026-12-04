# Handoff: issue #39 — final release-readiness closure (plan §7)

Repo: /Users/frim/Home/projects/lod-rules. Read AGENTS.md first. Issue: `gh api repos/FrimJo/lod-rules/issues/39`.

## State when handed over (4 Dec 2026)

- Core Phases 0–12 are accepted. There is no extraction unit left (see docs/extraction-checkpoint.md "Next unit").
- Merged into `main`: PR #49 (issue #48, `issue.dungeon.darkness_undefined`) and PR #50 (issue #42: ask-evidence retrieval fixes, plus the `core.magic.miscast` → `core.magic.casting.failure` dependency, re-reviewed as `review.magic.6`). `claustrophobic_wizard_corridor` stays a known retrieval caveat (Phase 12 ledger).
- When #39 is closed, delete this file or fold it into the ledger.

## Task (from plan §7 "For final release readiness")

1. Full gate on a clean `main`: `npm run validate`, `npm test` (use `npx vitest run --maxWorkers=2`), `npm run lint`, `git diff --check`, `npm run report:coverage` and `npm run graph -- report`. Both reports must regenerate unchanged.
2. Determinism: run `npm run build:corpus` twice from identical inputs and byte-compare `generated/corpus/` (bundles, graph, manifest). For example, copy the first output aside, rebuild, then `diff -r` and compare `shasum`. The contract is in docs/corpus-bundles.md.
3. Run representative queries against the built bundles (`npm run retrieve -- call lod_search|lod_get ...`), and run the retrieval acceptance suite (`tests/retrieve/acceptance.test.ts`, fixture `tests/fixtures/retrieval-acceptance.json`).
4. Clean-checkout reproduction: make a fresh `git clone` into a temp dir, `npm ci` with the declared toolchain (check `engines` / `.nvmrc` in package.json), then run the documented commands and confirm the outputs match.
5. Update docs/corpus-completion-plan.md so it separates three things: completed core phases, optional/deferred work (§6, issues #40, #41, #44–#47, #43), and genuine remaining source uncertainties (`review/` unresolved issues, e.g. `issue.sanity.inn_recovery_stay_limit`).

## Acceptance

- Determinism and clean-checkout reproduction are recorded in a ledger entry under docs/ledgers/ (new file, e.g. `release-readiness.md`, or extend `phase-11-deterministic-compilation.md`).
- docs/extraction-checkpoint.md "Current position" and "Next unit" are updated. Don't write session narrative.
- Validate, test and lint pass. Commit on a branch, open a PR that closes #39, and link it.

## Gotchas

- `git push` over SSH may fail. Push over HTTPS (`https://github.com/FrimJo/lod-rules.git`), then set upstream by fetching into `refs/remotes/origin/<branch>`. `gh` view commands are broken; use `gh api`.
- `clients/web` tests have 3 failures that already exist on `main` (perks/spells, Backgrounds, light source bonuses). They are outside the root gate. Note them; don't fix them under #39.
- Ask evaluation (`npm run ask:evaluate`) needs `TYPESAFE_API_KEY` from `.env.local` even for cached runs, and it spends Jev calls when the cache misses. It is not required for #39.
- Never hand-edit `generated/` or `docs/coverage-report.md`. Changing an object or issue that a review covers makes that review stale. It then needs a fresh independent `corpus-reviewer` record.
