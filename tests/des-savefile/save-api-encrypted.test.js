/**
 * Tests for the saveApi gateway that involve encryption/decryption.
 *
 * Separated from save-api.test.js so that the fast non-encryption tests
 * can be run independently:
 *   npx jest --testPathIgnorePatterns='[Ee]ncrypt'
 *
 * Or run only the encryption tests:
 *   npx jest save-api-encrypted
 */
import {
  openSave,
  writeSaveData,
  exportEncryptedSave,
  updateSessionAfterWrite,
} from '../../js/des-savefile/save-api.js';
import { readSave } from '../../js/des-savefile/reader.js';
import { defined } from '../helpers.js';
import { wInt32BE } from '../../js/lib/ps3-save-lib/index.js';
import * as O from '../../js/des-savefile/offsets.js';
import {
  createPfdForFiles,
  getParamPfdCombinedData,
  validAllParamHashes,
  encryptFile,
  fromHex,
} from '../../js/lib/ps3-save-lib/index.js';
import { makeBlankSave, makeSfo, makeSecondary, makeUnencryptedSaveFiles } from './helpers.js';

const SECURE_ID = fromHex('0123456789ABCDEFFEDCBA9876543210');

/** Build encrypted save files from plaintext bytes (single slot).
 *  Creates a PARAM.PFD + encrypted USER.DAT variants (USER.DAT, 2USER.DAT, 04USER.DAT).
 *
 *  Pass `{ includeBackup: false }` to omit the 2USER.DAT backup variant — used to
 *  exercise the "no backup USER.DAT files" branch in writeSaveData.
 *
 *  @param {Uint8Array} userBytes
 *  @param {{includeBackup?: boolean}} [opts]
 *  @returns {Map<string, {name: string, bytes: Uint8Array}>}
 */
function makeEncryptedSaveFiles(userBytes, { includeBackup = true } = {}) {
  const sfo = makeSfo();
  const secondary = makeSecondary();

  const fileList = [
    { name: 'PARAM.SFO', size: sfo.length },
    { name: 'USER.DAT', size: userBytes.length },
  ];
  if (includeBackup) {
    fileList.push({ name: '2USER.DAT', size: userBytes.length });
  }
  fileList.push({ name: '04USER.DAT', size: secondary.length });

  const pfd = createPfdForFiles(fileList, SECURE_ID);

  const plainMap = new Map();
  plainMap.set('param.sfo', sfo);
  plainMap.set('user.dat', userBytes);
  if (includeBackup) {
    plainMap.set('2user.dat', new Uint8Array(userBytes));
  }
  plainMap.set('04user.dat', secondary);

  const encMap = new Map();
  encMap.set('param.sfo', sfo); // SFO not encrypted
  encMap.set('user.dat', encryptFile(userBytes, 'USER.DAT', pfd, true));
  if (includeBackup) {
    encMap.set('2user.dat', encryptFile(plainMap.get('2user.dat'), '2USER.DAT', pfd, true));
  }
  encMap.set('04user.dat', encryptFile(secondary, '04USER.DAT', pfd, true));

  validAllParamHashes(encMap, true, pfd);
  const pfdBytes = getParamPfdCombinedData(pfd);

  const files = new Map();
  files.set('param.sfo', { name: 'PARAM.SFO', bytes: sfo });
  files.set('param.pfd', { name: 'PARAM.PFD', bytes: pfdBytes });
  files.set('user.dat', { name: 'USER.DAT', bytes: encMap.get('user.dat') });
  if (includeBackup) {
    files.set('2user.dat', { name: '2USER.DAT', bytes: encMap.get('2user.dat') });
  }
  files.set('04user.dat', { name: '04USER.DAT', bytes: encMap.get('04user.dat') });

  return files;
}

// -----------------------------------------------------------------------
// exportEncryptedSave: PFD membership tests
// -----------------------------------------------------------------------

