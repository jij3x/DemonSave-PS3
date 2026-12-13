import { test, expect, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

async function attachDriver(page: Page, folder?: string) {
  const driver = spawn(process.env.DEMONSAVE_UI_DRIVER!, folder ? [folder] : [], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  page.once('close', () => driver.kill());
  const lines = createInterface({ input: driver.stdout })[Symbol.asyncIterator]();
  await page.exposeFunction('editorCommand', async (command: string, args: unknown) => {
    driver.stdin.write(JSON.stringify({ command, args }) + '\n');
    const line = await lines.next();
    if (line.done) throw Error('Rust driver stopped');
    return JSON.parse(line.value);
  });
  await page.addInitScript(() => {
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        transformCallback: () => 1,
        metadata: { currentWindow: { label: 'main' } },
        // Reject in the page so Playwright does not strip the Rust error code.
        async invoke(command: string, args: unknown) {
          const bridge = window as unknown as {
            editorCommand(command: string, args: unknown): Promise<{ Err?: unknown; Ok?: unknown }>;
          };
          const result = await bridge.editorCommand(command, args);
          if (result.Err) throw result.Err;
          return result.Ok;
        },
      },
    });
  });
  await page.goto('/');
  await expect(page.locator('#btnOpen')).toBeVisible();
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click();

for (const [width, height] of [
  [1024, 768],
  [1440, 960],
] as const) {
  test('desktop layout and edit workflow at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: width === 1024 ? 'light' : 'dark' });
    await attachDriver(page);
    await page.screenshot({ path: test.info().outputPath('welcome-' + width + '.png') });
    await page.locator('#btnOpen').click();
    await expect(page.locator('#name')).toHaveValue('TestChar1');
    await expect(page.locator('#charPanel')).toHaveCSS('width', '256px');
    await expect(page.locator('#app')).toHaveCSS('width', '1024px');
    await page.screenshot({ path: test.info().outputPath('build-' + width + '.png') });
    for (const name of ['Build', 'Inventory', 'Spells', "Thomas's Storage"]) {
      await tab(page, name);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.documentElement.scrollHeight <= innerHeight,
        ),
      ).toBeTruthy();
    }
    await tab(page, 'Inventory');
    await page.locator('.inv-add').click();
    const add = page.locator('.row-added .inv-name');
    await add.focus();
    await add.selectOption({ label: 'Dagger' });
    await expect(add).toHaveValue('10000');
    await page.screenshot({ path: test.info().outputPath('inventory-' + width + '.png') });
    await page.locator('#btnToggleEncrypt').click();
    await page.locator('#name').fill('Adventurer');
    await page.locator('#btnSave').click();
    await expect(page.locator('#status')).toContainText('overwritten with encrypted');
    await expect(page.locator('#name')).toHaveValue('Adventurer');
    await expect(page.locator('#btnToggleEncrypt')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.inv-table[data-weapon-type="1"] .inv-name').last()).toHaveValue(
      '10000',
    );
    await page.locator('#btnExport').click();
    await expect(page.locator('#status')).toContainText('exported');
    await page.locator('#btnClose').click();
    await expect(page.locator('#btnOpen')).toBeVisible();
  });
}

