// lealtadPortal.ts — Pestaña "Programa de lealtad" del portal del partner.
// El partner ve sus categorías por pilar, lo que le falta y reporta sus llamadas y sus comunicaciones
// con las RPC lealtad_enviar_llamadas / lealtad_enviar_comms (no tiene escritura directa). RLS ya lo
// limita a sus CLIDs.
import { t } from "./core/i18n";
import { escapeHTML as e } from "./core/security";
import { iconSvg, type IconName } from "./shared/icons";
import { registerActions } from "./shared/actions";
import { alertDialog } from "./shared/confirmDialog";
import { PILARES, PILARES_SIN_PLATA_EN_ORO, type Pilar } from "./domain/lealtad";
import { mesEvaluadoPorDefecto, type UnidadReal } from "./domain/lealtadUnidad";
import { badgeCat, nombrePilarDe, textoDetalle, etiquetaMes, fechaLarga, esDrive } from "./lealtadUi";
import { plazos, diasHasta, estadoEnvio } from "./domain/lealtadPlazos";
import * as D from "./lealtadData";
import { LEA } from "./lealtadData";

type Borrador = { ln: string; cn: string; lr: string; cr: string; drive: string };
const PS = { mes: mesEvaluadoPorDefecto(), cargado: "", cargando: false, borradores: new Map<string, Borrador>(), msg: "", msgError: false,
  comms: new Map<string, { total: string; drive: string }>(), sel: "", capturas: new Map<string, string[]>(), reintentar: null as null | (() => void) };

const ic = (n: IconName, s = 16) => iconSvg(n, { size: s });
const cerrado = () => !!LEA.cierre?.cerrado_at;
const FUENTE: Record<Pilar, string> = { performance: "lea.fuente.performance", calls: "lea.fuente.calls", ufc: "lea.fuente.ufc", ms: "lea.fuente.ms", comms: "lea.fuente.comms", social: "lea.fuente.social" };
// En Fleet el pilar «calls» son strikes: los registra Yango, el partner no reporta nada.
const fuente = (p: Pilar, u: UnidadReal) => t(p === "calls" && u.tipo === "fleet" ? "lea.fuente.strikes" : FUENTE[p]);

export function lealtadPartnerCargar(repintar: () => void) {
  PS.reintentar = repintar;
  if (PS.cargado === PS.mes || PS.cargando) return;
  PS.cargando = true;
  void D.cargarMiLealtad(PS.mes).then(() => { PS.cargado = PS.mes; PS.cargando = false; repintar(); });
}


/** Qué le falta para subir UN nivel, con la regla aplicada a su caso. */
function proximoNivel(u: UnidadReal): string {
  const cats = PILARES.map(p => [p, u.pilares[p].cat] as const);
  const chips = (ps: Pilar[]) => `<div class="lea-separa">${ps.map(p => `<span class="lea-separa__i">${e(nombrePilarDe(p, u))} ${badgeCat(u.pilares[p].cat)}</span>`).join("")}</div>`;
  if (u.final === "oro") return `<p class="lea-meta-t">${e(t("lea.pt.mantienes"))}</p><p>${e(t("lea.pt.mantienesTxt"))}</p>`;
  if (u.final == null) {
    // Qué falta y quién lo pone; lo que depende del partner lleva un botón al formulario.
    const pend = PILARES.filter(p => u.pilares[p].cat == null);
    const tuyo = (p: Pilar) => (p === "calls" && u.tipo === "agregador") || p === "comms";
    const item = (p: Pilar) => `<li><span><b>${e(nombrePilarDe(p, u))}</b> · <span class="lea-sub">${e(textoDetalle(u.pilares[p].detalle))}</span></span>
      ${tuyo(p) && !cerrado() ? `<button type="button" class="lea-btn lea-btn--chico" data-act="leaPtIrForm" data-f="${p}">${e(t("lea.pt.completar"))}</button>` : `<span class="lea-sub">${e(fuente(p, u))}</span>`}</li>`;
    return `<p class="lea-meta-t">${e(t("lea.pt.faltanDatos"))}</p><p>${e(t("lea.pt.faltanDatosTxt"))}</p>
      ${pend.length ? `<ul class="lea-faltan">${pend.sort((a, b) => Number(tuyo(b)) - Number(tuyo(a))).map(item).join("")}</ul>` : ""}`;
  }
  const bronces = cats.filter(([, c]) => c === "bronce").map(([p]) => p);
  if (u.final === "bronce") {
    const sobran = bronces.length - 1;
    return `<p class="lea-meta-t">${e(t("lea.pt.haciaPlata"))}</p><p>${e(t("lea.pt.haciaPlataTxt", { n: bronces.length }))}</p>
      <p class="lea-sub">${e(t("lea.pt.subeEstos", { n: sobran }))}</p>${chips(bronces)}`;
  }
  const obligatorios = cats.filter(([p, c]) => c !== "oro" && (PILARES_SIN_PLATA_EN_ORO.includes(p) || c === "bronce")).map(([p]) => p);
  const platasLibres = cats.filter(([p, c]) => c === "plata" && !PILARES_SIN_PLATA_EN_ORO.includes(p)).map(([p]) => p);
  return `<p class="lea-meta-t">${e(t("lea.pt.haciaOro"))}</p><p>${e(t("lea.pt.haciaOroTxt"))}</p>
    ${obligatorios.length ? `<p class="lea-sub">${e(t("lea.pt.llevaAOro"))}</p>${chips(obligatorios)}` : ""}
    ${platasLibres.length > 1 ? `<p class="lea-sub">${e(t("lea.pt.todosMenosUno"))}</p>${chips(platasLibres)}`
      : platasLibres.length === 1 ? `<p class="lea-sub">${e(t("lea.pt.unaPlataOk", { p: nombrePilarDe(platasLibres[0], u) }))}</p>` : ""}`;
}

