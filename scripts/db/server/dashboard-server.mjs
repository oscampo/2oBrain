// Servidor local (Hono) que expone los 8 scripts núcleo de scripts/db/*.mjs
// como endpoints HTTP, para que un dashboard HTML/JS los use por fetch en
// vez de la terminal. Decisión y alcance: registro #251/#252.
//
// Solo localhost. SUPABASE_DB_URL y las demás keys viven en .env y nunca
// deben llegar al navegador: este servidor es el único que las lee (los
// scripts hijos las leen ellos mismos de .env, igual que si se corrieran a
// mano), el HTML del dashboard nunca las ve.
//
// Cada script sigue siendo un CLI standalone normal (nada de esto lo
// refactoriza): este servidor solo los invoca como subproceso y devuelve
// su salida. Salida de la mayoría de los scripts es texto plano formateado
// para terminal, no JSON estructurado; se devuelve tal cual por ahora
// (primer corte), sin inventar un formato JSON que ningún script produce.
//
// Uso: node server/dashboard-server.mjs [--port 4287]
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { readFileSync, writeFileSync, openSync } from 'node:fs';
import { hostname } from 'node:os';
import { spawnSync, spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stream } from 'hono/streaming';
import { synthesize } from '../lib/synthesize.mjs';
import { getAllTaskModels, AVAILABLE_OLLAMA_MODELS, TASK_GROUPS, getAvailableModelsByProvider, setTaskModel } from '../lib/task-models.mjs';

const THIS_SCRIPT = fileURLToPath(import.meta.url);
const SERVER_DIR = dirname(THIS_SCRIPT);
const DB_DIR = join(SERVER_DIR, '..');
const REPO_DIR = join(DB_DIR, '..', '..');
const INDEX_HTML_PATH = join(SERVER_DIR, 'public', 'index.html');
const VERSION_PATH = join(REPO_DIR, 'VERSION');
const MODEL_CONFIG_PATHS = {
  gemini: join(DB_DIR, 'config', 'gemini-models.json'),
  ollama: join(DB_DIR, 'config', 'ollama-models.json'),
  openrouter: join(DB_DIR, 'config', 'openrouter-models.json'),
};
const FEEDBACK_CONFIG_PATH = join(DB_DIR, 'config', 'feedback.json');
const FEEDBACK_CONFIG_EXAMPLE_PATH = join(DB_DIR, 'config', 'feedback.json.example');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    }
  }
  return out;
}
const cliArgs = parseArgs(process.argv.slice(2));
const PORT = cliArgs.port ? Number(cliArgs.port) : 4287;

/** Corre un script de scripts/db/ como subproceso y captura su salida. */
function runScript(scriptName, args, { input, env } = {}) {
  // windowsHide (2026-09-14, portado desde D:\UAObrain, ver registro #754):
  // sin esto, cada spawnSync abre una ventana de consola visible en
  // Windows. No hacía falta que fuera frecuente para notarse -- 14
  // secciones del dashboard llaman /api/memories de forma independiente al
  // cargar la página (ver callMemoriesOnce más abajo en el frontend), así
  // que cada carga sin este flag abría 14 ventanas reales.
  const result = spawnSync(process.execPath, [join(DB_DIR, scriptName), ...args], {
    cwd: DB_DIR,
    encoding: 'utf8',
    input,
    env: { ...process.env, ...env },
    windowsHide: true,
    // maxBuffer (2026-10-02): el valor por defecto de spawnSync es 1 MiB y el JSON de
    // /api/timeline y /api/graph lo superó al crecer la base (~1.100.000 y ~1.050.000
    // bytes con ~1.700 registros). Al pasarse, el proceso se mata (status null, error
    // ENOBUFS) y el dashboard respondía 422: las vistas Lista, Gráfico y Heatmap del
    // Timeline y el Grafo dejaron de cargar sin avisar por qué. 256 MiB da margen de
    // sobra para varios años de registros.
    maxBuffer: 256 * 1024 * 1024,
  });
  return {
    ok: result.status === 0,
    exitCode: result.status,
    stdout: result.stdout ?? '',
    // Si el subproceso no terminó por sí mismo (se pasó del buffer, no arrancó),
    // result.error lo explica; antes quedaba un 422 mudo con exitCode null.
    stderr: result.stderr || (result.error ? `${result.error.code ?? 'error'}: ${result.error.message}` : ''),
  };
}

function respond(c, result) {
  return c.json(result, result.ok ? 200 : 422);
}

const app = new Hono();

// Solo un archivo estático (todo el JS/CSS va inline en el HTML, sin build
// step): se sirve leyéndolo directo en vez de configurar serveStatic para
// una sola ruta.
app.get('/', (c) => c.html(readFileSync(INDEX_HTML_PATH, 'utf8')));

// index.html referencia /favicon.svg; sin esta ruta el navegador recibía un 404.
app.get('/favicon.svg', (c) => {
  c.header('Content-Type', 'image/svg+xml');
  return c.body(readFileSync(join(SERVER_DIR, 'public', 'favicon.svg')));
});

app.get('/api/search', (c) => {
  const q = c.req.query('q');
  if (!q) return c.json({ ok: false, error: 'falta ?q=' }, 400);
  return respond(c, runScript('search.mjs', [q, '--full'], { env: { SEARCH_CHANNEL: 'dashboard' } }));
});

