// Optional interoperability check against a separate, local reference checkout.
// All fixtures are synthetic. No application code imports this module.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = resolve(process.env.DEMONSAVE_REFERENCE ?? '../DemonSave-PS3');
const load = (rel) => import(pathToFileURL(join(root, rel)));
const { openSave } = await load('js/des-savefile/save-api.js');
const { validAllParamHashes } = await load('js/lib/ps3-save-lib/param-pfd.js');
const { createRealisticSaveFolder } = await load('test-fixtures/save-factory.js');
const original = createRealisticSaveFolder([1, 2, 3, 4], {
  realisticSfo: true,
  accountId: '0123456789abcdef0123456789abcdef',
});
const expected = await openSave(original);
expected.slots[0].model.name = 'Rust 测试';
const out = mkdtempSync(join(tmpdir(), 'ds-verify-'));
try {
  execFileSync('cargo', [
    'run',
    '--locked',
    '-q',
    '-p',
    'demonsave-core',
    '--example',
    'reference',
    '--',
    out,
  ]);
  for (const mode of [false, true]) {
    const dir = join(out, String(mode));
    const files = new Map(
      readdirSync(dir).map((name) => [
        name.toLowerCase(),
        { name, bytes: new Uint8Array(readFileSync(join(dir, name))) },
      ]),
    );
    const result = await openSave(files);
    assert.equal(result.encrypted, mode);
    assert.equal(result.profileNumber, 23);
    assert.equal(result.accountId, expected.accountId);
    assert.deepEqual(
      result.slots.map((s) => s.model),
      expected.slots.map((s) => s.model),
    );
    if (mode) {
      const { manager } = result.slots[0].session;
      assert.ok(validAllParamHashes(manager.files, false, manager.pfd));
    } else {
      for (const [k, f] of original) {
        const bytes = files.get(k).bytes;
        if (k === 'param.sfo') {
          f.bytes[0x570] = 23;
        }
        if (k === 'user.dat' || k === '04user.dat') {
          const pos = k === 'user.dat' ? 0xd5 : 0x21d;
          f.bytes.fill(0, pos, pos + 32);
          f.bytes.set(Buffer.from('Rust 测试', 'utf16le'), pos);
        }
        if (k === '04user.dat') {
          for (const { slot, model } of expected.slots) {
            const p = (slot - 1) * 320;
            f.bytes.set(Buffer.from(model.name, 'utf16le'), p + 0x21d);
            f.bytes[p + 0x24c] = model.world;
          }
        }
        assert.ok(
          Buffer.from(bytes).equals(Buffer.from(f.bytes)),
          k + ' contains unexpected byte changes',
        );
      }
    }
    console.log('Reference editor verified all four slots', mode ? 'encrypted' : 'plaintext');
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
