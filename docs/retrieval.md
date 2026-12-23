# Retrieval

An early Phase 12 slice. It lets an LLM, or any other consumer, look things up in the
corpus without loading 7 MB of YAML into a prompt. It is lexical and local, with no
server, no embeddings and no gameplay runtime.

Retrieval is a projection. The canonical YAML stays authoritative, and every result
points back to its record id, YAML file and PDF pages.

## Commands

```bash
npm run retrieve -- search "how do I open a locked door"
npm run retrieve -- search "threat" --kind table --quest quest.chamber_of_reverence.closing_portal
npm run retrieve -- get table.quest.slaying_fiend.molgor
npm run retrieve -- resolve AP
npm run retrieve -- expand quest_actor.chamber_of_reverence.molgor --direction out
npm run retrieve -- issues term.battle
npm run retrieve -- build
```

Output is JSON. `build` writes `generated/retrieval/`:

| File                     | Content                                                                 |
| ------------------------ | ----------------------------------------------------------------------- |
| `search-documents.jsonl` | One search document per canonical record, sorted by id                  |
| `retrieval.sqlite`       | FTS5 index, documents, canonical records, aliases, relations, redirects |
| `manifest.json`          | Format version, corpus fingerprint and JSONL checksum; no timestamps    |

Retrieval reads the compiled corpus bundles under `generated/corpus/`
([contract](corpus-bundles.md)), not the YAML. When
they are missing or stale, loading runs `build:corpus` first, so an invalid corpus stops
retrieval with every validation error. There is one fingerprint: the corpus manifest's
`input_fingerprint`, a SHA-256 over every canonical YAML input. `fingerprintInputs`
(`scripts/validate/canonical-files.ts`) recomputes it by hashing the files without parsing
them. The retrieval manifest records the corpus fingerprint it was built from in
`input_fingerprint`, so editing any canonical input, including a worked example, makes both
the bundles and the index stale.

The CLI uses the built database when its fingerprint matches the current corpus.
Otherwise it indexes the compiled corpus in memory. The build is staged, so a failed build
keeps the previous artifacts. Read-only consumers (the MCP server, the web client's request
path) pass `readOnly`, which compiles a stale corpus in memory and writes nothing.

## Search documents

Each document covers a rule, entity, table, procedure, state machine, glossary term or
review issue. Code lives in `scripts/retrieve/`.

| Field                                   | Meaning                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------- |
| `id`, `kind`, `type`, `title`           | Stable canonical id and record classification                                 |
| `aliases`                               | Glossary aliases and abbreviations (`AP`)                                     |
| `context`                               | Section and parent titles, which are often clearer than generated rule names  |
| `text`                                  | Source text; tables include every printed cell and footnote                   |
| `scope`, `quest_id`                     | `global`, `quest` or a rulebook scope; quest-local mechanics name their quest |
| `citations`                             | PDF and printed pages with headings                                           |
| `relations`                             | Edges agents may follow, from the graph (`see_also`, `uses_table`, `part_of`) |
| `issue_ids`                             | Review issues that concern the record                                         |
| `issue_members`                         | On an issue: the records it names, from the graph's issue edges               |
| `unresolved_references`                 | Original wording of pointers the corpus cannot bind                           |
| `external_dependencies`                 | Material in books that are not present (Bestiary and others)                  |
| `review_status`, `issue_status`, `file` | The record's own status and canonical YAML path (see maintainer notes)        |
| `section_status`, `governing_review`    | Section coverage status and the independent review record that governs it     |
| `open_issues`                           | Ids of review issues still awaiting resolution, grouped by issue type         |

Relations come from the dependency graph's edge derivation (`deriveGraph` in
`scripts/graph/derive.ts`), not from a separate derivation here, so retrieval and the graph
cannot drift. Retrieval keeps only the tool-visible relations; `isToolVisible` in
`scripts/graph/types.ts`, beside `RELATION_CATEGORY`, is the single definition of which those
are. The other edges stay in the graph. `npm run graph -- build` writes the full graph to
`generated/graph/`, and `npm run graph -- report` regenerates the committed
[graph report](graph-report.md).

Canonical edges, hand-authored in `corpus/graph/` (see
[ADR 0001](adr/0001-canonical-edges-outside-records.md)), join the graph beside the derived
ones. An `input_from` edge's printed `condition` reaches `lod_get` links and `lod_expand` edges;
its id, status and issues do not.

