# `optional_system` also marks variant rules the book never calls optional

The book offers two rule sets that players choose to use instead of, or on top of, the standard
rules, without ever calling them "optional": Simplified Alchemy (PDF 76, printed 74: "simplified
rules" you "can instead use") and the Bleeding-out Advanced Rule (PDF 122, printed 120: "If
questing seems too easy, you can apply a time limitation"). An agent learns that a rule is not
part of the default game only from a rule's `optional_system` or an "optional" title or section,
so these records looked like core rules.

The owner decided (issue #43) that `optional_system` marks any rule set the players opt into, and
that its value names the set in the book's own wording: `simplified_alchemy` for the four
`character.alchemy.simplified.*` rules and `bleeding_out_advanced_rule` for
`character.hit_points.bleeding_time`. The field means "belongs to a system the players may
choose", not "the book calls this optional". Names, `source_text`, titles and section headings
stay verbatim, so nothing is relabelled "optional" where the book uses another word. New values
go into the `optional_system` enum in `schemas/rule.schema.json` (and the `Rule` type), and the
records that carry them need a fresh independent re-review like any other canonical change.

## Considered options

- **Leave them unmarked** (the Phase 12 position). This keeps the book's terms intact, but an
  agent building the helper app cannot tell these rules from the default game without reading
  `context`.
- **Relabel them "optional" in retrieval.** This collapses "simplified" and "Advanced Rule" into
  a word the book does not use, which AGENTS.md forbids.
- **Bare values `simplified` and `advanced`.** Suggested on the issue as examples. The existing
  values name a system (`party_morale`, `scenario_and_threat`), and a bare `advanced` would not
  say which Advanced Rule, so the values carry the heading they come from.
