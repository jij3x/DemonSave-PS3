import { expect, it } from 'vitest';
import { save } from '../../src/web/save';
import type { Editor } from '../../src/web/wasm';

const options = { profile: 55, revision: 0, account: null, encrypted: false };

// Simulate competing edits at specific points without timing a real disk write.
function transaction(phase: 'prepare' | 'write' | 'commit' | 'placeholder' | 'failure') {
  const before = new Map([
    ['profile', 42],
    ['normal', 1],
    ['deleted', 2],
    ['gone', 3],
  ]);
  const after = new Map([
    ['profile', 55],
    ['normal', 4],
    ['added', 5],
    ['gone', 6],
  ]);
  const disk = new Map(before);
  const editor = {
    bytes({ name, original }: { name: string; original: boolean }) {
      return Uint8Array.of((original ? before : after).get(name)!);
    },
    json({ kind }: { kind: string }) {
      if (kind === 'begin') return [100, 500];
      if (kind === 'prepare') {
        if (phase === 'prepare') disk.set('profile', 33);
        return [...new Set([...before.keys(), ...after.keys()])].map((name) => ({
          name,
          before: before.has(name),
          after: after.has(name),
        }));
      }
      if (kind === 'commit') {
        if (phase === 'commit') {
          for (const name of ['profile', 'added', 'deleted']) disk.set(name, 33);
          disk.delete('gone');
        }
        throw Error('Verification failed');
      }
    },
  } as unknown as Editor;
  const dir = {
    name: 'test',
    async *values() {
      for (const name of disk.keys()) yield this.getFileHandle(name);
    },
    removeEntry(name: string) {
      disk.delete(name);
    },
    getFileHandle(name: string, opts?: { create: boolean }) {
      if (!disk.has(name)) {
        if (!opts?.create) throw new DOMException('Missing file', 'NotFoundError');
        disk.set(name, -1);
      }
      return {
        kind: 'file',
        getFile() {
          const value = disk.get(name)!;
          const bytes = value === -1 ? new Uint8Array() : Uint8Array.of(value);
          return { name, size: bytes.length, arrayBuffer: () => bytes.buffer };
        },
        createWritable() {
          if (phase === 'placeholder' && name === 'added') throw Error('Disk full');
          let pending = 0;
          return {
            write(bytes: Uint8Array) {
              pending = bytes[0]!;
              if (phase === 'write' && name === 'profile') disk.set(name, 33);
            },
            close() {
              disk.set(name, pending);
            },
            abort: async () => {},
          };
        },
      };
    },
  };
  return {
    disk,
    before,
    run: () => save(editor, dir as unknown as FileSystemDirectoryHandle, options),
  };
}

it.each(['prepare', 'write'] as const)(
  'stops before publishing over a concurrent %s change',
  async (phase) => {
    const { disk, run } = transaction(phase);
    await expect(run()).rejects.toThrow('profile');
    expect(disk.get('profile')).toBe(33);
  },
);

it('preserves other writers on rollback for replacements, creates and deletions', async () => {
  const { disk, run } = transaction('commit');
  await expect(run()).rejects.toThrow(/manual recovery.*added.*gone.*deleted.*profile/);
  expect(Object.fromEntries(disk)).toEqual({ normal: 1, profile: 33, added: 33, deleted: 33 });
});

it.each(['placeholder', 'failure'] as const)('undoes our changes on a %s error', async (phase) => {
  const { disk, before, run } = transaction(phase);
  await expect(run()).rejects.toThrow(phase === 'failure' ? 'Verification failed' : 'Disk full');
  expect(disk).toEqual(before);
});