Search ranks with BM25 over title, aliases, context and text. Results matching more
of the query words get a boost. Quest-local records are demoted unless the query names
their quest (or a word that appears only in quest titles, such as "Molgor"), or a scope
or quest filter is given. An inflected form of a global word is not quest-only: "fleeing"
counts as global because of "flee". Review issues are excluded by default; request them with
`--kind issue` or `issues <id>`.

## Acceptance suite

`tests/fixtures/retrieval-acceptance.json` is the single source of truth for retrieval
acceptance. Each case has an `id`, a `category`, an `operation`, its `input`, the `expect_ids`
it must return, an optional `limit` and a `note` naming the PDF page that justifies the
expectation (`PDF p.101`). `tests/retrieve/acceptance.test.ts` runs every case over the corpus
compiled from the bundles, so adding a case is a data change.

- **Operations.** `get`, `resolve` and `search` run through the `Retrieval` library and see
  full documents. `lod_get`, `lod_resolve`, `lod_search` and `lod_expand` run through
  `runRetrievalTool` and see what an agent sees. `input` always uses tool-style names
  (`id`, `name`, `query`, `kinds`, `scope`, `quest_id`).
- **Categories.** `exact_lookup`, `terminology`, `combat_modifiers`, `optional_rules`,
  `service_eligibility`, `quest_local_exceptions`, `conflicting_passages` and
  `missing_external_material`.
- **Result limit.** The documented default is 10 (`DEFAULT_RESULT_LIMIT` in
  `scripts/retrieve/index.ts`): an expected record must appear within the first 10 results.
  A case may set a tighter `limit`, never a looser one.
- **Missing ids.** A case with `expect_missing` checks the graceful miss: `get` returns null,
  `lod_get` returns `{ found: false, hint }`.
- **Unavailable books.** `expect_external` names manifest documents (such as `bestiary`) that
  the first hit's `external_dependencies` must list. Each must be a `not_present` book, and every
  `missing_external_material` case names one.
- **Quest scope.** Every `quest_local_exceptions` case sets `expect_quest_id` (each expected
  record's `lod_get` keeps `scope: quest` and that `quest_id`) or `expect_outranks_quest` (for a
  search that names no quest, each expected global record ranks above every quest-only hit).
- **Optional rules.** Every `optional_rules` case sets `expect_optional`: each expected record's
  `lod_get` names its `optional_system`, or its title or section says "optional".
  The Simplified Alchemy rules (PDF p. 76) and the Bleeding-out Advanced Rule (PDF p. 122)
  are covered through their canonical `optional_system` (`simplified_alchemy`,
  `bleeding_out_advanced_rule`). The book calls them "simplified rules" you "can instead use"
  and an "Advanced Rule", never "optional", so retrieval never relabels their text; see
  [ADR 0002](adr/0002-optional-system-names-book-variants.md).
- **Tables.** For every table record, `lod_get` returns the bundled table's columns, rows (id,
  source row, kind, cells) and footnotes unchanged, and every table search hit carries that
  table's id with a snippet cut from its printed cells.
- **Conflicting passages.** On a `lod_get` case, `expect_conflicts` names records its
  `conflicts_with` must list, `expect_rulings` names manifest documents its `rulings` must
  cite, and `expect_no_conflict` asserts neither appears. The checker requires at least five
  `conflicting_passages` cases (`CATEGORY_MINIMUMS`).
- **Universal checks.** Every hit carries a citation with a PDF page. Every full document has a
  non-empty section and file. Agent-tool output passes the bookkeeping-free projection check
  (`tests/support/rulebook-only.ts`).
- **The fixture checks itself** (`tests/support/retrieval-acceptance.ts`): it rejects unknown
  categories, duplicate case ids, expected ids that are not in the corpus, a limit above 10,
  a note that names no PDF page cited by an expected record, a category case that skips its
  category check, and a category below its minimum. `CATEGORY_MINIMUMS` requires at least 5
  cases each for `exact_lookup`, `terminology`, `combat_modifiers`, `optional_rules`,
  `service_eligibility`, `quest_local_exceptions`, `missing_external_material` and
  `conflicting_passages`.

## Wiring an LLM client

