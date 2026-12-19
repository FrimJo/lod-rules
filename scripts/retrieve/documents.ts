import { compare } from '../graph/compare.ts';
import { issueMembers, recordIssues } from '../graph/issues.ts';
import { flattenSteps, questResolver } from '../graph/records.ts';
import { isToolVisible, type Graph, type GraphEdge } from '../graph/types.ts';
import type {
  Cell,
  Entity,
  PilotSource,
  Procedure,
  Rule,
  StateMachine,
  Table,
} from '../validate/pilot-types.ts';
import type { SourceReference } from '../validate/integrity.ts';
import { governingRecord, type ReviewRecord } from '../validate/independent-review.ts';
import type { GlossaryTerm, IssueType, RetrievalCorpus, ReviewIssue } from './corpus.ts';

/**
 * Bump whenever the document shape, indexing or database tables change; stale builds are then
 * ignored.
 */
export const SEARCH_DOCUMENT_VERSION = 9;

export type DocumentKind =
  'rule' | 'entity' | 'table' | 'procedure' | 'state_machine' | 'term' | 'issue';

export interface Citation {
  document: string;
  file?: string;
  locator?: SourceReference['locator'];
  pdf_page: number | null;
  printed_page: number | null;
  heading?: string;
}

export interface Relation {
  relation: string;
  target: string;
  /** Printed wording that limits when a canonical edge holds. */
  condition?: string;
}

/** The independent review record that governs a section, by the validator's rule. */
export interface GoverningReview {
  id: string;
  outcome: ReviewRecord['outcome'];
  date: string;
}

export interface ExternalDependency {
  label: string;
  document: string;
}

/** Retrieval projection of one canonical record. The YAML record stays authoritative. */
export interface SearchDocument {
  id: string;
  kind: DocumentKind;
  type: string;
  title: string;
  aliases: string[];
  /** Section and parent titles; cleaner wording than some machine-generated rule names. */
  context: string;
  text: string;
  /** `global` or the rulebook scope; `quest` marks quest-local mechanics. */
  scope: string;
  quest_id?: string;
  section_id?: string;
  /** Chapter-level section (a child of a rulebook part, or the part itself). */
  chapter?: string;
  citations: Citation[];
  relations: Relation[];
  issue_ids: string[];
  unresolved_references: string[];
  external_dependencies: ExternalDependency[];
  /**
   * The record's own status as the YAML states it: `extracted`/`reviewed` for records,
   * `unresolved`/`resolved` for issues. Terms carry no status field, so a term reports its
   * section's `glossary` coverage component.
   */
  review_status: 'extracted' | 'reviewed' | 'unresolved' | 'resolved';
  /** Coverage status of `section_id` (`reviewed`, or `mapped` for a redirect); null without one. */
  section_status: string | null;
  /** Latest independent review whose scope names `section_id` (validator rule); null if none. */
  governing_review: GoverningReview | null;
  /** Unresolved review issues that name the record, ids grouped by issue type. */
  open_issues: Partial<Record<IssueType, string[]>>;
  issue_status?: 'unresolved' | 'resolved';
  issue_summary?: string;
  /** Records the issue names, from the graph's issue edges (issues only). */
  issue_members?: string[];
  resolution?: {
    summary: string;
    citations: Citation[];
    /** Resolution citations of published designer rulings (`official_errata`, `official_faq`). */
    rulings: Citation[];
  };
  file: string;
}

/** Manifest source classes whose citations are published designer rulings. */
const RULING_CLASSES = new Set(['official_errata', 'official_faq']);

function citations(sources: SourceReference[]): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const source of sources) {
    const citation: Citation = {
      document: source.document,
      ...(source.file ? { file: source.file } : {}),
      ...(source.locator ? { locator: source.locator } : {}),
      pdf_page: source.pdf_page ?? null,
      printed_page: source.printed_page ?? null,
    };
    if (source.heading) citation.heading = source.heading;
    const key = JSON.stringify(citation);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(citation);
  }
  return out;
}