const estadoTxt = (s: string): string =>
  ({ borrador: t("lea.pt.estado.borrador"), enviado: t("lea.pt.estado.enviado"), corregir: t("lea.pt.estado.corregir"), validado: t("lea.pt.estado.validado") } as Record<string, string>)[s] || s;

const num = (v: unknown) => (v == null ? "" : String(v));
function borrador(u: UnidadReal): Borrador {
  let b = PS.borradores.get(u.id);
  if (!b) {
    const l = u.llamadas;
    b = { ln: num(l?.llamadas_nuevos), cn: num(l?.conv_nuevos), lr: num(l?.llamadas_react), cr: num(l?.conv_react), drive: l?.drive_url || "" };
    PS.borradores.set(u.id, b);
  }
  return b;
}

function reporte(u: UnidadReal): string {
  const l = u.llamadas, b = borrador(u);
  const estado = l?.estado || "borrador";
  const bloqueado = cerrado() || estado === "validado";
  const dis = bloqueado ? " disabled" : "";
  const campo = (k: keyof Borrador, label: string) => `<label class="lea-campo">${e(label)}
    <input type="number" min="0" inputmode="numeric" value="${e(b[k])}" data-act-input="leaPtCampo" data-id="${e(u.id)}" data-k="${k}"${dis}></label>`;
  const ayuda = estado === "corregir" && l?.nota_kam ? `<p class="lea-alerta" role="status">${e(t("lea.pt.correccion", { nota: l.nota_kam }))}</p>` : "";
  return `<div class="lea-reporte" id="leaPtForm-calls"><h4>${e(t("lea.pt.reporteTitulo"))} <span class="lea-cat lea-cat--${estado === "validado" ? "oro" : "pend"}">${e(estadoTxt(estado))}</span></h4>
    <p class="lea-mut">${e(t("lea.pt.reporteTexto"))}</p>${ayuda}
    <div class="lea-reporte__nums"><fieldset><legend>${e(t("lea.pt.nuevos"))}</legend>${campo("ln", t("lea.pt.llamadas"))}${campo("cn", t("lea.pt.efectivas"))}</fieldset>
      <fieldset><legend>${e(t("lea.pt.reactivados"))}</legend>${campo("lr", t("lea.pt.llamadas"))}${campo("cr", t("lea.pt.efectivas"))}</fieldset></div>
    <label class="lea-campo lea-campo--full">${e(t("lea.pt.drive"))}
      <input type="url" value="${e(b.drive)}" placeholder="https://drive.google.com/…" data-act-input="leaPtCampo" data-id="${e(u.id)}" data-k="drive"${dis}></label>
    ${bloqueado ? `<p class="lea-sub">${e(cerrado() ? t("lea.pt.mesCerrado") : t("lea.pt.yaValidado"))}</p>` : `<div class="lea-acciones">
      <button type="button" class="lea-btn" data-act="leaPtGuardar" data-id="${e(u.id)}" data-enviar="0">${e(t("lea.pt.guardarBorrador"))}</button>
      <button type="button" class="lea-btn lea-btn--pri" data-act="leaPtGuardar" data-id="${e(u.id)}" data-enviar="1">${ic("check")}${e(t("lea.pt.enviar"))}</button></div>`}</div>`;
}

