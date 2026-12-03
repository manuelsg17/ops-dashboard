// lealtadHub.ts — Vista del rol `hub`: registrar las 3 pruebas de Mystery Shopper de cada partner.
// El hub NO ve rendimiento ni nada interno (RLS: solo lealtad_unidades, lealtad_mystery y el bucket de capturas).
// Las capturas se suben al bucket ANTES de guardar la prueba; la fila solo guarda sus rutas.
import { t } from "./core/i18n";
import { escapeHTML as e } from "./core/security";
import { STATE } from "./core/config";
import { iconSvg, type IconName } from "./shared/icons";
import { registerActions } from "./shared/actions";
import { alertDialog } from "./shared/confirmDialog";
import { puntosTiempo, puntajePrueba, catMystery, type PruebaMs } from "./domain/lealtad";
import { mesEvaluadoPorDefecto } from "./domain/lealtadUnidad";
import { badgeCat, etiquetaMes } from "./lealtadUi";
import * as D from "./lealtadData";
import { LEA, type FilaMysteryCompleta } from "./lealtadData";

// Rúbrica de calidad oficial (PDF del programa): 10 + 10 + 10 + 20 = 50. Sin relación con la pregunta o
// respuesta pasados los 60 minutos, la prueba vale 0.
const CRITERIOS = [
  { k: "veraz", pts: 10 }, { k: "claridad", pts: 10 }, { k: "paso", pts: 10 }, { k: "unico", pts: 20 }
] as const;
const MOTIVOS_P2 = ["incompleta", "bot", "otraPersona", "otro"] as const;
const txtCrit = (k: string, ayuda = false): string => ayuda
  ? ({ veraz: t("lea.h.crit.veraz.ayuda"), claridad: t("lea.h.crit.claridad.ayuda"), paso: t("lea.h.crit.paso.ayuda"), unico: t("lea.h.crit.unico.ayuda") } as Record<string, string>)[k]
  : ({ veraz: t("lea.h.crit.veraz"), claridad: t("lea.h.crit.claridad"), paso: t("lea.h.crit.paso"), unico: t("lea.h.crit.unico") } as Record<string, string>)[k];
const txtMot = (k: string): string =>
  ({ incompleta: t("lea.h.mot.incompleta"), bot: t("lea.h.mot.bot"), otraPersona: t("lea.h.mot.otraPersona"), otro: t("lea.h.mot.otro") } as Record<string, string>)[k];
const HUBS = ["Hub 1", "Hub 2", "Hub 3"];
const LS_HUB = "yangoHubNombre";

type Resp = { horaEnvio: string; horaResp: string; min: string; si: boolean; noResp: boolean; noRel: boolean; criterios: boolean[] };
type Captura = { ruta?: string; file?: File; url: string; nombre: string };
type Borrador = Resp & { fecha: string; canal: string; contacto: string; feedback: string; capturas: Captura[]; usaP2: boolean; p2Motivo: string; p2: Resp; editando: boolean };

const respVacia = (): Resp => ({ horaEnvio: "", horaResp: "", min: "", si: false, noResp: false, noRel: false, criterios: [false, false, false, false] });
const vacio = (contacto = ""): Borrador => ({ ...respVacia(), fecha: "", canal: "", contacto, feedback: "", capturas: [], usaP2: false, p2Motivo: "", p2: respVacia(), editando: false });

const H = {
  yo: (() => { try { return localStorage.getItem(LS_HUB) || HUBS[0]; } catch { return HUBS[0]; } })(),
  mes: mesEvaluadoPorDefecto(), meses: [] as string[], cargado: "", cargando: false,
  estado: "mios" as "" | "mios" | "pend" | "curso" | "completo", buscar: "", ciudad: "",
  partner: "" as string, prueba: 0, msg: "", msgError: false, guardando: false,
  borradores: new Map<string, Borrador>()
};
let _box: HTMLElement | null = null;

// El panel de la prueba se cierra con un clic fuera de él o con Esc (el borrador queda guardado en H.borradores).
// Un clic en otra celda «Evaluar» no lo cierra: cambia de prueba.
const cerrarPanel = () => { if (H.partner) { H.partner = ""; pintar(); } };
document.addEventListener("click", ev => {
  const el = ev.target as Element | null;
  if (!H.partner || !_box?.isConnected || !(el instanceof Element)) return;
  if (el.closest(".lea-panel, [data-act='leaHAbrir'], .ui-dialog, [role='dialog'], dialog")) return;
  cerrarPanel();
}, true);
document.addEventListener("keydown", ev => {
  if (ev.key === "Escape" && H.partner && _box?.querySelector(".lea-panel") && !document.querySelector("dialog[open]")) cerrarPanel();
});
const ic = (n: IconName, s = 16) => iconSvg(n, { size: s });

