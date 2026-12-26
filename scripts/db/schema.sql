-- Fase 1: esquema minimo. Solo texto + slug + tipo, sin extraccion todavia.
-- pgvector se habilita ahora para no tener que migrar en Fase 2, pero la
-- columna embedding queda nula hasta entonces.

create extension if not exists vector;

create table if not exists pages (
  id bigint generated always as identity primary key,
  slug text unique not null,
  type text not null,
  title text,
  content text not null,
  tags text[] not null default '{}',
  embedding vector(1024),
  source_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists pages_type_idx on pages (type);
create index if not exists pages_tags_idx on pages using gin (tags);

-- Fase 2b (2026-08-22, retroactiva): la regla dura de "fuente obligatoria"
-- que el plano original pedia para TODO recall (principio 3) solo se habia
-- aplicado a `records`, no a `pages` -- `source_path` era nullable, asi que
-- search_pages() podia devolver una pagina sin saber de donde salio. Se
-- verifico que las 30 paginas cargadas hoy ya traian source_path (lo pone
-- load-pages.mjs siempre), asi que la constraint no rompe nada existente,
-- solo cierra la puerta a que alguien inserte una pagina sin fuente en el
-- futuro (a mano, via SQL directo, saltandose el loader).

alter table pages alter column source_path set not null;

-- 2026-08-22: `embed-pages.mjs` re-embebia las 30 paginas completas en
-- cada corrida, sin importar si el contenido habia cambiado. Con Ollama
-- local eso era gratis; con Voyage (Etapa 7) cada corrida manda texto real
-- a una API de pago sin necesidad. `embedded_at` deja re-embeber solo lo
-- que cambio desde el ultimo embed (comparado contra `updated_at`, que a
-- su vez load-pages.mjs ya no toca si el contenido no cambio de verdad).
alter table pages add column if not exists embedded_at timestamptz;

-- Fase 2: busqueda hibrida (vector + texto completo), fusionada con
-- Reciprocal Rank Fusion (RRF, k=60), sin necesidad de afinar pesos a mano.
-- Sin reranker: a esta escala (decenas de paginas) la busqueda hibrida sola
-- alcanza, y asi funciona igual desde cualquier dispositivo, incluido el
-- celular, sin depender de un modelo corriendo en una maquina especifica.

alter table pages add column if not exists content_tsv tsvector
  generated always as (to_tsvector('spanish', coalesce(title, '') || ' ' || content)) stored;

create index if not exists pages_content_tsv_idx on pages using gin (content_tsv);

-- Migracion a Voyage AI (2026-08-22): nomic-embed-text via Ollama era local
-- y solo ingles/multilingue-mediocre; voyage-4-lite es multilingue de
-- verdad, gratis (200M tokens), y se llama por HTTPS desde cualquier lado,
-- incluida la futura Fase 4 (MCP alojado en la nube). Dimension distinta
-- (1024, no 768), asi que no pueden convivir dos modelos en la misma
-- columna: se pone en null y se re-embebe todo (30 paginas, pocos registros,
-- escala pequena, migracion barata) en vez de mantener dos espacios
-- vectoriales.

do $$
declare
  current_type text;
begin
  select format_type(atttypid, atttypmod) into current_type
  from pg_attribute
  where attrelid = 'pages'::regclass and attname = 'embedding' and not attisdropped;
  if current_type is distinct from 'vector(1024)' then
    execute 'alter table pages alter column embedding type vector(1024) using null';
  end if;
end $$;

drop function if exists search_pages(vector(768), text, int);
drop function if exists search_pages(vector(1024), text, int);

-- 2026-08-28: exclude_slug opcional (default null, no rompe llamadores
-- existentes) para que las paginas de bitacora de construccion (ej.
-- projects/segundo-cerebro-dashboard-log) no compitan en busquedas
-- normales -- un registro meta que menciona textualmente una pregunta real de
-- prueba puede rankear mas alto que el contenido real sobre ese tema
-- (hallazgo en vivo, dashboard "Buscar" + sintesis, 28-ago-2026).
create or replace function search_pages(
  query_embedding vector(1024),
  query_text text,
  match_count int default 10,
  exclude_slug text default null
)
returns table (
  slug text,
  type text,
  title text,
  content text,
  source_path text,
  updated_at timestamptz,
  score float
)
language sql stable as $$
  with vector_ranked as (
    select id, row_number() over (order by embedding <=> query_embedding) as rnk
    from pages
    where embedding is not null and source_path is not null
      and (exclude_slug is null or slug is distinct from exclude_slug)
    order by embedding <=> query_embedding
    limit 50
  ),
  text_ranked as (
    select id, row_number() over (order by ts_rank(content_tsv, plainto_tsquery('spanish', query_text)) desc) as rnk
    from pages
    where content_tsv @@ plainto_tsquery('spanish', query_text) and source_path is not null
      and (exclude_slug is null or slug is distinct from exclude_slug)
    limit 50
  ),
  fused as (
    select coalesce(v.id, t.id) as id,
           coalesce(1.0 / (60 + v.rnk), 0) + coalesce(1.0 / (60 + t.rnk), 0) as score
    from vector_ranked v
    full outer join text_ranked t on v.id = t.id
  )
  select p.slug, p.type, p.title, p.content, p.source_path, p.updated_at, f.score
  from fused f
  join pages p on p.id = f.id
  order by f.score desc
  limit match_count;
$$;

-- Rediseno memory (2026-08-29, ver PLAN-recuerdos.md y registro #289 de
-- segundo-cerebro): `pages` es herencia literal de gbrain y quedo divorciada
-- de `records` (4 casos de estudio reales lo confirmaron el mismo dia).
-- `memories` reemplaza a `page_slug` como mecanismo de agrupacion: clave
-- natural en texto (no id numerico, "mas facil de identificar humanamente",
-- decision del usuario), sin `content` propio -- el "contenido" de una
-- recuerdo es la suma de sus registros vigentes, nunca una prosa mantenida a
-- mano que se puede desactualizar. `merged_into` deja fusionar recuerdos sin
-- borrar nada (mismo principio de `valid_until`/`superseded_by` en
-- `records`): un recuerdo fusionado sigue existiendo como fila, solo apunta
-- a su reemplazo.
--
-- Terminologia (2026-09-05): "recuerdo" (tabla `memories` en el codigo, en
-- ingles para el scaffold generico) es el equivalente conceptual de lo que
-- antes se llamaba "nodo" -- una entidad/tema que agrupa registros
-- (hecho/evento/compromiso, ahora "registro") a lo largo del tiempo.
-- "Categoria" y "subcategoria" (antes "supernodo"/"sub-supernodo") NO son
-- una tabla aparte: son recuerdos comunes, conectados a sus hijos por
-- convencion via `memory_links` (nunca forzado por FK), a proposito -- ver
-- el comentario de `memory_links` mas abajo sobre por que la jerarquia no
-- se fuerza en el schema.
create table if not exists memories (
  name text primary key,
  aliases text[] not null default '{}',
  created_at timestamptz not null default now(),
  merged_into text references memories(name)
);

-- Recuerdo "meta" (2026-09-02): sobre el propio segundo cerebro (ej. el
-- recuerdo que registra la construccion del sistema), no sobre un
-- tema/proyecto de dominio. Verificado en vivo que arruina la mineria de
-- relaciones: al registrar TODO lo que pasa en el sistema, "se relaciona"
-- trivialmente con cualquier otro recuerdo (tautologia), e infla el costo de
-- cualquier barrido porque aparece en todos los pares. list-link-candidates*.mjs
-- lo excluyen siempre. Se marca a mano, nunca se infiere.
alter table memories add column if not exists is_meta boolean not null default false;

-- Fase 3: registros atomicos con fecha y fuente OBLIGATORIAS (nunca
-- nullable), la fecha se captura al momento de escribir, nunca se adivina
-- despues sobre texto libre (principio 2 del plano), y ningun registro
-- existe sin saber de donde salio (principio 3).

create table if not exists records (
  id bigint generated always as identity primary key,
  page_slug text references pages(slug) on delete set null,
  claim text not null,
  kind text not null default 'fact',
  date date not null,
  source text not null,
  confidence real not null default 1.0,
  created_at timestamptz not null default now()
);

create index if not exists records_page_slug_idx on records (page_slug);
create index if not exists records_date_idx on records (date);

-- `records` va antes de `record_memories` porque esta la referencia: con el
-- orden anterior este archivo fallaba en una base vacia (corregido en v0.12.8).

-- Tabla de union many-to-many: un registro puede pertenecer a varias
-- recuerdos (ej. algo sobre Jane Doe que tambien es sobre atlas-2026),
-- decision 2026-08-29 tras notar que un recuerdo de columna unica forzaria
-- elegir una sola. FK real en ambos lados (a diferencia de un `text[]`
-- suelto, que Postgres no puede validar elemento por elemento).
create table if not exists record_memories (
  record_id bigint not null references records(id) on delete cascade,
  memory_name text not null references memories(name),
  primary key (record_id, memory_name)
);

create index if not exists record_memories_memory_idx on record_memories (memory_name);

-- Relacion recuerdo-a-recuerdo persistente (2026-09-02): distinta de
-- record_memories, que conecta recuerdos solo indirectamente cuando UN
-- registro puntual menciona a ambas (capacidad que existe desde el diseno
-- de arriba pero que en la practica nunca se ha usado -- 0 registros con
-- 2+ recuerdos hasta hoy). `memory_links` es la conexion declarada
-- explicitamente entre dos recuerdos que existen independientemente ("John
-- colabora en Atlas", "Atlas esta reportado en el plan 2026-2"), sin
-- depender de que algun registro las mencione juntas. Tambien es el
-- mecanismo de la jerarquia categoria > subcategoria > recuerdo (2026-09-05):
-- una categoria/subcategoria es un recuerdo comun conectado a sus hijos por
-- una fila aqui (`relation` como 'pertenece_a' o similar), nunca una
-- columna/FK dedicada -- la jerarquia existe por convencion, no forzada por
-- el schema, a proposito (ver `relation` abajo).
-- `relation` es texto libre (no un enum fijo) a proposito: la variedad de
-- relaciones humanas reales (colabora_con, parte_de, reportado_en,
-- contacto_de, pertenece_a...) no cabe bien en una lista cerrada, y fijarla
-- de antemano solo generaria el mismo problema que un `kind` demasiado
-- rigido. Se crea a mano (memory-link.mjs) o automaticamente en dos casos
-- puntuales, ambos con revision humana disponible despues, no antes: una
-- mencion incidental de otro recuerdo dentro de un claim nuevo (2026-09-02,
-- filtrado por confianza del clasificador, puede descartarse como ruido), y
-- un registro co-etiquetado explicitamente a 2+ recuerdos a la vez via
-- memory/--memory (2026-09-19, la relacion ya esta confirmada por quien
-- llamo a remember, el clasificador solo le pone nombre, nunca decide si se
-- crea). Fusionar recuerdos (merge-memories.mjs) sigue siendo manual sin
-- excepcion -- mismo criterio fail-closed: una relacion equivocada solo
-- contamina la consulta de "que se conecta con X", pero un merge equivocado
-- es mucho mas dificil de deshacer.
create table if not exists memory_links (
  from_memory text not null references memories(name),
  to_memory text not null references memories(name),
  relation text not null,
  source text not null,
  date date not null,
  created_at timestamptz not null default now(),
  primary key (from_memory, to_memory, relation),
  check (from_memory <> to_memory)
);

create index if not exists memory_links_to_idx on memory_links (to_memory);

alter table memory_links enable row level security;

-- Memoria (en sentido literal de cache, no de la tabla de recuerdos) de que
-- pares de recuerdos ya se compararon con el LLM buscando relaciones no
-- literales (list-link-candidates-deep.mjs, 2026-09-02), sin esto, cada
-- corrida futura repetiria TODOS los pares desde cero, y el costo creceria
-- cuadraticamente con el numero de recuerdos. Con esto, solo se re-evalua un
-- par si algun lado tiene registros nuevos desde el ultimo check
-- (record_count_a/b guardan el conteo al momento de revisar). memory_a/memory_b
-- siempre en orden alfabetico (mismo par sin importar el orden de entrada),
-- para no duplicar el registro.
create table if not exists memory_pair_checks (
  memory_a text not null references memories(name),
  memory_b text not null references memories(name),
  record_count_a int not null,
  record_count_b int not null,
  links_found int not null default 0,
  model text not null,
  checked_at timestamptz not null default now(),
  primary key (memory_a, memory_b),
  check (memory_a < memory_b)
);

alter table memory_pair_checks enable row level security;

alter table record_memories enable row level security;

-- RLS deny-all (ninguna politica) para los roles anon/authenticated de
-- PostgREST -- nuestro propio acceso (scripts via SUPABASE_DB_URL, MCP via
-- supabase-js con service_role) no pasa por esos roles, asi que esto no
-- rompe nada propio, solo cierra el hueco de exposicion publica. `pages` y
-- `records` la tenian desde el incidente real de la Etapa 15 (2026-08-25,
-- alerta CRITICAL de Supabase) pero nunca quedo escrita aqui, se agrega
-- retroactivamente para que schema.sql sea la fuente de verdad completa,
-- no solo lo nuevo. Idempotente: alter...enable no falla si ya estaba.
alter table pages enable row level security;
alter table records enable row level security;
alter table memories enable row level security;

-- Fase 4: deteccion de contradicciones al momento de escribir un registro,
-- no basta con confiar en que quien capture recuerde buscar antes, el gate
-- vive en remember.mjs mismo, asi que corre sin importar que sesion llame.
-- `valid_until` null = registro vigente; uno reemplazado apunta a su
-- reemplazo via `superseded_by`, sin borrar nada (historial completo queda
-- consultable con `--all` en timeline.mjs).

alter table records add column if not exists embedding vector(1024);
alter table records add column if not exists valid_until timestamptz;
alter table records add column if not exists superseded_by bigint references records(id);

-- Complemento estructural (2026-09-15, portado desde D:\MyBrain): un
-- registro que agrega informacion real sobre el mismo asunto de otro,
-- pero no repite todo lo que el otro ya decia, no debe reemplazarlo
-- (perderia lo que el viejo aportaba) ni tampoco mutarlo por texto
-- (reproduciria, a nivel de registro individual, el mismo problema de
-- dilucion semantica que ya se documento a nivel de recuerdo). Queda
-- como fila propia, con su propio embedding, buscable por si misma, y se
-- ata a lo que complementa via FK para que records_search/
-- memory_match_records lo anexen siempre al resultado, sin importar
-- donde caiga en el ranking de similitud.
alter table records add column if not exists complements bigint references records(id);
create index if not exists records_complements_idx on records (complements) where complements is not null;

-- source_at (2026-09-22, portado desde MyBrain en v0.10.0): instante real del
-- mensaje o evento fuente, distinto de created_at (cuándo se INSERTÓ la fila) y
-- de date (solo el día calendario del evento, sin hora). Nullable: solo se
-- conoce cuando el capturador puede derivarlo (una captura en vivo, donde el
-- momento de inserción SÍ coincide con el evento, o un lote que lo trae). Lo
-- usa lib/classify-duplicate.mjs (y su port en los dos servidores MCP) para
-- bloquear un "supersedes" cuando el registro nuevo describe un estado
-- cronológicamente anterior al candidato que pretende reemplazar -- sin esto,
-- un registro insertado tarde pero sobre un estado viejo podía superar a uno
-- insertado antes pero sobre un estado más nuevo.
alter table records add column if not exists source_at timestamptz;

alter table records add column if not exists content_tsv tsvector
  generated always as (to_tsvector('spanish', claim)) stored;

create index if not exists records_content_tsv_idx on records using gin (content_tsv);
create index if not exists records_live_idx on records (valid_until) where valid_until is null;

-- Unicidad de texto entre registros vigentes (2026-10-02): dos
-- llamadas simultaneas a remember con el mismo texto pasaban ambas la guarda de
-- aplicacion (ninguna habia insertado todavia). El indice cierra la carrera en la
-- base. Compara el texto sin contar espacios ni mayusculas, igual que las guardas
-- de remember.mjs, remember-batch.mjs y el servidor MCP. Parcial: un registro
-- retractado o reemplazado (valid_until no nulo) no cuenta. Si la base ya tiene
-- duplicados vigentes, no se crea y avisa en vez de romper esta pasada de
-- schema.sql: retracta las copias (forget.mjs) y vuelve a correr el schema.
do $$
begin
  create unique index if not exists records_live_claim_uniq
    on records (md5(lower(regexp_replace(btrim(claim), '\s+', ' ', 'g'))))
    where valid_until is null;
exception when unique_violation then
  raise notice 'records_live_claim_uniq no se creo: hay registros vigentes con texto identico. Retracta las copias y vuelve a correr schema.sql.';
end $$;

-- Revision humana de etiquetas (2-oct-2026, garden.mjs): cada fila es un registro cuyas
-- etiquetas se reviso a mano. Sirve de cursor (que no vuelva a salir) y de conjunto
-- de referencia verificado para medir la tasa real de error del etiquetado. Una fila por
-- registro: la ultima decision gana. verdict: ok (etiquetas correctas) o corrected
-- (hubo que moverlas o quitarlas).
create table if not exists record_reviews (
  record_id bigint primary key references records(id) on delete cascade,
  verdict text not null check (verdict in ('ok', 'corrected')),
  note text,
  reviewed_at timestamptz not null default now()
);
alter table record_reviews enable row level security;

-- Propuestas de etiqueta pendientes de confirmación (v0.11.0): el clasificador de recuerdos ya no etiqueta solo.
-- Con alguien presente (remember.mjs, MyMCP remember) la propuesta bloquea el
-- registro hasta que se confirme; sin nadie mirando (extract-records.mjs,
-- remember-batch.mjs) el registro se guarda solo con lo pedido o el primario
-- auto-resuelto, y cada propuesta queda aquí para aceptarla o descartarla en el
-- dashboard (Revisión de etiquetas > Propuestas pendientes). Caso que lo motivó:
-- recuerdos adicionales puestos solos contaminaron un recuerdo ajeno y, como el
-- clasificador usa los registros del recuerdo como ejemplos, el error se
-- reforzaba con cada registro nuevo.
--   additional  recuerdo existente además de los que tiene
--   instead     recuerdo existente sugerido en vez del que se pidió
--   new         recuerdo nuevo sugerido (aceptarlo lo crea)
create table if not exists memory_proposals (
  id bigserial primary key,
  record_id bigint not null references records(id) on delete cascade,
  memory_name text not null,
  kind text not null check (kind in ('additional', 'instead', 'new')),
  confidence real,
  reasoning text,
  model text,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique (record_id, memory_name)
);
alter table memory_proposals enable row level security;
-- Recuerdo que la aceptación ligó de verdad (null si el registro ya lo tenía): deshacer
-- solo quita esa etiqueta, nunca una que existía antes de aceptar.
alter table memory_proposals add column if not exists linked_memory text;
create index if not exists memory_proposals_pending_idx on memory_proposals (created_at) where status = 'pending';

do $$
declare
  current_type text;
begin
  select format_type(atttypid, atttypmod) into current_type
  from pg_attribute
  where attrelid = 'records'::regclass and attname = 'embedding' and not attisdropped;
  if current_type is distinct from 'vector(1024)' then
    execute 'alter table records alter column embedding type vector(1024) using null';
  end if;
end $$;

-- Fase 5: busqueda general sobre `records`, independiente de `pages`, la
-- misma pregunta debe encontrar un registro vigente aunque la pagina
-- asociada (si existe) no rankee bien, y sin importar de que carpeta venga
-- (people/, projects/, guides/, daily/, wiki/): la friccion pages-vs-records
-- no es un problema de people/, es un problema de tener dos dominios
-- separados, y se cierra a nivel de busqueda, no carpeta por carpeta.

drop function if exists facts_search(vector(768), text, int);
drop function if exists facts_search(vector(1024), text, int);

-- Rediseno memory (2026-08-29): exclude_page_slug -> exclude_node, filtra
-- contra fact_nodes en vez de la columna page_slug (retirada mas adelante en
-- esta misma etapa). page_slug era una relacion 1:1, node era N:N, asi que
-- la columna de salida cambia de `page_slug text` a `nodes text` (agregados
-- con string_agg), mismo motivo por el que hace falta el `drop function`
-- primero (create or replace no permite cambiar el tipo de retorno, ver
-- Etapa 2b/7).
drop function if exists facts_search(vector(1024), text, int, text);

-- Renombrado (2026-09-05): facts_search -> records_search, exclude_node ->
-- exclude_memory, fact_nodes -> record_memories, nodes -> memories, mismo
-- drop-first (cambia nombre de funcion Y tipo de retorno).
drop function if exists facts_search(vector(1024), text, int, text);

-- Hallazgo 2026-08-31: una pregunta que nombra un proyecto por su recuerdo
-- (ej. "estado del proyecto Atlas") puede no encontrar nada, aunque
-- memory-status.mjs si resuelve ese mismo recuerdo sin problema, porque
-- content_tsv solo indexa `claim`, y la palabra "Atlas" (o cualquier alias
-- del recuerdo) puede no aparecer literalmente en ningun registro vigente
-- (ver atlas-2026: sus registros hablan de Jane Doe/la universidad
-- socia/el pitch, nunca dicen "Atlas"). Se agrega una tercera rama de RRF
-- que compara el nombre/alias del recuerdo ligado a cada registro contra
-- la consulta, para que el nombre del proyecto sea, por si solo, una senal
-- de busqueda valida.
-- 2026-09-15 (portado desde D:\MyBrain): se agrega `complements` al tipo
-- de retorno, y una segunda pasada despues del ranking normal que anexa
-- cualquier registro que complemente a uno de los ganadores, sin
-- importar su propio score. Los winners (top match_count por RRF) no
-- cambian de orden ni de seleccion, esto solo GARANTIZA que un
-- complemento no se pierda por quedar fuera del top-50 de cada rama o
-- del top match_count final.
drop function if exists records_search(vector(1024), text, int, text);

create or replace function records_search(
  query_embedding vector(1024),
  query_text text,
  match_count int default 10,
  exclude_memory text default null
)
returns table (
  id bigint,
  claim text,
  date date,
  source text,
  kind text,
  memories text,
  score float,
  complements bigint
)
language sql stable as $$
  with vector_ranked as (
    select id, row_number() over (order by embedding <=> query_embedding) as rnk
    from records
    where embedding is not null and valid_until is null
      and (exclude_memory is null or not exists (
        select 1 from record_memories rm where rm.record_id = records.id and rm.memory_name = exclude_memory
      ))
    order by embedding <=> query_embedding
    limit 50
  ),
  text_ranked as (
    select id, row_number() over (order by ts_rank(content_tsv, plainto_tsquery('spanish', query_text)) desc) as rnk
    from records
    where content_tsv @@ plainto_tsquery('spanish', query_text) and valid_until is null
      and (exclude_memory is null or not exists (
        select 1 from record_memories rm where rm.record_id = records.id and rm.memory_name = exclude_memory
      ))
    limit 50
  ),
  -- v0.11.0: se retira la rama memory_ranked (nombre/alias del recuerdo
  -- contra la consulta, con peso 1/rnk). Bastaba UNA palabra en comun,
  -- tambien generica ("proyecto" -> cualquier recuerdo proyecto-*, "iniciar"
  -- -> "iniciativa" por raiz), y con ese peso unas 30 veces mayor que las
  -- otras ramas, los registros de esos recuerdos desplazaban del pool al
  -- resultado correcto. Lo que la rama cubria (un proyecto nombrado cuyos
  -- registros no dicen su nombre) ya lo resuelve aparte el router de
  -- recuerdos de search.mjs y del MCP (alias exacto por palabra completa +
  -- identidad semantica, memory_match_records): para que funcione, el
  -- recuerdo necesita como alias la palabra corta con que se lo nombra.
  fused as (
    select coalesce(v.id, t.id) as id,
           coalesce(1.0 / (60 + v.rnk), 0) + coalesce(1.0 / (60 + t.rnk), 0) as score
    from vector_ranked v
    full outer join text_ranked t on v.id = t.id
  ),
  winners as (
    select r.id, r.claim, r.date, r.source, r.kind,
           (select string_agg(memory_name, ', ' order by memory_name) from record_memories where record_id = r.id) as memories,
           fu.score,
           r.complements
    from fused fu
    join records r on r.id = fu.id
    order by fu.score desc
    limit match_count
  ),
  complement_rows as (
    select r.id, r.claim, r.date, r.source, r.kind,
           (select string_agg(memory_name, ', ' order by memory_name) from record_memories where record_id = r.id) as memories,
           0::float as score,
           r.complements
    from records r
    where r.valid_until is null
      and r.complements in (select id from winners)
      and r.id not in (select id from winners)
      and (exclude_memory is null or not exists (
        select 1 from record_memories rm where rm.record_id = r.id and rm.memory_name = exclude_memory
      ))
  )
  select * from winners
  union all
  select * from complement_rows
  order by score desc;
$$;

-- Fase 4 del plan (MCP propio, 2026-08-22): remember.mjs hace este chequeo
-- de similitud con SQL crudo via pg, pero el Edge Function del MCP solo
-- tiene el cliente supabase-js (RPC, no SQL arbitrario), se expone la
-- misma logica como funcion para que ambos caminos (CLI y MCP) compartan
-- exactamente el mismo criterio, no una reimplementacion aparte.

-- Rediseno memory (2026-08-29): esta se quedo sin migrar en la primera
-- pasada de schema.sql porque solo la usan los dos servidores MCP (nadie
-- mas la llama, ver grep), no scripts/db/*.mjs, page_slug -> nodes, mismo
-- patron que facts_search/facts_timeline.
drop function if exists facts_similar(vector(1024), int);

-- Renombrado (2026-09-05): facts_similar -> records_similar, nodes -> memories.
drop function if exists facts_similar(vector(1024), int);

-- source_at agregado a esta función (v0.10.0): cambiar el tipo de retorno de una
-- función existente exige drop + create, `create or replace` no basta (Postgres
-- lo rechaza con 42P13 si difieren las columnas devueltas).
drop function if exists records_similar(vector(1024), int);

create function records_similar(query_embedding vector(1024), match_count int default 5)
returns table (
  id bigint,
  claim text,
  date date,
  source text,
  kind text,
  memories text,
  similarity float,
  source_at timestamptz
)
language sql stable as $$
  select r.id, r.claim, r.date, r.source, r.kind,
         (select string_agg(memory_name, ', ' order by memory_name) from record_memories where record_id = r.id) as memories,
         1 - (r.embedding <=> query_embedding) as similarity,
         r.source_at
  from records r
  where r.valid_until is null and r.embedding is not null
  order by r.embedding <=> query_embedding
  limit match_count;
$$;

-- Etapa 2 (PLAN-recuerdos.md, 2026-08-29): desambiguacion de recuerdos via
-- busqueda vectorial en vez de comparar nombres o mandar todos los claims
-- de cada recuerdo a un LLM. No hay `memories.embedding` que mantener (evita
-- recalcular un centroide cada vez que se agrega/retracta un registro): se
-- compara el claim nuevo contra los embeddings de registros individuales ya
-- existentes (que ya se generan siempre), se agrupa por recuerdo via
-- record_memories, y se rankea por recuerdo segun su mejor (mas similar)
-- registro. Barato, siempre actualizado sin mantenimiento aparte. Una
-- recuerdo fusionado (merged_into) no deberia aparecer nunca aqui:
-- merge-memories.mjs reasigna sus record_memories al recuerdo destino, asi
-- que una vacia simplemente no compite.
--
-- 2026-08-30: un solo ejemplo por recuerdo (el mejor) demostro en produccion
-- no alcanzar, si el mejor registro vigente de un recuerdo resulta ser de un
-- subtema distinto al que realmente coincide, el LLM se deja llevar por la
-- similitud tematica del ejemplo mostrado y elige el recuerdo equivocado
-- (caso real documentado en PLAN-recuerdos.md Etapa 2). Ahora se devuelven
-- hasta `examples_per_memory` ejemplos (los mas similares) por recuerdo
-- candidata, para que el clasificador vea el patron del recuerdo, no un
-- solo punto de datos.
-- 2026-08-30, segunda vuelta: los 3 ejemplos tampoco alcanzaron para el caso
-- DB1/DB2, diagnostico correcto esta vez: ningun ejemplo cubre el subtema
-- del registro nuevo (infraestructura generica de GitHub que no diferencia
-- los cursos), asi que ni el retrieval ni el LLM tienen senal tematica
-- real. La unica senal que si distingue es el nombre literal del curso en
-- el texto, y `memories.aliases` (existe desde la Etapa 1, nunca poblado)
-- es justo para esto: se agrega al resultado para que el clasificador
-- pueda buscar coincidencia lexica explicita, no solo similitud de
-- embeddings.
drop function if exists nodes_similar(vector(1024), int, int);

create or replace function memories_similar(query_embedding vector(1024), match_count int default 5, examples_per_memory int default 3)
returns table (
  memory_name text,
  similarity float,
  examples text[],
  aliases text[]
)
language sql stable as $$
  with ranked as (
    select rm.memory_name, r.claim,
           1 - (r.embedding <=> query_embedding) as similarity,
           row_number() over (partition by rm.memory_name order by r.embedding <=> query_embedding) as rnk
    from record_memories rm
    join records r on r.id = rm.record_id
    where r.valid_until is null and r.embedding is not null
  ),
  per_memory as (
    select memory_name,
           max(similarity) filter (where rnk = 1) as similarity,
           array_agg(claim order by rnk) filter (where rnk <= examples_per_memory) as examples
    from ranked
    group by memory_name
  )
  select pm.memory_name, pm.similarity, pm.examples, m.aliases
  from per_memory pm
  join memories m on m.name = pm.memory_name
  order by pm.similarity desc
  limit match_count;
$$;

-- Rediseno memory (2026-08-29): p_slug -> p_node, filtra contra fact_nodes;
-- page_slug -> nodes (agregada). Mismo drop-first que facts_search, cambia
-- el tipo de retorno.
drop function if exists facts_timeline(text, int, boolean);

-- Renombrado (2026-09-05): facts_timeline -> records_timeline, p_node ->
-- p_memory, fact_nodes -> record_memories.
drop function if exists facts_timeline(text, int, boolean);

-- created_at y source_at agregados a esta función (v0.10.0): mismo motivo, el
-- tipo de retorno cambia, drop + create.
drop function if exists records_timeline(text, int, boolean);

create function records_timeline(p_memory text default null, match_count int default 20, p_all boolean default false)
returns table (
  id bigint,
  date date,
  claim text,
  kind text,
  source text,
  confidence real,
  memories text,
  valid_until timestamptz,
  superseded_by bigint,
  created_at timestamptz,
  source_at timestamptz
)
language sql stable as $$
  select r.id, r.date, r.claim, r.kind, r.source, r.confidence,
         (select string_agg(memory_name, ', ' order by memory_name) from record_memories where record_id = r.id) as memories,
         r.valid_until, r.superseded_by, r.created_at, r.source_at
  from records r
  where (p_memory is null or exists (
    select 1 from record_memories rm where rm.record_id = r.id and rm.memory_name = p_memory
  ))
    and (p_all or r.valid_until is null)
  order by r.date desc, r.created_at desc
  limit match_count;
$$;

-- Router de recuerdos (hallazgo 2026-08-31, ver PLAN-recuerdos.md): dado un
-- conjunto de nombres de recuerdo ya resueltos (matching por nombre/alias
-- corre en JS/TS del lado del llamador, search.mjs y los dos servidores
-- MCP), trae TODOS sus registros vigentes, no solo los que sobrevivan
-- RRF/rerank de records_search. total_count (via count(*) over()) permite
-- al llamador avisar cuantos quedaron fuera del limite sin una segunda
-- consulta.
drop function if exists node_match_facts(text[], int);

-- 2026-09-15 (portado desde D:\MyBrain): se agrega `complements` y una
-- segunda pasada que anexa cualquier registro que complemente a uno de
-- los ya encontrados por recuerdo, aunque ese complemento no este ligado
-- el mismo a ninguno de los memory_names consultados. Mismo principio
-- que records_search: el ranking/seleccion normal no cambia, solo se
-- garantiza que un complemento no se pierda.
drop function if exists memory_match_records(text[], int);

create or replace function memory_match_records(
  memory_names text[],
  match_count int default 15
)
returns table (
  id bigint,
  claim text,
  date date,
  source text,
  kind text,
  memories text,
  total_count bigint,
  complements bigint
)
language sql stable as $$
  with matched as (
    select distinct r.id, r.claim, r.date, r.source, r.kind, r.complements
    from records r
    join record_memories rm on rm.record_id = r.id
    where rm.memory_name = any(memory_names) and r.valid_until is null
  ),
  extra_complements as (
    select distinct r.id, r.claim, r.date, r.source, r.kind, r.complements
    from records r
    where r.valid_until is null
      and r.complements in (select id from matched)
      and r.id not in (select id from matched)
  ),
  combined as (
    select * from matched
    union
    select * from extra_complements
  )
  select c.id, c.claim, c.date, c.source, c.kind,
         (select string_agg(memory_name, ', ' order by memory_name) from record_memories where record_id = c.id) as memories,
         count(*) over () as total_count,
         c.complements
  from combined c
  order by c.date desc
  limit match_count;
$$;

-- Verificación de vigencia (2026-09-23, portado desde D:\MyBrain, ver
-- segundo-cerebro #1149/#1151/#1152, caso real #699 vs #882): un resultado
-- con buen score de similitud puede venir de un registro que YA fue
-- superado por otro más reciente del mismo recuerdo que el ranking por
-- similitud no trajo (vocabulario distinto, mismo hecho). Consulta
-- determinística y barata, sin LLM: dado un recuerdo y la fecha del
-- registro más reciente ya mostrado de ese recuerdo, ¿hay registros
-- vigentes MÁS recientes que esa fecha? La consulta se acota por fecha, no
-- por top-N fijo ni porcentaje del timeline -- gratis cuando no hay
-- brecha, escala con el tamaño real del gap. Fuente única compartida entre
-- scripts/db/search.mjs y la tool 'search' del MCP server, mismo patrón
-- que memory_match_records de arriba.
create or replace function records_newer_in_memory(
  p_memory_name text,
  p_threshold_date date
)
returns table (
  id bigint,
  claim text,
  date date,
  source text,
  kind text
)
language sql stable as $$
  select r.id, r.claim, r.date, r.source, r.kind
  from records r
  join record_memories rm on rm.record_id = r.id
  where rm.memory_name = p_memory_name
    and r.valid_until is null
    and r.date > p_threshold_date
  order by r.date desc;
$$;

-- 2026-12-25: reemplaza a la función de arriba en el aviso de posible
-- desactualización. Aquella devolvía TODO lo posterior a la fecha más reciente
-- mostrada de cada recuerdo, sin límite: en recuerdos con cientos de registros
-- la mayor parte del texto de una búsqueda era ese aviso. Esta busca lo que el
-- aviso quería encontrar: para cada registro mostrado, los vigentes del mismo
-- recuerdo escritos DESPUÉS de él y más parecidos a él (no a la pregunta).
-- No lo encuentra todo: para el estado de un trámite sigue haciendo falta
-- timeline.mjs. La anterior se conserva porque la siguen usando las
-- instalaciones y los conectores que aún no se actualizan.
create or replace function records_newer_similar(
  p_record_ids bigint[],
  p_exclude_ids bigint[],
  p_per_record int default 3,
  p_max int default 5,
  p_min_similarity float default 0.6
)
returns table (
  id bigint,
  claim text,
  date date,
  source text,
  kind text,
  memories text,
  similar_to bigint,
  similarity float
)
language sql stable as $$
  with best as (
    select distinct on (n.id) n.id, o.id as similar_to, n.similarity
    from records o
    cross join lateral (
      select r.id, 1 - (r.embedding <=> o.embedding) as similarity
      from records r
      where r.valid_until is null
        and r.embedding is not null
        and (r.date, r.id) > (o.date, o.id)
        and exists (
          select 1 from record_memories a
          join record_memories b on b.memory_name = a.memory_name
          where a.record_id = o.id and b.record_id = r.id
        )
      order by r.embedding <=> o.embedding
      limit p_per_record
    ) n
    where o.id = any(p_record_ids)
      and o.embedding is not null
      and n.similarity >= p_min_similarity
      and not (n.id = any(p_exclude_ids))
    order by n.id, n.similarity desc
  )
  select r.id, r.claim, r.date, r.source, r.kind,
    (select string_agg(rm.memory_name, ', ' order by rm.memory_name) from record_memories rm where rm.record_id = r.id),
    b.similar_to, b.similarity
  from best b
  join records r on r.id = b.id
  order by b.similarity desc
  limit p_max;
$$;

-- Router de recuerdos por identidad semántica (2026-09-18, portado desde
-- D:\MyBrain): el router de search (nodeIsMatched, solo alias exacto) falla
-- cuando la pregunta parafrasea en vez de usar el alias literal (ej.
-- "preferencias deportivas" nunca matchea el alias "NFL"). Probado en vivo
-- antes de construir esto: comparar contra el CONTENIDO de los registros de
-- cada recuerdo (memories_similar, ya existente, pensada para otro
-- propósito) da ruido real. Comparar contra la IDENTIDAD del recuerdo
-- (nombre + alias, embebido una sola vez, corto) sí separa bien.
alter table memories add column if not exists embedding vector(1024);

do $$
declare
  current_type text;
begin
  select format_type(atttypid, atttypmod) into current_type
  from pg_attribute
  where attrelid = 'memories'::regclass and attname = 'embedding' and not attisdropped;
  if current_type is distinct from 'vector(1024)' then
    execute 'alter table memories alter column embedding type vector(1024) using null';
  end if;
end $$;

create or replace function memories_match_query(
  query_embedding vector(1024),
  match_count int default 8,
  min_similarity float default 0.4
)
returns table (
  memory_name text,
  similarity float
)
language sql stable as $$
  select m.name as memory_name, 1 - (m.embedding <=> query_embedding) as similarity
  from memories m
  where m.merged_into is null and m.embedding is not null
    and 1 - (m.embedding <=> query_embedding) >= min_similarity
  order by similarity desc
  limit match_count;
$$;

-- Configuración compartida (v0.10.9): la elección de modelo por tarea vivía
-- en config/task-models.json de CADA máquina (editado por el dashboard sin
-- comitear) y el servidor MCP tenía los suyos escritos a mano en index.ts,
-- así que dos máquinas, o una máquina y el MCP, podían usar modelos distintos
-- para la misma tarea. Una sola fila en la base es lo único que leen todos
-- por igual.
-- config/task-models.json queda como respaldo si la base no responde.
-- RLS activado sin políticas: solo el rol de servicio (servidor MCP) y la conexión
-- directa (scripts) leen/escriben, nunca anon/authenticated vía REST.
create table if not exists settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'desconocido'
);
alter table settings enable row level security;

-- Historial de cambios de settings: quién cambió qué, cuándo y por qué, para
-- poder reconstruir cuándo cambió el comportamiento de los clasificadores.
create table if not exists settings_history (
  id bigserial primary key,
  key text not null,
  old_value jsonb,
  new_value jsonb not null,
  changed_at timestamptz not null default now(),
  changed_by text not null,
  reason text
);
alter table settings_history enable row level security;

-- Semilla: los valores de config/task-models.json de este repo en v0.10.9 y
-- las listas de modelos disponibles de lib/task-models.mjs y lib/openrouter.mjs.
-- "on conflict do nothing": re-aplicar el esquema nunca pisa un valor ya
-- editado desde el dashboard o el servidor MCP.
insert into settings (key, value, updated_by) values
  ('task_models', '{"classifiers": "gpt-oss:20b-cloud", "extraction": "gpt-oss:120b-cloud", "synthesis": "gpt-oss:20b-cloud", "deepSweep": "gemma4:31b-cloud", "mentionSecondOpinion": "gemini::gemini-flash-latest"}'::jsonb, 'semilla schema.sql'),
  ('available_models', '{"ollama": ["gpt-oss:20b-cloud", "gpt-oss:120b-cloud", "gemma4:31b-cloud", "nemotron-3-nano:30b-cloud", "nemotron-3-super:cloud", "nemotron-3-ultra:cloud"], "openrouter": ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "nvidia/nemotron-3-super-120b-a12b:free", "nvidia/nemotron-3-ultra-550b-a55b:free"], "gemini": ["gemini-2.5-flash", "gemini-flash-latest", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash"]}'::jsonb, 'semilla schema.sql')
on conflict (key) do nothing;

-- Historial de búsquedas (2026-12-25): sin él no se puede saber si la búsqueda
-- acierta, ni si un cambio la mejora o la empeora. Viene APAGADO, porque guarda
-- lo que la persona pregunta: se enciende con search-log.mjs --on o en el
-- dashboard, y vale para la terminal, el dashboard y el conector MCP (es la
-- clave search_log de settings; sin esa fila, apagado). Una fila por pregunta
-- hecha a search.mjs (terminal y dashboard) o al conector MCP. Guarda qué
-- se mostró (ids y puntajes, en el orden mostrado), nunca el texto devuelto.
-- answer_ref es la respuesta correcta según quien preguntó, haya salido o no:
-- con ella search-log.mjs --eval repite la pregunta y ve en qué puesto sale.
create table if not exists search_log (
  id bigint generated always as identity primary key,
  searched_at timestamptz not null default now(),
  origin text not null,
  channel text not null check (channel in ('terminal', 'dashboard', 'mcp')),
  query text not null,
  memories text[] not null default '{}', -- recuerdos detectados en la pregunta
  record_ids bigint[] not null default '{}',
  record_scores real[] not null default '{}',
  page_slugs text[] not null default '{}',
  page_scores real[] not null default '{}',
  stale_count integer not null default 0, -- registros del aviso "posible desactualización"
  output_chars integer not null,
  duration_ms integer not null,
  verdict text check (verdict in ('ok', 'no')), -- null = nadie la ha calificado
  verdict_at timestamptz,
  answer_ref text check (answer_ref ~ '^(#[0-9]+|[^#[:space:]]+/[^[:space:]]+)$'), -- '#123' o 'projects/pagina'
  note text
);
alter table search_log enable row level security;
create index if not exists search_log_searched_at_idx on search_log (searched_at desc);

-- Única puerta de entrada a search_log, la llaman search.mjs y el conector MCP:
-- así el interruptor se lee en un solo sitio. Devuelve el id de la búsqueda, o
-- null si el historial está apagado.
create or replace function log_search(p jsonb)
returns bigint
language sql as $$
  insert into search_log (origin, channel, query, memories, record_ids, record_scores, page_slugs, page_scores, stale_count, output_chars, duration_ms)
  select r.origin, r.channel, r.query, r.memories, r.record_ids, r.record_scores, r.page_slugs, r.page_scores, r.stale_count, r.output_chars, r.duration_ms
  from jsonb_populate_record(null::search_log, p) r
  where (select value from settings where key = 'search_log') = 'true'::jsonb
  returning id;
$$;