`scripts/retrieve/tools.ts` turns the library into agent tools for consumers, such as agents
building the helper app. `RETRIEVAL_TOOLS` holds one definition per tool (`name`,
`description`, `input_schema` as JSON Schema), the shape the Claude Messages API takes in
`tools`. `runRetrievalTool(retrieval, name, input)` validates a call, runs it, and projects
the result. The module has no LLM client; the consuming app owns the model loop.

| Tool          | Input                                              | Returns                                                          |
| ------------- | -------------------------------------------------- | ---------------------------------------------------------------- |
| `lod_search`  | `query`, `kinds?`, `scope?`, `quest_id?`, `limit?` | Ranked summaries: id, title, scope, quest, citations, snippet    |
| `lod_get`     | `id`                                               | Verbatim text, citations, links, external books, structured data |
| `lod_resolve` | `name`                                             | Summaries of records with that exact name or abbreviation        |
| `lod_expand`  | `id`, `direction?`, `relations?`, `depth?`         | Typed links to other records                                     |

The tools return rulebook content only. They drop review issues (records, ids and links),
`review_status`, extraction method and confidence, `completeness`, locators, file paths,
unresolved pointers and ranking scores. Tables in `lod_get` and search snippets are rendered
from printed cells and footnotes, because a table's `source_text` is sometimes a curator note.
Consumer prompts therefore never carry corpus bookkeeping. Maintainers use the library or
`npm run retrieve -- search|get|issues` for the full documents.

```ts
import { Retrieval } from './scripts/retrieve/index.ts';
import { RETRIEVAL_TOOLS, ToolInputError, runRetrievalTool } from './scripts/retrieve/tools.ts';

const retrieval = Retrieval.open('generated/retrieval/retrieval.sqlite');
// Pass `tools: RETRIEVAL_TOOLS` to the model. For each tool_use block, answer with a tool_result:
try {
  content = JSON.stringify(runRetrievalTool(retrieval, block.name, block.input));
} catch (error) {
  if (!(error instanceof ToolInputError)) throw error;
  content = error.message; // send with is_error: true
}
```

`runRetrievalTool` throws `ToolInputError` for an unknown tool or bad input. A missing id
is a normal result (`{ found: false, hint }`).

Clients in other languages can use the CLI:

```bash
npm run retrieve -- tools                                    # tool definitions as JSON
npm run retrieve -- call lod_search '{"query":"locked door","limit":5}'
```

The tool descriptions carry the usage guidance an agent needs. Search matches words, so
rephrase in rulebook vocabulary. Read a record before relying on it, and keep quest-scoped
records inside their quest. A consumer that adds its own system prompt should keep it to
rulebook use. Typical additions are citing PDF/printed pages, and saying when the rulebook
does not define something or defers to a book that is not available.

### Retired table ids

Ids are stable join keys, so a table that is split or replaced keeps its old id as a
compatibility redirect in `corpus/source-map/table-redirects.yaml` (bundled as
`table-redirects.json`). Retrieval stores each redirect in the database's `redirects` table;
`Retrieval.redirect(id)` returns it, and `Retrieval.get` still returns null for the old id.
Through the tools:

- **`lod_get`** on a retired id returns
  `{ found: false, id, retired: true, replaced_by, rows, hint }`. `replaced_by` lists each
  replacement table as `{ id, title }`; `rows` maps every old row id to its `table_id` and
  `row_id` now, which also resolves a persisted row reference (old table id plus row id);
  `hint` says to call `lod_get` on a replacement. An old id that maps onto two tables is never
  merged into one record, so the result carries no `text` or `data`.
- **`lod_resolve`** on a retired id returns every replacement table: it is an alias of each.