// Comms: UN reporte por partner (vale para todas sus ciudades): total del mes + enlace de Drive.
function reporteComms(u: UnidadReal): string {
  const r = LEA.comms.find(c => c.clid === u.clid);
  const estado = r?.estado || "borrador";
  // Cargado por Yango (KAM) sin reporte del partner: solo se informa.
  if (r && r.fuente === "manual") return `<div class="lea-reporte"><h4>${e(t("lea.pt.commsTitulo"))} <span class="lea-cat lea-cat--oro">${e(estadoTxt("validado"))}</span></h4>
    <p class="lea-mut">${e(t("lea.pt.commsCargadoYango", { n: r.total ?? 0 }))}</p></div>`;
  let b = PS.comms.get(u.clid);
  if (!b) { b = { total: num(r?.total), drive: r?.drive_url || "" }; PS.comms.set(u.clid, b); }
  const bloqueado = cerrado() || estado === "validado";
  const dis = bloqueado ? " disabled" : "";
  const varias = LEA.unidades.filter(x => x.clid === u.clid).length > 1;
  const ayuda = estado === "corregir" && r?.nota_kam ? `<p class="lea-alerta" role="status">${e(t("lea.pt.correccion", { nota: r.nota_kam }))}</p>` : "";
  return `<div class="lea-reporte" id="leaPtForm-comms"><h4>${e(t("lea.pt.commsTitulo"))} <span class="lea-cat lea-cat--${estado === "validado" ? "oro" : "pend"}">${e(estadoTxt(estado))}</span></h4>
    <p class="lea-mut">${e(t("lea.pt.commsTexto"))}${varias ? ` ${e(t("lea.pt.commsTodas"))}` : ""}</p>${ayuda}
    <div class="lea-reporte__nums"><label class="lea-campo">${e(t("lea.pt.commsTotal"))}
      <input type="number" min="0" inputmode="numeric" value="${e(b.total)}" data-act-input="leaPtCommsCampo" data-clid="${e(u.clid)}" data-k="total"${dis}></label></div>
    <label class="lea-campo lea-campo--full">${e(t("lea.pt.commsDrive"))}
      <input type="url" value="${e(b.drive)}" placeholder="https://drive.google.com/…" data-act-input="leaPtCommsCampo" data-clid="${e(u.clid)}" data-k="drive"${dis}></label>
    ${bloqueado ? `<p class="lea-sub">${e(cerrado() ? t("lea.pt.mesCerrado") : t("lea.pt.yaValidado"))}</p>` : `<div class="lea-acciones">
      <button type="button" class="lea-btn" data-act="leaPtCommsGuardar" data-clid="${e(u.clid)}" data-enviar="0">${e(t("lea.pt.guardarBorrador"))}</button>
      <button type="button" class="lea-btn lea-btn--pri" data-act="leaPtCommsGuardar" data-clid="${e(u.clid)}" data-enviar="1">${ic("check")}${e(t("lea.pt.enviar"))}</button></div>`}</div>`;
}

function pruebas(u: UnidadReal): string {
  const lista = LEA.mystery.filter(m => m.clid === u.clid).sort((a, b) => a.prueba - b.prueba);
  if (!lista.length) return `<p class="lea-mut">${e(t("lea.pt.msVacio"))}</p>`;
  return `<ul class="lea-pruebas">${lista.map(m => {
    const k = `${m.clid}|${m.prueba}`, fotos = PS.capturas.get(k);
    return `<li><div><b>${e(t("lea.pt.pruebaN", { n: m.prueba }))}</b> <span class="lea-sub">${e(m.hub_nombre)} · ${e(m.fecha)} · ${e(m.canal)}</span>
      ${m.nota != null ? `<span class="lea-sub">${e(t("lea.pt.nota", { n: m.nota }))}</span>` : ""}
      ${m.feedback ? `<p>${e(m.feedback)}</p>` : ""}
      ${fotos && !fotos.length ? `<p class="lea-sub">${e(t("lea.pt.capturaError"))}</p>` : fotos ? `<div class="lea-thumbs">${fotos.map(s => `<img src="${e(s)}" alt="${e(t("lea.pt.captura"))}">`).join("")}</div>`
        : (m.capturas?.length ? `<button type="button" class="lea-link" data-act="leaPtCapturas" data-clid="${e(m.clid)}" data-p="${m.prueba}">${e(t("lea.pt.verCapturas", { n: m.capturas.length }))}</button>` : "")}
    </div></li>`;
  }).join("")}</ul>`;
}