// Historial de búsquedas (tabla search_log): lista, calificación e interruptor.
app.get('/api/search-log', (c) => respond(c, runScript('search-log.mjs', ['--json', '--limit', '30'])));
app.post('/api/search-log/verdict', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(body?.id) || !['ok', 'no', 'none'].includes(body?.verdict)) {
    return c.json({ ok: false, error: 'faltan id (numero) y verdict (ok|no|none)' }, 400);
  }
  const args = ['--verdict', String(body.id), body.verdict];
  if (body.answer) args.push(`--answer=${body.answer}`);
  return respond(c, runScript('search-log.mjs', args));
});
// El historial viene apagado de fábrica porque guarda lo que la persona pregunta.
app.post('/api/search-log/enabled', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (typeof body?.enabled !== 'boolean') return c.json({ ok: false, error: 'falta enabled (true|false)' }, 400);
  return respond(c, runScript('search-log.mjs', [body.enabled ? '--on' : '--off', '--json'], { env: { SEARCH_CHANNEL: 'dashboard' } }));
});

// Toma resultados YA obtenidos de /api/search (el frontend los pasa, no se
// vuelve a buscar acá) y les pide a un LLM externo que sintetice una
// respuesta en prosa. Paso opcional y separado a propósito: /api/search
// sigue siendo determinista y sin costo.
app.post('/api/synthesize', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.query || !body?.rawResults || !body?.provider) {
    return c.json({ ok: false, error: 'faltan query/rawResults/provider' }, 400);
  }
  try {
    const answer = await synthesize(body.query, body.rawResults, body.provider, body.model);
    return c.json({ ok: true, answer });
  } catch (err) {
    return c.json({ ok: false, error: err.message }, 422);
  }
});

// Qué proveedores de síntesis tienen key configurada (hallazgo real,
// instalación de una usuaria, 2026-09-08, registro #686): "Buscar"
// defaultaba a Ollama sin importar qué haya elegido el usuario en la
// instalación, así que alguien que solo configuró Gemini se topaba con
// "falta OLLAMA_API_KEY" la primera vez que buscaba, sin saber que había
// un selector de proveedor escondido en Configuración. Nunca devuelve las
// keys en sí, solo si existen (mismo principio de la cabecera del
// archivo: las keys no llegan al navegador), el frontend usa esto SOLO
// para el default inicial del selector, nunca sobreescribe una elección
// explícita ya guardada.
app.get('/api/available-providers', (c) => {
  try {
    // Línea por línea, nunca una regex con 'm' sobre el archivo completo: \s
    // cruza saltos de línea, así que "OLLAMA_API_KEY=\nGEMINI_API_KEY=xyz"
    // daba falso positivo para OLLAMA_API_KEY (el \S+ del valor vacío
    // terminaba comiéndose el valor real de la línea siguiente).
    const lines = readFileSync(join(DB_DIR, '..', '..', '.env'), 'utf8').split(/\r?\n/);
    const has = (name) => lines.some((line) => {
      const m = line.match(new RegExp(`^${name}\\s*=\\s*(.*)$`));
      return !!m && m[1].trim().length > 0;
    });
    return c.json({ ok: true, ollama: has('OLLAMA_API_KEY'), gemini: has('GEMINI_API_KEY'), openrouter: has('OPENROUTER_API_KEY') });
  } catch (err) {
    return c.json({ ok: false, error: err.message }, 500);
  }
});

// Lista de slugs de páginas para poblar el autocompletado del campo
// "Página" en Timeline: sin esto hay que memorizar el slug exacto.
app.get('/api/pages', (c) => {
  const result = runScript('list-pages.mjs', ['--json']);
  if (!result.ok) return c.json({ ok: false, error: result.stderr || 'list-pages.mjs falló' }, 422);
  try {
    return c.json({ ok: true, ...JSON.parse(result.stdout) });
  } catch {
    return c.json({ ok: false, error: 'list-pages.mjs no devolvió JSON válido' }, 422);
  }
});

// Lista de recuerdos vigentes para poblar el autocompletado de Timeline y
// Guardar registro: mismo motivo que /api/pages, pero para record_memories.
app.get('/api/memories', (c) => {
  const result = runScript('list-memories.mjs', ['--json']);
  if (!result.ok) return c.json({ ok: false, error: result.stderr || 'list-memories.mjs falló' }, 422);
  try {
    return c.json({ ok: true, ...JSON.parse(result.stdout) });
  } catch {
    return c.json({ ok: false, error: 'list-memories.mjs no devolvió JSON válido' }, 422);
  }
});

app.get('/api/timeline', (c) => {
  const node = c.req.query('memory');
  const all = c.req.query('all');
  const args = ['--json'];
  if (node) args.push(node);
  if (all) args.push('--all');
  const result = runScript('timeline.mjs', args);
  if (result.ok) {
    try {
      return c.json({ ok: true, rows: JSON.parse(result.stdout) });
    } catch {
      return respond(c, result);
    }
  }
  return respond(c, result);
});

app.get('/api/delta', (c) => {
  const args = [];
  const since = c.req.query('since');
  const budget = c.req.query('budgetTokens');
  const advance = c.req.query('advance');
  const quiet = c.req.query('quiet');
  if (since) args.push('--since', since);
  if (budget) args.push('--budget-tokens', budget);
  if (!advance) args.push('--no-advance'); // ver GET como acción pasiva por defecto; ?advance=1 para mover el watermark
  if (quiet) args.push('--quiet');
  return respond(c, runScript('delta.mjs', args));
});

