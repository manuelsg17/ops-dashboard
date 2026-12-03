// lealtadData.ts — Capa de datos del Programa de lealtad: lee y escribe en Supabase y arma las unidades.
// La lógica de decisión vive en domain/lealtad*.ts (pura). Aquí solo hay E/S y el cruce con el STATE
// de rendimiento (escala mensual + metas) para Performance.
import { sb } from "./auth";
import { STATE } from "./core/config";
import { loadMensualIfNeeded, ensureFullRendColumns } from "./data";
import {
  construirUnidadesReales, calcularPerformance, mesMas, mesEvaluadoPorDefecto, idUnidad,
  type Insumos, type UnidadReal, type FilaLlamadas, type FilaMystery, type PerformanceUnidad, type FilaRend, type FilaMeta
} from "./domain/lealtadUnidad";

export type FilaComms = { clid: string; total: number | null; fuente: string; drive_url: string | null; estado: "borrador" | "enviado" | "corregir" | "validado"; nota_kam: string | null; enviado_por?: string | null; enviado_at?: string | null };
export type Cierre = { mes: string; metas_revisadas_por: string | null; metas_revisadas_at: string | null; cerrado_por: string | null; cerrado_at: string | null; foto: unknown } | null;
export type FilaMysteryCompleta = FilaMystery & { mes: string; hub_nombre: string; hub_user?: string; fecha: string; canal: string; feedback: string | null; capturas: string[]; respuestas: Record<string, any>; contacto?: string | null };

export const LEA = {
  mes: mesEvaluadoPorDefecto(),
  cargando: false,
  error: "",
  unidades: [] as UnidadReal[],
  llamadas: [] as FilaLlamadas[],
  /** Reporte de Comms del mes por partner (clid): del partner con Drive o cargado por el KAM. */
  comms: [] as FilaComms[],
  mystery: [] as FilaMysteryCompleta[],
  strikes: [] as { clid: string; ciudad: string; strikes: number; nota?: string | null }[],
  manual: [] as { clid: string; ciudad: string; pilar: string; cat: string; nota?: string | null }[],
  landing: new Map<string, string>(),   // id unidad → grupo
  cierre: null as Cierre,
  contactos: new Map<string, string>(), // clid → contacto_ms
  perfFaltaMetas: false                  // el mes no tiene filas de rendimiento o metas para calcular Performance
};

const MAX = 1000;
async function todo(tabla: string, cols: string, filtro: (q: any) => any): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; ; i += MAX) {
    const { data, error } = await filtro(sb.from(tabla).select(cols)).range(i, i + MAX - 1);
    if (error) throw new Error(`${tabla}: ${error.message}`);
    out.push(...(data || []));
    if (!data || data.length < MAX) break;
  }
  return out;
}

/** Meses con unidades preparadas + el evaluado por defecto, para el selector. */
export async function mesesDisponibles(): Promise<string[]> {
  const s = new Set<string>([mesEvaluadoPorDefecto()]);
  const { data } = await sb.from("lealtad_unidades").select("mes").order("mes", { ascending: false }).limit(2000);
  for (const r of data || []) s.add(String(r.mes).slice(0, 10));
  return [...s].sort().reverse();
}

/** Performance del mes: necesita la escala mensual, sus columnas diferidas (Fleet) y las metas ya cargadas. */
async function performanceDelMes(mes: string, unidades: { clid: string; ciudad: string; tipo: any }[]): Promise<Map<string, PerformanceUnidad | null>> {
  const out = new Map<string, PerformanceUnidad | null>();
  try { await loadMensualIfNeeded(true); await ensureFullRendColumns("mensual"); } catch { /* sin escala mensual: Performance queda sin calcular */ }
  const comb: FilaRend[] = [...(STATE.rawDataMensual || []), ...(STATE.rawDataMensualTuktuk || [])];
  const fleet: FilaRend[] = STATE.rawDataMensualFleet || [];
  const metas: FilaMeta[] = STATE.metasData || [];
  for (const u of unidades) out.set(idUnidad(u.clid, u.ciudad), calcularPerformance(u, mes, { comb, fleet }, metas));
  return out;
}

