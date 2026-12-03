// lealtad.ts — Pestaña interna "Programa de lealtad" (admin / kam / viewer; el viewer solo lee).
// Tablero del mes, "lo que te toca" (metas, validación de llamadas y Comms, strikes, categorías a mano),
// detalle por partner, landing list y cierre. La rúbrica vive en domain/lealtad*.ts; los datos, en lealtadData.ts.
import { t } from "./core/i18n";
import { escapeHTML as e } from "./core/security";
import { STATE } from "./core/config";
import { iconSvg, type IconName } from "./shared/icons";
import { registerActions } from "./shared/actions";
import { confirmDialog, alertDialog } from "./shared/confirmDialog";
import { filaCSV } from "./shared/csv";
import { userCan } from "./auth";
import { PILARES, ORDEN_GRUPOS, RUBRICA, esSinBronce, resultadoPartner, tramoCalls, catCalls, catComms, segmentoUfc, puntajePrueba, type Cat, type Pilar } from "./domain/lealtad";
import type { UnidadReal, PerformanceUnidad } from "./domain/lealtadUnidad";
import { normNombre } from "./domain/lealtadIngesta";
import { plazos, diasHasta, estadoEnvio, type EnvioPartner } from "./domain/lealtadPlazos";
import { prepararCarga, type TipoCarga, type ResultadoCarga, type Msg } from "./domain/lealtadCarga";
import { badgeCat, catF, nombreCat, nombrePilar, nombrePilarDe, nombreGrupo, textoDetalle, etiquetaMes, fechaLarga, esDrive, type CatF } from "./lealtadUi";
import * as D from "./lealtadData";
import { LEA } from "./lealtadData";

const ic = (n: IconName, s = 16) => iconSvg(n, { size: s });
const CATS: Cat[] = ["oro", "plata", "bronce"];
const RANGO: Record<CatF, number> = { oro: 0, plata: 1, bronce: 2, pend: 3 };

const LS = {
  tab: "tablero" as "tablero" | "validar" | "pilares" | "landing" | "cierre" | "redes" | "cargar",
  corrigiendo: "" as string, kamInicial: false,
  cg: { tipo: "ufc" as TipoCarga, texto: "", res: null as ResultadoCarga | null, archivo: "" }, alias: null as Map<string, string> | null, pilar: "performance" as Pilar,
  buscar: "", kam: "", ciudad: "", tipo: "", fCat: "" as "" | CatF, orden: "mejor",
  detalle: null as string | null,
  ciudadLanding: "", grupo: "", elegidos: new Set<string>(), landingCargado: "",
  meses: [] as string[], mesesCargados: false,
  partners: [] as { clid: string; partner: string }[],
  msg: "" as string, msgError: false, ocupado: false
};

const esKam = () => (STATE as any).userRole === "admin" || (STATE as any).userRole === "kam";
const mesCerrado = () => !!LEA.cierre?.cerrado_at;
const puedeEditar = () => esKam() && !mesCerrado();
const puedeCerrar = () => !mesCerrado() && (userCan("write:lealtad_cierre") || false);

const box = () => document.getElementById("lealtadContent");
let _avisoT = 0;
const aviso = (ok: boolean, m: string) => {
  LS.msg = m; LS.msgError = !ok;
  // Los avisos de éxito se van solos; los errores quedan hasta la próxima acción.
  clearTimeout(_avisoT);
  if (ok) _avisoT = window.setTimeout(() => { if (LS.msg === m) { LS.msg = ""; pintar(); } }, 5000);
};

// ── Carga ─────────────────────────────────────────────────────────────────────────────────────
async function cargar(mes = LEA.mes) {
  LS.ocupado = true; pintar();
  if (!LS.mesesCargados) { try { LS.meses = await D.mesesDisponibles(); } catch { LS.meses = [mes]; } LS.mesesCargados = true; }
  await D.cargarMes(mes);
  if (!LS.meses.includes(LEA.mes)) LS.meses = [LEA.mes, ...LS.meses].sort().reverse();
  LS.landingCargado = ""; LS.ocupado = false;
  // Un KAM arranca viendo su cartera (STATE.myKam, del login); puede cambiarlo a «Todos».
  if (!LS.kamInicial) { LS.kamInicial = true; const mio = (STATE as any).myKam; if ((STATE as any).userRole === "kam" && mio && kams().includes(mio)) LS.kam = mio; }
  pintar();
}

export function renderLealtad() {
  if (!box()) return;
  if (!LS.mesesCargados && !LS.ocupado) { void cargar(LEA.mes); return; }
  pintar();
}

async function accion(fn: () => Promise<unknown>, okMsg: string, recargar = true) {
  try { await fn(); aviso(true, okMsg); LS.corrigiendo = ""; }
  catch (err: any) { aviso(false, t("lea.errGuardar", { e: err?.message || String(err) })); }
  if (recargar) await cargar(LEA.mes); else pintar();
}

// ── Filtros ───────────────────────────────────────────────────────────────────────────────────
const U = () => LEA.unidades;
const ciudades = () => [...new Set(U().map(u => u.ciudad))].sort();
const kams = () => [...new Set(U().map(u => u.kam).filter(Boolean))].sort();
function pasa(u: UnidadReal, sinFinal = false): boolean {
  if (LS.buscar && !u.partner.toLowerCase().includes(LS.buscar.toLowerCase())) return false;
  if (LS.kam && u.kam !== LS.kam) return false;
  if (LS.ciudad && u.ciudad !== LS.ciudad) return false;
  if (LS.tipo && u.tipo !== LS.tipo) return false;
  if (!sinFinal && LS.fCat && catF(u.final) !== LS.fCat) return false;
  return true;
}
const puntaje = (u: UnidadReal) => PILARES.reduce((s, p) => s + (u.pilares[p].cat === "oro" ? 1 : 0), 0);

// ── Pintado ───────────────────────────────────────────────────────────────────────────────────
function pintar() {
  const b = box(); if (!b) return;
  const a = document.activeElement as HTMLElement | null;
  const foco = a && b.contains(a) && a.id ? a.id : "";
  const pos = a instanceof HTMLInputElement && a.id ? a.selectionStart : null;
  const scrollDrawer = b.querySelector(".lea-drawer")?.scrollTop || 0;
  b.innerHTML = `<div class="lea-app">${LS.detalle && U().length ? drawer() : ""}<div class="lea-shell">${cabecera()}${LEA.error ? `<p class="lea-alerta" role="alert">${e(LEA.error)}</p>` : ""}
    ${LS.msg ? `<p class="${LS.msgError ? "lea-alerta" : "lea-ok"}" role="status">${e(LS.msg)}</p>` : ""}
    ${LS.ocupado && !U().length ? `<p class="lea-mut">${e(t("lea.cargando"))}</p>` : cuerpo()}</div></div>`;
  const dr = b.querySelector(".lea-drawer"); if (dr) dr.scrollTop = scrollDrawer;
  if (foco) { const n = document.getElementById(foco) as HTMLInputElement | null; if (n) { n.focus(); if (pos != null) try { n.setSelectionRange(pos, pos); } catch { /* tipo sin selección */ } } }
}