// ── Lógica de una respuesta ─────────────────────────────────────────────────────────────────────
const normHora = (s: string): string | null => {
  const d = String(s).replace(/\D/g, "");
  if (d.length < 3 || d.length > 4) return null;
  const h = Number(d.slice(0, d.length - 2)), m = Number(d.slice(-2));
  return h <= 23 && m <= 59 ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` : null;
};
const minutosEntre = (a0: string, b0: string): number | null => {
  const a = normHora(a0), b = normHora(b0);
  if (!a || !b) return null;
  const m = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const d = m(b) - m(a);
  return d >= 0 ? d : null;
};
const respLista = (r: Resp) => r.noResp || (r.si && r.min !== "");
const calidadDe = (r: Resp) => (r.noRel ? 0 : r.criterios.reduce((s, c, i) => s + (c ? CRITERIOS[i].pts : 0), 0));
/** Motivo (clave i18n) por el que la prueba vale 0, o null si se califica normal. */
const motivoCero = (r: Resp): string | null =>
  r.noResp ? "lea.h.cero.noResp" : r.si && r.min !== "" && Number(r.min) >= 60 ? "lea.h.cero.tarde" : r.noRel ? "lea.h.cero.noRel" : null;
const respAMs = (r: Resp): PruebaMs => (motivoCero(r) ? { minutos: "no respondió", calidad: 0 } : { minutos: r.min === "" ? null : Number(r.min), calidad: calidadDe(r) });
const usaNotaP2 = (b: Borrador) => b.usaP2 && respLista(b.p2) && (!respLista(b) || puntajePrueba(respAMs(b.p2)) > puntajePrueba(respAMs(b)));
const efectiva = (b: Borrador): Resp => (usaNotaP2(b) ? b.p2 : b);
const lista = (b: Borrador) => respLista(b) && !!b.fecha && !!b.canal && b.capturas.length > 0 && (!b.usaP2 || (respLista(b.p2) && !!b.p2Motivo));

// ── Datos del hub ─────────────────────────────────────────────────────────────────────────────
const partnersHub = () => {
  const m = new Map<string, { clid: string; partner: string; ciudades: string[]; contacto: string }>();
  for (const u of LEA.unidades) {
    const x = m.get(u.clid) || { clid: u.clid, partner: u.partner, ciudades: [], contacto: LEA.contactos.get(u.clid) || "" };
    if (!x.ciudades.includes(u.ciudad)) x.ciudades.push(u.ciudad);
    m.set(u.clid, x);
  }
  return [...m.values()].sort((a, b) => a.partner.localeCompare(b.partner));
};
const pruebasDe = (clid: string) => LEA.mystery.filter(m => m.clid === clid).sort((a, b) => a.prueba - b.prueba);
const guardada = (clid: string, n: number): FilaMysteryCompleta | undefined => LEA.mystery.find(m => m.clid === clid && m.prueba === n);
const avance = (clid: string) => pruebasDe(clid).length;
const msDe = (m: FilaMysteryCompleta): PruebaMs => {
  const cero = m.respuestas && typeof (m.respuestas as any).cero === "string" && (m.respuestas as any).cero;
  return cero ? { minutos: "no respondió", calidad: 0 } : { minutos: m.minutos, calidad: m.calidad };
};
const meToca = (clid: string) => avance(clid) < 3 && !pruebasDe(clid).some(m => m.hub_nombre === H.yo);
const cerrado = () => !!LEA.cierre?.cerrado_at;

function desdeFila(m: FilaMysteryCompleta): Borrador {
  const r = (m.respuestas || {}) as any;
  const b = vacio(m.contacto || "");
  Object.assign(b, r.p1 || {}, { fecha: m.fecha, canal: m.canal, contacto: m.contacto || "", feedback: m.feedback || "", usaP2: !!r.usaP2, p2Motivo: r.p2Motivo || "" });
  if (r.p2) b.p2 = { ...respVacia(), ...r.p2 };
  b.capturas = (m.capturas || []).map(ruta => ({ ruta, url: "", nombre: ruta.split("/").pop() || ruta }));
  return b;
}
const claveB = (clid: string, n: number) => `${clid}|${n}`;
function actual(): Borrador | null {
  if (!H.partner) return null;
  const k = claveB(H.partner, H.prueba);
  let b = H.borradores.get(k);
  if (!b) {
    const g = guardada(H.partner, H.prueba);
    b = g ? desdeFila(g) : vacio(partnersHub().find(p => p.clid === H.partner)?.contacto || "");
    // Prueba nueva: el día de hoy ya elegido si cae en el mes evaluado (lo normal es registrar en el día).
    if (!g) { const hoy = new Date(), f = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}-${String(hoy.getDate()).padStart(2, "0")}`; if (f.slice(0, 7) === H.mes.slice(0, 7)) b.fecha = f; }
    H.borradores.set(k, b);
  }
  return b;
}

