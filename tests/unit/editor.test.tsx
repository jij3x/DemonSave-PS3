import { afterEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent as fire,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { App } from '../../src/App';
import { BackendError } from '../../src/backend/errors';
import { useEditQueue } from '../../src/hooks/useEditQueue';
import { Input, Tabs } from '../../src/components/Controls';
import sample from '../fixtures/sample.json';
import type { Backend } from '../../src/backend/interface';
import type { View, Edit, Catalog } from '../../src/backend/generated';
import { desktop } from '../../src/desktop/tauri';
import { invoke } from '@tauri-apps/api/core';
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
afterEach(cleanup);
const click = (name: string) => fire.click(screen.getByText(name));
const input = (s: string) => screen.getByLabelText(s, { exact: true });
function fill(el: HTMLElement, value: string) {
  fire.change(el, { target: { value } });
  fire.blur(el);
}
function backend(): Backend {
  let v: View = structuredClone(sample.view);
  return {
    getEditorData: vi.fn(async () => sample.catalog as unknown as Catalog),
    getSlot: vi.fn(async () => v.slots[0]!),
    openSave: vi.fn(async () => v),
    applyEdits: vi.fn(async (rev: number, id: number, edits: Edit[]) => {
      v = structuredClone(v);
      v.revision = rev + 1;
      const slot = v.slots.find((s) => s.id === id)!;
      slot.dirty = true;
      const c = slot.character;
      for (const a of edits) {
        if (a.kind === 'field') c.fields[a.name] = a.value;
        if (a.kind === 'row') {
          const row = a.key === '@added' ? c.rows.at(-1) : c.rows.find((r) => r.key === a.key);
          Object.assign(row!, { [a.field]: a.value });
        }
        if (a.kind === 'delete') {
          const r = c.rows.find((r) => r.key === a.key)!;
          r.deleted = !r.deleted;
        }
        if (a.kind === 'add') c.rows.push({ ...c.rows[0]!, ...a, key: 'new', added: true });
      }
      return { revision: v.revision, slot };
    }),
    save: vi.fn(async (opts) => ({
      ...v,
      ...opts,
      slots: v.slots.map((s) => ({ ...s, dirty: false })),
    })),
    exportZip: vi.fn(async () => true),
    closeSave: vi.fn(async () => {}),
  };
}
async function start(api = backend()) {
  render(<App api={api} />);
  click('Open');
  await screen.findByText('Close');
  return api;
}
it('translates each desktop command', async () => {
  vi.mocked(invoke).mockClear();
  const opts = { account: null, encrypted: false, profile: 1, revision: 0 };
  await desktop.openSave();
  await desktop.getEditorData();
  await desktop.getSlot(2);
  await desktop.applyEdits(0, 2, []);
  await desktop.save(opts);
  await desktop.exportZip(opts, false, []);
  await desktop.closeSave();
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ['open_save'],
    ['get_editor_data'],
    ['get_slot', { id: 2 }],
    ['apply_edits', { revision: 0, id: 2, edits: [] }],
    ['save', { options: opts }],
    ['export_zip', { options: opts, recovery: false, extras: [] }],
    ['close_save'],
  ]);
});

it('retains native error codes and distinguishes browser permission and IO errors', async () => {
  const failure = { operation: 'Saving', code: 'conflict', message: 'Changed on disk' };
  vi.mocked(invoke).mockRejectedValueOnce(failure);
  await expect(desktop.save(sample.view)).rejects.toMatchObject(failure);
  expect(BackendError.from(new DOMException('Denied', 'NotAllowedError')).toJSON()).toEqual({
    code: 'permissionDenied',
    message: 'Denied',
  });
  expect(BackendError.from(new DOMException('Full', 'QuotaExceededError')).code).toBe('io');
});

