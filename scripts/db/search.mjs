// Búsqueda híbrida (vector + texto completo) contra Supabase, sobre pages
// y records a la vez. Uso: node search.mjs "tu pregunta" [--include-dashboard-log] [--full]
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { embed, toVectorLiteral, rerank } from './lib/embed.mjs';
import { rankPages, relevantPages, pageExcerpt } from './lib/page-fragments.mjs';
import { logSearch } from './lib/search-log.mjs';

// Excluye por defecto la página projects/segundo-cerebro-dashboard-log
// (bitácora de construcción del dashboard, 28-ago-2026): texto meta que cita
// preguntas de prueba textuales puede rankear más alto que el contenido real
// sobre ese tema. --include-dashboard-log la trae de vuelta. Solo la página:
// desde v0.11.0 los registros ya no se excluyen por recuerdo, porque esa
// exclusión ocultaba de la búsqueda cualquier registro mal etiquetado con él.
const EXCLUDE_SLUG = 'projects/segundo-cerebro-dashboard-log';

// Un flag inventado que no existe (por ejemplo "--limit 15", nunca fue una opción
// real de este script) no daba ningún error: se colaba silenciosamente como texto
// literal dentro de la pregunta semántica, degradando el embedding sin aviso y
// haciendo desaparecer resultados que sí eran relevantes. Cualquier token que
// empiece por "--" y no esté en esta lista es ahora un error explícito en vez de
// ruido silencioso en la consulta.
const KNOWN_FLAGS = ['--include-dashboard-log', '--full'];
const rawArgs = process.argv.slice(2);
const unknownFlags = rawArgs.filter((a) => a.startsWith('--') && !KNOWN_FLAGS.includes(a));
if (unknownFlags.length > 0) {
  console.error(`Flag(s) no reconocido(s): ${unknownFlags.join(', ')}`);
  console.error(`Flags soportados: ${KNOWN_FLAGS.join(', ')}`);
  console.error('(se rechaza en vez de colarlo silenciosamente dentro del texto de la búsqueda)');
  process.exit(1);
}

const includeDashboardLog = rawArgs.includes('--include-dashboard-log');
const excludeSlug = includeDashboardLog ? null : EXCLUDE_SLUG;
// De cada página se muestran los fragmentos que responden la pregunta, no el
// comienzo: la respuesta puede estar mucho más abajo (ver
// lib/page-fragments.mjs). --full da más texto por página y conserva su formato;
// lo pide dashboard-server.mjs, que pasa esta salida al modelo que redacta la
// respuesta. En terminal basta un fragmento por página.
const PAGE_CHARS_FULL = 6000;
const PAGE_CHARS_TERMINAL = 1500;
const fullContent = rawArgs.includes('--full');

const query = rawArgs.filter((a) => a !== '--include-dashboard-log' && a !== '--full').join(' ');
if (!query) {
  console.error('Uso: node search.mjs "tu pregunta" [--include-dashboard-log] [--full]');
  process.exit(1);
}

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

const queryEmbedding = await embed(query, 'query');

const client = new pg.Client({
  connectionString: env.SUPABASE_DB_URL,
  ssl: { rejectUnauthorized: false },
});
await client.connect();

const vectorLiteral = toVectorLiteral(queryEmbedding);

// Cuántos registros se muestran y desde qué puntaje (2026-12-25). El puntaje del
// reranker es por documento, así que el corte es relativo al mejor de la misma
// pregunta: uno absoluto dejaría vacías las preguntas difíciles.
const MAX_RECORDS = 15;
const MIN_RELATIVE_SCORE = 0.6;

