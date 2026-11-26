// Writes the example banking model into ./example-model (one YAML file per object).
// Usage: npm run example-model [-- <target-folder>]
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createExampleModel, createLargeExample } from '../src/core/example.ts';
import { validateModel } from '../src/core/validate.ts';
import { serializeModel } from '../src/core/yamlio.ts';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const read = (f: string) => readFileSync(new URL(`../src/defaults/${f}`, import.meta.url), 'utf8');
const target = process.argv[2] ?? 'example-model';

const defaults = { tableTypes: read('table-types.yaml'), glossary: read('glossary.yaml') };
// `large` as the second argument writes the example four times (104 tables), to try out a model of a real size.
const model = process.argv[3] === 'large' ? createLargeExample(defaults) : createExampleModel(defaults);
const errors = validateModel(model).filter((i) => i.level === 'error');
if (errors.length) {
  console.error(errors);
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
for (const [path, content] of Object.entries(serializeModel(model, pkg.version))) {
  const file = join(target, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}
console.log(`Ukázkový model zapsán do ${target}/ (${model.tables.length} tabulek).`);
