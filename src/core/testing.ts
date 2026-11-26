import { readFileSync } from 'node:fs';
import { createNewModel } from './newModel.ts';
import type { Model } from './types.ts';

/** Test helper: a new model built from the default YAML files on disk. */
export function defaultModel(): Model {
  const read = (f: string) => readFileSync(new URL(`../defaults/${f}`, import.meta.url), 'utf8');
  return createNewModel('Test', { tableTypes: read('table-types.yaml'), glossary: read('glossary.yaml') });
}
