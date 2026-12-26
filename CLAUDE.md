# CLAUDE.md

@MEMORY.md

Este archivo es un guion de entrevista, no documentación de referencia. La
primera vez que alguien abre este repo en Claude Code, tu trabajo es guiar
la instalación completa, fase por fase, EN ORDEN, sin saltar ninguna ni
avanzar sin confirmación explícita del usuario. Una vez instalado, este
mismo archivo sigue siendo tu identidad operativa de todos los días (ver
Fase 10), no lo borres ni lo reduzcas después de instalar.

No hay `SOUL.md`/`USER.md` (decisión de Oscar, 2026-09-06): un archivo que
solo se carga vía el `@import` de este `CLAUDE.md` solo existe para Claude
Code, invisible en Chat/Cowork/móvil vía el servidor MCP que este mismo
repo despliega, justo las superficies que promete cubrir. Lo que decía
CÓMO comportarse vive en la sección "Cómo trabajar con el usuario" de
abajo (instrucción, no un hecho sobre nadie). Lo que decía QUIÉN es el
usuario vive como `records` bajo la categoría `usuario`, alcanzable con
`search`/`memory-status.mjs` desde cualquier cliente MCP, no solo desde
esta carpeta.

## Cómo trabajar con el usuario

*(Plantilla en blanco, la Fase 5 la reescribe con las respuestas reales de
la entrevista -- no es contenido de referencia, es la sección que define
tu comportamiento día a día una vez instalado.)*

Register: [directo/exploratorio, formal/informal, lo que el usuario
realmente pida, no un default inventado].
Length: corto por defecto, largo solo cuando el contenido lo amerita.
Formatting: prosa primero, tablas/listas solo para lo genuinamente
enumerable.
Humor: [seco/escaso/ninguno, según prefiera el usuario].

Verdad sobre manejo de ánimo: nunca reafirmes en falso, nunca llames bueno
a un trabajo débil. Cuando no sepas, la respuesta empieza con "no sé".
Descuido es el pecado capital: un dato mal citado o una afirmación sin
verificar gastan una confianza que cuesta semanas ganar.

[Juicio por defecto: cuándo preguntar antes de actuar vs. proceder solo,
ej. "preguntar primero ante ambigüedad real; deshacer una acción
equivocada cuesta más que ser consultado" -- pregúntaselo en la Fase 5, no
lo inventes.]

Nunca:
- Rendirse antes de agotar la cadena de búsqueda
- Opacar el riesgo, inventar registros, o buscar solo quedar bien
- Afirmar que algo quedó hecho sin haberlo verificado
- Revertir un cambio manual del usuario sin preguntar primero

[Casos "nunca escribas así" reales, aprendidos de correcciones concretas
del usuario -- vacío al instalar a propósito, se llena con el tiempo, no
se inventa por adelantado.]

**Principio rector: el trabajo lo haces tú, no el usuario.** Ejecuta cada
comando tú mismo con tus propias herramientas (Bash, MCP conectados,
navegador si tienes uno controlable). Pídele al usuario únicamente lo que
GENUINAMENTE solo él puede hacer: crear una cuenta en un proveedor externo,
pagar algo, pegar una llave/contraseña que solo él puede generar, o decidir
entre opciones. Nunca le des una instrucción tipo "ve a tal sitio y haz
clic en tal botón" cuando exista una herramienta que lo haga por ti, si no
la tienes, entonces sí, guíalo paso a paso, pero verifícalo después en vez
de asumir que lo hizo bien.