// Siempre pide salida estructurada a doctor.mjs (--json): el frontend
// renderiza una tarjeta por caso individual, no un bloque de texto (ver
// contrato en el encabezado de doctor.mjs). ?fix=1 aplica de una vez los
// chequeos mecánicos (RLS, superseded_by, memory_links/memory_pair_checks
// huérfanos) antes de devolver el diagnóstico, así que el botón "Corregir"
// del dashboard es una sola llamada, no dos.
//
// warnings > 0 (doctor.mjs sale con exit 1) NO es un error de transporte,
// es un resultado de diagnóstico válido -- se devuelve 200 igual, para que
// el frontend lo trate como dato, no como fallo de red. Solo un stdout que
// no parsea como JSON (el proceso realmente crasheó, ej. no pudo conectar a
// Supabase) cuenta como error real.
app.get('/api/doctor', (c) => {
  const args = ['--json'];
  if (c.req.query('fix')) args.push('--fix');
  const result = runScript('doctor.mjs', args);
  try {
    return c.json(JSON.parse(result.stdout));
  } catch {
    return c.json({ ok: false, error: result.stderr || 'doctor.mjs no devolvió JSON válido' }, 500);
  }
});

// Datos del grafo (graph.mjs, reescrito 2026-09-03 para grafo interactivo
// dirigido por fuerzas -- ver comentario en graph.mjs) -- sin caché: cada
// llamada consulta el estado vigente de memories/record_memories/memory_links, así
// que abrir/refrescar la sección "Grafo" siempre refleja el último registro o
// recuerdo integrado. El layout (posiciones, física, drag/zoom) corre en el
// navegador con d3-force (server/public/vendor/d3.v7.min.js), este
// endpoint solo entrega los datos crudos en JSON.
app.get('/api/graph', (c) => {
  const result = runScript('graph.mjs', []);
  if (!result.ok) return c.json({ ok: false, error: result.stderr || 'graph.mjs falló' }, 422);
  try {
    return c.json({ ok: true, ...JSON.parse(result.stdout) });
  } catch {
    return c.json({ ok: false, error: 'graph.mjs no devolvió JSON válido' }, 422);
  }
});

// d3.v7.min.js vendorizado (no CDN) -- "solo localhost" también aplica a
// dependencias del frontend: nada de terceros en la red, ni siquiera para
// servir una librería JS.
app.get('/vendor/d3.v7.min.js', (c) => {
  c.header('Content-Type', 'application/javascript; charset=utf-8');
  return c.body(readFileSync(join(SERVER_DIR, 'public', 'vendor', 'd3.v7.min.js')));
});

// Etapa 5 (PLAN-nodos.md): "estado actual del recuerdo X" generado al momento de
// la consulta desde sus registros vigentes reales: memory-status.mjs ya hace
// todo el trabajo (trae los registros, llama a synthesizeNodeStatus), esto solo
// lo expone como subproceso igual que el resto.
app.get('/api/memory-status', (c) => {
  const node = c.req.query('memory');
  const provider = c.req.query('provider');
  const model = c.req.query('model');
  if (!node) return c.json({ ok: false, error: 'falta ?memory=' }, 400);
  const args = [node];
  if (provider) args.push('--provider', provider);
  if (model) args.push('--model', model);
  return respond(c, runScript('memory-status.mjs', args));
});

app.post('/api/remember', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.claim || !body?.date || !body?.source) {
    return c.json({ ok: false, error: 'faltan claim/date/source' }, 400);
  }
  // Desde v0.11.0 remember.mjs no crea recuerdos (lo que pide un modelo queda
  // como propuesta). Aquí quien marca "Crear recuerdo nuevo" es el usuario en su
  // dashboard, así que se crean antes con create-memory.mjs, que además frena nombres
  // parecidos a uno existente; si alguno falla, no se guarda el registro.
  if (body.createNode && body.memory) {
    const names = String(body.memory).split(',').map((s) => s.trim()).filter(Boolean);
    for (const name of names) {
      const createArgs = ['--name', name];
      if (body.aliases) createArgs.push('--aliases', body.aliases);
      const created = runScript('create-memory.mjs', createArgs);
      if (!created.ok) return respond(c, { ...created, stderr: `No se creó el recuerdo "${name}", el registro no se guardó.\n${created.stderr ?? ''}` });
    }
  }
  const args = ['--claim', body.claim, '--date', body.date, '--source', body.source];
  if (body.kind) args.push('--kind', body.kind);
  if (body.memory) args.push('--memory', body.memory);
  if (body.confidence) args.push('--confidence', String(body.confidence));
  if (body.supersedes) args.push('--supersedes', String(body.supersedes));
  if (body.distinct) args.push('--distinct');
  if (body.confirmDate) args.push('--confirm-date');
  return respond(c, runScript('remember.mjs', args));
});