it('merges only the edited slot and rejects an out-of-sequence reply', async () => {
  const api = backend();
  const notify = vi.fn();
  const { result } = renderHook(() => useEditQueue(api, 0, notify));
  const original = (await api.openSave())!;
  act(() => result.current.replace(original));
  const edit: Edit = { kind: 'field', name: 'name', value: 'First' };
  await act(async () => {
    expect(await result.current.edit(edit)).toBe(true);
  });
  const accepted = result.current.view!;
  expect(accepted.revision).toBe(1);
  expect(accepted.slots[0]).not.toBe(original.slots[0]);
  for (const [i, slot] of original.slots.entries()) {
    if (i !== 0) expect(accepted.slots[i]).toBe(slot);
  }
  for (const reply of [
    { revision: 1, slot: original.slots[0]! },
    { revision: 2, slot: original.slots[1]! },
  ]) {
    vi.mocked(api.applyEdits).mockResolvedValueOnce(reply);
    await act(async () => {
      expect(await result.current.edit(edit)).toBe(false);
    });
    await expect(result.current.flush()).rejects.toMatchObject({ code: 'staleRevision' });
    expect(result.current.view).toBe(accepted);
  }
});

it('drains queued edits before saving and ignores a concurrent native close', async () => {
  const api = await start();
  const apply = api.applyEdits;
  let resume!: () => void;
  const delay = new Promise<void>((resolve) => {
    resume = resolve;
  });
  api.applyEdits = vi.fn(async (...args: Parameters<Backend['applyEdits']>) => {
    await delay;
    return apply(...args);
  });
  fill(byId('name'), 'Pending');
  fill(byId('vit'), '18');
  click('Save');
  const quit = vi.fn();
  fire(window, new CustomEvent('close-editor', { detail: quit }));
  await waitFor(() => expect(api.applyEdits).toHaveBeenCalledTimes(1));
  expect(api.save).not.toHaveBeenCalled();
  resume();
  await screen.findByText('Save overwritten with un-encrypted files.');
  expect(api.applyEdits).toHaveBeenLastCalledWith(1, 1, [
    { kind: 'field', name: 'vit', value: 18 },
  ]);
  expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ revision: 2 }));
  expect(api.closeSave).not.toHaveBeenCalled();
  expect(quit).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});
