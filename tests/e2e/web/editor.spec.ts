import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

function fixture(encrypted = false, storageRows = 0) {
  const name = encrypted ? 'encrypted' : 'plain';
  const { files } = JSON.parse(
    gunzipSync(readFileSync('crates/test-support/' + name + '.json.gz')).toString(),
  ) as { files: Record<string, string> };
  const result = Object.entries(files).map(
    ([name, hex]) => [name, Buffer.from(hex, 'hex')] as const,
  );
  if (storageRows) {
    const primary = result.find(([name]) => name === 'USER.DAT')![1];
    const start = 0x14be8;
    primary.writeUInt32BE(storageRows, 0x1ebec);
    for (let i = 0; i < storageRows; i++) {
      const offset = start + 20 * i;
      primary.copy(primary, offset, start, start + 20);
      primary.writeUInt32BE(10000 + (i % 11), offset + 4);
      primary.writeUInt32BE(i, offset + 8);
    }
  }
  return result;
}

async function readOnly(page: Page, folder: string) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#btnOpen').click();
  await (await chooser).setFiles(folder);
  await expect(page.locator('#status')).toContainText('Loaded 4 slot(s)');
}

test('the static web build edits a folder and reopens the encrypted ZIP', async ({
  page,
}, info) => {
  const source = info.outputPath('SAVEDATA');
  mkdirSync(join(source, 'subfolder'), { recursive: true });
  for (const [name, data] of fixture()) writeFileSync(join(source, name), data);
  writeFileSync(join(source, 'subfolder/PARAM.SFO'), 'ignored');
  await page.addInitScript(() => {
    delete window.showDirectoryPicker;
  });
  await page.goto('/');
  await expect(page).toHaveTitle('DemonSave PS3');
  expect(await page.evaluate(() => '__TAURI_INTERNALS__' in window)).toBe(false);
  await readOnly(page, source);
  expect(page.workers()).toHaveLength(1);
  await expect(page.locator('#name')).toHaveValue('TestChar1');
  await page.locator('#name').fill('Chronicle');
  await page.getByRole('tab', { name: "Thomas's Storage" }).click();
  await page.locator('.dep-add').click();
  const row = page.locator('#storageGroups tr.row-added');
  await row.locator('.dep-base-weapon').focus();
  await row.locator('.dep-base-weapon').selectOption({ label: 'Dagger' });
  await expect(row.locator('.dep-level')).toHaveValue('0');
  await row.locator('.dep-path').focus();
  await row.locator('.dep-path').selectOption({ label: 'Crescent' });
  await expect(row.locator('.dep-level')).toHaveValue('1');
  await row.locator('.dep-level').focus();
  await row.locator('.dep-level').selectOption({ label: '+5' });
  await expect(row.locator('.dep-item-id')).toHaveValue('10055');
  await page.locator('#btnToggleEncrypt').click();
  await expect(page.locator('#btnSave')).toBeDisabled();
  const downloading = page.waitForEvent('download');
  await page.locator('#btnExport').click();
  const zip = await downloading;
  expect(zip.suggestedFilename()).toBe('SAVEDATA.zip');
  const out = info.outputPath('exported');
  execFileSync('unzip', ['-q', await zip.path(), '-d', out]);
  const closed = page.workers()[0]!.waitForEvent('close');
  await page.locator('#btnClose').click();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await closed;
  expect(page.workers()).toHaveLength(0);
  await readOnly(page, out);
  expect(page.workers()).toHaveLength(1);
  await expect(page.locator('#btnToggleEncrypt')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#status')).not.toContainText('Overwrite blocked');
  await expect(page.locator('#name')).toHaveValue('Chronicle');
  await page.getByRole('tab', { name: "Thomas's Storage" }).click();
  await expect(page.locator('#storageGroups table:visible .dep-item-id').last()).toHaveValue(
    '10055',
  );
});

// Substitute the native picker dialogs only. Chromium's origin-private file
// system supplies real handles, permissions, streams and on-disk reads.
async function writable(page: Page, encrypted = false, storageRows = 0) {
  await page.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle('SAVEDATA'),
      showSaveFilePicker: () => {
        throw Error('Export must not touch a destination before download');
      },
    });
  });
  await page.goto('/');
  await page.evaluate(
    async (files) => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('SAVEDATA', { create: true });
      for (const [name, data] of files) {
        const handle = await dir.getFileHandle(name, { create: true });
        const stream = await handle.createWritable();
        await stream.write(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
        await stream.close();
      }
    },
    fixture(encrypted, storageRows).map(([name, data]) => [name, data.toString('base64')] as const),
  );
  await page.locator('#btnOpen').click();
  await expect(page.locator('#status')).toContainText(
    encrypted ? 'Loaded 1 slot(s)' : 'Loaded 4 slot(s)',
  );
}

