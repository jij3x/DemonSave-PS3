// Debian collapses hyphens and spaces in product names. Use an independent
// packaging name on Linux without changing the compiled application identity.
import { execFileSync } from 'node:child_process';
const args = process.argv.slice(2);
function tauri(...command) {
  execFileSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', ...command], {
    stdio: 'inherit',
  });
}
if (process.platform !== 'linux' || args.includes('--no-bundle')) {
  tauri('build', ...args);
} else {
  const flags = args.includes('--debug') ? ['--debug'] : [];
  tauri('build', '--no-bundle', ...flags);
  tauri(
    'bundle',
    '--config',
    'src-tauri/linux-bundle.json',
    ...(args.includes('--bundles') ? args : [...args, '--bundles', 'deb,rpm']),
  );
}
