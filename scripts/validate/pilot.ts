import { reviewSources } from './integrity.ts';
import { printedDiceMatches } from './dice.ts';
import type { SourceMap, Term, Issue, SourceReference, TableRedirect } from './integrity.ts';
import type {
  Pilot,
  Metadata,
  Fields,
  Operand,
  Condition,
  Effect,
  Dependency,
  Step,
} from './pilot-types.ts';

export interface PilotContext {
  map: SourceMap;
  terms: Term[];
  issues: Issue[];
  documents: Array<{ id: string; file: string; canonical?: boolean; pages?: number }>;
  externalIds: string[];
  /** Retired table ids from corpus/source-map/table-redirects.yaml. */
  tableRedirects?: TableRedirect[];
}

/** Schema checks structure; this checks joins, local symbols, provenance, and table semantics. */
export function checkPilotIntegrity(pilot: Pilot, context: PilotContext): string[] {
  const errors: string[] = [];
  const registry = new Map<string, string>();
  function register(id: string, kind: string): void {
    if (registry.has(id)) errors.push(`${id}: duplicate global id`);
    registry.set(id, kind);
  }
  for (const [kind, entries] of Object.entries(pilot))
    for (const entry of entries as Metadata[]) register(entry.id, kind);
  for (const term of context.terms) register(term.id, 'terms');
  for (const issue of context.issues) register(issue.id, 'issues');
  for (const section of context.map.sections) register(section.id, 'sections');
  for (const document of context.documents) register(document.id, 'documents');
  for (const id of context.externalIds) register(id, 'documents');
  // A redirect keeps its id registered, so it stays unique, but under its own kind: citing it
  // where a table is expected fails as a wrong reference kind.
  for (const redirect of context.tableRedirects ?? []) register(redirect.id, 'table_redirects');
  function link(owner: string, target: string, kinds?: string[]): void {
    const kind = registry.get(target);
    if (!kind) errors.push(`${owner}: unknown reference ${target}`);
    else if (kinds && !kinds.includes(kind))
      errors.push(`${owner}: wrong reference kind ${target}; expected ${kinds.join('/')}`);
  }
  errors.push(...checkTableRedirects(pilot, context.tableRedirects ?? []));
  const issues = new Map(context.issues.map((issue) => [issue.id, issue]));
  function openIssue(owner: string, target: string): void {
    link(owner, target, ['issues']);
    if (issues.get(target)?.status === 'resolved')
      errors.push(`${owner}: executable unresolved reference requires an open issue: ${target}`);
  }
  const docs = new Map(context.documents.map((d) => [d.id, d.file]));
  const canonicalId =
    context.documents.find((d) => d.canonical)?.id ?? 'rulebook.second_printing.eng';
  const pages = new Map(context.map.pages.map((p) => [p.pdf_page, p]));
  function provenance(owner: string, sources: SourceReference[]): void {
    for (const source of sources) {
      const file = docs.get(source.document);
      if (!file) {
        errors.push(`${owner}: unavailable source document ${source.document}`);
        continue;
      }
      if (source.file !== `source/${file}`)
        errors.push(`${owner}: source file does not match document`);
      if (/\.html?$/i.test(file)) {
        if (
          !source.heading?.trim() &&
          !Object.values(source.locator ?? {}).some(
            (value) => value != null && String(value).trim(),
          )
        )
          errors.push(`${owner}: HTML source requires a heading or locator`);
        if (source.pdf_page != null || source.printed_page != null)
          errors.push(`${owner}: HTML source must not claim PDF or printed pages`);
        continue;
      }
      if (source.document !== canonicalId && typeof source.pdf_page !== 'number') {
        errors.push(`${owner}: PDF source requires a physical page`);
        continue;
      }
      // The page map describes the canonical rulebook, not separately paginated ruling sources.
      if (source.document !== canonicalId) {
        const pageCount = context.documents.find((d) => d.id === source.document)?.pages;
        if (
          pageCount !== undefined &&
          typeof source.pdf_page === 'number' &&
          source.pdf_page > pageCount
        )
          errors.push(`${owner}: source page exceeds document length`);
        continue;
      }
      const page = pages.get(source.pdf_page ?? -1);
      if (!page) errors.push(`${owner}: unknown pdf page ${source.pdf_page}`);
      else if (page.printed_page !== source.printed_page)
        errors.push(`${owner}: printed/pdf page mismatch`);
    }
  }
  function metadata(entry: Metadata): void {
    link(entry.id, entry.section_id, ['sections']);
    provenance(entry.id, entry.source);
    for (const id of entry.see_also ?? []) link(entry.id, id, ['sections']);
    for (const id of entry.issues ?? []) link(entry.id, id, ['issues']);
  }
  function unique(owner: string, ids: string[]): void {
    if (new Set(ids).size !== ids.length) errors.push(`${owner}: duplicate local id`);
  }
  function mechanics(
    owner: string,
    fields: Fields,
    dependencies: Dependency[],
    condition?: Condition,
    effects: Effect[] = [],
  ): void {
    for (const [key, definition] of Object.entries(fields)) {
      if (
        definition.dice &&
        (definition.type !== 'number' ||
          !definition.integer ||
          definition.minimum !== definition.dice.count + (definition.dice.modifier ?? 0) ||
          definition.maximum !==
            definition.dice.count * definition.dice.sides + (definition.dice.modifier ?? 0))
      )
        errors.push(`${owner}: dice field requires matching integer bounds ${key}`);
      if (
        (definition.minimum !== undefined ||
          definition.maximum !== undefined ||
          definition.integer) &&
        definition.type !== 'number'
      )
        errors.push(`${owner}: nonnumeric field range ${key}`);
      if (
        definition.minimum !== undefined &&
        definition.maximum !== undefined &&
        definition.minimum > definition.maximum
      )
        errors.push(`${owner}: reversed field range ${key}`);
    }
    unique(
      owner,
      dependencies.map((d) => d.key),
    );
    const keys = new Set(dependencies.map((d) => d.key));
    for (const dep of dependencies) {
      if (dep.object_id)
        link(owner, dep.object_id, [
          'rules',
          'entities',
          'tables',
          'procedures',
          'terms',
          'stateMachines',
        ]);
      if (dep.section_id) link(owner, dep.section_id, ['sections']);
      if (dep.external_document && !context.externalIds.includes(dep.external_document))
        errors.push(`${owner}: unknown external document ${dep.external_document}`);
    }
    function field(name: string): string | undefined {
      if (!fields[name]) errors.push(`${owner}: undeclared field ${name}`);
      return fields[name]?.type;
    }
    function operand(value: Operand): string | undefined {
      if (value.type === 'literal') return typeof value.value;
      if (value.type === 'field') return field(value.name);
      if (value.type === 'arithmetic') {
        const arity = ['floor', 'ceil', 'abs'].includes(value.operator)
          ? 1
          : ['subtract', 'divide'].includes(value.operator)
            ? 2
            : undefined;
        if (arity !== undefined && value.values.length !== arity)
          errors.push(`${owner}: arithmetic arity mismatch`);
        if (
          value.operator === 'divide' &&
          value.values[1]?.type === 'literal' &&
          value.values[1].value === 0
        )
          errors.push(`${owner}: division by zero`);
      }
      for (const item of value.values)
        if (operand(item) !== 'number') errors.push(`${owner}: sum requires numbers`);
      return 'number';
    }
    function predicate(value: Condition): void {
      if (value.type === 'compare') {
        const left = operand(value.left);
        const right = operand(value.right);
        if (left !== right) errors.push(`${owner}: comparison type mismatch`);
        if (!['eq', 'ne'].includes(value.operator) && left !== 'number')
          errors.push(`${owner}: ordered comparison requires numbers`);
      } else if (value.type === 'not') predicate(value.condition);
      else for (const item of value.conditions) predicate(item);
    }
    function effect(value: Effect): void {
      if (value.type === 'set' || value.type === 'add') {
        const target = field(value.target);
        const input = operand(value.value);
        if (target !== input || (value.type === 'add' && target !== 'number'))
          errors.push(`${owner}: effect operand type mismatch`);
        if (fields[value.target]?.role === 'input')
          errors.push(`${owner}: cannot write input ${value.target}`);
      } else if (value.type === 'require') predicate(value.condition);
      else if (value.type === 'lookup') {
        link(owner, value.table_id, ['tables']);
        openIssue(owner, value.on_missing_issue);
        const table = pilot.tables.find((t) => t.id === value.table_id);
        const keyType = operand(value.key);
        const targetType = field(value.target);
        if (fields[value.target]?.role === 'input')
          errors.push(`${owner}: cannot write input ${value.target}`);
        const key = table?.columns.find((c) => c.id === value.key_column);
        const output = table?.columns.find((c) => c.id === value.value_column);
        if (!key || !output) errors.push(`${owner}: unknown lookup column`);
        else {
          if (
            key.cell_types.some(
              (t) =>
                (t === 'number' || t === 'range'
                  ? 'number'
                  : t === 'text'
                    ? 'string'
                    : 'unsupported') !== keyType,
            )
          )
            errors.push(`${owner}: lookup key type mismatch`);
          if (
            output.cell_types.some(
              (t) =>
                // A dice cell yields its printed notation, not a rolled number.
                (t === 'number'
                  ? 'number'
                  : t === 'text' || t === 'dice'
                    ? 'string'
                    : 'unsupported') !== targetType,
            )
          )
            errors.push(`${owner}: lookup output type mismatch`);
        }
      } else if (value.type === 'unresolved') openIssue(owner, value.issue_id);
      else if (value.type === 'choice') {
        if (field(value.selection) !== 'string')
          errors.push(`${owner}: choice selection must be string`);
        unique(
          owner,
          value.options.map((o) => o.id),
        );
        for (const option of value.options) {
          if (option.when) predicate(option.when);
          option.effects.forEach(effect);
        }
      } else if (value.type === 'select_card') {
        if (operand(value.choice) !== 'string') errors.push(`${owner}: card choice must be string`);
        for (const option of value.options)
          if (operand(option) !== 'string') errors.push(`${owner}: card option must be string`);
      } else if (
        value.type === 'invoke' ||
        value.type === 'ignore' ||
        value.type === 'replace_range'
      ) {
        if (!keys.has(value.dependency))
          errors.push(`${owner}: unknown dependency key ${value.dependency}`);
        if (value.type === 'replace_range' && value.range.min > value.range.max)
          errors.push(`${owner}: reversed range`);
      }
    }
    if (condition) predicate(condition);
    effects.forEach(effect);
  }
  for (const entries of Object.values(pilot))
    for (const entry of entries as Metadata[]) metadata(entry);
  // input_from binds an input field of `from` to an output field of `to`. summary_of links a
  // summarising record to the record it summarises; the edge belongs to the summary's section.
  const fieldsOf = new Map<string, Fields>(
    [...pilot.rules, ...pilot.procedures].map((record) => [record.id, record.fields]),
  );
  const sectionOf = new Map<string, string>(
    [...pilot.rules, ...pilot.procedures].map((record) => [record.id, record.section_id]),
  );
  const summaryPairs = new Set<string>();
  for (const edge of pilot.edges) {
    link(edge.id, edge.from, ['rules', 'procedures']);
    link(edge.id, edge.to, ['rules', 'procedures']);
    if (edge.from === edge.to) errors.push(`${edge.id}: edge binds a record to itself`);
    if (edge.relation === 'summary_of') {
      const pair = `${edge.from} ${edge.to}`;
      if (summaryPairs.has(pair)) errors.push(`${edge.id}: duplicate summary_of ${pair}`);
      summaryPairs.add(pair);
      const fromSection = sectionOf.get(edge.from);
      if (fromSection && edge.section_id !== fromSection)
        errors.push(`${edge.id}: section_id must be the summary's section ${fromSection}`);
      if (fromSection && fromSection === sectionOf.get(edge.to))
        errors.push(`${edge.id}: summary_of joins two records of one section`);
      continue;
    }
    const input = fieldsOf.get(edge.from)?.[edge.binding.field];
    if (fieldsOf.has(edge.from) && input?.role !== 'input')
      errors.push(
        `${edge.id}: binding.field ${edge.binding.field} is not an input of ${edge.from}`,
      );
    const output = fieldsOf.get(edge.to)?.[edge.binding.from_field];
    if (fieldsOf.has(edge.to) && output?.role !== 'output')
      errors.push(
        `${edge.id}: binding.from_field ${edge.binding.from_field} is not an output of ${edge.to}`,
      );
    if (input && output && input.type !== output.type)
      errors.push(`${edge.id}: binding joins a ${output.type} output to a ${input.type} input`);
  }
  for (const pair of summaryPairs) {
    const [from, to] = pair.split(' ');
    if (summaryPairs.has(`${to} ${from}`) && (from ?? '') < (to ?? ''))
      errors.push(`summary_of runs both ways between ${from} and ${to}`);
  }
  for (const rule of pilot.rules) {
    if (!/^(core|character|combat)\./.test(rule.id))
      errors.push(`${rule.id}: invalid rule namespace`);
    if (rule.entity_id) link(rule.id, rule.entity_id, ['entities']);
    if (rule.quest_id) {
      link(rule.id, rule.quest_id, ['entities']);
      if (pilot.entities.find((e) => e.id === rule.quest_id)?.type !== 'quest')
        errors.push(`${rule.id}: quest scope requires quest entity`);
      if (rule.scope !== 'quest' || rule.type !== 'scenario_rule')
        errors.push(`${rule.id}: quest-local rule requires scenario_rule and quest scope`);
    }
    mechanics(rule.id, rule.fields, rule.dependencies ?? [], rule.when, rule.effects);
    for (const alternative of rule.alternatives ?? [])
      mechanics(rule.id, rule.fields, rule.dependencies ?? [], undefined, alternative.effects);
    for (const target of rule.overrides ?? []) {
      link(rule.id, target, ['rules']);
      if (target === rule.id) errors.push(`${rule.id}: self override`);
    }
    for (const target of rule.uses_tables ?? []) link(rule.id, target, ['tables']);
    for (const target of [...(rule.term_refs ?? []), ...(rule.timing_refs ?? [])])
      link(rule.id, target, ['terms']);
    for (const target of rule.timing_refs ?? [])
      if (context.terms.find((t) => t.id === target)?.kind !== 'temporal_scope')
        errors.push(`${rule.id}: timing reference must be temporal`);
    for (const limit of rule.usage_limits ?? [])
      if (limit.aggregation_issue) openIssue(rule.id, limit.aggregation_issue);
  }
  for (const entity of pilot.entities) {
    if (entity.quest_id) {
      link(entity.id, entity.quest_id, ['entities']);
      if (pilot.entities.find((e) => e.id === entity.quest_id)?.type !== 'quest')
        errors.push(`${entity.id}: personal quest requires quest entity`);
    }
    if (entity.type === 'talent' && (!entity.category || entity.activation !== 'passive'))
      errors.push(`${entity.id}: missing talent classification`);
    if (!entity.id.startsWith(`${entity.type}.`))
      errors.push(`${entity.id}: invalid entity namespace`);
    if (entity.type === 'equipment' && !entity.category)
      errors.push(`${entity.id}: equipment requires a category`);
    if (
      entity.type === 'equipment' &&
      entity.category &&
      ![
        'weapon',
        'ammunition',
        'armour',
        'shield',
        'alchemy',
        'transport',
        'consumable',
        'jewellery',
        'light_source',
        'general',
        'tool',
      ].includes(entity.category)
    )
      errors.push(`${entity.id}: invalid equipment category`);
    if (entity.type === 'spell' || entity.type === 'prayer') {
      if (
        !Number.isInteger(entity.level) ||
        entity.level! < 1 ||
        entity.level! > (entity.type === 'spell' ? 6 : 4)
      )
        errors.push(`${entity.id}: invalid catalogue level`);
    }
    if (
      entity.quality &&
      ((entity.type !== 'equipment' && entity.type !== 'recipe') ||
        (entity.type === 'equipment' && entity.category !== 'alchemy'))
    )
      errors.push(`${entity.id}: quality requires alchemy equipment or recipe`);
    for (const component of entity.components ?? []) {
      link(entity.id, component.entity_id, ['entities']);
      if (
        !['ingredient', 'part'].includes(
          pilot.entities.find((e) => e.id === component.entity_id)?.type ?? '',
        )
      )
        errors.push(`${entity.id}: recipe component must be ingredient or part`);
    }
    if (entity.result?.entity_id) {
      link(entity.id, entity.result.entity_id, ['entities']);
      const result = pilot.entities.find((e) => e.id === entity.result?.entity_id);
      if (result?.type !== 'equipment' || result.category !== 'alchemy')
        errors.push(`${entity.id}: recipe result must be alchemy equipment`);
    }
    for (const id of entity.rules) link(entity.id, id, ['rules']);
    for (const id of entity.tables) link(entity.id, id, ['tables']);
    for (const ref of entity.table_rows ?? []) {
      link(entity.id, ref.table_id, ['tables']);
      if (!entity.tables.includes(ref.table_id))
        errors.push(`${entity.id}: row reference must also appear in tables`);
      if (!pilot.tables.find((t) => t.id === ref.table_id)?.rows.some((r) => r.id === ref.row_id))
        errors.push(`${entity.id}: unknown table row ${ref.table_id}/${ref.row_id}`);
      if (
        [
          'equipment',
          'spell',
          'prayer',
          'ingredient',
          'part',
          'recipe',
          'settlement',
          'guild',
          'estate',
        ].includes(entity.type) &&
        !pilot.tables
          .find((t) => t.id === ref.table_id)
          ?.rows.find((r) => r.id === ref.row_id)
          ?.entity_refs?.includes(entity.id)
      )
        errors.push(`${entity.id}: ${entity.type} table-row link is not reciprocal`);
    }
    if (
      entity.initial_hit_points &&
      !printedDiceMatches(entity.initial_hit_points.printed, entity.initial_hit_points.dice)
    )
      errors.push(`${entity.id}: printed hit-point dice mismatch`);
    for (const item of entity.starting_equipment ?? []) {
      if (item.object_id) {
        link(entity.id, item.object_id, ['entities']);
        if (!item.object_id.startsWith('equipment.'))
          errors.push(`${entity.id}: starting equipment kind mismatch`);
      }
      if (item.section_id) link(entity.id, item.section_id, ['sections']);
      if (item.options && item.selection !== 'choice')
        errors.push(`${entity.id}: equipment options require choice selection`);
      for (const option of item.options ?? []) {
        if (option.object_id) {
          link(entity.id, option.object_id, ['entities']);
          if (!option.object_id.startsWith('equipment.'))
            errors.push(`${entity.id}: equipment option kind mismatch`);
        }
      }
    }
    for (const choice of entity.grant_choices ?? []) {
      if (choice.quantity > choice.options.length)
        errors.push(`${entity.id}: grant choice exceeds options`);
      unique(
        entity.id,
        choice.options.map((o) => o.object_id ?? o.label),
      );
    }
    for (const selection of entity.starting_abilities ?? []) {
      link(entity.id, selection.section_id, ['sections']);
      if (selection.kind === 'perk' ? !selection.category : selection.level === undefined)
        errors.push(`${entity.id}: starting ability requires category or level`);
    }
    for (const grant of [
      ...(entity.grants ?? []),
      ...(entity.grant_choices ?? []).flatMap((c) => c.options),
    ]) {
      if (grant.object_id) {
        link(entity.id, grant.object_id, ['entities']);
        if (!grant.object_id.startsWith(`${grant.kind}.`))
          errors.push(`${entity.id}: grant kind mismatch`);
      }
      if (grant.section_id) link(entity.id, grant.section_id, ['sections']);
    }
  }
  for (const table of pilot.tables) {
    if (!table.id.startsWith('table.')) errors.push(`${table.id}: invalid table namespace`);
    unique(
      table.id,
      table.columns.map((c) => c.id),
    );
    unique(
      table.id,
      table.rows.map((r) => r.id),
    );
    if (
      table.completeness === 'partial' &&
      (table.selection?.length !== table.rows.length ||
        table.rows.some((row) => !table.selection?.includes(row.source_row)))
    )
      errors.push(`${table.id}: partial selection does not match source rows`);
    for (const row of table.rows) {
      if (row.source) provenance(`${table.id}/${row.id}`, row.source);
      for (const id of row.entity_refs ?? []) {
        link(`${table.id}/${row.id}`, id, ['entities']);
        if (table.id.startsWith('table.equipment.') && !id.startsWith('equipment.'))
          errors.push(`${table.id}/${row.id}: entity reference must be equipment`);
        if (
          !pilot.entities
            .find((e) => e.id === id)
            ?.table_rows?.some((ref) => ref.table_id === table.id && ref.row_id === row.id)
        )
          errors.push(`${table.id}/${row.id}: equipment entity link is not reciprocal`);
      }
      if (row.row_kind === 'structural' && row.entity_refs?.length)
        errors.push(`${table.id}/${row.id}: structural row must not have entities`);
      if (
        table.id === 'table.equipment.armour' &&
        /^tier_\d+$/.test(row.id) &&
        row.entity_refs?.length
      )
        errors.push(`${table.id}/${row.id}: tier-band row must not have item entities`);
      for (const id of row.rule_refs ?? []) link(table.id, id, ['rules']);
      const columns = new Set(table.columns.map((c) => c.id));
      if (
        Object.keys(row.cells).length !== columns.size ||
        Object.keys(row.cells).some((key) => !columns.has(key))
      )
        errors.push(`${table.id}/${row.id}: incorrect columns`);
      for (const column of table.columns) {
        const cell = row.cells[column.id];
        if (!cell || !column.cell_types.includes(cell.type)) {
          errors.push(`${table.id}/${row.id}: invalid cell type for ${column.id}`);
          continue;
        }
        if (cell.type === 'number' && Number(cell.printed.replace('±', '')) !== cell.value)
          errors.push(`${table.id}/${row.id}: printed numeric value mismatch`);
        if (
          cell.type === 'dice' &&
          !printedDiceMatches(
            cell.printed,
            cell.dice,
            cell.meaning === 'increase' ? '+' : cell.meaning === 'loss' ? '-' : '',
          )
        )
          errors.push(`${table.id}/${row.id}: printed dice mismatch`);
        if (
          cell.type === 'range' &&
          (cell.min > cell.max ||
            ![
              ...(cell.min === cell.max ? [String(cell.min)] : [`${cell.min}-${cell.max}`]),
              ...(cell.min === 10 && cell.max === 10 ? ['0'] : []),
              ...(cell.min === 100 && cell.max === 100 ? ['00'] : []),
              ...(cell.min < cell.max && cell.max <= 100
                ? [
                    String(cell.min).padStart(2, '0') +
                      '-' +
                      (cell.max === 100 ? '00' : String(cell.max).padStart(2, '0')),
                  ]
                : []),
            ].includes(cell.printed))
        )
          errors.push(`${table.id}/${row.id}: invalid printed range`);
        if (cell.type === 'marker' && (cell.printed === 'N/A') !== (cell.meaning === 'unavailable'))
          errors.push(`${table.id}/${row.id}: marker meaning mismatch`);
      }
    }
    if (table.type === 'random_table' && !table.roll_domain)
      errors.push(`${table.id}: random table requires roll domain`);
    if (table.roll_domain) {
      const rangeColumn = table.columns.filter((c) => c.cell_types.includes('range'));
      if (rangeColumn.length !== 1 || table.roll_domain.min > table.roll_domain.max)
        errors.push(`${table.id}: invalid random table domain`);
      else {
        const ranges = table.rows
          .map((r) => r.cells[rangeColumn[0]!.id])
          .filter((c) => c?.type === 'range')
          .sort((a, b) => a.min - b.min);
        if (ranges.length !== table.rows.length)
          errors.push(`${table.id}: every random row requires a range`);
        let next = table.roll_domain.min;
        for (const range of ranges) {
          if (range.min !== next) errors.push(`${table.id}: random table gap or overlap`);
          next = range.max + 1;
        }
        if (next !== table.roll_domain.max + 1)
          errors.push(`${table.id}: random table incomplete domain`);
      }
    }
  }
  for (const procedure of pilot.procedures) {
    if (!procedure.id.startsWith('procedure.'))
      errors.push(`${procedure.id}: invalid procedure namespace`);
    const ids: string[] = [];
    function walk(steps: Step[]): void {
      for (const step of steps) {
        ids.push(step.id);
        if (step.source) provenance(`${procedure.id}/${step.id}`, step.source);
        mechanics(
          `${procedure.id}/${step.id}`,
          procedure.fields,
          procedure.dependencies,
          step.when,
          step.effects,
        );
        for (const id of step.rule_refs ?? []) {
          link(procedure.id, id, ['rules']);
          for (const [field, definition] of Object.entries(
            pilot.rules.find((rule) => rule.id === id)?.fields ?? {},
          )) {
            if (procedure.fields[field]?.type !== definition.type)
              errors.push(`${procedure.id}: referenced rule field mismatch ${field}`);
          }
        }
        walk(step.substeps ?? []);
      }
    }
    walk(procedure.steps);
    unique(procedure.id, ids);
    if (
      procedure.entry_step !== procedure.steps[0]?.id ||
      procedure.exit_step !== procedure.steps.at(-1)?.id
    )
      errors.push(`${procedure.id}: invalid entry/exit step`);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string): void {
    if (visiting.has(id)) {
      errors.push(`${id}: override cycle`);
      return;
    }
    if (visited.has(id)) return;
    visiting.add(id);
    for (const target of pilot.rules.find((rule) => rule.id === id)?.overrides ?? []) visit(target);
    visiting.delete(id);
    visited.add(id);
  }
  for (const rule of pilot.rules) visit(rule.id);
  for (const machine of pilot.stateMachines) {
    if (!machine.id.startsWith('state_machine.'))
      errors.push(`${machine.id}: invalid state machine namespace`);
    metadata(machine);
    unique(
      machine.id,
      machine.states.map((state) => state.id),
    );
    const stateIds = new Set(machine.states.map((state) => state.id));
    if (!stateIds.has(machine.initial))
      errors.push(`${machine.id}: unknown initial state ${machine.initial}`);
    const reachable = new Set<string>();
    const transitionsOf = (stateId: string): string[] =>
      machine.states.find((state) => state.id === stateId)?.transitions?.map((t) => t.to) ?? [];
    if (stateIds.has(machine.initial)) {
      const queue = [machine.initial];
      while (queue.length > 0) {
        const current = queue.pop()!;
        if (reachable.has(current)) continue;
        reachable.add(current);
        for (const target of transitionsOf(current)) if (stateIds.has(target)) queue.push(target);
      }
    }
    for (const state of machine.states) {
      if (state.terminal && (state.transitions?.length ?? 0) > 0)
        errors.push(`${machine.id}/${state.id}: terminal state has outgoing transitions`);
      if (!reachable.has(state.id))
        errors.push(`${machine.id}/${state.id}: state is unreachable from the initial state`);
      for (const transition of state.transitions ?? []) {
        if (!stateIds.has(transition.to))
          errors.push(`${machine.id}/${state.id}: unknown transition target ${transition.to}`);
        provenance(`${machine.id}/${state.id}/${transition.event}`, transition.source ?? []);
        for (const id of transition.issues ?? [])
          openIssue(`${machine.id}/${state.id}/${transition.event}`, id);
        if (transition.when)
          mechanics(
            `${machine.id}/${state.id}/${transition.event}`,
            machine.fields ?? {},
            [],
            transition.when,
          );
      }
      for (const enter of state.enter ?? []) {
        if (enter.section_id) link(machine.id, enter.section_id, ['sections']);
        if (enter.object_id)
          link(machine.id, enter.object_id, [
            'rules',
            'entities',
            'tables',
            'procedures',
            'terms',
            'stateMachines',
          ]);
      }
    }
  }
  for (const entry of [...context.terms, ...context.issues]) {
    const additional = reviewSources(entry).filter((source) => source.document !== canonicalId);
    provenance(entry.id, additional);
    for (const source of reviewSources(entry)) {
      if (
        source.document === canonicalId &&
        source.file !== undefined &&
        source.file !== `source/${docs.get(source.document)}`
      )
        errors.push(`${entry.id}: source file does not match document`);
    }
  }
  for (const fixture of pilot.testCases) {
    if (!fixture.id.startsWith('test.')) errors.push(`${fixture.id}: invalid test namespace`);
    for (const id of fixture.rule_ids ?? []) link(fixture.id, id, ['rules']);
    if (fixture.procedure_id) link(fixture.id, fixture.procedure_id, ['procedures']);
    for (const id of fixture.expected.trace) link(fixture.id, id, ['rules', 'procedures']);
    for (const id of fixture.expected.unresolved) openIssue(fixture.id, id);
    const objects = fixture.procedure_id
      ? pilot.procedures.filter((p) => p.id === fixture.procedure_id)
      : pilot.rules.filter((r) => fixture.rule_ids?.includes(r.id));
    const stepIds = new Set<string>();
    function collect(steps: Step[]): void {
      for (const step of steps) {
        stepIds.add(step.id);
        collect(step.substeps ?? []);
      }
    }
    if (fixture.procedure_id)
      collect(pilot.procedures.find((p) => p.id === fixture.procedure_id)?.steps ?? []);
    for (const id of fixture.expected.steps)
      if (!stepIds.has(id)) errors.push(`${fixture.id}: unknown expected step ${id}`);
    const fields: Fields = {};
    for (const object of objects)
      for (const [key, value] of Object.entries(object.fields)) {
        if (fields[key] && fields[key]?.type !== value.type)
          errors.push(`${fixture.id}: incompatible field declarations ${key}`);
        fields[key] = value;
      }
    for (const [key, value] of [
      ...Object.entries(fixture.inputs),
      ...Object.entries(fixture.expected.state),
    ]) {
      if (!fields[key]) errors.push(`${fixture.id}: undeclared fixture field ${key}`);
      else if (typeof value !== fields[key]?.type)
        errors.push(`${fixture.id}: fixture field type mismatch ${key}`);
      else if (typeof value === 'number') {
        const definition = fields[key];
        if (
          (definition?.minimum !== undefined && value < definition.minimum) ||
          (definition?.maximum !== undefined && value > definition.maximum) ||
          (definition?.integer && !Number.isInteger(value))
        )
          errors.push(`${fixture.id}: fixture value out of range ${key}`);
      }
    }
  }
  return errors;
}

