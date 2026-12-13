// Optional check that the migration ledger still enumerates the reference checkout.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
const root = resolve(process.env.DEMONSAVE_REFERENCE ?? '../DemonSave-PS3');
const temp = mkdtempSync(join(tmpdir(), 'demonsave-baseline-'));
const ledger = readFileSync('docs/test-migration.csv', 'utf8').trimEnd().split(/\r?\n/).slice(1);
const total = ledger.length;
function record(suite, name) {
  const quoted = /[",]/.test(name) ? '"' + name.replaceAll('"', '""') + '"' : name;
  const index = ledger.findIndex((row) => row.startsWith(suite + ',' + quoted + ','));
  if (index === -1) throw Error('Unmapped reference test ' + suite + ' ' + name);
  ledger.splice(index, 1);
}
try {
  for (const config of ['jest.config.js', 'jest.integration.config.js']) {
    const report = join(temp, 'results.json');
    execFileSync(
      process.execPath,
      [
        '--experimental-vm-modules',
        'node_modules/jest/bin/jest.js',
        '--config',
        config,
        '--ci',
        '--runInBand',
        '--silent',
        '--verbose=false',
        '--json',
        '--outputFile',
        report,
      ],
      { cwd: root, stdio: 'inherit' },
    );
    for (const suite of JSON.parse(readFileSync(report, 'utf8')).testResults) {
      for (const test of suite.assertionResults) {
        if (test.status !== 'passed') throw Error(test.fullName);
        record(relative(root, suite.name).split(sep).join('/'), test.fullName);
      }
    }
  }
  // The reference Tauri build generates files in its source tree. Build an isolated copy.
  for (const name of [
    'Cargo.toml',
    'Cargo.lock',
    'src',
    'build.rs',
    'tauri.conf.json',
    'capabilities',
    'icons',
  ]) {
    cpSync(join(root, 'src-tauri', name), join(temp, name), { recursive: true });
  }
  const results = execFileSync(
    'cargo',
    [
      'test',
      '--lib',
      '--locked',
      '--target-dir',
      resolve('target/reference'),
      '--',
      '--format',
      'pretty',
    ],
    { cwd: temp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  );
  for (const [, name] of results.matchAll(/^test tests::(\w+) \.\.\. ok$/gm))
    record('src-tauri/src/lib.rs', name);
  if (ledger.length) throw Error('Missing reference cases starting with ' + ledger[0]);
  console.log('All ' + total + ' original cases passed and match the migration ledger.');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
