// Anota cada búsqueda en search_log mediante log_search (schema.sql). Lo usa
// search.mjs; el conector MCP llama a la misma función desde
// supabase/functions/mcp-server/index.ts.
//
// El historial viene APAGADO: log_search no guarda nada hasta que alguien lo
// enciende con "search-log.mjs --on" o en el dashboard.
//
// SEARCH_LOG=off            no anota aunque esté encendido (pruebas y --eval)
// SEARCH_CHANNEL=dashboard  lo pone el servidor del dashboard
import { hostname } from 'node:os';

/** Devuelve el id de la búsqueda, o null si no se anotó. Nunca lanza: un fallo aquí no debe tumbar la búsqueda. */
export async function logSearch(client, s) {
  if (process.env.SEARCH_LOG === 'off') return null;
  try {
    const { rows } = await client.query({
      text: 'select log_search($1::jsonb) as id',
      values: [JSON.stringify({
        origin: hostname(),
        channel: process.env.SEARCH_CHANNEL || 'terminal',
        query: s.query,
        memories: s.memories,
        record_ids: s.records.map((r) => Number(r.id)),
        record_scores: s.records.map((r) => r.score),
        page_slugs: s.pages.map((p) => p.slug),
        page_scores: s.pages.map((p) => p.score),
        stale_count: s.staleCount,
        output_chars: s.outputChars,
        duration_ms: s.durationMs,
      })],
      query_timeout: 3000,
    });
    return rows[0].id === null ? null : Number(rows[0].id);
  } catch (e) {
    console.error(`[historial] no se pudo anotar la búsqueda: ${e.message}`);
    return null;
  }
}
