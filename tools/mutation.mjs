// Each runner writes into a private staging directory on the same filesystem as its reports.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { constants } from 'node:os';
import { join } from 'node:path';

async function execute(command, args) {
  const child = spawn(command, args, { stdio: 'inherit' });
  let interrupted;
  function stop(signal) {
    interrupted = signal;
    child.kill(signal);
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const [code, signal] = await once(child, 'close');
    const reason = interrupted ?? signal;
    return reason ? 128 + constants.signals[reason] : code;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

function seed(source, destination) {
  if (existsSync(source)) copyFileSync(source, destination);
}

function hasReport(rust, report) {
  const read = (name) => JSON.parse(readFileSync(join(report, name), 'utf8'));
  if (rust) {
    const mutants = read('mutants.json');
    // An empty filter (including a completed --iterate campaign) produces no outcomes.
    if (Array.isArray(mutants) && mutants.length === 0) return false;
    const result = read('outcomes.json');
    if (
      !Array.isArray(mutants) ||
      !result.end_time ||
      result.total_mutants !== mutants.length ||
      !Array.isArray(result.outcomes) ||
      result.outcomes.length < mutants.length
    )
      throw Error('Incomplete cargo-mutants report');
  } else {
    const { files, schemaVersion } = read('mutation.json');
    if (
      !schemaVersion ||
      !files ||
      !Object.values(files).every((file) => Array.isArray(file.mutants)) ||
      !statSync(join(report, 'mutation.html')).size
    )
      throw Error('Incomplete Stryker report');
    return Object.values(files).some((file) => file.mutants.length > 0);
  }
  return true;
}

// Keep the displaced generation until every rename has succeeded.
function publish(report, latest, previous, retired) {
  const moves = [];
  function move(from, to) {
    renameSync(from, to);
    moves.push([from, to]);
  }
  try {
    if (existsSync(previous)) move(previous, retired);
    if (existsSync(latest)) move(latest, previous);
    move(report, latest);
  } catch (error) {
    for (const [from, to] of moves.reverse()) renameSync(to, from);
    throw error;
  }
}

export async function runMutation(
  suite,
  args,
  { root = 'artifacts/mutation', run = execute } = {},
) {
  if (!['frontend', 'rust'].includes(suite)) throw Error('Expected frontend or rust');
  const rust = suite === 'rust';
  const folder = join(root, suite);
  const latest = join(folder, 'latest');
  const previous = join(folder, 'previous');
  const staging = join(folder, '.staging');
  const report = join(staging, rust ? 'mutants.out' : 'report');
  const retired = join(staging, 'retired');
  mkdirSync(folder, { recursive: true });
  // Exclusive creation also prevents two runs for the same suite from rotating each other.
  try {
    mkdirSync(staging);
  } catch (error) {
    if (error.code === 'EEXIST')
      throw Error('Mutation staging directory already in use: ' + staging);
    throw error;
  }

  let published = false;
  try {
    if (rust && args.includes('--iterate')) {
      mkdirSync(report);
      for (const name of ['caught.txt', 'previously_caught.txt', 'unviable.txt'])
        seed(join(latest, name), join(report, name));
    } else if (!rust && args.includes('--incremental')) {
      seed(join(latest, 'mutation.json'), join(staging, 'incremental.json'));
    }
    const code = rust
      ? await run('cargo', [
          'mutants',
          '-p',
          'demonsave-core',
          '--gitignore=true',
          '--output',
          staging,
          ...args,
        ])
      : await run(process.execPath, [
          'node_modules/@stryker-mutator/core/bin/stryker.js',
          'run',
          'tools/config/stryker.config.json',
          ...args,
        ]);

    // cargo-mutants reports missed mutants and timeouts with 2 and 3. Stryker uses
    // 1 for a score below the threshold, but also for failures before report creation.
    if (rust ? ![0, 2, 3].includes(code) : ![0, 1].includes(code)) return code;
    if (
      args.some((arg) =>
        ['--help', '-h', '--version', '--list', '--list-files', '--dryRunOnly'].includes(arg),
      )
    )
      return code;
    if (code === 1 && !existsSync(join(report, 'mutation.json'))) return code;
    if (!hasReport(rust, report)) return code;
    publish(report, latest, previous, retired);
    published = true;
    if (import.meta.main) console.log('Mutation results saved in ' + latest);
    return code;
  } finally {
    // If rollback itself failed, leave the backup intact for recovery.
    if (published || !existsSync(retired)) rmSync(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) process.exitCode = await runMutation(process.argv[2], process.argv.slice(3));