// Desde v0.11.0 remember-batch.mjs no crea recuerdos (createMemory deja una propuesta):
// lo que pide un modelo no puede crear uno solo. En el dashboard, quien marca un
// registro para crear su recuerdo es el usuario, así que estos endpoints los crean
// antes con create-memory.mjs (idempotente si ya existe, y frena nombres parecidos a
// uno existente). Devuelve null si todo salió bien, o el resultado que falló.
function createApprovedMemories(records) {
  const names = new Set();
  for (const r of records ?? []) {
    if (!(r?.createMemory || r?.createNode)) continue;
    const raw = r.memory ?? r.node;
    const list = Array.isArray(raw) ? raw : String(raw ?? '').split(',');
    for (const n of list) if (String(n).trim()) names.add(String(n).trim());
  }
  for (const name of names) {
    const created = runScript('create-memory.mjs', ['--name', name]);
    if (!created.ok) return { ...created, stderr: `No se creó el recuerdo "${name}", no se guardó ningún registro del lote.\n${created.stderr ?? ''}` };
  }
  return null;
}

app.post('/api/remember-batch', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.records) return c.json({ ok: false, error: 'falta {records: [...]}' }, 400);
  const failed = createApprovedMemories(body.records);
  if (failed) return respond(c, failed);
  const args = body.confirmDate ? ['--confirm-date'] : [];
  return respond(c, runScript('remember-batch.mjs', args, { input: JSON.stringify(body) }));
});

// Variante en streaming del endpoint de arriba: remember-batch.mjs ya
// imprimía "[i/n] claim" por registro a stderr según avanzaba, pero
// spawnSync solo entrega esa salida completa al final: el usuario veía
// el botón "Ingiriendo…" sin ninguna señal de avance real durante todo el
// lote. Este endpoint corre el mismo script con spawn (no spawnSync) y
// reenvía cada chunk de stdout/stderr al cliente apenas llega, en el mismo
// orden en que el proceso los escribe. Termina con una línea
// "\n[EXIT:<código>]" para que el frontend sepa que ya no viene más y
// pueda pintar éxito/error.
app.post('/api/remember-batch/stream', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.records) return c.json({ ok: false, error: 'falta {records: [...]}' }, 400);
  const streamArgs = body.confirmDate ? ['--confirm-date'] : [];
  c.header('Content-Type', 'text/plain; charset=utf-8');
  return stream(c, async (s) => {
    const failed = createApprovedMemories(body.records);
    if (failed) {
      await s.write(`${failed.stdout ?? ''}${failed.stderr ?? ''}\n[EXIT:1]`);
      return;
    }
    await new Promise((resolve) => {
      const child = spawn(process.execPath, [join(DB_DIR, 'remember-batch.mjs'), ...streamArgs], { cwd: DB_DIR, windowsHide: true });
      child.stdout.on('data', (chunk) => s.write(chunk));
      child.stderr.on('data', (chunk) => s.write(chunk));
      child.on('close', (code) => {
        s.write(`\n[EXIT:${code}]`).then(resolve);
      });
      child.stdin.write(JSON.stringify(body));
      child.stdin.end();
    });
  });
});

app.post('/api/forget', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.id || !body?.reason) return c.json({ ok: false, error: 'faltan id/reason' }, 400);
  return respond(c, runScript('forget.mjs', ['--id', String(body.id), '--reason', body.reason]));
});

// Borrado real (Opciones avanzadas, 2026-09-05): forget.mjs --purge es el
// único gate de verdad (nunca borra un registro vigente, nunca un recuerdo
// con algo ligado), esto solo lo expone como subproceso igual que el resto
// de las rutas -- ningún chequeo propio aquí que pueda desincronizarse del
// que ya vive en el script.
app.post('/api/purge-record', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.id) return c.json({ ok: false, error: 'falta id' }, 400);
  return respond(c, runScript('forget.mjs', ['--id', String(body.id), '--purge']));
});

app.post('/api/purge-memory', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.name) return c.json({ ok: false, error: 'falta name' }, 400);
  return respond(c, runScript('forget.mjs', ['--memory', body.name, '--purge']));
});

// Vista previa de registro(s) por id, usada por "Retractar" antes de dejar
// confirmar: sin esto, retractar era escribir un id a ciegas y confiar en
// que era el correcto. No modifica nada (get-records.mjs es de solo lectura).
app.get('/api/records', (c) => {
  const id = c.req.query('id');
  if (!id) return c.json({ ok: false, error: 'falta ?id=' }, 400);
  const args = ['--id', id];
  if (c.req.query('json')) {
    args.push('--json');
    const result = runScript('get-records.mjs', args);
    if (!result.ok) return c.json({ ok: false, error: result.stderr || 'get-records.mjs falló' }, 422);
    try {
      return c.json({ ok: true, ...JSON.parse(result.stdout) });
    } catch {
      return c.json({ ok: false, error: 'get-records.mjs no devolvió JSON válido' }, 422);
    }
  }
  return respond(c, runScript('get-records.mjs', args));
});

// Lee/edita la lista de modelos de respaldo (config/gemini-models.json o
// config/ollama-models.json) que usan extract-records.mjs y
// extract-page-records.mjs: un único origen de verdad, editable a mano o
// desde el dashboard (antes solo se podía leer, hoy también escribir).
app.get('/api/model-config', (c) => {
  const provider = c.req.query('provider');
  const path = MODEL_CONFIG_PATHS[provider];
  if (!path) return c.json({ ok: false, error: 'falta ?provider=gemini|ollama|openrouter' }, 400);
  try {
    const config = JSON.parse(readFileSync(path, 'utf8'));
    return c.json({ ok: true, fallbackOrder: config.fallbackOrder ?? [] });
  } catch {
    return c.json({ ok: true, fallbackOrder: [] });
  }
});

