/** Apply the additive creator sourcing schema to an existing MySQL database. */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import mysql from 'mysql2/promise';

const databaseUrl = process.env.MYSQL_URL;
if (!databaseUrl) throw new Error('MYSQL_URL is required');

const scriptDir = dirname(fileURLToPath(import.meta.url));
const schema = await readFile(resolve(scriptDir, '../schema/sourcing.sql'), 'utf8');
const statements = schema.split(';').map((part) => part.trim()).filter((part) => part.includes('CREATE TABLE'));
const connection = await mysql.createConnection({
  uri: databaseUrl,
  ssl: process.env.MYSQL_SSL === 'false' ? undefined : { rejectUnauthorized: false },
});
try {
  for (const statement of statements) await connection.query(statement);
  console.log(`Applied ${statements.length} sourcing tables.`);
} finally {
  await connection.end();
}