test('storage cascades and per-category controls survive encrypted and decrypted saves', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1024, height: 768 });
  await attachDriver(page, process.env.DEMONSAVE_UI_FOLDER);
  await page.locator('#btnOpen').click();
  await expect(page.locator('#saveSlot option:enabled')).toHaveCount(4);
  const slot = page.locator('#saveSlot');
  await tab(page, "Thomas's Storage");
  const groups = page.locator('#storageGroups');
  await expect(groups.getByRole('tab')).toHaveText([
    'Weapon',
    'Shield',
    'Bow',
    'Ammo',
    'Casting Tool',
    'Ore',
    'Consum.',
    'Soul',
    'Key Item',
    'Armor',
    'Ring',
  ]);
  const upgrades = [
    ['Weapon', 'Dagger', 'Crescent', '10055'],
    ['Shield', 'Buckler', 'Dark', '150025'],
    ['Bow', 'Short Bow', 'Sticky', '130025'],
  ] as const;
  for (const [type, name, path, id] of upgrades) {
    await tab(page, type);
    const table = groups.locator('table:visible');
    await expect(table.locator('th')).toHaveText([type, 'Path', 'Level', 'DUR', '']);
    const add = page.locator('.dep-add');
    await add.click();
    await add.click();
    const row = table.locator('tr.row-added');
    await expect(row).toHaveCount(1);
    await expect(row.locator('.dep-path option')).toHaveCount(0);
    await row.locator('.dep-base-weapon').focus();
    await row.locator('.dep-base-weapon').selectOption({ label: name });
    await expect(row.locator('.dep-level')).toHaveValue('0');
    await expect(row.locator('.dep-level option')).toHaveCount(1);
    await row.locator('.dep-level').focus();
    await expect(row.locator('.dep-level option')).toHaveCount(11);
    await row.locator('.inv-dep-durability').fill('42');
    await row.locator('.inv-dep-durability').blur();
    await row.locator('.dep-path').focus();
    await row.locator('.dep-path').selectOption({ label: path });
    await expect(row.locator('.dep-level')).toHaveValue('1');
    await row.locator('.dep-level').focus();
    await expect(row.locator('.dep-level option')).toHaveCount(5);
    await row.locator('.dep-level').selectOption({ label: '+5' });
    await expect(row.locator('.dep-item-id')).toHaveValue(id);
    await expect(row.locator('.inv-dep-durability')).toHaveValue('42');
    if (type === 'Weapon' && !process.env.DEMONSAVE_UI_FOLDER)
      await page.screenshot({ path: test.info().outputPath('storage.png') });
  }
  await tab(page, 'Weapon');
  const first = groups.locator('table:visible tbody tr').first();
  await first.locator('.dep-base-weapon').focus();
  await first.locator('.dep-base-weapon').selectOption({ label: 'Broken Sword' });
  await expect(first.locator('.dep-base-weapon option:checked')).toHaveText('Broken Sword');
  await expect(first.locator('.dep-path option')).toHaveCount(0);
  await first.locator('.row-del').click();
  await expect(first.locator('.dep-base-weapon')).toBeDisabled();
  await first.locator('.row-restore').click();
  await expect(first.locator('.dep-base-weapon')).toBeEnabled();
  await tab(page, 'Ammo');
  await page.locator('.dep-add').click();
  const stack = groups.locator('table:visible .row-added');
  const picker = stack.locator('.dep-name');
  await picker.focus();
  const used = groups.locator('table:visible tr[data-existing=true] .dep-name');
  if (await used.count()) {
    const existing = await used.first().inputValue();
    await expect(picker.locator('option[value="' + existing + '"]')).toBeDisabled();
  }
  const free = picker.locator('option:enabled');
  if (await free.count()) {
    await stack.locator('.dep-count').fill('1245');
    await expect(stack.locator('.dep-count')).toHaveValue('999');
    await picker.focus();
    await picker.selectOption({ value: (await free.first().getAttribute('value'))! });
    await expect(stack.locator('.dep-name')).not.toHaveValue('');
    await expect(stack.locator('.dep-count')).toHaveValue('999');
  }
  await stack.locator('.row-del').click();
  await tab(page, 'World');
  await page.locator('#thomas').selectOption({ value: 'hostile' });
  await expect(page.locator('#thomas')).toHaveValue('hostile');
  await tab(page, 'Warp');
  await page.locator('#warpLocation').selectOption({ value: '1' });
  await expect(page.locator('#worldName')).toHaveText('Boletarian Palace');
  await slot.selectOption({ value: '1' });
  await expect(slot).toHaveValue('1');
  await slot.selectOption({ value: '0' });
  await expect(slot).toHaveValue('0');
  await expect(page.locator('#btnSave')).toBeEnabled();
  for (const encrypted of [true, false]) {
    await page.locator('#btnToggleEncrypt').click();
    await page.locator('#btnSave').click();
    await expect(page.locator('#status')).toContainText(
      encrypted ? 'overwritten with encrypted' : 'overwritten with un-encrypted',
      { timeout: 15000 },
    );
    await expect(page.locator('#btnSave')).toBeDisabled();
    await tab(page, 'World');
    await expect(page.locator('#thomas')).toHaveValue('hostile');
    await tab(page, 'Warp');
    await expect(page.locator('#worldName')).toHaveText('Boletarian Palace');
    for (const [type, name, path, id] of upgrades) {
      await tab(page, type);
      const restored = groups
        .locator('table:visible tr')
        .filter({ has: page.locator('.dep-item-id[value="' + id + '"]') })
        .last();
      await expect(restored.locator('.dep-base-weapon option:checked')).toHaveText(name);
      await expect(restored.locator('.dep-path option:checked')).toHaveText(path);
      await expect(restored.locator('.dep-level')).toHaveValue('5');
      await expect(restored.locator('.inv-dep-durability')).toHaveValue('42');
    }
    await page.locator('#btnExport').click();
    await expect(page.locator('#status')).toContainText('exported');
  }
});

