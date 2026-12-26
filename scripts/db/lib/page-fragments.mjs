// Elige qué mostrar de cada página (2026-12-25). Lo usa search.mjs; el conector MCP
// hace lo mismo por su cuenta (es Deno y no importa nada de scripts/): si cambias algo
// aquí, cámbialo también en supabase/functions/mcp-server/index.ts.
//
// Mostrar la página completa llenaba el resultado y mostrar solo el comienzo
// escondía la respuesta cuando estaba más abajo. Aquí se parte cada página, el
// reranker puntúa todos los fragmentos juntos y se muestran los que responden.
const CHUNK_CHARS = 1500;
const MAX_PAGES = 3;
const MIN_RELATIVE_SCORE = 0.6;
// Tope de lo que se manda a puntuar (~60.000 tokens). Si el corpus lo pasa, las páginas menos parecidas a la pregunta
// compiten solo con su primer fragmento.
const MAX_RERANK_CHARS = 200_000;

export function splitPage(content) {
  const chunks = [];
  let heading = '';
  for (const section of content.replace(/\r\n/g, '\n').split(/\n(?=#{1,4} )/)) {
    heading = section.match(/^#{1,4} .*/)?.[0] ?? heading;
    let text = '';
    const flush = () => {
      if (text.trim()) chunks.push({ index: chunks.length, heading, text });
      text = '';
    };
    // Una lista o tabla larga no tiene líneas en blanco: se parte por líneas.
    const pieces = section.split(/\n{2,}/).flatMap((p) =>
      p.length > CHUNK_CHARS ? p.split('\n').map((l, i) => [i === 0 ? '\n\n' : '\n', l]) : [['\n\n', p]]);
    for (const [separator, piece] of pieces) {
      if (text && text.length + piece.length > CHUNK_CHARS) flush();
      text += (text ? separator : '') + piece;
    }
    flush();
  }
  return chunks;
}

const withHeading = (c) => (!c.heading || c.text.startsWith(c.heading) ? c.text : `${c.heading}\n${c.text}`);

/**
 * Páginas más parecidas a la pregunta, de mayor a menor puntaje; cuáles mostrar lo
 * decide relevantPages. El puntaje de una
 * página es el de su mejor fragmento.
 * @param {string} query
 * @param {Array<{title: string, content: string}>} candidates en el orden de search_pages
 * @param {(query: string, documents: string[]) => Promise<Array<{index: number, relevance_score: number}>>} rerank
 */
export async function rankPages(query, candidates, rerank) {
  let chars = 0;
  const chunks = candidates.flatMap((page) => {
    const own = splitPage(page.content).map((c) => ({ ...c, page }));
    const size = own.reduce((total, c) => total + c.text.length, 0);
    if (chars > 0 && chars + size > MAX_RERANK_CHARS) return own.slice(0, 1);
    chars += size;
    return own;
  });
  if (chunks.length === 0) return [];

  const ranked = await rerank(query, chunks.map((c) => `${c.page.title}\n${withHeading(c)}`));
  const byPage = new Map();
  for (const r of ranked) {
    const { page, ...chunk } = chunks[r.index];
    if (!byPage.has(page)) byPage.set(page, []);
    byPage.get(page).push({ ...chunk, score: r.relevance_score });
  }
  const pages = [...byPage].map(([page, own]) => ({ ...page, score: own[0].score, chunks: own }));
  return pages.filter((p) => p.score >= pages[0].score * MIN_RELATIVE_SCORE).slice(0, MAX_PAGES);
}

// Cuándo una página responde la pregunta (2026-12-25). Antes siempre salía al
// menos una, aunque no viniera al caso: el corte solo comparaba páginas entre sí.
// Medido con 39 preguntas que responde un registro y 62 que responde una página
// (40 de ellas redactadas con otras palabras): con estas dos condiciones la página
// que sobra desaparece en 33 de las 39 y la correcta se conserva en 60 de las 62.
// Un mínimo fijo de 0,6 las quitaba todas, pero perdía 8 de las correctas.
const MIN_PAGE_SCORE = 0.45;
const MIN_VS_BEST_RECORD = 0.8;

/**
 * Separa las páginas que responden de las que no. Si ninguna responde pero la
 * mejor tiene algo que ver, va en `related` para nombrarla sin mostrar su texto.
 * @param {Array<{score: number}>} pages lo que devuelve rankPages
 * @param {number} bestRecordScore puntaje del mejor registro, 0 si no hay
 */
export function relevantPages(pages, bestRecordScore) {
  const plausible = pages.filter((p) => p.score >= MIN_PAGE_SCORE);
  const shown = plausible.filter((p) => p.score >= bestRecordScore * MIN_VS_BEST_RECORD);
  return { shown, related: shown.length === 0 ? plausible[0] : undefined };
}

/**
 * La página completa si cabe en maxChars; si no, sus mejores fragmentos en el
 * orden en que aparecen, con [...] donde se saltó texto.
 */
export function pageExcerpt(page, maxChars) {
  if (page.content.length <= maxChars) return { text: page.content, partial: false };
  const picked = [];
  let used = 0;
  for (const c of page.chunks) {
    if (picked.length > 0 && (used + c.text.length > maxChars || c.score < page.score * MIN_RELATIVE_SCORE)) continue;
    picked.push(c);
    used += c.text.length;
  }
  picked.sort((a, b) => a.index - b.index);
  const text = picked
    .map((c, i) => {
      if (i === 0) return withHeading(c);
      if (c.index === picked[i - 1].index + 1) return c.text;
      return `[...]\n\n${withHeading(c)}`;
    })
    .join('\n\n');
  return { text, partial: true };
}
