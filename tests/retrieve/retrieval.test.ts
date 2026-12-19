import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deriveGraph } from '../../scripts/graph/derive.ts';
import { buildSearchDocuments } from '../../scripts/retrieve/documents.ts';
import { Retrieval } from '../../scripts/retrieve/index.ts';
import { ISSUE_TYPES } from '../../scripts/retrieve/corpus.ts';
import { loadRetrievalCorpus } from '../../scripts/retrieve/load.ts';
import type { Step } from '../../scripts/validate/pilot-types.ts';

let retrieval: Retrieval;
beforeAll(() => {
  retrieval = Retrieval.fromCorpus();
}, 60_000);
afterAll(() => retrieval.close());

const top = (query: string, limit = 10, options = {}): string[] =>
  retrieval.search(query, { limit, ...options }).map((hit) => hit.id);

describe('search documents', () => {
  it('are deterministic and cover every canonical record with provenance', () => {
    const corpus = loadRetrievalCorpus();
    const first = buildSearchDocuments(corpus, deriveGraph(corpus));
    expect(JSON.stringify(buildSearchDocuments(corpus, deriveGraph(corpus)))).toBe(
      JSON.stringify(first),
    );
    expect(new Set(first.map((doc) => doc.id)).size).toBe(first.length);
    expect(first.length).toBe(
      corpus.pilot.rules.length +
        corpus.pilot.entities.length +
        corpus.pilot.tables.length +
        corpus.pilot.procedures.length +
        corpus.pilot.stateMachines.length +
        corpus.terms.length +
        corpus.issues.length,
    );
    for (const doc of first) {
      expect(doc.file, doc.id).toMatch(/^(corpus|review)\/.+\.yaml$/);
      expect(doc.citations.length, doc.id).toBeGreaterThan(0);
    }
  }, 60_000);

  it('state each cited passage of a procedure or state machine once', () => {
    const corpus = loadRetrievalCorpus();
    const texts = new Map(
      buildSearchDocuments(corpus, deriveGraph(corpus)).map((doc) => [doc.id, doc.text]),
    );
    const passages = (steps: Step[]): string[] =>
      steps.flatMap((step) => [step.source_text, ...passages(step.substeps ?? [])]);
    for (const procedure of corpus.pilot.procedures) {
      const distinct = new Set([procedure.source_text, ...passages(procedure.steps)]);
      expect(texts.get(procedure.id), procedure.id).toBe([...distinct].join('\n'));
    }
    expect(retrieval.document('procedure.rest_mana_recovery')?.text).toBe(
      'If the rest is not interrupted, the heroes regain all Mana, 1D6 Hit Points and possibly some energy.',
    );
  }, 60_000);

  it('keep quest-local mechanics scoped to their quest', () => {
    const molgor = retrieval.document('table.quest.slaying_fiend.molgor');
    expect(molgor).toMatchObject({
      scope: 'quest',
      quest_id: 'quest.chamber_of_reverence.slaying_fiend',
    });
    expect(retrieval.document('procedure.closing_portal_reading_attempt')).toMatchObject({
      scope: 'quest',
      quest_id: 'quest.chamber_of_reverence.closing_portal',
    });
    expect(retrieval.document('table.dungeon.door_chest_difficulty')?.scope).toBe('global');
    expect(retrieval.document('background.arachnophobia')).toMatchObject({
      scope: 'global',
      quest_id: 'quest.background.arachnophobia',
    });
  });
});

describe('exact lookup', () => {
  it('returns the search document and canonical record for an id', () => {
    const result = retrieval.get('table.quest.slaying_fiend.molgor');
    expect(result?.document.citations).toContainEqual(
      expect.objectContaining({ pdf_page: 256, printed_page: 254 }),
    );
    expect(result?.record).toMatchObject({
      id: 'table.quest.slaying_fiend.molgor',
      rows: [expect.anything()],
    });
    expect(result?.document.text).toContain('45');
    expect(retrieval.get('table.does_not_exist')).toBeNull();
  });

  it('keeps a retired table id as a redirect, never as a record (#41)', () => {
    const retired = 'table.guild.alchemist_availability';
    expect(retrieval.get(retired)).toBeNull();
    expect(retrieval.redirect(retired)?.redirect_to).toEqual([
      'table.guild.alchemist_part_availability',
      'table.guild.alchemist_ingredient_availability',
    ]);
    expect(retrieval.redirect(retired)?.rows).toHaveLength(50);
    expect(retrieval.redirect('table.guild.alchemist_part_availability')).toBeNull();
  });

  it('ranks an exact id query first', () => {
    expect(top('procedure.rest', 1)).toEqual(['procedure.rest']);
  });
});