// Steps and substeps often cite the same sentence as their procedure, so join each
// distinct passage once, in source order.
function distinctLines(lines: string[]): string {
  return [...new Set(lines.filter((line) => line !== ''))].join('\n');
}

function cellText(cell: Cell): string {
  return cell.printed;
}

/** Header, rows and footnotes as printed. Omits `source_text`, which can be a curator note. */
export function printedTableText(table: Table): string {
  const header = table.columns.map((column) => column.label).join(' | ');
  const rows = table.rows.map((row) =>
    table.columns
      .map((column) => (row.cells[column.id] ? cellText(row.cells[column.id]!) : ''))
      .join(' | '),
  );
  return [header, ...rows, ...table.footnotes].join('\n');
}

function tableText(table: Table): string {
  return [table.source_text, printedTableText(table)].join('\n');
}

/** Graph edges retrieval may hold; `isToolVisible` decides which. */
const toolEdges = (graph: Graph): GraphEdge[] =>
  graph.edges.filter((edge) => isToolVisible(edge.relation));

/** Sections and manifest documents: graph nodes that tools may link to without a document. */
export interface GraphLinks {
  relations: Array<Relation & { source: string }>;
  nodes: Array<{ id: string; title: string }>;
}

/** Tool-visible edges for every source, and titles for link targets that are not records. */
export function graphLinks(graph: Graph): GraphLinks {
  return {
    relations: toolEdges(graph).map(({ source, relation, target, condition }) => ({
      source,
      relation,
      target,
      ...(condition ? { condition } : {}),
    })),
    nodes: graph.nodes
      .filter((node) => node.kind === 'section' || node.kind === 'document')
      .map(({ id, title }) => ({ id, title })),
  };
}

/** One relation per (relation, target), however many fields record it. */
function relationsBySource(graph: Graph): Map<string, Relation[]> {
  const unique = new Map<string, Map<string, Relation>>();
  for (const { source, relation, target, condition } of toolEdges(graph)) {
    const relations = unique.get(source) ?? new Map<string, Relation>();
    const key = `${relation}\0${target}`;
    // A canonical edge's condition survives a derived edge with the same relation and target.
    const kept = relations.get(key)?.condition ?? condition;
    relations.set(key, { relation, target, ...(kept ? { condition: kept } : {}) });
    unique.set(source, relations);
  }
  return new Map(
    [...unique].map(([source, relations]) => [
      source,
      [...relations.values()].sort(
        (a, b) => compare(a.relation, b.relation) || compare(a.target, b.target),
      ),
    ]),
  );
}

