# Plan — Sección "Programa de lealtad" en el dashboard (BORRADOR, 2-dic-2026)

Estado: **propuesta, sin código**. Todo se construye primero en LOCAL (Supabase en Docker + maqueta `?ui=lealtad`); nada va a producción sin aprobación por fase.

Fuente revisada: Google Sheet **"(Taxi) Park Monthly Tracker / Parks PE"** (`17VJ4waONxZKgwa69yHT0xHjEDYt6-iRxiuOLmv5Y31Q`). Fórmulas leídas de las pestañas de **octubre** (noviembre está en blanco, aún sin cargar). Cada mes tiene 7 pestañas: `RESUMEN_<MES>`, `Performance`, `Calls+Strikes`, `UFC`, `Mystery Shopper`, `Comms`, `Social Media`. Hasta mayo los nombres eran otros (`Calls`, `Support - MS`, `% AD en UFC`, `Comms x Fleet`, `Activity on Social Media`).

## 1. Cómo calcula hoy el Sheet (octubre 2026)

Unidad de evaluación: **partner + ciudad** (`concat` = Partner&Ciudad), ~60 filas de agregadores + un bloque aparte "PARTNERS FLEET" (Click Taxi Global, Corporación Santa Clara, KINGO…). Algunos pilares se evalúan **por partner** (suma de ciudades): Comms, Mystery Shopper y Social Media.