export async function cargarMes(mes: string = LEA.mes): Promise<void> {
  LEA.mes = mes; LEA.cargando = true; LEA.error = "";
  const sig = mesMas(mes, 1);
  try {
    const porMes = (q: any) => q.eq("mes", mes);
    const [unidades, llamadas, strikes, mystery, parks, redes, ufc, manual, landing, comms, commsMes, cierre] = await Promise.all([
      todo("lealtad_unidades", "*", porMes),
      todo("lealtad_llamadas", "*", porMes),
      todo("lealtad_strikes", "*", porMes),
      todo("lealtad_mystery", "*", porMes),
      todo("lealtad_parks", "*", q => q),
      todo("lealtad_redes", "*", porMes),
      todo("lealtad_ufc", "*", porMes),
      todo("lealtad_manual", "*", porMes),
      todo("lealtad_landing", "*", porMes),
      todo("lealtad_comunicaciones", "db_id", q => q.gte("fecha", mes).lt("fecha", sig)).catch(() => [] as any[]),
      todo("lealtad_comms_mes", "*", porMes).catch(() => [] as any[]),
      sb.from("lealtad_cierre").select("*").eq("mes", mes).maybeSingle().then((r: any) => r.data)
    ]);
    LEA.llamadas = llamadas; LEA.mystery = mystery; LEA.strikes = strikes; LEA.manual = manual; LEA.comms = commsMes;
    LEA.landing = new Map(landing.map((l: any) => [idUnidad(l.clid, l.ciudad), l.grupo]));
    LEA.cierre = cierre || null;
    LEA.contactos = new Map(unidades.filter((u: any) => u.contacto_ms).map((u: any) => [u.clid, u.contacto_ms]));
    const performance = await performanceDelMes(mes, unidades);
    LEA.perfFaltaMetas = unidades.length > 0 && [...performance.values()].every(v => v == null);
    const ins: Insumos = { unidades, llamadas, strikes, mystery, comunicaciones: comms, commsMes, parks, redes, ufc, manual, performance } as Insumos;
    LEA.unidades = construirUnidadesReales(ins);
  } catch (e: any) {
    LEA.error = e?.message || String(e);
  } finally {
    LEA.cargando = false;
  }
}

// ── Escrituras (RLS decide; aquí solo se propagan los errores) ───────────────────────────────────
const ok = (r: { error: any }) => { if (r.error) throw new Error(r.error.message); };

export const prepararMes = async (mes: string): Promise<number> => {
  const { data, error } = await sb.rpc("lealtad_preparar_mes", { p_mes: mes });
  if (error) throw new Error(error.message);
  return Number(data) || 0;
};
export const revisarMetas = async (mes: string, revisadas: boolean) =>
  ok(await sb.from("lealtad_cierre").upsert(
    { mes, metas_revisadas_por: revisadas ? (STATE as any).userEmail : null, metas_revisadas_at: revisadas ? new Date().toISOString() : null }, { onConflict: "mes" }));
export const guardarStrike = async (mes: string, clid: string, ciudad: string, strikes: number | null) =>
  strikes == null
    ? ok(await sb.from("lealtad_strikes").delete().eq("mes", mes).eq("clid", clid).eq("ciudad", ciudad))
    : ok(await sb.from("lealtad_strikes").upsert({ mes, clid, ciudad, strikes }, { onConflict: "mes,clid,ciudad" }));
export const validarLlamadas = async (mes: string, clid: string, ciudad: string) =>
  ok(await sb.from("lealtad_llamadas").update({ estado: "validado", nota_kam: null }).eq("mes", mes).eq("clid", clid).eq("ciudad", ciudad));
export const pedirCorreccion = async (mes: string, clid: string, ciudad: string, nota: string) =>
  ok(await sb.from("lealtad_llamadas").update({ estado: "corregir", nota_kam: nota }).eq("mes", mes).eq("clid", clid).eq("ciudad", ciudad));