test('writable folders round-trip both formats, reject conflicts and still export', async ({
  page,
}) => {
  await writable(page);
  const status = page.locator('#status');
  const save = page.locator('#btnSave');
  await page.locator('#saveSlot').selectOption({ label: '2' });
  await page.locator('#name').fill('Scribe');
  for (const encrypted of [true, false]) {
    await page.locator('#btnToggleEncrypt').click();
    await save.click();
    await expect(status).toContainText(
      encrypted ? 'overwritten with encrypted' : 'PARAM.PFD removed',
    );
    await expect(save).toBeDisabled();
    await page.locator('#btnClose').click();
    await page.locator('#btnOpen').click();
    await expect(page.locator('#btnToggleEncrypt')).toHaveAttribute(
      'aria-checked',
      String(encrypted),
    );
    await page.locator('#saveSlot').selectOption({ label: '2' });
    await expect(page.locator('#name')).toHaveValue('Scribe');
  }
  await page.evaluate(async () => {
    const dir = await window.showDirectoryPicker!();
    await dir.getFileHandle('external-change', { create: true });
  });
  await page.locator('#profileNum').fill('35');
  await save.click();
  await expect(status).toContainText('Folder changed on disk');
  await expect(status).toHaveAttribute('data-error-code', 'conflict');
  await expect(save).toBeEnabled();
  const downloading = page.waitForEvent('download');
  await page.locator('#btnExport').click();
  await expect(status).toContainText('ZIP exported');
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('SAVEDATA.zip');
  expect(
    readFileSync(await download.path())
      .subarray(0, 2)
      .toString(),
  ).toBe('PK');
  await expect(save).toBeEnabled();
});

test('picker cancellation and malformed folders leave Open available', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    window.showDirectoryPicker = async () => {
      throw new DOMException('Cancelled', 'AbortError');
    };
  });
  await page.locator('#btnOpen').click();
  await expect(page.locator('#status')).toHaveText('Open cancelled.');
  await page.evaluate(() => {
    Object.assign(window, { showDirectoryPicker: () => navigator.storage.getDirectory() });
  });
  await page.locator('#btnOpen').click();
  await expect(page.locator('#status')).toContainText('No PARAM.SFO found');
  await expect(page.locator('#status')).toHaveAttribute('data-error-code', 'invalidSave');
  await expect(page.locator('#btnOpen')).toBeEnabled();
});

test('a blocked write at the 64 MiB limit restores the folder and keeps edits', async ({
  page,
}) => {
  await writable(page, true);
  await page.locator('#btnClose').click();
  await page.evaluate(async () => {
    const dir = await window.showDirectoryPicker!();
    let remaining = 64 * 1024 * 1024;
    for await (const name of dir.keys())
      remaining -= (await (await dir.getFileHandle(name)).getFile()).size;
    for (let i = 0; remaining > 0; i++) {
      const file = await dir.getFileHandle('extra-' + i, { create: true });
      const stream = await file.createWritable();
      const size = Math.min(16 * 1024 * 1024, remaining);
      await stream.truncate(size);
      await stream.close();
      remaining -= size;
    }
  });
  await page.locator('#btnOpen').click();
  await expect(page.locator('#status')).toContainText('Loaded 1 slot(s)');
  const fingerprint = () =>
    page.evaluate(async () => {
      const dir = await window.showDirectoryPicker!();
      const hashes: Record<string, string> = {};
      for await (const name of dir.keys()) {
        const file = await (await dir.getFileHandle(name)).getFile();
        const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        hashes[name] = new Uint8Array(hash).join('.');
      }
      return hashes;
    });
  const before = await fingerprint();
  const stream = await page.evaluateHandle(async () => {
    const dir = await window.showDirectoryPicker!();
    const file = await dir.getFileHandle('USER.DAT');
    return file.createWritable({ mode: 'exclusive' } as FileSystemCreateWritableOptions);
  });
  await page.locator('#name').fill('Keeper');
  await page.locator('#name').blur();
  await page.locator('#btnToggleEncrypt').click();
  await page.locator('#btnSave').click();
  await expect(page.locator('#btnSave')).toBeEnabled();
  await expect(page.locator('#status')).not.toContainText('overwritten');
  await stream.evaluate((s) => s.abort());
  expect(await fingerprint()).toEqual(before);
  await page.locator('#btnSave').click();
  await expect(page.locator('#status')).toContainText('overwritten');
  await expect(page.locator('#name')).toHaveValue('Keeper');
});