const byId = (id: string) => document.getElementById(id)!;
const value = (id: string) => (byId(id) as HTMLInputElement).value;
const button = (name: string) => screen.getByRole('button', { name });
const tab = (name: string) => fire.click(screen.getByRole('tab', { name }));
const cell = (selector: string) => document.querySelector<HTMLElement>(selector)!;
it('preserves drafts across slots, warns before closing and resets on save', async () => {
  const api = await start();
  expect((byId('btnSave') as HTMLButtonElement).disabled).toBe(true);
  fill(byId('name'), 'Edited');
  await waitFor(() => expect(byId('slotSection').className).toBe('dirty'));
  fill(byId('saveSlot'), '1');
  await waitFor(() => expect(value('name')).toBe('TestChar2'));
  fill(byId('saveSlot'), '0');
  await waitFor(() => expect(value('name')).toBe('Edited'));
  click('Close');
  await screen.findByText('Cancel');
  fire.keyDown(button('Discard'), { key: 'Tab' });
  expect(document.activeElement).toBe(button('Cancel'));
  fire.keyDown(button('Cancel'), { key: 'Tab' });
  click('Cancel');
  fill(byId('profileNum'), '55');
  fill(byId('accountId'), 'a'.repeat(32));
  fire.click(byId('btnToggleEncrypt'));
  click('Export');
  await screen.findByText('ZIP exported.');
  expect(api.exportZip).toHaveBeenCalledWith(
    { profile: 55, account: 'a'.repeat(32), encrypted: true, revision: 1 },
    false,
    [],
  );
  click('Save');
  await screen.findByText('Save overwritten with encrypted files.');
  expect(byId('slotSection').className).toBe('');
  click('Close');
  await screen.findByText('Open');
});
it('handles failed slots and requires confirmation for recovery', async () => {
  const api = backend();
  vi.mocked(api.openSave).mockResolvedValue({
    ...sample.view,
    failed: { 4: 'broken' },
    warnings: ['unreadable'],
    account: null,
  });
  await start(api);
  expect((byId('accountId') as HTMLInputElement).disabled).toBe(true);
  expect(byId('saveSlot').getAttribute('data-tooltip')).toBe('Slot 4: broken');
  click('Export');
  fire.keyDown(within(screen.getByRole('dialog')).getByText('Cancel'), { key: 'Escape' });
  click('Export');
  fire.click(within(screen.getByRole('dialog')).getByText('Export'));
  await screen.findByText('ZIP exported.');
  expect(api.exportZip).toHaveBeenCalledWith(expect.anything(), true, []);
});
it('handles cancel, errors and window close', async () => {
  const api = backend();
  vi.mocked(api.openSave)
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce({ message: 'bad folder' });
  render(<App api={api} />);
  click('Open');
  await screen.findByText('Open cancelled.');
  click('Open');
  await screen.findByText('bad folder');
  click('Open');
  await screen.findByText('Close');
  fire(window, new CustomEvent('progress-editor', { detail: 'Reading' }));
  expect(screen.getByText('Reading…')).toBeTruthy();
  vi.mocked(api.applyEdits).mockRejectedValueOnce('bad name');
  fill(byId('name'), 'X');
  await screen.findByText('bad name');
  click('Export');
  await waitFor(() => expect((byId('btnClose') as HTMLButtonElement).disabled).toBe(false));
  expect(api.exportZip).not.toHaveBeenCalled();
  byId('name').focus();
  fire.change(byId('name'), { target: { value: 'Y' } });
  const quit = vi.fn();
  fire(window, new CustomEvent('close-editor', { detail: quit }));
  await screen.findByText('Discard');
  click('Discard');
  await waitFor(() => expect(quit).toHaveBeenCalled());
});
it('validates shared fields before saving or changing slots', async () => {
  const api = await start();
  fill(byId('accountId'), '123');
  fill(byId('saveSlot'), '1');
  await screen.findByText(/Validation failed/);
  expect(value('saveSlot')).toBe('0');
  fill(byId('accountId'), '');
  fill(byId('profileNum'), '256');
  click('Save');
  await screen.findByText(/Profile must/);
  expect(api.save).not.toHaveBeenCalled();
  fill(byId('profileNum'), '7');
  fire.click(byId('btnToggleEncrypt'));
  fire.click(byId('btnToggleEncrypt'));
  click('Save');
  await screen.findByText('Save overwritten with un-encrypted files.');
});
it('changes location, exclusive NPC states, world, appearance and stats through commands', async () => {
  const api = await start();
  fill(byId('gender'), '0');
  fill(byId('vit'), '15');
  fill(byId('hairR'), '0.62');
  tab('World');
  fire.click(byId('archSealed'));
  fill(byId('nexusTendency'), '0.5');
  fill(byId('thomas'), 'hostile');
  tab('Warp');
  fill(byId('warpLocation'), '1');
  fill(byId('xpos'), '22');
  fill(byId('world'), '6');
  await waitFor(() => expect(api.applyEdits).toHaveBeenCalledTimes(9));
  expect(api.applyEdits).toHaveBeenCalledWith(
    5,
    1,
    ['friendly', 'hostile', 'dead'].map((s) => ({
      kind: 'field',
      name: 'thomas.' + s,
      value: s === 'hostile',
    })),
  );
  expect(api.applyEdits).toHaveBeenCalledWith(6, 1, [{ kind: 'warp', index: 1 }]);
  await waitFor(() => expect(byId('worldName').textContent).toBe('Stonefang Tunnel'));
});
it('exercises semantic keyboard navigation and draft cancellation', () => {
  const set = vi.fn();
  render(
    <>
      <Tabs
        tabs={['One', 'Two'].map((id) => ({ label: id, id, dirty: false, panel: null }))}
        name="nav"
        id="nav"
        active="One"
        select={set}
      />
      <Input label="draft" value={4} change={set} draft={() => {}} />
    </>,
  );
  for (const key of ['Home', 'End', 'ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Q'])
    fire.keyDown(screen.getByText('One'), { key });
  expect(set).toHaveBeenCalledTimes(6);
  fire.change(input('draft'), { target: { value: '88' } });
  fire.keyDown(input('draft'), { key: 'Escape' });
  expect((input('draft') as HTMLInputElement).value).toBe('4');
  fire.keyDown(input('draft'), { key: 'Enter' });
});
it.each([
  ['Inventory', 'inv'],
  ["Thomas's Storage", 'dep'],
  ['Spells', 'spell'],
])('edits and restores %s rows', async (name, prefix) => {
  const api = await start();
  tab(name!);
  const table = prefix === 'spell' ? '#spellsTableBody' : '.' + prefix + '-table';
  const select = cell(table + ' .' + prefix + '-name');
  fire.mouseDown(select);
  fire.focus(select);
  const option = select.querySelector<HTMLOptionElement>('option:not([disabled])')!;
  fill(select, option.value);
  if (prefix === 'spell') {
    fill(cell('.spell-status'), '2');
    fill(byId('spellSlots'), '2');
  } else fill(cell(table + ' [aria-label=DUR]'), '24');
  fire.click(cell(table + ' .row-del'));
  await waitFor(() => expect(cell(table + ' .row-restore')).toBeTruthy());
  fire.click(cell(table + ' .row-restore'));
  await waitFor(() => expect(cell(table + ' .row-restore')).toBeFalsy());
  const add = prefix === 'spell' ? byId('addSpell') : cell('.' + prefix + '-add');
  fire.click(add);
  fire.click(add);
  expect(document.querySelectorAll(table + ' .row-added')).toHaveLength(1);
  fire.click(cell(table + ' .row-added .row-del'));
  fire.click(add);
  if (prefix === 'spell') fill(cell('.row-added .inv-spell-misc1'), '10');
  const picker = cell(table + ' .row-added select');
  fire.focus(picker);
  fill(picker, picker.querySelectorAll('option')[1]!.value);
  await waitFor(() =>
    expect(cell(table + ' .row-added select')?.querySelector('option[hidden]')).toBeNull(),
  );
  if (prefix === 'dep') {
    const path = cell('.row-added .dep-path');
    fire.focus(path);
    fill(path, '2');
    await waitFor(() =>
      expect((cell('.row-added .dep-level') as HTMLSelectElement).value).toBe('1'),
    );
    fire.focus(cell('.row-added .dep-level'));
    fill(cell('.row-added .dep-level'), '5');
    await waitFor(() =>
      expect((cell('.row-added .dep-item-id') as HTMLInputElement).value).toBe('10015'),
    );
  }
  if (prefix !== 'spell') {
    tab('Ore');
    const count = cell('.' + prefix + '-table[data-goods-type="9"] .' + prefix + '-count');
    fill(count, '400');
    await waitFor(() => expect((count as HTMLInputElement).value).toBe('99'));
    tab('Bow');
    expect(cell('.' + prefix + '-table[data-weapon-type="3"] tbody tr')).toBeFalsy();
  }
  expect(api.applyEdits).toHaveBeenCalled();
});
it('reports full storage before starting a row', async () => {
  const api = backend();
  vi.mocked(api.getEditorData).mockResolvedValue({
    ...sample.catalog,
    storage_limit: 4,
  } as unknown as Catalog);
  await start(api);
  tab("Thomas's Storage");
  fire.click(cell('.dep-add'));
  expect(screen.getByText('Storage Full')).toBeTruthy();
  click('OK');
});
it('shows contextual help and dismisses it on scroll, escape and pointer exit', async () => {
  await start();
  const node = byId('phantomTypeLabel');
  fire.mouseOver(node);
  await screen.findByRole('tooltip');
  fire.mouseOut(node);
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  fire.mouseOver(byId('status'));
  fire.keyDown(document, { key: 'Escape' });
  fire.mouseOver(node);
  fire.scroll(document);
});

