// Backfill del embedding de IDENTIDAD de cada recuerdo (nombre + alias),
// distinto de memories_similar (que compara contra el CONTENIDO de los
// registros de cada recuerdo, pensado para "a qué recuerdo pertenece este
// registro nuevo", no para "la pregunta nombra/parafrasea este recuerdo").
// Ver comentario en schema.sql junto a memories_match_query para el porqué:
// comparar por contenido daba ruido real (un recuerdo
// rankeaba 9no en su propia pregunta), comparar por nombre+alias separa
// bien. Texto corto a propósito (nunca todo el contenido del recuerdo), es
// la identidad, no el contenido.
//
// Los scripts que crean un recuerdo o le cambian los alias ya lo generan
// (lib/memory-embeddings.mjs); este es el reintento a mano si Voyage falló.
//
// Uso:
//   node embed-memories.mjs         genera los que falten
//   node embed-memories.mjs --all   regenera todos (alias cambiados sin regenerar)
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { fillMemoryEmbeddings } from './lib/memory-embeddings.mjs';

const envPath = new URL('../../.env', import.meta.url);
const env = Object.fromEntries(
  readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('='))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);

const client = new pg.Client({
  connectionString: env.SUPABASE_DB_URL,
  ssl: { rejectUnauthorized: false },
});
await client.connect();

const all = process.argv.includes('--all');
console.log(`Generando embeddings de identidad (Voyage), ${all ? 'todos' : 'solo los que faltan'}...`);
const result = await fillMemoryEmbeddings(client, { all, onDone: (name) => console.log(`  ${name}`) });
console.log(`\n${result.done} de ${result.total} generado(s).`);
if (!result.ok) process.exitCode = 1;
await client.end();
