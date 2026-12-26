// On a host, certificates come from base64 variables instead of files
import fs from 'node:fs';
fs.mkdirSync('certs', { recursive: true });
for (const [name, file] of [['APPLE_CERT', 'cert.pem'], ['APPLE_KEY', 'key.pem'],
  ['APPLE_WWDR', 'wwdr.pem'], ['GOOGLE_KEY', 'google.json']]) {
  const v = process.env[`${name}_B64`];
  if (v) fs.writeFileSync(`certs/${file}`, Buffer.from(v, 'base64'));
}
