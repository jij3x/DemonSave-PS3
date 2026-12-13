// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMutation } from '../../tools/mutation.mjs';

vi.mock('node:fs', async (original) => {
  const fs = await original();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ds-mutation-'));
});
afterEach(() => {
  renameSync.mockReset();
  rmSync(root, { recursive: true, force: true });
});

function writeReport(suite, id) {
  const rust = suite === 'rust';
  const dir = join(root, suite, '.staging', rust ? 'mutants.out' : 'report');
  mkdirSync(dir, { recursive: true });
  if (rust) {
    writeFileSync(join(dir, 'mutants.json'), JSON.stringify([{ id }]));
    writeFileSync(
      join(dir, 'outcomes.json'),
      JSON.stringify({
        end_time: '2026-01-01T00:00:00Z',
        total_mutants: 1,
        outcomes: [{ id }],
      }),
    );
    writeFileSync(join(dir, 'caught.txt'), id);
  } else {
    writeFileSync(join(dir, 'mutation.html'), id);
    writeFileSync(
      join(dir, 'mutation.json'),
      JSON.stringify({
        schemaVersion: '1',
        files: { 'app.ts': { mutants: [{ id }] } },
      }),
    );
  }
  return dir;
}

function complete(suite, id, code = 0) {
  return runMutation(suite, [], {
    root,
    run: () => {
      writeReport(suite, id);
      return code;
    },
  });
}

function history(suite) {
  const file = suite === 'rust' ? 'caught.txt' : 'mutation.html';
  return readdirSync(join(root, suite))
    .sort()
    .map((name) => {
      expect(['latest', 'previous']).toContain(name);
      return readFileSync(join(root, suite, name, file), 'utf8');
    });
}

describe.each(['frontend', 'rust'])('%s mutation reports', (suite) => {
  it('keeps only two generations including completed runs with findings', async () => {
    await complete(suite, 'first');
    expect(history(suite)).toEqual(['first']);
    const code = suite === 'rust' ? 2 : 1;
    expect(await complete(suite, 'second', code)).toBe(code);
    expect(history(suite)).toEqual(['second', 'first']);
    await complete(suite, 'third', suite === 'rust' ? 3 : 0);
    expect(history(suite)).toEqual(['third', 'second']);
  });

  it('leaves completed reports intact on interruption, startup or validation failure', async () => {
    await complete(suite, 'first');
    await complete(suite, 'second');
    expect(await complete(suite, 'interrupted', 130)).toBe(130);
    const fail = (run) => runMutation(suite, [], { root, run });
    await expect(
      fail(() => {
        throw Error('spawn failed');
      }),
    ).rejects.toThrow('spawn failed');
    await expect(
      fail(() => {
        const report = writeReport(suite, 'incomplete');
        writeFileSync(join(report, suite === 'rust' ? 'outcomes.json' : 'mutation.json'), '{}');
        return 0;
      }),
    ).rejects.toThrow('Incomplete');
    expect(history(suite)).toEqual(['second', 'first']);
  });

  it('restores both generations if the final rename fails', async () => {
    await complete(suite, 'first');
    await complete(suite, 'second');
    const move = renameSync.getMockImplementation();
    renameSync
      .mockImplementationOnce(move)
      .mockImplementationOnce(move)
      .mockImplementationOnce(() => {
        throw Error('locked');
      });
    await expect(complete(suite, 'third')).rejects.toThrow('locked');
    expect(history(suite)).toEqual(['second', 'first']);
  });

  it('blocks overlapping runs of this suite while allowing the other suite', async () => {
    const other = suite === 'rust' ? 'frontend' : 'rust';
    await runMutation(suite, [], {
      root,
      run: async () => {
        await expect(complete(suite, 'blocked')).rejects.toThrow('already in use');
        await complete(other, 'independent');
        writeReport(suite, 'running');
        return 0;
      },
    });
    expect(history(suite)).toEqual(['running']);
    expect(history(other)).toEqual(['independent']);
  });
});

it('seeds Rust iteration from latest and skips rotation for listings and empty filters', async () => {
  await complete('rust', 'first');
  const seed = join(root, 'rust', '.staging', 'mutants.out');
  await runMutation('rust', ['--iterate', '--list'], {
    root,
    run: (command, args) => {
      expect(command).toBe('cargo');
      expect(args.slice(-2)).toEqual(['--iterate', '--list']);
      expect(readFileSync(join(seed, 'caught.txt'), 'utf8')).toBe('first');
      expect(existsSync(join(seed, 'outcomes.json'))).toBe(false);
      return 0;
    },
  });
  await runMutation('rust', ['--iterate'], {
    root,
    run: () => {
      writeFileSync(join(seed, 'mutants.json'), '[]');
      return 0;
    },
  });
  expect(history('rust')).toEqual(['first']);
});

it('keeps Stryker incremental state separate from the published report', async () => {
  await complete('frontend', 'first');
  await runMutation('frontend', ['--incremental', '--dryRunOnly'], {
    root,
    run: () => {
      const seed = join(root, 'frontend', '.staging', 'incremental.json');
      expect(readFileSync(seed, 'utf8')).toContain('first');
      writeFileSync(seed, 'partial');
      return 0;
    },
  });
  expect(history('frontend')).toEqual(['first']);
  expect(readFileSync(join(root, 'frontend', 'latest', 'mutation.json'), 'utf8')).toContain(
    'first',
  );
});
