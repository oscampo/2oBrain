// Embedding de IDENTIDAD de los recuerdos (nombre + alias, ver memoryIdentityText
// en embed.mjs), el que usa memories_match_query para detectar qué recuerdo
// nombra una pregunta. Hasta v0.12.9 ningún script lo generaba al crear un
// recuerdo: había que correr embed-memories.mjs a mano, y sin él la búsqueda solo
// detecta el recuerdo por alias exacto.
//
// Se llama DESPUÉS de crear un recuerdo o de cambiarle los alias. Rellena todos los
// que falten, no solo el recién creado: así también quedan cubiertos los que cree
// una instalación sin actualizar. `refresh` son los que ya tienen embedding pero
// cambiaron de alias: el viejo se reemplaza solo cuando el nuevo ya existe, porque
// uno desactualizado sirve más que ninguno.
//
// Nunca lanza: el recuerdo ya está guardado y un fallo de Voyage no debe hacer
// parecer lo contrario. Avisa y se detiene en el primer fallo.
import { embed, toVectorLiteral, memoryIdentityText, BATCH_DELAY_MS } from './embed.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function fillMemoryEmbeddings(client, { refresh = [], all = false, onDone } = {}) {
  let done = 0;
  let total = 0;
  try {
    const { rows } = await client.query(
      `select name, aliases from memories
       where merged_into is null and (embedding is null or name = any($1) or $2)
       order by name`,
      [refresh, all],
    );
    total = rows.length;
    for (const row of rows) {
      if (done > 0) await sleep(BATCH_DELAY_MS);
      const vector = await embed(memoryIdentityText(row.name, row.aliases), 'document');
      await client.query('update memories set embedding = $1 where name = $2', [toVectorLiteral(vector), row.name]);
      done++;
      onDone?.(row.name);
    }
    return { ok: true, done, total };
  } catch (err) {
    const retry = refresh.length || all ? 'embed-memories.mjs --all' : 'embed-memories.mjs';
    console.warn(
      `Aviso: falta el embedding de identidad de ${total - done || 'algún'} recuerdo(s); la búsqueda los detecta peor ` +
        `hasta generarlo. Reintenta con: node scripts/db/${retry} (${err.message})`,
    );
    return { ok: false, done, total };
  }
}