describe('lexical search', () => {
  // The "X finds Y in the top ten" queries live in tests/fixtures/retrieval-acceptance.json.

  it('ranks global rules above unrelated quest-local rules', () => {
    const hits = top('how do I open a locked door', 3);
    for (const id of hits) expect(retrieval.document(id)?.scope).toBe('global');
  });

  it('filters by kind, scope and quest', () => {
    const tables = retrieval.search('threat', { kinds: ['table'], limit: 20 });
    expect(tables.every((hit) => hit.kind === 'table')).toBe(true);
    const portal = retrieval.search('threat', {
      questId: 'quest.chamber_of_reverence.closing_portal',
    });
    expect(portal.length).toBeGreaterThan(0);
    expect(
      portal.every((hit) => hit.quest_id === 'quest.chamber_of_reverence.closing_portal'),
    ).toBe(true);
    expect(retrieval.search('door', { scope: 'quest' }).every((hit) => hit.scope === 'quest')).toBe(
      true,
    );
  });

  it('filters by exact section', () => {
    const hits = retrieval.search('miscast', { sections: ['section.magic.miscast'] });
    expect(hits.map((hit) => hit.id).sort()).toEqual([
      'core.magic.miscast',
      'core.magic.miscast.threshold.normal',
      'core.magic.miscast.threshold.wounded',
      'term.miscast',
    ]);
  });

  it('finds headings a question names, including inflected forms', () => {
    const named = (text: string): string[] =>
      retrieval.namedHeadings(text).map((heading) => heading.section_id);
    expect(named('Can a wounded wizard cast?')).toContain('section.combat.wounded');
    expect(named('What happens when my hero is stunned?')).toContain(
      'section.combat.different_kinds_of_damage.stun',
    );
    // Chapters are too broad to count as a named heading.
    expect(named('How does magic work?')).not.toContain('section.magic');
  });

  it('excludes review issues unless asked', () => {
    expect(retrieval.search('battle combat endpoint').some((hit) => hit.kind === 'issue')).toBe(
      false,
    );
    expect(top('battle combat endpoint', 10, { kinds: ['issue'] })).toContain('issue.0001');
  });
});

describe('relations and uncertainty', () => {
  it('expands outgoing and incoming relations', () => {
    const incoming = retrieval.expand('table.quest.slaying_fiend.molgor', { direction: 'in' });
    expect(incoming.map((edge) => edge.target)).toContain(
      'quest_actor.chamber_of_reverence.molgor',
    );
    const outgoing = retrieval.expand('quest_actor.chamber_of_reverence.molgor', {
      direction: 'out',
    });
    expect(outgoing).toContainEqual(
      expect.objectContaining({
        relation: 'table',
        target: 'table.quest.slaying_fiend.molgor',
        found: true,
      }),
    );
  });

  it('surfaces review issues attached to a record', () => {
    const issues = retrieval.issues('term.battle');
    expect(issues.map((doc) => doc.id)).toContain('issue.0001');
    expect(issues[0]?.issue_status).toBe('unresolved');
  });

  it('knows exactly the issue types the review-issue schema allows', () => {
    const schema = JSON.parse(readFileSync('schemas/issue.schema.json', 'utf8')) as {
      items: { properties: { type: { enum: string[] } } };
    };
    const allowed = schema.items.properties.type.enum;
    expect([...ISSUE_TYPES].sort()).toEqual([...allowed].sort());
  });

  it('reports an issue by its own status and type, and filters issue search by type', () => {
    expect(retrieval.document('issue.0004')).toMatchObject({
      type: 'conflicting',
      review_status: 'unresolved',
      issue_status: 'unresolved',
    });
    expect(retrieval.document('issue.0005')?.review_status).toBe('resolved');
    const hits = retrieval.search('end of the quest reward', {
      kinds: ['issue'],
      issueTypes: ['conflicting'],
    });
    expect(hits.map((hit) => hit.id)).toContain('issue.0004');
    expect(hits.every((hit) => hit.type === 'conflicting')).toBe(true);
    const all = retrieval.search('end of the quest reward', { kinds: ['issue'], limit: 50 });
    expect(all.some((hit) => hit.type !== 'conflicting')).toBe(true);
  });

  it('carries review state and open-issue counts by type on search hits', () => {
    const hit = retrieval.search('procedure.acute_stress', { limit: 1 })[0];
    expect(hit).toMatchObject({
      id: 'procedure.acute_stress',
      section_status: 'reviewed',
      governing_review: { id: 'review.psychology_tables.6', outcome: 'passed' },
      open_issue_counts: { ambiguity: 3, conflicting: 1 },
    });
  });

  it('reports mapped for a record whose section is a compatibility redirect', () => {
    // No canonical record sits in one of the 38 redirect sections today, so move one there.
    const corpus = loadRetrievalCorpus();
    const term = corpus.terms.find((candidate) => candidate.id === 'term.skill_test')!;
    term.section_id = 'section.magic.casting_spells.table_3';
    const moved = Retrieval.fromLoadedCorpus(corpus);
    expect(moved.get('term.skill_test')?.document.section_status).toBe('mapped');
    moved.close();
  });

  it('surfaces unavailable external material instead of content', () => {
    const doc = retrieval.document('character.background.sworn_enemy.bandit_encounter');
    expect(doc?.external_dependencies).toContainEqual(
      expect.objectContaining({ document: 'bestiary' }),
    );
  });
});