test('the read-only drop zone opens selected files with their original names', async ({ page }) => {
  await page.addInitScript(() => {
    delete window.showDirectoryPicker;
  });
  await page.goto('/');
  await page.locator('.landing-dropzone').drop({
    files: fixture(true).map(([name, buffer]) => ({
      name,
      buffer,
      mimeType: 'application/octet-stream',
    })),
  });
  await expect(page.locator('#status')).toContainText('Loaded 1 slot(s)');
  await page.locator('#btnToggleEncrypt').click();
  await expect(page.locator('#btnSave')).toBeDisabled();
  await expect(page.locator('#btnExport')).toBeEnabled();
  const downloading = page.waitForEvent('download');
  await page.locator('#btnExport').click();
  expect((await downloading).suggestedFilename()).toBe('des_save.zip');
});

test('dropped directories read the top level and skip nested copies', async ({ page }, info) => {
  await page.addInitScript(() => {
    delete window.showDirectoryPicker;
  });
  await page.goto('/');
  const folder = info.outputPath('SAVE');
  mkdirSync(join(folder, 'backup'), { recursive: true });
  for (const [name, bytes] of fixture(true)) writeFileSync(join(folder, name), bytes);
  writeFileSync(join(folder, 'backup/PARAM.SFO'), 'skipped');
  const zone = page.locator('.landing-dropzone');
  await expect(zone).toBeVisible();
  const box = (await zone.boundingBox())!;
  const session = await page.context().newCDPSession(page);
  async function drop(files: string[]) {
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
      await session.send('Input.dispatchDragEvent', {
        type,
        x: box.x + 8,
        y: box.y + 8,
        data: { items: [], files, dragOperationsMask: 1 },
      });
    }
  }
  await drop([folder, join(folder, 'backup')]);
  await expect(page.locator('#status')).toHaveAttribute('data-error-code', 'invalidRequest');
  await drop([folder]);
  await expect(page.locator('#status')).toContainText('Loaded 1 slot(s)');
  await expect(page.locator('#btnClose')).toHaveAttribute('data-tooltip', /Source: SAVE /);
});

test('write denial keeps pending edits available for download', async ({ page }) => {
  await writable(page, true);
  await page.evaluate(() => {
    Object.defineProperty(FileSystemDirectoryHandle.prototype, 'requestPermission', {
      value: async () => 'denied',
    });
  });
  await page.locator('#btnToggleEncrypt').click();
  await page.locator('#btnSave').click();
  await expect(page.locator('#status')).toContainText('permission denied');
  await expect(page.locator('#status')).toHaveAttribute('data-error-code', 'permissionDenied');
  const downloading = page.waitForEvent('download');
  await page.locator('#btnExport').click();
  expect((await downloading).suggestedFilename()).toBe('SAVEDATA.zip');
  await expect(page.locator('#btnSave')).toBeEnabled();
});

test('ZIP extras require consent and never change the selected folder', async ({ page }) => {
  await writable(page);
  await page.locator('#btnClose').click();
  await page.evaluate(async () => {
    const dir = await window.showDirectoryPicker!();
    for (const name of ['notes.txt', 'SAVEDATA.zip']) {
      const stream = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await stream.write('original ' + name);
      await stream.close();
    }
  });
  await page.locator('#btnOpen').click();
  await page.locator('#btnToggleEncrypt').click();
  await page.locator('#btnExport').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('account ID');
  await dialog.getByText('Cancel').click();
  for (const selected of [false, true]) {
    await page.locator('#btnExport').click();
    const notes = dialog.getByLabel('notes.txt');
    await expect(notes).not.toBeChecked();
    if (selected) await notes.check();
    const downloading = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Export' }).click();
    const names = execFileSync('unzip', ['-Z1', await (await downloading).path()])
      .toString()
      .trim()
      .split('\n');
    expect(names.includes('notes.txt')).toBe(selected);
    expect(names).not.toContain('SAVEDATA.zip');
    expect(names).toContain('PARAM.PFD');
  }
  await page.locator('#btnSave').click();
  await expect(page.locator('#status')).toContainText('overwritten with encrypted');
  expect(
    await page.evaluate(async () => {
      const dir = await window.showDirectoryPicker!();
      return Promise.all(
        ['notes.txt', 'SAVEDATA.zip'].map(async (name) =>
          (await (await dir.getFileHandle(name)).getFile()).text(),
        ),
      );
    }),
  ).toEqual(['original notes.txt', 'original SAVEDATA.zip']);
});

