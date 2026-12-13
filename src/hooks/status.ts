import type { BackendError } from '../backend/errors';
import type { View } from '../backend/generated';

export type Status = string | BackendError;

export function failedSlots(v: View) {
  return Object.entries(v.failed)
    .map(([n, error]) => 'Slot ' + n + ': ' + error)
    .join('\n');
}
export function loaded(v: View) {
  const names = v.slots.map((s) => 'slot ' + s.id).join(', ');
  const suffix = v.warnings.length
    ? 'Overwrite blocked. ' + v.warnings.join(' · ')
    : failedSlots(v) || 'Switch between characters using the dropdown.';
  return (
    'Loaded ' +
    v.slots.length +
    ' slot(s) (' +
    names +
    ') — ' +
    (v.encrypted ? 'encrypted' : 'unencrypted') +
    '. ' +
    suffix
  );
}
