// Historial de búsquedas (tabla search_log): qué se preguntó, qué salió y si sirvió.
// Viene APAGADO porque guarda las preguntas de quien usa el cerebro; se enciende
// una vez y vale para la terminal, el dashboard y el conector MCP.
//
// Uso:
//   node scripts/db/search-log.mjs --on | --off
//       Enciende o apaga el historial. Apagarlo no borra lo ya anotado.
//   node scripts/db/search-log.mjs [--days 30] [--limit 15] [--json]
//       Resumen del periodo y últimas búsquedas.
//   node scripts/db/search-log.mjs --verdict ID ok|no|none [--answer REF] [--note "..."]
//       Califica una búsqueda. REF es dónde estaba la respuesta, haya salido o no:
//       "#123" (registro) o "projects/pagina" (página). none borra la calificación.
//   node scripts/db/search-log.mjs --eval
//       Repite las búsquedas que tienen REF y compara el puesto de la respuesta con el
//       que tuvo entonces. Correrlo antes y después de cambiar la búsqueda. Cada
//       pregunta se busca 3 veces, porque la misma pregunta no siempre trae lo mismo
//       (el modelo que elige los recuerdos puede variar). Gasta en Voyage lo mismo
//       que esas búsquedas.
//
// Límites: mide solo lo que alguien calificó. --eval prueba search.mjs; el conector
// MCP tiene su propia copia de la lógica en supabase/functions/mcp-server/index.ts.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import pg from 'pg';

function fail(message) {
  console.error(message);
  process.exit(1);
}

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      days: { type: 'string', default: '30' },
      limit: { type: 'string', default: '15' },
      json: { type: 'boolean' },
      verdict: { type: 'string' },
      answer: { type: 'string' },
      note: { type: 'string' },
      eval: { type: 'boolean' },
      on: { type: 'boolean' },
      off: { type: 'boolean' },
    },
  });
} catch (e) {
  fail(e.message);
}
const { values: opt, positionals } = args;
const days = Number(opt.days);
const limit = Number(opt.limit);
if (opt.on && opt.off) fail('Elige --on o --off, no los dos.');
if (!(days > 0) || !Number.isInteger(limit) || limit < 1) fail('--days y --limit deben ser números mayores que cero.');

