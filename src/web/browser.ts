import { BackendError, backendMethod } from '../backend/errors';
import type { Backend } from '../backend/interface';
import type { EditorError, View } from '../backend/generated';
import type { Action } from './worker';

type Directory = FileSystemDirectoryHandle & {
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
};
declare global {
  interface Window {
    showDirectoryPicker?: () => Promise<Directory>;
  }
}

// One document and one outstanding command, including during Open when the UI
// asks for the catalog and the save together. Keep pickers on the user gesture.
let worker: Worker | undefined;
let queue = Promise.resolve();
function call<T>(action: Action): Promise<T> {
  const result = queue.then(
    () =>
      new Promise<T>((resolve, reject) => {
        worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }: MessageEvent<{ result: T } | { error: EditorError }>) => {
          if ('error' in data) reject(BackendError.from(data.error));
          else resolve(data.result);
        };
        worker.onerror = () => {
          worker?.terminate();
          worker = undefined;
          reject(
            new BackendError(
              'internal',
              'The browser editor stopped. Reopen the save and try again.',
            ),
          );
        };
        worker.postMessage(action);
      }),
  );
  queue = result.then(
    () => {},
    () => {},
  );
  return result.catch((reason) => {
    throw BackendError.from(reason);
  });
}

function chooseFiles(): Promise<File[] | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    if (!('webkitdirectory' in input)) {
      reject(
        new BackendError(
          'invalidRequest',
          'This browser cannot open folders. Try a current desktop browser.',
        ),
      );
      return;
    }
    input.type = 'file';
    input.multiple = input.webkitdirectory = true;
    input.oncancel = () => resolve(null);
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}

let directory: Directory | undefined;
let folder: string;

export async function openFiles(files: File[], name: string) {
  const view = await call<View>({ kind: 'open', source: { files, folder: name } });
  directory = undefined;
  folder = view.folder;
  return view;
}

export const browser: Backend = {
  get canOverwrite() {
    return !!directory;
  },
  getEditorData: () => call({ kind: 'catalog' }),
  openSave: backendMethod(async () => {
    let selected: Directory | undefined;
    if (window.showDirectoryPicker) {
      try {
        selected = await window.showDirectoryPicker();
      } catch (error) {
        if (!(error instanceof DOMException)) throw error;
        if (error.name === 'AbortError') return null;
        if (error.name !== 'SecurityError') throw error;
      }
    }
    if (!selected) {
      const files = await chooseFiles();
      if (!files) return null;
      return openFiles(
        files.filter((file) => file.webkitRelativePath.split('/').length === 2),
        files[0]?.webkitRelativePath.split('/')[0] ?? '',
      );
    }
    const view = await call<View>({ kind: 'open', source: selected });
    directory = selected;
    folder = view.folder;
    return view;
  }),
  getSlot: (id) => call({ kind: 'slot', id }),
  applyEdits: (revision, id, edits) => call({ kind: 'apply', revision, id, edits }),
  save: backendMethod(async (options) => {
    if (!directory || (await directory.requestPermission({ mode: 'readwrite' })) !== 'granted') {
      throw new BackendError(
        'permissionDenied',
        'Folder write permission denied. Use Export to download a ZIP.',
      );
    }
    return call<View>({ kind: 'save', directory, options });
  }),
  exportZip: backendMethod(async (options, recovery, extras) => {
    // The native save picker can create or clear a target before validation.
    // Finish the archive first and hand the complete ZIP to the download manager.
    const name = (folder || 'des_save') + '.zip';
    const blob = await call<Blob>({ kind: 'zip', options, recovery, extras });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    return true;
  }),
  async closeSave() {
    // Serialize disposal with the other commands. Terminating the worker
    // releases the WebAssembly instance and its high-water memory allocation.
    queue = queue.then(() => {
      worker?.terminate();
      worker = undefined;
      directory = undefined;
      folder = '';
    });
    await queue;
  },
};