// Plazo del partner (día 5 del mes siguiente): qué le falta enviar y cuántos días quedan. No bloquea el envío.
function avisoPlazo(): string {
  if (cerrado()) return "";
  const ev = estadoEnvio(LEA.unidades.map(u => ({ clid: u.clid, ciudad: u.ciudad, tipo: u.tipo, llamadas: u.llamadas?.estado })),
    LEA.comms.map(c => ({ clid: c.clid, estado: c.estado, manual: c.fuente === "manual" })));
  const faltan = ev.flatMap(x => x.faltan);
  if (!faltan.length) return `<p class="lea-ok" role="status">${ic("check")} ${e(t("lea.pt.plazoOk"))}</p>`;
  const f = plazos(PS.mes).partner, d = diasHasta(f);
  const lista = faltan.map(x => x.tipo === "comms" ? t("lea.pl.faltaComms") : t("lea.pl.faltaLlamadas", { c: x.ciudad })).join(" · ");
  return `<div class="lea-aviso-plazo${d < 0 ? " is-vencido" : ""}" role="status"><b>${e(d < 0 ? t("lea.pt.plazoVencido", { f: fechaLarga(f) })
      : d === 0 ? t("lea.pt.plazoHoy") : t("lea.pt.plazo", { f: fechaLarga(f), n: d }))}</b>
    <span>${e(t("lea.pt.plazoFalta", { l: lista }))}</span></div>`;
}

export function lealtadPartnerHTML(): string {
  if (PS.cargando || PS.cargado !== PS.mes) return `<div class="lea-app"><p class="lea-mut">${e(t("lea.cargando"))}</p></div>`;
  if (LEA.error) return `<div class="lea-app"><p class="lea-alerta" role="alert">${e(LEA.error)}</p></div>`;
  if (!LEA.unidades.length) return `<div class="lea-app"><div class="lea-card"><p>${e(t("lea.pt.sinUnidades", { mes: etiquetaMes(PS.mes) }))}</p></div></div>`;
  const tarjeta = (u: UnidadReal) => `<section class="lea-card lea-portal"><div class="lea-hero"><div><h3>${e(u.partner)}</h3><p class="lea-mut">${e(u.ciudad)} · ${e(etiquetaMes(PS.mes))}${u.tipo === "fleet" ? " · Fleet" : ""}</p></div>
      <div class="lea-hero__lado"><span class="lea-sub">${e(t("lea.pt.tuCategoria"))}</span>${badgeCat(u.final, { fuerte: true })}</div></div>
    <div class="lea-card">${proximoNivel(u)}</div>
    <div class="lea-pilares">${PILARES.map(p => { const c = u.pilares[p];
      return `<div class="lea-card lea-pilar"><div class="lea-card__h"><h4>${e(nombrePilarDe(p, u))}</h4>${badgeCat(c.cat, { manual: c.manual })}</div>
        <p>${e(textoDetalle(c.detalle))}</p><p class="lea-sub">${e(fuente(p, u))}</p></div>`; }).join("")}</div>
    ${u.tipo === "agregador" ? reporte(u) : ""}
    ${reporteComms(u)}
    <h4>${e(t("lea.pt.msTitulo"))}</h4>${pruebas(u)}</section>`;
  // Varias ciudades: un selector horizontal arriba y se ve UNA a la vez (sin bajar para buscar la otra).
  const us = LEA.unidades;
  if (!us.some(u => u.id === PS.sel)) PS.sel = us[0].id;
  const variosPartners = new Set(us.map(u => u.clid)).size > 1;
  const selector = us.length > 1 ? `<div class="lea-seg lea-seg--ciudades" role="tablist" aria-label="${e(t("lea.ciudad"))}">${us.map(u =>
    `<button type="button" role="tab" aria-pressed="${u.id === PS.sel}" aria-selected="${u.id === PS.sel}" data-act="leaPtCiudad" data-id="${e(u.id)}">${variosPartners ? `${e(u.partner)} · ` : ""}${e(u.ciudad)} ${badgeCat(u.final)}</button>`).join("")}</div>` : "";
  return `<div class="lea-app">${PS.msg ? `<p class="${PS.msgError ? "lea-alerta" : "lea-ok"}" role="status">${e(PS.msg)}</p>` : ""}
    <p class="lea-mut">${e(t("lea.pt.intro", { mes: etiquetaMes(PS.mes) }))}</p>${avisoPlazo()}${selector}${tarjeta(us.find(u => u.id === PS.sel)!)}</div>`;
}