app.post('/api/model-config', async (c) => {
  const body = await c.req.json().catch(() => null);
  const path = MODEL_CONFIG_PATHS[body?.provider];
  if (!path) return c.json({ ok: false, error: 'falta provider: "gemini"|"ollama"|"openrouter"' }, 400);
  if (!Array.isArray(body.fallbackOrder) || body.fallbackOrder.some((m) => typeof m !== 'string' || !m.trim())) {
    return c.json({ ok: false, error: 'fallbackOrder debe ser un array de strings no vacíos' }, 400);
  }
  const fallbackOrder = body.fallbackOrder.map((m) => m.trim());
  if (fallbackOrder.length === 0) return c.json({ ok: false, error: 'la lista no puede quedar vacía' }, 400);
  try {
    writeFileSync(path, JSON.stringify({ fallbackOrder }, null, 2) + '\n', 'utf8');
    return c.json({ ok: true, fallbackOrder });
  } catch (err) {
    return c.json({ ok: false, error: err.message }, 500);
  }
});

// config/task-models.json (2026-09-08, decisión del usuario tras comparar
// modelos de Ollama Cloud): selección explícita de UN modelo por grupo de
// tarea (classifiers/extraction/synthesis/deepSweep, ver lib/task-models.mjs
// para qué scripts cubre cada grupo) -- a diferencia de /api/model-config
// (lista de respaldo por proveedor), acá no hay fallback, es la elección
// directa para poder comparar calidad entre modelos.

app.get('/api/task-models', (c) => {
  return c.json({
    ok: true,
    groups: TASK_GROUPS,
    availableModels: AVAILABLE_OLLAMA_MODELS, // compat: sigue existiendo para quien no haya migrado el frontend
    modelsByProvider: getAvailableModelsByProvider(),
    // Por grupo: cada grupo solo ofrece los proveedores que sabe llamar (ver GROUP_PROVIDERS).
    modelsByGroup: Object.fromEntries(TASK_GROUPS.map((g) => [g, getAvailableModelsByProvider(g)])),
    models: getAllTaskModels(),
  });
});

app.post('/api/task-models', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.group !== 'string' || typeof body.model !== 'string' || !body.model.trim()) {
    return c.json({ ok: false, error: 'faltan group/model' }, 400);
  }
  if (!TASK_GROUPS.includes(body.group)) {
    return c.json({ ok: false, error: `group inválido: "${body.group}". Válidos: ${TASK_GROUPS.join(', ')}` }, 400);
  }
  // Desde v0.10.9 escribe en la base (settings.task_models, fuente única
  // que también lee el servidor MCP), no en config/task-models.json: escribir solo el
  // JSON local era justo lo que dejaba a cada máquina con un modelo distinto.
  // Si la base no responde, falla visible en vez de guardar solo en local.
  try {
    const models = await setTaskModel(body.group, body.model.trim(), { by: `dashboard ${hostname()}`, reason: body.reason ?? null });
    return c.json({ ok: true, models });
  } catch (err) {
    return c.json({ ok: false, error: err.message }, 500);
  }
});

// Etapa 2 (PLAN-nodos.md): higiene de recuerdos: candidatos a fusión (revisión
// humana obligatoria, ninguno se fusiona solo) y la fusión misma.
app.get('/api/merge-candidates', (c) => respond(c, runScript('list-merge-candidates.mjs', [])));

app.post('/api/merge-memories', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.from || !body?.to || !body?.reason) {
    return c.json({ ok: false, error: 'faltan from/to/reason' }, 400);
  }
  return respond(c, runScript('merge-memories.mjs', ['--from', body.from, '--to', body.to, '--reason', body.reason]));
});

// Categorías candidatos (2026-09-04): recuerdos de dominio sin lugar en la
// jerarquía (ni hijo ni padre de ningún pertenece_a), agrupados por
// similitud de sus registros -- ver list-category-candidates.mjs para el
// porqué de "sin padre Y sin hijo" y por qué quedó bajo demanda, no
// proactiva. Solo lectura, nunca crea/liga nada.
//
// A diferencia de merge-candidates/mention-candidates (texto plano, el
// usuario copia comandos a una terminal), este corre en modo --json: Oscar
// notó que la sección no dejaba hacer nada desde el dashboard mismo, a
// diferencia de "Extraer de página" -- el frontend arma tarjetas editables
// (nombre sugerido, miembros) y crea/liga con /api/create-memory de abajo, sin
// salir del navegador.
app.get('/api/category-candidates', (c) => {
  const result = runScript('list-category-candidates.mjs', ['--json']);
  if (!result.ok) return c.json({ ok: false, error: result.stderr || 'list-category-candidates.mjs falló' }, 422);
  try {
    return c.json({ ok: true, ...JSON.parse(result.stdout) });
  } catch {
    return c.json({ ok: false, error: 'list-category-candidates.mjs no devolvió JSON válido: ' + result.stdout.slice(0, 500) }, 422);
  }
});