function cabecera(): string {
  const tabs: [typeof LS.tab, string][] = [["tablero", t("lea.tab.tablero")], ["pilares", t("lea.tab.pilares")], ["landing", t("lea.tab.landing")], ["cierre", t("lea.tab.cierre")], ["redes", t("lea.tab.redes")]];
  if (esKam()) { tabs.splice(1, 0, ["validar", t("lea.tab.validar", { n: nPorValidar() })]); tabs.splice(3, 0, ["cargar", t("lea.tab.cargar")]); }
  return `<div class="lea-barra">
      <label class="lea-campo">${e(t("lea.mes"))}
        <select id="leaMesSel" data-act-change="leaMes">${LS.meses.map(m => `<option value="${m}"${m === LEA.mes ? " selected" : ""}>${e(etiquetaMes(m))}</option>`).join("")}</select></label>
      ${esKam() ? `<button type="button" class="lea-btn" data-act="leaPreparar"${puedeEditar() ? "" : " disabled"}>${ic("refresh")}${e(t("lea.preparar"))}</button>` : ""}
      ${mesCerrado() ? `<span class="lea-cat lea-cat--oro">${e(t("lea.mesCerrado"))}</span>` : ""}
      ${(STATE as any).userRole === "viewer" ? `<span class="lea-mut">${e(t("lea.soloLectura"))}</span>` : ""}
    </div>
    <nav class="lea-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" data-act="leaTab" data-v="${k}"${LS.tab === k ? ' aria-current="page"' : ""}>${e(l)}</button>`).join("")}</nav>`;
}

function cuerpo(): string {
  if (!U().length) return `<div class="lea-card"><p>${e(t("lea.sinUnidades", { mes: etiquetaMes(LEA.mes) }))}</p>${LEA.perfFaltaMetas ? "" : ""}</div>${LS.tab === "redes" ? redes() : ""}`;
  return LS.tab === "tablero" ? tablero() : LS.tab === "validar" ? porValidar() : LS.tab === "pilares" ? pilares() : LS.tab === "landing" ? landing() : LS.tab === "cierre" ? cierre() : LS.tab === "cargar" ? cargarDatos() : redes();
}

// ── Filtros compartidos (tablero y por pilar) ──
const sel = (act: string, k: string, val: string, opts: [string, string][], label: string) =>
  `<label class="lea-campo">${e(label)}<select data-act-change="${act}" data-k="${k}">${opts.map(([v, l]) => `<option value="${e(v)}"${v === val ? " selected" : ""}>${e(l)}</option>`).join("")}</select></label>`;
const filtros = (conOrden: boolean) => `<div class="lea-barra">
      <label class="lea-buscar">${ic("search")}<input id="leaBuscar" type="search" value="${e(LS.buscar)}" placeholder="${e(t("lea.buscar"))}" data-act-input="leaBuscar" aria-label="${e(t("lea.buscar"))}"></label>
      ${sel("leaFiltro", "kam", LS.kam, [["", t("lea.todos")], ...kams().map(k => [k, k] as [string, string])], "KAM")}
      ${sel("leaFiltro", "ciudad", LS.ciudad, [["", t("lea.todas")], ...ciudades().map(c => [c, c] as [string, string])], t("lea.ciudad"))}
      ${sel("leaFiltro", "tipo", LS.tipo, [["", t("lea.todos")], ["agregador", t("lea.tipo.agregador")], ["fleet", "Fleet"]], t("lea.tipo"))}
      ${conOrden ? sel("leaFiltro", "orden", LS.orden, [["mejor", t("lea.orden.mejor")], ["peor", t("lea.orden.peor")], ["az", t("lea.orden.az")]], t("lea.ordenar")) : ""}
    </div>`;

// ── Tablero ───────────────────────────────────────────────────────────────────────────────────
const celda = (u: UnidadReal, p: Pilar) => {
  const c = u.pilares[p];
  return badgeCat(c.cat, { manual: c.manual, title: textoDetalle(c.detalle) });
};

function tablero(): string {
  const ord = U().filter(u => pasa(u)).sort((a, b) => {
    if (LS.orden === "az") return a.partner.localeCompare(b.partner) || a.ciudad.localeCompare(b.ciudad);
    const s = LS.orden === "peor" ? -1 : 1;
    return s * (RANGO[catF(a.final)] - RANGO[catF(b.final)] || puntaje(b) - puntaje(a)) || a.partner.localeCompare(b.partner);
  });
  const n: Record<CatF, number> = { oro: 0, plata: 0, bronce: 0, pend: 0 };
  for (const u of U().filter(x => pasa(x, true))) n[catF(u.final)]++;
  const kpi = (c: CatF) => `<button type="button" class="lea-kpi lea-kpi--${c}${LS.fCat === c ? " is-on" : ""}" data-act="leaKpi" data-c="${c}" aria-pressed="${LS.fCat === c}">
    <span class="lea-kpi__l">${e(nombreCat(c))}</span><span class="lea-kpi__v">${n[c]}</span></button>`;
  const resP = new Map<string, ReturnType<typeof resultadoPartner>>();
  for (const p of new Set(U().map(u => u.partner))) resP.set(p, resultadoPartner(U().filter(u => u.partner === p).map(u => u.final)));
  const filas = ord.map(u => {
    const varias = U().filter(x => x.partner === u.partner).length > 1;
    return `<tr><th scope="row"><button type="button" class="lea-p lea-p--btn" data-act="leaDetalle" data-id="${e(u.id)}">${e(u.partner)}</button>
      <span class="lea-sub">${e(u.ciudad)} · ${e(u.kam || "—")}${u.tipo === "fleet" ? ` · <b>Fleet</b>` : ""}${varias && resP.get(u.partner) === "revisar" ? ` · <span class="lea-alerta">${e(t("lea.revisarPartner"))}</span>` : ""}</span></th>
      ${PILARES.map(p => `<td>${celda(u, p)}</td>`).join("")}<td class="lea-td-final">${badgeCat(u.final, { fuerte: true })}</td></tr>`;
  }).join("");
  return `${loQueTeToca()}
    <section class="lea-kpis" aria-label="${e(t("lea.catFinal"))}">${(["oro", "plata", "bronce", "pend"] as CatF[]).map(kpi).join("")}</section>
    ${filtros(true)}
    <div class="lea-tabla-wrap"><table class="lea-tabla lea-tabla--tablero"><thead><tr><th scope="col">${e(t("lea.partner"))}</th>
      ${PILARES.map(p => `<th scope="col">${e(nombrePilar(p))}</th>`).join("")}<th scope="col">${e(t("lea.final"))}</th></tr></thead>
      <tbody>${filas || `<tr><td colspan="8" class="lea-vacio">${e(t("lea.ninguno"))}</td></tr>`}</tbody></table></div>
    <p class="lea-nota">${e(t("lea.notaKam"))}</p>`;
}

// ── Lo que te toca ────────────────────────────────────────────────────────────────────────────
const pc1 = (v: number) => (v * 100).toFixed(1) + "%";
/** Reportes enviados por los partners que esperan al KAM (llamadas por cuenta, Comms por partner). */
// Lo pendiente sigue el filtro de KAM (un KAM arranca en su cartera): así los contadores cuadran con lo que ve.
const deMiKam = (u: UnidadReal) => !LS.kam || u.kam === LS.kam;
const Mi = () => U().filter(deMiKam);
const colaLlamadas = () => Mi().filter(u => u.tipo === "agregador" && u.llamadas?.estado === "enviado");
const unidadDe = (clid: string) => U().find(u => u.clid === clid);
const colaComms = () => LEA.comms.filter(c => c.estado === "enviado" && U().some(u => u.clid === c.clid && deMiKam(u)));
const nPorValidar = () => colaLlamadas().length + colaComms().length;
/** Envío de reportes por partner de la cartera visible (sin enviar / parcial / completo). */
const envios = (): EnvioPartner[] => estadoEnvio(
  Mi().map(u => ({ clid: u.clid, ciudad: u.ciudad, tipo: u.tipo, llamadas: u.llamadas?.estado })),
  LEA.comms.map(c => ({ clid: c.clid, estado: c.estado, manual: c.fuente === "manual" })));
/** "quedan N días" / "es hoy" / "venció hace N días". */
const cuenta = (fecha: string) => { const d = diasHasta(fecha); return d > 0 ? t("lea.pl.quedan", { n: d }) : d === 0 ? t("lea.pl.hoy") : t("lea.pl.vencio", { n: -d }); };
function plazosHTML(): string {
  if (mesCerrado()) return "";
  const p = plazos(LEA.mes), dp = diasHasta(p.partner);
  return `<div class="lea-plazos"><span class="lea-plazo${dp < 0 ? " is-vencido" : dp <= 2 ? " is-cerca" : ""}">${ic("calendar", 14)} ${e(t("lea.pl.partner", { f: fechaLarga(p.partner) }))} · <b>${e(cuenta(p.partner))}</b></span>
    <span class="lea-plazo">${ic("flag", 14)} ${e(t("lea.pl.interno", { f: fechaLarga(p.interno) }))} · <b>${e(cuenta(p.interno))}</b></span></div>`;
}

function loQueTeToca(): string {
  if (!esKam()) return "";
  const rev = !!LEA.cierre?.metas_revisadas_at;
  const dis = puedeEditar() ? "" : " disabled";
  const nv = nPorValidar();
  return `<section class="lea-card lea-ahora"><h3>${e(t("lea.loQueTeToca"))}${LS.kam ? ` <span class="lea-sub">· ${e(t("lea.carteraDe", { k: LS.kam }))}</span>` : ""}</h3>
    <label class="lea-check"><input type="checkbox" data-act-change="leaMetasRev"${rev ? " checked" : ""}${dis}><span>${e(t("lea.metasRevisadas"))}
      ${rev ? `<span class="lea-sub">${e(t("lea.revisadasPor", { quien: LEA.cierre?.metas_revisadas_por || "—" }))}</span>` : ""}</span></label>
    ${plazosHTML()}
    <div class="lea-tareas">${(() => { const ev = envios(), sin = ev.filter(x => x.estado === "sin").length, par = ev.filter(x => x.estado === "parcial").length;
      return sin + par ? `<div class="lea-tarea is-alerta">${ic("alert-triangle")}<span><b>${e(t("lea.ta.envios", { s: sin, p: par }))}</b>
        <span class="lea-sub">${e(t("lea.ta.enviosSub", { f: fechaLarga(plazos(LEA.mes).partner) }))}</span></span>
        <button type="button" class="lea-btn" data-act="leaTab" data-v="validar">${e(t("lea.ta.ver"))}</button></div>` : ""; })()}
      ${nv ? `<div class="lea-tarea is-alerta">${ic("list-check")}<span><b>${e(t("lea.ta.porValidar", { n: nv }))}</b>
        <span class="lea-sub">${e(t("lea.ta.porValidarSub", { l: colaLlamadas().length, c: colaComms().length }))}</span></span>
        <button type="button" class="lea-btn lea-btn--pri" data-act="leaTab" data-v="validar">${e(t("lea.ta.revisar"))}</button></div>` : ""}
      ${tareas()}</div></section>`;
}

// ── Por validar: reportes de llamadas y de Comms enviados por los partners ───────────────────────
function porValidar(): string {
  const dis = puedeEditar() ? "" : " disabled";
  const agreg = U().filter(u => u.tipo === "agregador");
  const cola = colaLlamadas().filter(u => pasa(u, true));
  const validadas = agreg.filter(u => u.llamadas?.estado === "validado").length;
  const enviaron = agreg.filter(u => u.llamadas && u.llamadas.estado !== "borrador" && u.llamadas.estado !== "corregir").length;
  // Corregir: la nota aparece recién al pedir la corrección (antes había un campo vacío en cada fila).
  const acciones = (clave: string, actVal: string, actCor: string, data: string) => LS.corrigiendo === clave
    ? `<div class="lea-cola__acc"><label class="lea-campo lea-crece"><span>${e(t("lea.notaCorreccion"))}</span><input id="leaNota-${e(clave)}" type="text"${dis}></label>
        <button type="button" class="lea-btn" data-act="leaCorregirCancelar">${e(t("dialogo.cancelar"))}</button>
        <button type="button" class="lea-btn lea-btn--pri" data-act="${actCor}" ${data}${dis}>${e(t("lea.enviarCorreccion"))}</button></div>`
    : `<div class="lea-cola__acc lea-cola__acc--fila"><button type="button" class="lea-btn" data-act="leaCorregirAbrir" data-k="${e(clave)}"${dis}>${e(t("lea.pedirCorreccion"))}</button>
        <button type="button" class="lea-btn lea-btn--ok" data-act="${actVal}" ${data}${dis}>${ic("check", 14)}${e(t("lea.validar"))}</button></div>`;
  const filaCola = (u: UnidadReal) => {
    const l = u.llamadas!, tr = tramoCalls(u.ad || 0);
    const c = catCalls({ ad: u.ad || 0, llamadasNuevos: l.llamadas_nuevos, convNuevos: l.conv_nuevos, llamadasReact: l.llamadas_react, convReact: l.conv_react });
    return `<li class="lea-cola__item"><div class="lea-cola__quien"><span class="lea-p">${e(u.partner)}</span><span class="lea-sub">${e(u.ciudad)} · ${e(u.kam || "—")}</span>
        ${linkDrive(l.drive_url) || `<span class="lea-alerta">${e(t("lea.sinDrive"))}</span>`}</div>
      <dl class="lea-cola__datos"><div><dt>${e(t("lea.efectivas"))}</dt><dd>${c ? `${c.efectivas} <span class="lea-mut">${e(t("lea.deMeta", { n: tr.oro }))}</span>` : "—"}</dd></div>
        <div><dt>${e(t("lea.conversion"))}</dt><dd>${c ? `${pc1(c.pctNuevos)}${c.cuentaNuevos ? "" : "*"} · ${pc1(c.pctReact)}${c.cuentaReact ? "" : "*"}` : "—"}</dd></div>
        <div><dt>${e(t("lea.quedaria"))}</dt><dd>${badgeCat(c?.cat ?? null)}</dd></div></dl>
      ${acciones(`l-${u.id}`, "leaValidar", "leaCorregir", `data-id="${e(u.id)}"`)}</li>`;
  };
  const cc = colaComms().filter(c => { const u = unidadDe(c.clid)!; return pasa(u, true); });
  const filaComms = (c: D.FilaComms) => {
    const u = unidadDe(c.clid)!, q = catComms([c.total], u.tipo), r = RUBRICA.comms[u.tipo];
    return `<li class="lea-cola__item"><div class="lea-cola__quien"><span class="lea-p">${e(u.partner)}</span><span class="lea-sub">${e(U().filter(x => x.clid === c.clid).map(x => x.ciudad).join(", "))} · ${e(u.kam || "—")}${u.tipo === "fleet" ? " · Fleet" : ""}</span>
        ${linkDrive(c.drive_url, t("lea.abrirDriveComms")) || `<span class="lea-alerta">${e(t("lea.sinDrive"))}</span>`}</div>
      <dl class="lea-cola__datos"><div><dt>${e(t("lea.col.comms"))}</dt><dd>${num(c.total)} <span class="lea-mut">${e(t("lea.deMeta", { n: r.oro }))}</span></dd></div>
        <div><dt>${e(t("lea.quedaria"))}</dt><dd>${badgeCat(q?.cat ?? null)}</dd></div></dl>
      ${acciones(`c-${c.clid}`, "leaValidarComms", "leaCorregirComms", `data-clid="${e(c.clid)}"`)}</li>`;
  };
  const partnersTot = new Set(U().map(u => u.clid)).size;
  const commsEnviaron = LEA.comms.filter(c => c.fuente === "partner" && (c.estado === "enviado" || c.estado === "validado")).length;
  const commsValidadas = LEA.comms.filter(c => c.estado === "validado").length;
  return `${filtros(false)}
    <section class="lea-card lea-cola"><header class="lea-card__h"><div><h3>${e(t("lea.colaTitulo", { n: cola.length }))}</h3>
      <p class="lea-sub">${e(t("lea.colaResumen", { e: enviaron, t: agreg.length, v: validadas }))}</p></div></header>
      ${cola.length ? `<p class="lea-sub">${e(t("lea.colaAyuda"))}</p><ul class="lea-cola__lista">${cola.map(filaCola).join("")}</ul>` : `<p class="lea-mut">${e(t("lea.colaVacia"))}</p>`}</section>
    <section class="lea-card lea-cola"><header class="lea-card__h"><div><h3>${e(t("lea.colaCommsTitulo", { n: cc.length }))}</h3>
      <p class="lea-sub">${e(t("lea.colaCommsResumen", { e: commsEnviaron, t: partnersTot, v: commsValidadas }))}</p></div></header>
      ${cc.length ? `<p class="lea-sub">${e(t("lea.colaCommsAyuda"))}</p><ul class="lea-cola__lista">${cc.map(filaComms).join("")}</ul>` : `<p class="lea-mut">${e(t("lea.colaVacia"))}</p>`}</section>
    ${faltanEnviar()}`;
}

// Partners que todavía no mandan lo suyo (o solo una parte), con qué les falta. Sigue los filtros de arriba.
function faltanEnviar(): string {
  const ev = envios().filter(x => x.estado !== "completo" && U().some(u => u.clid === x.clid && pasa(u, true)))
    .sort((a, b) => (a.estado === b.estado ? 0 : a.estado === "sin" ? -1 : 1) || (unidadDe(a.clid)?.partner || "").localeCompare(unidadDe(b.clid)?.partner || ""));
  const queFalta = (x: EnvioPartner) => x.faltan.map(f => f.tipo === "comms" ? t("lea.pl.faltaComms") : t("lea.pl.faltaLlamadas", { c: f.ciudad })).join(" · ");
  const fila = (x: EnvioPartner) => { const u = unidadDe(x.clid)!;
    return `<tr><th scope="row"><span class="lea-p">${e(u.partner)}</span><span class="lea-sub">${e(u.kam || "—")}</span></th>
      <td><span class="lea-estado lea-estado--${x.estado === "sin" ? "sin" : "corregir"}">${e(x.estado === "sin" ? t("lea.pl.sinEnviar") : t("lea.pl.parcial", { n: x.total - x.faltan.length, t: x.total }))}</span></td>
      <td>${e(queFalta(x))}</td></tr>`; };
  const p = plazos(LEA.mes);
  return `<section class="lea-card"><header class="lea-card__h"><div><h3>${e(t("lea.pl.faltanTitulo", { n: ev.length }))}</h3>
      <p class="lea-sub">${e(t("lea.pl.faltanSub", { f: fechaLarga(p.partner), c: cuenta(p.partner) }))}</p></div></header>
    ${ev.length ? `<div class="lea-tabla-wrap"><table class="lea-tabla"><thead><tr><th scope="col">${e(t("lea.partner"))}</th><th scope="col">${e(t("lea.col.estado"))}</th><th scope="col">${e(t("lea.pl.queFalta"))}</th></tr></thead>
      <tbody>${ev.map(fila).join("")}</tbody></table></div>` : `<p class="lea-mut">${e(t("lea.pl.todosEnviaron"))}</p>`}</section>`;
}

// Faltantes por pilar: qué insumo falta, a cuántas cuentas y dónde se resuelve.
function tareas(): string {
  const sinCat = (p: Pilar) => (u: UnidadReal) => u.pilares[p].cat == null;
  const porPartner = (us: UnidadReal[]) => new Set(us.map(u => u.clid)).size;
  const fleetSinStrikes = Mi().filter(u => u.tipo === "fleet" && u.insumos.strikes == null && !u.pilares.calls.manual).length;
  const items: { n: number; q: string; tit: string; sub: string; act: string; v: string; btn: string }[] = [
    { n: fleetSinStrikes, tit: t("lea.ta.strikes", { n: fleetSinStrikes }), sub: t("lea.ta.strikesSub"), act: "leaVerPilar", v: "calls", q: t("lea.pilar.strikes"), btn: t("lea.ta.ver") },
    { n: Mi().filter(sinCat("ufc")).length, tit: t("lea.ta.ufc", { n: Mi().filter(sinCat("ufc")).length }), sub: t("lea.ta.cargaSub"), act: "leaIrCarga", v: "ufc", q: nombrePilar("ufc"), btn: t("lea.ta.cargar") },
    { n: porPartner(Mi().filter(sinCat("comms"))), tit: t("lea.ta.comms", { n: porPartner(Mi().filter(sinCat("comms"))) }), sub: t("lea.ta.commsSub"), act: "leaVerPilar", v: "comms", q: nombrePilar("comms"), btn: t("lea.ta.ver") },
    { n: porPartner(Mi().filter(sinCat("social"))), tit: t("lea.ta.social", { n: porPartner(Mi().filter(sinCat("social"))) }), sub: t("lea.ta.cargaSub"), act: "leaIrCarga", v: "social", q: nombrePilar("social"), btn: t("lea.ta.cargar") },
    { n: porPartner(Mi().filter(sinCat("ms"))), tit: t("lea.ta.ms", { n: porPartner(Mi().filter(sinCat("ms"))) }), sub: t("lea.ta.msSub"), act: "leaVerPilar", v: "ms", q: nombrePilar("ms"), btn: t("lea.ta.ver") },
    { n: Mi().filter(sinCat("performance")).length, tit: t("lea.ta.perf", { n: Mi().filter(sinCat("performance")).length }), sub: t("lea.ta.perfSub"), act: "leaVerPilar", v: "performance", q: nombrePilar("performance"), btn: t("lea.ta.ver") }
  ];
  const fila = (x: typeof items[number]) => `<div class="lea-tarea is-alerta">${ic("alert-circle")}
    <span><b>${e(x.tit)}</b><span class="lea-sub">${e(x.sub)}</span></span>
    <button type="button" class="lea-btn" data-act="${x.act}" data-v="${x.v}" data-p="${x.v}">${e(x.btn)}</button></div>`;
  // Lo completo va en una sola línea: lo que queda a la vista es lo que falta.
  const listos = items.filter(x => !x.n).map(x => x.q);
  const landing = LEA.landing.size;
  return items.filter(x => x.n).map(fila).join("")
    + (listos.length ? `<p class="lea-tareas-ok">${ic("check-circle", 14)} ${e(t("lea.ta.completos", { l: listos.join(" · ") }))}</p>` : "") + `<div class="lea-tarea ${landing ? "is-ok" : ""}">${ic(landing ? "check-circle" : "list-check")}
    <span><b>${e(landing ? t("lea.ta.landingOk", { n: landing }) : t("lea.ta.landing"))}</b><span class="lea-sub">${e(t("lea.ta.landingSub"))}</span></span>
    <button type="button" class="lea-btn" data-act="leaTab" data-v="landing">${e(t("lea.tab.landing"))}</button></div>`;
}

// ── Detalle por partner (cajón lateral) ──────────────────────────────────────────────────────
const num = (v: number | null | undefined, dec = 0) => v == null ? "—" : Number(v).toLocaleString("es-PE", { maximumFractionDigits: dec, minimumFractionDigits: 0 });
const pctTxt = (v: number | null | undefined) => v == null ? "—" : (v * 100).toFixed(1) + "%";
const PARTE_PCT = new Set(["accept", "util"]);
// Aceptación y utilización pueden venir como fracción (0,62) o ya en puntos (62,4): se muestran igual.
const pctParte = (v: number | null | undefined) => v == null ? "—" : (Math.abs(v) > 1.5 ? v : v * 100).toFixed(1) + "%";
const PARTE: Record<string, () => string> = { ad: () => t("lea.parte.ad"), sh: () => t("lea.parte.sh"), nr: () => t("lea.parte.nr"),
  shCar: () => t("lea.parte.shCar"), accept: () => t("lea.parte.accept"), util: () => t("lea.parte.util") };
function partesPerf(perf: PerformanceUnidad | null): string {
  if (!perf || !perf.partes.length) return `<span class="lea-mut">${e(t("lea.det.perfSin"))}</span>`;
  return `<span class="lea-partes">${perf.partes.map(pt => {
    const r = PARTE_PCT.has(pt.id) ? pctParte(pt.real) : num(pt.real), m = PARTE_PCT.has(pt.id) ? pctParte(pt.meta) : num(pt.meta);
    const av = pt.meta && pt.real != null ? ` · ${Math.round(pt.real / pt.meta * 100)}%` : "";
    return `<span class="lea-parte${pt.cumple ? " is-ok" : pt.meta == null ? "" : " is-no"}">${ic(pt.cumple ? "check" : "x", 12)}<b>${e(PARTE[pt.id]?.() ?? pt.id)}</b> ${r} / ${m}${av}</span>`;
  }).join("")}</span>`;
}
const linkDrive = (url: string | null | undefined, texto = t("lea.abrirDrive")) => url && esDrive(url)
  ? `<a class="lea-link" href="${e(url)}" target="_blank" rel="noopener noreferrer">${ic("file-text", 13)} ${e(texto)}</a>` : "";

function drawer(): string {
  const u = U().find(x => x.id === LS.detalle); if (!u) return "";
  const dis = puedeEditar() ? "" : " disabled";
  const item = (p: Pilar) => {
    const c = u.pilares[p];
    const man = c.manual ? c.cat : "";
    const extra = p === "performance" ? partesPerf(u.insumos.perf)
      : p === "calls" && u.tipo === "fleet" && esKam() ? `<label class="lea-campo">${e(t("lea.strikes"))}
          <input id="leaStrike" type="number" min="0" value="${u.insumos.strikes ?? ""}" data-act-change="leaStrike" data-id="${e(u.id)}"${dis}></label>`
      : p === "calls" ? linkDrive(u.llamadas?.drive_url)
      : p === "comms" ? linkDrive(LEA.comms.find(c => c.clid === u.clid)?.drive_url, t("lea.abrirDriveComms")) : "";
    return `<li><div class="lea-det__h"><b>${e(nombrePilarDe(p, u))}</b>${badgeCat(c.cat, { manual: c.manual })}</div>
      <p class="lea-sub">${e(textoDetalle(c.detalle))}${c.manual && c.calc ? ` · ${e(t("lea.calculada", { c: nombreCat(c.calc) }))}` : ""}</p>
      ${extra ? `<div class="lea-det__x">${extra}</div>` : ""}
      <div class="lea-det__acc">${esKam() ? `<label class="lea-campo lea-campo--fila"><span>${e(t("lea.ponerManual"))}</span><select data-act-change="leaManual" data-id="${e(u.id)}" data-p="${p}" aria-label="${e(t("lea.manualDe", { p: nombrePilar(p) }))}"${dis}>
        <option value="">${e(t("lea.auto"))}</option>${CATS.map(k => `<option value="${k}"${man === k ? " selected" : ""}>${e(nombreCat(k))}</option>`).join("")}</select></label>` : ""}
        <button type="button" class="lea-link lea-link--btn" data-act="leaVerPilar" data-p="${p}">${e(t("lea.verPilar"))}</button></div></li>`;
  };
  return `<div class="lea-velo" data-act="leaCerrarDetalle"></div>
    <aside class="lea-drawer" role="dialog" aria-modal="true" aria-labelledby="leaDrawerT">
      <div class="lea-card__h"><div><h3 id="leaDrawerT">${e(u.partner)}</h3>
        <p class="lea-sub">${e(t("lea.detalleSub", { kam: u.kam || "—", ad: u.ad ?? "—" }))} · ${e(u.ciudad)}${u.tipo === "fleet" ? " · Fleet" : ""}</p></div>
        <button type="button" class="lea-icono" id="leaCerrarDrawer" data-act="leaCerrarDetalle" aria-label="${e(t("lea.cerrar"))}">${ic("x")}</button></div>
      <div class="lea-det__final">${badgeCat(u.final, { fuerte: true })}<p>${e(nombreGrupo(u.grupo))}</p></div>
      <ul class="lea-det">${PILARES.map(item).join("")}</ul>
      ${u.insumos.ms.length ? `<p class="lea-sub">${e(t("lea.msAvance", { n: u.insumos.msHechas }))}</p>` : ""}
    </aside>`;
}

// ── Vista por pilar ──────────────────────────────────────────────────────────────────────────
const POR_PARTNER = new Set<Pilar>(["ms", "comms", "social"]);
const REGLA: Record<Pilar, () => string> = {
  performance: () => t("lea.pil.reg.performance"), calls: () => t("lea.pil.reg.calls"), ufc: () => t("lea.pil.reg.ufc"),
  ms: () => t("lea.pil.reg.ms"), comms: () => t("lea.pil.reg.comms"), social: () => t("lea.pil.reg.social")
};
function pilares(): string {
  const p = LS.pilar;
  let filas = U().filter(u => pasa(u, true));
  if (POR_PARTNER.has(p)) { const vistos = new Set<string>(); filas = filas.filter(u => !vistos.has(u.clid) && !!vistos.add(u.clid)); }
  filas.sort((a, b) => a.partner.localeCompare(b.partner) || a.ciudad.localeCompare(b.ciudad));
  const catCell = (u: UnidadReal) => `<td>${badgeCat(u.pilares[p].cat, { manual: u.pilares[p].manual, title: textoDetalle(u.pilares[p].detalle) })}</td>`;
  const quien = (u: UnidadReal) => `<th scope="row"><button type="button" class="lea-p lea-p--btn" data-act="leaDetalle" data-id="${e(u.id)}">${e(u.partner)}</button>
    <span class="lea-sub">${POR_PARTNER.has(p) ? e(U().filter(x => x.clid === u.clid).map(x => x.ciudad).join(", ")) : e(u.ciudad)} · ${e(u.kam || "—")}${u.tipo === "fleet" ? " · <b>Fleet</b>" : ""}</span></th>`;
  const tabla = (cab: string[], cuerpo: string, n: number) => `<div class="lea-tabla-wrap"><table class="lea-tabla lea-tabla--pilar"><thead><tr><th scope="col">${e(t("lea.partner"))}</th>${cab.map(h => `<th scope="col">${e(h)}</th>`).join("")}<th scope="col">${e(t("lea.categoria"))}</th></tr></thead>
    <tbody>${cuerpo || `<tr><td colspan="${n + 2}" class="lea-vacio">${e(t("lea.ninguno"))}</td></tr>`}</tbody></table></div>`;
  const umbral = (o: number, pl: number, fmt: (v: number) => string = v => num(v)) => `<td class="lea-mut">${fmt(o)} / ${fmt(pl)}</td>`;
  let html = "";
  if (p === "performance") {
    html = tabla([t("lea.tipo"), t("lea.col.metas"), t("lea.col.cumplidas")], filas.map(u => `<tr>${quien(u)}<td>${u.tipo === "fleet" ? "Fleet" : e(t("lea.tipo.agregador"))}</td>
      <td>${partesPerf(u.insumos.perf)}</td><td>${u.insumos.perf ? `${u.insumos.perf.cumplidas} / 3` : "—"}</td>${catCell(u)}</tr>`).join(""), 3);
  } else if (p === "calls") {
    const ag = filas.filter(u => u.tipo === "agregador"), fl = filas.filter(u => u.tipo === "fleet");
    const EST: Record<string, () => string> = { borrador: () => t("lea.pt.estado.borrador"), enviado: () => t("lea.pt.estado.enviado"), corregir: () => t("lea.pt.estado.corregir"), validado: () => t("lea.pt.estado.validado") };
    const est = (u: UnidadReal) => u.llamadas ? EST[u.llamadas.estado]() : t("lea.col.sinReporte");
    const filaAg = (u: UnidadReal) => {
      const l = u.llamadas, tr = tramoCalls(u.ad || 0);
      const c = l ? catCalls({ ad: u.ad || 0, llamadasNuevos: l.llamadas_nuevos, convNuevos: l.conv_nuevos, llamadasReact: l.llamadas_react, convReact: l.conv_react }) : null;
      return `<tr>${quien(u)}<td>${num(u.ad)}</td><td class="lea-mut">${tr.oro} / ${tr.plata}</td><td>${c ? c.efectivas : "—"}</td>
        <td>${c ? pctTxt(c.pctNuevos) + (c.cuentaNuevos ? "" : "*") : "—"}</td><td>${c ? pctTxt(c.pctReact) + (c.cuentaReact ? "" : "*") : "—"}</td>
        <td><span class="lea-estado lea-estado--${l?.estado || "sin"}">${e(est(u))}</span></td><td>${linkDrive(l?.drive_url) || "—"}</td>${catCell(u)}</tr>`;
    };
    html = (ag.length || LS.tipo !== "fleet" ? tabla(["AD", t("lea.col.tramo"), t("lea.efectivas"), t("lea.col.pctNuevos"), t("lea.col.pctReact"), t("lea.col.estado"), t("lea.col.drive")], ag.map(filaAg).join(""), 7) : "")
      + (fl.length ? `<h4 class="lea-h4">${e(t("lea.col.fleetStrikes"))}</h4>` + tabla([t("lea.strikes"), t("lea.col.umbral")], fl.map(u => `<tr>${quien(u)}<td>${num(u.insumos.strikes)}</td><td class="lea-mut">0 / ≤${RUBRICA.strikes.plataMax}</td>${catCell(u)}</tr>`).join(""), 2) : "");
  } else if (p === "ufc") {
    html = tabla(["AD", t("lea.col.pctUfc"), t("lea.col.umbral")], filas.map(u => { const r = RUBRICA.ufc[segmentoUfc(u.tipo, u.ciudad)];
      return `<tr>${quien(u)}<td>${num(u.ad)}</td><td>${pctTxt(u.insumos.ufcPct)}</td>${umbral(r.oro, r.plata, v => Math.round(v * 100) + "%")}${catCell(u)}</tr>`; }).join(""), 3);
  } else if (p === "ms") {
    html = tabla([1, 2, 3].map(n => t("lea.col.prueba", { n })).concat(t("lea.col.promedio")), filas.map(u => `<tr>${quien(u)}${[0, 1, 2].map(i => `<td>${u.insumos.ms[i] ? num(puntajePrueba(u.insumos.ms[i])) : "—"}</td>`).join("")}
      <td><b>${u.insumos.msPromedio == null ? "—" : num(u.insumos.msPromedio)}</b></td>${catCell(u)}</tr>`).join(""), 4);
  } else if (p === "comms") {
    const ESTC: Record<string, () => string> = { borrador: () => t("lea.pt.estado.borrador"), enviado: () => t("lea.pt.estado.enviado"), corregir: () => t("lea.pt.estado.corregir"), validado: () => t("lea.pt.estado.validado") };
    html = tabla([t("lea.col.comms"), t("lea.col.umbral"), t("lea.col.estado"), t("lea.col.drive")], filas.map(u => { const r = RUBRICA.comms[u.tipo];
      const c = LEA.comms.find(x => x.clid === u.clid);
      const est = !c ? t("lea.col.sinReporte") : c.fuente === "manual" ? t("lea.col.cargaKam") : ESTC[c.estado]();
      return `<tr>${quien(u)}<td>${num(c?.total ?? u.insumos.comms)}</td>${umbral(r.oro, r.plata)}
        <td><span class="lea-estado lea-estado--${c ? (c.fuente === "manual" ? "validado" : c.estado) : "sin"}">${e(est)}</span></td><td>${linkDrive(c?.drive_url, t("lea.abrirDriveComms")) || "—"}</td>${catCell(u)}</tr>`; }).join(""), 4);
  } else {
    html = tabla([t("lea.col.score"), t("lea.col.umbral")], filas.map(u => { const r = RUBRICA.social[u.tipo];
      return `<tr>${quien(u)}<td>${num(u.insumos.social)}</td>${umbral(r.oro, r.plata)}${catCell(u)}</tr>`; }).join(""), 2);
  }
  return `<div class="lea-barra"><div class="lea-seg" role="group" aria-label="${e(t("lea.pilar"))}">${PILARES.map(x => `<button type="button" aria-pressed="${p === x}" data-act="leaPilar" data-v="${x}">${e(nombrePilar(x))}</button>`).join("")}</div></div>
    <p class="lea-nota lea-nota--regla">${e(REGLA[p]())}${POR_PARTNER.has(p) ? " " + e(t("lea.pil.porPartner")) : ""}</p>
    ${filtros(false)}${html}`;
}

// ── Landing list ──────────────────────────────────────────────────────────────────────────────
function landing(): string {
  if (LS.landingCargado !== LEA.mes) { LS.elegidos = new Set(LEA.landing.keys()); LS.landingCargado = LEA.mes; }
  const cs = ciudades(); if (!LS.ciudadLanding || !cs.includes(LS.ciudadLanding)) LS.ciudadLanding = cs[0] || "";
  const enCiudad = U().filter(u => u.ciudad === LS.ciudadLanding);
  const enGrupo = (u: UnidadReal, g: string) => g === "sin_bronce" ? esSinBronce(u.grupo) : u.grupo === g;
  const cuenta = (g: string) => enCiudad.filter(u => enGrupo(u, g)).length;
  const grupos = ["todo_oro", "una_plata", "dos_platas", "tres_mas_platas", "sin_bronce", "un_bronce", "dos_mas_bronces"];
  const chip = (g: string) => `<button type="button" class="lea-filtro${LS.grupo === g ? " is-on" : ""}" data-act="leaGrupo" data-v="${g}" aria-pressed="${LS.grupo === g}">${e(g === "sin_bronce" ? t("lea.grupo.sin_bronce") : nombreGrupo(g))}<span class="lea-num">${cuenta(g)}</span></button>`;
  const lista = enCiudad.filter(u => !LS.grupo || enGrupo(u, LS.grupo))
    .sort((a, b) => ORDEN_GRUPOS.indexOf(a.grupo) - ORDEN_GRUPOS.indexOf(b.grupo) || puntaje(b) - puntaje(a) || a.partner.localeCompare(b.partner));
  const dis = esKam() ? "" : " disabled";
  const filas = lista.map(u => `<tr class="${LS.elegidos.has(u.id) ? "is-sel" : ""}"><td class="lea-td-check"><input type="checkbox" data-act-change="leaElegir" data-id="${e(u.id)}"${LS.elegidos.has(u.id) ? " checked" : ""}${dis} aria-label="${e(t("lea.incluir", { p: u.partner }))}"></td>
    <th scope="row"><span class="lea-p">${e(u.partner)}</span><span class="lea-sub">${e(u.kam || "—")}${u.tipo === "fleet" ? " · <b>Fleet</b>" : ""}</span></th>
    <td>${badgeCat(u.final, { fuerte: true })}</td><td class="lea-mut">${e(nombreGrupo(u.grupo))}</td>${PILARES.map(p => `<td>${celda(u, p)}</td>`).join("")}</tr>`).join("");
  const resumen = cs.map(c => { const el = U().filter(u => u.ciudad === c && LS.elegidos.has(u.id));
    return `<div class="lea-res"><h4>${e(c)}<span class="lea-num">${el.length}</span></h4>${el.length ? `<ul>${el.map(u => `<li><span>${e(u.partner)}</span>${badgeCat(u.final)}</li>`).join("")}</ul>` : `<p class="lea-mut">${e(t("lea.nadieElegido"))}</p>`}</div>`; }).join("");
  const todos = lista.length > 0 && lista.every(u => LS.elegidos.has(u.id));
  return `<div class="lea-barra"><div class="lea-seg" role="group" aria-label="${e(t("lea.ciudad"))}">${cs.map(c => `<button type="button" aria-pressed="${LS.ciudadLanding === c}" data-act="leaCiudadLanding" data-v="${e(c)}">${e(c)}</button>`).join("")}</div></div>
    <div class="lea-filtros-g" role="group"><button type="button" class="lea-filtro${!LS.grupo ? " is-on" : ""}" data-act="leaGrupo" data-v="" aria-pressed="${!LS.grupo}">${e(t("lea.todos"))}<span class="lea-num">${enCiudad.length}</span></button>${grupos.map(chip).join("")}</div>
    <div class="lea-landing"><div><div class="lea-tabla-wrap"><table class="lea-tabla"><thead><tr><th class="lea-td-check"><input type="checkbox" data-act-change="leaElegirTodos"${todos ? " checked" : ""}${dis} aria-label="${e(t("lea.elegirTodos"))}"></th>
      <th scope="col">${e(t("lea.partner"))}</th><th>${e(t("lea.final"))}</th><th>${e(t("lea.mezcla"))}</th>${PILARES.map(p => `<th>${e(nombrePilar(p))}</th>`).join("")}</tr></thead>
      <tbody>${filas || `<tr><td colspan="10" class="lea-vacio">${e(t("lea.nadieGrupo"))}</td></tr>`}</tbody></table></div><p class="lea-nota">${e(t("lea.notaLanding"))}</p></div>
      <aside class="lea-card lea-aside"><h3>${e(t("lea.tab.landing"))}</h3><p class="lea-mut">${e(t("lea.vigencia"))}</p>${resumen}
        <button type="button" class="lea-btn lea-btn--pri" data-act="leaGuardarLanding"${dis}>${e(t("lea.guardarLista"))}</button>
        <button type="button" class="lea-btn" data-act="leaCsvLanding">${ic("download")}${e(t("lea.exportarCsv"))}</button></aside></div>`;
}

// ── Cierre ────────────────────────────────────────────────────────────────────────────────────
function cierre(): string {
  const pend = U().filter(u => u.tipo === "agregador" && u.llamadas?.estado === "enviado").length;
  const pendComms = LEA.comms.filter(c => c.estado === "enviado").length;
  const sinIns = U().reduce((s, u) => s + PILARES.filter(p => u.pilares[p].cat == null).length, 0);
  const rev = !!LEA.cierre?.metas_revisadas_at;
  const li = (ok: boolean, txt: string) => `<li class="${ok ? "is-ok" : "is-no"}">${ic(ok ? "check-circle" : "alert-circle", 14)}<span>${e(txt)}</span></li>`;
  return `<section class="lea-card"><h3>${e(t("lea.cierreTitulo", { mes: etiquetaMes(LEA.mes) }))}</h3>
    ${mesCerrado() ? `<p class="lea-ok">${ic("check-circle")}${e(t("lea.cerradoPor", { quien: LEA.cierre?.cerrado_por || "—", cuando: new Date(LEA.cierre!.cerrado_at!).toLocaleString() }))}</p>` : ""}
    <ul class="lea-pasos">${li(rev, t("lea.chk.metas"))}${li(pend === 0, t("lea.chk.cola", { n: pend }))}${li(pendComms === 0, t("lea.chk.colaComms", { n: pendComms }))}${li(sinIns === 0, t("lea.chk.insumos", { n: sinIns }))}</ul>
    <p class="lea-nota">${e(t("lea.cierreNota"))}</p>
    <div class="lea-acciones">${puedeCerrar() ? `<button type="button" class="lea-btn lea-btn--pri" data-act="leaCerrarMes">${ic("lock")}${e(t("lea.cerrarMes"))}</button>` : `<span class="lea-mut">${e(mesCerrado() ? "" : t("lea.sinPermisoCierre"))}</span>`}
      ${mesCerrado() && userCan("write:lealtad_cierre") ? `<button type="button" class="lea-btn" data-act="leaReabrir">${ic("refresh")}${e(t("lea.reabrir"))}</button>` : ""}
      <button type="button" class="lea-btn" data-act="leaCsvResumen">${ic("download")}${e(t("lea.csvResumen"))}</button></div></section>`;
}

// ── Redes sin cruzar (alias nombre → partner) ─────────────────────────────────────────────────
function redes(): string {
  const dis = esKam() ? "" : " disabled";
  if (!LS.partners.length && esKam()) void D.partnersConClid().then(p => { LS.partners = p; pintar(); }).catch(() => { /* sin lista: el campo de CLID queda libre */ });
  return `<section class="lea-card"><h3>${e(t("lea.redesTitulo"))}</h3><p class="lea-mut">${e(t("lea.redesTexto"))}</p>
    <div class="lea-barra"><label class="lea-campo lea-campo--full">${e(t("lea.redesNombre"))}<input id="leaAliasNombre" type="text" autocomplete="off"${dis}></label>
      <label class="lea-campo">${e(t("lea.redesPartner"))}<input id="leaAliasClid" type="text" list="leaPartners" autocomplete="off" placeholder="CLID"${dis}></label>
      <datalist id="leaPartners">${LS.partners.map(p => `<option value="${e(p.clid)}">${e(p.partner)}</option>`).join("")}</datalist>
      <button type="button" class="lea-btn lea-btn--pri" data-act="leaAliasAdd"${dis}>${e(t("lea.redesGuardar"))}</button></div>
    <p class="lea-nota">${e(t("lea.redesNota"))}</p></section>`;
}

// ── Carga manual de UFC, Comms y redes (1ª etapa) ─────────────────────────────────────────────
const CG_TIPOS: TipoCarga[] = ["ufc", "comms", "social"];
const CG_NOMBRE: Record<TipoCarga, () => string> = { ufc: () => t("lea.cg.ufc"), comms: () => t("lea.cg.comms"), social: () => t("lea.cg.social") };
const CG_COLS: Record<TipoCarga, () => string> = { ufc: () => t("lea.cg.cols.ufc"), comms: () => t("lea.cg.cols.comms"), social: () => t("lea.cg.cols.social") };
const CG_AUTO: Record<TipoCarga, () => string> = { ufc: () => t("lea.cg.auto.ufc"), comms: () => t("lea.cg.auto.comms"), social: () => t("lea.cg.auto.social") };
const msgT = (m: Msg) => t(m.k, m.p);
const cuentasMes = () => U().map(u => ({ clid: u.clid, partner: u.partner, ciudad: u.ciudad }));

function cargarDatos(): string {
  const g = LS.cg, dis = puedeEditar() ? "" : " disabled";
  const r = g.res;
  let revision = "";
  if (r) {
    const filas = r.filas.map(f => `<tr><td class="lea-mut">${f.linea}</td><th scope="row">${e(f.partner)}</th><td>${e(g.tipo === "social" ? f.red || "" : f.ciudad || t("lea.cg.todas"))}</td>
      <td><b>${g.tipo === "ufc" || g.tipo === "comms" ? f.valor.toLocaleString("es-PE") : f.valor}</b></td>
      ${g.tipo === "social" ? `<td>${f.url ? `<a class="lea-link" href="${e(f.url)}" target="_blank" rel="noopener noreferrer">${ic("arrow-right", 13)}</a>` : "—"}</td>` : ""}</tr>`).join("");
    revision = r.faltaColumna ? `<p class="lea-alerta" role="alert">${e(msgT(r.faltaColumna))}</p>` : `
      <p class="${r.errores.length ? "lea-aviso" : "lea-ok"}" role="status">${e(t("lea.cg.resumen", { n: r.filas.length, m: r.errores.length }))}</p>
      ${r.errores.length ? `<ul class="lea-cg-errores">${r.errores.map(x => `<li>${e(t("lea.cg.linea", { n: x.linea }))}: ${e(msgT(x.msg))}</li>`).join("")}</ul>` : ""}
      ${r.filas.length ? `<div class="lea-tabla-wrap"><table class="lea-tabla"><thead><tr><th>#</th><th>${e(t("lea.partner"))}</th><th>${e(g.tipo === "social" ? t("lea.cg.red") : t("lea.ciudad"))}</th>
        <th>${e(g.tipo === "ufc" ? t("lea.cg.autosUfc") : g.tipo === "comms" ? t("lea.col.comms") : t("lea.col.score"))}</th>${g.tipo === "social" ? `<th>Link</th>` : ""}</tr></thead><tbody>${filas}</tbody></table></div>
        <div class="lea-acciones"><span class="lea-sub">${e(t("lea.cg.reemplaza"))}</span>
          <button type="button" class="lea-btn lea-btn--pri" data-act="leaCgGuardar"${dis}>${ic("upload")}${e(t("lea.cg.guardar", { n: r.filas.length }))}</button></div>` : ""}`;
  }
  return `<section class="lea-card"><h3>${e(t("lea.cg.titulo"))}</h3><p class="lea-mut">${e(t("lea.cg.intro", { mes: etiquetaMes(LEA.mes) }))}</p>
    <div class="lea-seg" role="group" aria-label="${e(t("lea.cg.titulo"))}">${CG_TIPOS.map(k => `<button type="button" aria-pressed="${g.tipo === k}" data-act="leaCgTipo" data-v="${k}">${e(CG_NOMBRE[k]())}</button>`).join("")}</div>
    <p class="lea-info">${ic("info", 14)} ${e(CG_AUTO[g.tipo]())}</p>
    <p class="lea-sub">${e(CG_COLS[g.tipo]())}</p>
    <div class="lea-barra"><button type="button" class="lea-btn" data-act="leaCgPlantilla">${ic("download")}${e(t("lea.cg.plantilla"))}</button>
      <label class="lea-btn lea-cg-archivo">${ic("file-text")}${e(g.archivo || t("lea.cg.subirCsv"))}<input type="file" accept=".csv,.tsv,.txt,text/csv" data-act-change="leaCgArchivo"${dis}></label></div>
    <label class="lea-campo lea-campo--full">${e(t("lea.cg.pegar"))}
      <textarea id="leaCgTexto" rows="8" spellcheck="false" data-act-input="leaCgTexto" placeholder="${e(t("lea.cg.placeholder"))}"${dis}>${e(g.texto)}</textarea></label>
    <div class="lea-acciones"><button type="button" class="lea-btn" data-act="leaCgRevisar"${g.texto.trim() ? "" : " disabled"}>${ic("check-circle")}${e(t("lea.cg.revisar"))}</button></div>
    <div id="leaCgRev">${revision}</div></section>`;
}

// ── CSV ───────────────────────────────────────────────────────────────────────────────────────
function bajarCSV(nombre: string, lineas: string[]) {
  const blob = new Blob(["﻿" + lineas.join("\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
// Encabezados del RESUMEN del Sheet (Park Monthly Tracker): se mantienen tal cual para pegarlo ahí.
const RESUMEN_H = ["Partner", "Ciudad", "KAM", "Tipo", "Performance", "Calls+Strikes", "UFC", "Mystery Shopper", "Comms", "Social Media", "CF"];
const catSheet = (c: Cat | null) => (c ? c.charAt(0).toUpperCase() + c.slice(1) : "");

// ── Acciones ──────────────────────────────────────────────────────────────────────────────────
const porId = (id: string) => U().find(u => u.id === id);
const mesIso = () => LEA.mes;

// Esc cierra el cajón del partner (el listener vive una sola vez por módulo).
document.addEventListener("keydown", ev => {
  if (ev.key === "Escape" && LS.detalle && box()?.querySelector(".lea-drawer")) { LS.detalle = null; pintar(); }
});

registerActions({
  leaCgTipo: (_d: any, el: HTMLElement) => { LS.cg = { tipo: el.dataset.v as TipoCarga, texto: "", res: null, archivo: "" }; pintar(); },
  leaCgTexto: (_d: any, el: HTMLTextAreaElement) => {
    const antes = !!LS.cg.texto.trim(); LS.cg.texto = el.value; LS.cg.res = null;
    const b = document.querySelector('[data-act="leaCgRevisar"]') as HTMLButtonElement | null; if (b) b.disabled = !el.value.trim();
    if (antes) { const rev = document.getElementById("leaCgRev"); if (rev) rev.innerHTML = ""; }
  },
  leaCgArchivo: async (_d: any, el: HTMLInputElement) => {
    const f = el.files?.[0]; if (!f) return;
    LS.cg.texto = await f.text(); LS.cg.archivo = f.name; LS.cg.res = null; pintar();
  },
  leaCgRevisar: async () => {
    if (LS.cg.tipo === "social" && !LS.alias) { try { LS.alias = await D.aliasSocial(); } catch { LS.alias = new Map(); } }
    LS.cg.res = prepararCarga(LS.cg.tipo, LS.cg.texto, cuentasMes(), LS.alias || new Map()); pintar();
  },
  leaCgGuardar: async () => {
    const r = LS.cg.res; if (!r?.filas.length) return;
    const tipo = LS.cg.tipo;
    const ok = await confirmDialog({ title: t("lea.cg.titulo"), body: t("lea.cg.confirmar", { n: r.filas.length, q: CG_NOMBRE[tipo](), mes: etiquetaMes(LEA.mes) }), confirmLabel: t("lea.cg.guardar", { n: r.filas.length }) });
    if (!ok) return;
    const fn = tipo === "ufc" ? () => D.guardarUfcManual(mesIso(), r.filas.map(f => ({ clid: f.clid, ciudad: f.ciudad!, total_ufc: f.valor })))
      : tipo === "comms" ? () => D.guardarCommsManual(mesIso(), r.filas.map(f => ({ clid: f.clid, total: f.valor })))
      : () => D.guardarRedesManual(mesIso(), r.filas.map(f => ({ clid: f.clid, red: f.red!, score: f.valor, url: f.url ?? null, comentario_ia: f.comentario ?? null, nombre_fuente: f.partner })));
    LS.cg = { tipo, texto: "", res: null, archivo: "" };
    await accion(fn, t("lea.cg.guardadoOk", { n: r.filas.length, q: CG_NOMBRE[tipo]() }));
  },
  leaCgPlantilla: () => {
    const tipo = LS.cg.tipo, us = U();
    const mes = mesIso().slice(0, 7);
    if (tipo === "ufc") bajarCSV(`UFC_${mes}.csv`, [filaCSV(["CLID", "Partner", "Ciudad", "Autos UFC"]), ...us.map(u => filaCSV([u.clid, u.partner, u.ciudad, ""]))]);
    else {
      const vistos = new Set<string>(), unicos = us.filter(u => !vistos.has(u.clid) && !!vistos.add(u.clid));
      if (tipo === "comms") bajarCSV(`Comms_${mes}.csv`, [filaCSV(["CLID", "Partner", "Comunicaciones"]), ...unicos.map(u => filaCSV([u.clid, u.partner, u.insumos.comms ?? ""]))]);
      else bajarCSV(`Redes_IA_${mes}.csv`, [filaCSV(["CLID", "Partner", "Red", "Puntaje", "Link", "Comentario IA"]), ...unicos.map(u => filaCSV([u.clid, u.partner, "", "", "", ""]))]);
    }
  },
  leaMes: (_d: any, el: HTMLSelectElement) => { LS.detalle = null; LS.msg = ""; void cargar(el.value); },
  leaPreparar: async () => {
    const ok = await confirmDialog({ title: t("lea.preparar"), body: t("lea.prepararTexto", { mes: etiquetaMes(LEA.mes) }), confirmLabel: t("lea.preparar") });
    if (!ok) return;
    try { const n = await D.prepararMes(mesIso()); aviso(true, t("lea.preparado", { n })); }
    catch (err: any) { aviso(false, t("lea.errGuardar", { e: err?.message || String(err) })); }
    await cargar(LEA.mes);
  },
  leaTab: (_d: any, el: HTMLElement) => { LS.tab = el.dataset.v as any; pintar(); },
  leaBuscar: (_d: any, el: HTMLInputElement) => { LS.buscar = el.value; pintar(); },
  leaFiltro: (_d: any, el: HTMLSelectElement) => { (LS as any)[el.dataset.k!] = el.value; pintar(); },
  leaKpi: (_d: any, el: HTMLElement) => { LS.fCat = LS.fCat === el.dataset.c ? "" : (el.dataset.c as CatF); pintar(); },
  leaDetalle: (_d: any, el: HTMLElement) => { LS.detalle = el.dataset.id || null; pintar(); (document.getElementById("leaCerrarDrawer") as HTMLElement | null)?.focus(); },
  leaIrCarga: (_d: any, el: HTMLElement) => { LS.tab = "cargar"; LS.cg = { tipo: el.dataset.v as TipoCarga, texto: "", res: null, archivo: "" }; pintar(); },
  leaPilar: (_d: any, el: HTMLElement) => { LS.pilar = el.dataset.v as Pilar; pintar(); },
  leaVerPilar: (_d: any, el: HTMLElement) => { LS.pilar = el.dataset.p as Pilar; LS.tab = "pilares"; LS.detalle = null; pintar(); },
  leaCerrarDetalle: () => { LS.detalle = null; pintar(); },
  leaMetasRev: (_d: any, el: HTMLInputElement) => void accion(() => D.revisarMetas(mesIso(), el.checked), t("lea.guardado")),
  leaValidar: (_d: any, el: HTMLElement) => { const u = porId(el.dataset.id!); if (u) void accion(() => D.validarLlamadas(mesIso(), u.clid, u.ciudad), t("lea.validadoOk", { p: u.partner })); },
  leaCorregir: async (_d: any, el: HTMLElement) => {
    const u = porId(el.dataset.id!); if (!u) return;
    const nota = (document.getElementById(`leaNota-l-${u.id}`) as HTMLInputElement | null)?.value.trim() || "";
    if (!nota) { await alertDialog({ title: t("lea.pedirCorreccion"), body: t("lea.notaObligatoria") }); return; }
    await accion(() => D.pedirCorreccion(mesIso(), u.clid, u.ciudad, nota), t("lea.correccionOk", { p: u.partner }));
  },
  leaCorregirAbrir: (_d: any, el: HTMLElement) => {
    LS.corrigiendo = el.dataset.k || ""; pintar();
    (document.getElementById(`leaNota-${LS.corrigiendo}`) as HTMLInputElement | null)?.focus();
  },
  leaCorregirCancelar: () => { LS.corrigiendo = ""; pintar(); },
  leaValidarComms: (_d: any, el: HTMLElement) => { const u = U().find(x => x.clid === el.dataset.clid); if (u) void accion(() => D.validarComms(mesIso(), u.clid), t("lea.validadoOk", { p: u.partner })); },
  leaCorregirComms: async (_d: any, el: HTMLElement) => {
    const u = U().find(x => x.clid === el.dataset.clid); if (!u) return;
    const nota = (document.getElementById(`leaNota-c-${u.clid}`) as HTMLInputElement | null)?.value.trim() || "";
    if (!nota) { await alertDialog({ title: t("lea.pedirCorreccion"), body: t("lea.notaObligatoria") }); return; }
    await accion(() => D.corregirComms(mesIso(), u.clid, nota), t("lea.correccionOk", { p: u.partner }));
  },
  leaManual: (_d: any, el: HTMLSelectElement) => { const u = porId(el.dataset.id!); if (u) void accion(() => D.ponerCategoria(mesIso(), u.clid, u.ciudad, el.dataset.p!, el.value || null), t("lea.guardado")); },
  leaStrike: (_d: any, el: HTMLInputElement) => { const u = porId(el.dataset.id!); if (u) void accion(() => D.guardarStrike(mesIso(), u.clid, u.ciudad, el.value === "" ? null : Math.max(0, parseInt(el.value, 10) || 0)), t("lea.guardado")); },
  leaCiudadLanding: (_d: any, el: HTMLElement) => { LS.ciudadLanding = el.dataset.v || ""; pintar(); },
  leaGrupo: (_d: any, el: HTMLElement) => { LS.grupo = el.dataset.v || ""; pintar(); },
  leaElegir: (_d: any, el: HTMLInputElement) => { if (el.checked) LS.elegidos.add(el.dataset.id!); else LS.elegidos.delete(el.dataset.id!); pintar(); },
  leaElegirTodos: (_d: any, el: HTMLInputElement) => {
    const vis = U().filter(u => u.ciudad === LS.ciudadLanding && (!LS.grupo || (LS.grupo === "sin_bronce" ? esSinBronce(u.grupo) : u.grupo === LS.grupo)));
    vis.forEach(u => { if (el.checked) LS.elegidos.add(u.id); else LS.elegidos.delete(u.id); }); pintar();
  },
  leaGuardarLanding: () => {
    const filas = U().filter(u => LS.elegidos.has(u.id)).map(u => ({ clid: u.clid, ciudad: u.ciudad, grupo: u.grupo }));
    void accion(() => D.guardarLanding(mesIso(), filas), t("lea.landingGuardada", { n: filas.length }));
  },
  leaCsvLanding: () => {
    const sel = U().filter(u => LS.elegidos.has(u.id));
    bajarCSV(`Landing_list_${mesIso().slice(0, 7)}.csv`, [filaCSV(["Partner", "Ciudad", "KAM", "CLID", "Final", "Grupo"]),
      ...sel.map(u => filaCSV([u.partner, u.ciudad, u.kam, u.clid, catSheet(u.final), nombreGrupo(u.grupo)]))]);
  },
  leaCsvResumen: () => {
    bajarCSV(`RESUMEN_${mesIso().slice(0, 7)}.csv`, [filaCSV(RESUMEN_H),
      ...U().map(u => filaCSV([u.partner, u.ciudad, u.kam, u.tipo === "fleet" ? "Fleet" : "Agregador", ...PILARES.map(p => catSheet(u.pilares[p].cat)), catSheet(u.final)]))]);
  },
  leaCerrarMes: async () => {
    const ok = await confirmDialog({ title: t("lea.cerrarMes"), body: t("lea.cerrarTexto", { mes: etiquetaMes(LEA.mes) }), confirmLabel: t("lea.cerrarMes"), danger: true });
    if (!ok) return;
    const foto = U().map(u => ({ clid: u.clid, ciudad: u.ciudad, partner: u.partner, kam: u.kam, tipo: u.tipo, ad: u.ad,
      pilares: Object.fromEntries(PILARES.map(p => [p, u.pilares[p].cat])), final: u.final, grupo: u.grupo }));
    await accion(() => D.cerrarMes(mesIso(), foto), t("lea.cerradoOk"));
  },
  leaReabrir: async () => {
    const ok = await confirmDialog({ title: t("lea.reabrir"), body: t("lea.reabrirTexto", { mes: etiquetaMes(LEA.mes) }), confirmLabel: t("lea.reabrir") });
    if (ok) await accion(() => D.reabrirMes(mesIso()), t("lea.reabiertoOk"));
  },
  leaAliasAdd: async () => {
    const nombre = (document.getElementById("leaAliasNombre") as HTMLInputElement | null)?.value.trim() || "";
    const clid = (document.getElementById("leaAliasClid") as HTMLInputElement | null)?.value.trim() || "";
    if (!nombre || !clid) { await alertDialog({ title: t("lea.redesTitulo"), body: t("lea.redesFalta") }); return; }
    await accion(() => D.agregarAlias("social", normNombre(nombre), clid), t("lea.redesOk"), false);
  }
});

