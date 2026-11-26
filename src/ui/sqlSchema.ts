import { schemaOf } from '../core/layers.ts';
import type { Model } from '../core/types.ts';
import type { SqlSchema } from './SqlEditor.tsx';

/** Completion schema for the SQL editor: every model table by code and by schema-qualified name. */
export function modelSqlSchema(model: Pick<Model, 'tables' | 'standards' | 'manifest'>): SqlSchema {
  const result: SqlSchema = {};
  for (const t of model.tables) {
    const cols = t.columns.map((c) => c.code);
    result[t.code] = cols;
    const schema = schemaOf(t, model);
    if (schema) result[`${schema}.${t.code}`] = cols;
  }
  return result;
}