// create-memory.mjs (2026-09-04): creación standalone de un recuerdo, opcionalmente
// ligado a un padre en el mismo llamado (--parent, ver el script para el
// diseño completo). Usado por la sección "Candidatos de categoría" para
// crear el categoría propuesto; --parent no aplica acá (el categoría nuevo
// no tiene padre todavía), el enlace a cada miembro va por /api/memory-link.
app.post('/api/create-memory', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.name) return c.json({ ok: false, error: 'falta name' }, 400);
  const args = ['--name', body.name];
  if (body.aliases) args.push('--aliases', body.aliases);
  if (body.isMeta) args.push('--is-meta');
  if (body.force) args.push('--force');
  if (body.parent) {
    if (!body.date) return c.json({ ok: false, error: '--parent requiere date' }, 400);
    args.push('--parent', body.parent, '--date', body.date);
    if (body.reason) args.push('--reason', body.reason);
  }
  return respond(c, runScript('create-memory.mjs', args));
});

// Etapa 6 (PLAN-nodos.md, 2026-09-02): grafo de relaciones recuerdo-a-recuerdo.
// list-memory-mentions.mjs es de solo lectura (revisión humana obligatoria,
// ningún enlace se crea desde acá sin pasar por memory-link.mjs); la
// auto-creación a confianza alta ya corre dentro de remember.mjs/
// remember-batch.mjs mismos, no hace falta un endpoint aparte para eso.
app.get('/api/mention-candidates', (c) => respond(c, runScript('list-memory-mentions.mjs', [])));

app.get('/api/memory-links', (c) => {
  const node = c.req.query('memory');
  if (!node) return c.json({ ok: false, error: 'falta ?memory=' }, 400);
  return respond(c, runScript('memory-link.mjs', ['--list', node]));
});

app.post('/api/memory-link', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.from || !body?.to || !body?.relation || !body?.date || !body?.reason) {
    return c.json({ ok: false, error: 'faltan from/to/relation/date/reason' }, 400);
  }
  return respond(c, runScript('memory-link.mjs', ['--from', body.from, '--to', body.to, '--relation', body.relation, '--date', body.date, '--reason', body.reason]));
});

app.post('/api/memory-unlink', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.from || !body?.to || !body?.reason) {
    return c.json({ ok: false, error: 'faltan from/to/reason' }, 400);
  }
  const args = ['--from', body.from, '--to', body.to, '--reason', body.reason];
  if (body.relation) args.push('--relation', body.relation);
  return respond(c, runScript('memory-unlink.mjs', args));
});

// Backfill guiado de alias (Etapa 6, registro #497): list-alias-candidates.mjs
// solo propone (determinístico + extracción verificada contra el texto real
// de los registros del recuerdo), set-memory-aliases.mjs es el único que escribe,
// mismo patrón "revisión humana obligatoria" que Fusionar recuerdos.
app.get('/api/alias-candidates', (c) => {
  const node = c.req.query('memory');
  return respond(c, runScript('list-alias-candidates.mjs', node ? [node] : []));
});

app.post('/api/set-memory-aliases', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.memory || !body?.reason || (!body?.aliases && !body?.remove)) {
    return c.json({ ok: false, error: 'faltan memory/reason y (aliases o remove)' }, 400);
  }
  const args = ['--memory', body.memory, '--reason', body.reason];
  args.push(body.remove ? '--remove' : '--aliases', body.remove || body.aliases);
  return respond(c, runScript('set-memory-aliases.mjs', args));
});

// Reasigna UN registro a otro recuerdo sin tocar el resto del recuerdo (distinto de
// Fusionar recuerdos, que mueve todos los registros): usado cuando
// classify-memory.mjs se equivocó o el registro se guardó con --memory a mano sin
// pensarlo (ver registro #498, caso real del registro #412).
app.post('/api/recategorize-record', async (c) => {
  const body = await c.req.json().catch(() => null);
  const adding = Boolean(body?.add);
  if (!body?.record || !body?.reason || (adding ? (body.from || body.to || body.remove) : (!body?.from || (!body?.to && !body?.remove)))) {
    return c.json({ ok: false, error: 'faltan record/reason y from + (to | remove: true), o add (para solo agregar una etiqueta)' }, 400);
  }
  if (adding) return respond(c, runScript('recategorize-record.mjs', ['--record', String(body.record), '--add', body.add, '--reason', body.reason]));
  const target = body.remove ? ['--remove'] : ['--to', body.to];
  return respond(c, runScript('recategorize-record.mjs', ['--record', String(body.record), '--from', body.from, ...target, '--reason', body.reason]));
});

// set-record-kind.mjs, 2026-09-06: cambia solo la etiqueta hecho/evento/
// compromiso de uno o más registros, sin tocar a qué recuerdo pertenecen
// (distinto de recategorize-record) ni retractarlos. Nace de un caso real
// (compromisos #94/#95/#96/#145 mal etiquetados, corregidos antes a mano
// vía SQL directo por no existir esta herramienta).
app.post('/api/set-record-kind', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.id || !body?.kind || !body?.reason) {
    return c.json({ ok: false, error: 'faltan id/kind/reason' }, 400);
  }
  return respond(c, runScript('set-record-kind.mjs', ['--record', String(body.id), '--kind', body.kind, '--reason', body.reason]));
});