// ── Carga ─────────────────────────────────────────────────────────────────────────────────────
async function cargar() {
  H.cargando = true; pintar();
  if (!H.meses.length) { try { H.meses = await D.mesesDisponibles(); } catch { H.meses = [H.mes]; } if (!H.meses.includes(H.mes)) H.meses = [H.mes, ...H.meses].sort().reverse(); }
  await D.cargarHub(H.mes);
  H.cargado = H.mes; H.cargando = false; pintar();
}

export function renderLealtadHub(box?: HTMLElement) {
  if (box) _box = box;
  if (!_box) return;
  if (H.cargado !== H.mes && !H.cargando) { void cargar(); return; }
  pintar();
}

// ── Pintado ───────────────────────────────────────────────────────────────────────────────────
const estadoDe = (clid: string) => { const a = avance(clid); return a >= 3 ? "completo" : a === 0 ? "pend" : "curso"; };

function pintar() {
  if (!_box) return;
  const a = document.activeElement as HTMLElement | null;
  const foco = a && _box.contains(a) && a.id ? a.id : "";
  // Repintar NO debe mover la pantalla: se conserva el scroll del panel de la prueba y de la página.
  const yPanel = _box.querySelector(".lea-panel")?.scrollTop || 0, yPag = window.scrollY;
  _box.innerHTML = `<div class="lea-app"><div class="lea-shell">${cuerpo()}</div></div>`;
  const panel = _box.querySelector(".lea-panel"); if (panel) panel.scrollTop = yPanel;
  if (foco) (document.getElementById(foco) as HTMLElement | null)?.focus({ preventScroll: true });
  if (window.scrollY !== yPag) window.scrollTo({ top: yPag });
}