export const ponerCategoria = async (mes: string, clid: string, ciudad: string, pilar: string, cat: string | null) =>
  cat
    ? ok(await sb.from("lealtad_manual").upsert({ mes, clid, ciudad, pilar, cat }, { onConflict: "mes,clid,ciudad,pilar" }))
    : ok(await sb.from("lealtad_manual").delete().eq("mes", mes).eq("clid", clid).eq("ciudad", ciudad).eq("pilar", pilar));
export const guardarLanding = async (mes: string, filas: { clid: string; ciudad: string; grupo: string }[]) => {
  ok(await sb.from("lealtad_landing").delete().eq("mes", mes));
  if (filas.length) ok(await sb.from("lealtad_landing").insert(filas.map(f => ({ ...f, mes }))));
};
export const cerrarMes = async (mes: string, foto: unknown) =>
  ok(await sb.from("lealtad_cierre").upsert({ mes, cerrado_por: (STATE as any).userEmail, cerrado_at: new Date().toISOString(), foto }, { onConflict: "mes" }));
export const reabrirMes = async (mes: string) =>
  ok(await sb.from("lealtad_cierre").update({ cerrado_por: null, cerrado_at: null, foto: null }).eq("mes", mes));
export const agregarAlias = async (fuente: string, nombreNorm: string, clid: string) =>
  ok(await sb.from("lealtad_alias").upsert({ fuente, nombre_norm: nombreNorm, clid }, { onConflict: "fuente,nombre_norm" }));
// Carga manual (1ª etapa): UFC, Comms y puntaje de IA de redes. Upsert por la clave de cada tabla.
export const guardarUfcManual = async (mes: string, filas: { clid: string; ciudad: string; total_ufc: number }[]) =>
  ok(await sb.from("lealtad_ufc").upsert(filas.map(f => ({ ...f, mes, fuente: "manual" })), { onConflict: "mes,clid,ciudad" }));
export const guardarCommsManual = async (mes: string, filas: { clid: string; total: number }[]) =>
  ok(await sb.from("lealtad_comms_mes").upsert(filas.map(f => ({ ...f, mes, fuente: "manual", estado: "validado", nota_kam: null })), { onConflict: "mes,clid" }));
export const validarComms = async (mes: string, clid: string) =>
  ok(await sb.from("lealtad_comms_mes").update({ estado: "validado", nota_kam: null }).eq("mes", mes).eq("clid", clid));
export const corregirComms = async (mes: string, clid: string, nota: string) =>
  ok(await sb.from("lealtad_comms_mes").update({ estado: "corregir", nota_kam: nota }).eq("mes", mes).eq("clid", clid));
export const guardarRedesManual = async (mes: string, filas: { clid: string; red: string; score: number; url: string | null; comentario_ia: string | null; nombre_fuente: string }[]) =>
  ok(await sb.from("lealtad_redes").upsert(filas.map(f => ({ ...f, mes })), { onConflict: "mes,clid,red" }));
export const aliasSocial = async (): Promise<Map<string, string>> => {
  const { data } = await sb.from("lealtad_alias").select("nombre_norm,clid").eq("fuente", "social");
  return new Map((data || []).map((a: any) => [a.nombre_norm, a.clid]));
};
export const partnersConClid = async (): Promise<{ clid: string; partner: string }[]> => {
  const { data } = await sb.from("partners").select("clid,partner").order("partner");
  return data || [];
};

