//@ts-nocheck
// data.js — Toda la lógica de datos (Fase A2: módulo ES).
// Cada export se espeja a window por vendor.js para que los archivos aún
// clásicos de public/ lo sigan leyendo como global. Depende de STATE/KAM_COLORS
// (core/config.js), fmt*/escapeHTML/etc. (core/format.js, core/security.js),
// parseLocalDate (core/dates.js) y de `sb`/funciones de UI (showLoad, showBanner,
// renderRend, etc.) como identificador bare vía window — sin import explícito,
// porque el navegador resuelve nombres no ligados localmente contra el objeto
// global sea cual sea el tipo de script (módulo o clásico).

// hashColor/normCity/cityLabel → src/core/format.js (Fase A2, espejadas a window)

// Import explícito (no global bare): el caché se consulta al ARRANQUE, antes de
// que muchas cosas estén listas, y no vale la pena que dependa del espejado a
// window de vendor.js.
import { lecturaPartner } from "./shared/lecturaPartner";
import { snapshotLoad, snapshotSave, snapshotTouch, snapshotClear, snapshotDrop } from "./data/cache.js";
import { claveVersion, claveVersionTabla, reusarFilas, TABLA_DE_ESCALA } from "./shared/versionDatos";
import { perfMark, perfMeasure, perfNote } from "./shared/perf";
import { huellaDatos } from "./shared/huellaDatos";
import { t } from "./core/i18n";
import { upsertMetas } from "./shared/upsertMetas";
// Formulas de proyeccion: una sola definicion para todo el dashboard.
import { projectFlow, projectSnapshot, dropDuplicatePeriods } from "./domain/metrics.js";
import { sliceEscala, normEscala } from "./shared/escala.js";
import { evaluarFrescura } from "./shared/frescura.js";
import { LOAD_WINDOW, computeWindowStart, inicioVentanaSemanalCalendario, planVentanaSemanal } from "./shared/ventanaCarga.js";
import { SIN_KAM, normKamValor } from "./core/config.js";
import { mesCanonico, anioParaFilaMeta, limaYM } from "./domain/mesesMeta";
import { ErrorSubida, describirErrorSubida, etiquetaTipoSubida } from "./domain/erroresSubida";
import { filasComoObjetos } from "./workers/excelParse";
import { alCerrarSesion } from "./shared/sesion";
import { msgSinFilas } from "./domain/permisosUI";
import { mostrarEstadoCarga } from "./shell";
import { mostrarCargaInicial, marcarPasoInicial } from "./shared/cargaInicial";


// ── PARSER DE TAXIPARKS ─────────────────────────────────────────────────────
// La logica vive en domain/taxiparks.ts porque tambien corre en el SERVIDOR
// (Edge Function `ingest-taxiparks`). Aca solo se re-exporta y se le enchufa lo
// que es propio del navegador: el aviso de parseo a STATE.parseWarnings.
import {
  _txNorm, TX_COL_BY_NORM, TX_COUNT_COLS, txConsolidate, _clidStr, _fleetroomCols, parseTaxiparksWide, adaptarEsquema,
  toN as _toNPure, txExtract as _txExtractPure
} from "./domain/taxiparks.js";
export { _txNorm, TX_COL_BY_NORM, TX_COUNT_COLS, txConsolidate, _clidStr, _fleetroomCols, parseTaxiparksWide, adaptarEsquema };

function _warnParse(label) { if (STATE && STATE.parseWarnings) STATE.parseWarnings.add(label); }
export function toN(v, label)       { return _toNPure(v, label, _warnParse); }
export function txExtract(row, mc)  { return _txExtractPure(row, mc, _warnParse); }

// Aplica el mapeo de flotas (STATE.flotasMap) a un array de rows con `clid`.
//
// CONTRATO (importante):
// - La tabla `partners` (Configuracion) es la FUENTE DE VERDAD para nombre y KAM.
// - La tabla `flotas` solo se usa para:
//     1) Excluir CLIDs del dashboard (activo=false)
//     2) Fallback de nombre/KAM SOLO si el CLID no esta configurado en `partners`
// Si un CLID esta en partners, su nombre y KAM vienen de alli y `flotas` no
// los puede sobrescribir. Esto evita que el upload de un Excel de Flotas pise
// la configuracion manual del equipo.
export function applyFlotasOverride(rows) {
  const map = STATE && STATE.flotasMap;
  if (!map || !Object.keys(map).length) return rows;
  return rows.reduce((acc, r) => {
    const f = map[r.clid];
    if (f && f.activo === false) return acc;   // flota inactiva → excluir
    if (f) {
      // Nombre: solo fallback si el CLID NO esta en CLID_MAP (partners)
      const enPartners = !!(STATE.CLID_MAP && STATE.CLID_MAP[r.clid]);
      if (f.nombre_asignado && !enPartners) {
        if (!r._partnerOriginal) r._partnerOriginal = r.partner;
        r.partner = f.nombre_asignado;
      }
      // KAM: solo fallback si el CLID NO tiene KAM en KAM_MAP (partners)
      const kamConfig = (STATE.KAM_MAP && STATE.KAM_MAP[r.clid] || "").trim();
      if (f.kam && !kamConfig) r.kam = f.kam;
    }
    acc.push(r);
    return acc;
  }, []);
}

// escapeHTML / escapeJSAttr → src/core/security.js (Fase A2, espejadas a window por vendor.js)

// Full-precision number parser — never rounds internally.
// Maneja formato ES ("1.234,56") y US ("1,234.56"). Si solo hay un tipo
// de separador, decide por la cantidad de digitos despues del ultimo:
// exactamente 3 = separador de miles; 1-2 = decimal.
// Registra en STATE.parseWarnings cuando una celda no es numerica.

// fmt/fmt5/fmtK/fmtSmart/d2s/semCls/pColor/trendI → src/core/format.js (Fase A2)

// Badge HTML
export function bdg(c, p, cls = "mcard-badge") {
  // Tooltip: contexto del modo para que el usuario sepa contra que se compara
  const compLabel = STATE.curMode === "mensual" ? t("rend.cmp.mesAnterior")
                  : STATE.curMode === "diario"  ? t("rend.cmp.diaAnterior")
                  : t("rend.cmp.semAnterior");
  if (p === null || p === undefined)
    return `<span class="${cls} b-neu" title="${escapeHTML(t("bdg.sinPrevio"))}">N/A</span>`;
  // Actual sin dato (una tasa que el período no trae): sin esto daba "-100%".
  if (c === null || c === undefined)
    return `<span class="${cls} b-neu" title="${escapeHTML(t("bdg.sinDato"))}">N/A</span>`;
  if (p === 0)
    return c > 0 ? `<span class="${cls} b-pos" title="${escapeHTML(t("bdg.primero", { c: compLabel }))}">NEW</span>`
                 : `<span class="${cls} b-neu" title="${escapeHTML(t("bdg.sinMov"))}">--</span>`;
  const v = ((c - p) / p) * 100;
  const s = v >= 0 ? "+" : "";
  const a = v >= 0 ? "↑" : "↓";
  const tooltip = escapeHTML(t("bdg.tip", { a: fmt(c), c: compLabel, p: fmt(p), v: `${s}${v.toFixed(1)}` }));
  return `<span class="${cls} ${v >= 0 ? "b-pos" : "b-neg"}" title="${tooltip}">${a}${s}${v.toFixed(1)}%</span>`;
}

// Versión que respeta el modo: en diario no muestra comparativa (no aporta valor día-a-día).
// En semanal y mensual delega a bdg() para mostrar WoW / MoM.
export function bdgMode(c, p, cls = "mcard-badge") {
  if (STATE.curMode === "diario") return "";
  return bdg(c, p, cls);
}

// semCls/pColor/trendI → src/core/format.js · parseLocalDate → src/core/dates.js (Fase A2)

// Calcula días transcurridos y restantes del mes según el modo:
// - mensual: daysRemaining = 0 (mes ya cerrado)
// - semanal: lastDate = inicio de semana, fin = lastDate + 6 días
// - diario:  lastDate = el día exacto, no se suma nada
export function calcProjectionDays(lastDate) {
  if (!lastDate) return { daysElapsed: 28, daysRemaining: 0, daysInMonth: 30 };
  const start  = parseLocalDate(lastDate);   // inicio del periodo = mes de referencia
  const refEnd = parseLocalDate(lastDate);
  if (STATE.curMode === "semanal") {
    // Fin de la semana = inicio + 6 días
    refEnd.setDate(refEnd.getDate() + 6);
  }
  // daysInMonth SIEMPRE del mes del periodo (start), nunca de refEnd: en semanal la
  // semana puede cruzar al mes siguiente y refEnd caería en otro mes → daría los días
  // del mes equivocado e inflaba la proyección de la última semana (p.ej. la última
  // semana de feb cruza a marzo y proyectaba ×31/28 ≈ +10%).
  const daysInMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  let daysElapsed;
  if (STATE.curMode === "diario") {
    daysElapsed = refEnd.getDate();
  } else if (STATE.curMode === "mensual") {
    daysElapsed = daysInMonth;  // mes completo (mes cerrado)
  } else {
    // semanal: si la semana se pasa al mes siguiente, el mes ya está completo
    daysElapsed = (refEnd.getMonth() !== start.getMonth()) ? daysInMonth : refEnd.getDate();
  }
  const daysRemaining = Math.max(daysInMonth - daysElapsed, 0);
  return { daysElapsed, daysRemaining, daysInMonth };
}

// Proyeccion lineal por avance del mes: total acumulado escalado al mes completo
// (total * daysInMonth / daysElapsed). Devuelve `total` tal cual en mensual o si ya
// no quedan dias. Ver detalle en el cuerpo.
// Proyeccion de un FLUJO (N+R, horas) al cierre del mes, a partir de su serie
// por periodo. La formula vive en domain/metrics.projectFlow — aca solo se
// prepara la entrada (sumar la serie) y se aplica la unica regla propia de la
// app: en escala MENSUAL el periodo ya esta cerrado, no se proyecta.
//
// Este wrapper existe para que las ~10 llamadas historicas con firma de ARRAY
// sigan andando sin tocarlas, pero SIN una segunda implementacion de la
// formula: antes esta funcion y presentacion2.js calculaban lo mismo por
// separado y podian divergir.
export function projA(vals, daysElapsed, daysRemaining) {
  const total = (vals || []).reduce((s, x) => s + (x > 0 ? x : 0), 0);
  if (!total) return 0;
  if (STATE.curMode === "mensual") return total;
  return projectFlow(total, daysElapsed, daysRemaining);
}

// Proyección de un SNAPSHOT (Active Drivers): máx del rango × 1.4 — regla de
// negocio de Manuel, restaurada el 29-ago-2026 (historial y backtest en
// domain/metrics.ts: léase como POTENCIAL, no como pronóstico fino). Punto
// único para las ~9 llamadas del dashboard, para que Metas, el deck y el
// portal no puedan divergir.
//
// `lastDate` hoy NO se usa (el ×1.4 no depende del calendario) pero el
// plumbing se conserva en los call sites por si la regla vuelve a una basada
// en fechas. OJO: no agregar gate por escala — `curMode === "mensual"` NO
// significa "el período cerró" (se intentó y revirtió, ver git).
export function projAD(serie, lastDate) {
  // Redondeado: se proyectan CONDUCTORES; "2.768,57 conductores" resta seriedad.
  return Math.round(projectSnapshot(serie, _periodsLeft(lastDate)));
}

// Períodos del mes que aún no ocurrieron, en la unidad de la escala activa.
// Conveniencia para series como mapa fecha→valor (metas trabaja así): ordena
// por fecha y usa la ÚLTIMA como ancla del horizonte de proyección.
export function projADbyDate(map) {
  const keys = Object.keys(map || {}).sort();
  return projAD(keys.map(k => map[k]), keys[keys.length - 1]);
}

export function _periodsLeft(lastDate) {
  if (!lastDate) return 0;
  const { daysRemaining } = calcProjectionDays(lastDate);
  if (!daysRemaining) return 0;
  if (STATE.curMode === "diario") return daysRemaining;
  if (STATE.curMode === "mensual") return 0;   // calcProjectionDays ya da 0, cinturón
  return daysRemaining / 7;                    // semanal (puede ser fracción)
}

export function sumR(rows, fn) { return rows.reduce((s, r) => s + fn(r), 0); }

// Detects if a partner has strictly declined for N consecutive periods.
// Skips partners with gaps in their date sequence (missing weeks = no false positives).
// Soporta metric "nr" como suma de newPartner + newService + reactivated.
export function hasConsecutiveDecline(apdByPartner, partner) {
  const n      = STATE.declineThreshold || 3;
  const metric = STATE.declineMetric || "activeDrivers";
  const rows   = (apdByPartner.get(partner) || [])
    .sort((a, b) => a.date.localeCompare(b.date));
  if (rows.length < n) return false;
  const last = rows.slice(-n);
  // Gap check: all consecutive dates should be equidistant (same interval in ms)
  if (last.length >= 2) {
    const interval = new Date(last[1].date) - new Date(last[0].date);
    for (let i = 2; i < last.length; i++) {
      if ((new Date(last[i].date) - new Date(last[i - 1].date)) !== interval) return false;
    }
  }
  // Resolver el valor por metric (soporta "nr" como composite)
  const getVal = r => metric === "nr"
    ? (r.newPartner + r.newService + r.reactivated)
    : r[metric];
  for (let i = 1; i < last.length; i++) {
    if (getVal(last[i]) >= getVal(last[i - 1])) return false;
  }
  return true;
}

// ── REGISTRO DE METRICAS TAXIPARKS ────────────────────────────────────────────
// Fuente unica de verdad: nombre de metrica del export (normalizado) -> columna
// snake_case en BD. Las 7 core conservan su nombre historico (los graficos
// existentes siguen linkeados igual); las ~41 nuevas se agregaron en
// migrations/2026-06-02_taxiparks_kpis_y_conversion.sql.
//
// El match es EXACTO sobre el nombre normalizado (lower + solo [a-z0-9] + espacios)
// para evitar colisiones por substring (ej. "new drivers from partner" vs
// "new profiles from partner").
export function _snakeToCamel(s) { return s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()); }


// Columnas que se SUMAN al consolidar duplicados (clid|city|periodo). El resto
// (ratios/shares/promedios) se asignan: ultima ocurrencia con valor gana.

// Columnas NUEVAS (no-core) que viajan en memoria como camelCase (gmv, acceptanceRate, …).
export const TX_NEW_COLS = [
  "gmv", "new_drivers", "new_drivers_share", "new_from_partner_50t", "new_from_service_50t",
  "acceptance_rate", "completion_rate", "trips_per_hour", "money_per_hour", "avg_driver_rating",
  "avg_fare_after_surge", "bad_rated_trips_share", "fraud_trips_share", "driver_subsidies_by_gmv",
  "driver_support_requests_share", "active_cars", "branded_active_cars", "owned_fleet_active_cars",
  "owned_fleet_branded_active_cars", "internal_fleet_sh", "external_fleet_sh", "internal_fleet_sh_share",
  "internal_fleet_sh_per_active_car", "sh_per_active_car", "sh_per_active_driver", "supply_hours_share",
  "trips_share", "commission_share", "new_profiles", "new_profiles_partner", "new_profiles_partner_50t",
  "new_profiles_partner_reg1", "new_profiles_partner_reg10", "new_profiles_partner_reg50", "new_profiles_partner_reg100",
  "new_profiles_service", "new_profiles_service_50t", "new_profiles_service_reg1", "new_profiles_service_reg10",
  "new_profiles_service_reg50", "new_profiles_service_reg100"
];

// Mapea las columnas NUEVAS de una fila BD -> objeto camelCase (null si sin dato).
export function txRowExtra(r) {
  const out = {};
  for (const col of TX_NEW_COLS) {
    const v = r[col];
    out[_snakeToCamel(col)] = (v === null || v === undefined || v === "") ? null : +v;
  }
  return out;
}

// Extrae todas las metricas reconocidas de una fila para un periodo.
// mc: { metricLower -> excelColKey }. Devuelve { colSnake: valor }.

// Consolida `m` dentro de `target` (suma counts, ultima-con-valor gana en ratios).

// ── VENTANA DE CARGA (Fase A3: paginación por rango de fechas) ────────────────
// LOAD_WINDOW y computeWindowStart viven en shared/ventanaCarga.ts (puros, con
// tests contra el calendario); se re-exportan acá para no cambiar la API.
export { LOAD_WINDOW, computeWindowStart };

// Lista COMPLETA de períodos disponibles (RPC dashboard_dates). Alimenta los
// selectores Desde/Hasta del sidebar SIN depender de qué ventana de datos esté
// cargada — si dependiera, el usuario quedaría encerrado en la ventana inicial.
// Devuelve [] ante error (ej. la función aún no existe en un entorno viejo):
// el caller cae al comportamiento anterior (derivar las fechas de los datos).
export async function fetchAllPeriods(scale) {
  try {
    // fetch crudo (no sb.rpc) por el mismo motivo que _pgFetch: esto se dispara
    // en paralelo con _loadPerms() (auth.js, otro call site) justo al loguearse
    // — ambos pasando por sb.* competirían por el lock de sesión de supabase-js.
    const token = await _authToken();
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/dashboard_dates`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ scale })
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data || []).map(r => r.periodo).filter(Boolean).sort();
  } catch (_) { return []; }
}

// Última carga exitosa de la ingesta automática (RPC get_last_ingest_at,
// SECURITY DEFINER — expone SOLO ese timestamp, ingest_log en sí sigue
// admin-only). Fire-and-forget desde initApp(); nunca bloquea nada si falla.
export async function fetchAndRenderLastIngest() {
  try {
    const token = await _authToken();
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_last_ingest_at`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: "{}"
    });
    if (!res.ok) return;
    const iso = await res.json();
    if (!iso) return;
    STATE._lastIngestISO = iso;
  } catch (_) { /* indicador informativo, nunca debe tumbar el arranque */ }
  finally { renderFrescura(); }
}

// Frescura de los datos (encabezado de página). Responde DOS preguntas distintas, y esa distinción es el
// punto del indicador:
//
//   1. ¿Cuándo corrió la ingesta?  → el timestamp de ingest_log.
//   2. ¿HASTA CUÁNDO llegan los datos de la escala que estoy mirando?
//
// Antes solo mostraba (1), y (1) puede verse perfectamente sana mientras (2)
// está rota: en sep 2026 el badge decía "hace 3 días" —cierto, la tarea había
// corrido— con la escala DIARIA parada en el 31-ago. Quien presentaba en diario
// ese día mandaba datos de casi una semana atrás rotulados como del día.
//
// Por eso la advertencia es por ESCALA: la semanal estaba al día ese mismo día.
// Un badge global no puede expresar "una escala sí y la otra no".
//
// Se re-renderiza al cambiar de escala (switchMode) porque su respuesta cambia
// con la escala, aunque el dato de la ingesta sea el mismo.
export function renderFrescura() {
  const escala = normEscala(STATE.curMode);
  const f = evaluarFrescura(escala, STATE.allDates, new Date());

  const partes = [];
  if (STATE._lastIngestISO) {
    const min = Math.round((Date.now() - new Date(STATE._lastIngestISO).getTime()) / 60000);
    const label = min < 1    ? t("estado.justoAhora")
                : min < 60   ? t("estado.haceMin",   { n: min })
                : min < 1440 ? t("estado.haceHoras", { n: Math.round(min / 60) })
                :              t("estado.haceDias",  { n: Math.round(min / 1440) });
    partes.push(t("estado.bdActualizada", { t: label }));
  }
  if (f.ultimo) partes.push(t("estado.datosHasta", { p: f.ultimo }));

  if (f.atrasado) {
    // El texto dice CUÁNTOS períodos faltan, no "hace mucho": un número que se
    // puede contrastar con el calendario es accionable, "desactualizado" no.
    // (Sin "⚠": el encabezado pone el icono de alerta y el color ámbar.)
    partes.push(t(
      escala === "mensual" ? "estado.faltanMeses" : escala === "diario" ? "estado.faltanDias" : "estado.faltanSemanas",
      { n: f.faltan }
    ));
  }
  if (!partes.length) return;

  // Ola 5: la frescura vive en el encabezado de página (shell.ts), que la pinta
  // desde acá. Antes era el badge #dbLastUpdate del sidebar.
  STATE._frescuraUI = {
    text: partes.join(" · "),
    stale: !!f.atrasado,
    title: f.atrasado ? t("estado.frescuraDetalle", { e: f.esperado, d: f.diasDesdeCierre }) : ""
  };
  if (typeof schedulePageHeader === "function") schedulePageHeader();
}