// Router de recuerdos (hallazgo 2026-08-31, ver PLAN-recuerdos.md): si la pregunta
// nombra literalmente un recuerdo por su nombre o alias (ej. "estado del
// proyecto Atlas"), trae TODOS sus registros vigentes en vez de confiar en que
// RRF/rerank adivinen la relación: no la adivinan cuando ningún registro
// individual repite el nombre del proyecto/recuerdo, solo hablan de su
// contenido (atlas-2026 nunca dice "Atlas", solo habla de Jane
// Doe/la universidad socia). Para preguntas que cruzan varios recuerdos o no nombran ninguno,
// esto no aporta nada y la búsqueda híbrida de abajo sigue siendo el
// camino principal.
function normalize(s) {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}
const queryNorm = normalize(query);
function wordMatch(term) {
  const t = normalize(term).trim();
  if (!t) return false;
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`).test(queryNorm);
}
// Un recuerdo "matchea" por alias exacto (palabra completa en la pregunta,
// señal fuerte, sin ambigüedad). El fallback anterior (segmento del nombre
// kebab-case, ej. "proyecto" de "proyecto-atlas") se retiró: causaba falsos
// positivos con palabras genéricas sueltas en la pregunta, y de todas formas
// nunca resolvía un parafraseo. Lo reemplaza el matching por identidad
// semántica de abajo (memories_match_query), que separa mejor los dos casos.
function nodeIsMatched(n) {
  return (n.aliases ?? []).some((a) => wordMatch(a));
}

const { rows: allNodes } = await client.query(`select name, aliases, merged_into from memories`);
const byName = new Map(allNodes.map((n) => [n.name, n]));
function resolveLiveMemory(name) {
  let current = name;
  const seen = new Set();
  while (true) {
    if (seen.has(current)) return null; // ciclo: no debería pasar
    seen.add(current);
    const n = byName.get(current);
    if (!n) return null;
    if (!n.merged_into) return n.name;
    current = n.merged_into;
  }
}

const matchedLiveNodes = new Set();
for (const n of allNodes) {
  if (!nodeIsMatched(n)) continue;
  const live = resolveLiveMemory(n.name);
  if (live) matchedLiveNodes.add(live);
}
const namedMemories = [...matchedLiveNodes]; // los que la pregunta nombra, sin los que solo se parecen

// Matching por identidad semántica: complementa el alias exacto de arriba, no
// lo reemplaza. Umbral RELATIVO al mejor resultado, no absoluto: una pregunta que
// mezcla temas diluye cada score individual (el correcto puede caer por debajo
// de un umbral fijo que sí funcionaba para preguntas de un solo tema). 0.25 es
// solo un piso para acotar la consulta; el margen de 0.075 respecto al mejor
// resultado es el filtro real.
const MATCH_FLOOR = 0.25;
const MATCH_MARGIN = 0.075;
const { rows: semanticCandidates } = await client.query(
  `select * from memories_match_query($1, 10, $2)`,
  [vectorLiteral, MATCH_FLOOR],
);
if (semanticCandidates.length > 0) {
  const top = semanticCandidates[0].similarity;
  for (const m of semanticCandidates) {
    if (m.similarity < top - MATCH_MARGIN) continue;
    const live = resolveLiveMemory(m.memory_name);
    if (live) matchedLiveNodes.add(live);
  }
}

async function rerankTop(candidates, toDoc, topN) {
  if (candidates.length === 0) return [];
  const ranked = await rerank(query, candidates.map(toDoc));
  return ranked.slice(0, topN).map((r) => ({ ...candidates[r.index], score: r.relevance_score }));
}

// Dos fuentes de candidatos, una sola lista ordenada por puntaje (2026-12-25).
// Antes eran dos listas pegadas: los 15 del recuerdo detectado iban siempre
// primero y los 5 de la búsqueda general después, así que la respuesta correcta
// salía en el puesto 16 cuando el recuerdo detectado era otro.
//
// NODE_MATCH_POOL (2026-09-14): los más recientes de los recuerdos detectados,
// un conjunto amplio porque un recuerdo "paraguas" mezcla temas sin relación y
// los 15 más recientes solos traían ruido. nodeMatchTotal es el total real, lo
// calcula la función SQL antes de su propio limit.
// GENERAL_POOL: con 10 la respuesta se quedaba fuera más veces que con 30.
const NODE_MATCH_POOL = 50;
const GENERAL_POOL = 30;
let nodeMatchTotal = 0;
let nodeMatchRows = [];
if (matchedLiveNodes.size > 0) {
  const { rows } = await client.query(`select * from memory_match_records($1, $2)`, [[...matchedLiveNodes], NODE_MATCH_POOL]);
  nodeMatchRows = rows;
  nodeMatchTotal = rows.length > 0 ? Number(rows[0].total_count) : 0;
}

const { rows: pageCandidates } = await client.query(`select * from search_pages($1, $2, $3, $4)`, [vectorLiteral, query, 10, excludeSlug]);
const { rows: factCandidates } = await client.query(`select * from records_search($1, $2, $3)`, [vectorLiteral, query, GENERAL_POOL]);

const rankedPages = await rankPages(query, pageCandidates, rerank);

const rawPool = [...new Map([...nodeMatchRows, ...factCandidates].map((r) => [r.id, r])).values()];
// El recuerdo va en el texto que ve el reranker: un registro que nunca nombra su
// proyecto (atlas-2026 habla de "Jane Doe", nunca de "Atlas") queda mal puntuado
// frente a una pregunta que sí lo nombra.
const ranked = await rerankTop(rawPool, (f) => (f.memories ? `[${f.memories}] ${f.claim}` : f.claim), MAX_RECORDS);
const kept = ranked.filter((r) => r.score >= ranked[0].score * MIN_RELATIVE_SCORE);
const bestRecordScore = ranked[0]?.score ?? 0;
const { shown: pages, related: relatedPage } = relevantPages(rankedPages, bestRecordScore);

// Un complemento suele ser poco relevante a la pregunta literal, así que el corte
// puede dejarlo fuera aunque su registro base sí haya pasado, y al revés
// (2026-09-15, 2026-10-10). Se reinserta el que falte, junto al registro del que
// depende y con su mismo puntaje: es la misma información continuada.
const shownIds = new Set(kept.map((r) => r.id));
const records = [];
for (const r of kept) {
  records.push(r);
  for (const c of rawPool) {
    const linked = (c.complements != null && Number(c.complements) === Number(r.id))
      || (r.complements != null && Number(r.complements) === Number(c.id));
    if (!linked || shownIds.has(c.id)) continue;
    records.push({ ...c, score: r.score });
    shownIds.add(c.id);
  }
}

// Verificación de vigencia (2026-09-23): un resultado con buen puntaje puede estar superado por otro
// posterior del mismo recuerdo que la búsqueda no trajo. Sin LLM, en dos partes
// acotadas (2026-12-25; antes se listaba todo lo posterior de cada recuerdo
// tocado, a veces cientos de registros, y eso era casi todo el texto):
// 1. Los posteriores más parecidos a los primeros resultados.
// 2. Lo último de los recuerdos detectados en la pregunta: "¿cómo va X?" necesita
//    lo más reciente aunque no sea lo más parecido a la pregunta. Si la pregunta
//    nombra alguno, solo de ese; los que apenas se parecen serían ruido.
const STALE_CHECK_TOP = 5;
const LATEST_PER_MEMORY = 3;
const MAX_LATEST = 6;
const exclude = new Set([...shownIds].map(Number));
let staleWarnings = [];
if (records.length > 0) {
  // records_newer_similar: la misma función SQL que usa la tool 'search' del conector MCP.
  const { rows } = await client.query(`select * from records_newer_similar($1, $2)`, [
    records.slice(0, STALE_CHECK_TOP).map((r) => r.id),
    [...exclude],
  ]);
  staleWarnings = rows;
  for (const r of rows) exclude.add(Number(r.id));
}
const byRecency = [...nodeMatchRows].sort((a, b) => b.date - a.date || Number(b.id) - Number(a.id));
const latest = [];
const focusMemories = namedMemories.length > 0 ? namedMemories : [...matchedLiveNodes];
for (const memory of focusMemories) {
  const own = byRecency.filter((r) => (r.memories ?? '').split(', ').includes(memory));
  // Solo entre los más recientes de verdad: si ya se mostraron, no hay nada que avisar.
  for (const r of own.slice(0, LATEST_PER_MEMORY)) {
    if (exclude.has(Number(r.id)) || latest.length >= MAX_LATEST) continue;
    latest.push(r);
    exclude.add(Number(r.id));
  }
}

// Lo impreso se cuenta para el historial: el tamaño del resultado es parte de
// lo que se mide.
let outputChars = 0;
const print = (line) => {
  outputChars += line.length + 1;
  console.log(line);
};

function printPages() {
  if (pages.length > 0) {
    print('\n--- páginas ---');
    for (const r of pages) {
      print(`\n[${r.score.toFixed(4)}] ${r.slug} (${r.type}) - actualizado ${r.updated_at.toISOString().slice(0, 10)}`);
      print(`  ${r.title}`);
      print(`  fuente: ${r.source_path}`);
      const { text, partial } = pageExcerpt(r, fullContent ? PAGE_CHARS_FULL : PAGE_CHARS_TERMINAL);
      if (partial) print(`  (fragmentos: ${text.length} de ${r.content.length} caracteres)`);
      print(`\n${text}\n`);
    }
  } else if (relatedPage) {
    print(`\n(página relacionada, no mostrada por su puntaje: ${relatedPage.slug} [${relatedPage.score.toFixed(4)}], ${relatedPage.source_path})`);
  }
}

function printRecords() {
  if (matchedLiveNodes.size > 0) {
    print(`\n(recuerdo(s) detectado(s) en la pregunta: ${[...matchedLiveNodes].join(', ')}; ${nodeMatchTotal} registros vigentes. Historia completa: node scripts/db/timeline.mjs ${focusMemories[0]})`);
  }

  print('\n--- registros vigentes ---');
  if (records.length === 0) {
    print('Sin resultados.');
  } else {
    for (const r of records) {
      const date = r.date.toISOString().slice(0, 10);
      const scoreLabel = r.score == null ? '[recuerdo]' : `[${r.score.toFixed(4)}]`;
      const complementsLabel = r.complements != null ? ` [complementa a #${r.complements}]` : '';
      print(`\n${scoreLabel} #${r.id} [${date}] ${r.claim}${complementsLabel}`);
      print(`  fuente: ${r.source} · tipo: ${r.kind}${r.memories ? ` · recuerdos: ${r.memories}` : ''}`);
    }
  }

  if (staleWarnings.length > 0) {
    print('\n--- ⚠ posible desactualización: registros posteriores del mismo recuerdo, parecidos a los primeros de arriba ---');
    for (const r of staleWarnings) {
      print(`\n#${r.id} [${r.date.toISOString().slice(0, 10)}] (posterior a #${r.similar_to}) ${r.claim}`);
      print(`  fuente: ${r.source} · tipo: ${r.kind}${r.memories ? ` · recuerdos: ${r.memories}` : ''}`);
    }
  }
  if (latest.length > 0) {
    print('\n--- lo más reciente de los recuerdos detectados, no mostrado arriba ---');
    for (const r of latest) {
      print(`\n#${r.id} [${r.date.toISOString().slice(0, 10)}] ${r.claim}`);
      print(`  fuente: ${r.source} · tipo: ${r.kind}${r.memories ? ` · recuerdos: ${r.memories}` : ''}`);
    }
  }
}

// Primero lo que mejor responde.
if (pages.length > 0 && pages[0].score > bestRecordScore) {
  printPages();
  printRecords();
} else {
  printRecords();
  printPages();
}

const searchId = await logSearch(client, {
  query,
  memories: [...matchedLiveNodes],
  records,
  pages,
  staleCount: staleWarnings.length + latest.length,
  outputChars,
  durationMs: Math.round(performance.now()), // desde que arrancó el proceso
});
// Por stderr: el dashboard pasa stdout tal cual al modelo que redacta la respuesta.
if (searchId) console.error(`\n[historial] búsqueda ${searchId}. Calificar: node scripts/db/search-log.mjs --verdict ${searchId} ok|no --answer "#id"`);

await client.end();
