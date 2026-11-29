import { readFileSync } from 'node:fs';
import { createExampleModel } from './example.ts';
import { createNewModel } from './newModel.ts';
import { serializeModel } from './yamlio.ts';
import type { Model } from './types.ts';

/** Test helper: a new model built from the default YAML files on disk. */
export function defaultModel(): Model {
  const read = (f: string) => readFileSync(new URL(`../defaults/${f}`, import.meta.url), 'utf8');
  return createNewModel('Test', { tableTypes: read('table-types.yaml'), glossary: read('glossary.yaml') });
}

/** Test helper: the example model built from the default standards and glossary. */
export function exampleModel(): Model {
  const files = serializeModel(defaultModel());
  return createExampleModel({ tableTypes: files['standards/table-types.yaml'], glossary: files['glossary/glossary.yaml'] });
}

/**
 * Texts of a model written by an attacker: each tries to break out of where the application puts
 * it (HTML, an attribute, a style, a SQL comment). A script that ran would set `window.__xss`.
 */
export const HOSTILE_HTML = `x"'><img src=x onerror=window.__xss=1></script><script>window.__xss=2</script>`;
export const HOSTILE_LINES = `safe\nDROP TABLE PWNED_LF;\rDROP TABLE PWNED_CR; DROP TABLE PWNED_LS;\u0085DROP TABLE PWNED_NEL; --`;
export const HOSTILE_TEXT = `${HOSTILE_HTML} ${HOSTILE_LINES}`;
export const HOSTILE_ATTR = `draft" onmouseover="window.__xss=3`;
export const HOSTILE_COLOR = `red;background:url(https://evil.example/beacon)" onmouseover="window.__xss=4`;

/** Every free text of the model carries the payload; the structure (codes, references) stays valid. */
export function hostileTexts(): Model {
  const m = exampleModel();
  return {
    ...m,
    manifest: { ...m.manifest, name: `Model ${HOSTILE_TEXT}`, description: HOSTILE_TEXT },
    areas: m.areas.map((a) => ({ ...a, name: `${a.name} ${HOSTILE_TEXT}`, description: HOSTILE_TEXT, color: HOSTILE_COLOR })),
    standards: {
      ...m.standards,
      tableTypes: m.standards.tableTypes.map((t) => ({ ...t, name: `${t.name} ${HOSTILE_TEXT}`, description: HOSTILE_TEXT, color: HOSTILE_COLOR, mandatoryColumns: t.mandatoryColumns.map((c) => ({ ...c, name: `${c.name} ${HOSTILE_TEXT}`, descriptionEn: HOSTILE_TEXT, descriptionCz: HOSTILE_TEXT })) })),
      layerSchemes: m.standards.layerSchemes.map((s) => ({ ...s, name: `${s.name} ${HOSTILE_TEXT}`, layers: s.layers.map((l) => ({ ...l, name: `${l.name} ${HOSTILE_TEXT}` })) })),
    },
    glossary: { terms: m.glossary.terms.slice(0, 5).map((g) => ({ ...g, description: HOSTILE_TEXT, domain: HOSTILE_TEXT })) },
    tables: m.tables.map((t) => ({
      ...t,
      name: `${t.name} ${HOSTILE_TEXT}`,
      descriptionEn: HOSTILE_TEXT,
      descriptionCz: HOSTILE_TEXT,
      note: HOSTILE_TEXT,
      status: HOSTILE_ATTR as never,
      columns: t.columns.map((c) => ({ ...c, name: `${c.name} ${HOSTILE_TEXT}`, descriptionEn: HOSTILE_TEXT, descriptionCz: HOSTILE_TEXT })),
      relations: t.relations.map((r) => ({ ...r, name: HOSTILE_TEXT, cardinality: HOSTILE_ATTR as never })),
    })),
    mappings: m.mappings.map((x) => ({ ...x, description: HOSTILE_TEXT, note: HOSTILE_TEXT, status: HOSTILE_ATTR as never })),
  };
}