// Ventana wall-clock para mensual/diario — a diferencia de semanal (que usa
// fetchAllPeriods + computeWindowStart porque los períodos pueden tener
// huecos), acá alcanza con "hoy menos N" ya que mes/día son continuos.
// LOAD_WINDOW.mensual/diario existían como config desde A3 pero nunca se
// aplicaban acá — loadMensualIfNeeded/loadDiarioIfNeeded traían la tabla
// ENTERA siempre (documentado como aceptable cuando mensual/diario eran
// datasets chicos de ~1.8k/~6.5k filas; diario ya creció a 11k+ y sigue
// creciendo ~180/semana, encontrado revisando una sesión real con el tab
// Diario tardando mucho más de lo esperado).
function _monthsAgoYYYYMM(n) {
  const d = new Date();
  d.setDate(1);   // evita overflow de mes al restar (ej. 31 de marzo - 1 mes)
  d.setMonth(d.getMonth() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function _daysAgoISO(n) {
  return new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
}

// Columnas realmente usadas por el parser de rendimiento (core + TX_NEW_COLS,
// ver txRowExtra) — de las ~55 que tiene la tabla, evita traer el resto por
// `select("*")`. Verificado 1x1 contra information_schema.columns real de las
// 3 tablas antes de aplicar (no por lectura de código): dateCol/newPartnerCol/
// newServiceCol varían por tabla (diario usa new_partner/new_service; semanal
// y mensual usan new_from_partner/new_from_service), Y `rendimiento_diario`
// **no tiene columnas `partner`/`kam`** (a diferencia de semanal/mensual) —
// pedirlas ahí tira 400 de PostgREST ("column does not exist"), por eso NO
// están en REND_CORE_COLS sino agregadas aparte solo donde existen.
const REND_CORE_COLS = [
  "clid", "city", "db_id", "fleetroom",
  "active_drivers", "reactivated", "supply_hours", "commission", "trips"
];
// -- COLUMNAS: lo que hace falta AL ARRANQUE vs lo que puede esperar ---------
//
// De las 41 columnas de KPIs taxiparks, solo 15 las lee alguna vista del
// arranque (Rendimiento, Metas y el portal del partner). Las otras 26 -entre
// ellas las 12 del funnel `new_profiles_*`- las usan unicamente Presentacion
// 2.0, Vista Partner, Calculadora y Data Raw, que YA son chunks lazy.
//
// Traerlas todas de entrada costaba 3.195 kB de JSON por sesion contra 1.403 kB
// (-56%, medido sobre la ventana real de 6 semanas). Ahora se piden recien
// cuando se abre una de esas pestanas, y se piden SOLO LAS QUE FALTAN + la
// clave, asi que quien las necesita no descarga nada dos veces.
//
// AL AGREGAR UNA COLUMNA NUEVA: si alguna vista del arranque la lee, va en
// TX_EAGER_COLS; si no, en TX_DEFERRED_COLS. Ponerla en la lista equivocada no
// rompe nada visible de inmediato (queda en null hasta que se dispara la carga
// diferida), asi que conviene verificarlo a conciencia -- ver CLAUDE.md.
export const TX_EAGER_COLS = ["gmv", "new_drivers", "trips_per_hour", "money_per_hour", "active_cars", "branded_active_cars", "owned_fleet_active_cars", "internal_fleet_sh", "external_fleet_sh"];
// Las 6 primeras salieron de EAGER en ago-2026 tras verificar caso por caso quién
// las lee: SOLO `_rendFleetAgg` (scorecard "Fleet · Calidad y Dependencia") y, en
// el caso de acceptance_rate, además `_metasFleetActuals`. Las dos son la línea
// FLEET, que no es la vista por defecto (esa es Combinado), así que viajaban en
// cada arranque para una pantalla que la mayoría de las sesiones no abre.
// Disparador: setRendLine("fleet") / setMetasLine("fleet") las esperan.
// NO subir acá las de TukTuk (active_cars, branded_active_cars): las usa
// `_rendTkKPIs`, y Combinado —la vista por defecto— entra por ese camino.
export const TX_DEFERRED_COLS = ["acceptance_rate", "completion_rate", "bad_rated_trips_share", "fraud_trips_share", "driver_subsidies_by_gmv", "driver_support_requests_share", "new_drivers_share", "new_from_partner_50t", "new_from_service_50t", "avg_driver_rating", "avg_fare_after_surge", "owned_fleet_branded_active_cars", "internal_fleet_sh_share", "internal_fleet_sh_per_active_car", "sh_per_active_car", "sh_per_active_driver", "supply_hours_share", "trips_share", "commission_share", "new_profiles", "new_profiles_partner", "new_profiles_partner_50t", "new_profiles_partner_reg1", "new_profiles_partner_reg10", "new_profiles_partner_reg50", "new_profiles_partner_reg100", "new_profiles_service", "new_profiles_service_50t", "new_profiles_service_reg1", "new_profiles_service_reg10", "new_profiles_service_reg50", "new_profiles_service_reg100"];

// Clave natural de una fila de rendimiento. Verificado contra la BD: (clid,
// city, fecha, db_id) es UNICA en la ventana de carga -- sin esa garantia el
// merge de las columnas diferidas asignaria valores a la fila equivocada.
function _rowKey(r) {
  return (r.clid || "") + "|||" + (r.city || "") + "|||" + (r.date || "") + "|||" + (r.db_id || "");
}

function _rendCols(dateCol, newPartnerCol, newServiceCol, extra = []) {
  return [...REND_CORE_COLS, dateCol, newPartnerCol, newServiceCol, ...extra, ...TX_EAGER_COLS].join(",");
}
export const REND_COLS_SEMANAL  = _rendCols("fecha", "new_from_partner", "new_from_service", ["partner", "kam"]);
export const REND_COLS_MENSUAL  = _rendCols("mes",   "new_from_partner", "new_from_service", ["partner", "kam"]);
export const REND_COLS_DIARIO   = _rendCols("date",  "new_partner",      "new_service");

// ── FETCH CRUDO A POSTGREST (bypass del lock de sesión de supabase-js) ───────
// sb.from(...) internamente pasa por GoTrueClient, que serializa con un lock
// TODAS las llamadas concurrentes que necesitan el access_token (pensado para
// no pisar un refresh de token en curso) — verificado en una sesión real:
// 6 páginas en paralelo vía sb.from() tardaban ~3.9s; las MISMAS 6 vía fetch()
// con el token ya resuelto, ~1.5-2.8s (la query en sí ejecuta en 46ms
// server-side). El token se cachea unos segundos para que un Promise.all de
// varias tablas solo pague el costo de auth.getSession() una vez.
// Cachea la PROMESA en curso, no solo el valor resuelto: si no se hiciera así,
// N llamadas simultáneas con la caché en frío (ej. las 7 tablas de
// loadFromSupabase disparadas juntas) verían todas _authTokenCache == null y
// cada una llamaría sb.auth.getSession() por su cuenta — reintroduciendo el
// mismo lock que este helper existe para evitar.
let _authTokenCache = null, _authTokenAt = 0, _authTokenInFlight = null;
async function _authToken() {
  const now = Date.now();
  if (_authTokenCache && now - _authTokenAt < 5000) return _authTokenCache;
  if (_authTokenInFlight) return _authTokenInFlight;
  _authTokenInFlight = (async () => {
    try {
      const { data: { session } } = await sb.auth.getSession();
      // Sin sesión válida (p.ej. el refresh del token falló: revocado o vencido)
      // NO se pide nada con la anon key: antes caía a ella y la carga seguía
      // como si nada. Con el arranque provisional (Ola 2, V1, ver auth.ts) esto
      // es lo que garantiza que ningún dato salga de la red sin un token vigente.
      if (!session || !session.access_token) {
        throw Object.assign(new Error(t("estado.sesionNoValida")), { sinSesion: true });
      }
      _authTokenCache = session.access_token;
      _authTokenAt = Date.now();
      return _authTokenCache;
    } finally {
      // SIEMPRE limpiar el in-flight, también si getSession() lanza (ej. el
      // AbortError del lock, ago 2026). Sin esto, la promesa RECHAZADA quedaba
      // cacheada para siempre y toda carga posterior fallaba hasta recargar.
      _authTokenInFlight = null;
    }
  })();
  return _authTokenInFlight;
}

// query = querystring completo incluyendo el "?" inicial (ej. "?select=*").
// extraHeaders para Range (paginación) u otros headers puntuales.
async function _pgFetch(table, query, extraHeaders = {}) {
  const token = await _authToken();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, ...extraHeaders }
  });
  if (!res.ok) throw new Error(t("datos.errHttpCargar", { s: res.status, tabla: table }));
  return res.json();
}

// Sentinel para distinguir "la tabla está vacía" de "la petición falló". Nació
// del bug real (sep-2026): metas/proyectos/seguimiento se pedían con
// `.catch(() => [])` — un timeout transitorio (compiten por conexión con las
// otras 6 peticiones de loadFromSupabase, justo lo más probable AL TOQUE de
// guardar metas, con la BD bajo más carga que de costumbre) vaciaba
// STATE.metasData en SILENCIO aunque el guardado en BD hubiera salido bien: el
// KAM guardaba, la Calculadora/Metas/Presentación se quedaban sin nada que
// mostrar, y parecía que el guardado no había servido. Ver
// _applyMetasProyectosSeguimiento, que usa este sentinel para NO pisar los
// datos buenos que ya había en memoria.
const _FETCH_FAILED = Symbol("fetchFailed");

// Un reintento antes de rendirse. CON ESPERA, NO AL INSTANTE: la causa más
// probable del fallo es contención (estas peticiones compiten entre sí dentro de
// la misma llamada, y el caso que destapó el bug es justo después de un upsert
// grande de metas). Reintentar en el mismo instante cae en el mismo pozo que
// acaba de fallar. Los 900ms son los mismos que ya usaba _conReintento en
// calculator.ts, que nació del mismo tipo de incidente.
//
// PROPAGA el error si el reintento también falla: es la variante para las tablas
// CRÍTICAS (partners/fleetrooms/flotas), donde un vacío falso no degrada la
// vista sino que la CORROMPE — ver el comentario de `pFleetrooms` en
// loadFromSupabase. El caller (loadFromSupabase) lo captura, avisa y no pinta.
async function _pgFetchCritico(table, query) {
  try { return await _pgFetch(table, query); }
  catch (e1) {
    await new Promise(r => setTimeout(r, 900));
    return await _pgFetch(table, query);
  }
}

// Variante para las tablas DIFERIDAS (metas/proyectos/seguimiento): mismo
// reintento, pero nunca lanza — devuelve el sentinel para que el caller conserve
// lo que ya tenía en memoria en vez de pisarlo con vacío. Acá sí tiene sentido
// seguir adelante: que no se refresquen las metas no ensucia ningún número de
// las otras vistas, solo las deja desactualizadas (y se avisa).
async function _pgFetchConReintento(table, query) {
  try { return await _pgFetchCritico(table, query); }
  catch (e) {
    if (!(e && e.sinSesion)) console.error(`Error al recargar ${table}:`, e);
    return _FETCH_FAILED;
  }
}

// ── REVALIDACIÓN CONDICIONAL (sep-2026, egress) ────────────────────────────
// Antes de re-descargar una tabla grande se pregunta si cambió: versión (RPC
// `data_version`, migrations/2026-09-24_data_version.sql) + conteo de filas de
// la misma consulta. Detalle y reglas en shared/versionDatos.ts. Las dos
// preguntas son "blandas": ante cualquier falla devuelven null y la carga sigue
// por el camino de siempre (descargar), nunca reutiliza sin poder confirmar.
//
// La versión tiene que leerse ANTES que los datos: si se leyera después y entre
// medio se confirmara una escritura, el snapshot quedaría con una versión que
// dice "incluye ese cambio" sin incluirlo, y la próxima apertura reutilizaría
// filas viejas. Por eso quien descarga dispara `_dataVersion()` primero y usa
// ESA respuesta al guardar.
let _dvNoDisponible = false;   // la RPC no existe (404): no volver a pedirla en la sesión
// Una sola lectura para las cargas que arrancan juntas (abrir Presentación pide
// columnas + mensual + conversión a la vez). Reusar una versión leída hace un
// instante sigue siendo "antes" de las descargas que vienen: es seguro.
let _dvMemo = null, _dvMemoAt = 0;
const _DV_MEMO_MS = 3000;
function _dataVersion() {
  const ahora = Date.now();
  if (_dvMemo && ahora - _dvMemoAt < _DV_MEMO_MS) return _dvMemo;
  _dvMemoAt = ahora;
  _dvMemo = _dataVersionRed();
  return _dvMemo;
}
// Tras una ESCRITURA propia la memoria no sirve: una versión leída antes de
// escribir no incluye esa escritura. Lo llaman los refrescos post-escritura.
function _dvOlvidar() { _dvMemo = null; _dvMemoAt = 0; }
async function _dataVersionRed() {
  if (_dvNoDisponible) return null;
  try {
    const token = await _authToken();
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/data_version`, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}"
    });
    // 404 = la migración todavía no está en este entorno (producción antes de
    // aplicarla): se comporta como antes, sin volver a preguntar en la sesión.
    if (res.status === 404) { _dvNoDisponible = true; return null; }
    if (!res.ok) return null;
    return await res.json();
  } catch (_) { return null; }
}

// Filas de `tabla` con `col >= desde` (sin cota si `desde` es null), vía HEAD
// count=exact: solo cabeceras, sin cuerpo. null ante cualquier falla.
async function _contarFilas(tablaPedida, col, desde) {
  try {
    const token = await _authToken();
    const { tabla, cols } = lecturaPartner(tablaPedida, col, STATE.userRole === "partner");
    const params = new URLSearchParams({ select: cols });
    if (desde) params.set(col, `gte.${desde}`);
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${tabla}?${params.toString()}`, {
      method: "HEAD",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, Prefer: "count=exact" }
    });
    if (!res.ok) return null;
    const n = Number((res.headers.get("content-range") || "").split("/")[1]);
    return Number.isFinite(n) ? n : null;
  } catch (_) { return null; }
}

// ── PAGINACIÓN PARALELA ───────────────────────────────────────────────────────
// Descarga todas las páginas de una tabla en paralelo (sin esperar página a
// página). `opts.gte` = { col, value } aplica un filtro de rango EN EL SERVIDOR
// (Fase A3) — antes siempre traía la tabla entera y se filtraba en el navegador.
// `opts.columns` (Fase A3, pendiente hasta ahora): proyección explícita en vez
// de `select("*")` — sin esto, rendimiento/mensual/diario traían las ~55
// columnas completas aunque el parser solo lee ~35-38 (REND_CORE_COLS +
// TX_NEW_COLS). Tablas chicas (partners, metas, flotas, conversion_pais) no
// pasan `columns` y siguen en `select("*")` — no vale la pena auditarlas 1x1.
// `opts.lt` = { col, value }: cota superior EXCLUSIVA (la usa el complemento de
// la ventana semanal, ver _fetchRendSemanal). Va con `append`, no `set`: sobre
// la misma columna que `gte` son dos parámetros repetidos, que PostgREST combina
// con AND (`fecha=gte.X&fecha=lt.Y`); `set` pisaría el primero.
// ── PÁGINAS ESPECULATIVAS (Ola 2, V5) ──────────────────────────────────────
// Antes, las páginas 1..N-1 esperaban al HEAD de conteo: un round-trip entero en
// serie para toda tabla de más de 1000 filas (diario siempre; semanal en
// producción, ~1.1k-1.4k filas en la ventana). Ahora se disparan JUNTO con la
// página 0 y el HEAD, estimando cuántas hay con el último conteo conocido de
// esa misma consulta. El HEAD sigue mandando: si se estimó de menos, se piden
// las que faltan; si se estimó de más, la página sobrante vuelve vacía (416 de
// PostgREST) y se descarta. Sin conteo previo (primera vez) = como antes.
// Solo son conteos de filas (nada de negocio); igual se borran en el logout.
export const PG_EST_LS_KEY = "yangoPgCount";
const _PG_EST_MAX_PAGINAS = 20;   // tope: una estimación rara no dispara una tormenta de requests
function _pgEstClave(table, cols, gte, lt) {
  return `${table}|${cols.length}|${(gte && gte.col) || ""}|${lt && lt.value ? 1 : 0}`;
}
function _pgEstLeer(k) {
  try { return +(JSON.parse(localStorage.getItem(PG_EST_LS_KEY) || "{}")[k]) || 0; } catch (_) { return 0; }
}
function _pgEstGuardar(k, n) {
  try {
    const m = JSON.parse(localStorage.getItem(PG_EST_LS_KEY) || "{}");
    if (m[k] === n) return;
    m[k] = n;
    localStorage.setItem(PG_EST_LS_KEY, JSON.stringify(m));
  } catch (_) { /* storage bloqueado: solo se pierde la estimación */ }
}
// Nunca rechaza: [] si la página no existe (416), null si falló por otra causa
// (el llamador la vuelve a pedir por el camino normal, que sí lanza).
async function _pgPaginaEspeculativa(table, query, desde, hasta) {
  try {
    const token = await _authToken();
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, Range: `${desde}-${hasta}` }
    });
    if (res.status === 416) return [];
    if (!res.ok) return null;
    return await res.json();
  } catch (_) { return null; }
}

export async function fetchAllPages(tablaPedida, orderCol, opts = {}) {
  const gte = opts.gte;
  const lt  = opts.lt;
  // Rol partner: rendimiento* se lee por las funciones portal_* (solo sus CLIDs,
  // sin columnas internas). Ver shared/lecturaPartner.ts.
  const { tabla: table, cols } = lecturaPartner(tablaPedida, opts.columns || "*", STATE.userRole === "partner");
  // Desempate por `id` (PK en las 4 tablas paginadas): con ORDER BY solo por la
  // fecha, las filas de la MISMA fecha no tienen orden garantizado entre dos
  // consultas, y paginar por Range/OFFSET puede repetir una fila en dos páginas
  // y saltarse otra — sobre todo con las páginas pedidas EN PARALELO (V5), donde
  // Postgres puede sincronizar los seq scans y devolver los empates en otro
  // orden. Con un orden total, cada fila cae en exactamente una página.
  const params = new URLSearchParams({ select: cols, order: `${orderCol}.asc,id.asc` });
  if (gte && gte.value) params.set(gte.col, `gte.${gte.value}`);
  if (lt && lt.value)   params.append(lt.col, `lt.${lt.value}`);
  const query = `?${params.toString()}`;

  const PAGE = 1000;
  const estClave = _pgEstClave(table, cols, gte, lt);

  // 1. Página 0 se DISPARA (no se espera todavía) + HEAD de conteo se espera
  // SOLO A ÉL. Bug encontrado en producción dos veces seguidas: la primera vez
  // fusionando el conteo DENTRO del GET de la página 0; la segunda, poniendo
  // el HEAD y la página 0 en el MISMO `Promise.all` — en ambos casos, `await`
  // no resuelve hasta que TERMINAN los dos, así que si la página 0 salía lenta
  // (~4.3s medido en vivo, dos veces), igual bloqueaba saber `count` y por lo
  // tanto disparar las páginas 1..N-1, quedando todo en cadena. El HEAD es
  // liviano (sin body): se espera SOLO a él (nunca a la página 0) para poder
  // calcular `pages` y disparar el resto cuanto antes — la página 0 sigue en
  // vuelo en paralelo desde el principio, se recién se espera al final junto
  // con las demás.
  const token = await _authToken();
  const firstPagePromise = _pgFetch(table, query, { Range: `0-${PAGE - 1}` });   // dispara YA, no se espera aún
  // Si la página 0 rechaza mientras se espera al HEAD, el rechazo queda
  // observado acá; el Promise.all de _fetchAllPagesWithCount lo vuelve a recibir.
  firstPagePromise.catch(() => {});
  // V5: páginas 1..k-1 especulativas, en el mismo instante que la 0 y el HEAD.
  const especulativas = new Map();
  const estPaginas = Math.min(_PG_EST_MAX_PAGINAS, Math.ceil(_pgEstLeer(estClave) / PAGE));
  for (let i = 1; i < estPaginas; i++) {
    especulativas.set(i, _pgPaginaEspeculativa(table, query, i * PAGE, (i + 1) * PAGE - 1));
  }
  const countRes = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
    method: "HEAD",
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, Prefer: "count=exact" }
  });
  if (!countRes.ok) {
    // BUG REAL (auditoría ago 2026): un 5xx/timeout transitorio SOLO en el HEAD
    // (la página 0 sí funcionó) truncaba el dataset a como máximo 1000 filas
    // en SILENCIO — con rendimiento semanal (~1.1k+ filas en ventana) o diario
    // (~5.5k) eso es una pérdida real de filas sin ningún aviso visible. Un
    // solo reintento antes de rendirse; si sigue fallando, lanzar (todos los
    // callers ya tienen try/catch con showBanner de error — mejor un error
    // visible que un total bajo sin explicación).
    const retryRes = await fetch(`${SUPABASE_URL}/rest/v1/${table}${query}`, {
      method: "HEAD",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, Prefer: "count=exact" }
    });
    if (!retryRes.ok) throw new Error(t("datos.errHttpContar", { s: retryRes.status, tabla: table }));
    return _fetchAllPagesWithCount(table, query, PAGE, retryRes, firstPagePromise, especulativas, estClave);
  }
  return _fetchAllPagesWithCount(table, query, PAGE, countRes, firstPagePromise, especulativas, estClave);
}

async function _fetchAllPagesWithCount(table, query, PAGE, countRes, firstPagePromise, especulativas = new Map(), estClave = null) {
  const range = countRes.headers.get("content-range") || "";
  const count = +(range.split("/")[1] || 0);
  if (estClave) _pgEstGuardar(estClave, count);
  if (!count) return [];

  const pages = Math.ceil(count / PAGE);
  if (pages <= 1) return await firstPagePromise;

  // Páginas 1..N-1: las que ya salieron especulativas se reutilizan (si alguna
  // falló, se vuelve a pedir por el camino normal, que sí lanza); las que no
  // se estimaron se disparan AHORA, apenas se supo `count`. La página 0 ya
  // estaba en vuelo: todas juntas en un solo Promise.all.
  const restReqs = Array.from({ length: pages - 1 }, (_, k) => {
    const i = k + 1;
    const normal = () => _pgFetch(table, query, { Range: `${i * PAGE}-${(i + 1) * PAGE - 1}` });
    const esp = especulativas.get(i);
    // Filas esperadas en esta página según el HEAD. Si la especulativa trajo
    // otra cantidad (la tabla cambió entre medio, o falló), se descarta y se
    // pide de nuevo: nunca se acepta una página incompleta en silencio.
    const esperadas = Math.min(PAGE, count - i * PAGE);
    return esp ? esp.then(r => (r == null || r.length !== esperadas ? normal() : r)) : normal();
  });
  const [firstPage, ...rest] = await Promise.all([firstPagePromise, ...restReqs]);
  const rows = firstPage.slice();
  for (const data of rest) if (data) rows.push(...data);
  return rows;
}

// ── FLEETROOM-AWARE PREDICATES (slicing por sub-flota) ────────────────────────
// Fuente de verdad por fila, en orden de precedencia:
//   1) Si el fleetroom (db_id) esta EN la tabla fleetrooms, manda su tagging
//      explicito (STATE.FLEETROOM_*), sea true o false.
//   2) Si la fila no tiene db_id (legacy) O su db_id NO esta en fleetrooms (aun
//      sin clasificar a nivel sub-flota), cae al flag por CLID/partner
//      (partners.is_fleet/is_tuktuk → CLID_IS_*). Asi un partner marcado Fleet o
//      TukTuk cuyo fleetroom no fue clasificado individualmente IGUAL cuenta
//      (bug: fleetrooms solo cubre ~23 de 270 db_id → los demas caian a false).
// _frHas: el db_id tiene una entrada EXPLICITA en el mapa del fleetroom.
export function _frHas(map, id) { return !!id && Object.prototype.hasOwnProperty.call(map || {}, id); }

// TRUE si la fila pertenece a una operacion TukTuk.
export function rowIsTuktuk(r) {
  if (_frHas(STATE.FLEETROOM_IS_TUKTUK, r.db_id)) return !!STATE.FLEETROOM_IS_TUKTUK[r.db_id];
  return !!(STATE.CLID_IS_TUKTUK || {})[r.clid];        // fleetroom desconocido o legacy → flag CLID
}

// Construye el slice + indices de una vertical (delivery/cargo), espejando lo
// que ya se hace a mano para tuktuk. Se llama en las TRES escalas: sin el
// sufijo correcto, el deck cae al slice semanal en silencio estando en mensual
// (bug real de jul 2026 con los datasets de linea).
//   vert: "delivery" | "cargo"   suf: "" | "Mensual" | "Diario"
export function _buildVerticalIdx(rowsFull, pred, vert, suf) {
  const slice = (rowsFull || []).filter(pred);
  const byCityDate = new Map();
  slice.forEach(r => {
    const k = `${r.city}|||${r.date}`;
    let a = byCityDate.get(k);
    if (!a) { a = []; byCityDate.set(k, a); }
    a.push(r);
  });
  STATE[`_${vert}${suf}ByCityDate`] = byCityDate;
  STATE[`_${vert}${suf}Partners`]   = [...new Set(slice.map(r => r.partner))].sort();
  STATE[`_${vert}${suf}Dates`]      = [...new Set(slice.map(r => r.date))].sort();
  return slice;
}

// TRUE si la fila debe EXCLUIRSE del calculo Taxi.
// = es tuktuk  O  delivery  O  cargo  O  exclude_from_taxi manual.
//
// Delivery/Cargo excluyen desde ago 2026: el proposito del flag es "extraer la
// data de esos fleetrooms para su seccion" (Manuel), asi que no pueden quedar
// contados dentro de Taxi — si no, la meta paraguas (Taxi+TukTuk) se compararia
// contra un actual que incluye verticales que no cubre, y la composicion por
// categoria del Scorecard contaria dos veces las mismas filas.
// El checkbox manual "Excluir Taxi" sigue existiendo para los casos que no son
// ninguna de las tres verticales.
export function rowExcludedFromTaxi(r) {
  const id = r.db_id;
  if (_frHas(STATE.FLEETROOM_IS_TUKTUK, id) || _frHas(STATE.FLEETROOM_EXCLUDE_TAXI, id)
      || _frHas(STATE.FLEETROOM_IS_DELIVERY, id) || _frHas(STATE.FLEETROOM_IS_CARGO, id)) {
    return !!(STATE.FLEETROOM_IS_TUKTUK || {})[id] || !!(STATE.FLEETROOM_EXCLUDE_TAXI || {})[id]
        || !!(STATE.FLEETROOM_IS_DELIVERY || {})[id] || !!(STATE.FLEETROOM_IS_CARGO || {})[id];
  }
  return !!(STATE.CLID_IS_TUKTUK || {})[r.clid];        // fleetroom desconocido o legacy → flag CLID
}

