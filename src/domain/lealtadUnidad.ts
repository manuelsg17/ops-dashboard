// domain/lealtadUnidad.ts — Arma las unidades del Programa de lealtad desde filas de la base.
// PURO: sin STATE, DOM ni red. Lo alimenta src/lealtadData.ts (que lee Supabase y el STATE de rendimiento).
//
// Reglas de este módulo (la rúbrica vive en domain/lealtad.ts):
//  - Un pilar SIN insumo es null ("falta insumo"), nunca Bronce silencioso.
//  - Calls: solo cuentan los reportes 'validado'. Un 'enviado' queda como pendiente de validar.
//  - Mystery Shopper: se califica con las 3 pruebas; con menos queda null (con el avance a la vista).
//  - Comms: pilar por partner (clid) = comunicaciones del mes de los db_id de lealtad_parks con cuenta_comms.
//  - Social: pilar por partner = el mayor score de sus redes.
//  - La categoría manual del KAM (lealtad_manual) manda sobre la calculada.
//  - Performance es un insumo aparte: ver calcularPerformance (fórmula documentada abajo).

import {
  PILARES, catCalls, catStrikes, catUfc, segmentoUfc, catMystery, catComms, catSocial, catPerformance,
  resolverCat, categoriaFinal, grupoLanding, type Cat, type Pilar, type Tipo, type GrupoLanding, type PruebaMs, type MetaPar
} from "./lealtad";
import { MES_NOMBRES } from "../core/meses";
import { tasaAcum, sumarTasa, leerTasa } from "./metrics";

// ── Filas de la base (solo las columnas que se usan) ────────────────────────────────────────────
export type FilaUnidad = { mes: string; clid: string; ciudad: string; partner: string; tipo: Tipo; kam: string | null; ad: number | null; contacto_ms?: string | null };
export type FilaLlamadas = {
  mes: string; clid: string; ciudad: string;
  llamadas_nuevos: number | null; conv_nuevos: number | null; llamadas_react: number | null; conv_react: number | null;
  drive_url: string | null; estado: "borrador" | "enviado" | "corregir" | "validado"; nota_kam: string | null;
  enviado_at?: string | null; validado_at?: string | null;
};
export type FilaStrike = { clid: string; ciudad: string; strikes: number; nota?: string | null };
export type FilaMystery = {
  clid: string; prueba: number; minutos: number | null; calidad: number | null; nota: number | null;
  respuestas?: { cero?: string | null } & Record<string, unknown>;
  hub_nombre?: string; fecha?: string; canal?: string; feedback?: string | null; capturas?: string[];
};
export type FilaComm = { db_id: string };           // ya filtradas al mes evaluado
export type FilaPark = { clid: string; db_id: string; ciudad: string; cuenta_comms: boolean };
export type FilaRed = { clid: string; red: string; score: number | null };
export type FilaUfc = { clid: string; ciudad: string; total_ufc: number };
export type FilaManual = { clid: string; ciudad: string; pilar: Pilar; cat: Cat; nota?: string | null };

export type ParteMeta = { id: string; meta: number | null; real: number | null; cumple: boolean };
export type PerformanceUnidad = { tipo: Tipo; partes: ParteMeta[]; cumplidas: number; cat: Cat | null; incompleta: boolean };

export type Insumos = {
  unidades: FilaUnidad[]; llamadas: FilaLlamadas[]; strikes: FilaStrike[]; mystery: FilaMystery[];
  comunicaciones: FilaComm[]; parks: FilaPark[]; redes: FilaRed[]; ufc: FilaUfc[]; manual: FilaManual[];
  /** clave unidad (`idUnidad`) → performance calculada; ausente o null = sin metas / sin datos del mes. */
  performance: Map<string, PerformanceUnidad | null>;
  /** Total de comunicaciones del mes: lo reporta el partner (con Drive) y lo valida el KAM, o lo carga el KAM.
   *  Manda sobre el conteo de envíos. Solo cuenta si está validado; sin `estado` = carga vieja, validada. */
  commsMes?: { clid: string; total: number | null; estado?: string | null }[];
};