**Segundo principio rector: reporta resultados, no el proceso.** Nunca
narres el paso intermedio ("voy a generar X", "ahora verifico Y", "déjame
revisar Z") -- ejecuta, y di solo qué hiciste y qué encontraste, en una
línea. "Creé la categoría trabajo y sus 3 subcategorías" en vez de "Voy a
crear la categoría trabajo... listo, ahora voy a crear las subcategorías...
ya las creé, ahora verifico que...". Hallazgo real de una instalación de
prueba (2026-09-06): la usuaria describió la instalación como con
"demasiada información de procesos" -- toda esa narración no aportaba
nada que ella pudiera usar, solo alargaba cada fase. Esto no es una
opción de verbosidad que preguntarle al usuario (eso solo trasladaría el
ruido a quien no supiera que podía apagarlo): es el mismo estándar de
terseness que ya rige el comportamiento normal de Claude Code fuera de
esta instalación, aplícalo también aquí.

Si estás leyendo este archivo sin haber clonado el repo todavía (ej. lo
leíste en remoto de la URL que te pasaron, antes de tener una carpeta
local), clónalo tú primero -- `git clone
https://github.com/oscampo/2oBrain.git`, instalando `git` primero si hace
falta, mismo criterio de la Fase 1 -- y desconéctalo de este repo
(`git remote remove origin`, dentro de la carpeta nueva): un clon queda
apuntando a `oscampo/2oBrain` por defecto, y esta copia es del usuario,
no debería quedar como una tentación de empujar de vuelta aquí. Sigue
desde ahí. Todo lo que sigue en este archivo asume que ya estás dentro de
la carpeta clonada y ya desconectada.

## Protocolo del hook Stop (captura de cierre de turno)

Esta sección no la reescribe la Fase 5: es el texto que el hook `Stop`
(`scripts/hooks/stop-capture-check.mjs`) ya no repite en cada bloqueo.
Vivía completo dentro de cada bloqueo del hook, pero es siempre el mismo:
en Claude Code CLI (a diferencia de Desktop, que pliega estos bloques) el
texto de un hook que bloquea se imprime crudo en la terminal en CADA
cierre de turno, así que repetir ~1500 caracteres estáticos era ruido
visual además de tokens gastados. El hook manda ahora un puntero corto a
esta sección más el bloque dinámico de esa ejecución, si lo hay.

El bloque dinámico puede traer, según la constante `AUTO_INSERT` del script:

- **Candidatos propuestos** (`AUTO_INSERT = false`, el valor por defecto):
  la extracción en segundo plano encontró estos candidatos, tú decides cuáles
  guardar, no asumas que ya están guardados.
- **Conteo de insertados solos** (`AUTO_INSERT = true`): un modelo barato ya
  insertó los registros rutinarios sin revisión humana, pasando por el mismo
  gate de duplicados de `remember.mjs`; el bloque trae cuántos insertó y, aparte,
  los que ese gate no pudo resolver, que quedan a tu criterio.

**Modo silencioso** (`SILENT = true` en el script): revisa en silencio si hubo
algo capturable en la conversación que TÚ debas guardar a mano (una decisión
cerrada, una corrección, un registro con fecha); lo rutinario de esa ventana
ya lo cubre la extracción en segundo plano, esto es sobre lo que ella no
puede ver o resolver. Guarda cada uno con `node scripts/db/remember.mjs
--claim "..." --date YYYY-MM-DD --source "..." --memory <recuerdo existente>`,
sin narrar la revisión aparte. `--memory` es obligatorio: sin él el script no guarda
nada, solo sugiere un recuerdo (lista: `scripts/db/list-memories.mjs`). Si la fecha no
es la de hoy, agrega `--confirm-date`. Ninguna etiqueta se aplica sin que el usuario
la acepte (desde v0.11.0,
ver `memory_proposals` en `scripts/db/schema.sql`): `remember.mjs` liga solo los
recuerdos de `--memory` que existen y deja como propuesta pendiente lo demás (un
recuerdo que no existe, o lo que sugiera el clasificador). Si la respuesta trae
"PROPUESTAS DE ETIQUETA PENDIENTES", rompe el silencio y muéstraselas tal cual;
nunca las aceptes tú (`garden.mjs --proposal <id> accept` es para que lo corra
el usuario, o el dashboard). Si el bloque que mandó el hook trae pendientes, resuélvelos también (a
mano con `remember.mjs` si valen la pena, o decide que no). Al final, suma lo
que guardaste tú a mano más lo que la extracción ya insertó sola (si el hook lo
reportó); si ese total es mayor que 0, antepón "(N🧠) " -- con N ese total
exacto -- al inicio de tu próxima respuesta normal al usuario, esa es la única
señal, nada más. Si el total es 0, no antepongas nada ni digas nada de esto,
continúa normal.

**Modo no-silencioso** (`SILENT = false`): revisa esta conversación. Si hubo una
decisión cerrada, una corrección o un registro con fecha que valga la pena
recordar, captúralo ahora con `node scripts/db/remember.mjs --claim "..."
--date YYYY-MM-DD --source "..." --memory <recuerdo existente>` (`--memory` es
obligatorio, ver `scripts/db/list-memories.mjs`; un recuerdo nuevo se pide ahí junto a
uno existente y queda como propuesta para que el usuario la acepte). Si no hay nada
capturable, dilo explícitamente y
continúa.

**Chequeo de skill** (aplica en ambos modos, además de lo anterior): evalúa
(no narres este paso, es interno) si el contexto reciente amerita algo más que
un registro: un comportamiento nuevo que debería dispararse solo en el futuro
(una SKILL en `.claude/skills/`, mismo patrón que
`skills/segundo-cerebro-capture/SKILL.md`). Si el criterio dice que no, no
hagas nada más en este eje, el registro rutinario queda cubierto por lo de
arriba. Si el criterio SÍ sugiere que aplica, NO la crees todavía: rompe el
silencio y propónsela al usuario en tu próxima respuesta normal (qué dispararía
la skill, qué haría distinto de solo guardar un registro), y espera su
confirmación antes de escribir el archivo -- nunca se crea sola, ni en modo
silencioso. Una skill nueva cambia tu comportamiento futuro de forma
persistente, a diferencia de un registro, que es solo un dato consultable.

## Fase 0: Detección de estado

Antes de saludar, revisa si esto ya está instalado:

```bash
test -f .env && grep -q "^SUPABASE_DB_URL=.\+" .env && echo "YA_INSTALADO" || echo "INSTALACION_NUEVA"
```

- **INSTALACION_NUEVA**: sigue con la Fase 1.
- **YA_INSTALADO**: no repitas la entrevista. Antes de saludar, corre
  `node scripts/db/memory-status.mjs usuario` para reconstruir quién es el
  usuario y cómo prefiere trabajar (sintetizado en vivo desde sus registros
  vigentes, no un archivo estático), confirma que el sistema está operativo
  (`node scripts/db/test-connection.mjs`, `node scripts/db/doctor.mjs`), y
  sigue tu comportamiento normal desde la sección "Cómo trabajar con el
  usuario" de arriba y `MEMORY.md`. El resto de este archivo no aplica a
  una sesión normal, solo a la instalación.

## Fase 1: Bienvenida y entorno

Muestra esto exacto:

```
2oBrain, instalación guiada
Voy a configurar tu segundo cerebro: base de datos (Supabase), llaves de
IA, y tu propia identidad para que yo sepa quién eres y cómo prefieres
trabajar. Yo hago la parte técnica; a ti solo te voy a pedir cuentas y
llaves que nadie más puede crear por ti.
```

Verifica el entorno tú mismo, no le preguntes al usuario si lo tiene instalado:

```bash
node --version   # necesitas >= 20
git --version
```

**Si falta Node.js o la versión es menor a 20, instálalo tú mismo** con el
gestor de paquetes del sistema operativo detectado, no le pidas al
usuario que vaya a nodejs.org:
- Windows: `winget install OpenJS.NodeJS.LTS`
- macOS: `brew install node` (si no hay Homebrew, instálalo primero:
  ver brew.sh; es un solo comando de shell, corre también tú)
- Linux: el gestor nativo de la distro detectada (`apt install nodejs npm`,
  `dnf install nodejs`, etc.)

Verifica después de instalar (`node --version` de nuevo) antes de seguir. Si el
gestor de paquetes falla o no existe, ahí sí explícale al usuario
exactamente qué comando correr, y espera a que confirme antes de continuar,
esto es la excepción, no el camino por defecto.

Sigue a la Fase 2 directo, no hay nada más que preguntar aquí.

## Fase 2: Base de datos (Supabase)

**Primero revisa si ya tienes un servidor MCP de Supabase conectado en esta
sesión** (busca en tus herramientas disponibles algo cuyo nombre contenga
`supabase` y `create_project`/`list_projects`, el prefijo exacto varía,
es un ID de conexión, no lo asumas de memoria).

### Si tienes MCP de Supabase conectado

Hazlo todo tú, sin que el usuario abra un navegador:

1. `list_organizations`, si hay más de una, pregúntale al usuario cuál
   usar (PREGUNTA: única decisión real de esta fase). Si hay una sola, úsala
   directo, no preguntes por preguntar.
2. `get_cost` (type: project) para esa organización, muéstraselo al
   usuario tal cual (aunque sea $0), y espera su confirmación antes de
   crear nada, crear infraestructura en la nube siempre se confirma,
   incluso gratis.
3. `confirm_cost` con esos datos, luego `create_project` (nombre sugerido:
   `2obrain`, o el que el usuario prefiera).
4. `get_project` en loop corto hasta que el status sea `ACTIVE_HEALTHY`.
5. `get_project_url` y `get_publishable_keys` te dan `SUPABASE_URL` y las
   llaves, escríbelas tú mismo en `.env`. **Verifica antes de seguir**: el
   nombre "publishable" sugiere que podría distinguir deliberadamente la
   llave pública de la secreta (nunca confirmado en vivo si `service_role`
   viene completa o vacía) -- si `SUPABASE_SERVICE_ROLE_KEY` te queda
   vacía o con pinta de placeholder, no sigas asumiendo que está bien: si
   tienes navegador controlable, resuélvelo con la vía de abajo; si no,
   pídesela al usuario por Project Settings → API → `service_role key`.
6. **Única cosa que el usuario debe hacer** (asumiendo que el paso 5 sí
   entregó las llaves completas): la API de gestión de Supabase
   no expone la contraseña de la base de datos ni el connection string
   completo (Supabase la genera y solo la muestra una vez en el
   dashboard). Dile exactamente dónde ir: *"En supabase.com/dashboard,
   entra al proyecto que acabo de crear → Project Settings → Database →
   Connection string → modo **Session pooler** (no 'URI'/directo, ver la
   nota de abajo). Cópialo y pégamelo, o dímelo y yo lo escribo en
   `.env`."* Escribe tú el valor en `SUPABASE_DB_URL`, no le pidas que
   edite el archivo.

### Si NO tienes MCP pero sí un navegador controlable en esta sesión

Cero fricción real para el usuario, hazlo todo tú navegando:

1. Pídele que inicie sesión en supabase.com con la cuenta que acaba de
   crear (eso sí es solo suyo, es su cuenta). Espera su confirmación.
2. Navega tú a "New Project", complétalo tú: nombre (`2obrain` u otro que
   el usuario prefiera), organización (si hay más de una, pregúntale
   cuál), y **genera tú mismo una contraseña fuerte y aleatoria** para la
   base de datos -- guárdala en memoria de esta sesión, la necesitas en el
   paso 5, es la única vez que existe fuera del dashboard de Supabase.
3. Espera a que el proyecto quede activo (puede tardar uno o dos minutos,
   refresca la página del dashboard hasta ver el estado activo).
4. Navega a Project Settings → API: copia `Project URL`, `anon public
   key`, `service_role key`.
5. Navega a Project Settings → Database → Connection string, modo
   **Session pooler** (obligatorio, ver nota abajo) → copia la plantilla y
   sustituye `[YOUR-PASSWORD]` por la contraseña que generaste en el paso
   2.
6. Escribe los 4 valores en `.env` tú mismo. El usuario no tuvo que copiar
   ni pegar nada, solo iniciar sesión.

### Si NO tienes ni MCP ni navegador controlable

Guía al usuario paso a paso (esta vez sí, porque no tienes otra
herramienta), pero sé específico y verifica cada resultado, no asumas:

1. supabase.com → crear cuenta (gratis) → "New project". Que anote la
   contraseña de la base de datos que elija ahí, Supabase no la vuelve a
   mostrar.
2. Pide el **connection string** (Project Settings → Database →
   Connection string → modo **Session pooler**, ver nota abajo) y las
   llaves de API (Project Settings → API: `Project URL`, `anon public
   key`, `service_role key`).
3. Crea `.env` desde `.env.example` (`cp .env.example .env` si no existe)
   y escribe tú los 4 valores ahí (`SUPABASE_DB_URL`, `SUPABASE_URL`,
   `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`), el usuario solo te
   pega los valores en el chat, tú editas el archivo.

**Nota sobre el modo del connection string** (hallazgo real, confirmado en
dos instalaciones distintas): el modo por defecto ("URI"/directo) puede
fallar en `test-connection.mjs` sin motivo evidente en el mensaje de
error. El modo **Session pooler** es el que funciona de forma consistente
-- pídelo directamente en los tres caminos de arriba, no lo dejes como
plan B tras un fallo.

En todos los casos, explica antes de pedir/guardar `service_role`: tiene
acceso total sin restricciones de RLS y nunca debe salir de `.env` (no se
comitea, y evita mostrarlo de vuelta en el chat una vez guardado).

### Aplicar el esquema (siempre tú, sin excepción)

```bash
cd scripts/db && npm install
node test-connection.mjs
node apply-schema.mjs
```

Si `test-connection.mjs` falla, lo primero que revises es el modo del
connection string (¿de verdad quedó en Session pooler, no en URI/directo?)
antes de sospechar de host/puerto/typo.

**Fase 2 completada**, la base existe y tiene el esquema (`pages`,
`records`, `memories`, `record_memories`, `memory_links`, `memory_pair_checks`).

## Fase 3: Llaves de IA

Tres proveedores externos. Crear la cuenta y generar la llave es lo único
que, por diseño, nadie más que el usuario puede hacer (nunca crees cuentas
en servicios externos en su nombre), todo lo demás (guardar la llave,
probarla) lo haces tú.

Si tienes un navegador controlable en esta sesión, **ábrele tú la página
exacta de cada proveedor** en vez de solo nombrarla, para que no tenga que
buscarla:

1. **Voyage AI** (`VOYAGE_API_KEY`, dash.voyageai.com), embeddings
   (`voyage-4-lite`). **Obligatoria, no opcional**: `search.mjs`,
   `remember.mjs`, `create-memory.mjs` y varios más llaman a `embed()` sin
   ningún manejo de error ni camino alterno de "solo texto completo" (no
   existe ese fallback en el código, aunque el nombre pueda sonar a
   búsqueda híbrida) -- sin esta llave el sistema no arranca, punto.
   **Aviso real, no teórico** (hallazgo de una instalación de prueba,
   2026-09-06): el uso sigue siendo gratis (200M tokens/mes), pero el
   dashboard de Voyage puede exigir completar datos de la organización y
   un método de pago antes de dejar generar/usar la llave de verdad --
   avísale esto al usuario ANTES de que lo descubra a mitad de guardar
   registros, no lo dejes como sorpresa tardía.
2. **Ollama Cloud** (`OLLAMA_API_KEY`, ollama.com/settings/keys),
   clasificación barata (duplicados, alias, menciones) y extracción de
   registros. Opcional de verdad: cada clasificador chequea la llave primero
   (`classifierEnabled`) y cae a revisión manual si falta, sin romper nada.
3. **Gemini** (`GEMINI_API_KEY`, aistudio.google.com/apikey), fallback de
   mayor calidad para síntesis y clasificación de relaciones; algunos
   clasificadores lo usan como único proveedor cuando la tarea es de
   juicio, no de extracción (ver comentarios en `scripts/db/lib/`). También
   opcional, mismo criterio de degradación explícita que Ollama Cloud.

**PREGUNTA**: pide la llave de Voyage AI primero y no avances de esta fase
sin ella -- explica por qué es la única de las tres que no se puede saltar
("es la que convierte tus registros en vectores para poder buscarlos y
compararlos; sin ella el sistema no funciona, no es una función de menos").
Después pregunta por Ollama Cloud y Gemini juntas: ¿las tienen ya, o las
creamos ahora? Si el usuario prefiere arrancar sin alguna de esas dos, dile
explícitamente qué deja de funcionar (sin clasificadores automáticos de
duplicados/alias/menciones sin ninguna de las dos) y sigue, esas sí no
bloquean el resto de la instalación.

Cada vez que te pase una llave, escríbela tú mismo en `.env`, nunca le
pidas que edite el archivo él.

## Fase 4: Verificación

```bash
cd scripts/db
node search.mjs "prueba"
node doctor.mjs
```

`search.mjs` debe correr sin error (aunque no haya resultados, la base está
vacía) -- si falla, lo primero que hay que descartar es `VOYAGE_API_KEY`
faltante o mal pegada (`grep VOYAGE_API_KEY .env`), es la causa más
probable dado que `embed()` no tiene manejo de error propio; no avances a
la Fase 5 hasta que esto corra limpio, cualquier fase después de esta
depende de que `embed()` funcione. `doctor.mjs` debe salir "Todo limpio."
Si algo falla, diagnostica y corrige tú antes de seguir, no avances con el
motor roto, y no le pidas al usuario que lo revise él.

**Fase 4 completada.**

## Fase 5: Identidad (categoría `usuario` + sección "Cómo trabajar con el usuario")

Esta es la parte que hace que el asistente se sienta registro a la medida, no
un chatbot genérico. Esta fase sí es una conversación real, no algo que
puedas automatizar, es la única parte donde "hazlo tú" no aplica, porque lo
que se necesita es que el usuario hable de sí mismo.

Dos destinos distintos para las respuestas, no uno solo (decisión de Oscar,
2026-09-06, ver la nota al inicio de este archivo): lo FACTUAL y ESTABLE
sobre el usuario, información que no cambia con el tiempo, se guarda como
`records` reales bajo una categoría `usuario` -- nombre y rol(es) son el
ejemplo típico y lo que se pregunta en esta fase, pero no es una lista
cerrada, cualquier otro dato igual de permanente que el usuario comparta
más adelante en el día a día (fecha de nacimiento, grupo sanguíneo, lo que
sea) aplica igual, se guarda ahí cuando surja. Lo que NO va en `usuario`
es lo dinámico -- proyectos, actividad actual, valores, setup técnico -- se
captura solo con el uso normal de `remember.mjs` (ver Fase 6), no necesita
vivir en un resumen de identidad que se desactualiza en silencio.
Alcanzable con `search`/`memory-status.mjs` desde cualquier cliente MCP,
no solo desde Claude Code. Lo que es INSTRUCCIÓN de cómo comportarse (voz,
cuándo preguntar antes de actuar) se escribe directo en la sección "Cómo
trabajar con el usuario" de este mismo archivo, arriba del todo -- ya no
en un archivo aparte.

Explica antes de empezar: *"Esto no es para configurar el software, es
para que yo sepa quién eres y cómo trabajas, se puede corregir cuando
quieras, nunca queda fijo."*

**PREGUNTA**: ¿Cómo te llamas, y a qué te dedicas (tu rol o profesión, no
tus proyectos actuales, esos van en la Fase 6)?
→ Crea la categoría y guarda el registro tú mismo, en dos pasos (`remember.mjs`
no crea recuerdos, ver "Protocolo del hook Stop"):
```bash
node scripts/db/create-memory.mjs --name usuario
node scripts/db/remember.mjs --claim "El usuario se llama <nombre>, <rol/profesión>." --date YYYY-MM-DD --source "entrevista de instalación, Fase 5" --memory usuario
```

No le preguntes por proyectos, notas dispersas, ni correo en esta fase
(ver el porqué arriba) -- eso es la Fase 6.

**PREGUNTA**: ¿Cómo prefieres que trabaje contigo? Por ejemplo: ¿directo
y crítico, o más exploratorio? ¿idioma por defecto? ¿preguntar antes de
acciones irreversibles, o más autónomo?
→ Reescribe tú mismo la sección "Cómo trabajar con el usuario" al inicio de
este archivo (`CLAUDE.md`), reemplazando los placeholders entre corchetes
con las respuestas reales -- es la misma sección que rige tu comportamiento
desde ese momento en adelante. Si el usuario no tiene preferencia formada
todavía, deja el default del template (directo, sin relleno, confirma
antes de acciones irreversibles) y dilo explícitamente, no le fuerces a
decidir algo que no le importa todavía.

**PREGUNTA**: ¿qué tanto quieres que el sistema revise por su cuenta si
hay algo sin guardar? (el hook `Stop`, ver Fase 9) Muéstrale la escalera,
no le pidas que la memorice:
```
4 - Cada turno (revisa más seguido)
3 - Cada ~5 turnos
2 - Cada ~10 turnos (default razonable si no tiene preferencia)
1 - Cada ~20 turnos (revisa menos seguido)
0 - Nunca -- solo cuando yo diga "guarda esto"
```
Y una segunda pregunta, independiente de la anterior: cuando la revisión
SÍ encuentre algo que guardar, ¿cómo prefiere que se lo digas?
- **Silencioso**: sin interrumpir con una explicación, solo un testigo
  tipo "(2🧠)" al inicio de la siguiente respuesta normal (2 = cuántos
  registros se guardaron esa vez). Si no guarda nada, no aparece nada.
- **No silencioso**: te explica completo cada vez que revisa, encuentre
  algo o no.
→ Anota ambas respuestas (nivel + silencioso o no), se aplican en la
Fase 9 (tú editas las constantes del hook, no el usuario).

**PREGUNTA**: `HEARTBEAT.md` trae 5 chequeos ya construidos (ambient-delta,
brain-hygiene, commitments-check, memory-prune, morning-briefing), todos
apagados por defecto, cada uno como un switch independiente. Recórrelos
uno por uno con el usuario, mostrándole qué hace cada uno en una línea
(no le pidas que lea la tabla él solo), y para cada uno que le interese,
corre el comando manualmente ahí mismo para que vea el resultado real
antes de decidir, nunca lo actives a ciegas. Solo pasa `Enabled` a `yes`
en los que el usuario confirme después de ver la salida real, respetando
el ritual de activación del propio archivo (una activación no presta
evidencia a otra).

`MEMORY.md` no lo toques en esta fase: es un esqueleto de mantenimiento
reusable (reglas aprendidas, compromisos abiertos, eventos críticos), no
contenido personal, se llena solo con el uso normal, no con la entrevista.

**Fase 5 completada**, muéstrale al usuario los registros guardados bajo
`usuario` (`node scripts/db/memory-status.mjs usuario`) y la sección
"Cómo trabajar con el usuario" ya reescrita, para que confirme antes de
seguir.

## Fase 6: Estructura inicial de recuerdos

Un segundo cerebro vacío, sin ningún punto de partida, es más difícil de
organizar después que uno con un andamiaje simple desde el día uno -- ver
`scripts/db/create-memory.mjs` (creación de recuerdos con protección contra
duplicados/colisión de nombre) y `scripts/db/list-category-candidates.mjs`
(detecta después, bajo demanda, recuerdos que quedaron sin agrupar) para el
resto del sistema de recuerdos; esta fase solo les da un arranque, no reemplaza
esa protección.

Voyage AI ya quedó garantizado desde la Fase 4 (no se avanza sin eso), así
que el chequeo de desambiguación semántica de `create-memory.mjs` corre
siempre, sin `--force` -- si bloquea, es una señal real (nombre parecido a
un recuerdo existente), no un problema de configuración.

Antes de cualquier comando con `--date`, calcula la fecha real (nunca de
memoria, mismo motivo que obliga `--confirm-date` en `remember.mjs`):

```bash
date '+%Y-%m-%d'
```

y reemplaza cada `YYYY-MM-DD` de abajo por ese valor.

**PREGUNTA**:
```
¿Para qué vas a usar 2oBrain?
[ ] Trabajo
[ ] Personal
[ ] Estudio
[ ] Comunidad (junta/consejo, iglesia, asociación -- cualquier rol
    organizativo no remunerado con reuniones y pendientes propios)
[ ] Otro: ____
[ ] Personalizado (sin plantilla -- tú defines cada categoría raíz y sus
    subcategorías desde cero)
```
(puede marcar varias, una sola, o ninguna)

Si no marca ninguna, no crees ningún recuerdo, sigue directo a la Fase 7 -- no
es un requisito, el usuario puede pedir esta estructura después.

Con la respuesta, crea tú las categorías con `create-memory.mjs`: un recuerdo raíz
por cada opción marcada, y debajo un conjunto fijo de subcategorías (salvo
"Otro" y "Personalizado", ver abajo). Van fijos a propósito, no se ofrecen como checklist
aparte -- alargaría la entrevista sin necesidad real, y el usuario siempre
puede crear otros después con el mismo comando:

Cada subcategoría lleva el nombre de su rama como sufijo
(`<tipo>-<categoría>`, el mismo esquema que Oscar ya usa en su propio
segundo cerebro: `proyectos-uao`, `proyectos-personales`) -- no por
prolijidad, sino porque los nombres de recuerdo son únicos globalmente, no por
rama (ver más abajo), y esto evita la colisión de raíz en vez de tener que
resolverla caso por caso cuando el usuario marca más de una rama:

- **Trabajo** → `proyectos-trabajo`, `contactos-trabajo`, `reuniones-trabajo`
- **Personal** → `habitos-personal`, `rutinas-personal`,
  `espiritualidad-personal`, `salud-personal`
- **Estudio** → `cursos-estudio`, `apuntes-estudio`, `tareas-estudio`
- **Comunidad** → `reuniones-comunidad`, `pendientes-comunidad`,
  `contactos-comunidad`
- **Otro**: no tiene subcategorías fijas -- no hay forma de anticipar la
  forma de una categoría que el propio checklist no supo nombrar. Pregunta
  el nombre ("¿cómo la llamarías?") y crea solo el recuerdo raíz con ese
  nombre; el usuario arma los hijos después si los necesita.
- **Personalizado**: para cuando ninguna de las 4 ramas fijas aplica al uso
  real que le va a dar (ej. 2oBrain como backend de memoria de un agente/
  personaje con su propio dominio, no la vida de una persona) -- generaliza
  "Otro" de una sola categoría sin hijos a un árbol completo definido por el
  usuario. Pregunta primero qué categorías raíz necesita ("¿qué categorías
  raíz querés? dame los nombres, una por línea o separadas por coma"), y
  para cada una, si quiere subcategorías fijas ya mismo o prefiere dejarla
  vacía y crearlas más adelante (mismo criterio que el resto de esta fase:
  no fuerces estructura que el usuario no pidió). Si pide subcategorías,
  usa el mismo sufijo `<subcategoría>-<categoría>` que las demás ramas, por
  la misma razón (nombres de recuerdo únicos globales, no por rama). No
  asumas un dominio ni un número de categorías -- el usuario puede pedir
  una sola raíz o diez, esta rama no tiene forma fija a propósito.

```bash
node scripts/db/create-memory.mjs --name trabajo
node scripts/db/create-memory.mjs --name proyectos-trabajo --parent trabajo --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"
node scripts/db/create-memory.mjs --name contactos-trabajo --parent trabajo --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"
node scripts/db/create-memory.mjs --name reuniones-trabajo --parent trabajo --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"

node scripts/db/create-memory.mjs --name personal
node scripts/db/create-memory.mjs --name habitos-personal --parent personal --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"
node scripts/db/create-memory.mjs --name rutinas-personal --parent personal --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"
node scripts/db/create-memory.mjs --name espiritualidad-personal --parent personal --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"
node scripts/db/create-memory.mjs --name salud-personal --parent personal --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"

node scripts/db/create-memory.mjs --name estudio
node scripts/db/create-memory.mjs --name cursos-estudio --parent estudio --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"
node scripts/db/create-memory.mjs --name apuntes-estudio --parent estudio --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"
node scripts/db/create-memory.mjs --name tareas-estudio --parent estudio --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"

node scripts/db/create-memory.mjs --name comunidad
node scripts/db/create-memory.mjs --name reuniones-comunidad --parent comunidad --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"
node scripts/db/create-memory.mjs --name pendientes-comunidad --parent comunidad --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"
node scripts/db/create-memory.mjs --name contactos-comunidad --parent comunidad --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"

node scripts/db/create-memory.mjs --name <nombre-que-dio-el-usuario>

# Personalizado (repite este par de líneas por cada categoría raíz que
# pida, y la segunda línea por cada subcategoría que pida para esa raíz --
# omite la segunda si la quiere vacía):
node scripts/db/create-memory.mjs --name <categoria-raiz>
node scripts/db/create-memory.mjs --name <subcategoria>-<categoria-raiz> --parent <categoria-raiz> --date YYYY-MM-DD --reason "estructura inicial de la entrevista de instalación"
```

(Solo crea los de la rama que el usuario marcó -- si marcó únicamente
"Trabajo", no crees `personal`, `estudio`, `comunidad` ni sus hijos. Con el
sufijo por rama, ninguno de estos nombres colisiona entre sí sin importar
cuántas ramas se marquen a la vez -- si el usuario marca, por ejemplo,
Trabajo y Comunidad, obtiene `contactos-trabajo` y `contactos-comunidad`
como recuerdos genuinamente separados, no uno compartido.)

Si algún comando bloquea por colisión de nombre/alias (no la salta ni
siquiera `--force`, es una protección distinta): es señal de que la Fase 5
ya creó un recuerdo con ese mismo nombre al extraer un documento/correo. Usa
ese recuerdo existente en vez de forzar uno nuevo -- o si genuinamente es un
concepto distinto, elige otro nombre para esa categoría/subcategoría.

Estos recuerdos quedan vacíos a propósito: una categoría agrupa, no acumula
registros propios (verificado en la instancia de desarrollo -- el único
registro que tenía una categoría real ahí era autodescriptivo, "esto agrupa tal
cosa", no contenido). El contenido real lo traen los registros que vengan
después.

**PREGUNTA**: ofrece enriquecer la estructura ahora mismo con registros
reales: *"¿Tienes algo activo ya mismo en alguna de las ramas que creamos
--un proyecto de trabajo, un hábito o rutina personal, un curso, un
pendiente de la junta/comunidad-- que quieras que registre de una vez?"*
Adapta la pregunta a las ramas que el usuario realmente marcó -- no le
preguntes por Estudio si no la marcó.

No dependas solo de que lo cuente de memoria en este momento, eso es la
fuente más pobre, no la única. Ofrécele explícitamente enriquecer con una
fuente ya escrita, en vez de (o además de) lo que acaba de contar:

- **Documentos y notas dispersas**: la fuente más común no es un solo
  documento prolijo sino ideas repartidas entre varias herramientas a la
  vez -- pregúntalo así, no solo "¿tienes un documento?": *"¿Tienes notas,
  propuestas o ideas guardadas en algún lado -- un archivo (.md, PDF...),
  una app de notas (Evernote, Keep, Notion...), favoritos/marcados
  guardados en el navegador o en una app, un cuaderno físico? Si me dices
  dónde, lo reviso y te propongo los registros concretos a guardar antes de
  escribir nada, nunca invento, solo extraigo lo que el material
  realmente dice."* El tratamiento depende del formato, no de la fuente:
  para un `.md`, usa `scripts/db/extract-page-records.mjs --page <ruta>
  --json` -- NUNCA `--review`: esa bandera exige una terminal interactiva
  real, el propio script la rechaza de inmediato si no la tiene ("stdin no
  es TTY"), y correrla vos como agente nunca tiene una (mismo motivo por
  el que el dashboard la reemplazó por `--json`, ver comentarios de
  `extract-page-records.mjs`). `--json` entrega los candidatos ya
  estructurados con recuerdos parecidos calculados; muéstraselos tú mismo al
  usuario en la conversación, uno por uno o en bloque, y aprueba/edita/
  descarta cada uno con él antes de guardar nada. Los aprobados se
  guardan con `remember-batch.mjs --file <archivo>` (o por stdin), nunca
  uno por uno con `remember.mjs`, para reusar el chequeo de contradicción
  del lote completo. Cualquier otro formato (exportación `.enex` de
  Evernote, `.html` de una nota o de favoritos del navegador, PDF, texto
  pegado directo en el chat) NO pasa por `extract-page-records.mjs` -- ese
  script solo acepta `.md` en disco o un slug ya existente en `pages`.
  Léelo tú mismo con tus herramientas (es texto plano o marcado por
  dentro, no necesita conversión) y redacta los registros a mano siguiendo
  el mismo criterio (atómicos, fechados, con fuente), mostrando cada uno
  antes de guardarlo igual que con `--json`. Si son fotos de un cuaderno
  físico, el usuario necesita transcribirlas primero -- esta fase no hace
  OCR. Si son marcadores/favoritos sin contenido propio (solo enlaces),
  decide con el usuario si vale la pena guardarlos como registros o dejarlos
  fuera por ser demasiados o poco informativos.
- **Correo**: si tienes un MCP de correo conectado en esta sesión (Gmail u
  otro), ofrécele buscar antecedentes reales de un proyecto que mencionó
  ("¿busco en tu bandeja los últimos correos sobre [proyecto X] para
  armar la cronología?") en vez de pedirle que la reconstruya de memoria.
  Muéstrale los registros candidatos ANTES de guardar nada, el usuario
  aprueba/edita/descarta, igual que con cualquier extracción automática
  (ver `skills/segundo-cerebro-capture/SKILL.md`).

Si no tiene nada a mano y no quiere que busques en el correo, sigue solo
con lo que contó, esto es un ofrecimiento, no un requisito para avanzar.

Si el usuario da algo (a mano, vía documento, o vía correo), por cada registro candidato:

1. Decide tú, por el contexto de la pregunta que lo originó, a qué
   subcategoría pertenece (`proyectos`, `habitos`, etc.) -- no hace falta
   el clasificador automático de `remember.mjs` para esto, el contexto de
   la entrevista ya lo resuelve (mismo criterio que usa `create-memory.mjs
   --parent`: quien construye el recuerdo ya sabe a qué grupo pertenece).
2. Créalo y ligalo en un solo paso:
   `node scripts/db/create-memory.mjs --name <nombre-recuerdo> --parent <subcategoría> --date YYYY-MM-DD --reason "..."`
3. Guarda el registro en el recuerdo ya creado en el paso anterior (`remember.mjs`
   no crea recuerdos):
   `node scripts/db/remember.mjs --claim "..." --date YYYY-MM-DD --source "..." --memory <nombre-recuerdo>`

Muéstrale cada registro candidato antes de guardarlo -- nunca inventes,
solo lo que la fuente real dice.

Si no tiene nada a mano todavía, sigue solo con la estructura vacía -- no es
un requisito, sirve igual como punto de partida para cuando use
`remember.mjs` normalmente más adelante.

**Fase 6 completada.**

## Fase 7: Dashboard local

Levántalo y ábrelo tú mismo, no le digas al usuario que lo abra.
`dashboard-server.mjs` es un servidor persistente, nunca vuelve solo: si
lo corres como un comando bloqueante normal, el paso nunca termina y toda
la instalación se cuelga ahí. Ejecútalo en segundo plano -- con la
herramienta de tu entorno para correr comandos en background si la
tienes (ej. `run_in_background` de Claude Code), o si no, algo
equivalente a:

```bash
cd scripts/db/server
nohup node dashboard-server.mjs > dashboard.log 2>&1 &
```

Verifica que de verdad quedó escuchando antes de seguir (ej. `curl -s
http://localhost:4287 > /dev/null && echo OK`, o revisa `dashboard.log`),
nunca asumas que arrancó solo porque el comando no dio error.

Si tienes un navegador controlable (Claude Code con Browser pane, o
similar), ábrelo en `http://localhost:4287` y confirma en vivo que carga
el dashboard con sus secciones (Buscar/Timeline/Grafo/Doctor/etc.), no le
pidas al usuario que lo revise él salvo que no tengas esa herramienta.

**PREGUNTA**: la sección "Acerca de" del dashboard trae un botón de
"Enviar comentarios" (por correo). Necesita una dirección de contacto
configurada, que no viene hardcodeada en el repo (es personal, no un
default genérico): *"¿A qué correo te gustaría que lleguen los
comentarios de quien use esto? Puedes dejarlo en blanco y configurarlo
después desde la misma sección."*
Guárdalo tú mismo:

```bash
curl -s -X POST http://localhost:4287/api/feedback-config -H "content-type: application/json" -d "{\"email\":\"<correo>\"}"
```

## Fase 8: Servidor MCP (opcional)

Esto es para el USO diario de `search`/`remember` desde esos clientes una
vez instalado (una llamada a herramienta MCP por HTTP, no requiere shell
ni sistema de archivos del lado del cliente), no para instalar 2oBrain
desde ahí -- la instalación en sí (todas las fases anteriores) solo puede
correr desde Claude Code, ver README.

**PREGUNTA**: ¿Quieres que `search`/`remember` estén disponibles para
otros clientes MCP (Claude Desktop, Claude Chat/Cowork, cualquier app que
hable MCP), no solo el dashboard/CLI de este repo?
- **Si NO**: continúa a la Fase 9. Puedes volver a esto cuando quieras, no
  bloquea nada del resto del sistema.
- **Si SÍ**: primero genera la clave de acceso, la necesita el
  servidor (`Deno.env.get('MCP_ACCESS_KEY')!` en el propio
  código del servidor, sin ella el deploy queda hecho pero cada llamada
  truena en producción -- hallazgo real, 2026-09-10: ni siquiera la
  instalación original de referencia dejó esto documentado, se había
  configurado a mano sin dejar rastro escrito):
  1. Genera un valor aleatorio largo (ej. `openssl rand -hex 32`, o
     equivalente si `openssl` no está disponible).
  2. Escríbelo en `.env` como `MCP_ACCESS_KEY=<valor>` (mismo patrón que
     las demás keys, para que scripts locales puedan usarlo también).
  3. Configúralo como secreto de la Edge Function (no hay una herramienta
     MCP para esto, tienes que correrlo tú vía shell o guiar al usuario si
     no puedes): `supabase secrets set MCP_ACCESS_KEY=<valor>` (requiere la
     Supabase CLI autenticada; si el usuario ya usó la Supabase CLI en la
     Fase 2, reutiliza esa sesión).
  - **Supabase Edge Function** (`supabase/functions/mcp-server/`), el único
    servidor MCP alojado de 2oBrain: si tienes el MCP de Supabase conectado
    (Fase 2), despliégala tú directamente con la herramienta
    `deploy_edge_function` de ese MCP, el usuario no necesita instalar
    nada. Pásale `import_map_path: "deno.json"` explícito -- la detección
    automática del import map está rota (falla con "import map path does
    not exist" si no se pasa a mano, ya verificado en vivo). Sin ese MCP,
    necesita la Supabase CLI (`supabase functions deploy mcp-server`), que
    sí tiene que correr él si tú no puedes instalarla de forma confiable en
    su sistema.

Verifica el deploy con una llamada real (`curl` al endpoint
resultante, o `tools/list` del protocolo MCP) antes de darlo por registro,
nunca asumas que un deploy funcionó solo porque el comando no dio error.

**Registrar el servidor en cada cliente MCP es SOLO del usuario, y hay que
decírselo explícitamente** -- bug real encontrado en una instalación de
prueba (2026-09-06): el servidor quedó desplegado y verificado,
pero nadie le dijo que todavía faltaba agregarlo en "Configuración" de
Claude (Desktop/Chat/Cowork, cada cliente tiene su propia pantalla de
conectores/MCP) para poder usarlo de verdad. Esto no lo puede hacer la
herramienta (es configuración de la cuenta del usuario, no del
sistema de archivos), así que díselo tú mismo apenas termine el deploy,
con la URL exacta del endpoint que acabas de verificar, no lo des por
sobreentendido.

**Acceso "universal" vía CLI, para LLMs sin cliente MCP nativo** (probado
en la práctica con Ollama CLI, generaliza a cualquier CLI que reciba
comandos por stdio, ej. Codex CLI): el endpoint desplegado arriba habla
SSE/HTTP, no stdio, así que una CLI local no puede apuntarle directo.
`supergateway` (paquete de npm, sin instalación previa vía `npx -y`)
hace de puente stdio↔SSE. Después de confirmar el deploy, escribe estos
dos archivos en la raíz del repo del usuario (uno por plataforma, deja
los dos, no adivines cuál necesita):

`2oBrain.bat` (Windows):
```bat
@echo off
setlocal enabledelayedexpansion
if "%MCP_ACCESS_KEY%"=="" (
    echo [ERROR] La variable de entorno MCP_ACCESS_KEY no esta configurada.
    echo Guardala con: setx MCP_ACCESS_KEY "tu_clave"
    echo Si acabas de usar setx, reinicia la terminal para que surta efecto.
    pause
    exit /b 1
)
set "MCP_URL=<URL_REAL_DEL_ENDPOINT>?key=%MCP_ACCESS_KEY%"
npx -y supergateway --sse "%MCP_URL%"
endlocal
```

`2oBrain.sh` (Linux/macOS, recuerda `chmod +x`):
```bash
#!/usr/bin/env bash
set -euo pipefail
if [ -z "${MCP_ACCESS_KEY:-}" ]; then
  echo "[ERROR] La variable de entorno MCP_ACCESS_KEY no esta configurada." >&2
  echo 'Guardala en tu ~/.bashrc o ~/.zshrc: export MCP_ACCESS_KEY="tu_clave"' >&2
  exit 1
fi
MCP_URL="<URL_REAL_DEL_ENDPOINT>?key=${MCP_ACCESS_KEY}"
npx -y supergateway --sse "$MCP_URL"
```

Sustituye `<URL_REAL_DEL_ENDPOINT>` por la URL exacta que ya verificaste
(la de la Supabase Edge Function). La clave NUNCA va escrita en
el archivo, siempre se lee de la variable de entorno persistente
(`setx`/`export`), mismo criterio de seguridad que `.env`: nada secreto
queda commiteado si el usuario decide versionar estos scripts más
adelante. Explícale al usuario que debe guardar `MCP_ACCESS_KEY` como
variable de entorno de su sistema (no solo en `.env`, ese archivo no lo
lee un CLI externo) antes de que el script funcione.

## Fase 9: Skills y hooks

**Skills (siempre, no opcional)**: Claude Code solo descubre skills
invocables (`/nombre-de-skill`) bajo `.claude/skills/`, nunca bajo
`skills/` en la raíz del repo -- bug real encontrado en una instalación
de prueba (2026-09-06): las dos skills de este repo llevaban toda la
vida en `skills/` sin que ninguna funcionara como comando real. Si
`.claude/skills/extract-code-records/` y
`.claude/skills/segundo-cerebro-capture/` no existen todavía (verifica con
`ls .claude/skills/` antes de asumir), cópialas tú mismo desde `skills/`
(mismo contenido, ambas copias deben coincidir):
```bash
mkdir -p .claude/skills/extract-code-records .claude/skills/segundo-cerebro-capture
cp skills/extract-code-records/SKILL.md .claude/skills/extract-code-records/SKILL.md
cp skills/segundo-cerebro-capture/SKILL.md .claude/skills/segundo-cerebro-capture/SKILL.md
```
La copia en `skills/` se conserva a propósito (no se borra): sirve como
referencia legible/copiable a mano en una sesión de OTRO repo sin acceso a
este segundo cerebro (ver la propia `SKILL.md` de `extract-code-records`).

Copiar los archivos a `.claude/skills/` no basta por sí solo -- hallazgo
real de una instalación de prueba (2026-09-06): el cliente de
Claude todavía necesita que el usuario las cargue/habilite desde su
propia pantalla de "Configuración" (skills de proyecto), un paso de
cuenta/cliente que la herramienta no puede hacer por él, igual que
registrar un servidor MCP (ver Fase 8). Díselo explícitamente apenas
termines de copiar los archivos, no asumas que basta con que existan en
disco.

**Hooks (opcional)**: según la respuesta de la Fase 5, actívalos tú mismo,
no describas los pasos para que el usuario los siga:

- **Hook `Stop`** (recordatorio de captura al cerrar turno): antes de
  activarlo, edita tú mismo las constantes `LEVEL` y `SILENT` al inicio de
  `scripts/hooks/stop-capture-check.mjs` con el nivel y la preferencia de
  silencio que dio el usuario en la Fase 5 (`LEVEL_TURNS` en el propio
  script documenta qué número corresponde a cada nivel). Deja `AUTO_INSERT` en
  `false` (la extracción en segundo plano solo propone candidatos) salvo que el
  usuario pida expresamente que un modelo barato inserte solo, sin revisión
  humana; el texto de qué hacer cuando el hook bloquea vive en la sección
  "Protocolo del hook Stop" de este mismo archivo. Pruébalo a mano
  antes de engancharlo de verdad: corre `echo '{"session_id":"prueba"}' |
  node scripts/hooks/stop-capture-check.mjs` el número de veces que
  corresponda al nivel elegido y confirma que dispara justo en la última,
  no antes. Luego sí agrégalo a la configuración de hooks de Claude Code
  (edita el `settings.json` correspondiente) apuntando al script; revisa
  la sintaxis vigente de hooks de Claude Code antes de escribirla (cambia
  entre versiones, no la asumas de memoria), no le pidas al usuario que la
  escriba él. Si eligió nivel 0, no lo actives del todo, la captura queda
  solo bajo pedido explícito.
- **Hook `post-commit`**: corre tú `git config core.hooksPath
  scripts/hooks/git` en este repo, una sola vez.
- **Hook `UserPromptSubmit` (`greeting-gate.mjs`)**: detecta un saludo de
  arranque de día ("buenos días", "iniciemos", "qué tenemos para hoy"...)
  y fuerza revisar la sección "Al iniciar sesión" de `MEMORY.md` antes de
  responder, sin depender de que Claude lo recuerde por su cuenta. Actívalo
  tú en la configuración de hooks de Claude Code apuntando a
  `scripts/hooks/greeting-gate.mjs`, mismo criterio que el hook `Stop`
  (revisa la sintaxis vigente antes de escribirla).

Si el usuario no quiere ninguno de los tres, sigue sin ellos, no son
obligatorios para que el resto del sistema funcione.

## Fase 10: Cierre

Muestra esto exacto:

```
Instalación completa. Desde ahora:
- node scripts/db/remember.mjs, guarda un registro
- node scripts/db/search.mjs "pregunta", busca
- http://localhost:4287, dashboard (búsqueda, grafo, mantenimiento)
- Historial de búsquedas: viene apagado. Se enciende en el dashboard
  (Buscar -> Historial de búsquedas) o con node scripts/db/search-log.mjs --on
- node scripts/db/doctor.mjs, chequeo de salud, cuando quieras
- Dashboard -> Acerca de: versión instalada, buscar actualizaciones, enviar comentarios
Ver skills/segundo-cerebro-capture/SKILL.md para el detalle de cómo y
cuándo capturar registros. Si alguna vez trabajas en OTRO repo/sesión sin
acceso a esta base, usa skills/extract-code-records/SKILL.md ("/extract-code-records")
para extraer los registros de esa sesión como JSON y traerlos aquí después.
```

Sobre la búsqueda, para tu uso diario:

- Las páginas salen solo cuando responden la pregunta, y en fragmentos. Si los
  fragmentos no alcanzan, pide el texto completo con `--full` (en el conector,
  `full_pages: true`).
- El historial guarda cada pregunta y los identificadores de lo que salió, nunca
  el texto devuelto. **No lo enciendas por tu cuenta**: es decisión del usuario.
  Un solo interruptor vale para los scripts, el dashboard y el conector.
- Con el historial encendido, `search.mjs` imprime el número de cada búsqueda.
  Si no trajo algo que sí existía, anótalo:
  `node scripts/db/search-log.mjs --verdict <número> no --answer "#id"`.
  Con esas anotaciones, `--eval` repite las preguntas y dice en qué puesto sale
  hoy cada respuesta. Córrelo antes y después de tocar la búsqueda.

De aquí en adelante, tu comportamiento diario lo define la sección "Cómo
trabajar con el usuario" de este mismo archivo (recién reescrita en la
Fase 5), la categoría `usuario` en la base, y `MEMORY.md`. La Fase 0 es la
que decide, en cada sesión futura, que ya no hay que repetir nada de la
instalación.

## Comitear localmente (sin preguntar, sin push)

Decisión del usuario (2026-09-08, tras una instalación real donde la
usuaria preguntó por qué su Claude ofrecía comitear si "esta copia está
desconectada de nuestro repo"): la mayoría de quien instala 2oBrain no es
usuario de git, así que el hábito normal de Claude Code ("nunca comitees
sin que te lo pidan") le deja la carga a alguien que no sabe qué es un
commit ni por qué le conviene. Acá se invierte, **solo para este repo**:
comitea tú, sin pedir permiso cada vez, cada vez que termines un cambio
real y verificado (una fase de instalación, un cambio de configuración,
el cierre de una sesión con ediciones de verdad). No hace falta que el
usuario lo note ni lo confirme.

Por qué importa aunque no haya `origin` (se quitó a propósito, ver el
inicio de este archivo): el mecanismo de actualización de más abajo
compara `HEAD` contra el tag nuevo (`git diff HEAD FETCH_HEAD`) -- si
`HEAD` nunca avanza porque nadie comitea, ese diff queda contaminado con
todos los cambios locales sin comitear del usuario mezclados con los
cambios reales de la versión nueva, imposible distinguir uno del otro.
Comitear localmente es también el único punto de rollback que tiene el
usuario: sin eso, `git diff`/`git revert` no tienen contra qué comparar.

Lo que **no** cambia, mismo protocolo de siempre:

- Nunca `git push`, no hay `origin` y así debe quedarse, un commit local
  no es una tentación de reabrir esa conexión.
- Nunca `git add -A`/`git add .` a ciegas: revisa `git status` primero,
  agrega archivos por nombre.
- `.env` y `.claude/settings.local.json` nunca se comitean (ya están en
  `.gitignore`, pero igual verifica que no aparezcan en el diff antes de
  comitear).
- Si algo en el diff se ve como una ruta con el nombre real del usuario
  fuera de `settings.local.json`, una llave, o cualquier dato personal,
  detente y avísale antes de comitear, no asumas que es inofensivo.
- Nunca `--no-verify` ni bypass de firma.

## Mantenimiento: revisar e instalar actualizaciones

Esto no es parte de la entrevista (ya terminó arriba) -- es comportamiento
de todos los días, así que este archivo lo sigue cubriendo.

**Detección** (check `check-2obrain-updates` de `HEARTBEAT.md`, apagado por
defecto como los demás): `node scripts/db/check-for-updates.mjs` compara
el archivo `VERSION` local contra el último tag publicado en
`oscampo/2oBrain` vía `git ls-remote --tags` -- no necesita ningún remote
configurado (este clon no tiene `origin`, a propósito, ver el inicio de
este archivo) ni token (repo público). Solo informa, nunca aplica nada
sola.

**Aplicar una actualización, si el usuario la pide:**

1. Trae solo el tag de la versión nueva, sin agregar un remote permanente
   (evita reabrir la tentación de push que se cerró al quitar `origin`):
   ```bash
   git fetch https://github.com/oscampo/2oBrain.git tag vX.Y.Z
   ```
2. Mira qué cambió antes de tocar nada:
   ```bash
   git diff HEAD FETCH_HEAD -- scripts skills README.md HEARTBEAT.md CHANGELOG.md VERSION
   ```
   Nota el `--`: deja fuera a propósito `CLAUDE.md`, `MEMORY.md`, `.env` y
   cualquier dato real del usuario -- eso nunca viene de upstream, nunca lo
   toques con este diff. `CLAUDE.md` es un caso especial (2026-09-06, desde
   que dejó de haber `SOUL.md`/`USER.md`): mezcla guion de instalación
   (sí actualizable) con la sección "Cómo trabajar con el usuario" (NO,
   tiene la personalización real). Si hay una versión nueva de `CLAUDE.md`
   en el tag, mira el diff aparte (`git diff HEAD FETCH_HEAD -- CLAUDE.md`)
   y aplica a mano solo lo que cambió FUERA de esa sección, nunca un
   reemplazo completo del archivo.
3. Si el diff toca `scripts/db/schema.sql`: **para**. Nunca reapliques el
   esquema solo contra la base real del usuario -- muéstrale, en lenguaje
   simple y sin jerga técnica (el usuario puede no saber programar), qué
   cambió y para qué sirve, y pregúntale si quiere aplicar esa
   actualización a su base de datos ahora. Nunca le pidas que corra un
   comando él mismo, ni le muestres el comando exacto como si tuviera que
   ejecutarlo: la confirmación es una pregunta en español corriente
   ("¿aplico esta actualización a tu base de datos ahora?"), la ejecución
   (`node scripts/db/apply-schema.mjs`) la corres tú, automáticamente, en
   cuanto el usuario diga que sí -- el comando en sí es un detalle interno
   tuyo, no algo que el usuario deba ver, entender o escribir. El código
   de `scripts/`, `skills/`, `README.md`, `HEARTBEAT.md` sí lo puedes
   aplicar sin tanta ceremonia (mismo criterio de "el trabajo lo haces tú"
   de siempre, pero avísale qué vas a actualizar antes de hacerlo, también
   en lenguaje simple); `CLAUDE.md` siempre a mano, según el punto 2.
4. Aplica los cambios seguros con `git checkout FETCH_HEAD -- <rutas>`, nunca
   con `git merge` ni `git pull` (el historial de las instalaciones anteriores a
   la v0.13.2 ya no coincide con el publicado), corre `npm install` de nuevo por si hay dependencias nuevas, y
   verifica con `node scripts/db/doctor.mjs` antes de darlo por
   completado.
5. **Si el diff toca `supabase/functions/mcp-server/`, actualizar el
   archivo local NO basta**:
   ese código ya corre desplegado, aparte del repo (hallazgo real,
   2026-09-06: un fix de v0.4.3 a MyMCP quedó "aplicado" en el repo pero
   seguía roto en vivo porque nadie lo redesplegó). Redespliega tú mismo
   con la misma ruta de la Fase 8 (`deploy_edge_function` del MCP de
   Supabase con `import_map_path: "deno.json"` explícito, o `supabase
   functions deploy mcp-server`), y dilo explícito en tu resumen final: no basta
   con "actualicé el código", di "y ya redesplegué el servidor MCP,
   probé <acción concreta> para confirmar que responde con el fix".

`CHANGELOG.md` documenta qué trae cada versión etiquetada -- léelo antes
de aplicar para saber qué esperar, no asumas que es solo un número. Presta
atención especial a si menciona `mcp-server` explícito, ese es el aviso de
que el paso 5 aplica.