registerActions({
  leaPtCiudad: (d: any) => { PS.sel = d.id; PS.reintentar?.(); },
  leaPtCampo: (d: any, el: HTMLInputElement) => { const b = PS.borradores.get(d.id); if (b) (b as any)[d.k] = el.value; },
  leaPtGuardar: async (d: any) => {
    const u = LEA.unidades.find(x => x.id === d.id); if (!u) return;
    const b = borrador(u), enviar = d.enviar === "1";
    const n = (s: string) => (s.trim() === "" ? 0 : Math.max(0, parseInt(s, 10) || 0));
    const v = { ln: n(b.ln), cn: n(b.cn), lr: n(b.lr), cr: n(b.cr), drive: b.drive.trim() };
    let err = "";
    if (v.cn > v.ln || v.cr > v.lr) err = t("lea.pt.errEfectivas");
    else if (enviar && !esDrive(v.drive)) err = t("lea.pt.errDrive");
    else if (v.drive && !esDrive(v.drive)) err = t("lea.pt.errDrive");
    if (err) { await alertDialog({ title: t("lea.pt.reporteTitulo"), body: err }); return; }
    try { await D.enviarLlamadas(PS.mes, u, v, enviar); PS.msg = enviar ? t("lea.pt.enviado") : t("lea.pt.borradorOk"); PS.msgError = false; PS.borradores.delete(u.id); }
    catch (er: any) { PS.msg = t("lea.errGuardar", { e: er?.message || String(er) }); PS.msgError = true; }
    PS.cargado = ""; PS.cargando = false; PS.reintentar?.();
  },
  leaPtIrForm: (d: any) => {
    const f = document.getElementById(`leaPtForm-${d.f}`); if (!f) return;
    f.scrollIntoView({ behavior: "smooth", block: "start" });
    (f.querySelector("input:not([disabled])") as HTMLInputElement | null)?.focus({ preventScroll: true });
  },
  leaPtCommsCampo: (d: any, el: HTMLInputElement) => { const b = PS.comms.get(d.clid); if (b) (b as any)[d.k] = el.value; },
  leaPtCommsGuardar: async (d: any) => {
    const b = PS.comms.get(d.clid); if (!b) return;
    const enviar = d.enviar === "1";
    const total = b.total.trim() === "" ? null : parseInt(b.total, 10);
    const drive = b.drive.trim();
    let err = "";
    if (total != null && (!Number.isFinite(total) || total < 0)) err = t("lea.pt.errCommsTotal");
    else if (enviar && total == null) err = t("lea.pt.errCommsTotal");
    else if ((enviar || drive) && !esDrive(drive)) err = t("lea.pt.errDrive");
    if (err) { await alertDialog({ title: t("lea.pt.commsTitulo"), body: err }); return; }
    try { await D.enviarComms(PS.mes, d.clid, { total, drive }, enviar); PS.msg = enviar ? t("lea.pt.commsEnviado") : t("lea.pt.borradorOk"); PS.msgError = false; PS.comms.delete(d.clid); }
    catch (er: any) { PS.msg = t("lea.errGuardar", { e: er?.message || String(er) }); PS.msgError = true; }
    PS.cargado = ""; PS.cargando = false; PS.reintentar?.();
  },
  leaPtCapturas: async (d: any) => {
    const m = LEA.mystery.find(x => x.clid === d.clid && String(x.prueba) === d.p); if (!m) return;
    const urls = (await Promise.all((m.capturas || []).map(r => D.blobCaptura(r).catch(() => "")))).filter(Boolean);
    PS.capturas.set(`${m.clid}|${m.prueba}`, urls); PS.reintentar?.();
  }
});

