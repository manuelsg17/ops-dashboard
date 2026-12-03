// dev/lealtad/maqueta.ts — Maqueta de la sección "Programa de lealtad" (SOLO dev): ?ui=lealtad
//
// Pedido de Manuel (2-dic-2026): llevar el Park Monthly Tracker al dashboard. Segunda versión,
// con su feedback ("full foco en UI/UX, piensa como hub expert"):
//   1. Tablero del mes — filtro por columna (cada pilar: Oro/Plata/Bronce/Pendiente), orden de mejor a peor.
//   2. Landing list — grupos por mezcla de categorías + selección por ciudad.
//   3. Portal del partner — cada pilar dice quién lo carga y cuándo; Calls: el partner escribe sus totales y pega
//      el enlace de Drive con el detalle de las llamadas; Comms del 1 al último día del mes (con avance al 15); MS con feedback y capturas del hub.
//   4. Hub — vista general tipo Sheet (partner × prueba, qué hub evaluó) + panel para evaluar.
// Cálculo: domain/lealtad.ts (regla del PROGRAMA). Datos: octubre 2026 del Sheet (octubre.local.json,
// no versionado). Lo que se carga en la maqueta vive solo en esta pestaña.

import "./maqueta.css";
import { registerActions } from "../../shared/actions";
import { escapeHTML as e } from "../../core/security";
import { iconSvg } from "../../shared/icons";
import {
  PILARES, PILARES_SIN_PLATA_EN_ORO, RUBRICA, catCalls, catMystery, puntajePrueba, puntosTiempo, resultadoPartner, esSinBronce, ORDEN_GRUPOS, tramoCalls, segmentoUfc,
  type Cat, type Pilar, type GrupoLanding, type PruebaMs
} from "../../domain/lealtad";
import { construirUnidades, type UnidadLealtad, type Extracto } from "./datos";

type Vista = "tablero" | "landing" | "portal" | "hub";
type CatF = Cat | "pend";
/** Una respuesta del partner: tiempo (horas → minutos) y calidad (criterios → puntos). */
type Resp = { horaEnvio: string; horaResp: string; min: string; si: boolean; noResp: boolean; noRel: boolean; q: string; criterios: boolean[] };
/** La 2ª pregunta es opcional y a criterio del hub: si la usa, su nota REEMPLAZA a la de la primera. */
type Prueba = Resp & {
  hub: string; fecha: string; canal: string; contacto: string; feedback: string; capturas: { nombre: string; url: string }[]; guardada: boolean;
  usaP2: boolean; p2Motivo: string; p2: Resp;
};
/** enviado = "" (borrador) o la fecha y hora del envío. revision = lo que decidió el KAM. */
type ReporteCalls = { drive: string; driveTocado: boolean; ln: string; cn: string; lr: string; cr: string; enviado: string; revision: "" | "ok" | "corregir"; notaKam: string; validadoEl: string };

const archivos = (import.meta as any).glob("./octubre*.local.json", { eager: true, import: "default" }) as Record<string, Extracto>;
const extracto = Object.values(archivos)[0] || null;
/** Número registrado de cada partner (para el Mystery Shopper). Archivo local, no versionado:
 *  contactos.local.json = { "NOMBRE DEL PARTNER": "+51 9…" }. Sin archivo, el hub lo escribe. */
const CONTACTOS = (Object.values((import.meta as any).glob("./contactos.local.json", { eager: true, import: "default" }))[0] || {}) as Record<string, string>;
const U: UnidadLealtad[] = extracto ? construirUnidades(extracto) : [];
const PARTNERS = [...new Set(U.map(u => u.partner))].sort((a, b) => a.localeCompare(b));
const HUBS = ["Hub 1", "Hub 2", "Hub 3"]; // nombres de ejemplo: los 3 hubs rotan
const CIUDADES = ["Lima", "Trujillo", "Arequipa"];

const NOMBRE_PILAR: Record<Pilar, string> = {
  performance: "Performance", calls: "Calls / Strikes", ufc: "UFC", ms: "Mystery Shopper", comms: "Comms", social: "Social Media"
};
const CORTO_PILAR: Record<Pilar, string> = { performance: "Performance", calls: "Calls", ufc: "UFC", ms: "Mystery", comms: "Comms", social: "Social" };
const NOMBRE_CAT: Record<CatF, string> = { oro: "Oro", plata: "Plata", bronce: "Bronce", pend: "Pendiente" };
const CATS_F: CatF[] = ["oro", "plata", "bronce", "pend"];
const NOMBRE_GRUPO: Record<GrupoLanding, string> = {
  todo_oro: "Todo Oro", una_plata: "Solo 1 Plata", dos_platas: "2 Platas", tres_mas_platas: "3 o más Platas",
  un_bronce: "1 Bronce", dos_mas_bronces: "2 o más Bronces", incompleto: "Falta un pilar"
};
const RANGO: Record<CatF, number> = { oro: 0, plata: 1, bronce: 2, pend: 3 };

// ── Estado (solo esta pestaña) ───────────────────────────────────────────────────────────────
const respVacia = (): Resp => ({ horaEnvio: "", horaResp: "", min: "", si: false, noResp: false, noRel: false, q: "", criterios: [false, false, false, false] });
const vacia = (): Prueba => ({ ...respVacia(), hub: "", fecha: "", canal: "", contacto: "", feedback: "", capturas: [], guardada: false, usaP2: false, p2Motivo: "", p2: respVacia() });
const pruebasDeOctubre = (u: UnidadLealtad): Prueba[] => [0, 1, 2].map(i => {
  const p = u.insumos.ms[i];
  const min = p?.minutos;
  const noResp = typeof min === "string" && min.trim() !== "" && isNaN(Number(min));
  const t: Prueba = {
    ...vacia(), noResp, si: !noResp && typeof min === "number",
    min: typeof min === "number" ? String(min) : "",
    q: typeof p?.calidad === "number" ? String(p.calidad) : ""
  };
  t.guardada = noResp || t.min !== "" || t.q !== "";
  return t;
});
type Mes = "oct" | "nov";
const NOMBRE_MES: Record<Mes, string> = { oct: "Octubre", nov: "Noviembre" };
const MS_MES: Record<Mes, Record<string, Prueba[]>> = { oct: {}, nov: {} };
for (const p of PARTNERS) {
  MS_MES.oct[p] = pruebasDeOctubre(U.find(u => u.partner === p)!);
  MS_MES.nov[p] = [vacia(), vacia(), vacia()];
}

const ST = {
  vista: "tablero" as Vista,
  // tablero
  buscar: "", kam: "", ciudad: "", tipo: "", orden: "mejor" as "mejor" | "peor" | "az",
  filtroCol: {} as Partial<Record<Pilar | "final", CatF[]>>,
  menu: "" as "" | Pilar | "final",
  // landing
  grupo: "" as "" | GrupoLanding | "sin_bronce",
  ciudadLanding: "Lima",
  elegidos: new Set<string>(),
  // portal
  partner: PARTNERS[0] || "", portalId: "",
  calls: {} as Record<string, ReporteCalls>,
  // hub
  hubYo: HUBS[0], hubMes: "nov" as Mes, hubEstado: "mios" as "" | "mios" | "pend" | "curso" | "completo", hubUltimo: { fecha: "", canal: "" }, hubBuscar: "", hubCiudad: "",
  hubPartner: "", hubPrueba: 0, aviso: "",
  // KAM
  detalle: "", corrigiendo: "", notaBorrador: "",
  strikes: {} as Record<string, string>, metasRevisadas: false, abrirStrikes: false
};

// ── Piezas comunes ───────────────────────────────────────────────────────────────────────────
const ic = (n: string, s = 16) => iconSvg(n, { size: s });
const catF = (c: Cat | null): CatF => c || "pend";
const badge = (c: Cat | null, extra = "", title = "") =>
  `<span class="lea-cat lea-cat--${catF(c)}${extra}"${title ? ` title="${e(title)}"` : ""}>${NOMBRE_CAT[catF(c)]}</span>`;
const celdaPilar = (u: UnidadLealtad, p: Pilar) => {
  const c = u.pilares[p];
  return badge(c.cat, c.manual ? " lea-cat--kam" : "", `${NOMBRE_PILAR[p]}: ${c.detalle}${c.manual ? " · categoría puesta por el KAM" : ""}`);
};
const sel = (act: string, vals: [string, string][], val: string, label: string, extra = "") =>
  `<label class="lea-campo"><span>${label}</span><select data-act-change="${act}"${extra}>${vals.map(([v, t]) => `<option value="${e(v)}"${v === val ? " selected" : ""}>${e(t)}</option>`).join("")}</select></label>`;
