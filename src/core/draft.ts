import { loadModel, serializeModel, type FileMap, type ModelStorage } from './yamlio.ts';
import type { Model } from './types.ts';

/**
 * Safety copy of unsaved work. While the model has unsaved changes, its files are kept in the
 * browser's storage; after a crash or a closed tab the copy is offered when the model is opened again.
 */

export interface Draft {
  /** Name of the model the draft belongs to. */
  model: string;
  /** When the draft was written (ISO). */
  savedAt: string;
  /** Fingerprint of the files in the folder the draft was based on. */
  base: string;
  /** Files of the model as they would be saved. */
  files: FileMap;
}

/** Key of the draft of a model opened from a storage: the folder name and the model name. */
export function draftKey(storageLabel: string, modelName: string): string {
  return `draft:${storageLabel}:${modelName}`;
}

/** Short fingerprint of a set of files (not cryptographic; only to notice that the folder changed). */
export function fingerprint(files: FileMap): string {
  let hash = 5381;
  for (const path of Object.keys(files).sort()) {
    const text = `${path}\u0000${files[path]}\u0001`;
    for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

export function makeDraft(model: Model, snapshot: FileMap, now = new Date()): Draft {
  return { model: model.manifest.name, savedAt: now.toISOString(), base: fingerprint(snapshot), files: serializeModel(model, model.manifest.savedWith) };
}

/** Reads a stored draft; anything malformed is treated as no draft. */
export function parseDraft(text: string | null): Draft | undefined {
  if (!text) return undefined;
  try {
    const d = JSON.parse(text) as Partial<Draft>;
    if (typeof d.model !== 'string' || typeof d.savedAt !== 'string' || typeof d.base !== 'string' || !d.files || typeof d.files !== 'object') return undefined;
    return d as Draft;
  } catch {
    return undefined;
  }
}

/** A draft is worth offering when it differs from what is in the folder now. */
export function draftDiffers(draft: Draft, snapshot: FileMap): boolean {
  const paths = new Set([...Object.keys(draft.files), ...Object.keys(snapshot)]);
  // The manifest's "saved with" stamp is not a change the user made.
  const clean = (text: string | undefined) => text?.replace(/^saved_with: .*\n/m, '');
  return [...paths].some((p) => clean(draft.files[p]) !== clean(snapshot[p]));
}

/** True when the folder still holds the files the draft was made from. */
export const draftIsCurrent = (draft: Draft, snapshot: FileMap) => draft.base === fingerprint(snapshot);

/** A read-only storage over a set of files, to load a model from a draft. */
function fileStorage(files: FileMap): ModelStorage {
  return {
    label: 'draft',
    read: async (path) => files[path],
    write: async () => {},
    remove: async () => {},
    list: async (dir, pattern = /\.ya?ml$/i) =>
      Object.keys(files)
        .filter((p) => p.startsWith(`${dir}/`) && !p.slice(dir.length + 1).includes('/') && pattern.test(p))
        .map((p) => p.slice(dir.length + 1))
        .sort(),
  };
}

/** The model stored in a draft. */
export async function modelFromDraft(draft: Draft): Promise<Model> {
  return (await loadModel(fileStorage(draft.files))).model;
}
