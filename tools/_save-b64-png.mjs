import fs from 'node:fs';

const src = process.argv[2];
const dest = process.argv[3];
const j = JSON.parse(fs.readFileSync(src, 'utf8'));
const b64 = j.data || (j.result && j.result.data);
if (!b64 || typeof b64 !== 'string') {
  console.error('keys', Object.keys(j), j.result && Object.keys(j.result));
  process.exit(1);
}
const buf = Buffer.from(b64, 'base64');
fs.writeFileSync(dest, buf);
console.log('wrote', dest, buf.length);
