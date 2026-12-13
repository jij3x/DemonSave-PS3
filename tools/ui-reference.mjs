// Compare the production bundle with the local original, entirely offline.
// Only the legacy browser receives files. The desktop UI uses the Rust test driver.
import { chromium } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve, join, basename, sep } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
const root = resolve(process.env.DEMONSAVE_REFERENCE ?? '../DemonSave-PS3');
const tmp = mkdtempSync(join(tmpdir(), 'ds-ui-'));
const folder = process.argv[2] ? resolve(process.argv[2]) : join(tmp, 'false');
const cargo = ['-q', '-p', 'demonsave-core', '--example'];
if (!process.argv[2]) execFileSync('cargo', ['run', ...cargo, 'reference', '--', tmp, '--ui']);
const files = readdirSync(folder, { withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => [f.name, readFileSync(join(folder, f.name), 'base64')]);
const driver = spawn('cargo', ['run', ...cargo, 'ui_driver', '--', folder], {
  stdio: ['pipe', 'pipe', 'inherit'],
});
const lines = createInterface({ input: driver.stdout })[Symbol.asyncIterator]();
const browser = await chromium.launch({ args: ['--disable-partial-raster'] });
try {
  async function editor(legacy) {
    const page = await browser.newPage({
      viewport: { width: 1024, height: 768 },
      colorScheme: 'light',
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    });
    page.on('pageerror', (e) => {
      console.error(e);
      process.exitCode = 1;
    });
    const base = legacy ? root : resolve('dist/desktop');
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      const file = join(base, url.pathname === '/' ? 'index.html' : url.pathname);
      if (url.origin !== 'http://localhost' || !file.startsWith(base + sep) || !existsSync(file))
        return route.abort();
      return route.fulfill({ path: file });
    });
    if (legacy) {
      await page.addInitScript(
        ({ files, folder }) => {
          window.showDirectoryPicker = async () => ({
            name: folder,
            values: () =>
              files.map(([name, bytes]) => ({
                kind: 'file',
                name,
                getFile: () =>
                  new File([Uint8Array.from(atob(bytes), (s) => s.charCodeAt(0))], name),
              })),
          });
        },
        { files, folder: basename(folder) },
      );
    } else {
      await page.exposeFunction('command', async (command, args) => {
        driver.stdin.write(JSON.stringify({ command, args }) + '\n');
        const line = await lines.next();
        if (line.done) throw Error('Rust driver stopped');
        const result = JSON.parse(line.value);
        if (result.Err) throw Error(result.Err.message);
        return result.Ok;
      });
      await page.addInitScript(() => {
        window.__TAURI_INTERNALS__ = {
          transformCallback: () => 1,
          metadata: { currentWindow: { label: 'main' } },
          invoke: window.command,
        };
      });
    }
    await page.goto('http://localhost/');
    await page.waitForSelector('#btnOpen');
    if (legacy)
      await page.locator('h1').evaluate((el) => (el.firstChild.textContent = 'DemonSave PS3'));
    return page;
  }
  const pages = await Promise.all([editor(true), editor(false)]);
  // Compare the complete menu, including choices absent from the opened slots.
  const legacyMenus = await pages[0].evaluate(async () => {
    const c = await import('/js/ui/core/controls.js');
    const groups = [
      ...c.getWeaponTypes(),
      ...c.getGoodsTypes(),
      { typeId: 5 },
      { typeId: 8 },
      { typeId: 7 },
    ];
    return groups.map(({ typeId: id }) => {
      const data =
        id === 5
          ? c.getCategoryData('armor')
          : id === 8
            ? c.getCategoryData('rings')
            : id === 7
              ? c.getSpellData()
              : id >= 9
                ? c.getGoodsTypeData(id)
                : c.getWeaponTypeData(id);
      return {
        id,
        choices: data.ids.map((n, i) => [n, data.names[i]]),
        bases: c.getBaseWeaponsForType(id).map(({ baseId, name }) => ({
          id: baseId,
          name,
          paths: c.getPathsForBaseWeapon(baseId).map(({ pathId, name, levels }) => ({
            id: pathId,
            name,
            levels: levels.map((lvl) => [lvl, c.resolveItemIdFromRef(baseId, pathId, lvl)]),
          })),
        })),
      };
    });
  });
  const rustMenus = await pages[1].evaluate(async () => {
    const { groups, items, bases } = await window.command('get_editor_data', {});
    return groups.map(({ id }) => ({
      id,
      choices: items.filter((c) => c.group === id && c.selectable).map((c) => [c.id, c.name]),
      bases: bases
        .filter((b) => b.group === id)
        .map(({ id, name, paths }) => ({
          id,
          name,
          paths: paths.map(({ id, name, levels }) => ({ id, name, levels })),
        })),
    }));
  });
  // Intentional differences from the legacy menus. These IDs are still
  // readable in existing saves, but cannot be picked for a new row.
  const preservedOnly = new Map([
    [
      5,
      new Set([
        101700, 190000, 190100, 190200, 190300, 201700, 290000, 290100, 290200, 290300, 301500,
        390000, 390100, 390200, 390300, 401500, 490000, 490100, 490200, 490300,
      ]),
    ],
    [7, new Set([100])],
    [8, new Set([122])],
    [12, new Set([6])],
  ]);
  for (const menu of legacyMenus) {
    const omit = preservedOnly.get(menu.id);
    if (omit) menu.choices = menu.choices.filter(([item]) => !omit.has(item));
  }
  assert.deepEqual(rustMenus, legacyMenus);
  console.log('All selectable item menus, upgrade paths, levels and resolved IDs match.');
  let screens = 0;
  const both = async (fn) => Promise.all(pages.map(fn));
  async function compare(label, selector) {
    if (selector)
      await both(async (p) => {
        await p.locator(selector).click();
        await p.mouse.move(0, 0);
      });
    await both((p) =>
      p.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      ),
    );
    const [reference, current] = await both((p) => p.screenshot({ animations: 'disabled' }));
    if (!reference.equals(current)) {
      console.error('Screenshot mismatch', label);
      process.exitCode = 1;
    } else screens++;
  }
  await compare('Open');
  await both(async (p) => {
    await p.locator('#btnOpen').click();
    await p.waitForSelector('#contentArea.loaded');
    await p.mouse.move(0, 0);
  });
  // The new editor starts without a selected warp, even outside the Nexus.
  await pages[0].locator('#warpLocation').evaluate((select) => {
    const option = new Option('Choose destination', '', true, true);
    option.disabled = true;
    select.prepend(option);
    select.value = '';
  });
  const slotCount = await pages[0].locator('#saveSlot option:enabled').count();
  for (let i = 0; i < slotCount; i++) {
    if (i)
      await both(async (p) => {
        await p.selectOption('#saveSlot', { value: String(i) });
        await p.waitForFunction((n) => document.getElementById('saveSlot').value === String(n), i);
      });
    const [before, after] = await both((p) =>
      p.evaluate(async () => {
        // Visit each screen in order. The editor only mounts active panels
        // and large tables only contain the rows near the current viewport.
        const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
        const values = [];
        const controls = 'input:not([type="hidden"]),select,.eq-text';
        const read = (el) => [
          el.id || el.className.trim(),
          el.type === 'checkbox' ? el.checked : (el.value ?? el.textContent),
        ];
        async function collect(panel) {
          for (const el of panel.querySelectorAll(controls)) {
            if (!el.closest('tbody')) values.push(read(el));
          }
          const body = panel.querySelector('.sub-tab-table-body');
          if (!body) return;
          const table = body.querySelector('table');
          const rows = new Map();
          const count = table.hasAttribute('aria-rowcount')
            ? Number(table.getAttribute('aria-rowcount')) - 1
            : table.tBodies[0].rows.length;
          body.scrollTop = 0;
          while (rows.size < count) {
            await frame();
            await frame();
            for (const row of table.querySelectorAll('tbody tr:not([aria-hidden])')) {
              const index = row.hasAttribute('aria-rowindex')
                ? Number(row.getAttribute('aria-rowindex')) - 2
                : row.sectionRowIndex;
              rows.set(index, Array.from(row.querySelectorAll(controls), read));
            }
            if (rows.size === count) break;
            const previous = body.scrollTop;
            body.scrollTop += Math.max(1, body.clientHeight - 40);
            if (body.scrollTop === previous) throw Error('Missing controls at end of table');
          }
          for (let i = 0; i < count; i++) values.push(...rows.get(i));
          body.scrollTop = 0;
        }
        async function visit(group) {
          for (const tab of group.querySelectorAll(':scope > .tabs .tab')) {
            tab.click();
            await frame();
            const panel = group.querySelector(':scope > .tab-content:not([hidden])');
            const inner = panel.querySelector('.tab-group');
            if (inner) await visit(inner);
            else await collect(panel);
          }
        }
        await collect(document.querySelector('.toolbar'));
        await visit(document.querySelector('#charPanel'));
        await visit(document.querySelector('#editor .top-level'));
        return values;
      }),
    );
    const mismatches = before.flatMap(([name, value], i) =>
      after[i]?.[0] !== name || after[i]?.[1] !== value ? [name] : [],
    );
    console.log(
      'Slot',
      i + 1,
      before.length,
      'controls and equipment values. Differences',
      mismatches.length,
      mismatches.slice(0, 10),
    );
    if (mismatches.length || before.length !== after.length) process.exitCode = 1;
  }
  await both(async (p) => {
    await p.selectOption('#saveSlot', { value: '0' });
    await p.waitForFunction(() => document.getElementById('saveSlot').value === '0');
  });
  for (const [width, height, scheme] of [
    [1024, 768, 'light'],
    [1440, 960, 'dark'],
  ]) {
    await both(async (p) => {
      await p.setViewportSize({ width, height });
      await p.emulateMedia({ colorScheme: scheme });
      await p.locator('#editor .top-level > .tabs [data-tab=character]').click();
    });
    for (const side of ['character', 'world', 'warp'])
      await compare(scheme + ' ' + side, '#charPanel .tabs [data-tab=' + side + ']');
    await both((p) => p.locator('#charPanel .tabs [data-tab=character]').click());
    await compare(scheme + ' spells', '#editor .top-level > .tabs [data-tab=spells]');
    for (const area of ['inventory', 'deposit']) {
      await both((p) => p.locator('#editor .top-level > .tabs [data-tab=' + area + ']').click());
      const group = '#editor .tab-content[data-tab=' + area + '] .tabs .tab';
      const count = await pages[0].locator(group).count();
      assert.equal(count, 11);
      for (let j = 0; j < count; j++) {
        await both(async (p) => {
          await p.locator(group).nth(j).click();
          await p.mouse.move(0, 0);
        });
        await compare(scheme + ' ' + area + ' ' + j);
      }
    }
  }
  console.log(screens, 'of 53 screenshots match after normalizing the app name and warp prompt.');
} finally {
  await browser.close();
  driver.kill();
  rmSync(tmp, { recursive: true, force: true });
}