it.each([false, true])(
  'submits a quick reversion while the first edit is pending (failure %s)',
  async (fail) => {
    const api = await start();
    const apply = api.applyEdits;
    let resume!: () => void;
    const wait = new Promise<void>((resolve) => {
      resume = resolve;
    });
    api.applyEdits = vi.fn(async (...args: Parameters<Backend['applyEdits']>) => {
      if (args[2][0]?.kind === 'field' && args[2][0].value === 'Changed') {
        await wait;
        if (fail) throw Error('first edit failed');
      }
      return apply(...args);
    });
    fill(byId('name'), 'Changed');
    await waitFor(() => expect(api.applyEdits).toHaveBeenCalledTimes(1));
    fill(byId('name'), 'TestChar1');
    resume();
    await waitFor(() => expect(api.applyEdits).toHaveBeenCalledTimes(2));
    expect(api.applyEdits).toHaveBeenLastCalledWith(fail ? 0 : 1, 1, [
      { kind: 'field', name: 'name', value: 'TestChar1' },
    ]);
    await waitFor(() => expect(value('name')).toBe('TestChar1'));
  },
);

it('clearing a numeric input restores its previous value and leaves edits untouched', async () => {
  const api = await start();
  for (const id of ['souls', 'profileNum', 'currHP']) {
    const original = value(id);
    fill(byId(id), '');
    expect(value(id)).toBe(original);
  }
  expect(api.applyEdits).not.toHaveBeenCalled();
  expect((byId('btnSave') as HTMLButtonElement).disabled).toBe(true);
});