function cuerpo(): string {
  const todos = partnersHub();
  const q = H.buscar.trim().toLowerCase();
  const vis = todos.filter(p => (!q || p.partner.toLowerCase().includes(q)) && (!H.ciudad || p.ciudades.includes(H.ciudad))
    && (!H.estado || (H.estado === "mios" ? meToca(p.clid) : estadoDe(p.clid) === H.estado)));
  const total = todos.length * 3, hechas = todos.reduce((s, p) => s + Math.min(3, avance(p.clid)), 0);
  const cs = [...new Set(LEA.unidades.map(u => u.ciudad))].sort();
  const sel = (act: string, val: string, ops: [string, string][], label: string) =>
    `<label class="lea-campo">${e(label)}<select data-act-change="${act}">${ops.map(([v, l]) => `<option value="${e(v)}"${v === val ? " selected" : ""}>${e(l)}</option>`).join("")}</select></label>`;
  const filtro = (v: typeof H.estado, label: string, n: number) =>
    `<button type="button" class="lea-filtro${H.estado === v ? " is-on" : ""}" data-act="leaHEstado" data-v="${v}" aria-pressed="${H.estado === v}">${e(label)}<span class="lea-num">${n}</span></button>`;
  const celda = (clid: string, nombre: string, i: number) => {
    const g = guardada(clid, i + 1);
    const act = H.partner === clid && H.prueba === i + 1;
    const dentro = g ? `<b>${puntajePrueba(msDe(g))}</b><span>${e(g.hub_nombre)}</span>` : `<span class="lea-mut">${cerrado() ? "—" : e(t("lea.h.evaluar"))}</span>`;
    return `<td><button type="button" class="lea-prueba-c${g ? " is-ok" : ""}${act ? " is-act" : ""}" data-act="leaHAbrir" data-clid="${e(clid)}" data-p="${i + 1}"
      aria-label="${e(t("lea.h.celdaAria", { p: nombre, n: i + 1 }))}">${dentro}</button></td>`;
  };
  const filas = vis.map(p => {
    const ps = pruebasDe(p.clid), r = ps.length >= 3 ? catMystery(ps.map(msDe)) : null;
    return `<tr class="${H.partner === p.clid ? "is-sel" : ""}"><th scope="row"><span class="lea-p">${e(p.partner)}</span><span class="lea-sub">${e(p.ciudades.join(", "))}</span></th>
      ${[0, 1, 2].map(i => celda(p.clid, p.partner, i)).join("")}
      <td class="lea-num">${r ? r.promedio.toFixed(1) : ps.length ? `<span class="lea-mut">${e(t("lea.h.deTres", { n: ps.length }))}</span>` : "—"}</td><td>${badgeCat(r ? r.cat : null)}</td></tr>`;
  }).join("");
  const porHub = (h: string) => LEA.mystery.filter(m => m.hub_nombre === h).length;
  // El título «Mystery Shopper» ya lo pone el encabezado de la página: aquí solo la instrucción del mes.
  return `<p class="lea-mut lea-intro">${e(t("lea.h.sub", { mes: etiquetaMes(H.mes) }))}</p>
    ${H.msg ? `<p class="${H.msgError ? "lea-alerta" : "lea-ok"}" role="status">${e(H.msg)}</p>` : ""}
    ${LEA.error ? `<p class="lea-alerta" role="alert">${e(LEA.error)}</p>` : ""}
    <div class="lea-barra">
      ${sel("leaHMes", H.mes, H.meses.map(m => [m, etiquetaMes(m)] as [string, string]), t("lea.mes"))}
      ${sel("leaHYo", H.yo, HUBS.map(h => [h, h] as [string, string]), t("lea.h.evaluasComo"))}
      ${sel("leaHCiudad", H.ciudad, [["", t("lea.todas")], ...cs.map(c => [c, c] as [string, string])], t("lea.ciudad"))}
      <label class="lea-buscar">${ic("search")}<input id="leaHBuscar" type="search" value="${e(H.buscar)}" placeholder="${e(t("lea.buscar"))}" data-act-input="leaHBuscar" aria-label="${e(t("lea.buscar"))}"></label>
    </div>
    <section class="lea-kpis lea-kpis--hub"><div class="lea-kpi lea-kpi--ancho"><span class="lea-kpi__l">${e(t("lea.h.pruebas"))}</span><span class="lea-kpi__v">${hechas} <small>${e(t("lea.h.deN", { n: total }))}</small></span>
      <div class="lea-barra-m"><span class="lea-barra-m__f${total && hechas === total ? " is-ok" : ""}" style="width:${total ? ((hechas / total) * 100).toFixed(1) : 0}%"></span></div></div>
      ${HUBS.map(h => `<div class="lea-kpi${h === H.yo ? " lea-kpi--yo" : ""}"><span class="lea-kpi__l">${e(h)}${h === H.yo ? " · " + e(t("lea.h.tu")) : ""}</span><span class="lea-kpi__v">${porHub(h)}</span></div>`).join("")}</section>
    <div class="lea-filtros-g" role="group">${filtro("mios", t("lea.h.teTocan"), todos.filter(p => meToca(p.clid)).length)}${filtro("", t("lea.todos"), todos.length)}
      ${filtro("pend", t("lea.h.sinEvaluar"), todos.filter(p => estadoDe(p.clid) === "pend").length)}${filtro("curso", t("lea.h.enCurso"), todos.filter(p => estadoDe(p.clid) === "curso").length)}
      ${filtro("completo", t("lea.h.completos"), todos.filter(p => estadoDe(p.clid) === "completo").length)}</div>
    <div class="lea-hub${H.partner ? " con-panel" : ""}"><div class="lea-tabla-wrap"><table class="lea-tabla lea-tabla--hub"><thead><tr><th scope="col">${e(t("lea.partner"))}</th>
      <th>${e(t("lea.h.prueba", { n: 1 }))}</th><th>${e(t("lea.h.prueba", { n: 2 }))}</th><th>${e(t("lea.h.prueba", { n: 3 }))}</th><th class="lea-num">${e(t("lea.h.promedio"))}</th><th>${e(t("lea.categoria"))}</th></tr></thead>
      <tbody>${H.cargando && !todos.length ? `<tr><td colspan="6" class="lea-vacio">${e(t("lea.cargando"))}</td></tr>` : filas || `<tr><td colspan="6" class="lea-vacio">${e(t("lea.h.ninguno"))}</td></tr>`}</tbody></table></div>
      ${H.partner ? panel() : ""}</div>
    <p class="lea-nota">${e(cerrado() ? t("lea.h.mesCerrado") : t("lea.h.nota"))}</p>`;
}

