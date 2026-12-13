import { invoke } from '@tauri-apps/api/core';
import { backendMethod } from '../backend/errors';
import type { Backend } from '../backend/interface';

export const desktop: Backend = {
  getEditorData: backendMethod(() => invoke('get_editor_data')),
  openSave: backendMethod(() => invoke('open_save')),
  getSlot: backendMethod((id) => invoke('get_slot', { id })),
  applyEdits: backendMethod((revision, id, edits) =>
    invoke('apply_edits', { revision, id, edits }),
  ),
  save: backendMethod((options) => invoke('save', { options })),
  exportZip: backendMethod((options, recovery, extras) =>
    invoke('export_zip', { options, recovery, extras }),
  ),
  closeSave: backendMethod(() => invoke('close_save')),
};
