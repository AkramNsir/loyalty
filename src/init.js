// Creates the tables on first start
import fs from 'node:fs';
import { q } from './db.js';
const [{ t }] = await q("SELECT to_regclass('businesses') AS t");
if (!t) await q(fs.readFileSync('schema.sql', 'utf8'));
await q(fs.readFileSync('migrate.sql', 'utf8'));
process.exit(0);
