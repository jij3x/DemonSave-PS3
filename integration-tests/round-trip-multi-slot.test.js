/**
 * Integration test: Round-trip fields across multiple save slots.
 *
 * Verifies that fields in different slots are persisted correctly and
 * there is no cross-contamination between slots.  Also tests the shared
 * secondary file (04USER.DAT) per-slot name/world offsets.
 */
import { openSave, writeSaveData } from '../js/des-savefile/save-api.js';
import * as O from '../js/des-savefile/offsets.js';
import { createUnencryptedSaveFolder, getExpectedModel } from '../test-fixtures/save-factory.js';
import { createTmpSandbox } from './tmp-sandbox.js';
import { assertModelsMatch } from '../test-fixtures/model-diff.js';
import { defined } from '../tests/helpers.js';

describe('round-trip: multi-slot persistence', () => {
  /** @type {ReturnType<typeof createTmpSandbox>} */
  let sandbox;

  afterEach(async () => {
    if (sandbox) await sandbox.cleanup();
  });

  /**
   * Write files to a fresh sandbox, open, and return the result.
   * @param {Map<string, {name: string, bytes: Uint8Array}>} rawFiles
   * @returns {Promise<Awaited<ReturnType<typeof openSave>>>}
   */
  async function setupAndOpen(rawFiles) {
    sandbox = createTmpSandbox('multi-slot');
    for (const [, entry] of rawFiles) {
      sandbox.writeFile(entry.name, entry.bytes);
    }
    return await openSave(sandbox.readFiles());
  }

  /**
   * Write the current slots to disk and re-open from disk.
   * @param {import('../js/des-savefile/save-api.js').SaveSlot[]} slots
   * @param {number} profileNumber
   * @param {string} accountId
   * @returns {Promise<Awaited<ReturnType<typeof openSave>>>}
   */
  async function writeAndReopen(slots, profileNumber, accountId) {
    const { filesToWrite } = await writeSaveData(slots, [], profileNumber, accountId);
    sandbox.writeFiles(filesToWrite);
    return await openSave(sandbox.readFiles());
  }

  /**
   * Find a slot by its slot number.
   *
   * Each test assumes the requested slot was loaded; this throws (failing the
   * test) when it is missing and narrows the result to a non-undefined slot.
   * @param {import('../js/des-savefile/save-api.js').SaveSlot[]} slots
   * @param {number} slotNumber
   * @returns {import('../js/des-savefile/save-api.js').SaveSlot}
   */
  function getSlot(slots, slotNumber) {
    const slot = slots.find((s) => s.slot === slotNumber);
    if (!slot) throw new Error(`expected slot ${slotNumber} to be present`);
    return slot;
  }

  // -------------------------------------------------------------------
  // Multi-slot loading
  // -------------------------------------------------------------------

  test('loads slots 1, 2, 3 with distinct field values', async () => {
    const rawFiles = createUnencryptedSaveFolder([1, 2, 3]);
    const opened = await setupAndOpen(rawFiles);
    const { slots } = opened;

    expect(slots).toHaveLength(3);

    const slot1 = getSlot(slots, 1);
    const slot2 = getSlot(slots, 2);
    const slot3 = getSlot(slots, 3);

    expect(slot1).toBeDefined();
    expect(slot2).toBeDefined();
    expect(slot3).toBeDefined();

    // Each slot's fields must match the factory model for that slot number
    assertModelsMatch(slot1.model, getExpectedModel(1));
    assertModelsMatch(slot2.model, getExpectedModel(2));
    assertModelsMatch(slot3.model, getExpectedModel(3));
  });

  test('loads slot 4 only', async () => {
    const rawFiles = createUnencryptedSaveFolder([4]);
    const opened = await setupAndOpen(rawFiles);
    const { slots } = opened;

    expect(slots).toHaveLength(1);
    expect(defined(slots, 0).slot).toBe(4);
    assertModelsMatch(defined(slots, 0).model, getExpectedModel(4));
  });

  test('loads non-contiguous slots (1 and 3)', async () => {
    const rawFiles = createUnencryptedSaveFolder([1, 3]);
    const opened = await setupAndOpen(rawFiles);
    const { slots } = opened;

    expect(slots).toHaveLength(2);
    assertModelsMatch(getSlot(slots, 1).model, getExpectedModel(1));
    assertModelsMatch(getSlot(slots, 3).model, getExpectedModel(3));
  });

  // -------------------------------------------------------------------
  // Cross-slot independence: modify one slot, others stay unchanged
  // -------------------------------------------------------------------

  test('modifying slot 1 does not affect slot 2', async () => {
    const rawFiles = createUnencryptedSaveFolder([1, 2]);
    const opened = await setupAndOpen(rawFiles);

    const slot1 = getSlot(opened.slots, 1);

    // Modify slot 1 heavily
    slot1.model.vit = 99;
    slot1.model.souls = 777777;
    slot1.model.name = 'Modified';
    Object.assign(defined(slot1.model.weapons, 0), { itemId: 0x0badf00d });
    Object.assign(defined(slot1.model.spells, 0), { status: 0 });

    // Leave slot 2 unchanged

    const { slots } = await writeAndReopen(opened.slots, opened.profileNumber, opened.accountId);

    const s1 = getSlot(slots, 1);
    const s2 = getSlot(slots, 2);

    // Slot 1: modified values
    expect(s1.model.vit).toBe(99);
    expect(s1.model.souls).toBe(777777);
    expect(s1.model.name).toBe('Modified');
    expect(defined(s1.model.weapons, 0).itemId).toBe(0x0badf00d);
    expect(defined(s1.model.spells, 0).status).toBe(0);

    // Slot 2: original factory values unchanged
    assertModelsMatch(s2.model, getExpectedModel(2));
  });

  test('modifying all slots independently preserves each one', async () => {
    const rawFiles = createUnencryptedSaveFolder([1, 2, 3]);
    const opened = await setupAndOpen(rawFiles);

    // Give each slot a distinct vit value
    getSlot(opened.slots, 1).model.vit = 111;
    getSlot(opened.slots, 2).model.vit = 222;
    getSlot(opened.slots, 3).model.vit = 333;

    // Give each a distinct name
    getSlot(opened.slots, 1).model.name = 'Alpha';
    getSlot(opened.slots, 2).model.name = 'Beta';
    getSlot(opened.slots, 3).model.name = 'Gamma';

    const { slots } = await writeAndReopen(opened.slots, opened.profileNumber, opened.accountId);

    expect(getSlot(slots, 1).model.vit).toBe(111);
    expect(getSlot(slots, 2).model.vit).toBe(222);
    expect(getSlot(slots, 3).model.vit).toBe(333);

    expect(getSlot(slots, 1).model.name).toBe('Alpha');
    expect(getSlot(slots, 2).model.name).toBe('Beta');
    expect(getSlot(slots, 3).model.name).toBe('Gamma');
  });

  // -------------------------------------------------------------------
  // Inventory/deposit/spell independence across slots
  // -------------------------------------------------------------------

  test('inventory, deposit, and spells are independent per slot', async () => {
    const rawFiles = createUnencryptedSaveFolder([1, 2]);
    const opened = await setupAndOpen(rawFiles);

    // Inventory: slot 1 weapon count, slot 2 weapon durability
    defined(getSlot(opened.slots, 1).model.weapons, 0).count = 77;
    defined(getSlot(opened.slots, 2).model.weapons, 0).durability = 1;
    // Deposit: distinct counts per slot
    defined(getSlot(opened.slots, 1).model.deposit, 0).count = 33;
    defined(getSlot(opened.slots, 2).model.deposit, 0).count = 66;
    // Spells: distinct status per slot
    defined(getSlot(opened.slots, 1).model.spells, 0).status = 0;
    defined(getSlot(opened.slots, 2).model.spells, 0).status = 3;

    const { slots } = await writeAndReopen(opened.slots, opened.profileNumber, opened.accountId);

    const s1 = getSlot(slots, 1);
    const s2 = getSlot(slots, 2);

    // Inventory
    expect(defined(s1.model.weapons, 0).count).toBe(77);
    expect(defined(s2.model.weapons, 0).durability).toBe(1);
    // Slot 2's weapon count should be original factory value
    expect(defined(s2.model.weapons, 0).count).toBe(defined(getExpectedModel(2).weapons, 0).count);
    // Deposit
    expect(defined(s1.model.deposit, 0).count).toBe(33);
    expect(defined(s2.model.deposit, 0).count).toBe(66);
    // Spells
    expect(defined(s1.model.spells, 0).status).toBe(0);
    expect(defined(s2.model.spells, 0).status).toBe(3);
  });

  // -------------------------------------------------------------------
  // Secondary file (04USER.DAT) per-slot name + world
  // -------------------------------------------------------------------

  test('secondary file has per-slot name at correct offsets', async () => {
    const rawFiles = createUnencryptedSaveFolder([1, 2]);
    const opened = await setupAndOpen(rawFiles);

    getSlot(opened.slots, 1).model.name = 'Alice';
    getSlot(opened.slots, 2).model.name = 'Bob';

    const { filesToWrite } = await writeSaveData(
      opened.slots,
      [],
      opened.profileNumber,
      opened.accountId,
    );
    sandbox.writeFiles(filesToWrite);

    const secBytes = sandbox.readFile('04USER.DAT');

    // Slot 1 (idx=0): name data (UTF-16LE pairs, no length prefix)
    const nameOff0 = O.SEC_NAME_BASE + 0 * O.SEC_NAME_STRIDE;
    expect(secBytes[nameOff0]).toBe('A'.charCodeAt(0));
    expect(secBytes[nameOff0 + 1]).toBe(0); // high byte of 'A'

    // Slot 2 (idx=1): name data
    const nameOff1 = O.SEC_NAME_BASE + 1 * O.SEC_NAME_STRIDE;
    expect(secBytes[nameOff1]).toBe('B'.charCodeAt(0));
    expect(secBytes[nameOff1 + 1]).toBe(0); // high byte of 'B'
  });

  test('secondary file has per-slot world at correct offsets', async () => {
    const rawFiles = createUnencryptedSaveFolder([1, 2, 3]);
    const opened = await setupAndOpen(rawFiles);

    getSlot(opened.slots, 1).model.world = 5;
    getSlot(opened.slots, 2).model.world = 7;
    getSlot(opened.slots, 3).model.world = 9;

    const { filesToWrite } = await writeSaveData(
      opened.slots,
      [],
      opened.profileNumber,
      opened.accountId,
    );
    sandbox.writeFiles(filesToWrite);

    const secBytes = sandbox.readFile('04USER.DAT');

    expect(secBytes[O.SEC_WORLD + 0 * O.SEC_NAME_STRIDE]).toBe(5);
    expect(secBytes[O.SEC_WORLD + 1 * O.SEC_NAME_STRIDE]).toBe(7);
    expect(secBytes[O.SEC_WORLD + 2 * O.SEC_NAME_STRIDE]).toBe(9);
  });

  test('secondary file per-slot name does not overflow into next slot', async () => {
    const rawFiles = createUnencryptedSaveFolder([1, 2]);
    const opened = await setupAndOpen(rawFiles);

    // Slot 1: 16-char name (maximum)
    getSlot(opened.slots, 1).model.name = 'ABCDEFGHIJKLMNOP';
    // Slot 2: short name
    getSlot(opened.slots, 2).model.name = 'Z';

    const { filesToWrite } = await writeSaveData(
      opened.slots,
      [],
      opened.profileNumber,
      opened.accountId,
    );
    sandbox.writeFiles(filesToWrite);

    const secBytes = sandbox.readFile('04USER.DAT');

    // Slot 2's name data must be intact (no overflow from slot 1's 16-char name)
    const nameOff1 = O.SEC_NAME_BASE + 1 * O.SEC_NAME_STRIDE;
    expect(secBytes[nameOff1]).toBe('Z'.charCodeAt(0));
    expect(secBytes[nameOff1 + 1]).toBe(0); // high byte of 'Z'
  });

  // -------------------------------------------------------------------
  // Full multi-slot model round-trip (all fields, all slots)
  // -------------------------------------------------------------------

  test('no-op re-save of 3 slots preserves all fields', async () => {
    const rawFiles = createUnencryptedSaveFolder([1, 2, 3]);
    const opened = await setupAndOpen(rawFiles);

    // Modify nothing — just write back
    const { slots } = await writeAndReopen(opened.slots, opened.profileNumber, opened.accountId);

    // All three slots must match factory values
    assertModelsMatch(getSlot(slots, 1).model, getExpectedModel(1));
    assertModelsMatch(getSlot(slots, 2).model, getExpectedModel(2));
    assertModelsMatch(getSlot(slots, 3).model, getExpectedModel(3));
  });
});
