// Check all published version numbers before staging a release.
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const { version } = JSON.parse(read('package.json'));
if (!version || JSON.parse(read('src-tauri/tauri.conf.json')).version !== version)
  throw Error('Mismatch between npm and Tauri versions');
for (const path of [
  'src-tauri/Cargo.toml',
  'crates/demonsave-core/Cargo.toml',
  'crates/demonsave-wasm/Cargo.toml',
]) {
  if (read(path).match(/^version\s*=\s*"([^"]+)"/m)?.[1] !== version)
    throw Error('Check the version in ' + path);
}
console.log(version);
