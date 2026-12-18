# Release readiness

This ledger records the final release-readiness closure of the
[completion plan](../corpus-completion-plan.md#7-shared-gates-and-final-closure) (§7). Spec:
GitHub issue #39. Counts are point-in-time (19 December 2026, `main` at `ed48c97`, input
fingerprint `6efadf39…`). No canonical YAML, schema or script changed.

## Gate on a clean `main`

Run on `ed48c97` in the working checkout (Node 26.15.0) and in a fresh clone (Node 24.24.0, see
below). Both gave the same results.

| Check                               | Result                                              |
| ----------------------------------- | --------------------------------------------------- |
| `npm run validate`                  | Passed, 563 canonical files                         |
| `npx vitest run --maxWorkers=2`     | 180 files passed, 2 skipped; 5,110 tests, 2 skipped |
| `npm run lint`                      | Passed (eslint, prettier, `tsc --noEmit`)           |
| `git diff --check`                  | Clean                                               |
| `npm run report:coverage`           | Regenerated `docs/coverage-report.md` unchanged     |
| `npm run graph -- report`           | Regenerated `docs/graph-report.md` unchanged        |
| `tests/retrieve/acceptance.test.ts` | 84 tests passed over the 62 fixture cases           |

The two skips are the optional provider tests. Outside the root gate, `clients/web` has 3
failing tests that already fail on `main` (starting perks/Arcane perks/Level 1 spells, prayers
and relics; the twenty Backgrounds; light source bonuses): 105 of 108 pass. They are not
release blockers for the corpus and are not fixed here.

## Determinism

`npm run build:corpus` was run three times from the same inputs: once into an empty
`generated/corpus/`, once over that output, and once more after deleting the output. The first
and third outputs were compared with `diff -r` (no differences) and with SHA-256 over every
file (identical lists). Each build reported 17 bundles and input fingerprint
`6efadf39e2d117fa615ae3271863e21807b2916a3743ec9321d9cbccfb79a08e`.

| File                       | Records | SHA-256 (prefix)   |
| -------------------------- | ------: | ------------------ |
| `source-documents.json`    |       4 | `8753e3c06274a2e8` |
| `external-sources.json`    |       6 | `6321c69d54eb619e` |
| `terms.json`               |     117 | `06605698593da96d` |
| `aliases.json`             |     183 | `2e4b772024b3d69b` |
| `sections.json`            |     715 | `5314d420295c93e9` |
| `pages.json`               |     286 | `d49122a0411074e4` |
| `coverage.json`            |     715 | `2a7ea1dc108669bd` |
| `rules.json`               |   1,929 | `b03a2dfcdf8ef363` |
| `entities.json`            |     669 | `d0e21c41142c45df` |
| `tables.json`              |     224 | `d21f80a576354f4d` |
| `procedures.json`          |     125 | `15e81dc57dfab7a4` |
| `state-machines.json`      |       2 | `76bd20937edbe665` |
| `edges.json`               |      17 | `fc1c8b9dde77e589` |
| `issues.json`              |     344 | `efa9cf2734afe7f2` |
| `independent-reviews.json` |     242 | `51258945b838a145` |
| `test-cases.json`          |     787 | `5d7f1e907b0fca2a` |
| `graph.json`               |  20,716 | `593ccc4e907ed159` |
| `manifest.json`            |       — | `9a1367007980975c` |

## Queries against the built bundles

Representative tool calls (`npm run retrieve -- call …`): `lod_search` for "miscast", "inn
recovery sanity" and "wandering monster"; `lod_get` for `core.magic.miscast` and
`table.guild.alchemist_availability`; `lod_resolve` for "AP"; `lod_expand` out of
`core.magic.miscast`. Each returned its expected record first or near the top
(`term.miscast`, `character.sanity.inn_recovery`, `procedure.wandering_monster`,
`term.action_points`), with PDF and printed page citations. `claustrophobic_wizard_corridor`
stays the known caveat in the [Phase 12 ledger](phase-12-retrieval-corpus.md#known-caveats).

## Clean-checkout reproduction

The repository declares no `engines` field and no `.nvmrc`. The declared toolchain is the CI
gate's (`.github/workflows/gate.yml`: Node 24, `npm ci` from `package-lock.json`), so the
reproduction used Node 24.24.0 and npm 11.21.3.

1. `git clone https://github.com/FrimJo/lod-rules.git` into a temporary directory (`ed48c97`).
2. `npm ci`.
3. The gate above, then `npm run build:corpus`.

Results:

- Every gate check passed with the same counts, and both reports regenerated unchanged
  (`git status` clean).
- `generated/corpus/` from the clone is byte-identical to the working checkout's (`diff -r`
  clean, same SHA-256 list, same input fingerprint), across Node 24 and Node 26.
- The seven tool calls above gave byte-identical output in both checkouts. The clone had no
  `generated/retrieval/` index, so its answers came from the bundles alone.

## Closure

Core Phases 0–12 are complete and reproducible. Optional and deferred work and the remaining
source uncertainties are separated in [plan §6](../corpus-completion-plan.md#6-optional-and-deferred-work).