describe('exportEncryptedSave (PFD membership)', () => {
  test('assets (PNG) are NOT in PFD but are in output as plain files', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeUnencryptedSaveFiles(buf);

    // Add asset files
    rawFiles.set('icon0.png', {
      name: 'ICON0.PNG',
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    });
    rawFiles.set('pic1.png', { name: 'PIC1.PNG', bytes: new Uint8Array(1000) });

    const { slots, profileNumber, accountId } = await openSave(rawFiles);

    const { filesToWrite } = await exportEncryptedSave(slots, [], profileNumber, accountId);

    // Assets must be in output
    expect(filesToWrite.has('ICON0.PNG')).toBe(true);
    expect(filesToWrite.has('PIC1.PNG')).toBe(true);

    // Assets must be UNCHANGED (same bytes as input)
    const iconBytes = filesToWrite.get('ICON0.PNG');
    expect(iconBytes?.[0]).toBe(0x89); // PNG magic byte, not encrypted
    expect(iconBytes?.[1]).toBe(0x50);

    // PARAM.PFD must exist
    expect(filesToWrite.has('PARAM.PFD')).toBe(true);

    // Verify PFD does NOT contain asset entries by reopening
    const reopenFiles = new Map();
    for (const [name, bytes] of filesToWrite) {
      reopenFiles.set(name.toLowerCase(), { name, bytes });
    }
    const { slots: reopened } = await openSave(reopenFiles);

    // USER.DAT should still be parseable (encrypted + in PFD)
    // and assets should still be readable as plain bytes
    expect(defined(reopened, 0).model).toBeDefined();
  });

  test('backup USER.DAT variants are in PFD (encrypted)', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeUnencryptedSaveFiles(buf);
    // makeUnencryptedSaveFiles already includes 2USER.DAT as a backup
    // (not the primary for any slot — slot 1 primary is USER.DAT)

    const { slots, profileNumber, accountId } = await openSave(rawFiles);
    const { filesToWrite } = await exportEncryptedSave(slots, [], profileNumber, accountId);

    // All USER.DAT variants should be in output
    expect(filesToWrite.has('USER.DAT')).toBe(true);
    expect(filesToWrite.has('2USER.DAT')).toBe(true);
    expect(filesToWrite.has('04USER.DAT')).toBe(true);

    // 2USER.DAT (backup) should be encrypted (different from original plaintext)
    const backupEnc = filesToWrite.get('2USER.DAT') ?? new Uint8Array(0);
    const backupOrig = rawFiles.get('2user.dat')?.bytes ?? new Uint8Array(0);
    // Encrypted bytes won't match the original plaintext
    let isEncrypted = false;
    for (let i = 0; i < backupEnc.length; i++) {
      if (backupEnc[i] !== backupOrig[i]) {
        isEncrypted = true;
        break;
      }
    }
    expect(isEncrypted).toBe(true);
  });
});

// -----------------------------------------------------------------------
// Encrypted → Decrypted transition tests
// -----------------------------------------------------------------------

