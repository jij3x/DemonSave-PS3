import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
for (const file of readdirSync('fuzz/fuzz_targets')) {
  const name = file.split('.')[0];
  execFileSync('fuzz/target/debug/' + name, ['-runs=25', 'fuzz/corpus/' + name], {
    stdio: 'inherit',
  });
}