// ── Panel de evaluación ───────────────────────────────────────────────────────────────────────
function txtMin(r: Resp): string {
  if (r.noResp) return e(t("lea.h.min.sinResp"));
  if (!r.si) return e(t("lea.h.min.elige"));
  if (r.horaResp && !normHora(r.horaResp)) return `<span class="lea-alerta">${e(t("lea.h.min.formato"))}</span>`;
  if (r.horaEnvio && !normHora(r.horaEnvio)) return `<span class="lea-alerta">${e(t("lea.h.min.formatoEnvio"))}</span>`;
  if (r.min === "") return r.horaEnvio && r.horaResp ? `<span class="lea-alerta">${e(t("lea.h.min.antes"))}</span>` : e(t("lea.h.min.escribe"));
  const m = Number(r.min);
  return m >= 60 ? e(t("lea.h.min.tarde", { m })) : e(t("lea.h.min.ok", { m, p: puntosTiempo(m) }));
}

/** Título de sección numerado en orden (la de calidad solo aparece si respondió: sin esto saltaba de 2 a 4). */
const sec = (n: number, k: string) => `${n} · ${t(k).replace(/^\d+\s*·\s*/, "")}`;

function bloque(b: Borrador, n: "" | "p2", dis: string, titT: string, titC: string): string {
  const r: Resp = n ? b.p2 : b, dn = n ? ' data-n="p2"' : "";
  const idn = n || "p1";
  const hora = (k: "horaEnvio" | "horaResp", label: string) => `<label class="lea-campo lea-hora"><span>${e(label)}</span><span class="lea-hora__in">
    <input id="leaH-${idn}-${k}" type="text" inputmode="numeric" autocomplete="off" maxlength="5" placeholder="14:05" value="${e(r[k])}" data-act-input="leaHCampo" data-k="${k}"${dn}${dis}>
    ${dis ? "" : `<button type="button" class="lea-btn lea-btn--chico" data-act="leaHAhora" data-k="${k}"${dn}>${e(t("lea.h.ahora"))}</button>`}</span></label>`;
  const sn = (v: "si" | "no", l: string) => `<button type="button" aria-pressed="${v === "si" ? r.si : r.noResp}" data-act="leaHResp" data-v="${v}"${dn}${dis}>${e(l)}</button>`;
  const cero = motivoCero(r);
  return `<fieldset class="lea-grupo-f${n ? " lea-grupo-f--sub" : ""}"><legend>${e(titT)}</legend><div class="lea-panel__grid">
      ${hora("horaEnvio", t(n ? "lea.h.horaEnvio2" : "lea.h.horaEnvio"))}
      <div class="lea-campo"><span>${e(t("lea.h.respondio"))}</span><div class="lea-seg" role="group">${sn("si", t("lea.h.si"))}${sn("no", t("lea.h.no60"))}</div></div>
      ${r.si ? hora("horaResp", t("lea.h.horaResp")) : ""}</div><p class="lea-sub" data-vivo="min${idn}">${txtMin(r)}</p></fieldset>
    ${r.si ? `<fieldset class="lea-grupo-f${n ? " lea-grupo-f--sub" : ""}"><legend>${e(titC)}</legend><div class="lea-criterios">
      ${CRITERIOS.map((c, k) => `<label class="lea-check"><input type="checkbox" data-act-change="leaHCriterio" data-k="${k}"${dn}${r.criterios[k] ? " checked" : ""}${dis || (r.noRel ? " disabled" : "")}>
        <span>${e(txtCrit(c.k))}<span class="lea-sub"> · ${e(txtCrit(c.k, true))}</span></span><span class="lea-num lea-mut">${c.pts}</span></label>`).join("")}</div>
      <label class="lea-check lea-check--alerta"><input type="checkbox" data-act-change="leaHNoRel"${dn}${r.noRel ? " checked" : ""}${dis}><span>${e(t("lea.h.noRel"))}</span></label>
      <p class="lea-sub">${e(t("lea.h.calidad", { n: cero ? 0 : calidadDe(r) }))}</p></fieldset>` : ""}
    ${cero && r.si ? `<p class="lea-aviso">${ic("alert-triangle", 14)} ${e(t(cero))}</p>` : ""}`;
}