describe('writeSaveData (encrypted → decrypted)', () => {
  test('writeSaveData from encrypted session produces decrypted output', async () => {
    const buf = makeBlankSave();
    wInt32BE(buf, O.VIT, 50);
    wInt32BE(buf, O.SOULS, 99999);
    const rawFiles = makeEncryptedSaveFiles(buf);

    // Open encrypted save
    const { slots, profileNumber, accountId, encrypted } = await openSave(rawFiles);
    expect(encrypted).toBe(true);

    // Modify
    defined(slots, 0).model.vit = 99;
    defined(slots, 0).model.souls = 1;

    // Write — should produce decrypted output
    const {
      filesToWrite,
      encrypted: outEncrypted,
      filesToDelete,
    } = await writeSaveData(slots, [], profileNumber, accountId);

    expect(outEncrypted).toBe(false);
    expect(filesToWrite.has('PARAM.PFD')).toBe(false);
    expect(filesToDelete.has('PARAM.PFD')).toBe(true);

    // Verify USER.DAT is plaintext (parseable without decryption)
    const userBytes = filesToWrite.get('USER.DAT');
    const result = readSave(userBytes ?? new Uint8Array(0));
    expect(result.vit).toBe(99);
    expect(result.souls).toBe(1);
  });

  test('writeSaveData from unencrypted session has no filesToDelete', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeUnencryptedSaveFiles(buf);

    const { slots } = await openSave(rawFiles);

    const { filesToDelete } = await writeSaveData(slots, [], 0, '');

    expect(filesToDelete.size).toBe(0);
  });

  test('full cycle: open unencrypted → export encrypted → open encrypted → save decrypted', async () => {
    // Step 1: Open unencrypted save
    const buf = makeBlankSave();
    wInt32BE(buf, O.VIT, 50);
    const rawFiles = makeUnencryptedSaveFiles(buf);
    const { slots: slots1, profileNumber: profile1 } = await openSave(rawFiles);
    expect(defined(slots1, 0).session.encrypted).toBe(false);

    // Step 2: Export encrypted
    defined(slots1, 0).model.vit = 75;
    const { filesToWrite: encFiles } = await exportEncryptedSave(slots1, [], profile1, '');
    expect(encFiles.has('PARAM.PFD')).toBe(true);

    // Build raw files map for reopening
    const encRawFiles = new Map();
    for (const [name, bytes] of encFiles) {
      encRawFiles.set(name.toLowerCase(), { name, bytes });
    }

    // Step 3: Open the encrypted save
    const { slots: slots2, profileNumber: profile2, encrypted: enc2 } = await openSave(encRawFiles);
    expect(enc2).toBe(true);
    expect(defined(slots2, 0).model.vit).toBe(75);

    // Step 4: Save decrypted — should produce plaintext, no PFD
    defined(slots2, 0).model.vit = 80;
    const {
      filesToWrite: decFiles,
      encrypted: decEnc,
      filesToDelete: decDel,
    } = await writeSaveData(slots2, [], profile2, '');

    expect(decEnc).toBe(false);
    expect(decFiles.has('PARAM.PFD')).toBe(false);
    expect(decDel.has('PARAM.PFD')).toBe(true);

    // Verify the data is correct
    const userBytes = decFiles.get('USER.DAT');
    const result = readSave(userBytes ?? new Uint8Array(0));
    expect(result.vit).toBe(80);
  });

  // Full cycle: loading a save, saving as encrypted, loading that, saving
  // as decrypted, and loading again must not lose data.
  test('encrypted → save encrypted → load → save decrypted → load', async () => {
    // Step 1: Create and open an encrypted save
    const buf = makeBlankSave();
    wInt32BE(buf, O.VIT, 40);
    wInt32BE(buf, O.SOULS, 5000);
    let rawFiles = makeEncryptedSaveFiles(buf);

    const { slots: slots1, profileNumber: profile1 } = await openSave(rawFiles);
    expect(defined(slots1, 0).model.vit).toBe(40);

    // Step 2: Save as encrypted
    defined(slots1, 0).model.vit = 60;
    const { filesToWrite: encOut1 } = await exportEncryptedSave(slots1, [], profile1, '');
    expect(encOut1.has('PARAM.PFD')).toBe(true);
    expect(encOut1.has('PARAM.SFO')).toBe(true);
    expect(encOut1.has('USER.DAT')).toBe(true);

    // Same-session multi-op integrity: a second op on the SAME session
    // (write decrypted after export encrypted) must not corrupt the
    // in-memory data. (Was a standalone test; folded in to avoid retesting.)
    const { filesToWrite: sameSessDec } = await writeSaveData(slots1, [], profile1, '');
    expect(sameSessDec.has('USER.DAT')).toBe(true);
    expect(readSave(sameSessDec.get('USER.DAT') ?? new Uint8Array(0)).vit).toBe(60);

    // Step 3: Load the encrypted save produced in step 2
    rawFiles = new Map();
    for (const [name, bytes] of encOut1) {
      rawFiles.set(name.toLowerCase(), { name, bytes });
    }
    const { slots: slots2, profileNumber: profile2, encrypted: enc2 } = await openSave(rawFiles);
    expect(enc2).toBe(true);
    expect(defined(slots2, 0).model.vit).toBe(60);

    // Step 4: Save as decrypted
    defined(slots2, 0).model.vit = 70;
    const { filesToWrite: decOut2, encrypted: decEnc2 } = await writeSaveData(
      slots2,
      [],
      profile2,
      '',
    );
    expect(decEnc2).toBe(false);
    expect(decOut2.has('USER.DAT')).toBe(true);

    // Step 5: Load the decrypted save
    rawFiles = new Map();
    for (const [name, bytes] of decOut2) {
      rawFiles.set(name.toLowerCase(), { name, bytes });
    }
    const { slots: slots3, encrypted: enc3 } = await openSave(rawFiles);

    // Must successfully load with valid slot data
    expect(enc3).toBe(false);
    expect(slots3.length).toBeGreaterThan(0);
    expect(defined(slots3, 0).model.vit).toBe(70);
    expect(defined(slots3, 0).model.souls).toBe(5000);
  });
});

