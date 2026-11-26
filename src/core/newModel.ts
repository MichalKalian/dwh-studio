import { DEFAULT_LAYER_SCHEME, DEFAULT_LAYER_SCHEMES } from './layers.ts';
import { DEFAULT_MAPPING_TEMPLATE } from './mappings.ts';
import { fromYaml } from './yamlio.ts';
import { MODEL_FORMAT_VERSION } from './types.ts';
import type { Glossary, Model, SqlDialect, Standards } from './types.ts';

/** Default YAML texts shipped with the app (table types and glossary). */
export interface DefaultTexts {
  tableTypes: string;
  glossary: string;
}

function withSchemes(standards: Standards): Standards {
  return { ...standards, layerSchemes: standards.layerSchemes?.length ? standards.layerSchemes : DEFAULT_LAYER_SCHEMES };
}

/** Builds an empty model pre-filled with the default standards, glossary and one area. */
export function createNewModel(name: string, defaults: DefaultTexts, sqlDialect: SqlDialect = 'snowflake'): Model {
  return {
    manifest: {
      name,
      formatVersion: MODEL_FORMAT_VERSION,
      sqlDialect,
      naming: { separator: '_', maxLength: 30, mappingTemplate: DEFAULT_MAPPING_TEMPLATE },
      layerScheme: DEFAULT_LAYER_SCHEME,
      disabledChecks: [],
    },
    standards: withSchemes(fromYaml<Standards>(defaults.tableTypes)),
    glossary: fromYaml<Glossary>(defaults.glossary),
    areas: [{ id: 'general', name: 'Obecné', description: 'Výchozí oblast.', color: '#64748b' }],
    tables: [],
    diagrams: [],
    mappings: [],
    testData: [],
    expected: [],
  };
}
