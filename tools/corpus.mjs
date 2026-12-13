import { readFileSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
for (const file of readdirSync('fuzz/fuzz_targets')) {
  const name = file.split('.')[0];
  const key = name.startsWith('pfd')
    ? 'PARAM.PFD'
    : name.startsWith('sfo')
      ? 'PARAM.SFO'
      : 'USER.DAT';
  const raw = readFileSync(
    'crates/test-support/' + (key === 'PARAM.PFD' ? 'encrypted' : 'plain') + '.json.gz',
  );
  mkdirSync('fuzz/corpus/' + name, { recursive: true });
  if (name === 'saveapi') {
    for (const id of [0, 1, 2, 129, 130, 3, 4, 5, 133, 6, 128, 7, 64, 193]) {
      writeFileSync('fuzz/corpus/saveapi/shape-' + id, Buffer.from([id]));
    }
    continue;
  }
  writeFileSync(
    'fuzz/corpus/' + name + '/seed',
    Buffer.from(JSON.parse(gunzipSync(raw)).files[key], 'hex'),
  );
}
