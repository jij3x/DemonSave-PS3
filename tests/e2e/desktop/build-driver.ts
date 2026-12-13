import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Compile once outside the test timeout. Ask Cargo for the executable so
// custom target directories and platform-specific suffixes work unchanged.
export default async function buildDriver() {
  const { stdout } = await promisify(execFile)('cargo', [
    'build',
    '--locked',
    '-p',
    'demonsave-core',
    '--example',
    'ui_driver',
    '--message-format=json-render-diagnostics',
  ]);
  for (const line of stdout.trim().split('\n')) {
    const artifact = JSON.parse(line);
    if (artifact.target?.name === 'ui_driver' && artifact.executable) {
      process.env.DEMONSAVE_UI_DRIVER = artifact.executable;
      return;
    }
  }
  throw Error('Cargo did not report the UI driver executable');
}