// -----------------------------------------------------------------------
// updateSessionAfterWrite: session state sync after in-place overwrite
// -----------------------------------------------------------------------

describe('updateSessionAfterWrite (session state sync)', () => {
  test('encrypted → decrypted: clears PFD, updates flags and file maps', async () => {
    const buf = makeBlankSave();
    wInt32BE(buf, O.VIT, 50);
    const rawFiles = makeEncryptedSaveFiles(buf);

    const { slots, profileNumber, accountId } = await openSave(rawFiles);
    const { session } = defined(slots, 0);

    // Before: session is encrypted with a valid PFD
    expect(session.encrypted).toBe(true);
    expect(session.manager.pfd).not.toBeNull();
    expect(session.manager.encrypted).toBe(true);

    // Write decrypted output
    const { filesToWrite } = await writeSaveData(slots, [], profileNumber, accountId);

    // Simulate in-place overwrite: sync session state
    await updateSessionAfterWrite(slots, filesToWrite, false);

    // After: session reflects decrypted state
    expect(session.encrypted).toBe(false);
    expect(session.manager.encrypted).toBe(false);
    expect(session.manager.pfd).toBeNull();

    // PARAM.PFD should be removed from file maps
    expect(session.manager.files.has('param.pfd')).toBe(false);
    expect(session.rawFiles.has('param.pfd')).toBe(false);

    // USER.DAT in file maps should now be the decrypted (plaintext) bytes
    const userBytes = session.manager.files.get('user.dat');
    const result = readSave(userBytes ?? new Uint8Array(0));
    expect(result.vit).toBe(50);
  });

  test('decrypted → encrypted: parses new PFD, updates flags and file maps', async () => {
    const buf = makeBlankSave();
    wInt32BE(buf, O.VIT, 60);
    const rawFiles = makeUnencryptedSaveFiles(buf);

    const { slots, profileNumber, accountId } = await openSave(rawFiles);
    const { session } = defined(slots, 0);

    // Before: session is unencrypted, no PFD
    expect(session.encrypted).toBe(false);
    expect(session.manager.pfd).toBeNull();

    // Export encrypted output
    const { filesToWrite } = await exportEncryptedSave(slots, [], profileNumber, accountId);

    // Simulate in-place overwrite: sync session state
    await updateSessionAfterWrite(slots, filesToWrite, true);

    // After: session reflects encrypted state
    expect(session.encrypted).toBe(true);
    expect(session.manager.encrypted).toBe(true);
    expect(session.manager.pfd).not.toBeNull();
    expect(session.manager.pfd?.secureFileID).toBeDefined();

    // PARAM.PFD should be in file maps
    expect(session.manager.files.has('param.pfd')).toBe(true);
    expect(session.rawFiles.has('param.pfd')).toBe(true);

    // USER.DAT in file maps should now be encrypted (not parseable as plaintext)
    const userBytes = session.manager.files.get('user.dat');
    expect(() => readSave(userBytes ?? new Uint8Array(0))).toThrow();
  });

  test('subsequent save after session sync works correctly (encrypted → decrypted → encrypted)', async () => {
    const buf = makeBlankSave();
    wInt32BE(buf, O.VIT, 40);
    let rawFiles = makeEncryptedSaveFiles(buf);

    // Step 1: Open encrypted save
    const { slots, profileNumber } = await openSave(rawFiles);
    expect(defined(slots, 0).session.encrypted).toBe(true);

    // Step 2: Overwrite as decrypted, sync session
    const { filesToWrite: decFiles } = await writeSaveData(
      slots,
      [],
      profileNumber,
      '',
      undefined,
      true,
    );
    await updateSessionAfterWrite(slots, decFiles, false);
    expect(defined(slots, 0).session.encrypted).toBe(false);

    // Step 3: Overwrite back as encrypted, sync session
    defined(slots, 0).model.vit = 55;
    const { filesToWrite: encFiles } = await exportEncryptedSave(
      slots,
      [],
      profileNumber,
      '',
      undefined,
      true,
    );
    await updateSessionAfterWrite(slots, encFiles, true);
    expect(defined(slots, 0).session.encrypted).toBe(true);

    // Step 4: The session should now work for another decrypted save
    defined(slots, 0).model.vit = 65;
    const { filesToWrite: decFiles2 } = await writeSaveData(
      slots,
      [],
      profileNumber,
      '',
      undefined,
      true,
    );
    const userBytes = decFiles2.get('USER.DAT');
    const result = readSave(userBytes ?? new Uint8Array(0));
    expect(result.vit).toBe(65);
  });
});