/**
 * A table redirect names only canonical tables, maps every old row to an existing row of one
 * of them, uses each target, and sends no two old rows to the same row.
 */
export function checkTableRedirects(pilot: Pilot, redirects: TableRedirect[]): string[] {
  const errors: string[] = [];
  const tables = new Map(pilot.tables.map((table) => [table.id, table]));
  for (const redirect of redirects) {
    const owner = redirect.id;
    for (const target of redirect.redirect_to) {
      if (target === owner) errors.push(`${owner}: self redirect`);
      else if (!tables.has(target)) errors.push(`${owner}: unknown redirect target ${target}`);
      if (!redirect.rows.some((row) => row.table_id === target))
        errors.push(`${owner}: redirect target ${target} receives no row`);
    }
    const oldRows = new Set<string>();
    const newRows = new Set<string>();
    for (const row of redirect.rows) {
      if (oldRows.has(row.id)) errors.push(`${owner}: duplicate redirected row ${row.id}`);
      oldRows.add(row.id);
      if (!redirect.redirect_to.includes(row.table_id)) {
        errors.push(`${owner}: row ${row.id} targets ${row.table_id}, not a redirect target`);
        continue;
      }
      const key = `${row.table_id}#${row.row_id}`;
      if (newRows.has(key)) errors.push(`${owner}: rows share the target ${key}`);
      newRows.add(key);
      if (
        tables.has(row.table_id) &&
        !tables.get(row.table_id)!.rows.some((r) => r.id === row.row_id)
      )
        errors.push(`${owner}: row ${row.id} targets unknown row ${key}`);
    }
  }
  return errors;
}