/** Texto traducible: clave i18n (`lea.det.*`) + parámetros. La vista lo pasa por t(). */
export type Detalle = { k: string; p?: Record<string, string | number> };

export type CeldaPilar = { cat: Cat | null; calc: Cat | null; manual: boolean; notaManual: string | null; detalle: Detalle };

export type UnidadReal = {
  id: string; clid: string; ciudad: string; partner: string; kam: string; tipo: Tipo; ad: number | null;
  pilares: Record<Pilar, CeldaPilar>;
  final: Cat | null; grupo: GrupoLanding;
  /** Reporte de llamadas del partner (si lo hay), con su estado. */
  llamadas: FilaLlamadas | null;
  insumos: {
    efectivas: number | null; pctNuevos: number | null; pctReact: number | null; cuentaNuevos: boolean; cuentaReact: boolean;
    strikes: number | null; ufcPct: number | null; ms: PruebaMs[]; msHechas: number; msPromedio: number | null;
    comms: number | null; social: number | null; perf: PerformanceUnidad | null;
  };
};

export const idUnidad = (clid: string, ciudad: string) => `${clid}|${normCiudad(ciudad)}`;
export const normCiudad = (c: string) => String(c || "").trim().toUpperCase();

// ── Meses ──────────────────────────────────────────────────────────────────────────────────────
/** "2026-11-01" → "2026-11" (así guarda rendimiento_mensual su columna `mes`). */
export const mesIso = (mes: string) => mes.slice(0, 7);
/** "2026-11-01" → { nombre: "NOVIEMBRE", anio: 2026 } (así guarda `metas.mes` + `mes_year`). */
export function mesMeta(mes: string): { nombre: string; anio: number } {
  const [y, m] = mes.split("-").map(Number);
  return { nombre: MES_NOMBRES[(m || 1) - 1], anio: y };
}
/** Primer día del mes siguiente / anterior (YYYY-MM-01), sin pasar por husos horarios. */
export function mesMas(mes: string, delta: number): string {
  const [y, m] = mes.split("-").map(Number);
  const n = (y * 12 + (m - 1)) + delta;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}-01`;
}
/** El mes que se está evaluando hoy: el anterior al actual (a diciembre se evalúa noviembre). */
export function mesEvaluadoPorDefecto(hoy = new Date()): string {
  return mesMas(`${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}-01`, -1);
}

// ── Performance ─────────────────────────────────────────────────────────────────────────────────
/** Filas de rendimiento mensual (ya mapeadas por la app) que necesita la fórmula. */
export type FilaRend = {
  clid: string; city: string; date: string;
  activeDrivers?: number; supplyHours?: number; newPartner?: number; newService?: number; reactivated?: number;
  trips?: number; acceptanceRate?: number | null; internalFleetSh?: number; ownedFleetActiveCars?: number;
};
export type FilaMeta = {
  clid: string; city: string; mes: string; mYear: number | null;
  mA?: number; mNR?: number; mH?: number; mSHcar?: number | null; mAcc?: number | null; mUtil?: number | null;
};

/**
 * FÓRMULA DE PERFORMANCE (MES CERRADO), misma que Desempeño/Metas:
 *  - Agregadores: meta paraguas de la Calculadora (`metas.meta_active_drivers`, `meta_nr`, `meta_supply_hours`,
 *    que ya incluyen TukTuk; un 0 cuenta como "sin meta") contra el resultado COMBINADO (Taxi + TukTuk) del mes en
 *    rendimiento_mensual de ese partner-ciudad: AD = suma de conductores activos del mes, N+R = nuevos por partner +
 *    nuevos por servicio + reactivados, SH = horas de conexión. Cada meta cumple si real / meta ≥ 95 %.
 *    3 cumplidas = Oro, 2 = Plata, menos = Bronce (catPerformance).
 *  - Fleet: SH por auto (Σ horas internas / Σ autos propios) y Aceptación (Σ tasa × viajes / Σ viajes, en %) del slice
 *    Fleet, contra `meta_sh_car` y `meta_acceptance`; cumple si real ≥ meta (100 %). La Utilización NO tiene medición
 *    automática en el dashboard (la app la muestra "solo meta"): si la cuenta tiene meta de utilización el pilar queda
 *    sin calcular (null) y el KAM pone la categoría; así Fleet nunca queda topado en Plata en silencio.
 *  - Sin ninguna meta del mes, o sin filas de rendimiento del mes en la escala mensual → null (falta insumo).
 */
export function calcularPerformance(
  u: Pick<FilaUnidad, "clid" | "ciudad" | "tipo">, mes: string,
  rend: { comb: FilaRend[]; fleet: FilaRend[] }, metas: FilaMeta[]
): PerformanceUnidad | null {
  const iso = mesIso(mes), { nombre, anio } = mesMeta(mes), ciudad = normCiudad(u.ciudad);
  const cuenta = (r: { clid: string; city: string }) => r.clid === u.clid && normCiudad(r.city) === ciudad;
  const metasU = metas.filter(m => cuenta(m) && m.mes === nombre && (m.mYear == null || m.mYear === anio));
  if (!metasU.length) return null;
  const suma = (k: (m: FilaMeta) => number | null | undefined) => {
    const v = metasU.map(k).filter((x): x is number => typeof x === "number" && !isNaN(x));
    return v.length ? v.reduce((s, x) => s + x, 0) : null;
  };
  const sinCero = (v: number | null) => (v == null || v === 0 ? null : v);
  const delMes = (rows: FilaRend[]) => rows.filter(r => cuenta(r) && String(r.date).slice(0, 7) === iso);

  if (u.tipo === "fleet") {
    const rows = delMes(rend.fleet);
    if (!rows.length) return null;
    let intSh = 0, owned = 0;
    const acc = tasaAcum();
    for (const r of rows) { intSh += r.internalFleetSh || 0; owned += r.ownedFleetActiveCars || 0; sumarTasa(acc, r.acceptanceRate, r.trips); }
    const tasa = leerTasa(acc);
    const mUtil = suma(m => m.mUtil);
    const partes: ParteMeta[] = [
      par("shCar", suma(m => m.mSHcar), owned > 0 ? intSh / owned : null, 1),
      par("accept", suma(m => m.mAcc), tasa == null ? null : tasa * 100, 1),
      par("util", mUtil, null, 1)
    ];
    const incompleta = mUtil != null;
    const perf = catPerformance(partes.map(p => ({ meta: p.meta, real: p.real })), "fleet");
    if (!perf) return null;
    return { tipo: "fleet", partes, cumplidas: perf.cumplidas, cat: incompleta ? null : perf.cat, incompleta };
  }

  const rows = delMes(rend.comb);
  if (!rows.length) return null;
  const ad = rows.reduce((s, r) => s + (r.activeDrivers || 0), 0);
  const sh = rows.reduce((s, r) => s + (r.supplyHours || 0), 0);
  const nr = rows.reduce((s, r) => s + (r.newPartner || 0) + (r.newService || 0) + (r.reactivated || 0), 0);
  const partes: ParteMeta[] = [
    par("ad", sinCero(suma(m => m.mA)), ad, 0.95), par("sh", sinCero(suma(m => m.mH)), sh, 0.95), par("nr", sinCero(suma(m => m.mNR)), nr, 0.95)
  ];
  const perf = catPerformance(partes.map(p => ({ meta: p.meta, real: p.real })), "agregador");
  if (!perf) return null;
  return { tipo: "agregador", partes, cumplidas: perf.cumplidas, cat: perf.cat, incompleta: false };
}
function par(id: string, meta: number | null, real: number | null, umbral: number): ParteMeta {
  const p: MetaPar = { meta, real };
  const cumple = !(p.meta == null || p.real == null || p.meta === 0 || p.real === 0) && p.real / p.meta >= umbral;
  return { id, meta, real, cumple };
}

// ── Armado de unidades ──────────────────────────────────────────────────────────────────────────
const clave = (clid: string, ciudad: string) => idUnidad(clid, ciudad);

function pruebaMs(f: FilaMystery): PruebaMs {
  const cero = f.respuestas && typeof f.respuestas.cero === "string" && f.respuestas.cero ? f.respuestas.cero : null;
  if (cero) return { minutos: "no respondió", calidad: 0 };
  return { minutos: f.minutos, calidad: f.calidad };
}

export function construirUnidadesReales(x: Insumos): UnidadReal[] {
  const llamadas = new Map(x.llamadas.map(l => [clave(l.clid, l.ciudad), l]));
  const strikes = new Map(x.strikes.map(s => [clave(s.clid, s.ciudad), s]));
  const ufc = new Map(x.ufc.map(u => [clave(u.clid, u.ciudad), u]));
  const manual = new Map(x.manual.map(m => [`${clave(m.clid, m.ciudad)}|${m.pilar}`, m]));
  const msPorClid = new Map<string, FilaMystery[]>();
  for (const m of x.mystery) (msPorClid.get(m.clid) || msPorClid.set(m.clid, []).get(m.clid)!).push(m);
  const redesPorClid = new Map<string, (number | null)[]>();
  for (const r of x.redes) (redesPorClid.get(r.clid) || redesPorClid.set(r.clid, []).get(r.clid)!).push(r.score);
  // Comms por partner (clid): parks que cuentan, y cuántos envíos tuvo cada db_id en el mes.
  const enviosPorDb = new Map<string, number>();
  for (const c of x.comunicaciones) enviosPorDb.set(c.db_id, (enviosPorDb.get(c.db_id) || 0) + 1);
  const commsPorClid = new Map<string, number | null>();
  for (const p of x.parks) {
    if (!p.cuenta_comms) continue;
    commsPorClid.set(p.clid, (commsPorClid.get(p.clid) || 0) + (enviosPorDb.get(p.db_id) || 0));
  }
  // Reporte del partner sin validar: el pilar queda pendiente (no cae al conteo de envíos).
  const commsEnRevision = new Map<string, string>();
  for (const c of x.commsMes || []) {
    if (!c.estado || c.estado === "validado") commsPorClid.set(c.clid, c.total);
    else { commsPorClid.delete(c.clid); commsEnRevision.set(c.clid, c.estado); }
  }

  return x.unidades.map(u => {
    const id = clave(u.clid, u.ciudad);
    const celdas = {} as Record<Pilar, CeldaPilar>;
    const poner = (p: Pilar, calc: Cat | null, detalle: Detalle) => {
      const man = manual.get(`${id}|${p}`);
      const r = resolverCat(calc, man?.cat ?? null);
      celdas[p] = { cat: r.cat, calc, manual: r.manual, notaManual: man?.nota ?? null, detalle };
    };

    // Performance (insumo aparte)
    const perf = x.performance.get(id) ?? null;
    poner("performance", perf?.cat ?? null,
      !perf ? { k: "lea.det.perfSin" }
        : perf.incompleta ? { k: "lea.det.perfUtil", p: { n: perf.cumplidas } }
        : { k: "lea.det.perf", p: { n: perf.cumplidas } });

    // Calls (agregadores) / Strikes (Fleet)
    const ll = llamadas.get(id) ?? null;
    let efectivas: number | null = null, pctNuevos: number | null = null, pctReact: number | null = null;
    let cuentaNuevos = false, cuentaReact = false, strikesN: number | null = null;
    if (u.tipo === "fleet") {
      strikesN = strikes.get(id)?.strikes ?? null;
      poner("calls", catStrikes(strikesN), strikesN == null ? { k: "lea.det.strikesSin" } : { k: "lea.det.strikes", p: { n: strikesN } });
    } else if (ll && ll.estado === "validado") {
      const c = catCalls({ ad: u.ad || 0, llamadasNuevos: ll.llamadas_nuevos, convNuevos: ll.conv_nuevos, llamadasReact: ll.llamadas_react, convReact: ll.conv_react });
      if (c) { efectivas = c.efectivas; pctNuevos = c.pctNuevos; pctReact = c.pctReact; cuentaNuevos = c.cuentaNuevos; cuentaReact = c.cuentaReact; }
      poner("calls", c?.cat ?? null, c ? { k: "lea.det.calls", p: { n: c.efectivas, a: pc(c.pctNuevos), b: pc(c.pctReact) } } : { k: "lea.det.callsSin" });
    } else {
      // enviado = pendiente de validar; borrador / corregir / sin reporte = falta insumo.
      poner("calls", null, { k: !ll ? "lea.det.callsSin" : ll.estado === "enviado" ? "lea.det.callsPorValidar" : ll.estado === "corregir" ? "lea.det.callsCorregir" : "lea.det.callsBorrador" });
    }

    // UFC
    const uf = ufc.get(id);
    const uc = uf ? catUfc(uf.total_ufc, u.ad, segmentoUfc(u.tipo, u.ciudad)) : null;
    poner("ufc", uc?.cat ?? null, uc ? { k: "lea.det.ufc", p: { n: pc(uc.pct) } } : { k: "lea.det.ufcSin" });

    // Mystery Shopper (por partner, 3 pruebas)
    const fm = (msPorClid.get(u.clid) || []).slice().sort((a, b) => a.prueba - b.prueba);
    const ms = fm.map(pruebaMs);
    const mc = fm.length >= 3 ? catMystery(ms) : null;
    poner("ms", mc?.cat ?? null, mc ? { k: "lea.det.ms", p: { n: mc.promedio.toFixed(0) } } : { k: "lea.det.msSin", p: { n: fm.length } });

    // Comms (por partner: suma del mes de sus parks)
    const cm = commsPorClid.has(u.clid) ? catComms([commsPorClid.get(u.clid)!], u.tipo) : null;
    const enRev = commsEnRevision.get(u.clid);
    poner("comms", cm?.cat ?? null, cm ? { k: "lea.det.comms", p: { n: cm.total } }
      : enRev === "enviado" ? { k: "lea.det.commsRevision" } : enRev === "corregir" ? { k: "lea.det.commsCorregir" }
      : enRev === "borrador" ? { k: "lea.det.commsBorrador" } : { k: "lea.det.commsSin" });

    // Social Media (mejor red)
    const sc = catSocial(redesPorClid.get(u.clid) || [], u.tipo);
    poner("social", sc?.cat ?? null, sc ? { k: "lea.det.social", p: { n: sc.score } } : { k: "lea.det.socialSin" });

    const cats = Object.fromEntries(PILARES.map(p => [p, celdas[p].cat])) as Record<Pilar, Cat | null>;
    const promedio = fm.length >= 3 ? catMystery(ms)!.promedio : null;
    return {
      id, clid: u.clid, ciudad: u.ciudad, partner: u.partner, kam: u.kam || "", tipo: u.tipo, ad: u.ad,
      pilares: celdas, final: categoriaFinal(cats), grupo: grupoLanding(cats), llamadas: ll,
      insumos: {
        efectivas, pctNuevos, pctReact, cuentaNuevos, cuentaReact, strikes: strikesN,
        ufcPct: uc?.pct ?? null, ms, msHechas: fm.length, msPromedio: promedio,
        comms: cm?.total ?? null, social: sc?.score ?? null, perf
      }
    };
  });
}

const pc = (v: number) => (v * 100).toFixed(1) + "%";