test('narrow screens keep both panels and the first warp reachable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await writable(page);
  await page.getByRole('tab', { name: 'Warp' }).click();
  const location = page.locator('#warpLocation');
  await expect(location).toHaveValue('');
  await location.selectOption({ label: 'Nexus' });
  await expect(page.locator('#world')).toHaveValue('1');
  await page.locator('#world').fill('3');
  await page.locator('#world').blur();
  await expect(location).toHaveValue('');
  await location.selectOption({ label: 'Nexus' });
  await expect(page.locator('#world')).toHaveValue('1');
  for (const width of [390, 820]) {
    await page.setViewportSize({ width, height: 720 });
    await page.getByRole('tab', { name: 'Build' }).click();
    expect((await page.locator('#currHP').boundingBox())!.width).toBeGreaterThan(65);
    await page.getByRole('tab', { name: "Thomas's Storage" }).click();
    await page.locator('.dep-add').click();
    await expect(page.locator('.row-added .dep-base-weapon')).toBeInViewport();
    await page.locator('.row-added .row-del').click();
  }
});

test('large storage tables keep focused edits and pending rows across scrolling and navigation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await writable(page, false, 500);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true }).click();
  const storage = () => tab("Thomas's Storage");
  const body = page.locator('#storageGroups .sub-tab-table-body');
  const rows = body.locator('tr[data-existing]');
  const bottom = () =>
    body.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
  const first = body.locator('[data-key="storage-0"] .inv-dep-durability');
  const last = body.locator('[data-key="storage-499"] .inv-dep-durability');
  await expect(page.locator('.grid-table, #warpLocation')).toHaveCount(0);
  await storage();
  await expect(page.locator('.grid-table')).toHaveCount(1);
  await expect(body.locator('table')).toHaveAttribute('aria-rowcount', '501');
  await expect(first).toBeVisible();
  expect(await rows.count()).toBeLessThan(40);
  const base = rows.first().locator('.dep-base-weapon');
  await expect(base.locator('option')).toHaveCount(1);
  await base.focus();
  expect(await base.locator('option').count()).toBeGreaterThan(10);
  await base.blur();
  await expect(base.locator('option')).toHaveCount(1);
  await first.fill('41');
  await bottom();
  await expect(last).toBeInViewport();
  await expect(first).toBeFocused();
  await expect(first).toHaveValue('41');
  await last.fill('42');
  await last.blur();
  await expect(first).toHaveCount(0);
  await page.locator('.dep-add').click();
  const pending = body.locator('tr.row-added .dep-base-weapon');
  await expect(pending).toBeInViewport();
  await tab('Shield');
  await expect(pending).toHaveCount(0);
  await tab('Build');
  await expect(page.locator('.grid-table')).toHaveCount(0);
  await storage();
  await expect(page.getByRole('tab', { name: 'Shield' })).toHaveAttribute('aria-selected', 'true');
  await tab('Weapon');
  await expect(pending).toBeInViewport();
  await pending.focus();
  await pending.selectOption({ label: 'Dagger' });
  await expect(body.locator('tr.row-added .dep-item-id')).toHaveValue('10000');
  await page.locator('#btnSave').click();
  await expect(page.locator('#status')).toContainText('overwritten');
  await page.locator('#btnClose').click();
  await page.locator('#btnOpen').click();
  await storage();
  await expect(first).toHaveValue('41');
  await bottom();
  await expect(last).toHaveValue('42');
  await expect(body.locator('[data-key="storage-500"] .dep-item-id')).toHaveValue('10000');
  expect(await rows.count()).toBeLessThan(40);
});

test('WASM edit rejections retain the structured error through the worker', async ({ page }) => {
  await writable(page);
  const stat = page.locator('#vit');
  const original = await stat.inputValue();
  await stat.fill('12.5');
  await stat.blur();
  await expect(page.locator('#status')).toHaveAttribute('data-error-code', 'invalidEdit');
  await expect(page.locator('#status')).toHaveText('Enter an integer between 0 and 99');
  await expect(stat).toHaveValue(original);
  await stat.fill('17');
  await page.locator('#btnSave').click();
  await expect(page.locator('#status')).toContainText('overwritten');
  await expect(page.locator('#status')).not.toHaveAttribute('data-error-code');
  await expect(stat).toHaveValue('17');
});