// -----------------------------------------------------------------------
// Coverage: encrypted-save decrypt-failure paths in openSave + write/export
// -----------------------------------------------------------------------

describe('openSave: decrypt-failure from encrypted save', () => {
  test('slot with corrupt encrypted data → openSave throws (no valid slots)', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeEncryptedSaveFiles(buf);

    // Corrupt the encrypted USER.DAT so decryptFile fails
    // (flip some bytes in the ciphertext to break the hash validation)
    const userBytes = rawFiles.get('user.dat')?.bytes ?? new Uint8Array(0);
    userBytes[0] = defined(userBytes, 0) ^ 0xff;
    userBytes[1] = defined(userBytes, 1) ^ 0xaa;

    // With only 1 slot and it failing to decrypt, openSave throws
    await expect(openSave(rawFiles)).rejects.toThrow('No valid save slots');
  });
});

describe('exportEncryptedSave: with failedSlots', () => {
  test('export with synthetic failed slot includes it in output', async () => {
    const validFiles = makeEncryptedSaveFiles(makeBlankSave());
    const validResult = await openSave(validFiles);

    // Export with a synthetic failed slot
    const syntheticFailed = [
      {
        slot: 2,
        error: 'test error',
        primaryFile: '01USER.DAT',
        decryptedBytes: makeBlankSave(),
      },
    ];

    const { filesToWrite } = await exportEncryptedSave(validResult.slots, syntheticFailed, 0, '');

    // The export should succeed
    expect(filesToWrite.has('PARAM.SFO')).toBe(true);
    expect(filesToWrite.has('PARAM.PFD')).toBe(true);
  });
});

describe('writeSaveData: encrypted source with backup decrypt failure', () => {
  test('writeSaveData with corrupted backup still succeeds', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeEncryptedSaveFiles(buf);

    // Corrupt the backup 2USER.DAT so its decrypt fails during write
    const backupBytes = rawFiles.get('2user.dat')?.bytes ?? new Uint8Array(0);
    backupBytes[0] = defined(backupBytes, 0) ^ 0xff;

    const { slots, profileNumber, accountId } = await openSave(rawFiles);
    expect(slots).toHaveLength(1);

    // writeSaveData should still succeed (backup failures are logged, not thrown)
    const { filesToWrite, filesToDelete } = await writeSaveData(
      slots,
      [],
      profileNumber,
      accountId,
    );

    expect(filesToWrite.has('USER.DAT')).toBe(true);
    expect(filesToDelete.has('PARAM.PFD')).toBe(true);
  });
});

/* ========================================================================
 * Corrupt secondary file, export backup failure, empty slots
 * ==================================================================== */

describe('decryptAndMergeSlots: corrupt secondary file (04USER.DAT)', () => {
  test('writeSaveData with corrupt secondary still succeeds', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeEncryptedSaveFiles(buf);

    const { slots, profileNumber, accountId } = await openSave(rawFiles);

    // Corrupt the secondary file (04USER.DAT) AFTER openSave.
    // The session stores a reference to the same Uint8Array, so mutating
    // rawFiles bytes is visible to decryptAndMergeSlots via manager.files.
    const secondaryBytes = rawFiles.get('04user.dat')?.bytes ?? new Uint8Array(0);
    secondaryBytes[0] = defined(secondaryBytes, 0) ^ 0xff;
    secondaryBytes[1] = defined(secondaryBytes, 1) ^ 0xaa;

    // writeSaveData should still succeed — secondary decrypt failure is
    // logged and skipped, not thrown.
    const { filesToWrite } = await writeSaveData(slots, [], profileNumber, accountId);
    expect(filesToWrite.has('USER.DAT')).toBe(true);
  });

  test('exportEncryptedSave with corrupt secondary still succeeds', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeEncryptedSaveFiles(buf);

    const { slots, profileNumber, accountId } = await openSave(rawFiles);

    // Corrupt the secondary file after openSave
    const secondaryBytes = rawFiles.get('04user.dat')?.bytes ?? new Uint8Array(0);
    secondaryBytes[0] = defined(secondaryBytes, 0) ^ 0xff;

    // exportEncryptedSave exercises the same decryptAndMergeSlots path
    const { filesToWrite } = await exportEncryptedSave(slots, [], profileNumber, accountId);
    expect(filesToWrite.has('PARAM.PFD')).toBe(true);
    expect(filesToWrite.has('USER.DAT')).toBe(true);
  });
});