For example, `table.guild.alchemist_availability` (#41) redirects to
`table.guild.alchemist_part_availability` (old `row_1`–`row_30`, same row ids) and
`table.guild.alchemist_ingredient_availability` (old `row_31`–`row_50`, now `row_1`–`row_20`).

### Conflicting passages

When the rulebook contradicts itself, the tools say so without naming the review issue.
Membership comes from the dependency graph's issue edges (`issueMembers` in
`scripts/graph/issues.ts`: an issue's `concerns` edges plus records whose `issues` list it);
each issue search document stores it as `issue_members`, and the projection in
`scripts/retrieve/tools.ts` reads only that.

- **`conflicts_with`** (`lod_get`): for every open `conflicting` issue that names the
  record, the other records it names, each `{ id, title, citations }` as a summary cites them,
  deduplicated and sorted by id. Sections, test cases and other issues are left out. When the
  issue names no other record, the record lists itself: the contradiction is inside it.
- **`rulings`** (`lod_get`): for a resolved `conflicting` issue whose resolution cites an
  `official_errata` or `official_faq` document, those citations (`document`, `heading`,
  pages, and the changelog `row`) replace the open conflict. A conflict the corpus settled
  from the rulebook alone (such as the Skill Test term against the standard check) shows
  nothing.
- **`conflicting_passages: true`** (`lod_search` summaries): the hit has a non-empty
  `conflicts_with`, that is, an open conflict. A conflict settled by a published ruling
  carries no search marker; `lod_get` shows its `rulings`.

Neither carries an issue id, status, summary or resolution text. The `lod_search` and
`lod_get` descriptions tell the agent to read both passages and present the conflict.

### Maintainer notes

Full search documents (`search`, `get`, `issues`) report where each record stands in review:

- `review_status` is the record's own status as its YAML states it, and means something
  different per kind:
  - rules, procedures, tables, entities and state machines: their `status` field. Every one
    is `extracted` today; independent review is recorded per section, not per record;
  - review issues: `unresolved` or `resolved`, the same value as `issue_status`;
  - glossary terms, which have no status field: their section's `glossary` coverage
    component, also `extracted` for every term today.

  It is not the section's review state. Read `section_status` and `governing_review` to see
  whether a record's passage has been independently reviewed.

- `section_status` is the coverage status of the record's section: `reviewed`, or `mapped`
  for one of the compatibility redirects. Every non-redirect section is independently
  reviewed; see the [coverage report](coverage-report.md).
- `governing_review` is `{ id, outcome, date }` of the independent review record that governs
  that section, or null. It is chosen by `governingRecord` in
  `scripts/validate/independent-review.ts`, the rule the validator uses, so the CLI and the
  validator cannot disagree.
- `open_issues` lists the ids of issues still awaiting resolution, by type (`conflicting`,
  `ambiguity`, …). Search hits carry `open_issue_counts` instead. `issue_ids` still lists every issue, resolved or not.

`npm run retrieve -- search <query> --kind issue --issue-type conflicting` restricts issue
results to the given types. The agent tools show none of these fields.

## Ask pipeline

`npm run ask` runs this flow end to end. The code is in `scripts/ask/`.

```text
question → analysis (lexical | Laya | Jev | Laya→Jev cascade) → deterministic evidence → grounded prompt → LLM → citation check
```

```bash
npm run ask -- "How many hit points does Molgor have?"                  # lexical, prints prompt
npm run ask -- "My hero is poisoned and bleeding out during a rest. What happens?" --analyzer laya
npm run ask -- "…" --analyzer laya --completer-cmd "cd /tmp && cursor-agent -p --trust --output-format text"
npm run ask -- "What happens when a wizard miscasts a spell?" --analyzer jev --filter  # Jev drops noise
```

**Analysis** (`analysis.ts`) asks, in one System One call:

- intent: a choice of seven options;
- complexity: `single_fact`, `single_rule`, `multi_rule` or `judgment`;
- one yes/no question per game system. There are nine systems, and each maps to rulebook chapters;
- the named entity the question is about, chosen from fewer than 20 candidates;
- the table that answers the question, chosen from the top eight tables by lexical score.
  This reaches tables the question describes in other words ("Where does a hit land on a
  hero?" ranks `table.combat.hit_location` 45th overall but 4th among tables).

Exact names in the question ("Molgor", "Potion of Cure Poison") are matched
deterministically first. The `lexical` analyser answers the same questions without a
model and serves as the fallback when a model fails.

Laya and Jev are uncalibrated (`CALIBRATION_VERSION = uncalibrated-0`). A model analysis
therefore keeps the lexical analysis as `baseline`, and retrieval uses the union of both.
Each analysis gathers evidence within its own budget. The baseline's records come first,
and the model's records are appended after them. The model can add records but never
remove or displace one the baseline found. An earlier version merged both analyses into
one ranked list and then cut it to a budget. Model additions could then push baseline
records past the cap, which happened on 1–8 records per split of the labelled set.

`--analyzer cascade` asks Laya everything and then asks Jev only the answers Laya was
unsure of (`scripts/ask/cascade.ts`). A choice counts as unsure below a chosen-option
probability of 0.8, and a noul counts as unsure when it lies within 0.4 of 0.5. These floors are
`provisional-1`, chosen on the development split, and are not calibrated. If Jev fails or no
`TYPESAFE_API_KEY` is set, Laya's answers stand. If Laya fails, Jev answers everything.
`analysis.escalations` records each answer that was sent onward, with the reason and the
model whose answer was kept.

### Labelled questions

`tests/fixtures/ask-questions/cases.yaml` holds 103 rules questions in three splits:
development (35), validation (35) and held-out (33). The first 37 (12 / 13 / 12) date from
1 October; the other 65 were added on 5 October across combat, dungeon, treasure,
character building, psychology, settlements, travel, alchemy, magic and quests. The results
below cover the original 37 only. Each question is labelled with its
intent, its complexity, the one entity record it is about (or `null`), and the
`required_evidence` records a correct answer must be able to cite. Labels were drafted from
the canonical records they name. On 25 November 2026 an independent reviewer checked every
case (`label_review.status: reviewed`): 92 confirmed and 11 corrected, each correction with
its reason on the case. See "Label review" in
[ask-quality-evaluation.md](ask-quality-evaluation.md) for the old and new baselines. Game systems are not labelled. Instead, "chapter coverage"
is measured mechanically: the share of required records whose chapter falls inside the
selected systems.

```bash
npm run ask:evaluate                 # lexical, laya, jev, cascade; writes generated/ask-eval/
npm run ask:evaluate -- --sweep      # also replays the cascade over a grid of floors
```

Jev answers are cached per question in `generated/ask-eval/jev-cache/`. The sweep replays
cascades from those answers, which is exact only because Jev questions in one call cannot
see each other. `--refresh` ignores the cache. `jev-latest` can change behind the cache.

Results on 1 October 2026 (Laya `68f27dfe`, `jev-latest`). Recall is the share of required
records in the evidence, shown as development / validation / held-out:

| Analyzer          | Recall alone   | Recall with lexical union | Intent (dev) | Chapter coverage (dev) |
| ----------------- | -------------- | ------------------------- | ------------ | ---------------------- |
| lexical           | 86 / 79 / 50 % | —                         | 83 %         | 76 %                   |
| laya              | 86 / 42 / 57 % | 90 / 79 / 64 %            | 33 %         | 38 %                   |
| jev               | 71 / 68 / 71 % | 86 / 89 / 79 %            | 92 %         | 95 %                   |
| cascade (0.8/0.4) | 62 / 63 / 64 % | 86 / 89 / 71 %            | 92 %         | 81 %                   |

What this shows:

- Alone, every model analysis drops 38–55 baseline records per split. The lexical union is
  required. With the union, no configuration loses a baseline record, and each one matches
  or beats lexical recall on every split.
- Jev plus lexical is the best measured configuration. It ties lexical on development and
  gains 10 points on validation and 29 on held-out, for about one extra record per question.
- Laya's system and intent judgments are weak: 5–38 % chapter coverage and 31–33 % intent
  accuracy. Its probabilities do not separate its right answers from its wrong ones.
  The cascade reaches Jev-level judgments only when nearly every answer is escalated. Across
  the sweep (choice floors 0.4–0.9, noul margins 0.1–0.4), it called Jev on 83–100 % of
  questions. At 0.8/0.4 it called Jev on all 37, so it saves no requests and scores below
  Jev alone on the held-out split.
- On the original case, "My hero is poisoned and bleeding out during a rest", Laya says
  `single_fact` at 0.34 and picks the alchemy item Poison. The cascade sends the complexity
  and four system answers to Jev, which gives `multi_rule`. Laya is at least 0.8 sure of
  Poison, though, so the cascade keeps that wrong entity. Jev alone picks no entity. The
  union still retrieves both rest checks either way.

Thirty-seven questions are too few to calibrate any of these numbers. Keep the union and
grow the labelled set before changing the policy.

**Evidence** (`evidence.ts`) is deterministic. It retrieves exact entities and their
rules and tables, and the model-picked table outside the budget, then searches the entity's quest, the selected system chapters and
intent-specific kinds (terms for definitions, tables for value lookups), followed by an
unfiltered fallback search. A rulebook heading the question names ("wounded", "stunned"
matches the heading Stun) adds up to two records from that heading, whatever its chapter;
chapters themselves are too broad to count. For `multi_rule` and `judgment` it also adds up
to two records sharing a heading with each of the top two system hits (the miscast rule
brings its normal and wounded thresholds), and follows one hop of `see_also`, `uses_table`,
`depends_on` and `step_rule` links. Complexity sets the budget at 5, 7, 11 or 13 records;
exact name matches and the heading records above ride on top of it. Each item records `why` it was selected and carries its
issues, external dependencies and citations.

**Relevance filter** (`ranking.ts`, opt-in with `--filter`) lets Jev remove noise from
the union pool, lexical records included. Jev gets the question and one candidate per
request (the same text the LLM would see, plus its issues and unavailable-book
dependencies) and chooses `direct`, `supporting` or `irrelevant`. Policy
`calibrated-2`, chosen on reviewer labels, drops a record when p(irrelevant) ≥ 0.98, except
records reached through a `uses_table`, `depends_on` or `step_rule` link. It replaced
`calibrated-1` (≥ 0.95, ≥ 0.99 for tables and procedures), which replaced `provisional-1`
(≥ 0.9 for every kind). It never adds a record. A record Jev
fails to judge is kept, and if no record can be judged the pool is used unfiltered.
`AskResult.filter` lists every keep/drop decision with Jev's probabilities. The filter
runs only on a model analysis. Calibration and answer-quality results are in
[ask-quality-evaluation.md](ask-quality-evaluation.md): on development and validation
it drops no required or direct record, loses 4 % of supporting records and removes about
half of the irrelevant ones. It passed held-out review, and since 21 December 2026 (#47)
`jev_filtered` is the web client's default mode.

**Prompt and check** (`prompt.ts`) tell the LLM to answer only from the evidence, to cite
`[record.id]`, to name the quest for quest-scoped records, and to surface issues and
unavailable books. `checkCitations` marks an answer grounded only if it cites at least
one ID and every cited ID is an evidence record or one of its attached issues.

The repository ships no LLM client. `ask()` takes an injected `LlmCompleter`, and the
CLI's `--completer-cmd` pipes the prompt to any local command. Run agent CLIs from an
empty directory so they answer from the prompt rather than reading the corpus. The
analysis result is not written to the corpus.

## Tests

`tests/retrieve/retrieval.test.ts` checks document determinism and provenance, quest
scoping, exact ids and aliases, a fixed set of rulebook questions whose expected record
must appear in the top ten, filters, relations in both directions, review issues and
unavailable external material.

`tests/ask/ask.test.ts` uses a fixture model in place of Laya or Jev. It checks:

- the single-call question shape;
- that a chosen entity maps back to its record;
- the lexical fallback when a model fails;
- deterministic evidence that contains the expected rules;
- that a narrow model analysis cannot remove baseline evidence;
- prompt contents;
- that citations of invented IDs are flagged.

`tests/ask/evaluate.test.ts` checks:

- that the label file loads and every id resolves;
- that on every labelled question, a model answering as widely as possible and one answering
  as narrowly as possible both keep every lexical record (the earlier merge failed both);
- that the cascade asks the fallback only the unsure answers, skips it when sure, and keeps the
  first answers when the fallback fails;
- per-question answer replay and scoring.

`tests/ask/ranking.test.ts` checks that the candidate pool matches `gatherEvidence` and
labels each record's sources, that the filter asks one relevance question per record,
drops only above its threshold, honours exact and linked protection and the budget cap,
keeps every record when the ranker fails, and that `ask()` filters only model analyses.

Not yet done: a labelled set large enough to calibrate Laya and Jev, vector search, and
semantic-provider calibration. The labels themselves were independently reviewed in Phase 12.

### Official ruling evidence

Source citations retain document identity, file, heading and row/other locators, including separately paginated errata and HTML FAQ headings. Resolved issues expose their historical concern and complete resolution separately. Q&A prompts apply a recorded resolution only to its linked issue, preserving original printed text and other unresolved boundaries. The morale table and short-rest rule both link to the entry-39 correction. The web client opens changelog sources separately from the rulebook viewer and downloads archived HTML FAQ evidence. Search format version 4 invalidates older indexes; the input fingerprint includes the source manifest.
