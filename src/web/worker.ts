import { BackendError } from '../backend/errors';
import type { Edit, Request, View } from '../backend/generated';
import { loadEditor, type Editor } from './wasm';

import { entropy, save, snapshot, type Source } from './save';

export type Action =
  | { kind: 'catalog' }
  | { kind: 'open'; source: Source }
  | { kind: 'slot'; id: number }
  | { kind: 'apply'; revision: number; id: number; edits: Edit[] }
  | { kind: 'save'; directory: FileSystemDirectoryHandle; options: Request }
  | { kind: 'zip'; options: Request; recovery: boolean; extras: string[] };

async function run(editor: Editor, action: Action) {
  switch (action.kind) {
    case 'open': {
      const folder = await snapshot(editor, action.source);
      return editor.json<View>({ kind: 'open', folder });
    }
    case 'save':
      // Serialize saves across tabs of this origin when Web Locks is available.
      return navigator.locks
        ? navigator.locks.request('demonsave-save', () =>
            save(editor, action.directory, action.options),
          )
        : save(editor, action.directory, action.options);
    case 'zip':
      return new Blob([editor.bytes(action, entropy(action.options))], { type: 'application/zip' });
    default:
      return editor.json(action);
  }
}

const ready = loadEditor();
self.onmessage = async ({ data }: MessageEvent<Action>) => {
  try {
    const result = await run(await ready, data);
    self.postMessage({ result });
  } catch (error) {
    if (data.kind === 'open' || data.kind === 'save') {
      await ready.then((editor) => editor.json({ kind: 'cancel' })).catch(() => {});
    }
    self.postMessage({ error: BackendError.from(error).toJSON() });
  }
};