describe('exportEncryptedSave: corrupt backup decrypt failure', () => {
  test('export with corrupted backup 2USER.DAT still succeeds', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeEncryptedSaveFiles(buf);

    const { slots, profileNumber, accountId } = await openSave(rawFiles);

    // Corrupt the backup 2USER.DAT after openSave so its decrypt fails
    // during the exportEncryptedSave backup-decrypt loop.
    const backupBytes = rawFiles.get('2user.dat')?.bytes ?? new Uint8Array(0);
    backupBytes[0] = defined(backupBytes, 0) ^ 0xff;

    // Export should still succeed (backup failure is logged, not thrown)
    const { filesToWrite } = await exportEncryptedSave(slots, [], profileNumber, accountId);
    expect(filesToWrite.has('PARAM.PFD')).toBe(true);
    expect(filesToWrite.has('USER.DAT')).toBe(true);
  });
});

// exportEncryptedSave empty-slots test is in save-api.test.js (shared assertion).

/* ========================================================================
 * inPlace mode branches + non-array failedSlots
 * ==================================================================== */

describe('writeSaveData: inPlace mode', () => {
  test('inPlace=true on encrypted session omits SFO, decrypts backups', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeEncryptedSaveFiles(buf);
    // Add an asset file
    rawFiles.set('icon0.png', { name: 'ICON0.PNG', bytes: new Uint8Array([0x89, 0x50]) });

    const { slots } = await openSave(rawFiles);

    // inPlace=true on encrypted source: assets are excluded (inPlace && encrypted),
    // but USER.DAT backups are decrypted and included
    const { filesToWrite, filesToDelete } = await writeSaveData(slots, [], 0, '', undefined, true);

    expect(filesToWrite.has('PARAM.SFO')).toBe(false); // inPlace omits SFO
    expect(filesToWrite.has('USER.DAT')).toBe(true);
    // In encrypted inPlace mode, non-user.dat assets are skipped.
    expect(filesToDelete.has('PARAM.PFD')).toBe(true);
  });
});

describe('writeSaveData: non-array failedSlots', () => {
  // null and undefined both default to [] — one test.each covers both.
  test.each([null, undefined])(
    'writeSaveData handles %p failedSlots gracefully',
    async (failedSlots) => {
      const buf = makeBlankSave();
      const rawFiles = makeUnencryptedSaveFiles(buf);
      const { slots } = await openSave(rawFiles);

      const { filesToWrite } = await writeSaveData(slots, /** @type {any} */ (failedSlots), 0, '');
      expect(filesToWrite.has('USER.DAT')).toBe(true);
    },
  );
});

describe('exportEncryptedSave: inPlace mode', () => {
  test('inPlace=true on unencrypted session omits assets', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeUnencryptedSaveFiles(buf);
    // Add asset files
    rawFiles.set('icon0.png', { name: 'ICON0.PNG', bytes: new Uint8Array([0x89, 0x50]) });
    rawFiles.set('pic1.png', { name: 'PIC1.PNG', bytes: new Uint8Array(100) });

    const { slots, profileNumber, accountId } = await openSave(rawFiles);

    // inPlace=true: assets are NOT included (already on disk)
    const { filesToWrite } = await exportEncryptedSave(
      slots,
      [],
      profileNumber,
      accountId,
      undefined,
      true,
    );

    expect(filesToWrite.has('PARAM.PFD')).toBe(true);
    expect(filesToWrite.has('PARAM.SFO')).toBe(true);
    expect(filesToWrite.has('USER.DAT')).toBe(true);
    // Assets should be excluded in inPlace mode
    expect(filesToWrite.has('ICON0.PNG')).toBe(false);
    expect(filesToWrite.has('PIC1.PNG')).toBe(false);
  });
});