test('inventory edit, equipment link, undo and spell edits survive reopening', async ({ page }) => {
  test.setTimeout(60000);
  await attachDriver(page, process.env.DEMONSAVE_UI_FOLDER);
  await page.locator('#btnOpen').click();
  await tab(page, 'Inventory');
  const inv = page.locator('#inventoryGroups');
  const weapon = inv.locator('table:visible tbody tr').first();
  const names = weapon.locator('.inv-name');
  const current = await names.inputValue();
  const originalDur = await weapon.locator('.inv-durability').inputValue();
  await names.focus();
  await names.selectOption({ label: 'Dagger' });
  await expect(names).toHaveValue('10000');
  await weapon.locator('.inv-misc1hi').fill('42');
  await weapon.locator('.inv-misc1lo').fill('9');
  await weapon.locator('.inv-durability').fill('33');
  await weapon.locator('.row-del').click();
  await expect(names).toBeDisabled();
  await weapon.locator('.row-restore').click();
  await expect(names).toHaveValue(current);
  await expect(weapon.locator('.inv-durability')).toHaveValue(originalDur);
  await expect(page.locator('#btnSave')).toBeDisabled();
  await tab(page, 'Ring');
  const ring = inv.locator('table:visible tbody tr').first();
  const originalRing = await ring.locator('option:checked').textContent();
  await tab(page, 'Build');
  const equipped = await page.locator('#ring1').textContent();
  await tab(page, 'Inventory');
  if (originalRing === equipped) {
    await ring.locator('.row-del').click();
    await tab(page, 'Build');
    await expect(page.locator('#ring1')).toHaveText('(none)');
    await tab(page, 'Inventory');
    await ring.locator('.row-restore').click();
    await tab(page, 'Build');
    await expect(page.locator('#ring1')).toHaveText(equipped!);
    await tab(page, 'Inventory');
  }
  await ring.locator('.inv-name').focus();
  await ring.locator('.inv-name').selectOption({ value: '103' });
  await expect(ring.locator('.inv-name')).toHaveValue('103');
  if (originalRing === equipped) {
    await tab(page, 'Build');
    await expect(page.locator('#ring1')).toHaveText("Dull Rat's Ring");
  }
  await tab(page, 'Spells');
  const spell = page.locator('#spellsTableBody tbody tr').first();
  await spell.locator('.spell-status').selectOption({ label: 'Unknown' });
  await spell.locator('.inv-spell-misc1').fill('13');
  await page.locator('#spellSlots').fill('5');
  await page.locator('#addSpell').click();
  const add = page.locator('.row-added .spell-name');
  await add.focus();
  await add.selectOption({ label: 'Soul Ray' });
  await expect(add).toHaveValue('1010');
  await page.locator('.row-added .spell-status').selectOption({ label: 'Known' });
  await page.locator('#btnSave').click();
  await expect(page.locator('#status')).toContainText('overwritten');
  await expect(page.locator('#spellSlots')).toHaveValue('5');
  await expect(page.locator('#spellsTableBody .spell-name').last()).toHaveValue('1010');
  await expect(page.locator('#spellsTableBody .spell-status').last()).toHaveValue('2');
  await expect(spell.locator('.spell-status')).toHaveValue('1');
  await expect(spell.locator('.inv-spell-misc1')).toHaveValue('13');
  await tab(page, 'Inventory');
  await expect(inv.getByRole('tab', { name: 'Ring' })).toHaveAttribute('aria-selected', 'true');
  await expect(ring.locator('.inv-name')).toHaveValue('103');
  if (originalRing === equipped) {
    await tab(page, 'Build');
    await expect(page.locator('#ring1')).toHaveText("Dull Rat's Ring");
  }
});

test('desktop edit errors preserve their code and a correction can be saved', async ({ page }) => {
  await attachDriver(page);
  await page.locator('#btnOpen').click();
  const stat = page.locator('#vit');
  const status = page.locator('#status');
  await stat.fill('12.5');
  await stat.blur();
  await expect(status).toHaveAttribute('data-error-code', 'invalidEdit');
  await expect(status).toHaveText('Enter an integer between 0 and 99');
  await stat.fill('17');
  await page.locator('#btnSave').click();
  await expect(status).toContainText('overwritten');
  await expect(status).not.toHaveAttribute('data-error-code');
  await expect(stat).toHaveValue('17');
});