// Categoria (vertical) de una fila — PARTICION: cada fila cae en exactamente
// una. El orden importa: Cargo y Delivery mandan sobre TukTuk/Taxi porque son
// el marcado mas especifico. Lo usa el Scorecard del deck para descomponer el
// total sin doble conteo.
export function rowVertical(r) {
  if (rowIsCargo(r))    return "cargo";
  if (rowIsDelivery(r)) return "delivery";
  if (rowIsTuktuk(r))   return "tuktuk";
  return "taxi";
}

// TRUE si la fila pertenece a una sub-flota Fleet (para KPIs Fleet en present2).
export function rowIsFleet(r) {
  if (_frHas(STATE.FLEETROOM_IS_FLEET, r.db_id)) return !!STATE.FLEETROOM_IS_FLEET[r.db_id];
  return !!(STATE.CLID_IS_FLEET || {})[r.clid];         // fleetroom desconocido o legacy → flag CLID
}

// Anti-doble-conteo (no destructivo, load-time): si para una (clid,city,date)
// existe >=1 fila con db_id real, descarta la fila legacy agregada (db_id='')
// de esa misma clave. Evita sumar dos veces cuando un periodo se resubio con
// detalle por fleetroom sin borrar el agregado viejo. La fila legacy sigue en BD.
export function dropLegacyAggregateRows(rows) {
  const hasReal = new Set();
  for (const r of rows) {
    if (r.db_id) hasReal.add(`${r.clid}|||${r.city}|||${r.date}`);
  }
  if (!hasReal.size) return rows;                        // nada con detalle: no-op
  return rows.filter(r =>
    r.db_id || !hasReal.has(`${r.clid}|||${r.city}|||${r.date}`)
  );
}

// Procesa metas/proyectos/seguimiento (fetch en paralelo con las tablas
// críticas de loadFromSupabase, pero sin bloquear su render — ver comentario
// junto a `critical`/`deferred` ahí). Requiere CLID_MAP/KAM_MAP/flotasMap ya
// listos (el caller garantiza el orden — ver `deferred.then(...)`).
function _applyMetasProyectosSeguimiento(metas, proyectos, seguimiento, opts = {}) {
  let huboFallo = false;
  if (metas === _FETCH_FAILED) {
    huboFallo = true;   // conserva STATE.metasData tal cual estaba — ver _FETCH_FAILED
  } else {
    STATE.metasData = (metas || []).map(m => ({
      // `clid` NO se copiaba (bug encontrado en la auditoría de ago 2026): sin
      // él, el applyFlotasOverride de más abajo hacía `map[undefined]` y era un
      // NO-OP silencioso — las metas de flotas marcadas `activo=false` seguían
      // sumando al plan aunque su rendimiento SÍ estuviera excluido por ese mismo
      // override, dejando meta sin fact posible (hunde el % de cumplimiento).
      clid:    (m.clid || "").trim(),
      partner: STATE.CLID_MAP[m.clid] || m.partner,
      kam:     STATE.KAM_MAP[m.clid] || m.kam || "",
      city:    normCity(m.city),
      // Normalizar mes a UPPERCASE en cliente: la BD tiene mezcla de "mayo",
      // "Mayo", "MAYO" por uploads viejos. Sin esto, m.mes !== mesName falla
      // por casing y los %% de cumplimiento salen inflados/incompletos.
      mes:     (m.mes || "").trim().toUpperCase(),
      mYear:   m.mes_year != null ? +m.mes_year : null,
      mA:      +m.meta_active_drivers,
      mNR:     +m.meta_nr,
      mH:      +m.meta_supply_hours,
      // Fleet + TukTuk (nullable): NULL = el partner no tiene esa línea. Se
      // conserva null (no 0) para distinguir "sin meta" de "meta cero".
      mSHcar:  m.meta_sh_car      != null ? +m.meta_sh_car      : null,
      mAcc:    m.meta_acceptance  != null ? +m.meta_acceptance  : null,
      mUtil:   m.meta_utilization != null ? +m.meta_utilization : null,
      mtkAD:   m.meta_tk_ad       != null ? +m.meta_tk_ad       : null,
      mtkNR:   m.meta_tk_nr       != null ? +m.meta_tk_nr       : null,
      mtkCars: m.meta_tk_cars     != null ? +m.meta_tk_cars     : null,
      mtkSH:   m.meta_tk_sh       != null ? +m.meta_tk_sh       : null
    }));
    STATE.metasData = applyFlotasOverride(STATE.metasData);
  }
  if (proyectos === _FETCH_FAILED) huboFallo = true;
  else STATE.proyectosData = proyectos || [];
  if (seguimiento === _FETCH_FAILED) huboFallo = true;
  else STATE.seguimientoData = seguimiento || [];

  // Aviso visible en vez de silencio. Redacción NEUTRA a propósito: esta función
  // corre en TODA carga (arranque incluido), no solo después de guardar — dar
  // por hecho que hubo un guardado sería mentirle a quien solo abrió la app. El
  // caller que sí sabe que venía de guardar (calcSaveMetas y compañía) usa el
  // valor de retorno para decir la frase precisa de SU caso.
  if (huboFallo) {
    showBanner(false, t("datos.errRefrescoDiferido"));
  }

  // Re-render solo si el usuario ya está parado en un tab que depende de esto
  // y no se pintó en el dispatch inmediato de loadFromSupabase (porque estos
  // datos todavía no habían llegado).
  if (STATE.userRole !== "partner" && STATE.userRole !== "hub") {          // el portal no usa nada de esto
    if (STATE.curTab === "seguimiento" && typeof renderSeguimiento === "function")   renderSeguimiento();
    // Rendimiento también lee las metas (la barra de avance de sus tarjetas, vía
    // metas.metasResumenPais). Antes la vista se re-pintaba sola con un vigilante
    // local; la responsabilidad es de quien trae los datos. Solo si las metas
    // llegaron de verdad (un fallo conserva las anteriores: nada que re-pintar).
    if (opts.repintarRend !== false && metas !== _FETCH_FAILED &&
        STATE.curTab === "rend" && STATE.rawData.length && typeof renderRend === "function") renderRend();
  }
  return !huboFallo;                           // ← lo consume loadFromSupabase
}

// ── CACHÉ LOCAL: arranque instantáneo (stale-while-revalidate) ───────────────
// El cuello de botella del arranque no era el cliente sino los round-trips a
// Supabase. En vez de pelear con eso, se pinta primero con el último snapshot
// conocido (IndexedDB, ~200ms) y se refresca por detrás. La data fresca pisa la
// vista apenas llega. Ver data/cache.js para el detalle de privacidad/expiración.
let _paintedFromCache = false;

// Indicador discreto de "refrescando en segundo plano". NO es showLoad(): ese
// tapa la pantalla, y el punto de todo esto es que el usuario pueda trabajar
// mientras llega la data fresca.
// `snapAt` = timestamp del snapshot que se está mostrando. Con la expiración en
// 7 días (ver cache.js) el snapshot puede tener varios días, así que decir solo
// "Actualizando…" ya no alcanza: la antigüedad se muestra en el propio texto en
// cuanto pasa de medio día. Sin eso, alargar la expiración sería cambiar lentitud
// por el riesgo de que alguien lea números viejos creyéndolos de hoy.
function _setRefreshing(on, snapAt) {
  const el = document.getElementById("dataRefreshing");
  if (!el) return;
  el.style.display = on ? "" : "none";
  if (!on) return;
  const horas = snapAt ? (Date.now() - snapAt) / 3600000 : 0;
  el.textContent = horas >= 12
    ? (Math.round(horas / 24) >= 1 ? t("top.refreshingDias", { n: Math.round(horas / 24) }) : t("top.refreshingHoras", { n: Math.round(horas) }))
    : t("top.refreshing");
}

// Antigüedad del snapshot pintado, para que el indicador la muestre.
let _snapAt = 0;

// Huellas (shared/huellaDatos.ts) de lo que quedó pintado desde el caché: núcleo
// (partners/rendimiento semanal/fleetrooms/flotas/ventana), diferidas
// (metas/proyectos/seguimiento) y la escala alternativa. Si la red trae lo mismo,
// no se re-aplica ni se re-renderiza (Ola 2, V4). null = nada comparable.
let _snapFp = { core: null, def: null, alt: null };