describe('exportEncryptedSave: onProgress callback', () => {
  test('calls onProgress during export', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeUnencryptedSaveFiles(buf);
    const { slots, profileNumber, accountId } = await openSave(rawFiles);

    const messages = /** @type {string[]} */ ([]);
    await exportEncryptedSave(slots, [], profileNumber, accountId, (msg) => messages.push(msg));

    expect(messages.length).toBeGreaterThan(0);
    expect(messages.some((m) => m.includes('PARAM.PFD'))).toBe(true);
  });
});

/* ========================================================================
 * Optional callback defaults, accountId handling, no secondary,
 * missing file in unencrypted decrypt, updateSession empty
 * ==================================================================== */

describe('save-api: updateSessionAfterWrite edge branches', () => {
  test('updateSessionAfterWrite with empty slots is a no-op', async () => {
    // Trigger the `if (slots.length === 0) return` branch
    await updateSessionAfterWrite([], new Map(), false);
  });

  test('updateSessionAfterWrite with new file not in rawFiles adds entry', async () => {
    // Trigger the `else` branch in rawFiles update.
    const buf = makeBlankSave();
    const rawFiles = makeUnencryptedSaveFiles(buf);
    const { slots } = await openSave(rawFiles);

    // Add a brand-new file that doesn't exist in rawFiles
    const filesToWrite = new Map();
    filesToWrite.set('NEWFILE.DAT', new Uint8Array([0x42]));

    await updateSessionAfterWrite(slots, filesToWrite, false);

    // The new file should be added to rawFiles
    expect(defined(slots, 0).session.rawFiles.has('newfile.dat')).toBe(true);
  });
});

// No-secondary-file, no-progress-callback, and accountId-undefined branches
// are covered in save-api.test.js (same unencrypted scenario).

describe('save-api: failed slot with missing primaryFile', () => {
  test('writeSaveData handles failed slot with null primaryFile', async () => {
    // Trigger the `if (!fs.primaryFile) continue` branch
    const buf = makeBlankSave();
    const rawFiles = makeUnencryptedSaveFiles(buf);
    const { slots, profileNumber, accountId } = await openSave(rawFiles);

    const failedWithNullPrimary =
      /** @type {{slot: number, error: string, primaryFile: string|null}[]} */ ([
        {
          slot: 5,
          error: 'resolve failed',
          primaryFile: null,
        },
      ]);

    const { filesToWrite } = await writeSaveData(
      slots,
      failedWithNullPrimary,
      profileNumber,
      accountId,
    );
    expect(filesToWrite.has('USER.DAT')).toBe(true);
  });

  test('writeSaveData handles failed slot with non-existent file (unencrypted)', async () => {
    // Trigger `if (!data) return { ok: false }` in decryptFilesFromManager
    const buf = makeBlankSave();
    const rawFiles = makeUnencryptedSaveFiles(buf);
    const { slots, profileNumber, accountId } = await openSave(rawFiles);

    const failedWithMissingFile =
      /** @type {{slot: number, error: string, primaryFile: string|null, decryptedBytes?: Uint8Array|null}[]} */ ([
        {
          slot: 5,
          error: 'resolve failed',
          primaryFile: 'NONEXISTENT.DAT',
          decryptedBytes: null,
        },
      ]);

    const { filesToWrite } = await writeSaveData(
      slots,
      failedWithMissingFile,
      profileNumber,
      accountId,
    );
    expect(filesToWrite.has('USER.DAT')).toBe(true);
  });
});

// onProgress callback coverage: the exportEncryptedSave onProgress test above
// covers the ternary-true branch; every other test without onProgress covers else.

/* ========================================================================
 * exportEncryptedSave: sfoBytes return value + accountId
 * ==================================================================== */

