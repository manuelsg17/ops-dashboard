# Ingesta automática del programa de lealtad (`lealtad-ingesta`)

Edge Function que recibe los insumos automáticos del programa (plan §5) y los guarda en las tablas `lealtad_*`. Quien la llama es una tarea programada: consulta cada fuente con sus propias credenciales y hace POST con las filas en JSON. La función solo valida, cruza y hace UPSERT.

- Código: `supabase/functions/lealtad-ingesta/index.ts`.
- Lógica (parseo, cruce por nombre, validación): `src/domain/lealtadIngesta.ts`, con tests. La función usa una copia generada; `npm run sync:ingest` la regenera y el CI falla si difieren.
- Bitácora: `ingest_log` con `scale = lealtad_<tipo>`.

## Llamada

```
POST https://<proyecto>.supabase.co/functions/v1/lealtad-ingesta
Authorization: Bearer <LEALTAD_INGEST_TOKEN>
{ "tipo": "social" | "comunicaciones" | "ufc", "mes": "2026-11", "filas": [...], "dry_run": true, "source": "tarea lealtad" }
```

- `dry_run: true` valida y responde qué escribiría, sin escribir.
- Un mes cerrado (`lealtad_cierre.cerrado_at`) responde 409 y no se toca.

## Fuentes

| tipo | Fuente | Qué se manda | Estado (3-dic-2026) |
|---|---|---|---|
| `social` | DataLens `efjr2jjq3jluz`, chart `ijnu0d20bicq3` ("AI SCORING CHART"), dataset `237d09pbuokyn` sobre una Google Sheet de `georgemos` | Las filas del chart tal como salen de la API de datos (columnas `Platform`, `Country`, `URL([Partner name], [Social media link])`, `IFNULL([AI SCORE…], 0)`, `AI Summary…`) | Verificado: el token de DataLens del usuario lee el chart. Probado en local con las 10 filas de Perú. |
| `comunicaciones` | `fleet_communications.mailings` (servicio fleet-communications), réplica YT `//home/taxi/production/replica/postgres/fleet_communications/mailings` (kolmogorov) | Una fila por envío: `park_id`, `id`, `sent_at`, `sent_to_number`, `read_by_number`. Contar `status = 'published'` y `deleted_at IS NULL` | **Sin acceso**: la réplica responde ACCESS_DENIED. Dueño: ABC `taxidriversfleetcommunications`. Falta pedir lectura y contrastar con los 798 envíos de octubre. |
| `ufc` | Mismo chart que la ingesta de taxiparks: DataLens `5xac3atrt9u8w` ("Custom Partner Report"), chart `cjh12e2r053a1`. Una llamada por clase: `operational_class_code_eru9=[Comfort]` (luego `Comfort+` y `Ultima`), `operational_wheel_group_code_4819=['__icontains_4-wheel']`, `scale_jwtm=month`, mes completo, al menos 2 measures (`active_cars_cnt_edr3`, `active_driver_cnt_udid_r699`). Se suma por (clid, ciudad) sobre sus sub-flotas | `clid`, `ciudad`, `total_ufc` del mes | Verificado: el token de DataLens lo lee (oct-2026 Perú 4 ruedas: Comfort 14.313 autos, Comfort+ 6.161, Ultima 2.326). **Decidido (Manuel, 3-dic-2026):** Premier = `Ultima` (en Perú no existe una clase "Premier"). **PENDIENTE — en revisión interna de Manuel (3-dic-2026): cómo contar las clases.** Propuesta: las clases son anidadas (un Ultima también trabaja Comfort+ y Comfort; un Comfort+, Comfort), así que **no se suman**. Por sub-flota se toma el mayor de los tres conteos (casi siempre Comfort) y se suman las sub-flotas (`ufcDeClases`, ya escrita con test pero sin usar hasta que se decida) en `src/domain/lealtadIngesta.ts`. Verificado con oct-2026: Econom cuenta 40.953 de 43.144 autos (confirma que el reporte cuenta "autos que trabajan esa clase"); sumar las tres clases daría 22.800 UFC contra 14.313 y dejaría 68 de 70 cuentas (≥ 50 AD) en Oro con el umbral de agregador, contra 41 Oro / 24 Plata / 5 Bronce con el mayor. |

## Social Media: cruce de nombres

El scoring no trae CLID. Cada nombre se normaliza (`normNombre`: sin tildes, sin signos, sin "S.A.C.", "Perú", "Yango") y se busca:

1. en `lealtad_alias` (fuente `social`), que carga el KAM;
2. si no, en `partners.partner`, solo si hay **un único** CLID con ese nombre.

Los nombres que no cruzan vuelven en `sin_cruzar` y quedan en la bitácora: el KAM los carga como alias. Si un partner tiene dos filas de la misma red, se queda la de mayor score. La categoría toma la red con mayor score. El chart devuelve un score vacío como 0, así que un 0 se guarda como "sin score".

El scoring es una foto actual sin historia (se sobrescribe cada pocos días): la tarea debe correr una vez al mes, cerca del día 15, y guardar esa foto.

## Puesta en producción (requiere OK de Manuel)

1. Aplicar la migración `supabase/migrations/20261203000000_lealtad.sql` (tablas, RLS, bucket).
2. `supabase secrets set LEALTAD_INGEST_TOKEN=...` y `supabase functions deploy lealtad-ingesta --no-verify-jwt`.
3. Tarea programada mensual que lee el chart y hace el POST.

## Carga manual (1ª etapa)

Mientras la ingesta automática no esté publicada, el KAM carga los tres insumos en **Programa de lealtad → Cargar datos**: pega la tabla desde Excel o Sheets, o sube un CSV. Primero se revisa línea por línea y después se guarda. Hay una plantilla del mes con las cuentas ya listadas.

- **UFC** → `lealtad_ufc` con `fuente = 'manual'` (CLID o Partner, Ciudad si opera en varias, Autos UFC).
- **Comms** → `lealtad_comms_mes` (total del mes por partner). Lo normal es que lo reporte el partner con su enlace de Drive (RPC `lealtad_enviar_comms`) y el KAM lo valide; la carga manual del KAM entra como `fuente=manual` ya validada. Solo cuenta lo validado y, si existe, manda sobre el conteo de `lealtad_comunicaciones`.
- **Redes (puntaje IA)** → `lealtad_redes`, una fila por red (Red, Puntaje 0–100, Link y Comentario IA opcionales).

El partner se cruza por CLID o por nombre (alias del KAM primero). Un nombre ambiguo o que no está en el mes es un error de esa línea; las demás se guardan. Un mes cerrado no acepta cargas (RLS). La lógica está en `src/domain/lealtadCarga.ts`, con tests.