// Escala guardada por el usuario (la que restoreFilters le pondría), si no es la
// semanal. Ola 2, V3: se pide desde el arranque en vez de pintar semanal de más.
function _escalaGuardada() {
  try {
    const m = JSON.parse(localStorage.getItem("yangoFilters") || "{}").mode;
    return m === "mensual" || m === "diario" ? m : null;
  } catch (_) { return null; }
}
function _marcarBotonesEscala(mode) {
  document.querySelectorAll('.mode-btn[data-act="switchMode"]').forEach(btn => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
}
function _datasetDeEscala(esc) {
  return esc === "mensual" ? STATE.rawDataMensual : esc === "diario" ? STATE.rawDataDiario : STATE._semanalData;
}
const _FLAG_ESCALA = { mensual: "_mensualLoaded", diario: "_diarioLoaded" };

// `alt` = escala guardada (mensual/diario) o null. `epoca` = la de la sesión que
// pidió la carga: si cambió mientras se leía IndexedDB (logout, o la sesión
// provisional no se pudo validar — ver auth.ts), no se pinta nada.
// `pSnap`: la lectura del snapshot núcleo ya disparada por loadFromSupabase (la
// comparte con la revalidación condicional de la semanal).
async function _hydrateFromCache(alt, epoca, pSnap) {
  let snap = null, snapAlt = null;
  try {
    [snap, snapAlt] = await Promise.all([pSnap || snapshotLoad(), alt ? snapshotLoad(alt) : null]);
  } catch (e) { snap = null; }
  if ((STATE._authEpoch || 0) !== epoca) return false;
  if (!snap || !snap.rend || !snap.rend.length) return false;
  try {
    if (!STATE._allPeriods) STATE._allPeriods = {};
    if (snap.periodos && snap.periodos.length) STATE._allPeriods.semanal = snap.periodos;
    STATE._loadedFrom = snap.winStart;
    _applyCoreData(snap.partners, snap.rend, snap.frooms, snap.flotas, { resetLine: true });
    // V3: la escala guardada también desde el caché, con los mapas del núcleo
    // recién aplicado. Sin su snapshot, la vista queda en "Cargando…" (guard de
    // escala, shared/escalaLista.ts) hasta que llegue de la red — nunca muestra
    // números semanales bajo el rótulo de la otra escala.
    const altRows = alt && snapAlt && Array.isArray(snapAlt.rows) && snapAlt.rows.length ? snapAlt.rows : null;
    if (altRows) {
      _applyEscalaRows(alt, altRows);
      if (STATE.curMode === alt) STATE.rawData = _datasetDeEscala(alt);
    }
    _indexCoreData();
    // Metas/proyectos/seguimiento del snapshot ANTES del render: así Rendimiento
    // se pinta una sola vez, ya con la barra de avance contra la meta (sin
    // repintarRend: el render de abajo es el que lo pinta). Metas y Seguimiento
    // se pintan dentro de _applyMetasProyectosSeguimiento, como antes.
    _applyMetasProyectosSeguimiento(snap.metas, snap.proyectos, snap.seguimiento, { repintarRend: false });
    _renderActiveTabAfterLoad();
    if (altRows && typeof renderFrescura === "function") renderFrescura();
    perfMark("paint:cache");
    _snapAt = altRows ? Math.min(snap.at || 0, snapAlt.at || 0) : (snap.at || 0);
    _snapFp = {
      core: (snap.fp && snap.fp.core) || null,
      def:  (snap.fp && snap.fp.def)  || null,
      alt:  altRows ? (snapAlt.fp || null) : null
    };
    return true;
  } catch (e) {
    // Snapshot incompatible con el pipeline actual (ej. se agregó una columna
    // sin subir SCHEMA_V). Se descarta y se sigue por red: nunca dejar la app
    // a medio pintar con datos que no se pudieron procesar.
    if (typeof DEBUG !== "undefined" && DEBUG) console.warn("Caché descartado:", e);
    snapshotClear();
    _snapFp = { core: null, def: null, alt: null };
    return false;
  }
}

// ── RENDIMIENTO SEMANAL: ventana por calendario + reconciliación con la RPC ──
// Antes: `await fetchAllPeriods` → computeWindowStart → recién ahí el fetch de
// rendimiento. La RPC (~116 ms + round-trip Lima→us-east) iba EN SERIE delante
// de la tabla más pesada del arranque. Ahora el fetch sale en el acto con un
// inicio estimado por calendario (con holgura) y la RPC corre en paralelo; al
// llegar, planVentanaSemanal decide si recortar lo que sobró o pedir lo que
// faltó. En memoria queda EXACTAMENTE lo que dejaba el camino anterior cuando
// la RPC responde, y lo mismo que antes (tabla entera) cuando falla. Detalle y
// tests del invariante en shared/ventanaCarga.ts.
//
// Devuelve { rows, periodos, loadedFrom } — `loadedFrom` es lo que va a
// STATE._loadedFrom y al snapshot (desde dónde hay datos DE VERDAD).
async function _fetchRendSemanal(pPeriodos, from) {
  const traer = (desde, hasta) => fetchAllPages("rendimiento", "fecha", {
    gte: desde ? { col: "fecha", value: desde } : null,
    lt:  hasta ? { col: "fecha", value: hasta } : null,
    columns: REND_COLS_SEMANAL
  });

  // Ventana ensanchada a pedido (ensureRangeLoaded): no es el camino del
  // arranque, así que se conserva tal cual el flujo anterior (RPC → ventana).
  // computeWindowStart con un `from` que no está en la lista cae a la tabla
  // entera, algo que el calendario no puede anticipar.
  if (from) {
    const periodos = await pPeriodos;
    const winStart = computeWindowStart(periodos, "semanal", from);
    return { rows: await traer(winStart, null), periodos, loadedFrom: winStart };
  }

  const inicioCal = inicioVentanaSemanalCalendario(new Date());
  const pVentana = traer(inicioCal, null);
  // El complemento se decide y se dispara APENAS llega la RPC, sin esperar a
  // que termine la ventana principal: en el caso raro en que haga falta, corre
  // en paralelo con ella en vez de encadenarse detrás.
  const pComplemento = pPeriodos.then(periodos => {
    const plan = planVentanaSemanal(inicioCal, periodos);
    const c = plan.complemento;
    return c ? traer(c.desde, c.hasta).then(rows => ({ plan, rows }))
             : { plan, rows: [] };
  });
  // Las tres promesas quedan observadas por este Promise.all en el mismo tick
  // en que se crean (no hay ningún await antes): si pVentana o el complemento
  // rechazan, el rechazo tiene handler y llega al catch de loadFromSupabase.
  const [periodos, ventana, { plan, rows: extra }] = await Promise.all([pPeriodos, pVentana, pComplemento]);
  const desde = plan.recortarDesde;
  let rows = desde ? ventana.filter(r => r.fecha >= desde) : ventana;
  // El complemento es todo < inicioCal y la ventana todo >= inicioCal: van
  // concatenados en ese orden y el resultado sigue ordenado por fecha asc.
  if (extra.length) rows = extra.concat(rows);
  return { rows, periodos, loadedFrom: plan.loadedFrom };
}

// Revalidación condicional de la semanal (sep-2026, egress): con un snapshot que
// trae su clave de versión, primero se pregunta si la tabla cambió (versión +
// conteo, en paralelo con la RPC de períodos) y, si no, se reutilizan sus filas
// recortadas a la ventana de hoy — el mismo conjunto que devolvería la consulta.
// Sin snapshot, sin clave o ante cualquier duda: _fetchRendSemanal, como antes.
async function _rendSemanalCondicional(pPeriodos, pSnap, pDv, rol) {
  const snap = await pSnap;
  const verSnap = snap && snap.ver && typeof snap.ver === "object" ? snap.ver.semanal : null;
  if (!verSnap || !Array.isArray(snap.rend) || !snap.rend.length) return _fetchRendSemanal(pPeriodos, null);
  const desdeSnap = snap.winStart || null;
  const [dv, periodos, n] = await Promise.all([pDv, pPeriodos, _contarFilas("rendimiento", "fecha", desdeSnap)]);
  const plan = planVentanaSemanal(inicioVentanaSemanalCalendario(new Date()), periodos);
  const ver = claveVersion(dv, "semanal", rol);
  const rows = reusarFilas({ rows: snap.rend, ver: verSnap, desde: desdeSnap }, ver, plan.loadedFrom, "fecha", n);
  perfNote("reuso:semanal", { reutilizado: !!rows, conteo: n, filas: snap.rend.length, igualVer: ver === verSnap });
  if (rows) return { rows, periodos, loadedFrom: plan.loadedFrom, reutilizado: true };
  return _fetchRendSemanal(pPeriodos, null);
}

// ── LOAD FROM SUPABASE ────────────────────────────────────────────────────────
// Devuelve TRUE si la carga quedó completa, FALSE si algo no se pudo refrescar
// (ver _FETCH_FAILED). Quien llama después de ESCRIBIR algo (calcSaveMetas,
// seguimiento) tiene que mirar este valor antes de cantar victoria: el guardado
// puede haber salido perfecto y el refresco de la pantalla no, y pintar un
// banner verde ahí deja al usuario mirando una pantalla sin sus datos y sin
// ninguna explicación — que es exactamente el bug que reportó Manuel.
export async function loadFromSupabase(opts = {}) {
  let refrescoCompleto = true;
  // Época de la sesión (auth.ts la incrementa al limpiar el estado): si cambia
  // mientras esta carga está en vuelo — logout, o una sesión provisional que el
  // refresh del token no pudo validar (Ola 2, V1) — no se aplica, no se pinta y
  // no se guarda nada de lo que llegue.
  const epoca = STATE._authEpoch || 0;
  const vigente = () => (STATE._authEpoch || 0) === epoca;
  // El caché solo aplica al arranque limpio. Un re-load tras un upload o un
  // ensanche de ventana (opts.from) DEBE ir a la red sí o sí — mostrarle a
  // alguien el snapshot viejo justo después de subir un Excel sería el peor
  // momento posible para hacerlo.
  _paintedFromCache = false;
  // OJO con el check: STATE.rawDataFull arranca como [] (truthy), así que hay
  // que mirar .length — un `!STATE.rawDataFull` a secas nunca sería true y el
  // caché quedaría muerto en silencio.
  const arranque = opts.useCache !== false && !opts.from && !(STATE.rawDataFull || []).length;

  // V3 (Ola 2): escala guardada. Se fija ANTES de pintar nada: así el pipeline
  // arma directamente esa escala, restoreFilters no dispara un switchMode (que
  // recién la pedía cuando terminaba el núcleo: un round-trip más en serie) y no
  // se renderiza la semanal de más.
  const alt = arranque ? _escalaGuardada() : null;
  if (alt) { STATE.curMode = alt; _marcarBotonesEscala(alt); }
  let resolverAlt = null;
  if (alt) {
    // Durante el arranque, quien pida esta escala (precarga en idle, switchMode,
    // invalidarDerivados) espera a esta revalidación en vez de descargarla de nuevo.
    _scaleInflight[alt] = new Promise(r => { resolverAlt = r; });
  }

  try {
    // ── Ventana de carga (Fase A3) ─────────────────────────────────────────
    // Antes se traía la tabla ENTERA (crece ~180 filas/semana, sin techo) y se
    // filtraba en el navegador. Ahora se trae una VENTANA de períodos: por
    // defecto estimada desde el calendario y reconciliada con la RPC de
    // períodos cuando llega (ver _fetchRendSemanal). `opts.from` permite pedir
    // explícitamente una ventana más vieja (lo usa ensureRangeLoaded cuando el
    // usuario elige un "Desde" fuera de lo cargado).
    if (!STATE._allPeriods) STATE._allPeriods = {};

    // Versión de los datos: la PRIMERA request (ver _dataVersion) — se guarda
    // con el snapshot y decide si la semanal/escala guardada se reutilizan.
    // Fuera del arranque (re-load tras una escritura) no se reusa una lectura
    // reciente: podría ser de antes de esa escritura.
    if (!arranque) _dvOlvidar();
    const rol = STATE.userRole || null;
    const pDv = _dataVersion();
    const pSnap = arranque ? snapshotLoad() : null;

    // V2 (Ola 2): TODA la red sale ANTES de hidratar el caché. Antes se esperaba
    // a leer IndexedDB + aplicar + renderizar el snapshot y recién ahí se
    // disparaban los requests: ese tiempo de CPU se sumaba en serie al primer
    // round-trip. Ahora corren en paralelo (los requests igual esperan al token
    // vigente, ver _authToken).
    //
    // partners / fleetrooms / flotas NO dependen de la ventana de fechas, así que
    // se disparan JUNTO con la RPC de períodos en vez de esperarla. Antes el
    // `await fetchAllPeriods` las bloqueaba: ~116ms de RPC + el round-trip a
    // us-east, pagados en serie por tres requests que no los necesitaban.
    // fleetrooms/flotas son CRÍTICAS aunque parezcan accesorias: definen el
    // tagging por sub-flota (TukTuk/Fleet/Delivery/Cargo) y los overrides de
    // nombre/KAM/activo. Tenían `.catch(() => [])` por un motivo que ya no
    // aplica ("por si la tabla todavía no existe", de cuando eran nuevas), y ese
    // catch convertía un fallo pasajero en números MAL con banner verde —
    // medido en local forzando un 503: el tagging pasa de 24 fleetrooms a 0, el
    // slice Fleet de 21 a 84 filas y el de TukTuk de 28 a 7, y la app igual
    // decía "Datos cargados". Peor que el bug de metas: ahí faltaban datos a la
    // vista, acá los números quedan mal y parecen legítimos.
    //
    // Un rol SIN permiso sobre estas tablas NO necesita el catch: RLS devuelve
    // 200 con `[]` (verificado con el rol partner contra el stack local), no un
    // error. O sea que el catch solo tapaba fallos reales (5xx/red).
    //
    // Ahora: reintento y, si falla, se propaga al catch de abajo → banner de
    // error y NO se aplica nada, que en un re-load deja intacto el tagging bueno
    // que ya estaba en memoria. Mejor no pintar que pintar mal.
    const pPartners   = _pgFetch("partners", "?select=*");
    const pFleetrooms = _pgFetchCritico("fleetrooms", "?select=*");
    const pFlotas     = _pgFetchCritico("flotas", "?select=*");

    // La RPC de períodos (dashboard_dates) YA NO bloquea a `rendimiento`: corre
    // en paralelo y solo se la espera para reconciliar la ventana (y para
    // STATE._allPeriods, que alimenta los selectores de fecha). Se asigna a
    // STATE en cuanto llega, igual que antes. fetchAllPeriods nunca rechaza
    // (devuelve [] ante error), así que esta promesa no puede quedar como
    // rechazo sin handler.
    const pPeriodos = fetchAllPeriods("semanal").then(p => {
      if (p.length && vigente()) STATE._allPeriods.semanal = p;
      return p;
    });

    // `opts.from` (NO localStorage) es la única forma de pedir una ventana más
    // vieja que el default — la usa needsWiderRange()/applyFilters() cuando el
    // usuario elige un "Desde" fuera de lo cargado DENTRO de la sesión actual.
    //
    // Antes también se leía `yangoFilters.dateFrom` de localStorage acá (
    // "recordar el rango entre sesiones") — bug real encontrado en producción:
    // ese valor queda guardado PARA SIEMPRE (saveFilters() lo pisa en cada
    // interacción), así que una sola vez que alguien mirara un rango viejo
    // dejaba la cuenta pidiendo la tabla ENTERA en cada login futuro,
    // anulando en silencio la ventana de LOAD_WINDOW.semanal — exactamente la
    // razón por la que la carga inicial seguía lenta pese a reducir la
    // ventana por defecto a 6 semanas. Ahora cada login SIEMPRE arranca con el
    // default; ensanchar el rango es una acción explícita de la sesión actual,
    // no algo que se herede silenciosamente de la anterior.
    // Arranque con caché: revalidación condicional (puede no descargar nada).
    // Re-load tras una escritura o un ensanche de ventana: siempre a la red.
    const pRend = arranque ? _rendSemanalCondicional(pPeriodos, pSnap, pDv, rol)
                           : _fetchRendSemanal(pPeriodos, opts.from);

    // 1. Partners + Rendimiento semanal (ventaneado) + fleetrooms + flotas EN
    // PARALELO — son las únicas 4 tablas que Rendimiento (el tab por defecto al
    // loguear) necesita para renderizar. metas/proyectos/seguimiento NO las usa
    // ninguna vista salvo su propio tab (Metas/Seguimiento) — antes estaban en
    // el MISMO Promise.all, así que un `await` sobre las 7 esperaba a la más
    // lenta de TODAS antes de poder pintar Rendimiento, aunque no le hiciera
    // falta ese dato. Encontrado revisando una sesión real: con la API bajo
    // carga, 6-7 requests concurrentes compiten por la misma capacidad del
    // proyecto (max_connections=60, tier free) y se enlentecen entre sí — menos
    // requests en el grupo crítico = esas 4 responden antes. metas/proyectos/
    // seguimiento se piden en paralelo IGUAL (no se demoran para después) pero
    // sin bloquear el render de Rendimiento; si el usuario ya está en Metas o
    // Seguimiento cuando resuelvan, se re-renderiza esa vista.
    const critical = Promise.all([
      pPartners,
      pRend,
      pFleetrooms,
      pFlotas
    ]);
    // OJO: `deferred` solo junta las respuestas crudas, NO las procesa acá — el
    // procesamiento (más abajo) necesita CLID_MAP/flotasMap ya construidos. Si
    // se procesara al resolver, correría sin importar si `critical` ya terminó
    // — condición de carrera real si metas/proyectos/seguimiento resuelven más
    // rápido que partners/rendimiento. `_pgFetchConReintento` nunca rechaza.
    const deferred = Promise.all([
      _pgFetchConReintento("metas", "?select=*"),
      _pgFetchConReintento("proyectos", "?select=*&order=semana.desc"),
      _pgFetchConReintento("seguimiento", "?select=*&order=partner.asc,sort_order.asc,start_date.asc")
    ]);
    // V3: la escala guardada, en paralelo con todo lo anterior.
    const pAlt = alt ? _obtenerEscala(alt, pDv) : null;
    // Entre crear estas promesas y esperarlas hay un `await` (la hidratación
    // del caché): si una rechaza en ese hueco, sin esto quedaría como rechazo
    // sin handler. El `await` de más abajo recibe el error igual.
    critical.catch(() => {});
    if (pAlt) pAlt.catch(() => {});

    if (arranque) {
      _paintedFromCache = await _hydrateFromCache(alt, epoca, pSnap);
      if (!vigente()) return false;
    }
    if (_paintedFromCache) _setRefreshing(true, _snapAt);
    else {
      // Sin caché que pintar: pantalla de carga con los pasos REALES (3-oct-2026).
      // Cada grupo de pedidos tilda su paso al resolver, en el orden en que
      // lleguen; los rechazos los maneja el await de abajo.
      mostrarCargaInicial();
      const tildar = (p, paso) => p.then(() => marcarPasoInicial(paso), () => {});
      tildar(Promise.race([pPartners, pFleetrooms, pFlotas, pRend]), "conexion");
      tildar(Promise.all([pPartners, pFleetrooms, pFlotas]), "maestros");
      tildar(pRend, "rendimiento");
    }

    const [partners, rendSem, frooms, flotas] = await critical;
    if (!vigente()) return false;
    const { rows: rend, periodos: periodosSem, loadedFrom: winStart } = rendSem;
    STATE._loadedFrom = winStart;   // desde dónde hay datos en memoria DE VERDAD
    perfMark("net:critical");

    // V4: ¿la red trajo exactamente lo que ya está pintado desde el caché?
    // (huella de las filas completas de las 4 tablas + la ventana: incluye el
    // tagging, que cambia números sin cambiar ninguna fila de rendimiento.)
    const fpCore = perfMeasure("huella", () => huellaDatos([partners, rend, frooms, flotas, periodosSem, winStart]));
    const coreIgual = _paintedFromCache && !!_snapFp.core && _snapFp.core === fpCore;
    perfNote("huella", { cache: _snapFp.core, red: fpCore, alt: alt || null });

    // V3: la escala guardada se aplica junto con el núcleo (usa sus mapas).
    let altRows = null, altError = null, altRes = null;
    if (pAlt) {
      try { altRes = await pAlt; altRows = altRes.rows; } catch (e) { altError = e; }
      if (!vigente()) return false;
    }
    const fpAlt = altRows ? huellaDatos([altRows]) : null;
    const altIgual = coreIgual && !!altRows && !!_snapFp.alt && _snapFp.alt === fpAlt;

    // "Datos cargados · hh:mm": lo arma shell.ts, que además lo re-traduce al
    // cambiar de idioma (antes quedaba en el idioma en que se cargó).
    const bannerOk = () => mostrarEstadoCarga(STATE.parseWarnings.size);
    if (coreIgual && (!alt || altIgual)) {
      // Nada cambió: lo que está en pantalla ES lo que hay en la base. Se evita
      // el segundo render completo (y el parpadeo de las gráficas).
      perfMark("render2:skipped");
      bannerOk();
    } else {
      perfMeasure("render2", () => {
        if (!coreIgual) _applyCoreData(partners, rend, frooms, flotas, { resetLine: !_paintedFromCache });
        if (altRows && !altIgual) _applyEscalaRows(alt, altRows);
        // Solo si el usuario sigue en esa escala: pudo cambiarla (switchMode)
        // mientras la red estaba en vuelo, y ahí manda su elección.
        if (alt && STATE.curMode === alt) {
          if (altRows) STATE.rawData = _datasetDeEscala(alt);
          else if (!STATE[_FLAG_ESCALA[alt]]) {
            // La escala guardada no llegó y tampoco hay caché de ella: se muestra
            // la semanal (con el error a la vista, abajo) en vez de dejar la
            // pantalla en "Cargando…" para siempre.
            STATE.curMode = "semanal";
            _marcarBotonesEscala("semanal");
            STATE.rawData = STATE._semanalData;
          }
        }
        _indexCoreData();
        bannerOk();
        marcarPasoInicial("armando");
        _renderActiveTabAfterLoad();
      });
      if (alt && typeof renderFrescura === "function") renderFrescura();
    }
    perfMark("net:applied");
    // La vista ya está pintada: se quita la pantalla de carga YA. Antes seguía
    // tapando el tablero hasta que llegaban metas/proyectos/seguimiento y la
    // versión de los datos (el `finally` de abajo), que Desempeño no espera.
    showLoad(false);
    if (altError) {
      // Sin la escala fresca: la próxima llamada (precarga/switchMode) reintenta.
      STATE[_FLAG_ESCALA[alt]] = false;
      refrescoCompleto = false;
      showBanner(false, t(alt === "mensual" ? "datos.errCargarMensual" : "datos.errCargarDiario") + altError.message);
    }

    // metas/proyectos/seguimiento: se pidieron en paralelo desde el arranque de
    // la función (`deferred`, ver comentario junto a `critical`) sin bloquear el
    // render de arriba. Se esperan y procesan ACÁ (no fire-and-forget) para que
    // cualquier caller que haga `await loadFromSupabase()` (ej. metas.js tras
    // borrar un mes, seguimiento.js/calculator.js tras guardar) siga viendo
    // STATE.metasData/proyectosData/seguimientoData ya refrescados al volver,
    // igual que antes — el ÚNICO cambio real es que Rendimiento ya no espera a
    // estas 3 tablas para poder pintarse.
    const [metas, proyectos, seguimiento] = await deferred;
    if (!vigente()) return false;
    const falloDiferidas = [metas, proyectos, seguimiento].includes(_FETCH_FAILED);
    const fpDef = falloDiferidas ? null : huellaDatos([metas, proyectos, seguimiento]);
    // Si el núcleo cambió hay que re-procesarlas igual: se mapean con CLID_MAP/
    // KAM_MAP, que salen de `partners`.
    const defIgual = coreIgual && !!fpDef && _snapFp.def === fpDef;
    if (!defIgual && !_applyMetasProyectosSeguimiento(metas, proyectos, seguimiento)) refrescoCompleto = false;

    // Guardar el snapshot para el próximo arranque (ver _hydrateFromCache).
    // Fire-and-forget a propósito: si IndexedDB falla o está lleno, la app
    // funciona igual — el caché es una optimización, nunca una dependencia.
    // Si metas/proyectos/seguimiento falló (ver _FETCH_FAILED arriba), NO se
    // persiste nada: un snapshot con esa tabla vacía "de mentira" corrompería
    // también el PRÓXIMO arranque instantáneo (_hydrateFromCache pinta desde
    // acá, no desde la red) — mejor perder el arranque rápido de una vez que
    // encadenar el bug a la siguiente sesión.
    // V4: si nada cambió no se reescriben los MB del snapshot, solo se renueva
    // su fecha de verificación.
    // `ver`: la clave de versión leída ANTES de estos datos (pDv, ver
    // _dataVersion). null si la RPC no está: ese snapshot nunca se reutiliza.
    const verSem = claveVersion(await pDv, "semanal", rol);
    if (!vigente()) return false;
    if (!falloDiferidas) {
      if (coreIgual && defIgual) snapshotTouch("core", { ver: { semanal: verSem } });
      else snapshotSave({
        periodos: periodosSem, winStart,
        partners, rend, frooms, flotas, metas, proyectos, seguimiento,
        fp: { core: fpCore, def: fpDef },
        ver: { semanal: verSem }
      });
    }
    if (alt && altRes) _guardarEscalaCache(alt, altRes, altIgual);

  } catch (err) {
    if (!vigente()) return false;
    refrescoCompleto = false;
    // Sin sesión válida la pantalla la decide auth.ts (login): un banner de
    // error acá solo parpadearía encima, justo antes de que se oculte la app.
    if (err && err.sinSesion) return false;
    showBanner(false, t("datos.errCargar") + err.message);
    console.error(err);
  } finally {
    if (alt) { _scaleInflight[alt] = null; resolverAlt(); }
    showLoad(false);
    _setRefreshing(false);
  }
  return refrescoCompleto;
}

// Construye TODO el STATE derivado a partir de las 4 respuestas crudas del
// grupo crítico. Extraído de loadFromSupabase para poder aplicar exactamente el
// mismo pipeline dos veces: una desde el caché local (arranque instantáneo) y
// otra desde la red (datos frescos). Que sea EL MISMO código en ambos caminos
// es el punto — dos pipelines paralelos serían dos oportunidades de divergir.
function _applyCoreData(partners, rend, frooms, flotas, opts = {}) {
    // Filas nuevas -> el merge de columnas diferidas hay que rehacerlo.
    resetFullRendColumns();
    if (partners && partners.length) {
      STATE.CLID_MAP = {};
      STATE.KAM_MAP  = {};
      STATE.CLID_IS_FLEET  = {};
      STATE.CLID_IS_TUKTUK = {};
      partners.forEach(r => {
        // Trim defensivo: si la BD tiene "Manuel " con espacio, se normaliza al cargar
        // (evita KAMs duplicados visualmente identicos pero distintos por whitespace)
        const clidT    = (r.clid    || "").trim();
        const partnerT = (r.partner || "").trim();
        const kamT     = normKamValor(r.kam);
        STATE.CLID_MAP[clidT] = partnerT;
        STATE.KAM_MAP[clidT]  = kamT;
        STATE.CLID_IS_FLEET[clidT]  = r.is_fleet === true;
        STATE.CLID_IS_TUKTUK[clidT] = r.is_tuktuk === true;
        if (kamT && !KAM_COLORS[kamT]) KAM_COLORS[kamT] = hashColor(kamT);
      });
      rebuildKAMPartners();
    }
    // Invalidar caches que dependen de KAM_MAP/CLID_MAP tras un CRUD
    STATE._partnerKAM = null;

    // Fleetrooms: tagging por sub-flota (keyed by db_id). Ya resuelto en el
    // Promise.all de arriba. Un `[]` que llega acá es un vacío LEGÍTIMO (tabla
    // sin filas, o rol sin permiso → RLS devuelve 200 []), así que vaciar los
    // mapas es lo correcto: un fallo de red ya no llega hasta acá, se propaga
    // antes (ver _pgFetchCritico).
    // Debe procesarse ANTES de construir rawData (usa FLEETROOM_NAME) y antes de
    // los filtros de slicing (rowIsTuktuk/rowExcludedFromTaxi).
    STATE.FLEETROOM_IS_TUKTUK    = {};
    STATE.FLEETROOM_IS_FLEET     = {};
    STATE.FLEETROOM_EXCLUDE_TAXI = {};
    STATE.FLEETROOM_IS_DELIVERY  = {};
    STATE.FLEETROOM_IS_CARGO     = {};
    STATE.FLEETROOM_NAME         = {};
    (frooms || []).forEach(f => {
      const id = (f.db_id || "").trim();
      if (!id) return;
      STATE.FLEETROOM_IS_TUKTUK[id]    = f.is_tuktuk === true;
      STATE.FLEETROOM_IS_FLEET[id]     = f.is_fleet === true;
      STATE.FLEETROOM_EXCLUDE_TAXI[id] = f.exclude_from_taxi === true;
      STATE.FLEETROOM_IS_DELIVERY[id]  = f.is_delivery === true;
      STATE.FLEETROOM_IS_CARGO[id]     = f.is_cargo === true;
      STATE.FLEETROOM_NAME[id]         = (f.name || "").trim();
    });

    STATE.rawData = (rend || []).map(r => ({
      clid:          (r.clid || "").trim(),
      // Nombre efectivo: Configuracion (partners) gana, sino el que vino de la BD
      partner:       STATE.CLID_MAP[(r.clid || "").trim()] || r.partner,
      // Nombre original del Excel: lo que esta en la BD (siempre lo crudo del upload)
      _partnerExcel: r.partner || "",
      kam:           STATE.KAM_MAP[(r.clid || "").trim()] || r.kam || "",
      city:          normCity(r.city),
      date:          r.fecha,
      // Fleetroom (sub-flota): db_id estable + nombre (tagging table gana sobre
      // el crudo del Excel). '' en filas legacy sin desglose.
      db_id:         (r.db_id || "").trim(),
      fleetroom:     STATE.FLEETROOM_NAME[(r.db_id || "").trim()] || r.fleetroom || "",
      activeDrivers: +r.active_drivers,
      newPartner:    +r.new_from_partner,
      newService:    +r.new_from_service,
      reactivated:   +r.reactivated,
      supplyHours:   +r.supply_hours,
      commission:    +r.commission,
      trips:         +r.trips,
      ...txRowExtra(r)
    }));

    // 3. Rendimiento mensual → carga diferida (ver loadMensualIfNeeded)

    // 4/5. Metas/Proyectos/Seguimiento: no bloquean este bloque (ver `deferred`
    // más arriba) — se procesan en _applyMetasProyectosSeguimiento() más abajo,
    // una vez que CLID_MAP/flotasMap están listos.

    // 5b. Flotas — ya resuelto arriba.
    // STATE.flotasMap[clid] = { nombre_asignado, kam, ciudad, activo, nombre_original }
    // Si existe, se aplica override: el partner del rendimiento se reemplaza por
    // nombre_asignado, y el KAM tambien si la flota lo define.
    STATE.flotasMap = {};
    (flotas || []).forEach(f => {
      const clidT = (f.clid || "").trim();
      if (!clidT) return;
      STATE.flotasMap[clidT] = {
        nombre_asignado: (f.nombre_asignado || "").trim(),
        nombre_original: (f.nombre_original || "").trim(),
        kam:             (f.kam || "").trim(),
        ciudad:          normCity(f.ciudad),
        activo:          f.activo !== false
      };
    });

    // Aplicar override de flotas a rawData (semanal)
    STATE.rawData = applyFlotasOverride(STATE.rawData);
    // Reconstruir KAM_PARTNERS para que el sidebar refleje override de flotas
    // (el primer rebuild que corrio dentro del bloque de partners no tenia
    // flotasMap todavia).
    rebuildKAMPartners();

    // Anti-doble-conteo: descartar la fila legacy agregada (db_id='') de una
    // (clid,city,date) si ya existe detalle por fleetroom. Antes de rawDataFull.
    STATE.rawData = dropLegacyAggregateRows(STATE.rawData);
    // Anti-doble-conteo (2): un PERIODO ENTERO cargado dos veces bajo dos fechas
    // distintas. Caso real ago 2026 en la tabla semanal (3 martes que eran copia
    // exacta del lunes siguiente) — los flujos se sumaban dos veces y el deck
    // mostraba N+R al 178% de la meta. Ver dropDuplicatePeriods.
    STATE.rawData = dropDuplicatePeriods(STATE.rawData);

    // 6. Guardar copia completa
    STATE.rawDataFull = [...STATE.rawData];

    // Slice TukTuk: se separa de rawDataFull ANTES de excluir tuktuk/exclude_from_taxi
    // (más abajo), para no perder esas filas. Incluye fleetrooms marcados is_tuktuk
    // (por db_id) o, para filas legacy sin db_id, CLIDs is_tuktuk. Estos se
    // EXCLUYEN del resto del dashboard (solo se ven en Presentación 2.0, TukTuk).
    STATE.rawDataTuktuk = STATE.rawDataFull.filter(r => rowIsTuktuk(r));
    STATE._tuktukByCityDate = new Map();
    STATE.rawDataTuktuk.forEach(r => {
      const k = `${r.city}|||${r.date}`;
      let a = STATE._tuktukByCityDate.get(k);
      if (!a) { a = []; STATE._tuktukByCityDate.set(k, a); }
      a.push(r);
    });
    STATE._tuktukPartners = [...new Set(STATE.rawDataTuktuk.map(r => r.partner))].sort();
    STATE._tuktukDates    = [...new Set(STATE.rawDataTuktuk.map(r => r.date))].sort();

    // Slices Delivery/Cargo (ago 2026): mismo criterio que TukTuk — se separan
    // de rawDataFull ANTES de la exclusión, para no perder las filas. Los
    // consume el Scorecard del deck.
    STATE.rawDataDelivery = _buildVerticalIdx(STATE.rawDataFull, rowIsDelivery, "delivery", "");
    STATE.rawDataCargo    = _buildVerticalIdx(STATE.rawDataFull, rowIsCargo,    "cargo",    "");

    // Excluir del dataset Taxi los fleetrooms tuktuk o exclude_from_taxi (o,
    // legacy, CLIDs is_tuktuk). No contaminan otras pestañas.
    STATE.rawData = STATE.rawData.filter(r => !rowExcludedFromTaxi(r));
    // Referencia fija al dataset semanal filtrado (C6: elimina backup lazy _rawDataSemanal)
    STATE._semanalData = STATE.rawData;
    // Slice Fleet semanal (Fase 2): Fleet ⊂ Agregador (sus autos SÍ hacen Taxi, no se
    // excluyen), así que se filtra del agregador ya deduplicado con rowIsFleet. Lo usa
    // el selector de línea de Rendimiento; NUNCA se re-fetchea (sin doble conteo).
    STATE.rawDataFleet = STATE.rawData.filter(r => rowIsFleet(r));
    // Solo en la PRIMERA aplicación: si el refresco de fondo reseteara el
    // selector, le cambiaría la vista bajo los pies a alguien que ya eligió
    // Fleet o TukTuk mientras la data fresca estaba en vuelo.
    if (opts.resetLine !== false) {
      STATE.rendLine  = "comb";   // carga fresca → vista base Combinado (Taxi+TukTuk)
    }

    // BUG REAL (ago 2026, reportado como "cambio de escala y los datos no
    // cambian"): este pipeline llega SIEMPRE con el dataset SEMANAL. Con el
    // arranque por caché, el usuario puede cambiar a mensual/diario mientras
    // la revalidación de red sigue en vuelo; al resolver, esto pisaba
    // STATE.rawData con semanal, _indexCoreData reindexaba sobre semanal y el
    // tab activo se re-renderizaba con la escala EQUIVOCADA — la UI decía
    // "Mensual" mostrando números semanales. El semanal fresco ya quedó en
    // _semanalData para cuando vuelva; acá se respeta la escala elegida.
    if (STATE.curMode === "mensual" && (STATE.rawDataMensual || []).length) {
      STATE.rawData = STATE.rawDataMensual;
    } else if (STATE.curMode === "diario" && (STATE.rawDataDiario || []).length) {
      STATE.rawData = STATE.rawDataDiario;
    }
}

// Índices secundarios + sidebar. Separado de _applyCoreData porque es el paso
// caro (recorre rawData entero) y de _renderActiveTabAfterLoad porque el render
// depende del tab activo, que puede cambiar entre el pintado de caché y el de red.
function _indexCoreData() {
    STATE.parseWarnings.clear();
    updateIndexes();          // construye indices secundarios sobre rawData
    // popSidebarUI > restoreFilters > onKAMChange dispararia un render aqui;
    // suprimimos para hacer un render unico ordenado abajo.
    STATE._suppressRestoreRender = true;
    if (typeof popSidebarUI === "function") popSidebarUI();
    STATE._suppressRestoreRender = false;
}

// Mismo conjunto que _NEED_FULL_COLS de app.ts. present2 FALTABA: si la data
// fresca llegaba con el KAM parado en Presentacion, el deck se pintaba con las
// columnas diferidas en null (embudo y benchmark en "—") o directamente no se
// re-pintaba y seguia mostrando el snapshot del cache.
const _NEED_FULL_COLS_LOAD = new Set(["rawdata", "calculator", "present2"]);
// Pestañas que leen la escala MENSUAL sea cual sea la escala activa (la
// Calculadora reparte sobre el último mes; Presentación arma los criterios
// TukTuk con rawDataMensualTuktuk). Sin la precarga en idle, se piden acá.
// Mismo conjunto que _NEED_MENSUAL de app.ts.
export const _NEED_MENSUAL_LOAD = new Set(["calculator", "present2"]);

export async function _renderActiveTabAfterLoad() {
    // Render solo el tab activo (mismo patron que applyFilters/switchMode).
    // Antes se llamaba renderRend()+renderMetas() incondicional: trabajo
    // desperdiciado si el usuario estaba en otro tab al terminar el upload,
    // y race condition con applyFilters() debounced. Los tabs que dependen de
    // metas/proyectos/seguimiento (Metas/Seguimiento) NO se disparan
    // acá — esos datos todavía pueden estar en vuelo (`deferred`), se renderizan
    // en _applyMetasProyectosSeguimiento() apenas lleguen.
    if (STATE.rawData.length) {
      // BUG REAL (auditoría ago 2026): esta función re-renderizaba
      // calculator/rawdata (y antes la Vista Partner) directo, sin pasar por switchTab (que
      // es quien awaitea ensureFullRendColumns). Si el caché pintaba con las
      // columnas diferidas ya mergeadas y LUEGO llegaba la data fresca de red
      // (resetFullRendColumns las vuelve a poner en null porque son objetos
      // nuevos), este render corría sobre filas con esas columnas en null —
      // KPIs/funnel en "—" en silencio hasta que el usuario cambiara de tab
      // y volviera. Mismo await que switchTab, solo para el tab activo.
      if (_NEED_FULL_COLS_LOAD.has(STATE.curTab) && typeof ensureFullRendColumns === "function") {
        try { await ensureFullRendColumns(); } catch (e) { /* nunca bloquear el render */ }
      }
      if (_NEED_MENSUAL_LOAD.has(STATE.curTab) && STATE.userRole !== "partner" && STATE.userRole !== "hub") {
        try { await loadMensualIfNeeded(true); } catch (e) { /* nunca bloquear el render */ }
      }
      // Partner externo: su unica vista es el portal (Track C2).
      if ((STATE.userRole === "partner" || STATE.userRole === "hub") && typeof renderPartnerPortal === "function") {
        renderPartnerPortal();
      } else {
      if (STATE.curTab === "rend")                                        renderRend();
      if (STATE.curTab === "calculator"  && typeof renderCalculator === "function")  renderCalculator();
      if (STATE.curTab === "rawdata"     && typeof renderRawData === "function")     renderRawData();
      // present2 NO estaba: con el caché pintando primero y la red revalidando
      // por detrás (stale-while-revalidate), el KAM parado en Presentación se
      // quedaba con los números del snapshot viejo y nada se lo decía. Es el
      // deck que se le manda al partner.
      if (STATE.curTab === "present2"    && typeof renderPresent2 === "function")   renderPresent2();
      }
    }
}

// ── CARGA DIFERIDA DE LAS COLUMNAS PESADAS ──────────────────────────────────
// Trae las 26 columnas que el arranque NO pidió (ver TX_DEFERRED_COLS) y las
// fusiona sobre las filas YA cargadas. La llaman las pestañas que las usan
// (switchTab), una vez por escala y por sesión.
//
// POR QUÉ EL MERGE ES SEGURO Y BARATO: todas las vistas comparten las MISMAS
// referencias de fila — rawDataFull es una copia superficial de rawData, y
// rawDataTuktuk/rawDataFleet/_semanalData son `filter()` sobre esos mismos
// objetos. Mutar la fila una vez se propaga a todos los slices sin recorrerlos.
//
// EL FLAG GUARDA LA PROMESA EN VUELO, NO UN BOOLEANO. Con la precarga en idle
// (app.ts) esto pasa a ser obligatorio: si el usuario abre Presentación 2.0
// mientras la precarga está a mitad del fetch, un booleano ya marcado haría que
// el `await` de switchTab volviera EN EL ACTO y la pantalla se pintara con las
// columnas todavía en null — guiones y gráficas vacías, sin ningún error. Con la
// promesa, el segundo llamador espera al primero en vez de adelantarse.
const _colsFull = { semanal: null, mensual: null, diario: null };

// `modeOverride` lo usa la precarga en idle: quiere completar las columnas de la
// escala mensual mientras el usuario sigue parado en la semanal, así que no puede
// leer STATE.curMode.
export function ensureFullRendColumns(modeOverride) {
  const mode = modeOverride || STATE.curMode || "semanal";
  if (_colsFull[mode]) return _colsFull[mode];
  const rows = mode === "mensual" ? STATE.rawDataMensualFull
             : mode === "diario"  ? STATE.rawDataDiarioFull
             : STATE.rawDataFull;
  // Sin filas no hay nada que fusionar Y NO SE CACHEA: la precarga en idle puede
  // adelantarse a que la escala esté cargada; si esto quedara marcado, la pestaña
  // que sí las necesita nunca las pediría.
  if (!rows || !rows.length) return Promise.resolve();
  // getSelf() para que el catch de abajo pueda distinguir "sigo siendo la
  // promesa vigente" de "ya me reemplazaron" — ver el comentario ahí.
  let p;
  p = _fetchFullRendColumns(mode, rows, () => p);
  _colsFull[mode] = p;
  return p;
}

async function _fetchFullRendColumns(mode, rows, getSelf) {
  const dateCol = mode === "mensual" ? "mes" : mode === "diario" ? "date" : "fecha";
  const tabla   = mode === "mensual" ? "rendimiento_mensual"
                : mode === "diario"  ? "rendimiento_diario" : "rendimiento";
  // Solo la clave + lo que falta: quien abre estas pestañas NO re-descarga las
  // columnas que ya tiene.
  const cols = ["clid", "city", "db_id", dateCol, ...TX_DEFERRED_COLS].join(",");
  // La versión, ANTES de cualquier descarga (ver _dataVersion).
  const pDv = _dataVersion();

  try {
    // El "desde" se deriva de las filas YA cargadas, no de recalcular la ventana:
    // _daysAgoISO/_monthsAgoYYYYMM dependen de la fecha de hoy y, si la sesión
    // cruza la medianoche, devolverían un rango distinto al que se cargó → algunas
    // filas quedarían sin su complemento, en silencio.
    let desde = null;
    for (const r of rows) if (r.date && (desde === null || r.date < desde)) desde = r.date;
    // Un reintento con espera antes de rendirse, igual que _pgFetchCritico: un
    // fallo acá no rompe la vista pero SÍ deforma números (ver el catch abajo),
    // así que conviene gastar un segundo en no llegar a ese estado.
    const traer = async () => {
      try {
        return await fetchAllPages(tabla, dateCol, { gte: desde ? { col: dateCol, value: desde } : null, columns: cols });
      } catch (e1) {
        await new Promise(r => setTimeout(r, 900));
        return await fetchAllPages(tabla, dateCol, { gte: desde ? { col: dateCol, value: desde } : null, columns: cols });
      }
    };
    const fusionar = extra => {
      const byKey = new Map();
      (extra || []).forEach(e => {
        byKey.set(
          (String(e.clid || "").trim()) + "|||" + normCity(e.city) + "|||" +
          (e[dateCol] || "") + "|||" + (String(e.db_id || "").trim()),
          e
        );
      });
      let n = 0;
      rows.forEach(r => {
        const e = byKey.get(_rowKey(r));
        if (!e) return;
        for (const col of TX_DEFERRED_COLS) {
          const v = e[col];
          r[_snakeToCamel(col)] = (v === null || v === undefined || v === "") ? null : +v;
        }
        n++;
      });
      return n;
    };

    // CACHÉ (sep-2026, egress): las mismas columnas de la misma VERSIÓN de la
    // tabla (ver shared/versionDatos.ts) no se vuelven a bajar. Se exige además
    // que el snapshot cubra la ventana (`desde`), que se haya pedido con la MISMA
    // lista de columnas (una columna nueva en TX_DEFERRED_COLS quedaría en null) y
    // que TODAS las filas cargadas encuentren su complemento; si no, a la red.
    const colsClave = TX_DEFERRED_COLS.join(",");
    const rol = STATE.userRole || null;
    const parte = "cols-" + mode;
    let aplicadas = 0, reutilizado = false, ver = null;
    const snap = await snapshotLoad(parte);
    if (snap && snap.ver && snap.cols === colsClave && Array.isArray(snap.rows) && snap.rows.length) {
      ver = claveVersion(await pDv, mode, rol);
      const cubre = !snap.desde || (!!desde && snap.desde <= desde);
      if (ver && ver === snap.ver && cubre) {
        aplicadas = fusionar(snap.rows);
        reutilizado = aplicadas === rows.length;
      }
    }
    perfNote("reuso:" + parte, { reutilizado, aplicadas, filas: rows.length });
    if (reutilizado) {
      snapshotTouch(parte, { ver });
    } else {
      const extra = await traer();
      aplicadas = fusionar(extra);
      if (ver === null) ver = claveVersion(await pDv, mode, rol);
      snapshotSave({ rows: extra || [], ver, desde, cols: colsClave }, parte);
    }
    if (DEBUG) console.log(`[cols] ${mode}: ${aplicadas}/${rows.length} filas completadas`);
  } catch (err) {
    // Si falla, se deja reintentar (la próxima llamada rehace el fetch) y NO se
    // bloquea el render: la vista base (AD, trips, horas) es válida sin estas
    // columnas, así que tumbar la pantalla entera sería desproporcionado.
    //
    // PERO SÍ SE AVISA. El comentario que estaba acá decía que las vistas
    // "muestran —, pero nada se rompe", y eso NO es cierto en general: `fmt()`
    // hace `(n || 0)`, así que un null se pinta como 0. Peor todavía en los
    // promedios ponderados del bloque Fleet del deck y de Vista Partner, donde
    // el numerador suma `(tasa || 0) * trips` contra un denominador que cuenta
    // TODOS los trips: sin estas columnas la aceptación no sale "—", sale 0% —
    // un número que parece real. Con DEBUG=false (producción) no quedaba ni
    // rastro en consola. El aviso existe sobre todo por el deck: exportar un PDF
    // para el partner en ese estado manda tasas deformadas.
    //
    // OJO: solo limpiar si `_colsFull[mode]` sigue siendo ESTA promesa. Si entre
    // que arrancó este fetch y que falló hubo un resetFullRendColumns() + un
    // ensureFullRendColumns() nuevo (refresh de fondo + cambio de tab), este
    // catch viejo anularía la promesa NUEVA en vuelo — un tercer caller
    // lanzaría un fetch duplicado en paralelo. Inofensivo en los datos (merge
    // keyed e idempotente) pero red duplicada.
    if (_colsFull[mode] === getSelf()) _colsFull[mode] = null;
    // Sin sesión válida la pantalla pasa al login (auth.ts): nada que avisar acá.
    if (err && err.sinSesion) return;
    console.error("ensureFullRendColumns falló:", err);
    showBanner(false, t("datos.errColumnasDiferidas"));
  }
}

// Un upload o un cambio de ventana reemplaza las filas: el merge anterior ya no
// aplica sobre los objetos nuevos.
export function resetFullRendColumns() {
  _colsFull.semanal = _colsFull.mensual = _colsFull.diario = null;
}

// ¿El "Desde" que pide el usuario está fuera de la ventana cargada? (Fase A3)
// Solo aplica a semanal: mensual y diario ya tienen su propio lazy load y son
// datasets chicos (1.8k y 6.5k filas) que se traen completos.
export function needsWiderRange(from) {
  return !!(from && STATE.curMode === "semanal"
            && STATE._loadedFrom && from < STATE._loadedFrom);
}

// ── ESCALAS ALTERNATIVAS: fetch crudo + caché (Ola 2, V3) ───────────────────
// El fetch y la aplicación están separados para que el arranque pueda pedir la
// escala guardada (mensual/diaria) EN PARALELO con el núcleo y aplicarla recién
// cuando los mapas del núcleo están listos, y para pintarla desde el caché con
// el mismo pipeline.
const _ESCALAS_ALT = {
  mensual: { tabla: "rendimiento_mensual", col: "mes",  cols: () => REND_COLS_MENSUAL, desde: () => _monthsAgoYYYYMM(LOAD_WINDOW.mensual) },
  diario:  { tabla: "rendimiento_diario",  col: "date", cols: () => REND_COLS_DIARIO,  desde: () => _daysAgoISO(LOAD_WINDOW.diario) }
};
function _fetchEscalaRaw(esc, desde = _ESCALAS_ALT[esc].desde()) {
  const c = _ESCALAS_ALT[esc];
  return fetchAllPages(c.tabla, c.col, { columns: c.cols(), gte: { col: c.col, value: desde } });
}

// Descarga CONDICIONAL genérica (ver shared/versionDatos.ts): las filas de
// `tabla` con `col >= desde`, reutilizando las del snapshot `parte` si la versión
// y el conteo coinciden. `pDv` = la versión ya pedida por quien llama, ANTES de
// cualquier descarga; `verDe(dv)` arma la clave; `traer()` es la descarga normal.
// Devuelve { rows, ver, desde, reutilizado, recortado }.
async function _descargaCondicional({ parte, tabla, col, desde, pDv, verDe, traer }) {
  const snap = await snapshotLoad(parte);
  if (snap && snap.ver && Array.isArray(snap.rows) && snap.rows.length) {
    const desdeSnap = snap.desde || null;
    const [dv, n] = await Promise.all([pDv, _contarFilas(tabla, col, desdeSnap)]);
    const ver = verDe(dv);
    const rows = reusarFilas({ rows: snap.rows, ver: snap.ver, desde: desdeSnap }, ver, desde, col, n);
    perfNote("reuso:" + parte, { reutilizado: !!rows, conteo: n, filas: snap.rows.length, igualVer: ver === snap.ver });
    if (rows) return { rows, ver, desde, reutilizado: true, recortado: rows.length !== snap.rows.length };
    return { rows: await traer(), ver, desde, reutilizado: false };
  }
  const rows = await traer();
  return { rows, ver: verDe(await pDv), desde, reutilizado: false };
}

// Filas crudas de la escala (mensual/diario), reutilizando las del caché si no
// cambiaron.
function _obtenerEscala(esc, pDv) {
  const c = _ESCALAS_ALT[esc];
  const desde = c.desde();
  const rol = STATE.userRole || null;
  return _descargaCondicional({
    parte: esc, tabla: c.tabla, col: c.col, desde, pDv,
    verDe: dv => claveVersion(dv, esc, rol),
    traer: () => _fetchEscalaRaw(esc, desde)
  });
}
function _applyEscalaRows(esc, rows) {
  if (esc === "mensual") _applyMensualRows(rows);
  else _applyDiarioRows(rows);
}
// Se guardan las filas CRUDAS: al pintarlas desde el caché pasan por el mismo
// _applyEscalaRows con los mapas del núcleo vigente (nombre/KAM/tagging), así
// que no quedan atadas a los mapas con los que se descargaron — por eso un
// cambio de KAM o de tagging NO obliga a re-descargarlas.
// `res` = lo que devolvió _obtenerEscala. Si se reutilizaron tal cual (o lo que
// se pintó desde el caché es idéntico: `igual`), solo se renueva la marca de
// verificación con la clave vigente; si la ventana avanzó y se recortaron, se
// reescribe el snapshot ya recortado (escritura LOCAL, no es egress) para que la
// próxima apertura no pinte primero días/meses que ya salieron de la ventana.
function _guardarEscalaCache(esc, res, igual = false) {
  if (!STATE.userId || !res) return;
  if (igual || (res.reutilizado && !res.recortado)) snapshotTouch(esc, { ver: res.ver });
  else snapshotSave({ rows: res.rows, fp: huellaDatos([res.rows]), ver: res.ver, desde: res.desde }, esc);
}

// ── LAZY LOAD MENSUAL / DIARIO ────────────────────────────────────────────────
// SOLO BAJO DEMANDA (sep-2026, egress): al cambiar de escala o al abrir una
// vista que las necesita (Calculadora/Presentación leen la mensual; Configuración
// lista CLIDs/sub-flotas de las tres). Ya NO hay precarga en idle: bajaba
// mensual + diario (+ sus columnas) en CADA apertura aunque el usuario nunca
// saliera de la semanal — en producción, ~6,5 MB de 7 MB por apertura. Cada
// escala cargada queda en IndexedDB y la siguiente visita solo pregunta si
// cambió (ver _obtenerEscala).
// LAS PROMESAS EN VUELO NO SON UN LUJO: dos llamadores (p.ej. switchMode y el
// render de una pestaña) pueden pedir la misma escala a la vez. Sin esto, el flag
// (_mensualLoaded / _diarioLoaded) recién se marca AL FINAL, así que el segundo
// llamador arrancaba un fetch duplicado de la tabla entera y las dos respuestas
// se pisaban al escribir STATE. Ahora el segundo espera al primero.
//
// `silent` apaga el spinner global: las cargas pedidas por una pestaña (que ya
// muestra su propio "Cargando…") no deben tapar la pantalla entera.
const _scaleInflight = { mensual: null, diario: null };

export function loadMensualIfNeeded(silent) {
  if (_scaleInflight.mensual) return _scaleInflight.mensual;
  if (STATE._mensualLoaded) return Promise.resolve();
  const p = _loadMensual(silent).finally(() => { _scaleInflight.mensual = null; });
  _scaleInflight.mensual = p;
  return p;
}

export function loadDiarioIfNeeded(silent) {
  if (_scaleInflight.diario) return _scaleInflight.diario;
  if (STATE._diarioLoaded) return Promise.resolve();
  const p = _loadDiario(silent).finally(() => { _scaleInflight.diario = null; });
  _scaleInflight.diario = p;
  return p;
}

async function _loadMensual(silent) {
  if (!silent) showLoad(true, t("datos.cargandoMensual"));
  const epoca = STATE._authEpoch || 0;
  try {
    const res = await _obtenerEscala("mensual", _dataVersion());
    // La sesión cambió mientras llegaba (logout / sesión inválida, ver auth.ts):
    // estas filas son de otra sesión, no se aplican ni se guardan.
    if ((STATE._authEpoch || 0) !== epoca) return;
    _applyMensualRows(res.rows);
    perfMark("net:mensual");
    _guardarEscalaCache("mensual", res);
  } catch(err) {
    // Con la sesión ya descartada (época cambiada) el error es esperable y no
    // hay nada que avisar: la pantalla ya es la de login.
    if ((STATE._authEpoch || 0) === epoca) showBanner(false, t("datos.errCargarMensual") + err.message);
  } finally {
    if (!silent) showLoad(false);
  }
}

// Filas crudas de rendimiento_mensual → STATE (mapeo + override de flotas +
// slices). Mismo pipeline para la red y para el caché (V3): dos caminos
// paralelos serían dos oportunidades de divergir. Requiere los mapas del núcleo
// (CLID_MAP/KAM_MAP/FLEETROOM_*/flotasMap) ya armados.
function _applyMensualRows(rendM) {
    // Filas nuevas → el merge de columnas diferidas de esta escala hay que
    // rehacerlo (si no, quedarían en null y se pintarían como 0).
    _colsFull.mensual = null;
    STATE.rawDataMensual = rendM.map(r => ({
      clid:          (r.clid || "").trim(),
      partner:       STATE.CLID_MAP[(r.clid || "").trim()] || r.partner,
      _partnerExcel: r.partner || "",
      kam:           STATE.KAM_MAP[(r.clid || "").trim()]  || r.kam || "",
      city:          normCity(r.city),
      date:          r.mes,
      db_id:         (r.db_id || "").trim(),
      fleetroom:     STATE.FLEETROOM_NAME?.[(r.db_id || "").trim()] || r.fleetroom || "",
      activeDrivers: +r.active_drivers,
      newPartner:    +r.new_from_partner,
      newService:    +r.new_from_service,
      reactivated:   +r.reactivated,
      supplyHours:   +r.supply_hours,
      commission:    +r.commission,
      trips:         +r.trips,
      ...txRowExtra(r)
    }));
    STATE.rawDataMensual = dropLegacyAggregateRows(STATE.rawDataMensual);
    // BUG REAL (auditoría ago 2026): el override de `flotas` (excluye
    // activo=false + renombra) corría DESPUÉS de capturar Full acá — Full
    // quedaba con las filas de flotas inactivas y sin los renombres, mientras
    // el semanal ya aplicaba el override ANTES de armar su Full. Data Raw lee
    // exactamente estos *Full: las flotas inactivas no aparecían en semanal
    // pero SÍ en mensual/diario para el mismo CLID. Mismo orden que semanal
    // ahora: override PRIMERO, Full se captura ya consistente.
    STATE.rawDataMensual = applyFlotasOverride(STATE.rawDataMensual);
    STATE.rawDataMensualFull = [...STATE.rawDataMensual];

    // Slice TukTuk MENSUAL: separar ANTES del filtro exclude_from_taxi, desde el
    // Full (aún incluye tuktuk, ya con el override de flotas aplicado arriba).
    // Espejo del semanal (loadFromSupabase ~648-657). Lo usa la Calculadora
    // para armar metas TukTuk (Fase 7).
    STATE.rawDataMensualTuktuk = STATE.rawDataMensualFull.filter(r => rowIsTuktuk(r));
    STATE._tuktukMensualByCityDate = new Map();
    STATE.rawDataMensualTuktuk.forEach(r => {
      const k = `${r.city}|||${r.date}`;
      let a = STATE._tuktukMensualByCityDate.get(k);
      if (!a) { a = []; STATE._tuktukMensualByCityDate.set(k, a); }
      a.push(r);
    });
    STATE._tuktukMensualPartners = [...new Set(STATE.rawDataMensualTuktuk.map(r => r.partner))].sort();
    STATE._tuktukMensualDates    = [...new Set(STATE.rawDataMensualTuktuk.map(r => r.date))].sort();

    // Slices Delivery/Cargo mensuales (espejo del semanal, ver allá).
    STATE.rawDataMensualDelivery = _buildVerticalIdx(STATE.rawDataMensualFull, rowIsDelivery, "delivery", "Mensual");
    STATE.rawDataMensualCargo    = _buildVerticalIdx(STATE.rawDataMensualFull, rowIsCargo,    "cargo",    "Mensual");

    // Excluir tuktuk/exclude_from_taxi por fleetroom (o CLID legacy).
    STATE.rawDataMensual = STATE.rawDataMensual.filter(r => !rowExcludedFromTaxi(r));
    // Slice Fleet mensual (Fase 2): espejo del semanal (Fleet ⊂ Agregador).
    STATE.rawDataMensualFleet = STATE.rawDataMensual.filter(r => rowIsFleet(r));
    STATE._mensualLoaded = true;
}

async function _loadDiario(silent) {
  if (!silent) showLoad(true, t("datos.cargandoDiario"));
  const epoca = STATE._authEpoch || 0;
  try {
    const res = await _obtenerEscala("diario", _dataVersion());
    if ((STATE._authEpoch || 0) !== epoca) return;   // ver _loadMensual
    _applyDiarioRows(res.rows);
    _guardarEscalaCache("diario", res);
  } catch (err) {
    if ((STATE._authEpoch || 0) === epoca) showBanner(false, t("datos.errCargarDiario") + err.message);
  } finally {
    if (!silent) showLoad(false);
  }
}

// Espejo de _applyMensualRows para la escala diaria.
function _applyDiarioRows(rendD) {
    _colsFull.diario = null;
    STATE.rawDataDiario = rendD.map(r => ({
      clid:          (r.clid || "").trim(),
      partner:       STATE.CLID_MAP[(r.clid || "").trim()] || r.partner || r.clid,
      _partnerExcel: r.partner || "",
      kam:           STATE.KAM_MAP[(r.clid || "").trim()]  || r.kam || "",
      city:          normCity(r.city),
      date:          r.date,
      db_id:         (r.db_id || "").trim(),
      fleetroom:     STATE.FLEETROOM_NAME?.[(r.db_id || "").trim()] || r.fleetroom || "",
      activeDrivers: +r.active_drivers || 0,
      newPartner:    +r.new_partner    || 0,
      newService:    +r.new_service    || 0,
      reactivated:   +r.reactivated    || 0,
      supplyHours:   +r.supply_hours   || 0,
      commission:    +r.commission     || 0,
      trips:         +r.trips          || 0,
      ...txRowExtra(r)
    }));
    STATE.rawDataDiario = dropLegacyAggregateRows(STATE.rawDataDiario);
    // Mismo orden que semanal/mensual (ver comentario en _loadMensual): el
    // override de `flotas` corre ANTES de capturar Full, así las flotas
    // inactivas quedan excluidas de Full en las 3 escalas por igual.
    STATE.rawDataDiario = applyFlotasOverride(STATE.rawDataDiario);
    STATE.rawDataDiarioFull = [...STATE.rawDataDiario];

    // Slices TukTuk y Fleet DIARIOS — espejo exacto del mensual y del semanal.
    //
    // Antes no existían y las líneas Fleet/TukTuk/Combinado estaban
    // deshabilitadas en escala diaria porque "el export diario no trae db_id".
    // Eso dejó de ser cierto: verificado contra la BD el 2026-07-29, las 5.516
    // filas de la ventana diaria TIENEN db_id, y el tagging separa bien
    // (7.943 de N+R en Taxi vs 1.009 en TukTuk sobre julio). Con los slices
    // construidos, las 4 líneas funcionan en diario sin lógica nueva.
    STATE.rawDataDiarioTuktuk = STATE.rawDataDiarioFull.filter(r => rowIsTuktuk(r));
    STATE._tuktukDiarioByCityDate = new Map();
    STATE.rawDataDiarioTuktuk.forEach(r => {
      const k = `${r.city}|||${r.date}`;
      let a = STATE._tuktukDiarioByCityDate.get(k);
      if (!a) { a = []; STATE._tuktukDiarioByCityDate.set(k, a); }
      a.push(r);
    });
    STATE._tuktukDiarioPartners = [...new Set(STATE.rawDataDiarioTuktuk.map(r => r.partner))].sort();
    STATE._tuktukDiarioDates    = [...new Set(STATE.rawDataDiarioTuktuk.map(r => r.date))].sort();

    // Slices Delivery/Cargo diarios (espejo del semanal, ver allá).
    STATE.rawDataDiarioDelivery = _buildVerticalIdx(STATE.rawDataDiarioFull, rowIsDelivery, "delivery", "Diario");
    STATE.rawDataDiarioCargo    = _buildVerticalIdx(STATE.rawDataDiarioFull, rowIsCargo,    "cargo",    "Diario");

    // Excluir tuktuk/exclude_from_taxi por fleetroom (o CLID legacy).
    STATE.rawDataDiario = STATE.rawDataDiario.filter(r => !rowExcludedFromTaxi(r));
    // Fleet ⊂ Agregador: se filtra del agregador YA deduplicado, sin re-fetch.
    STATE.rawDataDiarioFleet = STATE.rawDataDiario.filter(r => rowIsFleet(r));
    STATE._diarioLoaded = true;
}

// ── LAZY LOAD CONVERSION (funnel por CLID, nivel pais) ────────────────────────
export async function loadConversionIfNeeded() {
  if (STATE._conversionLoaded) return;
  try {
    // Tabla entera (no hay ventana), reutilizada del caché si no cambió.
    const rol = STATE.userRole || null;
    const res = await _descargaCondicional({
      parte: "conversion", tabla: "conversion_pais", col: "mes", desde: null, pDv: _dataVersion(),
      verDe: dv => claveVersionTabla(dv, "conversion_pais", rol),
      traer: () => fetchAllPages("conversion_pais", "mes")
    });
    const rows = res.rows;
    if (res.reutilizado) snapshotTouch("conversion", { ver: res.ver });
    else snapshotSave({ rows, ver: res.ver, desde: null }, "conversion");
    STATE.conversionData = (rows || []).map(r => {
      const clid = (r.clid || "").trim();
      return {
        clid,
        partner:       STATE.CLID_MAP[clid] || r.partner || "",
        kam:           STATE.KAM_MAP[clid]  || "",
        mes:           r.mes,
        activeDrivers: +r.active_drivers || 0,
        newDrivers:    +r.new_drivers    || 0,
        firstOrder:    r.first_order  == null ? null : +r.first_order,
        n5:            r.n5_success   == null ? null : +r.n5_success,
        n10:           r.n10_success  == null ? null : +r.n10_success,
        n25:           r.n25_success  == null ? null : +r.n25_success,
        n50:           r.n50_success  == null ? null : +r.n50_success,
        n100:          r.n100_success == null ? null : +r.n100_success,
        // Adquisición por canal (conteos de nuevos drivers; 2da pestaña del Excel)
        agencyScouts:    +r.agency_scouts    || 0,
        organicPartner:  +r.organic_partner  || 0,
        organicScouts:   +r.organic_scouts   || 0,
        organicYango:    +r.organic_yango    || 0,
        paidYango:       +r.paid_yango       || 0,
        partnerScouts:   +r.partner_scouts   || 0,
        referralPartner: +r.referral_partner || 0,
        referralYango:   +r.referral_yango   || 0
      };
    });
    STATE._conversionLoaded = true;
  } catch (err) {
    // La tabla puede no existir en entornos viejos — fallo silencioso, no critico.
    STATE.conversionData = [];
    STATE._conversionLoaded = true; // no reintentar en cada render
  }
}

// ── UPLOAD RENDIMIENTO MENSUAL ────────────────────────────────────────────────
export async function uploadRendimientoMensual(rows) {
  if (!rows.length) throw new Error(t("subida.archivoVacio"));

  const keys = Object.keys(rows[0]);
  const mesColMap = {};
  const { cDbId, cName } = _fleetroomCols(keys);

  // Detectar columnas con formato MM.YYYY o DD.MM.YYYY - Métrica
  keys.forEach(k => {
    let iso;
    const m1 = k.match(/^(\d{2})\.(\d{4})\s*-\s*(.+)$/);
    const m2 = k.match(/^(\d{2})\.(\d{2})\.(\d{4})\s*-\s*(.+)$/);
    if (m1) {
      iso = `${m1[2]}-${m1[1]}`; // MM.YYYY → YYYY-MM
    } else if (m2) {
      iso = `${m2[3]}-${m2[2]}`; // DD.MM.YYYY → YYYY-MM (ignora el día)
    } else return;
    if (!mesColMap[iso]) mesColMap[iso] = {};
    const metrica = m1 ? m1[3].trim().toLowerCase() : m2[4].trim().toLowerCase();
    mesColMap[iso][metrica] = k;
  });

  // Agregar por clid+city+mes para evitar duplicados (registro unico TX_COL_BY_NORM)
  const agg = {};
  rows.forEach(row => {
    const clid    = String(row["CLID"] || row["clid"] || "").trim();
    // Guardamos el partner TAL CUAL del Excel (no lo pisamos con CLID_MAP); la
    // resolucion al nombre configurado se hace al CARGAR desde Supabase.
    const partner = String(row["Partner"] || row["partner"] || "").trim() || clid || "Unknown";
    const kam  = STATE.KAM_MAP[clid] || "";
    const city = normCity(row["City"] || row["city"] || row["Ciudad"]);
    const db_id     = cDbId ? String(row[cDbId] || "").trim() : "";
    const fleetroom = cName ? String(row[cName] || "").trim() : (db_id ? partner : "");

    Object.entries(mesColMap).forEach(([mes, mc]) => {
      const m = txExtract(row, mc);
      if (!Object.values(m).some(v => v)) return;
      const k = `${clid}|||${city}|||${mes}|||${db_id}`;
      if (!agg[k]) agg[k] = { clid, partner, kam, city, mes, db_id, fleetroom };
      txConsolidate(agg[k], m);
    });
  });

  const flat = Object.values(agg);
  if (!flat.length) throw new Error(t("subida.sinDatosFormato", { f: "MM.YYYY - Métrica" }));

  for (let i = 0; i < flat.length; i += 500) {
    const { error } = await sb.from("rendimiento_mensual")
      .upsert(flat.slice(i, i + 500), { onConflict: "clid,city,mes,db_id" });
    if (error) throw error;
  }
  STATE._mensualLoaded = false; // invalidar cache lazy → forzar recarga del dataset mensual
}

// ── UPLOAD RENDIMIENTO DIARIO ─────────────────────────────────────────────────
export async function uploadRendimientoDiario(rows) {
  if (!rows.length) throw new Error(t("subida.archivoVacio"));

  const keys = Object.keys(rows[0]);
  const dateColMap = {};
  const { cDbId, cName } = _fleetroomCols(keys);

  keys.forEach(k => {
    const m = k.match(/^(\d{2})\.(\d{2})\.(\d{4})\s*-\s*(.+)$/);
    if (!m) return;
    const iso = `${m[3]}-${m[2]}-${m[1]}`; // DD.MM.YYYY → YYYY-MM-DD
    if (!dateColMap[iso]) dateColMap[iso] = {};
    dateColMap[iso][m[4].trim().toLowerCase()] = k;
  });

  const agg = {};
  rows.forEach(row => {
    const clid = String(row["CLID"] || row["clid"] || "").trim();
    const city = normCity(row["City"] || row["city"] || row["Ciudad"]);
    const db_id     = cDbId ? String(row[cDbId] || "").trim() : "";
    const partner   = String(row["Partner"] || row["partner"] || "").trim();
    const fleetroom = cName ? String(row[cName] || "").trim() : (db_id ? partner : "");

    Object.entries(dateColMap).forEach(([date, mc]) => {
      const m = txExtract(row, mc);
      if (!Object.values(m).some(v => v)) return;
      const k = `${clid}|||${city}|||${date}|||${db_id}`;
      if (!agg[k]) agg[k] = { clid, city, date, db_id, fleetroom };
      txConsolidate(agg[k], m);
    });
  });

  // El esquema diario difiere del semanal/mensual (sin partner/kam, y
  // new_partner/new_service en vez de new_from_*). La traduccion vive en
  // domain/taxiparks.adaptarEsquema — la MISMA que usa la Edge Function.
  const flat = adaptarEsquema(Object.values(agg), "diario");
  if (!flat.length) throw new Error(t("subida.sinDatosFormato", { f: "DD.MM.YYYY - Métrica" }));

  for (let i = 0; i < flat.length; i += 500) {
    const { error } = await sb.from("rendimiento_diario")
      .upsert(flat.slice(i, i + 500), { onConflict: "clid,city,date,db_id" });
    if (error) throw error;
  }
  STATE._diarioLoaded = false; // forzar recarga al siguiente switchMode("diario")
}

// ── UPLOAD CONVERSION (funnel por CLID, nivel pais, sin ciudad) ───────────────
// Excel: CLID | Partner(s) | Active Drivers | New Drivers | 01 first_order |
//        02 n5_success | 03 n10_success | 04 n25_success | 05 n50_success | 06 n100_success
// El mes se toma de: (1) prefijo de fecha en algun header, (2) columna MES,
// (3) fallback al mes mas reciente ya cargado (con aviso).
export async function uploadConversion(rows) {
  if (!rows.length) throw new Error(t("subida.archivoVacio"));
  const keys = Object.keys(rows[0]);

  let globalMes = null;
  for (const k of keys) {
    const m2 = k.match(/(\d{2})\.(\d{2})\.(\d{4})/);
    const m1 = k.match(/\b(\d{2})\.(\d{4})\b/);
    if (m2) { globalMes = `${m2[3]}-${m2[2]}`; break; }
    if (m1) { globalMes = `${m1[2]}-${m1[1]}`; break; }
  }
  const mesCol = keys.find(k => /^(mes|month)$/i.test(k.trim()));
  if (!globalMes && !mesCol) {
    const all = (STATE.allDates || []).concat((STATE.rawDataMensual || []).map(r => r.date));
    const months = all.map(d => String(d).slice(0, 7)).filter(Boolean).sort();
    globalMes = months.length ? months[months.length - 1] : null;
    if (globalMes) showBanner(true, t("subida.convMesAsumido", { m: globalMes }));
  }

  // Detecta columna por nombre normalizado (ignora prefijos "01 ", "02 ").
  const pickKey = (...needles) => keys.find(k => {
    const n = _txNorm(k);
    return needles.some(nd => n.includes(nd));
  });
  const cAD   = pickKey("active drivers", "active driver");
  const cND   = pickKey("new drivers", "new driver");
  const cFO   = pickKey("first order");
  const cN5   = pickKey("n5 success");
  const cN10  = pickKey("n10 success");
  const cN25  = pickKey("n25 success");
  const cN50  = pickKey("n50 success");
  const cN100 = pickKey("n100 success");
  // CLID/Partner por nombre normalizado: acepta "Clid", "CLID", "clid",
  // "Partners", etc. (antes se exigia "CLID"/"clid" exacto y "Clid" no calzaba
  // -> todas las filas se descartaban -> "no hay filas validas").
  const cClid    = pickKey("clid");
  const cPartner = pickKey("partners", "partner");

  const seen = new Map();
  rows.forEach(row => {
    const clid    = _clidStr((cClid ? row[cClid] : (row["CLID"] || row["clid"])) || "");
    if (!clid) return;
    const partner = String((cPartner ? row[cPartner] : (row["Partners"] || row["Partner"] || row["partner"])) || "").trim();
    const mes     = mesCol ? String(row[mesCol]).trim() : globalMes;
    if (!mes) return;
    // Funnel a escala 0-100: si XLSX entrego la celda con formato % (fraccion,
    // p.ej. 0.69), la lleva a 69; si ya viene 0-100 la deja. El display agrega "%".
    const pctOf = col => { if (!col) return null; const v = toN(row[col]); return v <= 1.5 ? v * 100 : v; };
    seen.set(`${clid}|||${mes}`, {
      clid, partner, mes,
      active_drivers: cAD ? toN(row[cAD]) : 0,
      new_drivers:    cND ? toN(row[cND]) : 0,
      first_order:    pctOf(cFO),
      n5_success:     pctOf(cN5),
      n10_success:    pctOf(cN10),
      n25_success:    pctOf(cN25),
      n50_success:    pctOf(cN50),
      n100_success:   pctOf(cN100)
    });
  });

  const data = [...seen.values()];
  if (!data.length) throw new Error(t("subida.convSinFilas", { clid: cClid || t("subida.ninguno"), fo: cFO || t("subida.ninguno") }));
  for (let i = 0; i < data.length; i += 500) {
    const { error } = await sb.from("conversion_pais")
      .upsert(data.slice(i, i + 500), { onConflict: "clid,mes" });
    if (error) throw error;
  }
  STATE._conversionLoaded = false; // forzar recarga
}

// ── UPLOAD ADQUISICION POR CANAL (2da pestaña del Excel de Conversion) ────────
// Excel: CLID | MAIN PARTNER | Agency Scouts | Organic Partner | Organic Scouts |
//        Organic Yango | Paid Yango | Partner Scouts | Referral Partner |
//        Referral Yango | Suma total
// Mismo grano que conversion_pais (clid, mes). Upsert por (clid, mes) actualizando
// SOLO las columnas de canal (deja intactas las del funnel y viceversa).
export async function uploadChannels(rows) {
  if (!rows || !rows.length) return;
  const keys = Object.keys(rows[0]);
  // mes: de header con fecha, columna MES, o el ultimo mes ya cargado (como conversion).
  let globalMes = null;
  for (const k of keys) {
    const m2 = k.match(/(\d{2})\.(\d{2})\.(\d{4})/);
    const m1 = k.match(/\b(\d{2})\.(\d{4})\b/);
    if (m2) { globalMes = `${m2[3]}-${m2[2]}`; break; }
    if (m1) { globalMes = `${m1[2]}-${m1[1]}`; break; }
  }
  const mesCol = keys.find(k => /^(mes|month)$/i.test(k.trim()));
  if (!globalMes && !mesCol) {
    const all = (STATE.allDates || []).concat((STATE.rawDataMensual || []).map(r => r.date));
    const months = all.map(d => String(d).slice(0, 7)).filter(Boolean).sort();
    globalMes = months.length ? months[months.length - 1] : null;
  }
  const pickKey = (...needles) => keys.find(k => { const n = _txNorm(k); return needles.some(nd => n.includes(nd)); });
  const cClid    = pickKey("clid");
  const cPartner = pickKey("main partner", "partner");
  const CH = {
    agency_scouts:    pickKey("agency scouts"),
    organic_partner:  pickKey("organic partner"),
    organic_scouts:   pickKey("organic scouts"),
    organic_yango:    pickKey("organic yango", "organic yang"),
    paid_yango:       pickKey("paid yango", "paid yang"),
    partner_scouts:   pickKey("partner scouts"),
    referral_partner: pickKey("referral partner"),
    referral_yango:   pickKey("referral yango", "referral yang")
  };
  const seen = new Map();
  rows.forEach(row => {
    const clid = _clidStr((cClid ? row[cClid] : (row["CLID"] || row["clid"])) || "");
    if (!clid) return;
    const partner = String((cPartner ? row[cPartner] : (row["MAIN PARTNER"] || row["Partner"] || "")) || "").trim();
    const mes = mesCol ? String(row[mesCol]).trim() : globalMes;
    if (!mes) return;
    const rec = { clid, partner, mes };
    for (const [col, key] of Object.entries(CH)) rec[col] = key ? toN(row[key]) : 0;
    seen.set(`${clid}|||${mes}`, rec);
  });
  const data = [...seen.values()];
  if (!data.length) return; // sin filas validas: no critico (la conversion ya cargo)
  for (let i = 0; i < data.length; i += 500) {
    const { error } = await sb.from("conversion_pais")
      .upsert(data.slice(i, i + 500), { onConflict: "clid,mes" });
    if (error) throw error;
  }
  STATE._conversionLoaded = false; // forzar recarga
}

// ── FILE UPLOAD HANDLERS ──────────────────────────────────────────────────────
// I2: se llama desde initApp, que vuelve a correr en cada login SIN recarga.
// Sin este guard, salir y entrar duplicaba los listeners y cada Excel se subía
// DOS veces (dos Workers, dos upserts, dos loadFromSupabase).
let _fileHandlersListos = false;
export function initFileHandlers() {
  if (_fileHandlersListos) return;
  _fileHandlersListos = true;
  document.getElementById("fileRend")
    .addEventListener("change", e => handleFile(e.target.files[0], "rendimiento", e.target));
  document.getElementById("fileMetas")
    .addEventListener("change", e => handleFile(e.target.files[0], "metas", e.target));
  document.getElementById("fileData")
    .addEventListener("change", e => handleFile(e.target.files[0], "data", e.target));
  document.getElementById("fileRendMensual")
    .addEventListener("change", e => handleFile(e.target.files[0], "rendimientoMensual", e.target));
  document.getElementById("fileRendDiario")
    .addEventListener("change", e => handleFile(e.target.files[0], "rendimientoDiario", e.target));
  const fF = document.getElementById("fileFlotas");
  if (fF) fF.addEventListener("change", e => handleFile(e.target.files[0], "flotas", e.target));
  const fC = document.getElementById("fileConversion");
  if (fC) fC.addEventListener("change", e => handleFile(e.target.files[0], "conversion", e.target));
}

// Mensaje de error de una carga. La clasificación vive en
// domain/erroresSubida.ts y va por CÓDIGO (SQLSTATE/PostgREST o ErrorSubida),
// no buscando texto en el mensaje. Quedó sin llamar desde la migración al Web
// Worker (jul-2026): todo error salía como "Error: <mensaje crudo>".
export function describeUploadError(type, err) {
  return describirErrorSubida(type, err);
}

export async function handleFile(file, type, inputEl) {
  // I7: vaciar el input SIEMPRE. Sin esto, volver a elegir el MISMO archivo
  // (el caso típico: corregir el Excel y re-subirlo con el mismo nombre) no
  // disparaba `change` y no pasaba nada.
  const _limpiarInput = () => { try { if (inputEl) inputEl.value = ""; } catch (_) {} };
  if (!file) { _limpiarInput(); return; }

  // Validación de tamaño máximo (10 MB)
  const MAX_MB = 10;
  if (file.size > MAX_MB * 1024 * 1024) {
    showBanner(false, t("subida.muyGrande", { max: MAX_MB, mb: (file.size / 1024 / 1024).toFixed(1) }));
    _limpiarInput();
    return;
  }

  showLoad(true, t("subida.procesando", { tipo: etiquetaTipoSubida(type) }));
  const reader = new FileReader();
  reader.onerror = () => {
    showBanner(false, t("subida.noSeLeyo"));
    showLoad(false);
    _limpiarInput();
  };
  reader.onload = async ev => {
    let worker = null;
    try {
      // Offload XLSX parsing to a Web Worker so UI thread doesn't freeze
      worker = new Worker(new URL("./workers/excelWorker.ts", import.meta.url), { type: "module" });

      // I7: sin onerror, un fallo al cargar/evaluar el Worker (chunk 404 tras un
      // deploy, excepción al importar XLSX) dejaba el spinner colgado para
      // siempre: onmessage nunca llega.
      worker.onerror = (ev2) => {
        try { if (ev2 && ev2.preventDefault) ev2.preventDefault(); } catch (_) {}
        try { worker.terminate(); } catch (_) {}
        showBanner(false, t("subida.errWorker"));
        showLoad(false);
        _limpiarInput();
      };

      worker.onmessage = async (e) => {
        const { success, rawRows, error, canales } = e.data;
        worker.terminate();
        if (!success) {
          showBanner(false, error || t("subida.errProcesar"));
          showLoad(false);
          _limpiarInput();
          return;
        }

        try {
          const json = filasComoObjetos(rawRows);

          if      (type === "data")               await uploadPartners(json);
          else if (type === "rendimiento")       await uploadRendimiento(json);
          else if (type === "rendimientoMensual") await uploadRendimientoMensual(json);
          else if (type === "rendimientoDiario") await uploadRendimientoDiario(json);
          else if (type === "metas")              await uploadMetas(json);
          else if (type === "flotas")             await uploadFlotas(json);
          else if (type === "conversion") {
            await uploadConversion(json);
            // B2: 2da pestaña del MISMO Excel ("Adquisition by channel"). Se
            // descartaba en silencio desde la migración al Worker.
            if (canales && canales.rawRows) await uploadChannels(filasComoObjetos(canales.rawRows));
          }
          // Refresca semanal y, además, invalida mensual/diario/conversión
          // (invalidarDerivados): un upload de partners/flotas cambia el KAM o el
          // tagging con el que se armaron esos datasets.
          await refrescarTrasEscritura(
            type === "rendimiento"        ? ["rendimiento"]
            : type === "rendimientoMensual" ? ["rendimiento_mensual"]
            : type === "rendimientoDiario"  ? ["rendimiento_diario"]
            : type === "conversion"         ? ["conversion_pais"] : []);
        } catch(err) {
          showBanner(false, describeUploadError(type, err));
          // Cancelar o un archivo que no pasa la validación no son fallas del
          // sistema: el banner ya lo explica, no ensuciar la consola.
          if (!(err && (err.codigo === "cancelado" || err.codigo === "validacion"))) console.error("handleFile:", err);
        } finally {
          showLoad(false);
          _limpiarInput();
        }
      };

      worker.postMessage({ fileData: ev.target.result, type });
    } catch(e) {
      try { if (worker) worker.terminate(); } catch (_) {}
      showBanner(false, t("subida.errLeer") + e.message);
      showLoad(false);
      _limpiarInput();
    }
  };
  reader.readAsBinaryString(file);
}

// ── REFRESCO TRAS UNA ESCRITURA DE DATOS MAESTROS (B8) ──────────────────────
// loadFromSupabase rehace SOLO la escala semanal. Mensual, diario y conversión
// son lazy y quedaban cacheados con el KAM / tagging / flota activa de ANTES:
// cambiar el KAM de un partner, taggear un fleetroom como TukTuk o desactivar
// una flota no llegaba a esas vistas hasta recargar la página.
//
// invalidarDerivados() los marca como no cargados (y sus columnas diferidas) y,
// si la escala activa no es la semanal, la vuelve a armar en el acto.
export async function invalidarDerivados() {
  // Si hay una carga de escala en vuelo, esperarla: terminaría DESPUÉS del reset
  // y dejaría _mensualLoaded=true con los datos viejos.
  const enVuelo = [_scaleInflight.mensual, _scaleInflight.diario].filter(Boolean);
  if (enVuelo.length) await Promise.allSettled(enVuelo);
  _dvOlvidar();   // viene de una escritura: la versión hay que volver a leerla
  STATE._mensualLoaded = false;
  STATE._diarioLoaded = false;
  STATE._conversionLoaded = false;
  _colsFull.mensual = null;
  _colsFull.diario = null;
  if (STATE.curMode && STATE.curMode !== "semanal" && typeof switchMode === "function") {
    await switchMode(STATE.curMode);
  }
}

// I2: estado POR USUARIO de este módulo que no vive en STATE (o que auth.ts no
// limpiaba). Sin esto, entrar con otro usuario sin recargar reusaba la
// conversión ya cargada, las columnas diferidas y la ventana del anterior.
alCerrarSesion(() => {
  STATE.conversionData = [];
  STATE._conversionLoaded = false;
  _colsFull.semanal = _colsFull.mensual = _colsFull.diario = null;
  _scaleInflight.mensual = _scaleInflight.diario = null;
  _dvNoDisponible = false;
  _dvOlvidar();
  STATE._allPeriods = null;
  STATE._loadedFrom = null;
  STATE._semanalData = null;
  STATE.metasMesSel = null;
  STATE.metasMesSelYear = null;
  // El token cacheado (5 s) es del usuario ANTERIOR: un login inmediato lo
  // habría usado para las primeras requests.
  _authTokenCache = null; _authTokenAt = 0;
});

// Refresco estándar después de ESCRIBIR datos maestros o de subir un archivo:
// semanal (loadFromSupabase) + derivados. Devuelve si el refresco de la BASE
// quedó completo (el valor de loadFromSupabase): quien llama NO debe pintar un
// banner verde si es false — el patrón de calcSaveMetas (I4).
// `tablas`: las tablas de rendimiento que se acaban de escribir (subida de Excel,
// borrado). Su snapshot de escala se descarta EXPLÍCITAMENTE: la versión
// (data_version) ya cambia con cualquier escritura auditada, pero invalidar lo
// que uno mismo acaba de escribir no debería depender de nada más.
export async function refrescarTrasEscritura(tablas = []) {
  for (const [esc, tabla] of Object.entries(TABLA_DE_ESCALA)) {
    if (!tablas.includes(tabla)) continue;
    if (esc !== "semanal") snapshotDrop(esc);   // la semanal la rehace loadFromSupabase
    snapshotDrop("cols-" + esc);
  }
  if (tablas.includes("conversion_pais")) snapshotDrop("conversion");
  const ok = await loadFromSupabase();
  try { await invalidarDerivados(); } catch (e) { console.error("invalidarDerivados:", e); }
  return ok !== false;
}

// ── UPLOAD PARTNERS ───────────────────────────────────────────────────────────
export async function uploadPartners(rows) {
  const seen = new Set();
  const data = rows.map(r => ({
    clid:    String(r["CLID"]    || r["clid"]    || "").trim(),
    partner: String(r["PARTNER"] || r["Partner"] || r["partner"] || "").trim(),
    kam:     String(r["KAM"]     || r["kam"]     || "").trim(),
    activo:  true
  }))
  .filter(r => r.clid && r.partner && r.kam)
  .filter(r => {
    if (seen.has(r.clid)) return false;
    seen.add(r.clid);
    return true;
  });

  if (!data.length) throw new Error(t("subida.sinDatosHoja"));

  const { error } = await sb.from("partners").upsert(data, { onConflict: "clid" });
  if (error) throw error;
}

// ── UPLOAD FLOTAS ─────────────────────────────────────────────────────────────
// Excel con columnas: CLID | CIUDAD | NOMBRE_ASIGNADO (opcional) | KAM (opcional) | ACTIVO (opcional)
// Si NOMBRE_ASIGNADO esta vacio, se conserva el nombre original del Excel de rendimiento.
//
// Variantes de columna aceptadas (case-insensitive de hecho via fallback list):
//   CLID:            CLID, clid
//   Ciudad:          CIUDAD, Ciudad, CITY, City, city
//   Nombre asignado: NOMBRE_ASIGNADO, Nombre Asignado, nombre_asignado, NOMBRE,
//                    Nombre, ALIAS, Alias, FLOTA, Flota, PARTNER, Partner, partner
//   KAM:             KAM, Kam, kam
//   Activo:          ACTIVO, Activo, activo  (true / false / 1 / 0 / si / no)
export async function uploadFlotas(rows) {
  if (!rows.length) throw new Error(t("subida.archivoVacio"));

  // Helper local: busca en row el primer valor no vacio entre varias keys
  const pick = (r, ...keys) => {
    for (const k of keys) {
      if (r[k] !== undefined && r[k] !== null && String(r[k]).trim() !== "") return r[k];
    }
    return "";
  };

  // Primera pasada: parsear todas las filas (sin dedup aun)
  const skippedNoClid = [];
  const allParsed = rows.map((r, idx) => {
    const clid = _clidStr(pick(r, "CLID", "clid"));
    if (!clid) {
      skippedNoClid.push({ idx: idx + 2 }); // +2: 1 por header, 1 por 0-based
      return null;
    }
    const ciudad          = normCity(pick(r, "CIUDAD", "Ciudad", "CITY", "City", "city"));
    const nombre_asignado = String(pick(r, "NOMBRE_ASIGNADO", "Nombre Asignado", "nombre_asignado", "NOMBRE", "Nombre", "ALIAS", "Alias", "FLOTA", "Flota", "PARTNER", "Partner", "partner")).trim();
    const kam             = String(pick(r, "KAM", "Kam", "kam")).trim();
    const activoRaw       = pick(r, "ACTIVO", "Activo", "activo");
    const activo          = activoRaw === undefined || activoRaw === ""
                              ? true
                              : !/^(0|no|false|inactivo|inactiva)$/i.test(String(activoRaw).trim());
    return {
      clid,
      ciudad,
      nombre_asignado: nombre_asignado || clid,   // si no hay nombre, usar CLID como fallback
      nombre_original: nombre_asignado,           // hoy el Excel solo trae el nombre; el "original" lo infiere rawdata.js
      kam,
      activo
    };
  }).filter(Boolean);

  if (skippedNoClid.length) {
    showBanner(false, t("subida.avisoSinClid", { n: skippedNoClid.length }));
    if (DEBUG) console.warn("uploadFlotas: filas sin CLID:", skippedNoClid);
  }

  // Dedup por CLID: ultima fila gana (igual que uploadMetas)
  const seen    = new Map();
  const dupKeys = [];
  allParsed.forEach(r => {
    if (seen.has(r.clid)) dupKeys.push({ clid: r.clid, nombre: r.nombre_asignado, ciudad: r.ciudad });
    seen.set(r.clid, r);
  });
  const data = [...seen.values()];

  if (dupKeys.length) {
    const sample = dupKeys.slice(0, 5).map(d => `${d.clid}·${d.nombre || "?"}·${d.ciudad || "?"}`).join("  |  ");
    showBanner(false,
      t("subida.avisoClidDup", { n: dupKeys.length, ej: sample }) +
      (dupKeys.length > 5 ? "  " + t("subida.verConsola") : "")
    );
    if (DEBUG) console.warn("uploadFlotas: duplicados consolidados:", dupKeys);
  }

  if (!data.length) throw new Error(t("subida.sinClids"));

  for (let i = 0; i < data.length; i += 500) {
    const { error } = await sb.from("flotas")
      .upsert(data.slice(i, i + 500), { onConflict: "clid" });
    if (error) throw error;
  }
}

// ── ACTUALIZAR UN CAMPO DE UNA FLOTA (edicion inline desde la vista) ──────────
export async function updateFlotaField(clid, patch) {
  if (!clid) throw new Error("Falta CLID");
  // Normalizaciones defensivas
  const upd = { ...patch };
  if (upd.ciudad !== undefined) upd.ciudad = normCity(upd.ciudad);
  if (upd.kam    !== undefined) upd.kam    = String(upd.kam || "").trim();
  if (upd.nombre_asignado !== undefined) upd.nombre_asignado = String(upd.nombre_asignado || "").trim();
  // I3: .select() para distinguir "actualizado" de "RLS no tocó nada" (un
  // viewer: flotas_admin_update lo excluye y el UPDATE da 0 filas SIN error).
  const { data, error } = await sb.from("flotas").update(upd).eq("clid", clid).select("clid");
  if (error) throw error;
  _exigirFilas(data);
}

// I3: con RLS, un UPDATE/DELETE sin permiso NO da error — afecta 0 filas. Quien
// escribe con .select() pasa acá lo que volvió; vacío = no se guardó nada.
export function _exigirFilas(data) {
  if (!data || !data.length) {
    const e = new Error(msgSinFilas());
    e.code = "42501";
    throw e;
  }
}

// ── CREAR UNA FLOTA NUEVA (cuando no existe registro en la tabla) ─────────────
export async function createFlota(clid, partial) {
  if (!clid) throw new Error("Falta CLID");
  const row = {
    clid,
    ciudad:          normCity(partial.ciudad || ""),
    nombre_asignado: String(partial.nombre_asignado || partial.nombre_original || clid).trim(),
    nombre_original: String(partial.nombre_original || "").trim(),
    kam:             String(partial.kam || "").trim(),
    activo:          partial.activo !== false
  };
  const { data, error } = await sb.from("flotas").insert(row).select("clid");
  if (error) throw error;
  _exigirFilas(data);
}

// ── MARCAR is_fleet / is_tuktuk POR CLID (desde Vista Flotas) ─────────────────
// Escribe a `partners` (NO a `flotas`) — es un flag independiente del
// edit-mode de flotas. Preserva partner/kam efectivos (fallback si el CLID aun
// no existe en `partners`) y el OTRO flag (para no resetearlo a false).
export async function setPartnerFlag(clid, key, value, partnerFallback, kamFallback) {
  if (!clid) throw new Error("Falta CLID");
  const partner  = STATE.CLID_MAP[clid] || partnerFallback || "";
  const kam      = STATE.KAM_MAP[clid]  || kamFallback || "";
  const isFleet  = key === "is_fleet"  ? value : !!(STATE.CLID_IS_FLEET  || {})[clid];
  const isTuktuk = key === "is_tuktuk" ? value : !!(STATE.CLID_IS_TUKTUK || {})[clid];
  const { data, error } = await sb.from("partners")
    .upsert([{ clid, partner, kam, activo: true, is_fleet: isFleet, is_tuktuk: isTuktuk }], { onConflict: "clid" })
    .select("clid");
  if (error) throw error;
  _exigirFilas(data);
}

// ── MARCAR is_fleet / is_tuktuk / exclude_from_taxi / is_delivery / is_cargo
// POR FLEETROOM (db_id) ─────────────────────────────────────────────────────
// Granularidad por sub-flota: escribe a `fleetrooms` (PK db_id). Preserva los
// OTROS cuatro flags (leidos de STATE.FLEETROOM_*) para no resetearlos a
// false, y el clid/name/kam/city de contexto (para un CLID/fleetroom aun sin
// fila). is_delivery/is_cargo (ago 2026) marcan la sub-flota para que
// Presentación pueda extraer esa data por separado — NO implican
// exclude_from_taxi por sí solas, ese checkbox sigue siendo manual e
// independiente (mismo criterio que ya se usaba para excluir cargo/delivery).
export async function setFleetroomFlag(dbId, key, value, ctx = {}) {
  return setFleetroomFlags(dbId, { [key]: value }, ctx);
}

// Version de setFleetroomFlag que escribe VARIOS flags en un solo upsert. Existe
// para Delivery/Cargo (mutuamente excluyentes): tildar uno debe destildar el
// otro EN LA MISMA escritura — dos llamadas a setFleetroomFlag en secuencia
// leerían STATE.FLEETROOM_* todavía viejo (no se refresca hasta el próximo
// loadFromSupabase) y la segunda pisaría a la primera con el valor stale.
export async function setFleetroomFlags(dbId, patch, ctx = {}) {
  if (!dbId) throw new Error("Falta db_id");
  const get = (key, map) => Object.prototype.hasOwnProperty.call(patch, key) ? patch[key] : !!(map || {})[dbId];
  const row = {
    db_id: dbId,
    clid:  ctx.clid || null,
    name:  ctx.name || (STATE.FLEETROOM_NAME || {})[dbId] || "",
    kam:   ctx.kam  || null,
    city:  ctx.city ? normCity(ctx.city) : null,
    is_fleet:          get("is_fleet",          STATE.FLEETROOM_IS_FLEET),
    is_tuktuk:         get("is_tuktuk",         STATE.FLEETROOM_IS_TUKTUK),
    exclude_from_taxi: get("exclude_from_taxi", STATE.FLEETROOM_EXCLUDE_TAXI),
    is_delivery:       get("is_delivery",       STATE.FLEETROOM_IS_DELIVERY),
    is_cargo:          get("is_cargo",          STATE.FLEETROOM_IS_CARGO),
    activo:            true
  };
  const { data, error } = await sb.from("fleetrooms").upsert([row], { onConflict: "db_id" }).select("db_id");
  if (error) throw error;
  _exigirFilas(data);
}

// TRUE si el fleetroom (db_id) está marcado Delivery / Cargo. Sin fallback por
// CLID a propósito (no vive en `partners`): un mismo CLID puede tener una
// sub-flota Taxi normal y otra Cargo, así que el CLID entero nunca "es" una
// vertical — solo cada sub-flota lo es. Sin clasificar → false (nunca se
// asume Delivery/Cargo por default).
export function rowIsDelivery(r) { return !!(STATE.FLEETROOM_IS_DELIVERY || {})[r.db_id]; }
export function rowIsCargo(r)    { return !!(STATE.FLEETROOM_IS_CARGO    || {})[r.db_id]; }

// ── UPLOAD RENDIMIENTO (pivot → flat rows) ────────────────────────────────────
export async function uploadRendimiento(rows) {
  // El parseo vive en domain/taxiparks.js — el MISMO codigo que corre en la
  // Edge Function de ingesta automatica. Aca solo queda lo especifico del
  // navegador: el KAM desde STATE y el upsert con la sesion del usuario.
  const flat = parseTaxiparksWide(rows, {
    dateField: "fecha",
    kamOf: clid => STATE.KAM_MAP[clid] || "",
    onWarn: label => { if (STATE && STATE.parseWarnings) STATE.parseWarnings.add(label); }
  });

  for (let i = 0; i < flat.length; i += 500) {
    const { error } = await sb.from("rendimiento")
      .upsert(flat.slice(i, i + 500), { onConflict: "clid,city,fecha,db_id" });
    if (error) throw error;
  }
}

// Detecta las columnas db_id (id estable de fleetroom) y nombre de fleetroom
// por header normalizado. Tolerante a casing/espacios ("DB ID", "db_id",
// "Fleetroom", "Sala", "Sub Flota"). Devuelve { cDbId, cName } (claves de
// columna del Excel o undefined). Mismo patron que pickKey de uploadConversion.

// Normaliza un valor de CLID a string entero. Maneja: number (raw),
// string entero, string con decimal trailing, string en notacion cientifica.
// Si detecta cientifica devuelve null (CLID degradado, no usable).

// ── UPLOAD METAS ──────────────────────────────────────────────────────────────
// Columna opcional de metas: busca el header (union de claves, case/space-insensitive)
// en el archivo. Devuelve la clave real o null. Si el header NO está en el archivo, la
// columna NO se toca en BD (no clobber); si está, se escribe para TODAS las filas (null
// donde la celda esté vacía) → batch homogéneo, sin sorpresas de union en PostgREST.
export function _metaOptHeader(rows, names) {
  const norm = s => String(s).toLowerCase().replace(/\s+/g, "");
  const wanted = names.map(norm);
  const seen = new Set();
  for (const r of rows) for (const k of Object.keys(r)) seen.add(k);
  for (const k of seen) if (wanted.includes(norm(k))) return k;
  return null;
}
export function _metaBlankNull(v) {
  if (v === undefined || v === null || String(v).trim() === "") return null;
  return toN(v);
}

export async function uploadMetas(rows) {
  const skippedNoCity = [];
  const skippedBadClid = [];
  const skippedNoYear = [];
  const _hoyLima = limaYM(new Date());
  const _derivados = new Map();   // mes → año derivado (para la confirmación)
  // Detección a nivel de ARCHIVO de las columnas opcionales (fleet/tuktuk/año).
  const colYear   = _metaOptHeader(rows, ["AÑO", "ANIO", "ANO", "YEAR", "MES_YEAR", "MESYEAR"]);
  const colShcar  = _metaOptHeader(rows, ["META SH/AUTO", "SH/AUTO", "META_SH_CAR", "SH_CAR", "META SH AUTO", "SH POR AUTO"]);
  const colAcc    = _metaOptHeader(rows, ["META ACEPTACION", "ACEPTACION", "META_ACCEPTANCE", "ACCEPTANCE", "META ACEPTACIÓN", "ACEPTACIÓN"]);
  const colUtil   = _metaOptHeader(rows, ["META UTILIZACION", "UTILIZACION", "META_UTILIZATION", "UTILIZATION", "META UTILIZACIÓN", "UTILIZACIÓN"]);
  const colTkAD   = _metaOptHeader(rows, ["META TK AD", "TK AD", "TUKTUK AD", "META_TK_AD", "AD TUKTUK", "AD TK"]);
  const colTkNR   = _metaOptHeader(rows, ["META TK N+R", "TK N+R", "TUKTUK N+R", "META_TK_NR", "N+R TUKTUK", "N+R TK"]);
  const colTkCars = _metaOptHeader(rows, ["META TK CARS", "TK CARS", "TUKTUK CARS", "META_TK_CARS", "CARS TUKTUK", "CARS TK"]);
  const colTkSH   = _metaOptHeader(rows, ["META TK SH", "TK SH", "TUKTUK SH", "META_TK_SH", "SH TUKTUK", "SH TK", "HORAS TUKTUK"]);
  const data = rows.map(row => {
    const clid       = _clidStr(row["CLID"] || row["clid"] || "");
    // Captura PARTNER en cualquier casing del Excel
    const partnerXls = String(row["PARTNER"] || row["Partner"] || row["partner"] || "").trim();
    const partner    = (clid && STATE.CLID_MAP[clid]) || partnerXls || clid || "";
    // KAM: 1) lookup en partners (canonico), 2) columna KAM del Excel, 3) vacio.
    // Antes solo se usaba (1) -> partners nuevos sin registro en tabla partners
    // quedaban con kam="" en BD y aparecian como "sin meta asignada" por KAM.
    const kamXls     = String(row["KAM"] || row["Kam"] || row["kam"] || "").trim();
    const kam        = (clid && STATE.KAM_MAP[clid]) || kamXls || "";
    const o = {
      clid, partner, kam,
      // Mes CANÓNICO (ENERO…DICIEMBRE, "SETIEMBRE"/"September" → SEPTIEMBRE):
      // un mismo mes escrito de dos formas quedaba en dos filas y la app los
      // trataba como meses distintos. En mayúsculas como siempre.
      mes:  mesCanonico(row["MES"] || row["Mes"] || ""),
      city: normCity(row["CIUDAD"] || row["Ciudad"]),
      meta_active_drivers: toN(row["ACTIVE DRIVERS"] || row["Active Drivers"] || 0),
      meta_nr:             toN(row["N+R"] || row["n+r"] || 0),
      meta_supply_hours:   toN(row["SUPPLY HOURS"] || row["Supply Hours"] || 0)
    };
    // Columnas opcionales (solo si su header está en el archivo). Blank → null.
    // AÑO (B1): mes_year es NOT NULL y parte de la UNIQUE desde 2026-09-23.
    // Sin columna AÑO (o con la celda vacía) se usa el año de la ocurrencia de
    // ese mes más cercana a hoy — en diciembre, ENERO es del año siguiente — y
    // se le pide confirmación al usuario más abajo, ANTES de escribir.
    const _an = anioParaFilaMeta(o.mes, colYear ? row[colYear] : null, _hoyLima);
    o.mes_year = _an.anio;
    if (_an.derivado) _derivados.set(o.mes, _an.anio);
    if (colShcar)  o.meta_sh_car      = _metaBlankNull(row[colShcar]);
    if (colAcc)    o.meta_acceptance  = _metaBlankNull(row[colAcc]);
    if (colUtil)   o.meta_utilization = _metaBlankNull(row[colUtil]);
    if (colTkAD)   o.meta_tk_ad       = _metaBlankNull(row[colTkAD]);
    if (colTkNR)   o.meta_tk_nr       = _metaBlankNull(row[colTkNR]);
    if (colTkCars) o.meta_tk_cars     = _metaBlankNull(row[colTkCars]);
    if (colTkSH)   o.meta_tk_sh       = _metaBlankNull(row[colTkSH]);
    return o;
  }).filter(r => {
    if (r.clid === null) {
      // CLID en notacion cientifica -> degradado, no recuperable
      skippedBadClid.push({ row: r });
      return false;
    }
    if (!r.partner || !r.mes) return false;
    if (!r.clid) return false;
    if (r.mes_year == null) {
      skippedNoYear.push(r.mes);
      return false;
    }
    if (!r.city) {
      skippedNoCity.push({ partner: r.partner, clid: r.clid, mes: r.mes });
      return false;
    }
    return true;
  });

  if (skippedBadClid.length) {
    showBanner(false,
      t("subida.clidCientifico", { n: skippedBadClid.length })
    );
    if (DEBUG) console.error("uploadMetas: CLIDs degradados:", skippedBadClid);
  }
  if (skippedNoCity.length) {
    const sample = skippedNoCity.slice(0, 3).map(s => `${s.partner}·${s.mes}`).join("  |  ");
    showBanner(false,
      t("subida.avisoSinCiudad", { n: skippedNoCity.length, ej: sample }) +
      (skippedNoCity.length > 3 ? "  " + t("subida.verConsola") : "")
    );
    if (DEBUG) console.warn("uploadMetas: filas sin city descartadas:", skippedNoCity);
  }

  if (skippedNoYear.length) {
    // Un mes que no se reconoce y sin AÑO: no se inventa un año, se rechaza.
    throw new ErrorSubida("validacion",
      t("subida.mesSinAnio", { n: skippedNoYear.length, ej: [...new Set(skippedNoYear)].slice(0, 3).join(", ") }));
  }
  if (_derivados.size) {
    const lista = [..._derivados.entries()].map(([m, y]) => `• ${m} ${y}`).join("\n");
    const ok = confirm(t("subida.confirmAnioDerivado", { lista }));
    if (!ok) throw new ErrorSubida("cancelado", t("subida.metasCancelada"));
  }

  // Dedupe por (clid, city, mes, mes_year): mantener la ULTIMA ocurrencia. Postgres falla
  // con "ON CONFLICT DO UPDATE command cannot affect row a second time" si el
  // batch envia 2+ rows que mapean al mismo registro destino (sea por duplicado
  // exacto en el Excel o por constraint UNIQUE en la BD que no incluye `city`).
  const seen     = new Map();   // key -> { row, originalIdx }
  const dupKeys  = [];
  data.forEach((r, idx) => {
    const key = `${r.clid}|||${r.city}|||${r.mes}|||${r.mes_year}`;
    if (seen.has(key)) dupKeys.push({ key, partner: r.partner, city: r.city, mes: `${r.mes} ${r.mes_year}` });
    seen.set(key, r);   // ultima gana
  });
  const deduped = [...seen.values()];

  if (dupKeys.length) {
    const sample = dupKeys.slice(0, 3)
      .map(d => `${d.partner}·${d.city}·${d.mes}`).join("  |  ");
    showBanner(false,
      t("subida.avisoDupMetas", { n: dupKeys.length, ej: sample }) +
      (dupKeys.length > 3 ? "  " + t("subida.verConsolaLista") : "")
    );
    if (DEBUG) console.warn("uploadMetas: duplicados consolidados:", dupKeys);
  }

  // UNIQUE (clid, city, mes, mes_year) desde la migración 2026-09-23: ENERO
  // 2026 y ENERO 2027 son filas distintas. Si la base aún no tiene esa
  // migración, upsertMetas cae a la clave anterior (mismo comportamiento que
  // antes) en vez de fallar con 42P10.
  const { error } = await upsertMetas(sb, deduped);
  if (error) throw error;
}

// ── UPDATE STATE INDEXES ──────────────────────────────────────────────────────
export function updateIndexes() {
  // allDates = TODOS los períodos existentes en la BD para la escala actual
  // (RPC dashboard_dates, cacheado en STATE._allPeriods), NO solo los de la
  // ventana cargada (Fase A3). Esto es lo que alimenta los selectores del
  // sidebar: si se derivara de rawData (ventaneado), el usuario no podría
  // navegar a fechas anteriores a la ventana. Fallback a derivarlo de rawData
  // si la RPC no está disponible → comportamiento idéntico al previo a A3.
  const periods = (STATE._allPeriods || {})[STATE.curMode];
  STATE.allDates = (periods && periods.length)
    ? periods.slice()
    : [...new Set(STATE.rawData.map(r => r.date))].sort();

  // El selector no puede ofrecer un período que el dataset ya descartó por ser
  // un duplicado exacto (ver dropDuplicatePeriods). Pasaba en producción: la
  // RPC listaba 04 y 11 de agosto —copias del lunes siguiente— y al elegirlas
  // el rango no cuadraba con ningún dato propio.
  //
  // Solo se filtran las fechas DENTRO de la ventana cargada, que es donde se
  // puede comprobar la duplicación. Fuera de la ventana la lista queda intacta
  // para no romper la navegación hacia atrás (el motivo de que la RPC exista).
  if (periods && periods.length && STATE.rawData.length) {
    const cargadas = new Set(STATE.rawData.map(r => r.date));
    const desde = [...cargadas].sort()[0];
    STATE.allDates = STATE.allDates.filter(d => d < desde || cargadas.has(d));
  }
  STATE.allPartners = [...new Set(STATE.rawData.map(r => r.partner))].sort();

  // Lista del SIDEBAR = Taxi + los partners que SOLO operan TukTuk.
  //
  // POR QUÉ ESTÁN SEPARADAS: `allPartners` es el universo TAXI y hay código que
  // depende de eso (presentacion2.p2HasTaxi pregunta justamente "¿este partner
  // tiene Taxi?"). Pero la lista de checkboxes del sidebar tiene que poder
  // expresar TODO lo que las vistas muestran.
  //
  // BUG QUE ESTO ARREGLA (caso PIAGGIO, is_tuktuk, 68 AD): los partners
  // solo-TukTuk se excluyen de rawData, así que no llegaban al sidebar. Como el
  // usuario no podía deseleccionarlos, `_lineSelHas` los daba por incluidos
  // SIEMPRE → al elegir un solo partner en las líneas TukTuk/Combinado, los
  // totales seguían sumando los solo-TukTuk de todos los demás. Se veía como
  // "Perú 145" cuando el partner elegido tenía 77.
  // BUG REAL (auditoría ago 2026): esto usaba SIEMPRE el slice tuktuk semanal,
  // aunque STATE.curMode fuera mensual/diario. Un partner solo-TukTuk presente
  // en la ventana mensual/diaria pero ausente de la ventana semanal (o al
  // revés) no entraba al sidebar en esa escala → reaparece la misma clase del
  // bug PIAGGIO, pero solo al mirar mensual/diario.
  const _tkOnly = sliceEscala(STATE, "Tuktuk")
    .map(r => r.partner)
    .filter(p => p && !STATE.allPartners.includes(p));
  STATE.sidebarPartners = [...new Set([...STATE.allPartners, ..._tkOnly])].sort();

  STATE.sidebarPartners.forEach(p => {
    if (!STATE.partnerColors[p]) STATE.partnerColors[p] = hashColor(p);
  });
  // Índices secundarios — todas las consultas frecuentes evitan filter() sobre rawData
  STATE._byDate     = new Map();
  STATE._byPartner  = new Map();
  STATE._byCity     = new Map();
  STATE._byCityDate = new Map();
  STATE._partnerIsFleet = new Map();
  const _kamDeFilas = new Map();   // partner -> kam que venía en la fila (fallback)
  STATE.rawData.forEach(r => {
    // _byDate
    let a = STATE._byDate.get(r.date);
    if (!a) { a = []; STATE._byDate.set(r.date, a); }
    a.push(r);
    // _byPartner
    let b = STATE._byPartner.get(r.partner);
    if (!b) { b = []; STATE._byPartner.set(r.partner, b); }
    b.push(r);
    // _byCity
    let c = STATE._byCity.get(r.city);
    if (!c) { c = []; STATE._byCity.set(r.city, c); }
    c.push(r);
    // _byCityDate
    const cdKey = `${r.city}|||${r.date}`;
    let d = STATE._byCityDate.get(cdKey);
    if (!d) { d = []; STATE._byCityDate.set(cdKey, d); }
    d.push(r);
    // KAM que trae la FILA. Se junta acá pero NO se escribe todavía en
    // _partnerKAM: es solo el fallback de menor prioridad (ver _buildPartnerKAM
    // al final de la función). Primer valor no vacío gana.
    if (r.kam && !_kamDeFilas.has(r.partner)) _kamDeFilas.set(r.partner, r.kam);
    // _partnerIsFleet: true si ALGUNA fila del partner es Fleet. Usa rowIsFleet
    // (flag del fleetroom por db_id, o del CLID como fallback), NO solo CLID_IS_FLEET,
    // para cubrir partners marcados Fleet SOLO a nivel fleetroom (p.ej. KINGO).
    if (!STATE._partnerIsFleet.get(r.partner) && rowIsFleet(r)) {
      STATE._partnerIsFleet.set(r.partner, true);
    }
  });
  // Se arma DESPUÉS del recorrido para que `partners` tenga prioridad sobre el
  // kam de la fila (ver _buildPartnerKAM). Escribirlo dentro del loop era lo que
  // hacía que un partner sin KAM en `partners` siguiera contándose bajo su KAM
  // viejo en todas las vistas menos el sidebar.
  STATE._partnerKAM = _buildPartnerKAM(_kamDeFilas);
  // Y se rehace KAM_PARTNERS con el mapa ya armado. El rebuild anterior corre
  // ANTES de este punto (junto al override de flotas), cuando _partnerKAM todavía
  // es el de la carga previa o null — sin esta segunda pasada, los grupos del
  // sidebar y el KAM que ven las vistas podían discrepar en la primera carga.
  // Es barato: recorre KAM_MAP y flotasMap, no las filas.
  if (typeof rebuildKAMPartners === "function") rebuildKAMPartners();
  STATE._apdFull = null;   // dataset cambió → invalidar agregado completo
  clearAggCache();
}

// ── HELPERS DE ACCESO ─────────────────────────────────────────────────────────
// Garantiza que los índices secundarios existan antes de leerlos. Si un caller
// se ejecuta antes que updateIndexes (race condition o cache stale), construye
// los índices on-demand. Es no-op si ya están listos.
export function ensureIndexes() {
  if (!STATE._byCity || !STATE._byDate) updateIndexes();
}

// Construye el mapa partner -> KAM con la precedencia del CONTRATO del proyecto:
// la tabla `partners` es la FUENTE DE VERDAD; el `kam` que viene en la fila de
// rendimiento es solo un fallback para CLIDs que no están en `partners`.
//
// BUG QUE ESTO ARREGLA (sep 2026). Había DOS definiciones del mismo dato:
// `rebuildKAMPartners` lo derivaba de `partners` y `updateIndexes` lo derivaba
// del `kam` de la fila. Coincidían mientras `partners.kam` estuviera cargado,
// porque el loader ya hace `kam: KAM_MAP[clid] || r.kam`. Divergían justo cuando
// `partners.kam` está VACÍO: ahí la fila conserva el KAM viejo que venía en el
// Excel, así que el sidebar mostraba el partner bajo "No KAM" mientras
// Rendimiento, Metas y la Calculadora lo seguían contando bajo su KAM anterior.
// Con una sola definición eso no puede volver a pasar.
//
// `kamDeFilas` es opcional: cuando updateIndexes ya recorrió las filas lo pasa
// armado; el camino lazy lo omite y se queda solo con `partners`.
export function _buildPartnerKAM(kamDeFilas) {
  const map = new Map();
  Object.entries(STATE.KAM_MAP || {}).forEach(([clid, kam]) => {
    const p = STATE.CLID_MAP[clid];
    if (!p) return;
    const kamT = (kam || "").trim();
    // Un mismo NOMBRE de partner puede tener varios CLIDs (uno por ciudad, o por
    // razón social). Un KAM real siempre le gana a SIN_KAM, sin importar el
    // orden de las claves del objeto.
    const previo = map.get(p);
    if (previo && previo !== SIN_KAM) return;
    if (previo === SIN_KAM && !kamT) return;
    map.set(p, kamT || SIN_KAM);
  });
  // Fallback SOLO para partners que no están en `partners` (los 16 CLIDs sueltos
  // de producción): ahí el kam de la fila es la única información que hay.
  (kamDeFilas || new Map()).forEach((kam, partner) => {
    const kn = normKamValor(kam);
    if (!map.has(partner) && kn) map.set(partner, kn);
  });
  return map;
}

// KAM de un partner. TRES resultados distintos, no dos:
//
//   "Manuel"  → está en `partners` y tiene KAM asignado.
//   "No KAM"  → está en `partners` y su KAM está VACÍO. Es un hecho conocido,
//               no una ausencia de información: hay que poder filtrarlo.
//   ""        → no está en `partners`. Acá SÍ falta información, y el llamador
//               tiene que poder caer a `flotas` o al KAM del Excel antes de
//               darlo por huérfano. Devolver "No KAM" en este caso taparía ese
//               fallback y le robaría el KAM a partners que sí lo tienen en
//               `flotas`.
export function getKAMForPartner(partner) {
  if (STATE._partnerKAM?.has(partner)) return STATE._partnerKAM.get(partner);
  // Lazy-build _partnerKAM si fue invalidado o aun no construido (O(n) una sola vez,
  // luego O(1) en lookups subsecuentes). Evita el find() lineal en hot paths.
  if (!STATE._partnerKAM) STATE._partnerKAM = _buildPartnerKAM();
  return STATE._partnerKAM.get(partner) || "";
}

// Partner es Fleet si ALGUNA de sus filas es Fleet (rowIsFleet: flag del fleetroom
// por db_id, o del CLID como fallback). Cubre partners marcados Fleet a nivel
// fleetroom O a nivel CLID. Memoizado en updateIndexes (_partnerIsFleet); si el mapa
// aún no existe, se arma una vez escaneando las filas (mismo criterio, sin re-escaneo
// por-llamada: solo contiene entradas true, ausente = no-fleet).
export function isFleetPartner(partner) {
  if (!STATE._partnerIsFleet) {
    STATE._partnerIsFleet = new Map();
    const rows = STATE.rawDataFull || STATE.rawData || [];
    for (const r of rows) if (rowIsFleet(r)) STATE._partnerIsFleet.set(r.partner, true);
  }
  return STATE._partnerIsFleet.get(partner) || false;
}

export function getFilteredByDateRange(from, to) {
  if (!STATE._byDate || !STATE._byDate.size) {
    return STATE.rawData.filter(r => r.date >= from && r.date <= to);
  }
  const rows = [];
  for (const [date, arr] of STATE._byDate) {
    if (date >= from && date <= to) rows.push(...arr);
  }
  return rows;
}

// ── AGGREGATION (full precision, no intermediate rounding) ────────────────────
// getFiltered() definido mas abajo (version cacheada). La version sin cache fue
// removida porque era sobrescrita silenciosamente por la cacheada al final del
// archivo, causando confusion al editar.

// Step 1: dedup by partner+city+date (consolidates multiple CLIDs)
// Step 2: collapse into partner+date (sums across cities)
export function aggPD(data) {
  const s1 = {};
  data.forEach(r => {
    const k = `${r.partner}|||${r.city}|||${r.date}`;
    if (!s1[k]) s1[k] = { partner: r.partner, kam: r.kam, city: r.city, date: r.date,
      ad: 0, np: 0, ns: 0, re: 0, sh: 0, co: 0, tr: 0 };
    const e = s1[k];
    e.ad += r.activeDrivers; e.np += r.newPartner; e.ns += r.newService;
    e.re += r.reactivated;   e.sh += r.supplyHours; e.co += r.commission; e.tr += r.trips;
  });
  const s2 = {};
  Object.values(s1).forEach(r => {
    const k = `${r.partner}|||${r.date}`;
    if (!s2[k]) s2[k] = { partner: r.partner, kam: r.kam, date: r.date,
      activeDrivers: 0, newPartner: 0, newService: 0,
      reactivated: 0, supplyHours: 0, commission: 0, trips: 0 };
    const e = s2[k];
    e.activeDrivers += r.ad; e.newPartner += r.np; e.newService += r.ns;
    e.reactivated   += r.re; e.supplyHours += r.sh; e.commission += r.co; e.trips += r.tr;
  });
  return Object.values(s2).sort((a, b) => a.date.localeCompare(b.date));
}

// date → partner → metrics  (for chart series)
export function aggDate(data) {
  const s1 = {};
  data.forEach(r => {
    const k = `${r.partner}|||${r.city}|||${r.date}`;
    if (!s1[k]) s1[k] = { partner: r.partner, date: r.date,
      ad: 0, np: 0, ns: 0, re: 0, sh: 0, co: 0, tr: 0 };
    const e = s1[k];
    e.ad += r.activeDrivers; e.np += r.newPartner; e.ns += r.newService;
    e.re += r.reactivated;   e.sh += r.supplyHours; e.co += r.commission;
    e.tr += r.trips || 0;
  });
  const m = {};
  Object.values(s1).forEach(r => {
    if (!m[r.date]) m[r.date] = {};
    if (!m[r.date][r.partner]) m[r.date][r.partner] = {
      activeDrivers: 0, newPartner: 0, newService: 0,
      reactivated: 0, supplyHours: 0, commission: 0, trips: 0 };
    const e = m[r.date][r.partner];
    e.activeDrivers += r.ad; e.newPartner += r.np; e.newService += r.ns;
    e.reactivated   += r.re; e.supplyHours += r.sh; e.commission += r.co;
    e.trips         += r.tr;
  });
  return m;
}

// date → {ad, nr, sh}  (for city line charts)
export function aggCityDate(data) {
  const s1 = {};
  data.forEach(r => {
    const k = `${r.partner}|||${r.city}|||${r.date}`;
    if (!s1[k]) s1[k] = { date: r.date, ad: 0, nr: 0, sh: 0, tr: 0 };
    s1[k].ad += r.activeDrivers;
    s1[k].nr += r.newPartner + r.newService + r.reactivated;
    s1[k].sh += r.supplyHours;
    s1[k].tr += r.trips || 0;
  });
  const m = {};
  Object.values(s1).forEach(r => {
    if (!m[r.date]) m[r.date] = { ad: 0, nr: 0, sh: 0, tr: 0 };
    m[r.date].ad += r.ad; m[r.date].nr += r.nr; m[r.date].sh += r.sh; m[r.date].tr += r.tr;
  });
  return m;
}

// ── FILTROS CENTRALIZADOS ─────────────────────────────────────────────────────
// Lectura unica de los inputs del sidebar. Usar SIEMPRE en lugar de leer el DOM
// directo desde cada modulo: si cambia el HTML, solo se actualiza aqui.
export function getCurrentFilters() {
  return {
    city: document.getElementById("cityFilter")?.value || "all",
    from: document.getElementById("dateFrom")?.value   || "",
    to:   document.getElementById("dateTo")?.value     || "",
    kam:  document.getElementById("kamFilter")?.value  || "all",
    selected: getSel()
  };
}

// ── AGGREGATION CACHE ─────────────────────────────────────────────────────────
// LRU de 4 slots. Evita re-computar cuando se alterna entre filtros recientes
// (ej. usuario cambia ciudad A -> B -> A, o vuelve a un tab con filtros previos).
// El slot 0 es el "actual" — aggPDc/aggDatec/aggCityDatec lo usan para sub-caches.
export const _CACHE_SIZE = 4;
export const _CACHE = [];   // [{ key, filtered, pd, byDate, cityByDate }, ...] (slot 0 = most recent)

export function _filterKey() {
  const f = getCurrentFilters();
  return `${STATE.curMode}|${f.city}|${f.from}|${f.to}|${f.selected.slice().sort().join(",")}`;
}

export function clearAggCache() { _CACHE.length = 0; }

// Slot "current" (top of LRU). Mantiene compatibilidad con aggPDc/aggDatec/aggCityDatec
// que comparaban contra _C.filtered. Se actualiza al final de getFiltered().
export const _C = { filtered: null, pd: null, byDate: null, cityByDate: {} };

export function getFiltered() {
  const key = _filterKey();
  // Hit en LRU: promover a slot 0 y restaurar _C
  const hitIdx = _CACHE.findIndex(s => s.key === key);
  if (hitIdx >= 0) {
    const slot = _CACHE[hitIdx];
    if (hitIdx > 0) {
      _CACHE.splice(hitIdx, 1);
      _CACHE.unshift(slot);
    }
    _C.filtered   = slot.filtered;
    _C.pd         = slot.pd;
    _C.byDate     = slot.byDate;
    _C.cityByDate = slot.cityByDate;
    return slot.filtered;
  }

  const f = getCurrentFilters();
  const selSet = new Set(f.selected);

  // Usar índice por fecha si está disponible (O(log n) en lugar de O(n))
  let rows;
  if (STATE._byDate && STATE._byDate.size) {
    rows = [];
    for (const [date, arr] of STATE._byDate) {
      if (date >= f.from && date <= f.to) rows.push(...arr);
    }
    if (f.city !== "all") rows = rows.filter(r => r.city === f.city);
    rows = rows.filter(r => selSet.has(r.partner));
  } else {
    rows = STATE.rawData.filter(r =>
      (f.city === "all" || r.city === f.city) &&
      r.date >= f.from && r.date <= f.to &&
      selSet.has(r.partner)
    );
  }

  // Crear nuevo slot y meterlo al frente
  const slot = { key, filtered: rows, pd: null, byDate: null, cityByDate: {} };
  _CACHE.unshift(slot);
  if (_CACHE.length > _CACHE_SIZE) _CACHE.length = _CACHE_SIZE;

  _C.filtered   = rows;
  _C.pd         = null;
  _C.byDate     = null;
  _C.cityByDate = {};
  return rows;
}

export function aggPDc(data) {
  if (data === _C.filtered) {
    if (!_C.pd) _C.pd = aggPD(data);
    // Sincronizar con el slot 0 para que el LRU conserve los sub-caches
    if (_CACHE[0]) _CACHE[0].pd = _C.pd;
    return _C.pd;
  }
  return aggPD(data);
}

export function aggDatec(data) {
  if (data === _C.filtered) {
    if (!_C.byDate) _C.byDate = aggDate(data);
    if (_CACHE[0]) _CACHE[0].byDate = _C.byDate;
    return _C.byDate;
  }
  return aggDate(data);
}

export function aggCityDatec(data, cityKey) {
  if (data === _C.filtered) {
    if (!_C.cityByDate[cityKey]) _C.cityByDate[cityKey] = aggCityDate(data);
    if (_CACHE[0]) _CACHE[0].cityByDate = _C.cityByDate;
    return _C.cityByDate[cityKey];
  }
  return aggCityDate(data);
}

// ── LOGOS DE PARTNERS (sep 2026) ────────────────────────────────────────────
// Carga DIFERIDA de `partner_logos`: no viaja en el arranque (ver el porqué en
// migrations/2026-09-05_partner_logos.sql). La llaman Presentación y
// Configuración, que son las dos únicas pantallas que los muestran.
//
// Indexado por NOMBRE de partner y no por CLID porque así lo consume la
// carátula del deck, que trabaja con nombres. Un partner con varios CLIDs
// comparte el nombre: gana el último cargado, que es lo esperable (es el mismo
// logo).
let _logosPromise = null;
export function ensurePartnerLogos(force) {
  if (force) { _logosPromise = null; STATE._logosCargados = false; }
  if (_logosPromise) return _logosPromise;
  _logosPromise = (async () => {
    try {
      const { data, error } = await sb.from("partner_logos").select("clid,data");
      if (error) throw error;
      const map = {};
      (data || []).forEach(r => {
        const nombre = STATE.CLID_MAP?.[r.clid];
        if (nombre) map[nombre] = r.data;
      });
      STATE.partnerLogos = map;
      STATE._logosCargados = true;
    } catch (e) {
      // Nunca bloquear el render: sin logo la carátula usa el monograma.
      if (DEBUG) console.warn("[logos] no se pudieron cargar:", e);
      STATE._logosCargados = true;
    }
  })();
  return _logosPromise;
}

// Redimensiona en el NAVEGADOR antes de subir. Sin esto entraría el archivo tal
// cual salió de la cámara o del diseñador (varios MB) a una tabla que se lee
// entera; el CHECK de 400 kB de la migración lo rechazaría y el KAM vería un
// error críptico en vez de un logo.
export function _logoAImagen(file, maxPx = 240) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type))
      return reject(new Error(t("logo.errFormato")));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error(t("subida.noSeLeyo")));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error(t("logo.errNoImagen")));
      img.onload = () => {
        const esc = Math.min(1, maxPx / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * esc));
        const h = Math.max(1, Math.round(img.height * esc));
        const cv = document.createElement("canvas");
        cv.width = w; cv.height = h;
        cv.getContext("2d").drawImage(img, 0, 0, w, h);
        // PNG conserva la transparencia (los logos suelen venir con fondo
        // transparente y sobre la carátula OSCURA un fondo blanco se ve como un
        // recuadro). JPEG no la tiene, así que solo se usa si el original ya
        // era JPEG.
        const mime = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
        resolve({ mime, data: cv.toDataURL(mime, 0.92) });
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

export async function guardarLogoPartner(clid, file) {
  const { mime, data } = await _logoAImagen(file);
  if (data.length > 400000) throw new Error(t("logo.errPesada"));
  const { error } = await sb.from("partner_logos")
    .upsert({ clid, mime, data, updated_at: new Date().toISOString() }, { onConflict: "clid" });
  if (error) throw error;
  const nombre = STATE.CLID_MAP?.[clid];
  if (nombre) STATE.partnerLogos[nombre] = data;
}

export async function borrarLogoPartner(clid) {
  const { error } = await sb.from("partner_logos").delete().eq("clid", clid);
  if (error) throw error;
  const nombre = STATE.CLID_MAP?.[clid];
  if (nombre) delete STATE.partnerLogos[nombre];
}
