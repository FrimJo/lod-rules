# Phase 12 retrieval corpus

This ledger records Phase 12 of the [completion plan](../corpus-completion-plan.md#phase-12--retrieval-corpus):
make the compiled corpus usable for retrieval, with review status for corpus work, visible
conflict and unavailable-source notices for agents, complete tables, a fixed acceptance query
suite and reviewed labels. Spec: GitHub issue #31 (tickets #32–#37). Counts below are
point-in-time (25 November 2026, integration head `38a8362`).

The retrieval reference is [retrieval.md](../retrieval.md). The exit checklist is
`tests/fixtures/acceptance/phase-12.json`, checked by `tests/schema/phase-12-acceptance.test.ts`.
No canonical YAML changed in Phase 12, and no review issue was added: the label review found no
corpus defect.

## Acceptance suite — #32, #34

`tests/fixtures/retrieval-acceptance.json` holds 66 cases (62 at phase close; #43 added two
`optional_rules` cases, #40 one `service_eligibility` case and #41 one `exact_lookup` case), run by
`tests/retrieve/acceptance.test.ts` through `Retrieval` and `runRetrievalTool` over the corpus
compiled from the bundles. It replaced the 14 hard-coded top-ten queries and alias lookups.
The default result limit is 10 (`DEFAULT_RESULT_LIMIT`); a case may tighten it, never loosen
it. Every category has at least the 5 cases `CATEGORY_MINIMUMS` requires.

| Category                    | Cases |
| --------------------------- | ----: |
| `exact_lookup`              |    13 |
| `terminology`               |     9 |
| `combat_modifiers`          |     6 |
| `quest_local_exceptions`    |    10 |
| `missing_external_material` |     6 |
| `service_eligibility`       |     7 |
| `optional_rules`            |     8 |
| `conflicting_passages`      |     7 |

The checker rejects an unknown category, a duplicate id, an expected id that is not in the
corpus, a limit above 10, a note that names no PDF page cited by an expected record, and each
category's own check (unavailable books must be `not_present`, quest-local cases check scope or
ranking, optional rules check the marker). Every hit must cite a PDF page.

Ticket #34 also proved that tables survive retrieval whole: for each of the 224 table records,
`lod_get` returns the bundled columns, rows and footnotes unchanged, and table search hits name
their table and snippet its printed cells. A ranking fix there stopped a quest-only title match
escaping the quest penalty when the query uses an inflected global word ("fleeing" via "flee");
lexical `ask:evaluate` figures were unchanged by it.

## Conflict notices — #36

`lod_get` gains `conflicts_with` (the other passages of an open `conflicting` issue, with
title and citations) and `rulings` (the official errata or FAQ citations that replace an open
conflict). `lod_search` summaries carry `conflicting_passages: true`. Membership comes from the
graph's issue edges (`issueMembers`); issue search documents store it as `issue_members`. No
issue id, status, summary or resolution text reaches tool output. The suite's 7
`conflicting_passages` cases cover a cross-record conflict, an in-record conflict, an
FAQ-settled conflict and one the rulebook settles itself.

## Review status in the CLI — #35

Full search documents (`retrieve search|get|issues`) report `review_status` (the record's own
status), `section_status`, `governing_review` (`{ id, outcome, date }`, chosen by the
validator's `governingRecord`) and `open_issues` by type; search hits carry
`open_issue_counts`; `--issue-type` filters issue results. Agent tools show none of it.
`SEARCH_DOCUMENT_VERSION` is 8.

## Label review — #33

The labelled ask question set has 103 cases. An independent review, not by the labels' author,
checked all of them: 92 confirmed, 11 corrected, each correction with a reason. Splits and
question text did not change. Required-record recall, development / validation / held-out, on
the same code, corpus and cached Jev answers:

| Configuration | Old labels     | Reviewed labels |
| ------------- | -------------- | --------------- |
| lexical       | 81 / 86 / 78 % | 78 / 85 / 78 %  |
| jev           | 79 / 82 / 76 % | 78 / 83 / 76 %  |
| jev + lexical | 91 / 93 / 84 % | 86 / 91 / 84 %  |

The old labels overstated recall by up to 5 points on development and validation. Full
method and the corrections are in [ask-quality-evaluation.md](../ask-quality-evaluation.md#label-review).

## Known caveats

- **No record sits in a `mapped` section.** `section_status` can be `reviewed` or `mapped`
  (a compatibility redirect), but none of the 38 redirect sections holds a canonical record,
  so no real document reports `mapped`. The value is proved by a synthetic test that moves
  `term.skill_test` into a redirect section (`tests/retrieve/retrieval.test.ts`), and the
  exit test asserts that no real document reports it, so this caveat fails loudly if it
  stops being true.
- **Optional-rule marker gap.** An agent learns that a rule is optional only from its
  `optional_system` or an "optional" title or section (`identifiesAsOptional`). The
  Simplified Alchemy rules (`character.alchemy.simplified.*`, PDF p. 76, printed 74) and the
  Bleeding-out Advanced Rule (`character.hit_points.bleeding_time`, PDF p. 122, printed 120)
  carry neither. The book calls them "simplified rules" you "can instead use" and an
  "Advanced Rule", never "optional", and `lod_get` shows that wording in `context`. The
  `optional_rules` cases do not exercise them. Retrieval does not relabel them "optional",
  because that would collapse the book's terms. Marking them would need a canonical
  `optional_system` decision through the extraction workflow. **Closed by #43 (19 December
  2026):** see [Optional marking](#optional-marking--43).
- **Labels still missed.** One corrected ask case is missed by every configuration:
  `claustrophobic_wizard_corridor` needs the casting procedure (`procedure.hero_spell_casting`),
  and reaching it requires the judgment that casting is an Arcane Arts skill check. Lexical
  analysis never selects the Magic chapter for the question, and Jev reaches the chapter but not
  the procedure. Issue #42 (4 December 2026) fixed the other two in `scripts/ask/evidence.ts`
  and the corpus. `torch`: the section-sibling step limited its search before dropping records
  already picked; it now drops them first. `miscast_failed_spell`: `core.magic.miscast` prints
  "as though the spell had failed" but had no dependency; it now depends on
  `core.magic.casting.failure` (`review.magic.6`). Graph expansion now takes up to three
  unpicked relation targets per seed and, like heading siblings, they ride on top of the budget,
  so the new dependency does not crowd out the miscast table. Recall (development / validation /
  held-out) moved from 78/85/78 to 83/87/81 for lexical and from 86/91/84 to 90/94/86 for Jev +
  lexical, with no case regressing; Jev alone is unchanged. Mean evidence rose by about 1.2
  records (Jev + lexical 10.5 → 11.7 on development).

## Optional marking — #43

19 December 2026. The owner decided on #43 to give both book-variant rule sets a canonical
`optional_system` whose value keeps the book's wording
([ADR 0002](../adr/0002-optional-system-names-book-variants.md)). Both PDF pages were rendered
and read: PDF 76 (printed 74), the "Simplified Alchemy" box, "you can instead use these
simplified rules"; PDF 122 (printed 120), "Advanced Rule" under "Bleeding out", "you can apply
a time limitation for bleeding out".

- `schemas/rule.schema.json` and the `Rule` type gain `simplified_alchemy` and
  `bleeding_out_advanced_rule`.
- `optional_system: simplified_alchemy` on `character.alchemy.simplified.weak`, `.standard`,
  `.supreme` and `.experience` (every rule in `section.alchemy.simplified`);
  `optional_system: bleeding_out_advanced_rule` on `character.hit_points.bleeding_time` (the
  only rule in `section.combat.bleeding_out.advanced_rule`). Names, `source_text`, sections and
  effects are unchanged; nothing is relabelled "optional".
- Two `optional_rules` acceptance cases: `optional_rules.simplified_alchemy` and
  `optional_rules.bleeding_out_advanced_rule` (64 cases, `optional_rules` 8).
- Re-reviews: the change staled `review.alchemy_core.4` and `review.combat_damage.4`. One fresh
  `corpus-reviewer` (Claude Opus 5.5) each, with the previous record's scope.
  `review.alchemy_core.5` passed. `review.combat_damage.5` confirmed the marking but failed on
  three texts that still called the Advanced Rule "optional": `procedure.bleeding_out` (step
  `expired` and field `timer_processed`), the name of
  `test.character.hit_points.bleeding_time.optional` (id kept) and the
  `section.combat.bleeding_out.advanced_rule` coverage note. They now say "Advanced Rule", and
  the `section.alchemy.simplified` coverage note says "Simplified Alchemy" instead of "optional
  rule". `review.combat_damage.6` passed with those three corrections verified and
  `review.alchemy_core.6` passed; neither proposed an issue. The section kind `optional_rule`
  and the field name `optional_system` are corpus vocabulary and stay.

## Once-per-stay inn recovery — #40

19 December 2026. The owner decided on #40 to enforce the changelog 2.21 entry 83 limit now.
Both pages were rendered and read: PDF 147 (printed 145), Tending to those Memories, "If the
heroes spend at least one night in an inn, each hero regains 1d3 Points of Sanity", which states
no frequency; changelog 2.2x page 14, row 83 (Benman1964, marked Fixed): "If you stay at the same
settlement for consecutive nights you are still only allowed to regain 1D3 Sanity. If you want
to regain more Sanity in that same settlement before leaving for a quest, the only solution than
is to pay the 1D3 x 100 Coins. Once you return from a quest you can once again regain 1D3 Sanity
in that same settlement."

Modelling: the ruling's stay is the time at one settlement between returning from a quest and
leaving on the next, so the limit is visit state owned by the hero (lifecycle ledger, "State
ownership"), keyed by the between-quest interval as `procedure.estate_furnishing` keys its
once-per-interval uses. The procedure's existing `sanity_rest_recovery_processed` marker stays
the per-occasion marker; it could not express the reset point.

- `procedure.sanity_recovery` cites row 83 and gains inputs `inn_stay_interval_id` and
  `inn_stay_settlement` and hero state `sanity_inn_recovery_interval_id` and
  `sanity_inn_recovery_settlement`. Step `inn` applies `character.sanity.inn_recovery` only when
  the stay's interval differs from the interval of the last inn 1d3, and records both. A second
  inn recovery at the same settlement in the same interval is refused even if the caller re-arms
  the occasion marker; a new interval (after a quest) allows it again.
- New step `inn_other_settlement`: row 83 speaks only of "that same settlement", so an inn stay at
  another settlement in the same interval stops at the unresolved `issue.sanity.recovery_scope`
  (its summary now says so) instead of guessing gain or refusal. Paid indulgence and between-quest
  rest are unchanged; the ruling names indulgence as the way to more Sanity in the same stay.
- No schema capability: string interval/settlement fields and `ne` comparisons already exist
  (plan §7). The rule-level `usage_limits` vocabulary was not extended, because the procedure
  owns the state and `character.settlement.memories` already records `inn_recoveries_per_stay` 1.
  No ADR: the decision reuses existing vocabulary and precedent.
- `character.sanity.inn_recovery` loses the "does not yet enforce" modelling note (and its
  graph-anomaly disposition); it and `character.settlement.memories` list the issue.
- `issue.sanity.inn_recovery_stay_limit` is resolved, citing row 83 and PDF 147.
- Fixtures `test.procedure.sanity_recovery.inn_same_stay_refused` and `.inn_after_quest`; seven
  regressions in `tests/rules/sanity-recovery-lifecycle.test.ts` (first stay records state, a
  second night refused for every die, a new interval allowed, indulgence still allowed, another
  settlement stopping at `issue.sanity.recovery_scope`, between-quest rest untouched).
- Retrieval: acceptance case `service_eligibility.inn_sanity_once_per_stay` (65 cases).
- Re-reviews: the change staled `review.settlements_services.5` and `review.psychology_sanity.6`.
  One fresh `corpus-reviewer` (Claude Opus 5.5) each, with the previous record's scope.
  `review.settlements_services.6` (rendered PDF 144–147 and changelog page 14) and
  `review.psychology_sanity.7` (rendered PDF 55–58, 147 and changelog pages 1 and 14) both
  passed, six `ok_with_note` findings each, nothing open, no new issue. Both note that an empty
  `inn_stay_interval_id` would match the "never applied" empty state, so a caller must pass a real
  interval id, and that `issue.sanity.recovery_scope` cites row 83 as `text`, not visually
  verified, unlike the other row 83 citations; neither was required, and both are left as they
  are so the fresh reviews stand.

## Alchemists' Guild table split — #41

19 December 2026. The owner decided on #41 to split the merged availability table now. PDF 154
(printed 152) was rendered with `pdftoppm` and read: under Purchasing Ingredients, Parts, and
Potions it prints two uncaptioned tables side by side. The left is the parts table, headed
"Type | Avail" and printed as two Type | Avail column pairs of 15 rows each, with the footnote
"¹ Introduced with the False Prophet expansion but may still be bought." under it (marked on
Cyclops eye, Shapeshifter blood and Spores). The right is the ingredients table, headed
"Ingredient | Availability", 20 rows, no footnote.

- `table.guild.alchemist_part_availability` (`section.alchemists_guild.table`, retitled
  "Alchemists' Guild parts table"): columns `part` "Type" and `availability` "Avail", rows
  `row_1`–`row_30` unchanged (first pair 1–15, second 16–30, named in each row's locator), the
  footnote and `issue.guild.human_body_parts`.
- `table.guild.alchemist_ingredient_availability` (new `section.alchemists_guild.table_2`,
  "Alchemists' Guild ingredients table", with its coverage row): columns `ingredient`
  "Ingredient" and `availability` "Availability", the old rows 31–50 renumbered `row_1`–`row_20`,
  no footnote. The unprinted combined labels "Type / Ingredient" and "Avail / Availability" and
  the two layout notes in `unresolved_references` are gone (as are their graph-anomaly
  dispositions and the checkpoint's informal-uncertainty entry).
- Repointed: 50 entity row citations (30 `part.*`, 20 `ingredient.*`; the issue's "46" counted
  entities in one unit), `guild.alchemists` (both tables), the dependencies of
  `character.settlement.guild.alchemists.purchases`, and the `related` lists of
  `issue.guild.human_body_parts` and the resolved issue. A script checked that every cited row
  lists the citing entity in `entity_refs`.
- Stable ids: the old id is kept as a table compatibility redirect in the new canonical file
  `corpus/source-map/table-redirects.yaml` (schema `source-map.schema.json#/$defs/tableRedirects`).
  It names both tables and maps each of its 50 old rows to its new table and row. Validation
  registers the id under its own kind, so it stays unique and any canonical citation of it fails
  as a wrong reference kind; it checks that targets are live tables, every target receives a row,
  each mapped row exists and no two old rows share a target. It compiles to
  `table-redirects.json` (an added bundle, so `format_version` stays 1), the coverage report lists
  it under "Table compatibility redirects", and retrieval indexes the retired id as an alias of
  both tables, so `lod_resolve` of it returns them. Tests in `tests/schema/table-redirects.test.ts`.
- `issue.guild.alchemist_availability_merged_tables` is resolved, citing PDF 154.
- Retrieval: acceptance case `exact_lookup.resolve_retired_alchemist_availability` (66 cases).
- Re-reviews: the change staled `review.guilds.8`, `review.alchemy_core.6` and
  `review.appendix_v_tables.6` (four parts are defined there). One fresh `corpus-reviewer`
  (Claude Opus 5.5) each; the guilds scope gained `section.alchemists_guild.table_2`, and the
  alchemy and appendix units also rendered PDF 154. `review.alchemy_core.7` (PDF 72–81, 154) and
  `review.appendix_v_tables.7` (PDF 70, 154, 197–202) passed with only `ok_with_note` findings.
  `review.guilds.9` (PDF 148–157) failed on one `source_reference_error`: the resolution of
  `issue.guild.human_body_parts` still named the retired id. It now names
  `table.guild.alchemist_part_availability`, and a second fresh reviewer's `review.guilds.10`
  (PDF 148–157) verified that correction and passed with corrections, nothing open, no new issue.
  `section.alchemists_guild.table_2` was then promoted to `reviewed`.

## Carry-overs

Phase 12 changed no canonical record, so neither issue moved at phase close. None remains open:

- `issue.sanity.inn_recovery_stay_limit`: resolved 19 December by #40 (above). At phase close
  the frozen `procedure.sanity_recovery` had no per-stay field, so the changelog #83
  once-per-stay inn recovery limit was recorded, not enforced.
- `issue.guild.alchemist_availability_merged_tables`: resolved 19 December by #41 (above). At
  phase close `table.guild.alchemist_availability` merged two printed Alchemists' Guild tables
  because 46 frozen records cited its rows.

## Gate

25 November 2026: `npm run validate` passes (563 canonical files); `npm test` passes (5,108, 2
optional provider tests skipped); `npm run lint` passes. `npm run report:coverage` and `npm run
graph -- report` regenerate the committed reports unchanged: no canonical input changed. The
exit checklist test also moved the informal-uncertainty checkpoint fixture's heading to the
checkpoint's new date and made the Phase 11 checklist test stop requiring Phase 12 as the next
unit.
