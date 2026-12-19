import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { createAjv, getValidator, repoRoot } from '../../scripts/validate/schemas.ts';
import { checkTableRedirects } from '../../scripts/validate/pilot.ts';
import { readPilot } from '../../scripts/validate/pilot-files.ts';
import type { TableRedirect } from '../../scripts/validate/integrity.ts';
import { renderCoverageReport } from '../../scripts/reports/render-coverage.ts';

const pilot = readPilot();
const redirects = parse(
  readFileSync(join(repoRoot, 'corpus/source-map/table-redirects.yaml'), 'utf8'),
) as TableRedirect[];
const retired = 'table.guild.alchemist_availability';
const parts = 'table.guild.alchemist_part_availability';
const ingredients = 'table.guild.alchemist_ingredient_availability';

const broken = (edit: (copy: TableRedirect[]) => void): string[] => {
  const copy = structuredClone(redirects);
  edit(copy);
  return checkTableRedirects(pilot, copy);
};

describe('table compatibility redirects (#41)', () => {
  it('match their schema and pass the redirect checks', () => {
    const validate = getValidator(createAjv(), 'tableRedirects');
    expect(validate(redirects), JSON.stringify(validate.errors)).toBe(true);
    expect(checkTableRedirects(pilot, redirects)).toEqual([]);
  });

  it('keep the merged Alchemists’ Guild id, mapping its 50 rows onto the two printed tables', () => {
    const redirect = redirects.find((entry) => entry.id === retired)!;
    expect(redirect.redirect_to).toEqual([parts, ingredients]);
    expect(pilot.tables.some((table) => table.id === retired)).toBe(false);
    expect(redirect.rows.map((row) => row.id)).toEqual(
      Array.from({ length: 50 }, (_, index) => `row_${index + 1}`),
    );
    const printed = (tableId: string, rowId: string) =>
      Object.values(
        pilot.tables.find((table) => table.id === tableId)!.rows.find((row) => row.id === rowId)!
          .cells,
      )[0]?.printed;
    const byOldRow = new Map(redirect.rows.map((row) => [row.id, row]));
    expect(byOldRow.get('row_1')).toMatchObject({ table_id: parts, row_id: 'row_1' });
    expect(printed(parts, byOldRow.get('row_30')!.row_id)).toBe('Zombie skin');
    expect(byOldRow.get('row_31')).toMatchObject({ table_id: ingredients, row_id: 'row_1' });
    expect(printed(ingredients, byOldRow.get('row_31')!.row_id)).toBe('Lunarberry');
    expect(printed(ingredients, byOldRow.get('row_50')!.row_id)).toBe('Wintercress');
  });

  it('reject unknown targets, unknown rows, reused rows and unused targets', () => {
    expect(broken((d) => (d[0]!.redirect_to[1] = 'table.missing'))).toEqual(
      expect.arrayContaining([expect.stringContaining('unknown redirect target table.missing')]),
    );
    expect(broken((d) => (d[0]!.rows[0]!.row_id = 'row_99'))).toEqual([
      expect.stringContaining('targets unknown row'),
    ]);
    expect(broken((d) => (d[0]!.rows[1]!.row_id = 'row_1'))).toEqual([
      expect.stringContaining('rows share the target'),
    ]);
    expect(broken((d) => (d[0]!.rows[1]!.id = 'row_1'))).toEqual([
      expect.stringContaining('duplicate redirected row row_1'),
    ]);
    expect(
      broken((d) => {
        d[0]!.rows = d[0]!.rows.filter((row) => row.table_id === parts);
      }),
    ).toEqual([expect.stringContaining(`redirect target ${ingredients} receives no row`)]);
    expect(broken((d) => (d[0]!.rows[0]!.table_id = 'table.guild.wizard_staves'))).toEqual([
      expect.stringContaining('not a redirect target'),
    ]);
  });

  it('are listed in the coverage report', () => {
    const report = renderCoverageReport({ sections: [] }, [], redirects);
    expect(report).toContain(`| ${retired} | ${parts}, ${ingredients} | 50 |`);
  });
});