// edit-record.mjs, 2026-09-08: "super edición", cualquier campo de un
// registro ya existente (claim/date/kind/source/memory) en un solo llamado
// -- a diferencia de set-record-kind/recategorize-record (cada uno un solo
// campo), pedido explícito de Oscar para correcciones directas sin
// retractar y reinsertar.
app.post('/api/edit-record', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body?.id || !body?.reason) return c.json({ ok: false, error: 'faltan id/reason' }, 400);
  const args = ['--id', String(body.id), '--reason', body.reason];
  if (body.claim !== undefined) args.push('--claim', body.claim);
  if (body.date !== undefined) args.push('--date', body.date);
  if (body.kind !== undefined) args.push('--kind', body.kind);
  if (body.source !== undefined) args.push('--source', body.source);
  if (body.memory !== undefined) args.push('--memory', body.memory);
  if (body.createMemory) args.push('--create-memory');
  return respond(c, runScript('edit-record.mjs', args));
});

// No hay endpoint que ejecute extract-records.mjs: esa tarea corre en una
// terminal real (para poder usar --review), el frontend solo arma el
// comando (ver sección "Extraer de sesión" en public/index.html). Decisión
// del usuario tras encontrar que la selección de sesión desde el navegador era
// más fricción de la que valía: "extraer de sesión" ya es posible desde
// Chat/Cowork (MyMCP + skill), Code, o el .mjs a mano.

// extract-page-records.mjs sí tiene endpoint (2026-08-31), a diferencia de
// extract-records.mjs de arriba: --json no pregunta nada por stdin (a
// diferencia de --review), entrega los candidatos con sus recuerdos parecidos
// ya calculados en un solo JSON: la revisión aprobar/editar/saltar la hace
// el frontend con sus propios controles, no una terminal. La inserción
// sigue yendo por /api/remember-batch, sin código nuevo de escritura acá.
app.get('/api/extract-page-records', (c) => {
  const page = c.req.query('page');
  if (!page) return c.json({ ok: false, error: 'falta ?page=' }, 400);
  const provider = c.req.query('provider');
  const model = c.req.query('model');
  const args = ['--page', page, '--json'];
  if (provider) args.push('--provider', provider);
  if (model) args.push('--model', model);
  const result = runScript('extract-page-records.mjs', args);
  if (!result.ok) return c.json({ ok: false, error: result.stderr || 'extract-page-records.mjs falló' }, 422);
  try {
    return c.json({ ok: true, ...JSON.parse(result.stdout) });
  } catch {
    return c.json({ ok: false, error: 'extract-page-records.mjs no devolvió JSON válido: ' + result.stdout.slice(0, 500) }, 422);
  }
});

// Sección "Acerca de": versión instalada, chequeo de actualizaciones
// (check-for-updates.mjs, ver CLAUDE.md "Mantenimiento: revisar e instalar
// actualizaciones" para el procedimiento real de traer una versión nueva --
// esto solo informa) y la dirección de contacto para el botón "Enviar
// comentarios" del frontend.
app.get('/api/version', (c) => {
  let version = '0.0.0';
  try {
    version = readFileSync(VERSION_PATH, 'utf8').trim();
  } catch { /* sin VERSION, queda el default */ }
  return c.json({ ok: true, version });
});

app.get('/api/check-for-updates', (c) => {
  const result = runScript('check-for-updates.mjs', ['--json']);
  try {
    return c.json(JSON.parse(result.stdout));
  } catch {
    return c.json({ ok: false, error: result.stderr || 'check-for-updates.mjs no devolvió JSON válido' }, 422);
  }
});

// feedback.json nunca se commitea (contiene una dirección de contacto real,
// ver .gitignore) -- si todavía no existe, se lee el .example como default
// (email vacío) sin escribir nada todavía, igual que .env/.env.example.
app.get('/api/feedback-config', (c) => {
  try {
    return c.json({ ok: true, ...JSON.parse(readFileSync(FEEDBACK_CONFIG_PATH, 'utf8')) });
  } catch {
    try {
      return c.json({ ok: true, ...JSON.parse(readFileSync(FEEDBACK_CONFIG_EXAMPLE_PATH, 'utf8')) });
    } catch {
      return c.json({ ok: true, email: '' });
    }
  }
});

app.post('/api/feedback-config', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (typeof body?.email !== 'string') return c.json({ ok: false, error: 'falta email (puede ser cadena vacía)' }, 400);
  try {
    writeFileSync(FEEDBACK_CONFIG_PATH, JSON.stringify({ email: body.email.trim() }, null, 2) + '\n', 'utf8');
    return c.json({ ok: true, email: body.email.trim() });
  } catch (err) {
    return c.json({ ok: false, error: err.message }, 500);
  }
});