it('keeps draft row fields and Warp selection while navigating, then clears them on slot change', async () => {
  await start();
  tab('Warp');
  fill(byId('warpLocation'), '1');
  tab('World');
  expect(byId('warpLocation')).toBeNull();
  tab('Warp');
  expect(value('warpLocation')).toBe('1');
  tab("Thomas's Storage");
  tab('Ore');
  fire.click(cell('.dep-add'));
  fill(cell('.row-added .dep-count'), '42');
  tab('Weapon');
  expect(cell('.row-added')).toBeNull();
  tab('Inventory');
  tab('Ore');
  expect(cell('.row-added')).toBeNull();
  tab("Thomas's Storage");
  tab('Ore');
  expect((cell('.row-added .dep-count') as HTMLInputElement).value).toBe('42');
  fill(byId('saveSlot'), '1');
  await waitFor(() => expect(value('saveSlot')).toBe('1'));
  expect(value('warpLocation')).toBe('');
  expect(cell('.dep-table[data-goods-type="9"]')).toBeTruthy();
  expect(cell('.row-added')).toBeNull();
});

it('merges slot replies without replacing earlier edits to another character', async () => {
  const api = await start();
  fill(byId('name'), 'First');
  fill(byId('saveSlot'), '1');
  await waitFor(() => expect(value('name')).toBe('TestChar2'));
  fill(byId('name'), 'Second');
  fill(byId('saveSlot'), '0');
  await waitFor(() => expect(value('name')).toBe('First'));
  expect(api.applyEdits).toHaveBeenLastCalledWith(1, 2, [
    { kind: 'field', name: 'name', value: 'Second' },
  ]);
  fill(byId('saveSlot'), '1');
  await waitFor(() => expect(value('name')).toBe('Second'));
});

it('keeps offscreen focus in both scroll directions and clamps elastic overscroll', async () => {
  const api = backend();
  const view: View = structuredClone(sample.view);
  const model = view.slots[0]!.character;
  const item = model.rows.find((r) => r.area === 'storage' && r.group === 1)!;
  model.rows = Array.from({ length: 500 }, (_, i) => ({ ...item, key: 'storage-' + i }));
  vi.mocked(api.openSave).mockResolvedValue(view);
  await start(api);
  tab("Thomas's Storage");
  const viewport = cell('.sub-tab-table-body');
  Object.defineProperty(viewport, 'clientHeight', { value: 360 });
  const scroll = (top: number) => fire.scroll(viewport, { target: { scrollTop: top } });
  const row = (n: number) => cell('[data-key="storage-' + n + '"] .inv-dep-durability');
  scroll(36 * 250);
  expect(row(250)).toBeTruthy();
  expect(row(0)).toBeNull();
  fire.focus(row(250));
  scroll(36 * 480);
  expect(row(250)).toBeTruthy();
  expect(row(480)).toBeTruthy();
  scroll(-800);
  expect(row(250)).toBeTruthy();
  expect(row(0)).toBeTruthy();
  fire.blur(row(250));
  expect(row(250)).toBeNull();
  expect(cell('tr[data-existing]').getAttribute('aria-rowindex')).toBe('2');
});
