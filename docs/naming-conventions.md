# Naming conventions

Identifiers are the stable join keys of the corpus. Once an id is referenced by a rule,
table, or dependency edge, renaming it is a breaking change.

## Rules for ids

- Lowercase, ASCII, dot-separated.
- Words within a segment use underscores: `term.line_of_sight`.
- Semantic and descriptive, not positional.
- **Never encode page numbers.** Pages move between printings; concepts do not.
- Prefix by object kind so the namespace is self-describing.

Machine-checked pattern (`schemas/common.schema.json`):

```text
^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$
```

## Namespaces

| Kind               | Prefix              | Example                                            |
| ------------------ | ------------------- | -------------------------------------------------- |
| Glossary term      | `term.`             | `term.battle`, `term.line_of_sight`                |
| Core mechanic      | `core.`             | `core.check.standard`, `core.check.perfect_result` |
| Character rule     | `character.`        | `character.encumbrance.limit`                      |
| Profession         | `profession.`       | `profession.alchemist`                             |
| Talent / perk      | `talent.` / `perk.` | `talent.night_vision`                              |
| Equipment          | `equipment.`        | `equipment.weapon.longsword`                       |
| Combat rule        | `combat.`           | `combat.attack.hero`, `combat.damage.resolve`      |
| Procedure          | `procedure.`        | `procedure.dungeon_turn`, `procedure.open_door`    |
| Table              | `table.`            | `table.character.level_progression`                |
| State machine      | `state_machine.`    | `state_machine.battle`                             |
| Structural section | `section.`          | `section.game_basics`                              |
| Test fixture       | `test.`             | `test.check.equal`                                 |
| Canonical edge     | `edge.`             | `edge.quest.start_settlement.first_acceptance`     |
| Issue record       | `issue.`            | `issue.0042`                                       |
| Independent review | `review.`           | `review.combat.1`                                  |
| Gold decision case | `gold.`             | `gold.check.failure`                               |
| Informal note      | `informal.`         | `informal.ledger_core.arachnophobia_non_spider`    |
| Phase 9 acceptance | `phase_9.`          | `phase_9.review_check_clean`                       |

Source documents use their own namespace in `source/manifest.yaml`, for example
`rulebook.second_printing.eng` and `bestiary`.

`gold.` ids live in `tests/fixtures/semantic-decisions-gold/` and are not corpus
objects. They are not registered in the global id table. `review.<unit>.<n>` ids name
independent review records in `review/independent/`; they are evidence about the corpus,
not corpus objects, and are not registered either. Likewise `informal.` ids name
informal-uncertainty inventory entries in `tests/fixtures/informal-uncertainty/`, and
`phase_9.` ids name exit-checklist rows in `tests/fixtures/acceptance/phase-9.json`; neither
is registered.

## Retiring an id

A section id that no longer names its own node stays in `corpus/source-map/sections.yaml` with
`redirect_to`. A table id that is split or replaced stays in
`corpus/source-map/table-redirects.yaml`: it names the canonical tables that replaced it and
maps every old row id to a row of one of them. Canonical records must cite the new ids; citing a
redirect fails validation. Retrieval resolves a retired table id to its replacements.

## File naming

- Canonical data files are `kebab-case.yaml`.
- Schemas are `kebab-case.schema.json`.
- A file's directory reflects the object kind (`corpus/tables/combat/...`), and the id
  should stay consistent with that placement.

## Preserving rulebook wording

Terminology that the rulebook distinguishes must stay distinguished in ids. `term.battle`
and `term.combat` are separate entries. Do not collapse them because they look like
synonyms in other games.

Quest-local actors use `quest_actor.<campaign-or-quest>.<name>`. These catalogue
entities require a real `quest_id` owner and a category (for example, `enemy`).
Statistics printed in the canonical PDF remain typed tables; references to absent
standard monster statistics remain unresolved.