function pie(b: Borrador, dis: boolean): string {
  const ef = efectiva(b);
  const falta = [!b.fecha && t("lea.h.f.fecha"), !b.canal && t("lea.h.f.canal"), !b.si && !b.noResp && t("lea.h.f.respondio"), b.si && b.min === "" && t("lea.h.f.horaResp"),
    !b.capturas.length && t("lea.h.f.captura"), b.usaP2 && !b.p2Motivo && t("lea.h.f.motivo2"), b.usaP2 && !respLista(b.p2) && t("lea.h.f.resp2")].filter(Boolean) as string[];
  return `<footer class="lea-panel__pie"><p><span class="lea-kpi__l">${e(usaNotaP2(b) ? t("lea.h.notaFinal2") : t("lea.h.puntaje"))}</span>
    <b class="lea-dato">${respLista(ef) ? puntajePrueba(respAMs(ef)) : "—"}<small> / 100</small></b></p>
    ${dis ? "" : `<button type="button" class="lea-btn lea-btn--pri" data-act="leaHGuardar"${lista(b) && !H.guardando ? "" : " disabled"}>${e(t("lea.h.guardarPrueba", { n: H.prueba }))}</button>`}</footer>
    ${!dis && !lista(b) ? `<p class="lea-sub">${e(t("lea.h.falta", { l: falta.join(", ") }))}</p>` : ""}`;
}

function panel(): string {
  const b = actual(); if (!b) return "";
  const p = partnersHub().find(x => x.clid === H.partner); if (!p) return "";
  const g = guardada(H.partner, H.prueba);
  const mia = !!g && g.hub_user === (STATE as any).userId;
  const bloqueado = cerrado() || (!!g && !b.editando);
  const dis = bloqueado ? " disabled" : "";
  const opt = (v: string, l: string) => `<option value="${v}"${b.canal === v ? " selected" : ""}>${e(l)}</option>`;
  const otraMia = pruebasDe(H.partner).some(m => m.prueba !== H.prueba && m.hub_nombre === H.yo);
  const [anio, mm] = H.mes.split("-").map(Number);
  const dias = new Date(anio, mm, 0).getDate();
  const registrado = p.contacto;
  const thumbs = b.capturas.length ? `<div class="lea-thumbs">${b.capturas.map((c, k) => `<figure>${c.url ? `<img src="${e(c.url)}" alt="${e(c.nombre)}">` : `<span class="lea-mut">${e(c.nombre)}</span>`}
    ${bloqueado ? "" : `<button type="button" class="lea-icono" data-act="leaHQuitar" data-k="${k}" aria-label="${e(t("lea.h.quitar"))}">${ic("x", 12)}</button>`}</figure>`).join("")}</div>`
    : `<p class="lea-sub">${e(t("lea.h.capturaObligatoria"))}</p>`;
  return `<aside class="lea-card lea-panel" aria-label="${e(t("lea.h.evaluarA", { p: p.partner }))}">
    <header class="lea-card__h"><div><h3>${e(p.partner)}</h3><p class="lea-mut">${e(p.ciudades.join(", "))}</p></div>
      <button type="button" class="lea-icono" data-act="leaHCerrar" aria-label="${e(t("lea.cerrar"))}">${ic("x")}</button></header>
    <div class="lea-seg" role="group">${[1, 2, 3].map(k => `<button type="button" aria-pressed="${k === H.prueba}" data-act="leaHAbrir" data-clid="${e(H.partner)}" data-p="${k}">${e(t("lea.h.prueba", { n: k }))}${guardada(H.partner, k) ? " ✓" : ""}</button>`).join("")}</div>
    ${g ? `<p class="lea-info">${ic("lock", 14)} ${e(t("lea.h.guardadaPor", { h: g.hub_nombre }))}${mia && !cerrado() && !b.editando ? ` <button type="button" class="lea-link" data-act="leaHEditar">${e(t("lea.h.corregir"))}</button>` : ""}</p>`
      : otraMia ? `<p class="lea-aviso">${ic("alert-triangle", 14)} ${e(t("lea.h.yaHiciste"))}</p>` : ""}
    <fieldset class="lea-grupo-f"><legend>${e(sec(1, "lea.h.s1"))}</legend><div class="lea-panel__grid">
      <label class="lea-campo"><span>${e(t("lea.h.dia"))}</span><select data-act-change="leaHSel" data-k="fecha"${dis}><option value="">${e(t("lea.h.elegir"))}</option>${Array.from({ length: dias }, (_, k) => {
        const f = `${anio}-${String(mm).padStart(2, "0")}-${String(k + 1).padStart(2, "0")}`;
        return `<option value="${f}"${b.fecha === f ? " selected" : ""}>${e(f.slice(8) + "/" + f.slice(5, 7))}</option>`;
      }).join("")}</select></label>
      <label class="lea-campo"><span>${e(t("lea.h.canal"))}</span><select data-act-change="leaHSel" data-k="canal"${dis}>${opt("", t("lea.h.elegir"))}${opt("WhatsApp", "WhatsApp")}${opt("Llamada", t("lea.h.llamada"))}${opt("Telegram", "Telegram")}${opt("Redes", t("lea.h.redes"))}</select></label>
      <label class="lea-campo lea-span2"><span>${e(registrado ? t("lea.h.numRegistrado") : t("lea.h.numLibre"))}</span><input id="leaH-contacto" type="tel" value="${e(b.contacto)}" placeholder="+51 9…" data-act-input="leaHCampo" data-k="contacto"${dis}></label></div></fieldset>
    ${bloque(b, "", dis, sec(2, "lea.h.s2"), sec(3, "lea.h.s3"))}
    <fieldset class="lea-grupo-f"><legend>${e(sec(b.si ? 4 : 3, "lea.h.s4"))}</legend>
      ${bloqueado ? "" : `<label class="lea-subir">${ic("image")}<span>${e(t("lea.h.agregarCapturas"))}</span><input type="file" accept="image/png,image/jpeg,image/webp" multiple data-act-change="leaHCapturas"></label>`}
      ${thumbs}
      <label class="lea-campo lea-campo--full"><span>${e(t("lea.h.comentario"))}</span><textarea id="leaH-feedback" rows="3" data-act-input="leaHCampo" data-k="feedback"${dis}>${e(b.feedback)}</textarea></label></fieldset>
    <fieldset class="lea-grupo-f lea-p2"><legend>${e(sec(b.si ? 5 : 4, "lea.h.s5"))} <span class="lea-mut">(${e(t("lea.h.opcional"))})</span></legend>
      <label class="lea-check"><input type="checkbox" data-act-change="leaHUsaP2"${b.usaP2 ? " checked" : ""}${dis}> ${e(t("lea.h.usaP2"))}</label>
      ${b.usaP2 ? `<label class="lea-campo"><span>${e(t("lea.h.porque"))}</span><select data-act-change="leaHSel" data-k="p2Motivo"${dis}><option value="">${e(t("lea.h.elegir"))}</option>
        ${MOTIVOS_P2.map(m => `<option value="${m}"${b.p2Motivo === m ? " selected" : ""}>${e(txtMot(m))}</option>`).join("")}</select></label>
        ${bloque(b, "p2", dis, t("lea.h.tiempo2"), t("lea.h.calidad2"))}` : `<p class="lea-sub">${e(t("lea.h.p2Ayuda"))}</p>`}</fieldset>
    <div data-vivo="pie">${pie(b, bloqueado)}</div></aside>`;
}

