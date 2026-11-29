import { orderMappings, physicalType, qualifiedName, PARAM_PLACEHOLDERS } from './sqlgen.ts';
import { oneLine } from './safe.ts';
import type { LoadPattern, Mapping, Model, SqlDialect } from './types.ts';
import { fileNameFor } from './yamlio.ts';

/**
 * Load plan: the order the mappings run in, what each of them waits for and which of them may run
 * side by side. It is what a scheduler needs, so it is also written as a job definition
 * (a JSON plan and an Airflow DAG) next to the generated load SQL.
 */

export interface PlanStep {
  /** 1-based position in the load order; the number in the name of the load file. */
  order: number;
  /** Steps of one stage do not depend on each other and may run in parallel; stage 1 runs first. */
  stage: number;
  mapping: string;
  /** Code of the target table. */
  target: string;
  /** Target with its schema, as in the generated SQL. */
  targetName: string;
  pattern: LoadPattern;
  /** Name of the load file in `generated/<dialect>/load/`. */
  file: string;
  /** Ids of the mappings that have to finish first (they load the sources of this one). */
  dependsOn: string[];
  /** Sources no mapping loads: staging loaded from outside, or tables that are not in the model. */
  externalSources: string[];
}

export interface PlanCycle {
  /** The mapping that should run before `before`, but runs after it because they depend on each other. */
  mapping: string;
  before: string;
}

export interface LoadPlan {
  steps: PlanStep[];
  stages: number;
  /** Dependencies that had to be ignored to get an order at all. */
  cycles: PlanCycle[];
}

/** Name of the load file of the mapping at the given position (01_…, 02_…). */
export function loadFileName(mapping: Mapping, index: number, count: number): string {
  return `${String(index + 1).padStart(Math.max(2, String(count).length), '0')}_${fileNameFor(mapping.id, 'sql')}`;
}

export function loadPlan(model: Model): LoadPlan {
  const ordered = orderMappings(model);
  const position = new Map(ordered.map((m, i) => [m, i]));
  const loaders = new Map<string, Mapping[]>();
  for (const m of ordered) loaders.set(m.target, [...(loaders.get(m.target) ?? []), m]);

  const steps: PlanStep[] = [];
  const cycles: PlanCycle[] = [];
  const stageOf = new Map<Mapping, number>();
  ordered.forEach((m, i) => {
    const sources = [...new Set(m.sources.map((s) => s.table).filter((t) => t && t !== m.target))];
    const before: Mapping[] = [];
    for (const source of sources) {
      for (const loader of loaders.get(source) ?? []) {
        if (position.get(loader)! < i) before.push(loader);
        else cycles.push({ mapping: loader.id, before: m.id });
      }
    }
    const stage = Math.max(0, ...before.map((b) => stageOf.get(b)!)) + 1;
    stageOf.set(m, stage);
    const target = model.tables.find((t) => t.code === m.target);
    steps.push({
      order: i + 1,
      stage,
      mapping: m.id,
      target: m.target,
      targetName: target ? qualifiedName(target, model) : m.target,
      pattern: m.pattern,
      file: loadFileName(m, i, ordered.length),
      dependsOn: [...new Set(before.map((b) => b.id))],
      externalSources: sources.filter((s) => !loaders.has(s)),
    });
  });
  // Stage by stage, so that the numbers of the load files read as the plan; within a stage the layer order stays.
  steps.sort((a, b) => a.stage - b.stage || a.order - b.order);
  steps.forEach((s, i) => {
    s.order = i + 1;
    s.file = loadFileName(ordered.find((m) => m.id === s.mapping)!, i, steps.length);
  });
  return { steps, stages: Math.max(0, ...steps.map((s) => s.stage)), cycles };
}

/** The plan without the given mappings (e.g. those whose SQL cannot be generated) and without dependencies on them. */
export function withoutSteps(plan: LoadPlan, skip: (step: PlanStep) => boolean): LoadPlan {
  const gone = new Set(plan.steps.filter(skip).map((s) => s.mapping));
  return { ...plan, steps: plan.steps.filter((s) => !gone.has(s.mapping)).map((s) => ({ ...s, dependsOn: s.dependsOn.filter((d) => !gone.has(d)) })) };
}