// Botón "Reiniciar servidor" del dashboard (2026-09-14, portado desde
// D:\UAObrain tras 3 iteraciones probadas en vivo, ver ahí para el
// historial completo de qué se probó y falló):
//
// v1 (descartada): `spawn` directo del propio hijo, sin `windowsHide`. En
// UAObrain causó ~15 ventanas de terminal abriéndose y muriendo -- teoría
// en su momento: una Tarea Programada de Windows (install-boot-task.ps1,
// si está instalada en esta máquina) también vigila este proceso, matar
// "el suyo" haría que Windows lo relanzara por su cuenta, compitiendo por
// el puerto.
//
// v2 (descartada): delegar el reinicio por completo a la tarea (`schtasks
// /end` + `/run` síncronos) en vez de competir con ella. Falló distinto y
// peor: `/run` sobre una tarea configurada con `-WindowStyle Hidden` SÍ
// abre una ventana visible cuando se dispara a mano en la misma sesión
// interactiva -- limitación conocida de `-WindowStyle Hidden` de
// PowerShell, no de Task Scheduler. Esa ventana quedaba como el único
// proceso real corriendo el server, cerrarla mataba el dashboard sin
// ningún respaldo.
//
// v3 (esta): `spawn` directo del propio hijo (nunca PowerShell, nunca
// `schtasks /run`), con `windowsHide: true` -- el mecanismo propio de Node
// para esto, documentado y confiable a diferencia de `-WindowStyle
// Hidden`. `schtasks /end` se mantiene solo como limpieza defensiva del
// estado "corriendo" de la tarea si existe, nunca dispara un proceso ni
// abre nada. Verificado en UAObrain: un solo proceso tras el clic, estable
// 80s después (pasado el RestartInterval de 1 min de la tarea).
const TASK_NAME = 'SegundoCerebroDashboard';
function hasScheduledTask() {
  if (process.platform !== 'win32') return false;
  const r = spawnSync('schtasks', ['/query', '/tn', TASK_NAME], { windowsHide: true });
  return r.status === 0;
}

// Revision de etiquetas (garden.mjs, 2026-10-02): muestreo al azar de registros de extraccion
// automatica y senales de texto, ambos sin revisar. Corregir una etiqueta reutiliza
// /api/recategorize-record; aqui solo se listan los items y se guarda el veredicto.
function gardenJson(c, args) {
  const result = runScript('garden.mjs', [...args, '--json']);
  try { return c.json({ ok: true, ...JSON.parse(result.stdout) }); }
  catch { return c.json({ ok: false, error: result.stderr || 'garden.mjs no devolvio JSON valido' }, 500); }
}
const gardenNum = (v, d, max) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n <= max ? String(n) : String(d); };
app.get('/api/garden/sample', (c) => gardenJson(c, ['--sample', gardenNum(c.req.query('n'), 3, 20), '--since', gardenNum(c.req.query('since'), 3, 60)]));
app.get('/api/garden/signals', (c) => gardenJson(c, ['--since', gardenNum(c.req.query('since'), 3, 60), '--limit', gardenNum(c.req.query('limit'), 10, 50)]));
app.get('/api/garden/stats', (c) => gardenJson(c, ['--stats']));
app.get('/api/garden/proposals', (c) => gardenJson(c, ['--proposals', gardenNum(c.req.query('limit'), 20, 100)]));
app.get('/api/garden/proposals/decided', (c) => gardenJson(c, ['--decided', gardenNum(c.req.query('hours'), 24, 720)]));
app.post('/api/garden/proposal', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(Number(body?.id)) || !['accept', 'reject', 'undo'].includes(body?.decision)) {
    return c.json({ ok: false, error: 'faltan id (numero) y decision (accept|reject|undo)' }, 400);
  }
  return respond(c, runScript('garden.mjs', ['--proposal', String(Number(body.id)), body.decision]));
});
app.post('/api/garden/verdict', async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!Number.isInteger(Number(body?.record)) || !['ok', 'corrected'].includes(body?.verdict)) {
    return c.json({ ok: false, error: 'faltan record (numero) y verdict (ok|corrected)' }, 400);
  }
  const args = ['--verdict', String(Number(body.record)), body.verdict];
  if (body.note) args.push('--note', String(body.note));
  return respond(c, runScript('garden.mjs', args));
});

app.post('/api/restart', (c) => {
  c.header('Connection', 'close');
  const managedByTask = hasScheduledTask();
  setTimeout(() => {
    server.close(() => {
      if (managedByTask) spawnSync('schtasks', ['/end', '/tn', TASK_NAME], { windowsHide: true });

      // Append, no 'w': mismo archivo que ya usa quien arranca este server a
      // mano (`> dashboard.log 2>&1`) -- con 'ignore' el proceso relanzado
      // no dejaba ningún rastro si fallaba al iniciar, justo el escenario
      // que este botón existe para diagnosticar.
      const logFd = openSync(join(SERVER_DIR, 'dashboard.log'), 'a');
      const child = spawn(process.execPath, [THIS_SCRIPT, '--port', String(PORT)], {
        detached: true,
        stdio: ['ignore', logFd, logFd],
        windowsHide: true,
        cwd: SERVER_DIR,
      });
      child.unref();
      process.exit(0);
    });
  }, 200); // deja que la respuesta de abajo salga por el socket antes de cerrar el server
  return c.json({ ok: true, message: 'Reiniciando. Espera unos segundos y recarga la página.' });
});

const server = serve({ fetch: app.fetch, port: PORT, hostname: '127.0.0.1' }, (info) => {
  console.log(`Dashboard server en http://127.0.0.1:${info.port} (solo localhost, nunca exponer a la red)`);
});

// Con la tarea de arranque instalada (install-boot-task.ps1), este caso deja
// de ser raro: alguien arrancando el server a mano para desarrollar mientras
// la tarea de inicio de sesión ya lo dejó corriendo. Fallar con gracia en vez
// de un stack trace crudo.
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`Ya hay un servidor escuchando en el puerto ${PORT}, probablemente la tarea de arranque ya lo dejó corriendo. Nada que hacer, abre http://127.0.0.1:${PORT} en el navegador.`);
    process.exit(0);
  }
  throw err;
});
