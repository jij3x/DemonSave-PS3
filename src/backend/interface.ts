import type { Catalog, Edit, View, Slot, SlotUpdate, Request } from './generated';

/** Operations reject with a BackendError. Picker cancellation is a normal null/false result. */
export interface Backend {
  readonly canOverwrite?: boolean;
  getEditorData(): Promise<Catalog>;
  openSave(): Promise<View | null>;
  getSlot(id: number): Promise<Slot>;
  /** The other slots keep their identities until the next Open or Save. */
  applyEdits(revision: number, id: number, edits: Edit[]): Promise<SlotUpdate>;
  save(options: Request): Promise<View>;
  exportZip(options: Request, recovery: boolean, extras: string[]): Promise<boolean>;
  closeSave(): Promise<void>;
}