/** Machine-readable plan for any scheduler: paths are relative to `generated/<dialect>/`. */
export function loadPlanJson(plan: LoadPlan, model: Model, dialect: SqlDialect): string {
  return (
    JSON.stringify(
      {
        model: model.manifest.name,
        dialect,
        parameters: [
          { placeholder: PARAM_PLACEHOLDERS.batchId, meaning: 'SQL expression with the id of the batch (a number)' },
          { placeholder: PARAM_PLACEHOLDERS.loadTs, meaning: 'SQL expression of type timestamp with the load time of the batch' },
        ],
        steps: plan.steps.map((s) => ({
          order: s.order,
          stage: s.stage,
          mapping: s.mapping,
          target: s.targetName,
          pattern: s.pattern,
          file: `load/${s.file}`,
          depends_on: s.dependsOn,
          external_sources: s.externalSources,
        })),
      },
      null,
      2,
    ) + '\n'
  );
}

const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'dwh';

/** A timestamp value written as text `YYYY-MM-DD HH:MM:SS`, as an SQL expression of the dialect. */
function timestampExpression(dialect: SqlDialect, text: string): string {
  return dialect === 'mssql' ? `CAST('${text}' AS ${physicalType(dialect, 'timestamp')})` : `TIMESTAMP '${text}'`;
}

const pyString = (text: string) => JSON.stringify(text).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/**
 * Airflow DAG running the load files in the order of the plan. The run parameters of the SQL are
 * filled from the start of the DAG run, so every task of a run uses the same batch and load time.
 */
export function airflowDag(plan: LoadPlan, model: Model, dialect: SqlDialect): string {
  const id = `${slug(model.manifest.name)}_load`;
  const lines = [
    // The name is inside a docstring: no quote can close it, no backslash can escape what follows.
    `"""Load of the model ${oneLine(model.manifest.name).replace(/["\\]/g, "'")} (${dialect}).`,
    '',
    'Generated by DWH Studio from the mappings of the model; do not edit, generate it again.',
    'The file expects the generated load SQL in ../load/ (the layout of generated/<dialect>/).',
    'Set CONN_ID to the Airflow connection of the data warehouse and the schedule of the DAG.',
    '"""',
    'from datetime import datetime',
    'from pathlib import Path',
    '',
    'from airflow import DAG',
    'from airflow.providers.common.sql.operators.sql import SQLExecuteQueryOperator',
    '',
    'CONN_ID = "dwh"',
    'SQL_DIR = Path(__file__).resolve().parent.parent / "load"',
    '',
    '# Run parameters of the generated SQL: the same batch id and load time for all tasks of a DAG run.',
    'PARAMS = {',
    `    ${pyString(PARAM_PLACEHOLDERS.batchId)}: "{{ dag_run.start_date.strftime('%Y%m%d%H%M%S') }}",`,
    `    ${pyString(PARAM_PLACEHOLDERS.loadTs)}: ${pyString(timestampExpression(dialect, "{{ dag_run.start_date.strftime('%Y-%m-%d %H:%M:%S') }}"))},`,
    '}',
    '',
    '# (task id, load file, ids of the tasks that have to finish first)',
    'STEPS = [',
    ...plan.steps.map((s) => `    (${pyString(s.mapping)}, ${pyString(s.file)}, [${s.dependsOn.map(pyString).join(', ')}]),  # stage ${s.stage}: ${oneLine(s.targetName)}`),
    ']',
    '',
    '',
    'def load_sql(file_name: str) -> str:',
    '    sql = (SQL_DIR / file_name).read_text(encoding="utf-8")',
    '    for placeholder, value in PARAMS.items():',
    '        sql = sql.replace(placeholder, value)',
    '    return sql',
    '',
    '',
    `with DAG(dag_id=${pyString(id)}, start_date=datetime(2024, 1, 1), schedule=None, catchup=False, tags=["dwh-studio"]) as dag:`,
    '    tasks = {}',
    '    for task_id, file_name, depends_on in STEPS:',
    '        tasks[task_id] = SQLExecuteQueryOperator(task_id=task_id, conn_id=CONN_ID, sql=load_sql(file_name), split_statements=True)',
    '        for upstream in depends_on:',
    '            tasks[upstream] >> tasks[task_id]',
    '',
  ];
  return lines.join('\n');
}
