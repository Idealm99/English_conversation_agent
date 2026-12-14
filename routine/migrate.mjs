// Apply schema.sql to the Neon branch in .env.local:  npm run db
import { neon } from '@neondatabase/serverless';
import { readFileSync } from 'node:fs';

const sql = neon(process.env.DATABASE_URL);
const stmts = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
  .split(/;\s*$/m).map((s) => s.trim()).filter(Boolean);
await sql.transaction(stmts.map((s) => sql.query(s)));
console.log(`applied ${stmts.length} statements`);