const fechaCorta = (iso: string) => { const d = new Date(iso + "T12:00:00"); return isNaN(+d) ? iso : d.toLocaleDateString("es-PE", { day: "numeric", month: "short" }); };
const ahora = () => new Date().toLocaleString("es-PE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).replace(/\.,/, ",");
const n0 = (v: number) => Math.round(v).toLocaleString("es-PE");
const pc = (v: number) => (v * 100).toFixed(1) + "%";
const puntaje = (u: UnidadLealtad) => {
  let oro = 0, bronce = 0;
  for (const p of PILARES) { const c = u.pilares[p].cat; if (c === "oro") oro++; if (c === "bronce") bronce++; }
  return { oro, bronce };
};

// ── 1. Tablero del mes ──────────────────────────────────────────────────────────────────────
function pasaFiltros(u: UnidadLealtad, sin?: Pilar | "final"): boolean {
  const q = ST.buscar.trim().toLowerCase();
  if (q && !u.partner.toLowerCase().includes(q)) return false;
  if (ST.kam && u.kam !== ST.kam) return false;
  if (ST.ciudad && u.ciudad !== ST.ciudad) return false;
  if (ST.tipo && u.tipo !== ST.tipo) return false;
  for (const [col, cats] of Object.entries(ST.filtroCol) as [Pilar | "final", CatF[]][]) {
    if (col === sin || !cats?.length) continue;
    const c = col === "final" ? u.final : u.pilares[col].cat;
    if (!cats.includes(catF(c))) return false;
  }
  return true;
}

function menuColumna(col: Pilar | "final"): string {
  const base = U.filter(u => pasaFiltros(u, col));
  const activos = ST.filtroCol[col] || [];
  const filas = CATS_F.map(c => {
    const n = base.filter(u => catF(col === "final" ? u.final : u.pilares[col].cat) === c).length;
    return `<label class="lea-fmenu__op"><input type="checkbox" data-act-change="leaFiltroCat" data-col="${col}" data-c="${c}"${activos.includes(c) ? " checked" : ""}>
      ${badge(c === "pend" ? null : c)}<span class="lea-num">${n}</span></label>`;
  }).join("");
  return `<div class="lea-fmenu" role="dialog" aria-label="Filtrar ${col === "final" ? "categoría final" : NOMBRE_PILAR[col]}">
    <p class="lea-fmenu__t">Mostrar solo</p>${filas}
    <button type="button" class="lea-link" data-act="leaFiltroLimpiar" data-col="${col}"${activos.length ? "" : " disabled"}>Quitar filtro</button></div>`;
}

function thFiltro(col: Pilar | "final", label: string): string {
  const n = ST.filtroCol[col]?.length || 0;
  return `<th class="lea-th-f${n ? " is-on" : ""}"><button type="button" class="lea-th-btn" data-act="leaMenu" data-col="${col}" aria-expanded="${ST.menu === col}">
    ${e(label)}${ic("filter", 13)}${n ? `<span class="lea-th-n">${n}</span>` : ""}</button>${ST.menu === col ? menuColumna(col) : ""}</th>`;
}

function tablero(): string {
  const f = U.filter(u => pasaFiltros(u));
  const ord = [...f].sort((a, b) => {
    if (ST.orden === "az") return a.partner.localeCompare(b.partner) || a.ciudad.localeCompare(b.ciudad);
    const s = ST.orden === "peor" ? -1 : 1;
    const pa = puntaje(a), pb = puntaje(b);
    return s * (RANGO[catF(a.final)] - RANGO[catF(b.final)] || pb.oro - pa.oro || pa.bronce - pb.bronce) || a.partner.localeCompare(b.partner);
  });
  const n = { oro: 0, plata: 0, bronce: 0, pend: 0 } as Record<CatF, number>;
  for (const u of U.filter(x => pasaFiltros(x, "final"))) n[catF(u.final)]++;
  const finalOn = ST.filtroCol.final || [];
  const kpi = (c: CatF) => `<button type="button" class="lea-kpi lea-kpi--${c}${finalOn.includes(c) ? " is-on" : ""}" data-act="leaKpi" data-c="${c}" aria-pressed="${finalOn.includes(c)}">
      <span class="lea-kpi__l">${NOMBRE_CAT[c]}</span><span class="lea-kpi__v">${n[c]}</span></button>`;

  const resPartner = new Map<string, ReturnType<typeof resultadoPartner>>();
  for (const p of PARTNERS) resPartner.set(p, resultadoPartner(U.filter(u => u.partner === p).map(u => u.final)));
  const filas = ord.map(u => {
    const cambia = u.final !== u.cfSheet;
    const r = resPartner.get(u.partner)!;
    const varias = U.filter(x => x.partner === u.partner).length > 1;
    return `<tr>
      <th scope="row"><button type="button" class="lea-p lea-p--btn" data-act="leaDetalle" data-id="${e(u.id)}">${e(u.partner)}</button><span class="lea-sub">${e(u.ciudad)} · ${e(u.kam)}${u.tipo === "fleet" ? ` · <b>Fleet</b>` : ""}${varias && r === "revisar" ? ` · <span class="lea-alerta">revisar partner</span>` : ""}</span></th>
      ${PILARES.map(p => `<td>${celdaPilar(u, p)}</td>`).join("")}
      <td class="lea-td-final">${badge(u.final, " lea-cat--fuerte")}${cambia ? `<span class="lea-sub" title="La columna CF del Sheet daba otra categoría">Sheet: ${u.cfSheet ? NOMBRE_CAT[u.cfSheet] : "—"}</span>` : ""}</td></tr>`;
  }).join("");

  const chips: string[] = [];
  for (const [col, cats] of Object.entries(ST.filtroCol) as [Pilar | "final", CatF[]][]) {
    if (!cats?.length) continue;
    chips.push(`<span class="lea-chip">${col === "final" ? "Final" : CORTO_PILAR[col]}: ${cats.map(c => NOMBRE_CAT[c]).join(" o ")}
      <button type="button" data-act="leaFiltroLimpiar" data-col="${col}" aria-label="Quitar filtro">${ic("x", 12)}</button></span>`);
  }
  const hayFiltros = chips.length || ST.buscar || ST.kam || ST.ciudad || ST.tipo;

  return `${mesKam()}${colaKam()}<section class="lea-kpis" aria-label="Categoría final">${(["oro", "plata", "bronce", "pend"] as CatF[]).map(kpi).join("")}</section>
    <div class="lea-barra">
      <label class="lea-buscar">${ic("search")}<input type="search" placeholder="Buscar partner" value="${e(ST.buscar)}" data-act-input="leaBuscar" aria-label="Buscar partner"></label>
      ${sel("leaFiltro", [["", "Todos"], ...[...new Set(U.map(u => u.kam))].sort().map(k => [k, k] as [string, string])], ST.kam, "KAM", ' data-k="kam"')}
      ${sel("leaFiltro", [["", "Todas"], ...CIUDADES.map(c => [c, c] as [string, string])], ST.ciudad, "Ciudad", ' data-k="ciudad"')}
      ${sel("leaFiltro", [["", "Todos"], ["agregador", "Agregador"], ["fleet", "Fleet"]], ST.tipo, "Tipo", ' data-k="tipo"')}
      ${sel("leaOrden", [["mejor", "Mejor a peor"], ["peor", "Peor a mejor"], ["az", "Partner A–Z"]], ST.orden, "Ordenar")}
    </div>
    ${hayFiltros ? `<div class="lea-chips">${chips.join("")}<span class="lea-mut">${ord.length} de ${U.length}</span><button type="button" class="lea-link" data-act="leaLimpiarTodo">Quitar todos los filtros</button></div>` : ""}
    <div class="lea-tabla-wrap"><table class="lea-tabla lea-tabla--tablero">
      <thead><tr><th scope="col">Partner</th>${PILARES.map(p => thFiltro(p, CORTO_PILAR[p])).join("")}${thFiltro("final", "Final")}</tr></thead>
      <tbody>${filas || `<tr><td colspan="8" class="lea-vacio">Ningún partner con estos filtros.</td></tr>`}</tbody></table></div>
    <p class="lea-nota"><span class="lea-cat lea-cat--oro lea-cat--kam">Oro</span> con borde punteado = la puso el KAM (en octubre Performance, UFC y Social Media se tipearon).
      Final: Oro = todo Oro con máximo 1 Plata, que no puede ser Performance ni Mystery Shopper; 2 Bronces = Bronce.</p>`;
}

// ── 2. Landing list ─────────────────────────────────────────────────────────────────────────
function landing(): string {
  const enCiudad = U.filter(u => u.ciudad === ST.ciudadLanding);
  const enGrupo = (u: UnidadLealtad, g: string) => g === "sin_bronce" ? esSinBronce(u.grupo) : u.grupo === g;
  const cuenta = (g: string) => enCiudad.filter(u => enGrupo(u, g)).length;
  const grupos: [string, string][] = [["todo_oro", "Todo Oro"], ["una_plata", "Solo 1 Plata"], ["dos_platas", "2 Platas"], ["tres_mas_platas", "3+ Platas"], ["un_bronce", "1 Bronce"], ["dos_mas_bronces", "2+ Bronces"]];
  const chip = ([g, label]: [string, string]) => `<button type="button" class="lea-filtro${ST.grupo === g ? " is-on" : ""}" data-act="leaGrupo" data-v="${g}" aria-pressed="${ST.grupo === g}">${label}<span class="lea-num">${cuenta(g)}</span></button>`;
  const lista = enCiudad.filter(u => !ST.grupo || enGrupo(u, ST.grupo))
    .sort((a, b) => ORDEN_GRUPOS.indexOf(a.grupo) - ORDEN_GRUPOS.indexOf(b.grupo) || puntaje(b).oro - puntaje(a).oro || a.partner.localeCompare(b.partner));
  const filas = lista.map(u => `<tr class="${ST.elegidos.has(u.id) ? "is-sel" : ""}">
      <td class="lea-td-check"><input type="checkbox" data-act-change="leaElegir" data-id="${e(u.id)}"${ST.elegidos.has(u.id) ? " checked" : ""} aria-label="Incluir ${e(u.partner)}"></td>
      <th scope="row"><span class="lea-p">${e(u.partner)}</span><span class="lea-sub">${e(u.kam)}${u.tipo === "fleet" ? " · <b>Fleet</b>" : ""}</span></th>
      <td>${badge(u.final, " lea-cat--fuerte")}</td>
      <td class="lea-mut">${NOMBRE_GRUPO[u.grupo]}</td>
      ${PILARES.map(p => `<td>${celdaPilar(u, p)}</td>`).join("")}</tr>`).join("");
  const todosElegidos = lista.length > 0 && lista.every(u => ST.elegidos.has(u.id));
  const resumen = CIUDADES.map(c => {
    const el = U.filter(u => u.ciudad === c && ST.elegidos.has(u.id));
    return `<div class="lea-res"><h4>${c}<span class="lea-num">${el.length}</span></h4>${el.length
      ? `<ul>${el.map(u => `<li><span>${e(u.partner)}</span>${badge(u.final)}</li>`).join("")}</ul>` : `<p class="lea-mut">Nadie elegido.</p>`}</div>`;
  }).join("");
  return `<div class="lea-barra">
      <div class="lea-seg" role="group" aria-label="Ciudad">${CIUDADES.map(c => `<button type="button" aria-pressed="${ST.ciudadLanding === c}" data-act="leaCiudadLanding" data-v="${c}">${c}</button>`).join("")}</div>
    </div>
    <div class="lea-filtros-g" role="group" aria-label="Grupo">
      <button type="button" class="lea-filtro${!ST.grupo ? " is-on" : ""}" data-act="leaGrupo" data-v="" aria-pressed="${!ST.grupo}">Todos<span class="lea-num">${enCiudad.length}</span></button>
      ${grupos.slice(0, 4).map(chip).join("")}
      <button type="button" class="lea-filtro lea-filtro--bien${ST.grupo === "sin_bronce" ? " is-on" : ""}" data-act="leaGrupo" data-v="sin_bronce" aria-pressed="${ST.grupo === "sin_bronce"}">Sin ningún Bronce<span class="lea-num">${cuenta("sin_bronce")}</span></button>
      ${grupos.slice(4).map(chip).join("")}
    </div>
    <div class="lea-landing">
      <div>
        <div class="lea-tabla-wrap"><table class="lea-tabla">
          <thead><tr><th class="lea-td-check"><input type="checkbox" data-act-change="leaElegirTodos"${todosElegidos ? " checked" : ""} aria-label="Elegir todos los visibles"></th>
            <th scope="col">Partner</th><th>Final</th><th>Mezcla</th>${PILARES.map(p => `<th>${CORTO_PILAR[p]}</th>`).join("")}</tr></thead>
          <tbody>${filas || `<tr><td colspan="10" class="lea-vacio">Nadie en este grupo.</td></tr>`}</tbody></table></div>
        <p class="lea-nota">Ordenado de mejor a peor mezcla de categorías. La casilla de arriba elige a todos los que se ven.</p>
      </div>
      <aside class="lea-card lea-aside"><h3>Landing list</h3><p class="lea-mut">Vigencia del 16-dic al 15-ene</p>${resumen}
        <button type="button" class="lea-btn lea-btn--pri" disabled title="En la versión real guarda la lista y la exporta">Guardar lista</button></aside>
    </div>`;
}

// ── 3. Portal del partner ───────────────────────────────────────────────────────────────────
// Orden pensado para el partner: 1) dónde estoy y por qué, 2) qué tengo que hacer ahora (y hasta
// cuándo), 3) el detalle de cada pilar con lo que le falta para Oro, 4) lo que vieron los hubs.
const fuente: Record<Pilar, { quien: string; cuando: string; icono: string }> = {
  performance: { quien: "Automático", cuando: "Metas y resultados del dashboard", icono: "activity" },
  calls: { quien: "Lo reportas tú", cuando: "Hasta el 15 del mes siguiente", icono: "upload" },
  ufc: { quien: "Lo carga Yango", cuando: "Conteo de autos al cierre", icono: "car" },
  ms: { quien: "Lo evalúan los hubs", cuando: "3 pruebas en el mes", icono: "eye" },
  comms: { quien: "Lo cuenta Yango", cuando: "Del 1 al último día del mes", icono: "users" },
  social: { quien: "Lo lee Yango", cuando: "Último día del mes", icono: "globe" }
};
/** Quién carga el pilar, dicho para quien lo lee (partner o KAM). */
const quienCarga = (p: Pilar, u: UnidadLealtad, para: "partner" | "kam") =>
  p !== "calls" ? fuente[p].quien
    : u.tipo === "fleet" ? (para === "partner" ? "Lo registra tu KAM" : "Lo registra el KAM")
    : para === "partner" ? "Lo reportas tú" : "Lo reporta el partner";
const reporte = (id: string): ReporteCalls => (ST.calls[id] ||= { drive: "", driveTocado: false, ln: "", cn: "", lr: "", cr: "", enviado: "", revision: "", notaKam: "", validadoEl: "" });
const ok = (v: boolean, txt: string) => `<li class="${v ? "is-ok" : "is-no"}">${ic(v ? "check-circle" : "alert-circle", 14)}<span>${txt}</span></li>`;

function paraOro(u: UnidadLealtad, p: Pilar): string {
  if (u.pilares[p].cat === "oro") return "";
  const t: Record<Pilar, string> = {
    performance: `Cumple al menos ${u.tipo === "fleet" ? "100%" : "95%"} en tus tres metas del mes.`,
    calls: u.tipo === "fleet" ? "Cero strikes en el mes." : `${n0(tramoCalls(u.insumos.ad || 0).oro)} llamadas y convertir 25% de los nuevos o 15% de los reactivados.`,
    ufc: `Que ${pc(RUBRICA.ufc[segmentoUfc(u.tipo, u.ciudad)].oro)} de tus conductores activos tengan auto Comfort, Comfort+ o Premier.`,
    ms: `Responde en 5 minutos o menos y con información completa: promedio de ${RUBRICA.ms.oro} puntos.`,
    comms: `${RUBRICA.comms[u.tipo].oro} comunicaciones en el mes, sumando tus ciudades.`,
    social: `Puntaje de ${RUBRICA.social[u.tipo].oro} en tu mejor red social.`
  };
  return `<p class="lea-para-oro"><b>Para Oro:</b> ${t[p]}</p>`;
}

function cuerpoPilar(u: UnidadLealtad, p: Pilar): string {
  const c = u.pilares[p], kam = c.manual ? `<p class="lea-sub">En octubre la categoría la puso tu KAM.</p>` : "";
  switch (p) {
    case "performance":
      return `<p class="lea-sub">Se llena solo con tus metas del mes y tus resultados en el dashboard: conductores activos, horas de conexión y nuevos + reactivados.</p>${kam}`;
    case "calls": {
      if (u.tipo === "fleet") return `<p class="lea-dato">${u.insumos.strikes ?? "—"}<small> strikes</small></p><p class="lea-sub">Los registra tu KAM.</p>`;
      const t = tramoCalls(u.insumos.ad || 0), l = u.insumos.llamadas, cv = RUBRICA.calls;
      if (!l) return `<p class="lea-sub">No enviaste reporte de octubre.</p>`;
      const pn = l[0] ? l[1] / l[0] : 0, pr = l[2] ? l[3] / l[2] : 0;
      return `<p class="lea-dato">${n0(l[0] + l[2])}<small> llamadas en octubre</small></p>
        <ul class="lea-checks">${ok(l[0] + l[2] >= t.oro, `Llamadas: ${n0(l[0] + l[2])} de ${n0(t.oro)}`)}${ok(pn >= cv.convNuevos.oro || pr >= cv.convReact.oro, `Conversión: nuevos ${pc(pn)} (pide ${pc(cv.convNuevos.oro)}) o reactivados ${pc(pr)} (pide ${pc(cv.convReact.oro)})`)}</ul>`;
    }
    case "ufc": return `<p class="lea-sub">Autos Comfort, Comfort+ o Premier ÷ conductores activos.</p>${kam}`;
    case "ms": {
      const pr = MS(u.partner, "oct");
      return `<ol class="lea-pruebas">${pr.map((t, i) => `<li><span>Prueba ${i + 1}</span>${!hecha(t) ? `<span class="lea-mut">Pendiente</span>` : motivoCero(efectiva(t)) ? `<span class="lea-alerta">${motivoCero(efectiva(t))} · 0 pts</span>` : `<b>${puntajePrueba(aMs(t))} pts</b>`}</li>`).join("")}</ol>`;
    }
    case "comms": {
      const r = RUBRICA.comms[u.tipo];
      return `<div class="lea-cortes"><div><span class="lea-sub">Avance al 15</span><b>—</b></div><div><span class="lea-sub">Mes completo (del 1 al 31)</span><b>${u.insumos.comms != null ? n0(u.insumos.comms) : "—"}</b></div></div>
        ${u.insumos.comms != null ? barra(u.insumos.comms, r.oro, `Plata desde ${r.plata} · Oro desde ${r.oro}`) : ""}`;
    }
    case "social": return `<p class="lea-sub">Cuenta tu red con mejor puntaje.</p>${kam}`;
  }
}
function barra(v: number, meta: number, label: string): string {
  const w = Math.min(100, meta > 0 ? (v / meta) * 100 : 0);
  return `<div class="lea-barra-m" role="img" aria-label="${e(label)}: ${n0(v)}"><span class="lea-barra-m__f${v >= meta ? " is-ok" : ""}" style="width:${w.toFixed(1)}%"></span></div><p class="lea-sub">${e(label)}</p>`;
}

/** Enlace de Google Drive (carpeta, archivo o Sheet). */
const esDrive = (v: string) => /^https:\/\/(drive|docs)\.google\.com\/\S+$/i.test(v.trim());

/** Revisa el reporte antes de enviarlo: errores bloquean, el resto es la previsualización. */
function revisarReporte(R: ReporteCalls) {
  const n = (s: string) => (s === "" ? null : Number(s));
  const err: Partial<Record<"drive" | "ln" | "cn" | "lr" | "cr", string>> = {};
  if (R.drive.trim() && !esDrive(R.drive)) err.drive = "Pega el enlace de Google Drive: empieza con https://drive.google.com o https://docs.google.com.";
  if (n(R.cn) != null && n(R.cn)! > Number(R.ln || 0)) err.cn = `No puede pasar de ${n0(Number(R.ln || 0))}, tus llamadas efectivas a nuevos.`;
  if (n(R.cr) != null && n(R.cr)! > Number(R.lr || 0)) err.cr = `No puede pasar de ${n0(Number(R.lr || 0))}, tus llamadas efectivas a reactivados.`;
  const completo = esDrive(R.drive) && R.ln !== "" && R.lr !== "" && (Number(R.ln) === 0 || n(R.cn) != null) && (Number(R.lr) === 0 || n(R.cr) != null);
  return { err, completo, n };
}

function reporteLlamadas(u: UnidadLealtad, varias: boolean): string {
  const R = reporte(u.id), t = tramoCalls(u.insumos.ad || 0), cv = RUBRICA.calls;
  const { err, completo, n } = revisarReporte(R);
  const sinErr = !Object.keys(err).length;
  const prev = completo && sinErr ? catCalls({ ad: u.insumos.ad || 0, llamadasNuevos: n(R.ln), convNuevos: n(R.cn), llamadasReact: n(R.lr), convReact: n(R.cr) }) : null;
  const bloq = !!R.enviado;
  const campo = (k: "ln" | "cn" | "lr" | "cr", pregunta: string, apagado = false) =>
    `<label class="lea-campo"><span>${pregunta}</span><input type="text" inputmode="numeric" autocomplete="off" placeholder="0" value="${e(R[k])}" data-act-input="leaLlamada" data-k="${k}"${bloq || apagado ? " disabled" : ""} aria-invalid="${!!err[k]}">${err[k] ? `<em class="lea-err">${err[k]}</em>` : ""}</label>`;
  const tipo = (lk: "ln" | "lr", k: "cn" | "cr", titulo: string, que: string, convirtio: string, oro: number) => {
    const efect = Number(R[lk] || 0);
    const pct = efect && R[k] !== "" && !err[k] ? Number(R[k]) / efect : null;
    return `<fieldset><legend>${titulo}</legend>
      ${campo(lk, `Llamadas efectivas a ${que}`)}
      ${campo(k, convirtio, R[lk] !== "" && !efect)}
      <p class="lea-sub">Conversión <b>${pct != null ? pc(pct) : "—"}</b> · Oro desde ${pc(oro)}${R[lk] !== "" && efect < t.minPorTipo ? ` · <span class="lea-alerta">este % cuenta desde ${n0(t.minPorTipo)} efectivas</span>` : ""}</p></fieldset>`;
  };
  const val = R.revision === "ok";
  const pasos: [string, boolean, boolean][] = [["Borrador", !bloq, bloq], ["Enviado", bloq && !val, val], ["Validado por tu KAM", false, val]];
  const falta = !sinErr ? "Corrige el dato marcado en rojo." : !esDrive(R.drive) ? "Pega el enlace de Drive con tus llamadas." : "Completa los totales de llamadas y conversiones.";
  return `<section class="lea-card lea-reporte" id="leaReporte">
    <header class="lea-card__h"><div><h3>Reporte de llamadas de noviembre${varias ? ` · ${e(u.ciudad)}` : ""}</h3><p class="lea-mut">Hasta el 15 de diciembre. Tu KAM revisa el detalle en tu Drive.</p></div>
      <ol class="lea-pasos" aria-label="Estado">${pasos.map(([t2, on, hecho]) => `<li class="${on ? "is-on" : ""}${hecho ? " is-ok" : ""}">${t2}</li>`).join("")}</ol></header>
    ${R.revision === "corregir" ? `<p class="lea-aviso lea-aviso--fuerte">${ic("alert-triangle", 16)}<span><b>Tu KAM pidió corregir el reporte:</b> «${e(R.notaKam)}». Ajusta y vuelve a enviarlo.</span></p>` : ""}
    <div class="lea-reporte__grid">
      <div class="lea-reporte__form">
        <div class="lea-paso"><span class="lea-paso__n">1</span><div>
          <h4>Registra tus llamadas en la plantilla</h4>
          <p class="lea-sub">Una fila por llamada: Contractor ID, ciudad, tipo (activación de nuevos o reactivación de churneados y archivados), fecha, si respondió y duración. Solo tu flota principal, sin subflotas. Guárdala en tu Google Drive.</p>
          <button type="button" class="lea-btn" data-act="leaPlantilla">${ic("download")}Descargar plantilla</button>
        </div></div>
        <div class="lea-paso"><span class="lea-paso__n">2</span><div>
          <h4>Pega el enlace de Drive</h4>
          <label class="lea-campo lea-campo--full"><span>Enlace al archivo o carpeta con el detalle de tus llamadas</span>
            <input type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://drive.google.com/…" value="${e(R.drive)}" data-act-input="leaDrive" data-act-change="leaDriveListo"${bloq ? " disabled" : ""} aria-invalid="${!!(err.drive && R.driveTocado)}">
            ${err.drive && R.driveTocado ? `<em class="lea-err">${err.drive}</em>` : ""}</label>
          <p class="lea-sub">Compártelo como «Cualquier persona con el enlace · Lector» para que tu KAM pueda abrirlo.${esDrive(R.drive) ? ` <a class="lea-link" href="${e(R.drive.trim())}" target="_blank" rel="noopener noreferrer">${ic("eye", 12)} Probar el enlace</a>` : ""}</p>
        </div></div>
        <div class="lea-paso"><span class="lea-paso__n">3</span><div>
          <h4>Escribe tus totales del mes</h4>
          <p class="lea-sub">Llamada efectiva: el conductor contestó y te dio tiempo de hablar. Convertidos: de los que contestaron, cuántos tomaron su primer viaje o volvieron a manejar en el mes. Tu KAM los revisa con los Contractor ID de tu Drive.</p>
          <div class="lea-reporte__nums">${tipo("ln", "cn", "Nuevos", "nuevos", "Hicieron su primer viaje", cv.convNuevos.oro)}${tipo("lr", "cr", "Reactivados", "churneados y archivados", "Volvieron a manejar", cv.convReact.oro)}</div>
        </div></div>
      </div>
      <aside class="lea-reporte__res" aria-live="polite">
        ${prev ? `<p class="lea-kpi__l">Con estos números quedarías en</p>${badge(prev.cat, " lea-cat--xl lea-cat--fuerte")}
          <ul class="lea-checks">
            ${ok(prev.efectivas >= t.oro, `Llamadas efectivas: ${n0(prev.efectivas)} de ${n0(t.oro)} para Oro${prev.efectivas < t.oro ? ` (Plata desde ${n0(t.plata)})` : ""}`)}
            ${ok((prev.cuentaNuevos && prev.pctNuevos >= cv.convNuevos.oro) || (prev.cuentaReact && prev.pctReact >= cv.convReact.oro), `Conversión: nuevos ${prev.cuentaNuevos ? pc(prev.pctNuevos) : `${pc(prev.pctNuevos)} (no cuenta)`} o reactivados ${prev.cuentaReact ? pc(prev.pctReact) : `${pc(prev.pctReact)} (no cuenta)`}`)}
          </ul>
          <p class="lea-sub">Para Oro basta una de las dos conversiones: ${pc(cv.convNuevos.oro)} de nuevos o ${pc(cv.convReact.oro)} de reactivados. Cada % cuenta con al menos <b>${n0(t.minPorTipo)} efectivas</b> de ese tipo.</p>`
        : `<p class="lea-mut">${R.ln !== "" || R.lr !== "" ? `Llevas <b>${n0(Number(R.ln || 0) + Number(R.lr || 0))} llamadas efectivas</b>. Completa el reporte para ver tu categoría. ` : ""}Con ${n0(u.insumos.ad || 0)} conductores activos necesitas ${n0(t.oro)} llamadas efectivas para Oro y ${n0(t.plata)} para Plata, más una de las conversiones.</p>`}
        ${val ? `<p class="lea-ok">${ic("check-circle")} Validado por tu KAM el ${e(R.validadoEl)}.</p><p class="lea-sub">Esta categoría entra a tu resultado de noviembre.</p>`
          : bloq
          ? `<p class="lea-ok">${ic("check-circle")} Enviado el ${e(R.enviado)}.</p><p class="lea-sub">Puedes corregirlo hasta el 15 de diciembre.</p><button type="button" class="lea-btn" data-act="leaEnviar" data-v="0">Corregir reporte</button>`
          : `<button type="button" class="lea-btn lea-btn--pri" data-act="leaEnviar" data-v="1"${completo && sinErr ? "" : " disabled"}>Enviar reporte</button>
             ${completo && sinErr ? "" : `<p class="lea-sub">${falta}</p>`}`}
      </aside>
    </div></section>`;
}

function bloquePruebas(pr: Prueba[]): string {
  return `<div class="lea-ms-grid">${pr.map((t, i) => `<article class="lea-ms">
      <header><b>Prueba ${i + 1}</b>${hecha(t) ? `<span class="lea-num">${puntajePrueba(aMs(t))} pts</span>` : `<span class="lea-mut">Pendiente</span>`}</header>
      ${hecha(t) ? `<p class="lea-sub">${t.fecha ? e(fechaCorta(t.fecha)) : "Sin fecha"}${t.canal ? ` · ${e(t.canal)}` : ""}</p>
      <dl>${usaNotaP2(t) ? `<dt>Nota</dt><dd>De una 2ª pregunta (la primera dio ${puntajePrueba(respAMs(t))} pts)</dd>` : ""}<dt>Respuesta</dt><dd>${efectiva(t).noResp ? `<span class="lea-alerta">No respondió</span>` : `${e(efectiva(t).min)} min`}</dd><dt>Calidad</dt><dd>${motivoCero(efectiva(t)) ? `<span class="lea-alerta">${motivoCero(efectiva(t)) === "No respondió" ? "—" : `0 · ${motivoCero(efectiva(t))!.toLowerCase()}`}</span>` : `${e(efectiva(t).q)} de 50`}</dd>
        ${efectiva(t).criterios.some(Boolean) && efectiva(t).criterios.some(x => !x) ? `<dt>Faltó</dt><dd>${CRITERIOS.filter((_, k) => !efectiva(t).criterios[k]).map(c => e(c.corto)).join(", ")}</dd>` : ""}</dl>
      <p class="lea-fb">${t.feedback ? e(t.feedback) : `<span class="lea-mut">Sin comentario del hub.</span>`}</p>
      ${t.capturas.length ? `<div class="lea-thumbs">${t.capturas.map(c => `<img src="${e(c.url)}" alt="${e(c.nombre)}">`).join("")}</div>` : ""}` : ""}
    </article>`).join("")}</div>`;
}

function detalleMystery(u: UnidadLealtad): string {
  const oct = MS(u.partner, "oct"), nov = MS(u.partner, "nov");
  const r = catMystery(oct.map(aMs)), hechasNov = nov.filter(hecha).length;
  return `<section class="lea-card lea-ms-card"><header class="lea-card__h"><div><h3>Mystery Shopper · lo que vieron los hubs</h3><p class="lea-mut">Un hub te escribe como si fuera un conductor que quiere afiliarse. No sabes cuándo: atiende igual a todos.</p></div></header>
    <h4 class="lea-h4">Noviembre · en curso <span class="lea-mut">${hechasNov} de 3 pruebas</span></h4>
    ${hechasNov ? bloquePruebas(nov) : `<p class="lea-mut">Todavía no hay pruebas este mes.</p>`}
    <h4 class="lea-h4">Octubre · cerrado ${r ? badge(r.cat) : ""}</h4>
    ${bloquePruebas(oct)}</section>`;
}

/** Nombres para el partner: sin siglas internas. */
const PILAR_P = (p: Pilar, u: UnidadLealtad) => ({
  performance: "Metas del mes", calls: u.tipo === "fleet" ? "Strikes" : "Llamadas a conductores", ufc: "Autos Comfort o superior (UFC)",
  ms: "Atención a nuevos conductores (Mystery Shopper)", comms: "Comunicaciones a tus conductores", social: "Redes sociales"
})[p];
const chipPilar = (u: UnidadLealtad, p: Pilar) => `<a href="#leaPilar-${p}" class="lea-separa__i">${PILAR_P(p, u)} ${badge(u.pilares[p].cat)}</a>`;

/** Qué le falta para subir UN nivel, con la regla aplicada a su caso (no la lista de todo lo que no es Oro). */
function proximoNivel(u: UnidadLealtad): string {
  const cats = PILARES.map(p => [p, u.pilares[p].cat] as const);
  const bronces = cats.filter(([, c]) => c === "bronce").map(([p]) => p);
  if (u.final === "oro") return `<p class="lea-meta-t">Mantienes Oro</p><p>Todos tus pilares cumplen. Entras a la landing list del 16 de diciembre al 15 de enero.</p>`;
  if (u.final == null) return `<p class="lea-meta-t">Faltan datos</p><p>Cuando estén todos tus pilares verás tu categoría.</p>`;
  if (u.final === "bronce") {
    const sobran = bronces.length - 1;
    return `<p class="lea-meta-t">Tu próximo nivel: Plata</p>
      <p>Este mes no entras a la landing list. Para Plata puedes tener <b>como máximo 1 Bronce</b>; hoy tienes ${bronces.length}.</p>
      <p class="lea-sub">Sube ${sobran === 1 ? "uno de estos pilares" : `${sobran} de estos pilares`} a Plata o más:</p>
      <div class="lea-separa">${bronces.map(p => chipPilar(u, p)).join("")}</div>`;
  }
  // Plata → Oro: Performance y Mystery deben ser Oro; Bronces fuera; se permite una sola Plata en el resto.
  const obligatorios = cats.filter(([p, c]) => c !== "oro" && (PILARES_SIN_PLATA_EN_ORO.includes(p) || c === "bronce")).map(([p]) => p);
  const platasLibres = cats.filter(([p, c]) => c === "plata" && !PILARES_SIN_PLATA_EN_ORO.includes(p)).map(([p]) => p);
  return `<p class="lea-meta-t">Tu próximo nivel: Oro</p>
    <p>Tu ingreso a la landing list depende de los resultados y del cupo. Con Oro entras seguro.</p>
    ${obligatorios.length ? `<p class="lea-sub">Lleva a Oro:</p><div class="lea-separa">${obligatorios.map(p => chipPilar(u, p)).join("")}</div>` : ""}
    ${platasLibres.length > 1 ? `<p class="lea-sub">${obligatorios.length ? "Y de estos, todos" : "Lleva a Oro todos"} menos uno (se permite una Plata):</p><div class="lea-separa">${platasLibres.map(p => chipPilar(u, p)).join("")}</div>`
      : platasLibres.length === 1 ? `<p class="lea-sub">Puedes quedarte con Plata en ${PILAR_P(platasLibres[0], u)}: se permite una.</p>` : ""}`;
}

function portal(): string {
  const us = U.filter(u => u.partner === ST.partner);
  const u = us.find(x => x.id === ST.portalId) || us[0];
  if (!u) return "";
  const porque = proximoNivel(u);
  const R = reporte(u.id);
  const tarea = u.tipo === "agregador"
    ? (() => {
        const est = R.revision === "ok" ? { c: " is-ok", i: "check-circle", t: "Reporte de llamadas validado", d: `Tu KAM lo validó el ${R.validadoEl}.`, ir: "" }
          : R.revision === "corregir" ? { c: " is-alerta", i: "alert-triangle", t: "Tu KAM pidió corregir tu reporte", d: `«${R.notaKam}» · vence el 15 de diciembre`, ir: "Corregir" }
          : R.enviado ? { c: " is-ok", i: "check-circle", t: "Reporte de llamadas enviado", d: "Tu KAM lo está revisando.", ir: "" }
          : { c: "", i: "upload", t: "Reporta tus llamadas de noviembre", d: "Vence el 15 de diciembre · faltan 13 días", ir: "Empezar" };
        return `<a class="lea-tarea${est.c}" href="#leaReporte">${ic(est.i, 18)}<span><b>${est.t}</b><span class="lea-sub">${e(est.d)}</span></span>${est.ir ? `<span class="lea-tarea__ir">${est.ir}</span>` : ""}</a>`;
      })()
    : `<div class="lea-tarea is-ok">${ic("check-circle", 18)}<span><b>Este mes no tienes nada que reportar</b><span class="lea-sub">Como Fleet, tus strikes los registra tu KAM.</span></span></div>`;
  const cards = PILARES.map(p => {
    const f = fuente[p];
    return `<article class="lea-card lea-pilar" id="leaPilar-${p}"><header class="lea-card__h"><div><h4>${PILAR_P(p, u)}</h4>
      <p class="lea-fuente">${ic(f.icono, 13)}${quienCarga(p, u, "partner")} · ${p === "calls" && u.tipo === "fleet" ? "Durante el mes" : f.cuando}</p></div>${celdaPilar(u, p)}</header>${cuerpoPilar(u, p)}${paraOro(u, p)}</article>`;
  }).join("");
  return `<div class="lea-barra">${sel("leaPartner", PARTNERS.map(p => [p, p] as [string, string]), ST.partner, "Ver como")}
      <span class="lea-mut">${ic("lock", 13)} El partner solo ve lo suyo.</span></div>
    <section class="lea-card lea-hero">
      <div class="lea-hero__cat"><p class="lea-kpi__l">${e(u.partner)}${us.length > 1 ? "" : ` · ${e(u.ciudad)}`} · categoría de octubre</p>${badge(u.final, " lea-cat--xl lea-cat--fuerte")}
        ${us.length > 1 ? `<div class="lea-seg" role="group" aria-label="Ciudad">${us.map(x => `<button type="button" aria-pressed="${x.id === u.id}" data-act="leaPortalCiudad" data-v="${e(x.id)}">${e(x.ciudad)} · ${x.final ? NOMBRE_CAT[x.final] : "—"}</button>`).join("")}</div>` : ""}</div>
      <div class="lea-hero__por">${porque}</div>
    </section>
    <section class="lea-ahora" aria-label="Qué hacer ahora">
      <h2 class="lea-h2">Ahora</h2>
      ${tarea}
      <ol class="lea-cal">
        <li class="is-ok"><b>30 nov</b><span>Termina noviembre</span></li>
        <li class="is-on"><b>1–15 dic</b><span>Reportas tus llamadas de noviembre</span></li>
        <li><b>16 dic</b><span>Publicamos tu categoría</span></li>
        <li><b>16 dic – 15 ene</b><span>Landing list vigente</span></li>
      </ol>
    </section>
    ${u.tipo === "agregador" ? reporteLlamadas(u, us.length > 1) : ""}
    <h2 class="lea-h2">Tus 6 pilares de octubre</h2>
    <div class="lea-pilares">${cards}</div>
    ${detalleMystery(u)}`;
}

// ── 4. Hub: Mystery Shopper ─────────────────────────────────────────────────────────────────
// Rúbrica de calidad oficial (PDF del programa, sep-2026): 10 + 10 + 10 + 20 = 50 puntos.
// Si la respuesta no tiene relación con la pregunta o llega después de 60 minutos, la prueba vale 0.
const CRITERIOS = [
  { txt: "Información veraz", ayuda: "Lo que dice es correcto", corto: "información veraz", pts: 10 },
  { txt: "Claridad", ayuda: "Se entiende sin volver a preguntar", corto: "claridad", pts: 10 },
  { txt: "Paso a paso", ayuda: "Explica qué hacer y en qué orden", corto: "paso a paso", pts: 10 },
  { txt: "Un solo mensaje", ayuda: "Responde todo en un mensaje", corto: "un solo mensaje", pts: 20 }
];
/** "9:05", "905", "0905" o "09.05" → "09:05". null si no es una hora válida de 24 h. */
const normHora = (s: string): string | null => {
  const d = s.replace(/\D/g, "");
  if (d.length < 3 || d.length > 4) return null;
  const h = Number(d.slice(0, d.length - 2)), m = Number(d.slice(-2));
  return h <= 23 && m <= 59 ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` : null;
};
const minutosEntre = (a0: string, b0: string) => {
  const a = normHora(a0), b = normHora(b0);
  if (!a || !b) return null;
  const m = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const d = m(b) - m(a);
  return d >= 0 ? d : null;
};
const respLista = (r: Resp) => r.noResp || (r.si && r.min !== "");
/** Por qué la prueba vale 0 (regla del PDF), o null si se califica normal. */
const motivoCero = (r: Resp): string | null =>
  r.noResp ? "No respondió" : r.si && r.min !== "" && Number(r.min) >= 60 ? "Respondió después de 60 minutos" : r.noRel ? "La respuesta no tenía relación con la pregunta" : null;
const respAMs = (r: Resp): PruebaMs => (motivoCero(r) ? { minutos: "no respondió", calidad: 0 }
  : { minutos: r.min === "" ? null : Number(r.min), calidad: r.q === "" ? null : Number(r.q) });
/** La respuesta que cuenta: la 2ª pregunta si el hub la usó y está completa; si no, la primera. */
/** Regla de Manuel (2-dic-2026): la 2ª pregunta cuenta SOLO si su nota es mayor que la de la primera. */
const usaNotaP2 = (t: Prueba) => t.usaP2 && respLista(t.p2) && (!respLista(t) || puntajePrueba(respAMs(t.p2)) > puntajePrueba(respAMs(t)));
const efectiva = (t: Prueba): Resp => (usaNotaP2(t) ? t.p2 : t);
const aMs = (t: Prueba): PruebaMs => respAMs(efectiva(t));
/** Una prueba cuenta cuando se GUARDÓ (no cuando se empezó a llenar). */
const hecha = (t: Prueba) => t.guardada;
const lista = (t: Prueba) => respLista(t) && !!t.fecha && !!t.canal && t.capturas.length > 0 && (!t.usaP2 || (respLista(t.p2) && !!t.p2Motivo));
const MOTIVOS_P2 = ["La primera respuesta fue incompleta", "Respondió un bot o mensaje automático", "Respondió otra persona que no sabía", "Otro"];
const MS = (p: string, mes: Mes = ST.hubMes) => MS_MES[mes][p];
const avance = (p: string) => MS(p).filter(hecha).length;
const ciudadesDe = (p: string) => [...new Set(U.filter(u => u.partner === p).map(u => u.ciudad))];

/** Le toca a este hub: el partner tiene pruebas pendientes y este hub todavía no hizo ninguna (rotación). */
const meToca = (p: string) => MS(p).some(t => !t.guardada) && !MS(p).some(t => t.guardada && t.hub === ST.hubYo);
function filtrarHub(): string[] {
  const q = ST.hubBuscar.trim().toLowerCase();
  const estado = (p: string) => { const a = avance(p); return a === 3 ? "completo" : a === 0 ? "pend" : "curso"; };
  return PARTNERS.filter(p => (!q || p.toLowerCase().includes(q)) && (!ST.hubEstado || (ST.hubEstado === "mios" ? meToca(p) : estado(p) === ST.hubEstado)) && (!ST.hubCiudad || ciudadesDe(p).includes(ST.hubCiudad)));
}

function hub(): string {
  const estado = (p: string) => { const a = avance(p); return a === 3 ? "completo" : a === 0 ? "pend" : "curso"; };
  const visibles = filtrarHub();
  const total = PARTNERS.length * 3, hechas = PARTNERS.reduce((s, p) => s + avance(p), 0);
  const cuenta = (s: string) => PARTNERS.filter(p => estado(p) === s).length;
  const cerrado = ST.hubMes === "oct";
  const celda = (p: string, i: number) => {
    const t = MS(p)[i];
    const enCurso = !t.guardada && (t.min !== "" || t.q !== "" || t.noResp || t.capturas.length);
    return `<td><button type="button" class="lea-prueba-c${hecha(t) ? " is-ok" : ""}${ST.hubPartner === p && ST.hubPrueba === i ? " is-act" : ""}" data-act="leaHubAbrir" data-p="${e(p)}" data-i="${i}"
        aria-label="${e(p)}, prueba ${i + 1}">
      ${hecha(t) ? `<b>${puntajePrueba(aMs(t))}${usaNotaP2(t) ? `<sup title="Nota de una 2ª pregunta">2ª</sup>` : ""}</b><span>${t.hub ? e(t.hub) : "sin hub"}</span>` : enCurso ? `<span class="lea-alerta">Borrador</span>` : `<span class="lea-mut">${cerrado ? "—" : "Evaluar"}</span>`}</button></td>`;
  };
  const filas = visibles.map(p => {
    const r = catMystery(MS(p).map(aMs));
    const a = avance(p);
    return `<tr class="${ST.hubPartner === p ? "is-sel" : ""}"><th scope="row"><span class="lea-p">${e(p)}</span><span class="lea-sub">${e(ciudadesDe(p).join(", "))}</span></th>
      ${[0, 1, 2].map(i => celda(p, i)).join("")}
      <td class="lea-num">${a ? (a === 3 ? r!.promedio.toFixed(1) : `<span class="lea-mut">${a} de 3</span>`) : "—"}</td><td>${a === 3 ? badge(r!.cat) : badge(null)}</td></tr>`;
  }).join("");
  const filtro = (v: typeof ST.hubEstado, label: string, n: number) => `<button type="button" class="lea-filtro${ST.hubEstado === v ? " is-on" : ""}" data-act="leaHubEstado" data-v="${v}" aria-pressed="${ST.hubEstado === v}">${label}<span class="lea-num">${n}</span></button>`;
  return `<div class="lea-barra">
      ${sel("leaHubMes", [["nov", "Noviembre · en curso"], ["oct", "Octubre · cerrado"]], ST.hubMes, "Mes")}
      ${sel("leaHubYo", HUBS.map(h => [h, h] as [string, string]), ST.hubYo, "Evalúas como")}
      ${sel("leaHubCiudad", [["", "Todas"], ...CIUDADES.map(c => [c, c] as [string, string])], ST.hubCiudad, "Ciudad")}
      <label class="lea-buscar">${ic("search")}<input type="search" placeholder="Buscar partner" value="${e(ST.hubBuscar)}" data-act-input="leaHubBuscar" aria-label="Buscar partner"></label>
      ${cerrado ? "" : `<button type="button" class="lea-btn lea-btn--pri lea-empuja" data-act="leaSiguiente">Evaluar el siguiente pendiente</button>`}
    </div>
    <section class="lea-kpis lea-kpis--hub">
      <div class="lea-kpi lea-kpi--ancho"><span class="lea-kpi__l">Pruebas de ${NOMBRE_MES[ST.hubMes].toLowerCase()}</span><span class="lea-kpi__v">${hechas} <small>de ${total}</small></span>
        <div class="lea-barra-m"><span class="lea-barra-m__f${hechas === total ? " is-ok" : ""}" style="width:${((hechas / total) * 100).toFixed(1)}%"></span></div>
        ${cerrado ? "" : `<span class="lea-sub">Faltan ${total - hechas}: unas ${Math.ceil((total - hechas) / 3)} por hub.</span>`}</div>
      ${HUBS.map(h => `<div class="lea-kpi${h === ST.hubYo ? " lea-kpi--yo" : ""}"><span class="lea-kpi__l">${h}${h === ST.hubYo ? " · tú" : ""}</span><span class="lea-kpi__v">${PARTNERS.reduce((s, p) => s + MS(p).filter(t => t.hub === h && hecha(t)).length, 0)}</span></div>`).join("")}
    </section>
    <div class="lea-filtros-g" role="group" aria-label="Estado">${cerrado ? "" : filtro("mios", "Te tocan", PARTNERS.filter(meToca).length)}${filtro("", "Todos", PARTNERS.length)}${filtro("pend", "Sin evaluar", cuenta("pend"))}${filtro("curso", "En curso", cuenta("curso"))}${filtro("completo", "Completos", cuenta("completo"))}</div>
    <div class="lea-hub${ST.hubPartner ? " con-panel" : ""}">
      <div class="lea-tabla-wrap"><table class="lea-tabla lea-tabla--hub">
        <thead><tr><th scope="col">Partner</th><th>Prueba 1</th><th>Prueba 2</th><th>Prueba 3</th><th class="lea-num">Promedio</th><th>Categoría</th></tr></thead>
        <tbody>${filas || `<tr><td colspan="6" class="lea-vacio">Ningún partner con este filtro.</td></tr>`}</tbody></table></div>
      ${ST.hubPartner ? panelEvaluar() : ""}
    </div>
    <p class="lea-nota">${cerrado ? "Octubre viene del Sheet y es solo lectura: el hub que hizo cada prueba no se registraba." : "Toca una celda para evaluar. Lo guardado aparece al instante en el portal del partner."} Los nombres de los hubs son de ejemplo.</p>`;
}

/** Texto en vivo bajo las horas (se actualiza sin repintar mientras el hub escribe). */
function txtMin(r: Resp): string {
  if (r.noResp) return "Sin respuesta en 60 minutos: la prueba vale 0.";
  if (!r.si) return "Elige si respondió.";
  if (r.horaResp && !normHora(r.horaResp)) return `<span class="lea-alerta">Escribe la hora como 14:05 (formato de 24 horas).</span>`;
  if (r.horaEnvio && !normHora(r.horaEnvio)) return `<span class="lea-alerta">La hora de tu mensaje no es válida: usa 14:05.</span>`;
  if (r.min === "") return r.horaEnvio && r.horaResp ? `<span class="lea-alerta">La respuesta no puede ser antes de tu mensaje.</span>` : "Escribe las dos horas y calculo los minutos.";
  const m = Number(r.min);
  return m >= 60 ? `Respondió en <b>${m} min</b>: pasó de 60 minutos, la prueba vale 0.` : `Respondió en <b>${m} min</b> → ${puntosTiempo(m)} de 50 pts de tiempo.`;
}

/** Tiempo + calidad de una respuesta. n = "" (primera) o "p2" (segunda pregunta). */
function bloqueResp(t: Prueba, n: "" | "p2", dis: string, tTiempo: string, tCalidad: string): string {
  const r: Resp = n ? t.p2 : t, dn = n ? ' data-n="p2"' : "";
  const hora = (k: "horaEnvio" | "horaResp", label: string) =>
    `<label class="lea-campo lea-hora"><span>${label}</span><span class="lea-hora__in"><input type="text" inputmode="numeric" autocomplete="off" maxlength="5" placeholder="14:05" value="${e(r[k])}" data-act-input="leaPrueba" data-act-change="leaHoraFin" data-k="${k}"${dn}${dis}>
      ${dis ? "" : `<button type="button" class="lea-btn lea-btn--chico" data-act="leaAhora" data-k="${k}"${dn}>Ahora</button>`}</span></label>`;
  const sn = (v: "si" | "no", l: string) => `<button type="button" aria-pressed="${v === "si" ? r.si : r.noResp}" data-act="leaRespondio" data-v="${v}"${dn}${dis}>${l}</button>`;
  const cero = motivoCero(r);
  return `<fieldset class="lea-grupo-f${n ? " lea-grupo-f--sub" : ""}"><legend>${tTiempo}</legend>
      <div class="lea-panel__grid">${hora("horaEnvio", n ? "Hora de tu 2ª pregunta" : "Hora de tu mensaje")}
        <div class="lea-campo"><span>¿Respondió?</span><div class="lea-seg lea-seg--sn" role="group" aria-label="¿Respondió?">${sn("si", "Sí")}${sn("no", "No, en 60 min")}</div></div>
        ${r.si ? hora("horaResp", "Hora de su respuesta") : ""}</div>
      <p class="lea-sub" data-vivo="min${n}">${txtMin(r)}</p>
    </fieldset>
    ${r.si ? `<fieldset class="lea-grupo-f${n ? " lea-grupo-f--sub" : ""}"><legend>${tCalidad}</legend>
      <div class="lea-criterios">${CRITERIOS.map((c, k) => `<label class="lea-check"><input type="checkbox" data-act-change="leaCriterio" data-k="${k}"${dn}${r.criterios[k] ? " checked" : ""}${dis || (r.noRel ? " disabled" : "")}><span>${c.txt}<span class="lea-sub"> · ${c.ayuda}</span></span><span class="lea-num lea-mut">${c.pts}</span></label>`).join("")}</div>
      <label class="lea-check lea-check--alerta"><input type="checkbox" data-act-change="leaNoRel"${dn}${r.noRel ? " checked" : ""}${dis}><span>La respuesta no tiene relación con lo que pregunté (vale 0)</span></label>
      <p class="lea-sub">Calidad: <b>${cero ? 0 : Number(r.q || 0)} de 50</b>.</p>
    </fieldset>` : ""}${cero && r.si ? `<p class="lea-aviso">${ic("alert-triangle", 14)} ${cero}: esta prueba vale 0.</p>` : ""}`;
}

const txtP2 = (t: Prueba) => `1ª pregunta: <b>${respLista(t) ? puntajePrueba(respAMs(t)) : "—"} pts</b> · 2ª pregunta: <b>${respLista(t.p2) ? puntajePrueba(respAMs(t.p2)) : "—"} pts</b>. Cuenta la 2ª solo si es mayor; las dos quedan registradas para el KAM.`;

/** Pie del panel: puntaje, botón Guardar y qué falta. Se actualiza en vivo. */
function piePanel(t: Prueba, i: number, cerrado: boolean): string {
  const faltan = [!t.fecha && "fecha", !t.canal && "canal", !t.si && !t.noResp && "si respondió", t.si && t.min === "" && "hora de respuesta", !t.capturas.length && "al menos una captura",
    t.usaP2 && !t.p2Motivo && "motivo de la 2ª pregunta", t.usaP2 && !respLista(t.p2) && "respuesta de la 2ª pregunta"].filter(Boolean) as string[];
  return `<footer class="lea-panel__pie"><p><span class="lea-kpi__l">${usaNotaP2(t) ? "Nota final (cuenta la 2ª, es mayor)" : t.usaP2 && respLista(t.p2) ? "Nota final (cuenta la 1ª, es mayor o igual)" : "Puntaje de la prueba"}</span><b class="lea-dato">${respLista(efectiva(t)) ? puntajePrueba(aMs(t)) : "—"}<small> de 100</small></b></p>
      ${cerrado ? "" : `<button type="button" class="lea-btn lea-btn--pri" data-act="leaGuardarPrueba"${lista(t) ? "" : " disabled"}>Guardar prueba ${i + 1}</button>`}</footer>
    ${!cerrado && !lista(t) ? `<p class="lea-sub">Falta: ${faltan.join(", ")}.</p>` : ""}`;
}

function panelEvaluar(): string {
  const p = ST.hubPartner, i = ST.hubPrueba, t = MS(p)[i];
  const cerrado = ST.hubMes === "oct" || t.guardada;
  const dis = cerrado ? " disabled" : "";
  const otraMia = MS(p).some((x, k) => k !== i && x.guardada && x.hub === ST.hubYo);
  const kam = [...new Set(U.filter(u => u.partner === p).map(u => u.kam))].join(", ");
  const opt = (v: string, l: string) => `<option value="${v}"${t.canal === v ? " selected" : ""}>${l}</option>`;
  const campo = (k: "contacto", label: string, attrs: string, extra = "") =>
    `<label class="lea-campo"><span>${label}</span><input ${attrs} value="${e(t[k])}" data-act-input="leaPrueba" data-k="${k}"${dis}${extra}></label>`;
  const registrado = CONTACTOS[p] || "";
  return `<aside class="lea-card lea-panel" aria-label="Evaluar ${e(p)}">
    <header class="lea-card__h"><div><h3>${e(p)}</h3><p class="lea-mut">${e(ciudadesDe(p).join(", "))} · KAM ${e(kam)}</p></div>
      <button type="button" class="lea-icono" data-act="leaHubCerrar" aria-label="Cerrar">${ic("x")}</button></header>
    <div class="lea-seg" role="group" aria-label="Prueba">${[0, 1, 2].map(k => `<button type="button" aria-pressed="${k === i}" data-act="leaHubAbrir" data-p="${e(p)}" data-i="${k}">Prueba ${k + 1}${hecha(MS(p)[k]) ? " ✓" : ""}</button>`).join("")}</div>
    ${ST.aviso ? `<div class="lea-ok-box"><p class="lea-ok">${ic("check-circle")} ${e(ST.aviso)}</p><button type="button" class="lea-btn" data-act="leaSiguiente">Siguiente pendiente</button></div>` : ""}
    ${t.guardada ? `<p class="lea-info">${ic("lock", 14)} ${ST.hubMes === "oct" ? "Octubre está cerrado." : `Guardada por ${e(t.hub)}.`}${ST.hubMes === "nov" ? ` <button type="button" class="lea-link" data-act="leaReabrir">Corregir</button>` : ""}</p>`
      : otraMia ? `<p class="lea-aviso">${ic("alert-triangle", 14)} Ya evaluaste otra prueba de este partner este mes. Para rotar, mejor que la haga otro hub.</p>` : ""}

    <fieldset class="lea-grupo-f"><legend>1 · El contacto</legend>
      <div class="lea-panel__grid">
        <label class="lea-campo"><span>Día del contacto</span><select data-act-change="leaPruebaSel" data-k="fecha"${dis}><option value="">Elegir</option>${Array.from({ length: 30 }, (_, k) => {
          const f = `2026-11-${String(k + 1).padStart(2, "0")}`;
          return `<option value="${f}"${t.fecha === f ? " selected" : ""}>${new Date(f + "T12:00:00").toLocaleDateString("es-PE", { weekday: "short", day: "numeric", month: "short" })}</option>`;
        }).join("")}</select></label>
        <label class="lea-campo"><span>Canal</span><select data-act-change="leaPruebaSel" data-k="canal"${dis}>${opt("", "Elegir")}${opt("WhatsApp", "WhatsApp")}${opt("Llamada", "Llamada")}${opt("Telegram", "Telegram")}${opt("Redes", "Redes sociales")}</select></label>
        ${campo("contacto", registrado ? "Número registrado del partner" : "Número o cuenta que contactaste", 'type="tel" placeholder="+51 9…" class="lea-span2"')}
      </div>
      <p class="lea-sub">${registrado ? (t.contacto === registrado ? "Viene del registro de partners. Cámbialo solo si escribiste a otro número." : `El número registrado es ${e(registrado)}.`) : "Este partner aún no tiene número registrado: escribe el que usaste."}</p></fieldset>

    ${ST.hubMes === "oct"
      ? `<fieldset class="lea-grupo-f"><legend>2 · Respuesta</legend><p class="lea-sub">Respondió ${t.noResp ? "—" : `en ${e(t.min)} min`} · calidad ${t.noResp ? "—" : `${e(t.q)} de 50`}. Octubre no registraba horas ni criterios.</p></fieldset>`
      : bloqueResp(t, "", dis, "2 · Tiempo de respuesta", "3 · Calidad de la respuesta")}

    <fieldset class="lea-grupo-f"><legend>4 · Evidencia y comentario</legend>
      ${cerrado ? "" : `<label class="lea-subir">${ic("image")}<span>Agregar capturas de la conversación</span><span class="lea-sub">o pégalas aquí con ⌘V / Ctrl+V</span><input type="file" accept="image/*" multiple data-act-change="leaCapturas"></label>`}
      ${t.capturas.length ? `<div class="lea-thumbs">${t.capturas.map((c, k) => `<figure><img src="${e(c.url)}" alt="${e(c.nombre)}">${cerrado ? "" : `<button type="button" class="lea-icono" data-act="leaQuitarCaptura" data-k="${k}" aria-label="Quitar ${e(c.nombre)}">${ic("x", 12)}</button>`}</figure>`).join("")}</div>`
        : `<p class="lea-sub">${ST.hubMes === "oct" ? "Sin capturas." : "Obligatoria: la captura es la prueba de la evaluación (también si no respondió)."}</p>`}
      <label class="lea-campo lea-campo--full"><span>Comentario para el partner (lo lee él)</span><textarea rows="3" placeholder="Qué hizo bien y qué le faltó, en tono constructivo" data-act-input="leaPrueba" data-k="feedback"${dis}>${e(t.feedback)}</textarea></label>
    </fieldset>

    ${ST.hubMes === "nov" ? `<fieldset class="lea-grupo-f lea-p2"><legend>5 · Segunda pregunta <span class="lea-mut">(opcional)</span></legend>
      <label class="lea-check"><input type="checkbox" data-act-change="leaUsaP2"${t.usaP2 ? " checked" : ""}${dis}> Hice una segunda pregunta (cuenta solo si su nota es mayor)</label>
      ${t.usaP2 ? `<label class="lea-campo"><span>¿Por qué?</span><select data-act-change="leaPruebaSel" data-k="p2Motivo"${dis}><option value="">Elegir</option>${MOTIVOS_P2.map(m => `<option${t.p2Motivo === m ? " selected" : ""}>${m}</option>`).join("")}</select></label>
        ${bloqueResp(t, "p2", dis, "Tiempo de la 2ª respuesta", "Calidad de la 2ª respuesta")}
        <p class="lea-sub" data-vivo="p2cmp">${txtP2(t)}</p>` : `<p class="lea-sub">A tu criterio: úsala si la primera respuesta no reflejó bien la atención.</p>`}
    </fieldset>` : ""}

    <div data-vivo="pie">${piePanel(t, i, cerrado)}</div>
  </aside>`;
}

// ── KAM: lo que le toca en el mes, en orden de fecha ─────────────────────────────────────────
function mesKam(): string {
  const mias = U.filter(u => !ST.kam || u.kam === ST.kam);
  const agreg = mias.filter(u => u.tipo === "agregador"), fleet = mias.filter(u => u.tipo === "fleet");
  const enviados = agreg.filter(u => ST.calls[u.id]?.enviado || ST.calls[u.id]?.revision === "ok").length;
  const porValidar = agreg.filter(u => ST.calls[u.id]?.enviado && ST.calls[u.id]?.revision === "").length;
  const validados = agreg.filter(u => ST.calls[u.id]?.revision === "ok").length;
  const strikesOk = fleet.filter(u => (ST.strikes[u.id] ?? "") !== "").length;
  const partners = [...new Set(mias.map(u => u.partner))];
  const msHechas = partners.reduce((s2, p) => s2 + MS(p, "nov").filter(hecha).length, 0), msTotal = partners.length * 3;
  const fila = (hecho: boolean, cuando: string, titulo: string, detalle: string, accion = "") =>
    `<li class="${hecho ? "is-ok" : ""}"><span class="lea-mes__i">${ic(hecho ? "check-circle" : "clock", 18)}</span>
      <span class="lea-mes__cuando">${cuando}</span><span class="lea-mes__t"><b>${titulo}</b><span class="lea-sub">${detalle}</span></span>${accion}</li>`;
  const listo = ST.metasRevisadas && validados === agreg.length && strikesOk === fleet.length && msHechas === msTotal;
  const faltan = [!ST.metasRevisadas && "metas", validados < agreg.length && `${agreg.length - validados} reportes de llamadas`, strikesOk < fleet.length && `${fleet.length - strikesOk} strikes`, msHechas < msTotal && `${msTotal - msHechas} pruebas de Mystery`].filter(Boolean);
  return `<section class="lea-card lea-mes" aria-label="Tu mes"><header class="lea-card__h"><div><h3>Noviembre · lo que te toca${ST.kam ? ` · ${e(ST.kam)}` : ""}</h3>
      <p class="lea-mut">${mias.length} cuentas. Lo demás (UFC, comunicaciones y redes) lo carga Yango.</p></div></header>
    <ol class="lea-mes__lista">
      ${fila(ST.metasRevisadas, "1–3 dic", "Revisa las metas", "Se calculan solas con las metas y resultados del dashboard. Solo confirma que estén bien.",
        `<label class="lea-check"><input type="checkbox" data-act-change="leaMetasOk"${ST.metasRevisadas ? " checked" : ""}> Revisadas</label>`)}
      ${fila(fleet.length > 0 && strikesOk === fleet.length, "Hasta 15 dic", "Registra los strikes de Fleet", fleet.length ? `${strikesOk} de ${fleet.length} cuentas Fleet registradas.` : "No tienes cuentas Fleet.",
        fleet.length ? `<button type="button" class="lea-btn" data-act="leaAbrirStrikes" aria-expanded="${ST.abrirStrikes}">${ST.abrirStrikes ? "Cerrar" : "Registrar"}</button>` : "")}
      ${ST.abrirStrikes && fleet.length ? `<li class="lea-mes__sub"><div class="lea-strikes">${fleet.map(u => `<label class="lea-campo"><span>${e(u.partner)} · ${e(u.ciudad)}</span>
          <input type="text" inputmode="numeric" autocomplete="off" placeholder="—" value="${e(ST.strikes[u.id] ?? "")}" data-act-input="leaStrike" data-k="${e(u.id)}"></label>`).join("")}</div>
          <div class="lea-fila"><p class="lea-sub">Strikes del mes por cuenta: 0 = Oro, hasta 2 = Plata, 3 o más = Bronce.</p><button type="button" class="lea-btn lea-btn--chico" data-act="leaStrikesCero">Poner 0 en las vacías</button></div></li>` : ""}
      ${fila(agreg.length > 0 && validados === agreg.length, "Hasta 15 dic", "Valida los reportes de llamadas", `${enviados} de ${agreg.length} enviados · ${validados} validados${porValidar ? ` · <b>${porValidar} por revisar abajo</b>` : ""}.`)}
      ${fila(msHechas === msTotal, "Todo el mes", "Mystery Shopper", `Lo hacen los hubs: ${msHechas} de ${msTotal} pruebas.`)}
      ${fila(false, "16 dic", "Publica las categorías", listo ? "Todo listo para publicar." : `Falta: ${faltan.join(", ")}.`,
        `<button type="button" class="lea-btn lea-btn--pri" disabled title="En la maqueta no se publica">Publicar</button>`)}
    </ol></section>`;
}

// ── KAM: reportes de llamadas por revisar ────────────────────────────────────────────────────
function colaKam(): string {
  const agreg = U.filter(u => u.tipo === "agregador" && (!ST.kam || u.kam === ST.kam));
  const enviados = agreg.filter(u => ST.calls[u.id]?.enviado || ST.calls[u.id]?.revision === "ok");
  const pend = agreg.filter(u => { const R = ST.calls[u.id]; return R?.enviado && R.revision === ""; });
  const validados = agreg.filter(u => ST.calls[u.id]?.revision === "ok").length;
  const resumen = `<span><b>${enviados.length} de ${agreg.length}</b> cuentas enviaron su reporte de llamadas</span><span class="lea-mut">· ${validados} ${validados === 1 ? "validada" : "validadas"} · vence el 15 de diciembre</span>`;
  if (!pend.length) return "";
  const filas = pend.map(u => {
    const R = ST.calls[u.id], t = tramoCalls(u.insumos.ad || 0), nn = (x: string) => (x === "" ? null : Number(x));
    const c = catCalls({ ad: u.insumos.ad || 0, llamadasNuevos: nn(R.ln), convNuevos: nn(R.cn), llamadasReact: nn(R.lr), convReact: nn(R.cr) });
    const corr = ST.corrigiendo === u.id;
    return `<li class="lea-cola__item">
      <div class="lea-cola__quien"><span class="lea-p">${e(u.partner)}</span><span class="lea-sub">${e(u.ciudad)} · ${e(u.kam)} · enviado el ${e(R.enviado)}</span>
        <a class="lea-link" href="${e(R.drive.trim())}" target="_blank" rel="noopener noreferrer">${ic("file-text", 13)} Abrir llamadas en Drive</a></div>
      <dl class="lea-cola__datos">
        <div><dt>Llamadas efectivas</dt><dd>${c ? `${n0(c.efectivas)} <span class="lea-mut">de ${n0(t.oro)}</span>` : "—"}</dd></div>
        <div><dt>Conversión nuevos · react.</dt><dd>${c ? `${pc(c.pctNuevos)}${c.cuentaNuevos ? "" : "*"} · ${pc(c.pctReact)}${c.cuentaReact ? "" : "*"}` : "—"}</dd></div>
        <div><dt>Quedaría</dt><dd>${badge(c?.cat ?? null)}</dd></div>
      </dl>
      <div class="lea-cola__acc">${corr
        ? `<label class="lea-campo lea-crece"><span>Qué debe corregir (lo lee el partner)</span><input type="text" value="${e(ST.notaBorrador)}" data-act-input="leaNotaKam" data-k="nota" placeholder="p. ej. faltan las llamadas del 20 al 30"></label>
           <button type="button" class="lea-btn" data-act="leaCorregirCancelar">Cancelar</button>
           <button type="button" class="lea-btn lea-btn--pri" data-act="leaCorregirEnviar" data-id="${e(u.id)}"${ST.notaBorrador.trim() ? "" : " disabled"}>Enviar al partner</button>`
        : `<button type="button" class="lea-btn" data-act="leaCorregir" data-id="${e(u.id)}">Pedir corrección</button>
           <button type="button" class="lea-btn lea-btn--ok" data-act="leaValidar" data-id="${e(u.id)}">${ic("check", 14)}Validar</button>`}</div></li>`;
  }).join("");
  return `<section class="lea-card lea-cola"><header class="lea-card__h"><div><h3>Reportes de llamadas por revisar <span class="lea-th-n">${pend.length}</span></h3>
      <p class="lea-sub lea-cola__res">${resumen}</p></div></header>
    <p class="lea-sub">Abre el Drive de cada partner y revisa las conversiones con los Contractor ID antes de validar. * = ese % no cuenta: tiene menos llamadas efectivas que el mínimo de su tramo.</p>
    <ul class="lea-cola__lista">${filas}</ul></section>`;
}

// ── KAM: detalle de un partner (por qué tiene su categoría) ──────────────────────────────────
function detallePartner(): string {
  const u = U.find(x => x.id === ST.detalle);
  if (!u) return "";
  const R = ST.calls[u.id];
  const pr = MS(u.partner, "oct"), ms = catMystery(pr.map(aMs));
  const filas = PILARES.map(p => {
    const c = u.pilares[p], f = fuente[p];
    return `<li><div class="lea-det__h"><b>${NOMBRE_PILAR[p]}</b>${celdaPilar(u, p)}</div>
      <p class="lea-sub">${e(c.detalle)}${c.manual ? " · <b>categoría puesta por el KAM</b>" : ""}</p>
      <p class="lea-fuente">${ic(f.icono, 12)}${quienCarga(p, u, "kam")}</p></li>`;
  }).join("");
  return `<div class="lea-velo" data-act="leaDetalleCerrar"></div>
  <aside class="lea-drawer" role="dialog" aria-modal="true" aria-label="Detalle de ${e(u.partner)}">
    <header class="lea-card__h"><div><h3>${e(u.partner)}</h3><p class="lea-mut">${e(u.ciudad)} · KAM ${e(u.kam)} · ${u.tipo === "fleet" ? "Fleet" : "Agregador"}</p></div>
      <button type="button" class="lea-icono" data-act="leaDetalleCerrar" aria-label="Cerrar">${ic("x")}</button></header>
    <div class="lea-det__final">${badge(u.final, " lea-cat--xl lea-cat--fuerte")}
      <div><p class="lea-sub">Mezcla: <b>${NOMBRE_GRUPO[u.grupo]}</b></p>
        ${u.final !== u.cfSheet ? `<p class="lea-sub">El Sheet daba ${u.cfSheet ? NOMBRE_CAT[u.cfSheet] : "—"}: cambia por la regla del programa.</p>` : ""}</div></div>
    <ul class="lea-det">${filas}</ul>
    <h4 class="lea-h4">Noviembre en curso</h4>
    <ul class="lea-checks">
      ${u.tipo === "agregador" ? ok(!!R?.enviado || R?.revision === "ok", R?.revision === "ok" ? "Reporte de llamadas validado" : R?.enviado ? "Reporte de llamadas enviado, por revisar" : R?.revision === "corregir" ? "Le pediste corregir el reporte" : "Todavía no envía su reporte de llamadas") : ""}
      ${ok(MS(u.partner, "nov").filter(hecha).length === 3, `Mystery Shopper: ${MS(u.partner, "nov").filter(hecha).length} de 3 pruebas`)}
    </ul>
    ${ms ? `<p class="lea-sub">Mystery de octubre: promedio ${ms.promedio.toFixed(1)} pts.</p>` : ""}
    <footer class="lea-drawer__pie"><button type="button" class="lea-btn" data-act="leaVerPortal" data-id="${e(u.id)}">${ic("eye", 14)}Ver lo que ve el partner</button></footer>
  </aside>`;
}

// ── Render ──────────────────────────────────────────────────────────────────────────────────
const VISTAS: [Vista, string][] = [["tablero", "Tablero del mes"], ["landing", "Landing list"], ["portal", "Portal del partner"], ["hub", "Hubs: Mystery Shopper"]];

function render(): void {
  const root = document.getElementById("leaRoot")!;
  if (!extracto) {
    root.innerHTML = `<div class="lea-shell"><h1>Programa de lealtad (maqueta)</h1><p class="lea-mut">Falta <code>src/dev/lealtad/octubre.local.json</code> con los datos de octubre del Park Monthly Tracker. No se versiona porque son datos reales y el repo es público.</p></div>`;
    return;
  }
  const scrollY = root.scrollTop, scrollPanel = document.querySelector(".lea-panel")?.scrollTop ?? 0;
  const cuerpo = { tablero, landing, portal, hub }[ST.vista]();
  root.innerHTML = `<div class="lea-shell">
    <header class="lea-head"><div><h1>Programa de lealtad</h1><p class="lea-mut">Octubre 2026 · maqueta con los datos del Park Monthly Tracker · nada se guarda</p></div></header>
    <nav class="lea-tabs" aria-label="Vista">${VISTAS.map(([v, l]) => `<button type="button" aria-current="${ST.vista === v ? "page" : "false"}" data-act="leaVista" data-v="${v}">${l}</button>`).join("")}</nav>
    <main>${cuerpo}</main></div>${ST.detalle && ST.vista === "tablero" ? detallePartner() : ""}`;
  root.scrollTop = scrollY;
  const panel = document.querySelector(".lea-panel"); if (panel) panel.scrollTop = scrollPanel;
}

export function mountLealtad(): void {
  const root = document.createElement("div"); root.id = "leaRoot"; document.body.appendChild(root);
  const toggle = <T>(a: T[] | undefined, v: T) => { const s = new Set(a || []); if (s.has(v)) s.delete(v); else s.add(v); return [...s]; };
  registerActions({
    leaVista: (d: DOMStringMap) => { ST.vista = d.v as Vista; ST.menu = ""; ST.detalle = ""; render(); },
    // KAM
    leaDetalle: (d: DOMStringMap) => { ST.detalle = d.id!; render(); document.querySelector<HTMLElement>(".lea-drawer .lea-icono")?.focus(); },
    leaDetalleCerrar: () => { ST.detalle = ""; render(); },
    leaMetasOk: (_d: DOMStringMap, el: HTMLInputElement) => { ST.metasRevisadas = el.checked; render(); },
    leaStrikesCero: () => { for (const u of U.filter(x => x.tipo === "fleet" && (!ST.kam || x.kam === ST.kam))) if ((ST.strikes[u.id] ?? "") === "") ST.strikes[u.id] = "0"; render(); },
    leaAbrirStrikes: () => { ST.abrirStrikes = !ST.abrirStrikes; render(); },
    leaStrike: (d: DOMStringMap, el: HTMLInputElement) => {
      if (/\D/.test(el.value)) el.value = el.value.replace(/\D/g, "");
      ST.strikes[d.k!] = el.value; repintarConFoco(el);
    },
    leaVerPortal: (d: DOMStringMap) => { const u = U.find(x => x.id === d.id); if (!u) return; ST.partner = u.partner; ST.portalId = u.id; ST.detalle = ""; ST.vista = "portal"; render(); document.getElementById("leaRoot")!.scrollTop = 0; },
    leaValidar: (d: DOMStringMap) => { const R = reporte(d.id!); R.revision = "ok"; R.validadoEl = ahora(); render(); },
    leaCorregir: (d: DOMStringMap) => { ST.corrigiendo = d.id!; ST.notaBorrador = ""; render(); document.querySelector<HTMLInputElement>('[data-act-input="leaNotaKam"]')?.focus(); },
    leaCorregirCancelar: () => { ST.corrigiendo = ""; render(); },
    leaNotaKam: (_d: DOMStringMap, el: HTMLInputElement) => { ST.notaBorrador = el.value; repintarConFoco(el); },
    leaCorregirEnviar: (d: DOMStringMap) => { const R = reporte(d.id!); R.revision = "corregir"; R.notaKam = ST.notaBorrador.trim(); R.enviado = ""; ST.corrigiendo = ""; ST.notaBorrador = ""; render(); },
    // tablero
    leaFiltro: (d: DOMStringMap, el: HTMLSelectElement) => { (ST as any)[d.k!] = el.value; render(); },
    leaOrden: (_d: DOMStringMap, el: HTMLSelectElement) => { ST.orden = el.value as typeof ST.orden; render(); },
    leaBuscar: (_d: DOMStringMap, el: HTMLInputElement) => { ST.buscar = el.value; repintarConFoco(el); },
    leaMenu: (d: DOMStringMap) => { ST.menu = ST.menu === d.col ? "" : d.col as typeof ST.menu; render(); },
    leaFiltroCat: (d: DOMStringMap) => { const col = d.col as Pilar | "final"; ST.filtroCol[col] = toggle(ST.filtroCol[col], d.c as CatF); render(); },
    leaFiltroLimpiar: (d: DOMStringMap) => { delete ST.filtroCol[d.col as Pilar | "final"]; render(); },
    leaKpi: (d: DOMStringMap) => { ST.filtroCol.final = toggle(ST.filtroCol.final, d.c as CatF); render(); },
    leaLimpiarTodo: () => { ST.filtroCol = {}; ST.buscar = ST.kam = ST.ciudad = ST.tipo = ""; ST.menu = ""; render(); },
    // landing
    leaGrupo: (d: DOMStringMap) => { ST.grupo = (d.v || "") as typeof ST.grupo; render(); },
    leaCiudadLanding: (d: DOMStringMap) => { ST.ciudadLanding = d.v!; ST.grupo = ""; render(); },
    leaElegir: (d: DOMStringMap, el: HTMLInputElement) => { if (el.checked) ST.elegidos.add(d.id!); else ST.elegidos.delete(d.id!); render(); },
    leaElegirTodos: (_d: DOMStringMap, el: HTMLInputElement) => {
      const visibles = [...document.querySelectorAll<HTMLInputElement>('[data-act-change="leaElegir"]')].map(x => x.dataset.id!);
      for (const id of visibles) if (el.checked) ST.elegidos.add(id); else ST.elegidos.delete(id);
      render();
    },
    // portal
    leaPartner: (_d: DOMStringMap, el: HTMLSelectElement) => { ST.partner = el.value; ST.portalId = ""; render(); },
    leaPortalCiudad: (d: DOMStringMap) => { ST.portalId = d.v!; render(); },
    leaLlamada: (d: DOMStringMap, el: HTMLInputElement) => {
      const u = unidadPortal(); if (!u) return;
      // Los totales solo aceptan dígitos (también si pegan "1.000" o "1 000").
      if (/\D/.test(el.value)) { const pos = Math.max(0, (el.selectionStart ?? 0) - 1); el.value = el.value.replace(/\D/g, ""); el.setSelectionRange(pos, pos); }
      (reporte(u.id) as any)[d.k!] = el.value; repintarConFoco(el);
    },
    leaEnviar: (d: DOMStringMap) => {
      const u = unidadPortal(); if (!u) return;
      const R = reporte(u.id);
      R.enviado = d.v === "1" ? ahora() : "";
      if (d.v === "1") R.revision = "";
      render();
    },
    leaDrive: (_d: DOMStringMap, el: HTMLInputElement) => {
      const u = unidadPortal(); if (!u) return;
      reporte(u.id).drive = el.value; repintarConFoco(el);
    },
    leaDriveListo: () => {
      const u = unidadPortal(); if (!u) return;
      reporte(u.id).driveTocado = true;
      // "change" corre durante el Tab, antes de que el foco llegue al campo siguiente: repintar
      // en el acto deja el foco en el body y el Tab salta a las pestañas de arriba.
      setTimeout(() => {
        const a = document.activeElement as HTMLElement | null, d = a?.dataset;
        const sel = d?.actInput ? `[data-act-input="${d.actInput}"]${d.k ? `[data-k="${d.k}"]` : ""}` : "";
        render();
        if (sel) document.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true });
      }, 0);
    },
    leaPlantilla: () => {
      // Columnas del PDF del programa (sep-2026): sin estas columnas el reporte no se revisa.
      const csv = "\uFEFFContractor ID,Ciudad a la que llamé,Tipo de llamada,Fecha de llamada,Respondió (llamada efectiva),Duración de la llamada (mm:ss)\n"
        + "ejemplo-contractor-id-1,Lima,Activación (nuevo · pestaña de contratistas),2026-11-03,Sí,03:15\n"
        + "ejemplo-contractor-id-2,Lima,Reactivación (churneado o archivado · pestaña de contratistas),2026-11-03,No,00:00\n";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      a.download = "Plantilla_llamadas_noviembre.csv"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    },
    // hub
    leaHubMes: (_d: DOMStringMap, el: HTMLSelectElement) => { ST.hubMes = el.value as Mes; if (ST.hubMes === "oct" && ST.hubEstado === "mios") ST.hubEstado = ""; ST.hubPartner = ""; ST.aviso = ""; render(); },
    leaHubYo: (_d: DOMStringMap, el: HTMLSelectElement) => { ST.hubYo = el.value; render(); },
    leaHubCiudad: (_d: DOMStringMap, el: HTMLSelectElement) => { ST.hubCiudad = el.value; render(); },
    leaHubBuscar: (_d: DOMStringMap, el: HTMLInputElement) => { ST.hubBuscar = el.value; repintarConFoco(el); },
    leaHubEstado: (d: DOMStringMap) => { ST.hubEstado = (d.v || "") as typeof ST.hubEstado; render(); },
    leaHubAbrir: (d: DOMStringMap) => { abrirPrueba(d.p!, Number(d.i)); },
    leaHubCerrar: () => { ST.hubPartner = ""; ST.aviso = ""; render(); },
    // Mientras el hub escribe NO se repinta el formulario (eso movía el cursor y rompía el selector
    // de fecha): se guarda el valor y solo se actualizan los textos que dependen de él.
    leaPrueba: (d: DOMStringMap, el: HTMLInputElement) => {
      const t = prueba(), r: Resp = d.n === "p2" ? t.p2 : t; (r as any)[d.k!] = el.value; ST.aviso = "";
      if (d.k === "horaEnvio" || d.k === "horaResp") recalcular(r);
      refrescarVivo();
    },
    // Al salir del campo, "905" se muestra como "09:05" (sin repintar: el clic que sacó el foco sigue).
    leaHoraFin: (d: DOMStringMap, el: HTMLInputElement) => {
      const t = prueba(), r: Resp = d.n === "p2" ? t.p2 : t, h = normHora(el.value);
      if (h) { el.value = h; r[d.k as "horaEnvio" | "horaResp"] = h; recalcular(r); refrescarVivo(); }
    },
    leaAhora: (d: DOMStringMap) => {
      const t = prueba(), r: Resp = d.n === "p2" ? t.p2 : t;
      r[d.k as "horaEnvio" | "horaResp"] = new Date().toLocaleTimeString("es-PE", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      recalcular(r); render();
    },
    leaRespondio: (d: DOMStringMap) => {
      const t = prueba(), r: Resp = d.n === "p2" ? t.p2 : t;
      r.si = d.v === "si"; r.noResp = d.v === "no"; recalcular(r); render();
      if (r.si) document.querySelector<HTMLInputElement>(`[data-k="horaResp"]${d.n ? '[data-n="p2"]' : ":not([data-n])"}`)?.focus();
    },
    leaNoRel: (d: DOMStringMap, el: HTMLInputElement) => { const t = prueba(), r: Resp = d.n === "p2" ? t.p2 : t; r.noRel = el.checked; render(); },
    leaCriterio: (d: DOMStringMap, el: HTMLInputElement) => { const t = prueba(), r: Resp = d.n === "p2" ? t.p2 : t; r.criterios[Number(d.k)] = el.checked; r.q = String(CRITERIOS.reduce((s, c, k) => s + (r.criterios[k] ? c.pts : 0), 0)); render(); },
    leaUsaP2: (_d: DOMStringMap, el: HTMLInputElement) => { prueba().usaP2 = el.checked; render(); },
    leaReabrir: () => { prueba().guardada = false; ST.aviso = ""; render(); },
    leaSiguiente: () => {
      // Rotación: primero los partners que este hub todavía no evaluó este mes, y entre ellos los
      // que llevan menos pruebas. Así las 3 pruebas de un partner quedan repartidas entre hubs.
      const cand = filtrarHub().filter(p => MS(p).some(t => !t.guardada)).map((p, orden) => ({
        p, orden, mia: MS(p).some(t => t.guardada && t.hub === ST.hubYo) ? 1 : 0, hechas: avance(p)
      })).sort((a, b) => a.mia - b.mia || a.hechas - b.hechas || a.orden - b.orden);
      const c = cand[0];
      ST.aviso = "";
      if (c) abrirPrueba(c.p, MS(c.p).findIndex(t => !t.guardada)); else { ST.hubPartner = ""; render(); }
    },
    leaPruebaSel: (d: DOMStringMap, el: HTMLSelectElement) => {
      (prueba() as any)[d.k!] = el.value;
      if (d.k === "fecha" || d.k === "canal") ST.hubUltimo[d.k] = el.value; // se propone en la próxima prueba
      render();
    },
    leaCapturas: (_d: DOMStringMap, el: HTMLInputElement) => {
      const t = prueba();
      for (const f of Array.from(el.files || [])) t.capturas.push({ nombre: f.name, url: URL.createObjectURL(f) });
      render();
    },
    leaQuitarCaptura: (d: DOMStringMap) => { const t = prueba(); const [c] = t.capturas.splice(Number(d.k), 1); if (c) URL.revokeObjectURL(c.url); render(); },
    leaGuardarPrueba: () => {
      const t = prueba();
      if (!lista(t)) return;
      t.hub = ST.hubYo; t.guardada = true;
      if (t.si && t.q === "") t.q = "0";
      if (t.usaP2 && t.p2.si && t.p2.q === "") t.p2.q = "0";
      ST.aviso = `Prueba ${ST.hubPrueba + 1} guardada en esta pestaña. El partner la ve en su portal.`;
      render();
      const pn = document.querySelector<HTMLElement>(".lea-panel"); if (pn) pn.scrollTop = 0;
      document.querySelector<HTMLElement>('.lea-ok-box [data-act="leaSiguiente"]')?.focus({ preventScroll: true });
    }
  });
  // Cierra el menú de filtro de columna al tocar fuera o con Esc.
  document.addEventListener("pointerdown", ev => {
    if (!ST.menu) return;
    const t = ev.target as Element | null;
    if (t?.closest?.(".lea-fmenu, .lea-th-btn")) return;
    // Sin repintar: así el clic que cerró el menú sigue llegando a su destino (p. ej. un select).
    ST.menu = "";
    document.querySelector(".lea-fmenu")?.remove();
    document.querySelectorAll('.lea-th-btn[aria-expanded="true"]').forEach(b => b.setAttribute("aria-expanded", "false"));
  }, true);
  // El hub suele tener la captura en el portapapeles: pegarla la agrega a la prueba abierta.
  document.addEventListener("paste", ev => {
    if (ST.vista !== "hub" || !ST.hubPartner || ST.hubMes !== "nov") return;
    const t = prueba(); if (!t || t.guardada) return;
    const imgs = Array.from(ev.clipboardData?.files || []).filter(f => f.type.startsWith("image/"));
    if (!imgs.length) return;
    ev.preventDefault();
    imgs.forEach((f, k) => t.capturas.push({ nombre: f.name && f.name !== "image.png" ? f.name : `captura-${t.capturas.length + k + 1}.png`, url: URL.createObjectURL(f) }));
    render();
  });
  document.addEventListener("keydown", ev => {
    if (ev.key !== "Escape") return;
    if (ST.menu) { ST.menu = ""; render(); } else if (ST.detalle) { ST.detalle = ""; render(); }
  });
  render();
}

function unidadPortal(): UnidadLealtad | undefined {
  const us = U.filter(u => u.partner === ST.partner);
  return us.find(x => x.id === ST.portalId) || us[0];
}
const prueba = () => MS(ST.hubPartner)[ST.hubPrueba];
function recalcular(r: Resp): void {
  const m = r.si ? minutosEntre(r.horaEnvio, r.horaResp) : null;
  r.min = m == null ? "" : String(m);
}
/** Actualiza los textos que dependen de lo que se escribe, sin tocar los campos. */
function refrescarVivo(): void {
  const t = prueba(); if (!t) return;
  const set = (k: string, h: string) => { const n = document.querySelector(`[data-vivo="${k}"]`); if (n) n.innerHTML = h; };
  set("min", txtMin(t)); set("minp2", txtMin(t.p2)); set("p2cmp", txtP2(t));
  set("pie", piePanel(t, ST.hubPrueba, ST.hubMes === "oct" || t.guardada));
}
/** Abre el panel en una prueba, con el número registrado del partner, y lleva el foco al primer campo. */
function abrirPrueba(p: string, i: number): void {
  ST.hubPartner = p; ST.hubPrueba = i; ST.aviso = "";
  const t = MS(p)[i];
  if (!t.guardada && !t.contacto && CONTACTOS[p]) t.contacto = CONTACTOS[p];
  if (!t.guardada && ST.hubMes === "nov") { t.fecha ||= ST.hubUltimo.fecha; t.canal ||= ST.hubUltimo.canal; }
  render();
  const panel = document.querySelector<HTMLElement>(".lea-panel");
  if (panel) { panel.scrollTop = 0; (panel.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled])") || panel.querySelector<HTMLElement>(".lea-icono"))?.focus({ preventScroll: true }); }
}

/** Repinta sin perder el campo que se está escribiendo. */
function repintarConFoco(el: HTMLInputElement): void {
  const d = el.dataset;
  const sel = `[data-act-input="${d.actInput}"]${d.k != null ? `[data-k="${d.k}"]` : ""}${d.n != null ? `[data-n="${d.n}"]` : ":not([data-n])"}`;
  const pos = el.selectionStart;
  render();
  const n = document.querySelector<HTMLInputElement>(sel);
  if (n) { n.focus(); try { if (pos != null) n.setSelectionRange(pos, pos); } catch { /* type=number no soporta selección */ } }
}
