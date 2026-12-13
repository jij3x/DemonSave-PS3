import { useState } from 'react';
import type { LandingProps } from '../App';
import { BackendError } from '../backend/errors';
import { openFiles } from './browser';

async function readFolder(entry: FileSystemDirectoryEntry) {
  const reader = entry.createReader();
  const files: File[] = [];
  while (true) {
    const entries = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (!entries.length) return openFiles(files, entry.name);
    for (const child of entries) {
      if (!child.isFile) continue;
      const file = await new Promise<File>((resolve, reject) =>
        (child as FileSystemFileEntry).file(resolve, reject),
      );
      files.push(file);
    }
  }
}

// Browsers without writable directory handles can still open a dropped folder
// or a set of files. Copy the entries while the drop event can access them.
export function DropZone({ busy, open }: LandingProps) {
  const [active, setActive] = useState(false);
  return (
    <div
      className={'landing-dropzone' + (active ? ' drag-active' : '')}
      onDragOver={(event) => {
        event.preventDefault();
        setActive(!busy);
      }}
      onDragLeave={() => setActive(false)}
      onDrop={(event) => {
        event.preventDefault();
        setActive(false);
        if (busy) return;
        const items = Array.from(event.dataTransfer.items).filter((item) => item.kind === 'file');
        const dir = items
          .map((item) => item.webkitGetAsEntry?.())
          .find((entry) => entry?.isDirectory);
        const files = Array.from(event.dataTransfer.files);
        open(async () => {
          if (dir) {
            if (items.length !== 1)
              throw new BackendError('invalidRequest', 'Drop one save folder at a time.');
            return readFolder(dir as FileSystemDirectoryEntry);
          }
          return openFiles(files, 'des_save');
        });
      }}
    >
      <div className="landing-icon">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 7v10a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H12L10 6H4a1 1 0 0 0-1 1z" />
        </svg>
      </div>
      <h2>Drag and drop your PS3 save folder here</h2>
      <p className="landing-hint">Drop the folder containing PARAM.SFO and USER.DAT files.</p>
      <p className="landing-hint landing-hint-sub">
        Example: BLES01389SAVE, BLES01390SAVE, BLUS30443SAVE, etc.
      </p>
      <button id="btnOpen" disabled={busy} onClick={() => open()}>
        Open
      </button>
    </div>
  );
}