/** Actualiza en vivo lo que depende de lo tecleado, sin repintar (así no se pierde el foco). */
function vivo() {
  const b = actual(); if (!b || !_box) return;
  const set = (k: string, html: string) => { const n = _box!.querySelector(`[data-vivo="${k}"]`); if (n) n.innerHTML = html; };
  set("minp1", txtMin(b)); if (b.usaP2) set("minp2", txtMin(b.p2));
  set("pie", pie(b, false));
}

// ── Acciones ──────────────────────────────────────────────────────────────────────────────────
const resp = (b: Borrador, n?: string): Resp => (n === "p2" ? b.p2 : b);
function recalcMin(r: Resp) {
  const m = minutosEntre(r.horaEnvio, r.horaResp);
  r.min = r.si && m != null ? String(m) : "";
}
const horaAhora = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

async function guardar() {
  const b = actual(); if (!b || !lista(b) || H.guardando) return;
  H.guardando = true; H.msg = ""; pintar();
  try {
    // 1) Capturas nuevas al bucket (si alguna falla, no se guarda la prueba).
    const rutas: string[] = [];
    for (const c of b.capturas) {
      if (c.ruta) { rutas.push(c.ruta); continue; }
      const ruta = await D.subirCaptura(H.mes, H.partner, H.prueba, c.file!);
      c.ruta = ruta; c.file = undefined; rutas.push(ruta);
    }
    // 2) La prueba: la nota es la de la respuesta que cuenta; `cero` deja constancia de por qué vale 0.
    const ef = efectiva(b), ms = respAMs(ef), cero = motivoCero(ef);
    const stripR = (r: Resp) => ({ horaEnvio: r.horaEnvio, horaResp: r.horaResp, min: r.min, si: r.si, noResp: r.noResp, noRel: r.noRel, criterios: r.criterios });
    await D.guardarPrueba({
      mes: H.mes, clid: H.partner, prueba: H.prueba, fecha: b.fecha, canal: b.canal, contacto: b.contacto || null,
      respuestas: { p1: stripR(b), p2: b.usaP2 ? stripR(b.p2) : null, usaP2: b.usaP2, p2Motivo: b.usaP2 ? b.p2Motivo : null, cero: cero ? cero.replace("lea.h.cero.", "") : null },
      minutos: typeof ms.minutos === "number" ? ms.minutos : null, puntos_tiempo: puntosTiempo(ms.minutos), calidad: ms.calidad, nota: puntajePrueba(ms),
      feedback: b.feedback.trim() || null, capturas: rutas, hub_nombre: H.yo
    });
    H.msg = t("lea.h.guardadaOk", { n: H.prueba }); H.msgError = false;
    H.borradores.delete(claveB(H.partner, H.prueba));
    await D.cargarHub(H.mes);
    const sig = partnersHub().find(p => meToca(p.clid));
    if (sig) { H.partner = sig.clid; H.prueba = (pruebasDe(sig.clid).length || 0) + 1; if (H.prueba > 3) H.prueba = 3; } else H.partner = "";
  } catch (err: any) {
    H.msg = t("lea.errGuardar", { e: err?.message || String(err) }); H.msgError = true;
  }
  H.guardando = false; pintar();
}