/** Relations come from the graph module: pass the graph `deriveGraph` built from `corpus`. */
export function buildSearchDocuments(corpus: RetrievalCorpus, graph: Graph): SearchDocument[] {
  const relationsFor = relationsBySource(graph);
  const relations = (id: string): Relation[] => relationsFor.get(id) ?? [];
  const sections = new Map(corpus.sections.map((section) => [section.id, section]));
  const { questFor, isQuestSection } = questResolver(corpus);
  // Issue membership comes from the graph's issue edges, never from `related` directly.
  const membersOf = issueMembers(graph);
  const issuesFor = recordIssues(graph);
  const coverage = new Map(corpus.coverage.map((entry) => [entry.id, entry]));
  const issueById = new Map(corpus.issues.map((issue) => [issue.id, issue]));
  /** Section coverage, governing review and open issues: where a record stands in review. */
  const reviewState = (
    sectionId: string | undefined,
    issueIds: string[],
  ): Pick<SearchDocument, 'section_status' | 'governing_review' | 'open_issues'> => {
    const record = sectionId ? governingRecord(corpus.reviews, sectionId) : undefined;
    const open: Partial<Record<IssueType, string[]>> = {};
    for (const id of issueIds) {
      const issue = issueById.get(id);
      if (issue?.status === 'unresolved') open[issue.type] = [...(open[issue.type] ?? []), id];
    }
    return {
      section_status: (sectionId && coverage.get(sectionId)?.status) || null,
      governing_review: record
        ? { id: record.id, outcome: record.outcome, date: record.date }
        : null,
      open_issues: Object.fromEntries(Object.entries(open).sort(([a], [b]) => compare(a, b))),
    };
  };
  const retiredTableIds = new Map<string, string[]>();
  for (const redirect of corpus.tableRedirects ?? [])
    for (const target of redirect.redirect_to)
      retiredTableIds.set(target, [...(retiredTableIds.get(target) ?? []), redirect.id]);
  const aliasesFor = new Map<string, string[]>();
  for (const alias of corpus.aliases) {
    aliasesFor.set(alias.term_id, [...(aliasesFor.get(alias.term_id) ?? []), alias.form]);
  }

  const context = (sectionId: string | undefined): string => {
    const titles: string[] = [];
    let section = sectionId ? sections.get(sectionId) : undefined;
    for (let depth = 0; section && depth < 3; depth += 1) {
      titles.push(section.title);
      section = section.parent ? sections.get(section.parent) : undefined;
    }
    return titles.join(' — ');
  };

  const chapterOf = (sectionId: string | undefined): string | undefined => {
    let section = sectionId ? sections.get(sectionId) : undefined;
    while (section?.parent) {
      const parent = sections.get(section.parent);
      if (!parent?.parent) return section.id;
      section = parent;
    }
    return section?.id;
  };

  const withChapter = (doc: SearchDocument): SearchDocument => {
    const chapter = chapterOf(doc.section_id);
    return chapter ? { ...doc, chapter } : doc;
  };

  const base = (
    record: {
      id: string;
      name: string;
      section_id: string;
      source: PilotSource[];
      status: 'extracted' | 'reviewed';
      see_also?: string[];
      issues?: string[];
      unresolved_references?: string[];
    },
    kind: DocumentKind,
    type: string,
    scope: string,
    questId: string | undefined,
    text: string,
    external: ExternalDependency[] = [],
  ): SearchDocument => {
    const issueIds = issuesFor.get(record.id) ?? [];
    const doc: SearchDocument = {
      id: record.id,
      kind,
      type,
      title: record.name,
      aliases: [],
      context: context(record.section_id),
      text,
      scope,
      section_id: record.section_id,
      citations: citations(record.source),
      relations: relations(record.id),
      issue_ids: issueIds,
      unresolved_references: record.unresolved_references ?? [],
      external_dependencies: external,
      review_status: record.status,
      ...reviewState(record.section_id, issueIds),
      file: corpus.files.get(record.id) ?? '',
    };
    if (questId) doc.quest_id = questId;
    return doc;
  };

  const externalDependencies = (
    dependencies: Rule['dependencies'] | Procedure['dependencies'],
  ): ExternalDependency[] => {
    const external: ExternalDependency[] = [];
    for (const dependency of dependencies ?? []) {
      if (dependency.external_document) {
        external.push({ label: dependency.label, document: dependency.external_document });
      }
    }
    return external;
  };

  const rule = (r: Rule): SearchDocument => {
    const external = externalDependencies(r.dependencies);
    const questId = questFor(r.section_id, r.quest_id);
    return base(
      r,
      'rule',
      r.type,
      r.scope,
      r.scope === 'quest' ? questId : r.quest_id,
      r.source_text,
      external,
    );
  };

  const entity = (e: Entity): SearchDocument => {
    const questId = e.type === 'quest' ? e.id : questFor(e.section_id, e.quest_id);
    // A background links to its personal quest but is chosen at character creation.
    const questBound = e.quest_id !== undefined && e.type !== 'background';
    const scope = e.type === 'quest' || e.type === 'quest_actor' || questBound ? 'quest' : 'global';
    const text = [e.category, e.school, e.source_text].filter(Boolean).join('\n');
    return base(e, 'entity', e.type, scope, questId, text);
  };

  const table = (t: Table): SearchDocument => {
    const quest = isQuestSection(t.section_id);
    const doc = base(
      t,
      'table',
      t.type,
      quest ? 'quest' : 'global',
      quest ? questFor(t.section_id) : undefined,
      tableText(t),
    );
    doc.citations = citations([...t.source, ...t.rows.flatMap((row) => row.source ?? [])]);
    // A retired id resolves to every table that replaced it.
    doc.aliases = [...doc.aliases, ...(retiredTableIds.get(t.id) ?? [])];
    return doc;
  };

  const procedure = (p: Procedure): SearchDocument => {
    const steps = flattenSteps(p.steps).map(({ step }) => step);
    const external = externalDependencies(p.dependencies);
    const quest = isQuestSection(p.section_id);
    const text = distinctLines([p.source_text, ...steps.map((step) => step.source_text)]);
    const doc = base(
      p,
      'procedure',
      'procedure',
      quest ? 'quest' : 'global',
      quest ? questFor(p.section_id) : undefined,
      text,
      external,
    );
    doc.citations = citations([...p.source, ...steps.flatMap((step) => step.source ?? [])]);
    return doc;
  };

  const stateMachine = (m: StateMachine): SearchDocument => {
    const text = distinctLines([
      m.source_text,
      ...m.states.flatMap((state) => [
        state.source_text ?? '',
        ...(state.transitions ?? []).map((t) => `${t.event}: ${t.source_text}`),
      ]),
    ]);
    return base(m, 'state_machine', 'state_machine', 'global', undefined, text);
  };

  const term = (t: GlossaryTerm): SearchDocument => {
    const issueIds = issuesFor.get(t.id) ?? [];
    return {
      id: t.id,
      kind: 'term',
      type: t.kind ?? 'term',
      title: t.name,
      aliases: [
        ...new Set([
          ...t.aliases,
          ...(t.abbreviation ? [t.abbreviation] : []),
          ...(aliasesFor.get(t.id) ?? []),
        ]),
      ]
        .filter((alias) => alias !== t.name)
        .sort(),
      context: context(t.section_id),
      text: t.definition ?? '',
      scope: 'global',
      section_id: t.section_id,
      citations: citations(t.source),
      relations: relations(t.id),
      issue_ids: issueIds,
      unresolved_references: [],
      external_dependencies: [],
      review_status:
        coverage.get(t.section_id)?.components?.glossary === 'reviewed' ? 'reviewed' : 'extracted',
      ...reviewState(t.section_id, issueIds),
      file: corpus.files.get(t.id) ?? '',
    };
  };

  const rulingDocuments = new Set(
    corpus.manifest.documents
      .filter((document) => RULING_CLASSES.has(document.source_class ?? ''))
      .map((document) => document.id),
  );
  const issue = (i: ReviewIssue): SearchDocument => {
    const resolution = i.status === 'resolved' ? i.resolution.summary : '';
    return {
      id: i.id,
      kind: 'issue',
      type: i.type,
      title: i.summary.length > 100 ? `${i.summary.slice(0, 97)}…` : i.summary,
      aliases: [],
      context: '',
      text: [i.summary, resolution].filter(Boolean).join('\n'),
      scope: 'review',
      citations: citations(
        i.status === 'resolved' ? [...i.source, ...i.resolution.source] : i.source,
      ),
      relations: relations(i.id),
      issue_ids: [],
      unresolved_references: [],
      external_dependencies: [],
      review_status: i.status,
      ...reviewState(undefined, []),
      issue_status: i.status,
      issue_summary: i.summary,
      issue_members: membersOf.get(i.id) ?? [],
      ...(i.status === 'resolved'
        ? {
            resolution: {
              summary: i.resolution.summary,
              citations: citations(i.resolution.source),
              rulings: citations(
                i.resolution.source.filter((source) => rulingDocuments.has(source.document)),
              ),
            },
          }
        : {}),
      file: corpus.files.get(i.id) ?? '',
    };
  };

  const { pilot } = corpus;
  return [
    ...pilot.rules.map(rule),
    ...pilot.entities.map(entity),
    ...pilot.tables.map(table),
    ...pilot.procedures.map(procedure),
    ...pilot.stateMachines.map(stateMachine),
    ...corpus.terms.map(term),
    ...corpus.issues.map(issue),
  ]
    .map(withChapter)
    .sort((a, b) => compare(a.id, b.id));
}