| Pilar | Insumo | Regla Oro / Plata (si no, Bronce) |
|---|---|---|
| **Performance – agregadores** | Meta y resultado de AD, SH y N+R | Cada meta cumple si resultado/meta ≥ **95 %**. 3 cumplidas = Oro, 2 = Plata. |
| **Performance – Fleet** | Meta y resultado de Utilización, SH x AC y Aceptación | Cada meta cumple si resultado ≥ meta (100 %). 3 = Oro, 2 = Plata. |
| **Calls (agregadores)** | AD total del partner-ciudad; llamadas a nuevos, conversiones de nuevos, llamadas a reactivados, conversiones de reactivados | Llamadas efectivas = nuevos + reactivados. Mínimo según tamaño: **≥1.000 AD** → Oro 500 / Plata 251; **≥500 AD** → 250 / 126; **<500 AD** → 125 / 62. Además, para Oro: conversión de nuevos ≥ 25 % **o** de reactivados ≥ 15 %; para Plata: ≥ 15 % o ≥ 10 %. Cada % cuenta solo si ese tipo tuvo un mínimo de llamadas efectivas: **150** (≥1.000 AD), **75** (≥500 AD), **38** (<500 AD) (PDF sep-2026, pág. 6). Aplicado también a octubre (decisión de Manuel, 2-dic-2026). |
| **Strikes (Fleet)** | Total de strikes del mes | 0 = Oro; ≤ 2 = Plata; más = Bronce. |
| **UFC** | Autos en Comfort, Comfort+ y Premier (UFC) sobre **conductores activos** (AD, sin TukTuk) | % UFC. Lima agregadores: Oro ≥ 40 %, Plata ≥ 30 %. Provincias agregadores: 25 % / 20 %. Fleet: 65 % / 45 %. (Categoría tipeada a mano, no por fórmula.) |
| **Mystery Shopper** (por partner) | 3 pruebas: tiempo de respuesta (min) + calidad (0–50) + carpeta de evidencias | Puntaje de cada prueba = puntos por tiempo (≤5 min 50, ≤15 35, ≤30 25, ≤59 10, más 0) + calidad. Promedio de las 3 ≥ **85** Oro, ≥ **60** Plata. Sin ninguna prueba = Bronce. |
| **Comms** (por partner, suma de ciudades) | Comunicaciones enviadas en el mes (Fleetroom) | Agregadores: Oro ≥ 110, Plata ≥ 80. Fleet: Oro ≥ 70, Plata ≥ 50. |
| **Social Media** (por partner) | Score de la red con mejor puntaje, del DataLens [ai-partners-scoring](https://datalens.yandex-team.ru/efjr2jjq3jluz-ai-partners-scoring?state=e660904f719) (el Sheet todavía enlaza la versión `-test`) | Agregadores: Oro ≥ 75, Plata ≥ 45. Fleet: 60 / 30. Guarda además comentarios de la IA sobre posts y perfil. |

**Categoría final por partner-ciudad (columna CF del RESUMEN)**: 2 o más Bronce → Bronce; los 6 en Oro → Oro; si no → Plata.

**Resultado por partner (columna RESULTADO)**: cuenta las ciudades en Oro/Plata/Bronce y aplica: más Plata que Bronce → PLATA; más Bronce que Plata o que Oro → BRONCE; ≥ 60 % de ciudades en Oro y ninguna en Bronce → ORO; si no → "REV" (revisar a mano).

### Diferencias con las reglas escritas del programa
- **Decidido (Manuel, 2-dic-2026): la categoría final usa la regla del PROGRAMA**, no la columna CF del Sheet: Oro = todos en Oro con **máximo 1 Plata, que no puede ser Performance ni Mystery Shopper**; 2 o más Bronce = Bronce (confirmado); el resto = Plata. Al reproducir octubre, las diferencias contra el Sheet deben ser solo los casos de "5 Oro + 1 Plata en un pilar que no es Performance ni MS".
- La landing list no aparece en el Sheet: el cupo se decide en reunión (ver §7, "Landing list").
- Metas Fleet: **mandan las del dashboard** (decisión de Manuel, 2-dic-2026); deberían coincidir con las del Sheet, y la pantalla avisará si una meta del mes falta.
- Las categorías de Performance y UFC están tipeadas, no calculadas: en el dashboard pasarían a ser automáticas.

## 2. De dónde sale cada dato en el dashboard

| Pilar | Fuente | Quién | Automático |
|---|---|---|---|
| Performance agregadores | `metas` (AD, SH, N+R) + `rendimiento_mensual` | — | Sí, ya está en la base |
| Performance Fleet | `metas` (`meta_utilization`, `meta_sh_car`, `meta_acceptance`) + slice Fleet | — | Sí |
| AD para Calls y UFC | `rendimiento_mensual` (UFC sin TukTuk) | — | Sí |
| UFC (conteo) | Autos activos en clases Comfort, Comfort+ y Premier, del reporte de taxiparks filtrando por clase de tarifa (solo da el total); % = UFC / conductores activos (AD, sin TukTuk) | Agente / ingesta | Sí, si la ingesta de taxiparks puede traer ese total por clase |
| Calls | Partner: llamadas y conversiones de nuevos y reactivados | Partner, en su portal | No (carga + validación del KAM) |
| Strikes | Los registra el KAM (hoy Rodolfo, encargado de Fleet) | KAM | No |
| Mystery Shopper | Hubs: 3 pruebas con tiempo, calidad y evidencia. Los 3 hubs rotan, sin asignación fija | Hub | No (formulario) |
| Comms | Fleetroom `/mailings` de los parks habilitados | Agente | Sí (ver §5) |
| Social Media | DataLens ai-partners-scoring (`efjr2jjq3jluz`); el partner registra una o varias redes y se toma la de mayor score | Agente | Sí, vía API de DataLens |

## 3. Modelo de datos (tablas nuevas, prefijo `lealtad_`)

1. **`lealtad_reglas`** — umbrales versionados por mes de vigencia: pilar, segmento (lima_agregador, provincia_agregador, fleet, tramo de AD ≥1000/≥500/<500), `oro_min`, `plata_min`, dirección. Así un cambio de rúbrica no reescribe meses cerrados (el Sheet ya cambió de estructura en junio).
2. **`lealtad_unidades`** — qué partner-ciudad participa cada mes: `clid`, `ciudad`, `tipo` (agregador/fleet), `kam`. Reemplaza la lista armada a mano del Sheet y se llena desde `partners`.
3. **`lealtad_parks`** — park(s) que cuentan para Comms: `clid`, `db_id`, `ciudad`, `cuenta_comms`.
4. **`lealtad_llamadas`** — por partner-ciudad y mes: `llamadas_nuevos`, `conv_nuevos`, `llamadas_reactivados`, `conv_reactivados`, `estado` (borrador → enviado → validado/rechazado), `cargado_por`, `validado_por`.
5. **`lealtad_strikes`** — Fleet: `clid`, mes, `strikes`, nota.
6. **`lealtad_mystery`** — `clid`, mes, `prueba` (1–3), `minutos_respuesta` (o "derivó a soporte"), `calidad`, `evidencia_url`, `hub`.
7. **`lealtad_comunicaciones`** — una fila por envío: `db_id`, `fecha`, `titulo`, `destinatarios`, `vistas`. UNIQUE para que reintentar no duplique.
8. **`lealtad_redes`** — una fila por red registrada: `clid`, mes, `red`, `url`, `score`, comentarios de la IA. La categoría toma la de mayor score.
9. **`lealtad_ufc`** — `clid`, ciudad, mes, `total_ufc` (si no se puede leer de una fuente automática).
10. **`lealtad_landing`** — la lista elegida en la reunión: mes, `clid`, ciudad, grupo de categorías con el que entró, quién la eligió.
11. **`lealtad_cierre`** — foto congelada del mes: categoría por pilar y final por partner-ciudad, resultado por partner, landing list, quién cerró y cuándo. No se recalcula después del cierre.

Todas con el `audit_trigger()` existente.

## 4. Permisos (RLS — requiere tu confirmación explícita antes de aplicar en producción)

- **KAM/admin**: leen todo, validan cargas, cierran el mes (cierre: admin o permiso `write:lealtad_cierre`).
- **Partner**: ve solo sus CLIDs; carga sus llamadas mientras el mes no esté cerrado. Los strikes los registra el KAM. No ve la categoría de otros partners.
- **Hub**: permiso nuevo `write:mystery` vía `user_permissions`; puede cargar pruebas de cualquier partner (los 3 hubs rotan), solo de Mystery Shopper. Se guarda qué hub hizo cada prueba.
- Batería SQL en `BEGIN…ROLLBACK`: kill-switch, scoping por CLID, partner sin escritura ajena ni posterior al cierre.

## 5. Agentes

**Comms**
- Primero, buscar si existe una tabla en YT con los envíos de los parks (Data Catalog / dueños de Fleetroom). Si existe, se ingesta como `ingest-taxiparks` (Edge Function con token propio).
- Respaldo: tarea programada que abre cada park habilitado en el navegador integrado con tu sesión y cuenta las filas del mes. Frágil (sesión activa, pestaña al frente por el scroll infinito).

**UFC**
- Hoy el número sale del reporte de taxiparks cambiando el filtro de clase de tarifa a Comfort / Comfort+ / Premier, y solo muestra el total. Revisar si la ingesta automática (`ingest-taxiparks`) puede pedir ese mismo corte por partner-ciudad; si no, el KAM lo carga a mano en `lealtad_ufc` mientras tanto.
- El denominador son los conductores activos (AD, sin TukTuk) del mismo mes, que ya están en `rendimiento_mensual`.

**Social Media**
- Leer del DataLens ai-partners-scoring (`efjr2jjq3jluz`) el score de cada red registrada por el partner, una vez al mes, y guardar en `lealtad_redes` todas las redes con su score. La categoría usa la de **mayor puntuación** (así se puede mostrar cuál fue y por qué).
- Falta por revisar: cómo se identifica al partner en ese dashboard (CLID o nombre) para cruzarlo con `partners`.

## 6. Cálculo (lógica pura en `src/domain/lealtad.ts`, con tests)

Una función por pilar que replica exactamente la fórmula del Sheet (§1) y devuelve Oro/Plata/Bronce/**sin dato**. Un pilar sin dato se muestra como "falta insumo", no como Bronce silencioso (en el Sheet, vacío = Bronce). Luego `categoriaFinal` (regla del programa), `resultadoPartner` (regla de RESULTADO) y `perfilCategorias` (cuántos Oro/Plata/Bronce tiene cada partner-ciudad), que alimenta los filtros de la landing list. No hay cupo automático: el cupo se decide en la reunión.

**Verificación**: recalcular octubre con los insumos del Sheet y comparar celda por celda con su RESUMEN_OCTUBRE (misma idea que la huella de números).

## 7. Pantallas

**Pestaña interna "Lealtad"**:
- **Tablero del mes**: matriz partner-ciudad × pilar (como el RESUMEN), categoría final y resultado por partner, filtros por KAM, ciudad y tipo.
- **Detalle por pilar**: el equivalente a cada pestaña del Sheet, con la rúbrica visible.
- **Pendientes**: qué insumo falta, de quién, y cuántos días quedan para el día 15.
- **Validar**: llamadas, strikes y Mystery Shopper cargados, con aceptar/rechazar y motivo.
- **Cierre**: vista previa, confirmación, foto congelada y exportación en el formato del Sheet.

**Landing list (para la reunión del cierre)**
- Filtros rápidos por combinación de categorías de cada partner: **todo Oro**, **sin Bronce**, **solo 1 Plata**, **2 Platas**, **1 Bronce**, etc. (conteo de Oro/Plata/Bronce sobre los 6 pilares), con el número de partners en cada grupo para ir definiendo el cupo en la reunión.
- Filtro por ciudad y casilla por partner-ciudad para **armar la lista final por ciudad** (Lima, Trujillo, Arequipa).
- Guardar la lista elegida en `lealtad_landing` (mes, `clid`, ciudad, grupo de categorías, quién la eligió) y exportarla. Vigencia del 16 al 15.

**Portal del partner, pestaña "Programa de lealtad"**: sus categorías por pilar, qué le falta para subir de categoría, reporte de llamadas (el partner escribe sus totales de llamadas efectivas y conversiones por tipo y pega el enlace de Google Drive con el detalle; el KAM lo revisa en ese Drive y valida), estado de lo enviado. Sin datos de otros partners.

**Vista del hub**: formulario de las 3 pruebas de Mystery Shopper por partner, con enlace de evidencias.

## 8. Fases (todo en local primero)

1. Maqueta `?ui=lealtad` con datos de octubre (tablero, portal, hub) para que elijas el diseño.
2. Motor `domain/lealtad.ts` + tests que reproducen RESUMEN_OCTUBRE.
3. Esquema local + seed + pestaña interna con carga manual del KAM (equivale a usar el Sheet dentro del dashboard).
4. Performance, AD y UFC automáticos desde la base.
5. Carga de llamadas y strikes en el portal del partner (RLS en local + batería de pruebas).
6. Mystery Shopper de hubs.
7. Agente de Comms.
8. Agente de Social Media.
9. Cierre del día 15, vista de landing list con filtros por categoría y ciudad, y exportación.

## 9. Preguntas abiertas

3. **Performance de octubre** aparece sin metas ni resultados en el Sheet (todo Bronce): ¿se cargó en otro lado?

## 10. Avance (2-dic-2026)

**Fases 1 y 2 hechas en local (sin commit):**
- Motor `src/domain/lealtad.ts` + 20 tests (`lealtad.test.ts`).
- Adaptador y verificación contra el Sheet: `src/dev/lealtad/datos.ts` y `octubre.verificacion.test.ts`. Usan `src/dev/lealtad/octubre.local.json`, que tiene los datos reales de octubre y está en `.gitignore` (el repo es público). Sin ese archivo, el test se salta.
- Maqueta `?ui=lealtad` (`src/dev/lealtad/maqueta.ts` + `.css`) con 4 vistas: tablero del mes, landing list, portal del partner y hub.

**Resultado de reproducir octubre:**
- La regla CF recalculada coincide con la columna CF del Sheet en las 75 unidades.
- Pilares recalculados: todo igual salvo 7 casos de Calls (Company VIP, Palante, Flota Pe, 1000 Estrellas, BLACK DRIVE, Prime, Pro Drivers Arequipa). Son exactamente los que el KAM anotó en el Sheet como "real Bronce / real Plata", y el motor da esa categoría corregida.
- Categoría final con la regla del programa: 5 cambios contra el Sheet. Suben a Oro EasyDriver Lima, Peru Driving Lima, Peru Driving Arequipa y LETS GO Lima (su única Plata no es Performance ni MS); Pro Drivers Arequipa baja a Bronce por la corrección de Calls.
- En octubre, Performance, UFC y Social Media no tienen insumos en el Sheet (categoría tipeada): el motor las trata como categoría manual del KAM.
- Totales de octubre con la regla del programa: 12 Oro, 38 Plata, 25 Bronce (recalculado el 2-dic-2026 con el mínimo de llamadas por tipo; antes 13 / 41 / 21). Cambian en Calls: Arequipa Go (Lima y Arequipa), RUTEA, Sol de Trujillo, Peru Driving (Lima y Trujillo) y Prime.

## 11. Avance (3-dic-2026) — fases 3 a 9 en LOCAL (sin commit, nada en producción)

**Base** (`supabase/migrations/20261203000000_lealtad.sql`, aplicada solo en el Supabase local):
- 12 tablas `lealtad_*` (unidades, parks, llamadas, strikes, mystery, comunicaciones, redes, ufc, manual, landing, cierre, alias) con auditoría.
- RLS: internos leen todo; el partner solo sus CLIDs y escribe sus llamadas SOLO por `lealtad_enviar_llamadas()`; rol nuevo `hub` (o permiso `write:mystery`) carga SUS pruebas; mes cerrado = nadie escribe; cerrar exige `write:lealtad_cierre`.
- `lealtad_preparar_mes(mes)` arma las cuentas desde `rendimiento_mensual` (AD sin TukTuk, Delivery ni Cargo; Fleet si todo su AD es de sub-flotas Fleet).
- Bucket privado `lealtad-evidencias` para las capturas del Mystery Shopper.
- Decisión: no hay tabla `lealtad_reglas`. La rúbrica vive en `domain/lealtad.ts` y el cierre congela la foto calculada, así un cambio de rúbrica no reescribe meses cerrados.
- Batería `supabase/tests/lealtad_rls.sql`: 38/38 (partner, sin rol, rol inventado, hub, viewer con permiso, KAM, admin, anon).

**App** (`src/lealtad.ts`, `lealtadPortal.ts`, `lealtadHub.ts`, `lealtadData.ts`, `domain/lealtadUnidad.ts`):
- Pestaña interna "Programa de lealtad" (Entregables): tablero, cola de validación con enlace al Drive, metas revisadas, strikes, categoría manual, landing list (guarda y exporta), cierre (con permiso) y alias de redes.
- Portal del partner: pestaña "Programa de lealtad" con su reporte de llamadas.
- Hub: solo ve la vista de Mystery Shopper; sube capturas al bucket.
- Performance automático desde metas + rendimiento mensual. Fleet con meta de Utilización queda sin calcular (no hay medida automática): la pone el KAM a mano.
- Datos de prueba: `supabase/seed_lealtad.sql` (sintético).

**Ingesta automática** (`supabase/functions/lealtad-ingesta`, `docs/lealtad-ingesta.md`):
- Social Media: lista. Lee el chart de DataLens; cruce por nombre con alias del KAM. Probado en local con las filas reales de Perú (dry run).
- Comms: la fuente existe (`fleet_communications.mailings` en YT) pero **sin acceso**: hay que pedir lectura al ABC `taxidriversfleetcommunications`.
- UFC: viable desde el mismo chart de taxiparks, una llamada por clase. Premier = `Ultima` (decidido por Manuel, 3-dic-2026). **Pendiente (revisión interna):** cómo contar las clases sin duplicar autos; la propuesta (mayor conteo por sub-flota, no sumar) está en `docs/lealtad-ingesta.md`.

**Agregado el 3-dic-2026 (tarde)**:
- Detalle del partner en panel lateral; pestaña «Por pilar» con una tabla por pilar y su regla.
- «Cargar datos»: UFC, Comms (tabla nueva `lealtad_comms_mes`, manda sobre el conteo de envíos) y puntaje IA de redes, pegados desde Excel/Sheets o CSV, con revisión por línea antes de guardar (`domain/lealtadCarga.ts`).
- **Comms lo reporta el partner** (decisión de Manuel, 3-dic): total de comunicaciones del mes + enlace de Drive con la evidencia, UN reporte por partner (vale para todas sus ciudades), con borrador → enviado → corregir/validado como las llamadas. El KAM lo revisa en el Drive y lo valida o pide corrección (cola «Reportes de comunicaciones por validar»; también cuenta en el checklist del cierre). Solo cuenta lo validado; un reporte sin validar deja el pilar pendiente. RPC `lealtad_enviar_comms`, trigger `_lealtad_comms_guard`; el partner lee solo su fila. El conteo automático de Fleetroom queda como respaldo si no hay reporte.
- **Recorrido de UX como KAM, hub y partner (3-dic)**:
  - KAM: pestaña «Por validar (n)» que junta llamadas y Comms (con los filtros del tablero); el campo de corrección aparece recién al pulsar «Pedir corrección»; columna de acciones fija para que los datos queden alineados. «Lo que te toca» muestra solo lo pendiente (lo completo en una línea) y un acceso a «Por validar». Un KAM arranca filtrado en su cartera (`STATE.myKam`) y los contadores siguen ese filtro. Los avisos de éxito se van a los 5 s. Se quitó el subtítulo repetido y el hueco de arriba.
  - Íconos que no se dibujaban (nombres inexistentes: refresh-cw, inbox, link, list): ahora `ic()` exige `IconName` y el typecheck atrapa un nombre mal escrito.
  - Hub: numeración de secciones correlativa (antes saltaba de 2 a 4 si no respondió); día de hoy preseleccionado si cae en el mes; sin título duplicado; panel y cajón por encima de la barra superior (la tapaba: z 300).
  - Partner: «Faltan datos» lista qué pilar falta y quién lo pone; los que dependen de él (llamadas, Comms) llevan «Completar», que baja al formulario y enfoca el primer campo. Cada formulario va en su propio bloque.
  - Revisado sin desborde a 375 px en las tres vistas.
- Portal Fleet: la tarjeta Strikes ya no dice «Lo reportas tú» (los registra Yango). Hub: el selector «Prueba 1/2/3» del panel ya no se aplasta.
- «Lo que te toca» con faltantes por pilar (strikes Fleet, UFC, Comms, redes, Mystery, Performance) y estado de la landing list, cada uno con su atajo.
- Cierre probado con admin (foto de 62 cuentas, todo queda bloqueado) y botón «Reabrir mes» para quien puede cerrar. «Ver capturas» del partner probado con un archivo real del bucket; si una captura no abre, lo dice.
- Hub: el panel de la prueba se cierra con clic afuera o Esc y no salta al marcar casillas. Portal del partner: selector horizontal de ciudad.
- **Plazos (decisión de Manuel, 3-dic)**: todo es de corte mensual (llamadas, Comms, UFC). El partner envía llamadas y Comms hasta el **día 5** del mes siguiente; el **día 15** es el plazo interno de Yango para juntar todo y presentar (si se automatiza, el resultado sale antes). El plazo no bloquea el envío: marca a quién le falta. `domain/lealtadPlazos.ts` (4 tests): fechas, días que quedan y estado de envío por partner (completo / parcial / sin enviar; un reporte de llamadas por cuenta agregador y uno de Comms por partner; la carga manual del KAM cuenta como enviada; «corregir» vuelve a pendiente). KAM: los dos plazos con los días que quedan en «Lo que te toca», cuántos partners están sin enviar o con envío parcial, y la tabla «Falta que envíen» en «Por validar». Partner: aviso arriba con el plazo y lo que le falta enviar.
- Batería de permisos: 54/54 (incluye el reporte de Comms).

**Pendiente**:
- UFC: cómo contar las clases sin duplicar autos (revisión interna de Manuel).
- Cuentas de hub: Manuel crea los usuarios y les asigna el rol `hub` en Configuración → Usuarios.

**En producción (3-dic-2026, OK de Manuel)**: migración aplicada y batería de permisos corrida en producción (revertida); `admin-users` con rol `hub` y `lealtad-ingesta` con su token desplegadas; `scripts/lealtad-social.mjs` + tarea mensual `lealtad-redes-mensual` (día 1); noviembre ya cargado (93 filas, 37 partners, 16 nombres sin cruzar).
