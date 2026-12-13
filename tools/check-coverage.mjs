import { readFileSync } from 'node:fs';
const { files } = JSON.parse(readFileSync('target/core-coverage.json')).data[0];
if (!files.length) throw Error('Missing coverage data');
for (const { filename, summary } of files) {
  for (const kind of ['lines', 'functions']) {
    const percent = summary[kind].percent;
    console.log(filename, kind, percent);
    if (percent < 95) process.exitCode = 1;
  }
}
