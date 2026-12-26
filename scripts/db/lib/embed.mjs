// Helper compartido de embeddings, Voyage AI (voyage-4-lite, 1024 dims,
// multilingue). Reemplaza a Ollama local: se llama por HTTPS, no depende de
// que esta maquina especifica tenga un servidor corriendo, y es lo mismo
// que va a usar la Fase 4 (MCP alojado en la nube) para no tener dos
// espacios vectoriales distintos conviviendo en la misma columna.
import { readFileSync } from 'node:fs';

function loadEnv() {
  const envPath = new URL('../../../.env', import.meta.url);
  return Object.fromEntries(
    readFileSync(envPath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.includes('='))
      .map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
      }),
  );
}

const env = loadEnv();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {string} text
 * @param {'query'|'document'} inputType
 * @returns {Promise<number[]>} vector de 1024 dimensiones
 */
export async function embed(text, inputType) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://api.voyageai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.VOYAGE_API_KEY}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        input: text,
        model: 'voyage-4-lite',
        input_type: inputType,
        output_dimension: 1024,
      }),
    });
    if (res.ok) {
      const { data } = await res.json();
      return data[0].embedding;
    }
    // Sin tarjeta en la cuenta de Voyage, el rate limit es 3 RPM/10K TPM (no
    // documentado en la tabla pública, solo en el texto del error 429). El
    // límite es de cuenta completa, no por script: llamadas concurrentes de
    // remember.mjs/search.mjs compiten por el mismo cupo que un batch en
    // curso. Red de seguridad para cualquier llamador: varios reintentos con
    // backoff creciente antes de rendirse.
    if (res.status === 429 && attempt <= 4) {
      const waitMs = 70_000 * attempt;
      console.error(`  (429 de Voyage, intento ${attempt}, esperando ${waitMs / 1000}s antes de reintentar)`);
      await sleep(waitMs);
      continue;
    }
    throw new Error(`Voyage embed falló: ${res.status} ${await res.text()}`);
  }
}

// La opción RERANK_PROVIDER se quitó el 2026-12-26: OpenRouter retiró el modelo
// gratis que usaba y su reemplazo no respondía. El rerank va siempre por Voyage,
// que ya hacía falta para los embeddings. Quien conserve la línea en su .env
// recibe un aviso, no un error.
const oldProvider = (env.RERANK_PROVIDER || '').trim().toLowerCase();
let warnOldProvider = oldProvider !== '' && oldProvider !== 'voyage';

/**
 * Reordena documentos por relevancia real a la query (cross-encoder), sobre
 * el candidate pool que ya trajo el RRF vector+texto.
 * @param {string} query
 * @param {string[]} documents
 * @returns {Promise<{index: number, relevance_score: number}[]>} ordenado desc por relevancia
 */
export async function rerank(query, documents) {
  if (documents.length === 0) return [];
  if (warnOldProvider) {
    warnOldProvider = false;
    console.error(`Aviso: RERANK_PROVIDER=${oldProvider} ya no existe, se usa Voyage. Borra esa línea de tu .env.`);
  }
  const res = await fetch('https://api.voyageai.com/v1/rerank', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.VOYAGE_API_KEY}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      query,
      documents,
      model: 'rerank-2.5-lite',
    }),
  });
  if (!res.ok) {
    throw new Error(`Voyage rerank falló: ${res.status} ${await res.text()}`);
  }
  const { data } = await res.json();
  return data;
}

export function toVectorLiteral(embedding) {
  return `[${embedding.join(',')}]`;
}

// Texto de IDENTIDAD de un recuerdo (nombre + alias), para el embedding que
// usa memories_match_query (2026-09-18, portado desde D:\MyBrain) -- corto a
// propósito, nunca el contenido de sus registros (eso es memories_similar,
// otro propósito). Ver comentario junto a memories_match_query en
// schema.sql para el porqué de esta distinción.
export function memoryIdentityText(name, aliases) {
  return aliases?.length ? `${name}, alias: ${aliases.join(', ')}` : name;
}

export const BATCH_DELAY_MS = 500; // con tarjeta y Tier 1 (2000 RPM), ya no hace falta el margen de 25s