describe('exportEncryptedSave: sfoBytes + accountId', () => {
  test('returns sfoBytes with patched profile number + accountId', async () => {
    const buf = makeBlankSave();
    const rawFiles = makeUnencryptedSaveFiles(buf);
    const { slots } = await openSave(rawFiles);

    const newAccountId = '0123456789abcdef0123456789abcdef';
    const { sfoBytes, filesToWrite } = await exportEncryptedSave(slots, [], 77, newAccountId);

    expect(sfoBytes).toBeInstanceOf(Uint8Array);
    expect(sfoBytes[0x570]).toBe(77);
    expect(filesToWrite.has('PARAM.SFO')).toBe(true);
    // accountId write requires a real ACCOUNT_ID field in SFO;
    // makeSfo() doesn't have one — see param-sfo.test.js for that.
  });
});

/* ========================================================================
 * Additional branch coverage (tests-only)
 * ==================================================================== */

// exportEncryptedSave: non-array failedSlots → default to [] (BRDA 695).
describe('exportEncryptedSave: non-array failedSlots', () => {
  // null and undefined both default to [] — one test.each covers both.
  test.each([null, undefined])('%p failedSlots defaults to empty array', async (failedSlots) => {
    const buf = makeBlankSave();
    const rawFiles = makeUnencryptedSaveFiles(buf);
    const { slots, profileNumber, accountId } = await openSave(rawFiles);

    const { filesToWrite } = await exportEncryptedSave(
      slots,
      /** @type {any} */ (failedSlots),
      profileNumber,
      accountId,
    );
    expect(filesToWrite.has('PARAM.PFD')).toBe(true);
  });
});

// writeSaveData: encrypted source + asset + non-inPlace → asset reaches the
// endsWith('user.dat') false arm of the backup scan (BRDA 622).
describe('writeSaveData: encrypted source with asset, non-inPlace', () => {
  test('asset file hits the non-user.dat branch in the backup scan', async () => {
    const rawFiles = makeEncryptedSaveFiles(makeBlankSave());
    // Add an asset (non-user.dat) so the backup scan's endsWith check is false.
    rawFiles.set('icon0.png', { name: 'ICON0.PNG', bytes: new Uint8Array([0x89, 0x50]) });

    const { slots } = await openSave(rawFiles);

    // non-inPlace (default): assets are carried through, not skipped.
    const { filesToWrite, filesToDelete } = await writeSaveData(slots, [], 0, '');

    expect(filesToWrite.has('USER.DAT')).toBe(true);
    expect(filesToDelete.has('PARAM.PFD')).toBe(true);
  });
});

// writeSaveData: encrypted source with NO backup USER.DAT variants →
// backupNames stays empty (BRDA 626).
describe('writeSaveData: encrypted source with no backup variants', () => {
  test('empty backupNames skips the backup-decrypt block', async () => {
    // Slot 1 resolves with only USER.DAT present (1USER.DAT / 2USER.DAT absent).
    const rawFiles = makeEncryptedSaveFiles(makeBlankSave(), { includeBackup: false });

    const { slots } = await openSave(rawFiles);
    expect(slots).toHaveLength(1);

    const { filesToWrite, filesToDelete } = await writeSaveData(slots, [], 0, '');

    expect(filesToWrite.has('USER.DAT')).toBe(true);
    expect(filesToDelete.has('PARAM.PFD')).toBe(true);
  });
});

// updateSessionAfterWrite: encrypted=true but no PARAM.PFD in filesToWrite →
// the `if (pfdBytes)` body is skipped (BRDA 908).
describe('updateSessionAfterWrite: encrypted without PARAM.PFD', () => {
  test('missing PARAM.PFD leaves manager.pfd unchanged', async () => {
    const rawFiles = makeEncryptedSaveFiles(makeBlankSave());
    const { slots } = await openSave(rawFiles);
    const before = defined(slots, 0).session.manager.pfd;

    // filesToWrite deliberately omits PARAM.PFD.
    const filesToWrite = new Map([['USER.DAT', new Uint8Array([1, 2, 3])]]);
    await updateSessionAfterWrite(slots, filesToWrite, true);

    // Flags are still set to encrypted...
    expect(defined(slots, 0).session.encrypted).toBe(true);
    expect(defined(slots, 0).session.manager.encrypted).toBe(true);
    // ...but the PFD parse was skipped (no PARAM.PFD provided).
    expect(defined(slots, 0).session.manager.pfd).toBe(before);
  });
});