// ── Partner: sus unidades (RLS le devuelve solo sus CLIDs) ───────────────────────────────────────
/** Para el portal: unidades visibles + llamadas + Comms + mystery + strikes + categorías, sin envíos/parks (el partner no los lee). */
export async function cargarMiLealtad(mes: string): Promise<void> {
  LEA.mes = mes; LEA.cargando = true; LEA.error = "";
  try {
    const porMes = (q: any) => q.eq("mes", mes);
    const [unidades, llamadas, strikes, mystery, redes, ufc, manual, commsMes, cierre] = await Promise.all([
      todo("lealtad_unidades", "*", porMes), todo("lealtad_llamadas", "*", porMes), todo("lealtad_strikes", "*", porMes),
      todo("lealtad_mystery", "*", porMes), todo("lealtad_redes", "*", porMes), todo("lealtad_ufc", "*", porMes),
      todo("lealtad_manual", "*", porMes), todo("lealtad_comms_mes", "*", porMes),
      sb.from("lealtad_cierre").select("*").eq("mes", mes).maybeSingle().then((r: any) => r.data)
    ]);
    LEA.llamadas = llamadas; LEA.mystery = mystery; LEA.strikes = strikes; LEA.manual = manual; LEA.comms = commsMes; LEA.cierre = cierre || null;
    // El partner no lee envíos ni parks: su Comms es el reporte que él mismo envía. Performance, con sus propias filas.
    const performance = await performanceDelMes(mes, unidades);
    LEA.unidades = construirUnidadesReales({ unidades, llamadas, strikes, mystery, comunicaciones: [], parks: [], redes, ufc, manual, commsMes, performance } as Insumos);
  } catch (e: any) { LEA.error = e?.message || String(e); }
  finally { LEA.cargando = false; }
}
export const enviarLlamadas = async (mes: string, u: UnidadReal, v: { ln: number; cn: number; lr: number; cr: number; drive: string }, enviar: boolean) => {
  const { error } = await sb.rpc("lealtad_enviar_llamadas", {
    p_mes: mes, p_clid: u.clid, p_ciudad: u.ciudad, p_llamadas_nuevos: v.ln, p_conv_nuevos: v.cn, p_llamadas_react: v.lr, p_conv_react: v.cr,
    p_drive_url: v.drive, p_enviar: enviar
  });
  if (error) throw new Error(error.message);
};
export const enviarComms = async (mes: string, clid: string, v: { total: number | null; drive: string }, enviar: boolean) => {
  const { error } = await sb.rpc("lealtad_enviar_comms", { p_mes: mes, p_clid: clid, p_total: v.total, p_drive_url: v.drive, p_enviar: enviar });
  if (error) throw new Error(error.message);
};
/** Foto privada del bucket como blob: local (la CSP no deja cargar imágenes directo de Supabase). */
export async function blobCaptura(ruta: string): Promise<string> {
  const { data } = await sb.storage.from("lealtad-evidencias").createSignedUrl(ruta, 300);
  if (!data?.signedUrl) return "";
  const r = await fetch(data.signedUrl);
  if (!r.ok) return "";
  return URL.createObjectURL(await r.blob());
}

// ── Hub ───────────────────────────────────────────────────────────────────────────────────────────
export async function cargarHub(mes: string): Promise<void> {
  LEA.mes = mes; LEA.cargando = true; LEA.error = "";
  try {
    const porMes = (q: any) => q.eq("mes", mes);
    const [unidades, mystery] = await Promise.all([todo("lealtad_unidades", "*", porMes), todo("lealtad_mystery", "*", porMes)]);
    LEA.mystery = mystery;
    LEA.contactos = new Map(unidades.filter((u: any) => u.contacto_ms).map((u: any) => [u.clid, u.contacto_ms]));
    LEA.unidades = construirUnidadesReales({ unidades, llamadas: [], strikes: [], mystery, comunicaciones: [], parks: [], redes: [], ufc: [], manual: [], performance: new Map() } as Insumos);
  } catch (e: any) { LEA.error = e?.message || String(e); }
  finally { LEA.cargando = false; }
}
export async function subirCaptura(mes: string, clid: string, prueba: number, f: File): Promise<string> {
  const ext = (f.type.split("/")[1] || "png").replace("jpeg", "jpg");
  const ruta = `${mes}/${clid}/${prueba}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
  const { error } = await sb.storage.from("lealtad-evidencias").upload(ruta, f, { contentType: f.type, upsert: false });
  if (error) throw new Error(error.message);
  return ruta;
}
export async function guardarPrueba(fila: Record<string, unknown>): Promise<void> {
  ok(await sb.from("lealtad_mystery").upsert(fila, { onConflict: "mes,clid,prueba" }));
}
export async function borrarPrueba(mes: string, clid: string, prueba: number): Promise<void> {
  ok(await sb.from("lealtad_mystery").delete().eq("mes", mes).eq("clid", clid).eq("prueba", prueba));
}