registerActions({
  leaHMes: (_d: any, el: HTMLSelectElement) => { H.mes = el.value; H.cargado = ""; H.partner = ""; H.msg = ""; H.borradores.clear(); renderLealtadHub(); },
  leaHYo: (_d: any, el: HTMLSelectElement) => { H.yo = el.value; try { localStorage.setItem(LS_HUB, H.yo); } catch { /* modo privado */ } pintar(); },
  leaHCiudad: (_d: any, el: HTMLSelectElement) => { H.ciudad = el.value; pintar(); },
  leaHBuscar: (_d: any, el: HTMLInputElement) => { H.buscar = el.value; pintar(); },
  leaHEstado: (d: any) => { H.estado = d.v; pintar(); },
  leaHAbrir: (d: any) => { H.partner = d.clid; H.prueba = Number(d.p); H.msg = ""; pintar(); },
  leaHCerrar: () => { H.partner = ""; pintar(); },
  leaHEditar: () => { const b = actual(); if (b) { b.editando = true; pintar(); } },
  leaHSel: (d: any, el: HTMLSelectElement) => { const b = actual(); if (!b) return; (b as any)[d.k] = el.value; pintar(); },
  leaHCampo: (d: any, el: HTMLInputElement) => {
    const b = actual(); if (!b) return;
    if (d.k === "horaEnvio" || d.k === "horaResp") { const r = resp(b, d.n); r[d.k as "horaEnvio"] = el.value; recalcMin(r); }
    else (b as any)[d.k] = el.value;
    vivo();
  },
  leaHAhora: (d: any) => { const b = actual(); if (!b) return; const r = resp(b, d.n); r[d.k as "horaEnvio"] = horaAhora(); recalcMin(r); pintar(); },
  leaHResp: (d: any) => { const b = actual(); if (!b) return; const r = resp(b, d.n); r.si = d.v === "si"; r.noResp = d.v === "no"; if (r.noResp) { r.min = ""; r.horaResp = ""; r.criterios = [false, false, false, false]; r.noRel = false; } else recalcMin(r); pintar(); },
  leaHCriterio: (d: any, el: HTMLInputElement) => { const b = actual(); if (!b) return; resp(b, d.n).criterios[Number(d.k)] = el.checked; pintar(); },
  leaHNoRel: (d: any, el: HTMLInputElement) => { const b = actual(); if (!b) return; resp(b, d.n).noRel = el.checked; pintar(); },
  leaHUsaP2: (_d: any, el: HTMLInputElement) => { const b = actual(); if (!b) return; b.usaP2 = el.checked; pintar(); },
  leaHCapturas: (_d: any, el: HTMLInputElement) => {
    const b = actual(); if (!b) return;
    for (const f of Array.from(el.files || [])) {
      if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 5 * 1024 * 1024) { void alertDialog({ title: t("lea.h.capturas"), body: t("lea.h.capturaInvalida", { n: f.name }) }); continue; }
      b.capturas.push({ file: f, url: URL.createObjectURL(f), nombre: f.name });
    }
    pintar();
  },
  leaHQuitar: (d: any) => { const b = actual(); if (!b) return; b.capturas.splice(Number(d.k), 1); pintar(); },
  leaHGuardar: () => void guardar()
});
