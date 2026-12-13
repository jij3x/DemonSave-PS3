import { BackendError } from '../backend/errors';
import type { Request, View } from '../backend/generated';
import type { Editor } from './wasm';

export type Source = FileSystemDirectoryHandle | { files: File[]; folder: string };

export async function snapshot(editor: Editor, source: Source, verify?: 'original' | 'pending') {
  const [maxFile, maxTotal] = editor.json<[number, number]>({ kind: 'begin', verify });
  let size = 0;
  async function stage(file: File) {
    size += file.size;
    if (file.size > maxFile || size > maxTotal) {
      throw new BackendError('invalidSave', 'Save exceeds 16 MiB per file or 64 MiB total');
    }
    editor.json({ kind: 'file', name: file.name }, new Uint8Array(await file.arrayBuffer()));
  }
  if ('files' in source) {
    for (const file of source.files) await stage(file);
    return source.folder;
  }
  for await (const handle of source.values()) {
    if (handle.kind === 'file') await stage(await (handle as FileSystemFileHandle).getFile());
  }
  return source.name;
}

// The PFD format fits fewer than 128 entries, each using 16 random bytes,
// plus 36 header bytes. Rust consumes only what it needs and rejects short input.
export function entropy(options: Request) {
  return options.encrypted ? crypto.getRandomValues(new Uint8Array(4096)) : undefined;
}

type Change = { name: string; before: boolean; after: boolean };
type Touched = { change: Change; placeholder?: boolean };

export async function save(editor: Editor, dir: FileSystemDirectoryHandle, options: Request) {
  const touched: Touched[] = [];

  // Only a missing file counts as absent. Permission failures and directories
  // must stop a save or rollback without attempting a replacement.
  async function checkedFile(change: Change, original: boolean, placeholder = false) {
    const { name } = change;
    const expected = placeholder || (original ? change.before : change.after);
    let handle: FileSystemFileHandle;
    try {
      handle = await dir.getFileHandle(name);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotFoundError') {
        if (!expected) return undefined;
        throw new BackendError(
          'conflict',
          `Folder changed on disk. Missing ${name}. Reopen before saving.`,
        );
      }
      throw e;
    }
    if (expected) {
      const file = await handle.getFile();
      const bytes = placeholder ? new Uint8Array() : editor.bytes({ kind: 'read', name, original });
      if (file.size === bytes.length) {
        const current = new Uint8Array(await file.arrayBuffer());
        if (current.every((v, i) => v === bytes[i])) return handle;
      }
    }
    throw new BackendError(
      'conflict',
      `Folder changed on disk. Conflict in ${name}. Reopen before saving.`,
    );
  }

  async function write(entry: Touched, rollback: boolean) {
    const { change } = entry;
    const { name, before, after } = change;
    let handle = await checkedFile(change, !rollback, entry.placeholder);
    if (!(rollback ? before : after)) {
      await dir.removeEntry(name);
      return;
    }
    const creating = !handle;
    if (!handle) {
      handle = await dir.getFileHandle(name, { create: true });
      // A failed first write may leave an empty file. Only remove it if still empty.
      if (!rollback) {
        entry.placeholder = true;
        touched.push(entry);
      }
    }
    const stream = await handle.createWritable({
      mode: 'exclusive',
    } as FileSystemCreateWritableOptions);
    try {
      await stream.write(editor.bytes({ kind: 'read', name, original: rollback }));
      // Closing publishes the stream. Recheck after the potentially slow write.
      await checkedFile(change, !rollback, creating);
      await stream.close();
      entry.placeholder = false;
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
  }

  try {
    await snapshot(editor, dir, 'original');
    const changes = editor.json<Change[]>({ kind: 'prepare', options }, entropy(options));
    for (const change of changes) {
      const entry = { change };
      await write(entry, false);
      if (change.before) touched.push(entry);
    }
    await snapshot(editor, dir, 'pending');
    return editor.json<View>({ kind: 'commit' });
  } catch (error) {
    const failed: string[] = [];
    for (const entry of touched.reverse()) {
      try {
        await write(entry, true);
      } catch {
        failed.push(entry.change.name);
      }
    }
    if (failed.length) {
      throw new BackendError(
        'recoveryRequired',
        'Save failed. Conflicting or inaccessible files were left for manual recovery. Check ' +
          failed.join(', ') +
          ' before reopening.',
      );
    }
    throw error;
  }
}