const env = Object.fromEntries(
  readFileSync(new URL('../../.env', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('='))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);
const TIMEZONE = env.TIMEZONE?.trim() || 'America/Bogota';
const localTime = (d) => d.toLocaleString('sv-SE', { timeZone: TIMEZONE }).slice(0, 16);
const client = new pg.Client({ connectionString: env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });

/** "123" o "#123" -> "#123"; una página queda igual. Falla si no existe. */
async function checkAnswer(ref) {
  const id = ref.match(/^#?(\d+)$/)?.[1];
  const { rowCount } = id
    ? await client.query('select 1 from records where id = $1', [id])
    : await client.query('select 1 from pages where slug = $1', [ref]);
  if (rowCount === 0) throw new Error(`No existe ${id ? `el registro #${id}` : `la página "${ref}"`}.`);
  return id ? `#${id}` : ref;
}

async function isEnabled() {
  const { rows } = await client.query("select value from settings where key = 'search_log'");
  return rows[0]?.value === true;
}

// El cambio y su rastro en settings_history van juntos o no va ninguno.
async function setEnabled(on) {
  const by = `${hostname()} (${process.env.SEARCH_CHANNEL === 'dashboard' ? 'dashboard' : 'search-log.mjs'})`;
  const { rowCount } = await client.query(
    `with old as (select value from settings where key = 'search_log'),
     saved as (
       insert into settings (key, value, updated_by) values ('search_log', $1::jsonb, $2)
       on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by
         where settings.value is distinct from excluded.value
       returning value
     )
     insert into settings_history (key, old_value, new_value, changed_by)
     select 'search_log', (select value from old), value, $2 from saved`,
    [JSON.stringify(on), by],
  );
  if (opt.json) return console.log(JSON.stringify({ enabled: on }));
  const state = on ? 'encendido: cada búsqueda queda anotada con su pregunta' : 'apagado: las búsquedas nuevas no se anotan y lo ya anotado se conserva';
  console.log(`Historial ${rowCount ? '' : 'ya estaba '}${state}.`);
}

async function setVerdict() {
  const id = Number(opt.verdict);
  const [verdict, ...extra] = positionals;
  if (!Number.isInteger(id) || !['ok', 'no', 'none'].includes(verdict) || extra.length) {
    throw new Error('Uso: node scripts/db/search-log.mjs --verdict ID ok|no|none [--answer REF] [--note "..."]');
  }
  const cleared = verdict === 'none';
  const answer = opt.answer && !cleared ? await checkAnswer(opt.answer.trim()) : null;
  const { rows } = await client.query(
    `update search_log set verdict = $2, verdict_at = case when $2::text is null then null else now() end,
       answer_ref = $3, note = $4 where id = $1 returning query`,
    [id, cleared ? null : verdict, answer, cleared ? null : opt.note || null],
  );
  if (rows.length === 0) throw new Error(`No existe la búsqueda ${id}.`);
  console.log(`Búsqueda ${id} ("${rows[0].query}"): ${cleared ? 'sin calificar' : verdict}${answer ? `, la respuesta es ${answer}` : ''}.`);
}

async function report() {
  const enabled = await isEnabled();
  const { rows: [s] } = await client.query(
    `select count(*)::int as total,
       count(*) filter (where channel = 'terminal')::int as terminal,
       count(*) filter (where channel = 'dashboard')::int as dashboard,
       count(*) filter (where channel = 'mcp')::int as mcp,
       count(*) filter (where verdict = 'ok')::int as ok,
       count(*) filter (where verdict = 'no')::int as no,
       count(answer_ref)::int as with_answer,
       percentile_disc(0.5) within group (order by output_chars)::int as median_chars,
       max(output_chars) as max_chars,
       percentile_disc(0.5) within group (order by duration_ms)::int as median_ms
     from search_log where searched_at > now() - make_interval(secs => $1 * 86400)`,
    [days],
  );
  const { rows } = await client.query(
    `select id::int, searched_at, channel, query, record_ids::int[], record_scores, page_slugs, page_scores,
       stale_count, output_chars, duration_ms, verdict, answer_ref, note
     from search_log order by id desc limit $1`,
    [limit],
  );
  if (opt.json) return console.log(JSON.stringify({ enabled, days, summary: s, searches: rows }));

  console.log(enabled
    ? 'Historial encendido.'
    : 'Historial apagado: las búsquedas nuevas no se anotan. Para encenderlo: node scripts/db/search-log.mjs --on');
  if (s.total === 0) return console.log(`Sin búsquedas en los últimos ${days} días.`);
  console.log(`Últimos ${days} días: ${s.total} búsquedas (terminal ${s.terminal}, dashboard ${s.dashboard}, conector MCP ${s.mcp})`);
  console.log(`Calificadas: ${s.ok + s.no}. Sirvieron ${s.ok}, no sirvieron ${s.no}. Con respuesta conocida, útiles para --eval: ${s.with_answer}`);
  console.log(`Texto devuelto: mediana ${s.median_chars} caracteres, máximo ${s.max_chars}. Duración mediana: ${(s.median_ms / 1000).toFixed(1)} s`);
  for (const r of rows) {
    const best = Math.max(0, ...r.record_scores, ...r.page_scores).toFixed(2);
    const mark = { ok: 'sirvió', no: 'NO SIRVIÓ' }[r.verdict] ?? 'sin calificar';
    console.log(`\n${r.id} | ${localTime(r.searched_at)} | ${r.channel} | ${mark}${r.answer_ref ? `, la respuesta es ${r.answer_ref}` : ''} | mejor puntaje ${best} | ${r.output_chars} caracteres`);
    console.log(`  ${r.query}`);
    console.log(`  salió: ${[...r.record_ids.slice(0, 5).map((id) => `#${id}`), ...r.page_slugs.slice(0, 2)].join(', ') || 'nada'}`);
    if (r.note) console.log(`  nota: ${r.note}`);
  }
}

const EVAL_RUNS = 3;
const place = (list, item) => list.indexOf(item) + 1; // 0 = no salió
const placeText = (n) => (n ? `puesto ${n}` : 'no salió');

async function runSearch(query) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [fileURLToPath(new URL('./search.mjs', import.meta.url)), query],
    { env: { ...process.env, SEARCH_LOG: 'off' }, maxBuffer: 256 * 1024 * 1024, windowsHide: true },
  );
  const all = (re) => [...stdout.matchAll(re)].map((m) => m[1]);
  return {
    records: all(/^\[[\d.]+\] (#\d+) \[/gm),
    pages: all(/^\[[\d.]+\] ([^#\s]+\/\S+) \(/gm),
    warned: all(/^(#\d+) \[/gm),
    chars: stdout.length,
  };
}

async function evaluate() {
  // Un registro reemplazado ya no puede salir: se busca el que lo reemplazó.
  const { rows } = await client.query(
    `select distinct on (l.query, l.answer_ref) l.id::int, l.query, l.answer_ref, l.record_ids::int[], l.page_slugs,
       case when l.answer_ref like '#%' then (
         with recursive chain as (
           select r.id, r.superseded_by, r.valid_until from records r where r.id = substr(l.answer_ref, 2)::bigint
           union all
           select n.id, n.superseded_by, n.valid_until from records n join chain c on n.id = c.superseded_by
         )
         select '#' || id from chain where valid_until is null
       ) else l.answer_ref end as live_ref
     from search_log l where l.answer_ref is not null order by l.query, l.answer_ref, l.id`,
  );
  const cases = rows.filter((r) => r.live_ref);
  if (rows.length > cases.length) console.log(`${rows.length - cases.length} sin evaluar: su registro ya no está vigente ni tiene reemplazo.`);
  if (cases.length === 0) return console.log('No hay búsquedas con respuesta conocida. Se anotan con --verdict ID ok|no --answer REF.');

  const runs = cases.flatMap((c) => Array.from({ length: EVAL_RUNS }, () => ({ c })));
  const queue = [...runs];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let run = queue.shift(); run; run = queue.shift()) {
      const ref = run.c.live_ref;
      const out = await runSearch(run.c.query);
      run.place = place(ref.startsWith('#') ? out.records : out.pages, ref);
      run.warned = out.warned.includes(ref);
      run.chars = out.chars;
    }
  }));
  for (const c of cases.sort((x, y) => x.id - y.id)) {
    const before = c.answer_ref.startsWith('#')
      ? place(c.record_ids.map((id) => `#${id}`), c.answer_ref)
      : place(c.page_slugs, c.answer_ref);
    const now = runs.filter((r) => r.c === c).map((r) => (!r.place && r.warned ? 'solo en el aviso de desactualización' : placeText(r.place)));
    console.log(`${c.id} | ${c.live_ref} | antes ${placeText(before)}, ahora ${[...new Set(now)].join(' o ')} | ${c.query}`);
  }
  const found = runs.filter((r) => r.place).length;
  const top5 = runs.filter((r) => r.place && r.place <= 5).length;
  const chars = Math.round(runs.reduce((t, r) => t + r.chars, 0) / runs.length);
  console.log(`\n${cases.length} preguntas, ${EVAL_RUNS} intentos cada una. La respuesta sale en ${found} de ${runs.length} intentos; entre los 5 primeros, en ${top5}. Tamaño medio: ${chars} caracteres.`);
}

if (opt.verdict === undefined && positionals.length) fail(`No reconocido: ${positionals.join(' ')}`);
await client.connect();
try {
  if (opt.on || opt.off) await setEnabled(Boolean(opt.on));
  else if (opt.verdict !== undefined) await setVerdict();
  else if (opt.eval) await evaluate();
  else await report();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
