// dev/portalMejoras.ts — Maqueta de las mejoras del portal del partner (SOLO dev):
// ?ui=portalmejoras
//
// Pedido de Manuel (9-oct-2026): ver primero cómo quedan los bloques 1 y 2 de la
// propuesta antes de llevarlos a producción.
//   Bloque 1 (datos ya cargados): 1) qué te falta para la meta y a qué ritmo,
//   2) fecha de los datos más clara, 3) tu ejecutivo de cuenta, 4) retención en
//   una frase ("de cada 10…").
//   Bloque 2 (datos que el partner ya puede leer): 5) embudo de conversión de sus
//   nuevos, 6) adquisición por canal, 7) hacia dónde vas (próximos meses).
// Usa el CSS REAL del portal (pp-/pt-/ui-), así lo que se ve es lo que saldría.
// Los cálculos de ritmo usan la MISMA lógica que Desempeño (calcularBrecha) y la
// misma proyección (projectFlow / máx × 1.4). Datos de MUESTRA, nada de la base.
// Vendor.ts la importa detrás de `import.meta.env.DEV`: no llega a producción.

import "./portalMejoras.css";
import { registerActions } from "../shared/actions";
import { escapeHTML as e } from "../core/security";
import { iconSvg } from "../shared/icons";
import { calcularBrecha } from "../domain/brechaMeta";
import { projectFlow, AD_PROJECTION_FACTOR } from "../domain/metrics";

type Tab = "resumen" | "desempeno";
const ST = { tab: "resumen" as Tab, esc: "atrasado" as "atrasado" | "camino", datos: "aldia" as "aldia" | "atrasados", marcas: true };

const n0 = (v: number) => Math.round(v).toLocaleString("es-PE");
const pct = (v: number, d = 0) => (v * 100).toFixed(d) + "%";
const nuevo = (num: number) => ST.marcas ? `<span class="pmj-nuevo">Nuevo · ${num}</span>` : "";
const box = (num: number) => ST.marcas ? ` pmj-es-nuevo" data-n="${num}` : "";
const card = (titulo: string, cuerpo: string, extra = "") => `<section class="ui-card pt-card ${extra}"><h3 class="pt-card__t">${titulo}</h3>${cuerpo}</section>`;
const ph = (t: string) => `<section class="ui-card pt-card pmj-ph">${e(t)} <small>(sin cambios)</small></section>`;

// Octubre en curso, datos al domingo 5 oct (semana 29 sep – 5 oct).
const DIAS = { trans: 5, rest: 26 };
const ESC = {
  atrasado: { adSerie: [1890, 1993], nr: 210, sh: 33000 },
  camino: { adSerie: [2140, 2200], nr: 270, sh: 37500 }
};
const META = { ad: 3000, nr: 1600, sh: 230000 };

// ── 1. Qué te falta para la meta ────────────────────────────────────────────
function filaMeta(label: string, tipo: "nivel" | "flujo", actual: number, meta: number, proj: number, unidad: string): string {
  const b = calcularBrecha({ tipo, actual, meta, proj, diasTranscurridos: DIAS.trans, diasRestantes: DIAS.rest })!;
  const p = b.pct || 0, pp = b.projPct || 0;
  const tone = (v: number) => v >= 100 ? "ok" : v >= 90 ? "warn" : "bad";
  const w = (v: number) => Math.max(0, Math.min(100, v)).toFixed(1);
  let ritmo = "";
  if (tipo === "flujo") {
    const nec = b.ritmoNecesario || 0, act = b.ritmoActual || 0;
    const sube = act > 0 ? nec / act - 1 : 0;
    ritmo = `<div class="pmj-ritmo">
        <div class="pmj-ritmo__n"><span>Faltan</span><b>${n0(b.falta)}</b><small>en ${DIAS.rest} días</small></div>
        <div class="pmj-ritmo__n"><span>Tu ritmo</span><b>${n0(act)}</b><small>por semana</small></div>
        <div class="pmj-ritmo__n"><span>Necesitas</span><b>${n0(nec)}</b><small>por semana</small></div>
        <span class="pmj-ver pmj-ver--${b.llega ? "ok" : "bad"}">${b.llega ? `${iconSvg("check", { size: 13 })}Vas a buen ritmo` : `${iconSvg("trending-up", { size: 13 })}Sube tu ritmo un ${pct(sube)}`}</span>
      </div>`;
  } else {
    const dif = proj - meta;
    ritmo = `<div class="pmj-ritmo pmj-ritmo--nivel"><span>${dif >= 0
      ? `Con tu proyección (<b>${n0(proj)}</b>) superas la meta por <b>${n0(dif)}</b> ${unidad}.`
      : `Con tu proyección (<b>${n0(proj)}</b>) te faltarían <b>${n0(-dif)}</b> ${unidad} para la meta.`}</span>
      <span class="pmj-ver pmj-ver--${dif >= 0 ? "ok" : "bad"}">${dif >= 0 ? `${iconSvg("check", { size: 13 })}Llegas` : `${iconSvg("alert-circle", { size: 13 })}No llegas aún`}</span></div>`;
  }
  return `<div class="pp-goal">
      <div class="pp-goal__head"><span class="pp-goal__label">${e(label)}</span><span class="pp-goal__nums"><strong>${n0(actual)}</strong></span></div>
      <div class="ui-progress ui-progress--${tone(pp)}">${pp > p ? `<div class="ui-progress__proj" style="width:${w(pp)}%"></div>` : ""}<div class="ui-progress__bar" style="width:${w(p)}%"></div></div>
      <div class="pp-goal__caption"><span><span class="pp-tone--${tone(p)} pp-goal__pct">${p.toFixed(1)}%</span> de la meta de octubre (${n0(meta)})</span><span class="pp-goal__proj pp-tone--${tone(pp)}">Proyección al cierre: <strong>${n0(proj)}</strong> · ${pp.toFixed(1)}%</span></div>
      <div class="${ST.marcas ? "pmj-es-nuevo pmj-es-nuevo--in" : ""}">${ritmo}</div></div>`;
}
function metas(): string {
  const d = ESC[ST.esc];
  const projAd = Math.max(...d.adSerie) * AD_PROJECTION_FACTOR;
  const projNr = projectFlow(d.nr, DIAS.trans, DIAS.rest), projSh = projectFlow(d.sh, DIAS.trans, DIAS.rest);
  return card(`Tu avance contra la meta de octubre ${nuevo(1)}`,
    `<p class="pt-mut">Mes en curso: la barra clara es la proyección al cierre si sigues al ritmo actual. <b>Nuevo:</b> debajo de cada meta, cuánto te falta y a qué ritmo semanal llegas.</p>
    <div class="pp-goals pmj-goals">
      ${filaMeta("Conductores activos", "nivel", d.adSerie[d.adSerie.length - 1], META.ad, projAd, "conductores")}
      ${filaMeta("Nuevos + reactivados", "flujo", d.nr, META.nr, projNr, "")}
      ${filaMeta("Horas de conexión", "flujo", d.sh, META.sh, projSh, "")}
    </div>`, "pt-span2");
}

// ── 2. Fecha de los datos ───────────────────────────────────────────────────
function hero(): string {
  const al = ST.datos === "aldia";
  const fecha = al
    ? `<span class="pmj-fecha__per">Semana del 29 sep al 5 oct</span>
       <span class="pmj-fecha__st pmj-fecha__st--ok"><i></i>Al día · próxima actualización: martes 14 oct</span>`
    : `<span class="pmj-fecha__per">Semana del 22 al 28 sep</span>
       <span class="pmj-fecha__st pmj-fecha__st--warn"><i></i>La semana del 29 sep al 5 oct se está demorando (llega los martes)</span>`;
  return `<header class="pp-hero ui-card">
      <div class="pp-hero__logo pp-hero__logo--mono">AM</div>
      <div class="pp-hero__text"><h2 class="pp-hero__name">ANDINA MOVILIDAD</h2>
        <p class="pp-hero__meta">Semanal · 1 sep – 5 oct</p></div>
      <div class="pmj-fecha${box(2)}">
        <span class="pp-hero__date-lbl">Datos ${ST.marcas ? nuevo(2) : ""}</span>${fecha}</div>
      <span class="pt-lock">${iconSvg("lock", { size: 13 })}Solo ves la información de tu empresa</span>
    </header>`;
}

// ── 3. Tu ejecutivo de cuenta ───────────────────────────────────────────────
const SVG_MAIL = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/></svg>`;
const SVG_WA = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>`;
function ejecutivo(): string {
  return card(`Tu ejecutivo de cuenta ${nuevo(3)}`, `<div class="pmj-kam">
      <span class="pmj-kam__av">AT</span>
      <div><b>Ana Torres</b><small>Ejecutiva de cuenta · Yango Partners</small><small>Lun a vie, 9:00 a 18:00</small></div></div>
    <div class="pmj-kam__btns">
      <a class="ui-btn ui-btn--primary ui-btn--sm pmj-wa" href="#" data-act="pmjNada">${SVG_WA}<span>Escribir por WhatsApp</span></a>
      <a class="ui-btn ui-btn--secondary ui-btn--sm" href="#" data-act="pmjNada">${SVG_MAIL}<span>Enviar correo</span></a></div>
    <p class="pt-mut">El mensaje se abre con tu empresa y la semana que estás viendo ya escritos.</p>`, `pmj-card-kam${box(3)}`);
}

// ── 4. Retención en una frase ───────────────────────────────────────────────
function retencion(): string {
  const r = ST.esc === "atrasado" ? 0.84 : 0.89, med = 0.87, de10 = Math.round(r * 10);
  const gente = Array.from({ length: 10 }, (_, i) => `<span class="pmj-p${i < de10 ? " is-on" : ""}">${iconSvg("user", { size: 18 })}</span>`).join("");
  return card(`¿Cuántos de tus conductores se quedan? ${nuevo(4)}`, `<div class="pmj-ret">${gente}</div>
    <p class="pmj-ret__txt">De cada <b>10</b> conductores activos de la semana pasada, <b>${de10}</b> volvieron a conectarse esta semana.</p>
    <p class="pt-mut">${pct(r, 1)} · típico en Lima: ${pct(med, 1)}. En el mes: de cada 10 conductores de agosto, 7 siguieron en septiembre.</p>`, box(4));
}

function resumen(): string {
  const d = ESC[ST.esc];
  return `<div class="pt-grid2">
    ${metas()}
    ${card(`Última semana contra la anterior <span class="pt-chip">5 oct</span>`, `<div class="pt-kpis">
        <div class="pt-kpi"><span class="pt-kpi__l">Conductores activos</span><b>${n0(d.adSerie[1])}</b><small>+5.4% vs la semana anterior</small></div>
        <div class="pt-kpi"><span class="pt-kpi__l">Nuevos + reactivados</span><b>${n0(d.nr)}</b><small>entraron esta semana</small></div>
        <div class="pt-kpi"><span class="pt-kpi__l">Horas de conexión</span><b>${n0(d.sh)}</b></div>
        <div class="pt-kpi"><span class="pt-kpi__l">Tu comisión</span><b>US$ 11,444</b><small>comisión del partner, en dólares</small></div></div>
        <p class="pt-mut">(Igual que hoy: viajes y horas por conductor también siguen acá.)</p>`, "pt-span2")}
    ${retencion()}
    ${ejecutivo()}
    ${ph("Lo que cambió (alertas automáticas)")}
    ${ph("Composición por subflota")}
  </div>`;
}

// ── 5. Embudo de conversión ─────────────────────────────────────────────────
function embudo(): string {
  const et = [["Primer viaje", 412, 1], ["5 viajes", 268, 0.61], ["10 viajes", 214, 0.47], ["25 viajes", 140, 0.30], ["50 viajes", 91, 0.19], ["100 viajes", 45, 0.09]] as const;
  const filas = et.map(([l, v, med]) => {
    const p = v / 412;
    return `<div class="pmj-emb__row"><span>${l}</span>
      <div class="pmj-emb__bar"><span style="width:${(p * 100).toFixed(1)}%"></span>${med < 1 ? `<i style="left:${(med * 100).toFixed(1)}%" title="Mediana del mercado: ${pct(med)}"></i>` : ""}</div>
      <b>${n0(v)}</b><small>${pct(p)}</small><small class="pmj-emb__med">${med < 1 ? `típico ${pct(med)}` : ""}</small></div>`;
  }).join("");
  return card(`De nuevos a conductores constantes ${nuevo(5)} <span class="pt-chip">Agosto</span>`,
    `<p class="pt-mut" style="margin:0 0 10px">De los <b>412</b> conductores que hicieron su primer viaje en agosto, cuántos llegaron a 5, 10, 25, 50 y 100 viajes.</p>
    <div class="pmj-emb">${filas}</div>
    <div class="pt-leg"><span><i class="pmj-leg-bar"></i>Tus conductores</span><span><i class="pt-cmp__med pt-leg__med"></i>Mediana del mercado (partners de Perú)</span></div>
    <p class="pt-mut">Vas mejor que el mercado en cada paso: a 50 viajes llegan 22 de cada 100 de los tuyos, contra 19 de lo típico.</p>`, `pt-span2${box(5)}`);
}

// ── 6. Adquisición por canal ────────────────────────────────────────────────
function canales(): string {
  const c = [["Tus scouts", 31, "partner"], ["Referidos de tus conductores", 10, "partner"], ["Orgánico (te encontraron a ti)", 9, "partner"],
    ["Orgánico (llegaron por Yango)", 22, "yango"], ["Campañas pagadas de Yango", 14, "yango"], ["Referidos de Yango", 7, "yango"],
    ["Agencias de scouts", 5, "otro"], ["Scouts orgánicos", 2, "otro"]] as const;
  const filas = c.map(([l, v, g]) => `<div class="pmj-can"><span><i class="pmj-can--${g}"></i>${l}</span><div class="pt-bar"><span class="pmj-can--${g}" style="width:${v * 2.5}%"></span></div><b>${v}%</b></div>`).join("");
  return card(`¿Por dónde llegan tus conductores nuevos? ${nuevo(6)} <span class="pt-chip">Agosto</span>`,
    `<div class="pmj-can-list">${filas}</div>
    <div class="pt-leg"><span><i class="pmj-leg-sq pmj-can--partner"></i>Tu esfuerzo (50%)</span><span><i class="pmj-leg-sq pmj-can--yango"></i>Yango (43%)</span><span><i class="pmj-leg-sq pmj-can--otro"></i>Otros (7%)</span></div>
    <p class="pt-mut">La mitad de tus nuevos llega por tus scouts y referidos: es lo que más depende de ti.</p>`, box(6));
}

// ── 7. Hacia dónde vas ──────────────────────────────────────────────────────
function proyeccion(): string {
  const hist = [2310, 2390, 2455, 2520, 2610], proy = [2690, 2760, 2830];
  const meses = ["May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
  const all = [...hist, ...proy], min = 2200, max = 3000, W = 520, H = 170, px = (i: number) => 30 + i * ((W - 50) / 7), py = (v: number) => H - 24 - (v - min) / (max - min) * (H - 40);
  const linea = (vs: number[], off: number) => vs.map((v, i) => `${i ? "L" : "M"}${px(i + off).toFixed(1)},${py(v).toFixed(1)}`).join(" ");
  const banda = `M${px(4)},${py(hist[4])} ` + proy.map((v, i) => `L${px(5 + i)},${py(v * (1 + 0.025 * (i + 1)))}`).join(" ") + " " + proy.slice().reverse().map((v, i) => `L${px(7 - i)},${py(v * (1 - 0.025 * (3 - i)))}`).join(" ") + " Z";
  const svg = `<svg class="pmj-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Conductores activos: historia y proyección">
    <line x1="30" x2="${W - 20}" y1="${py(3000)}" y2="${py(3000)}" class="pmj-svg__meta"/><text x="${W - 20}" y="${py(3000) - 5}" text-anchor="end" class="pmj-svg__t">meta oct 3,000</text>
    <path d="${banda}" class="pmj-svg__band"/>
    <path d="${linea(hist, 0)}" class="pmj-svg__hist"/>
    <path d="M${px(4)},${py(hist[4])} ${linea(proy, 5).replace("M", "L")}" class="pmj-svg__proy"/>
    ${all.map((v, i) => `<circle cx="${px(i)}" cy="${py(v)}" r="3.5" class="${i < 5 ? "pmj-svg__dh" : "pmj-svg__dp"}"/><text x="${px(i)}" y="${H - 6}" text-anchor="middle" class="pmj-svg__t">${meses[i]}</text>`).join("")}
  </svg>`;
  return card(`Hacia dónde vas ${nuevo(7)}`, `${svg}
    <p class="pt-mut">Conductores activos por mes. Si mantienes la tendencia de los últimos 3 meses, cerrarías diciembre con unos <b>2,830</b> (entre 2,620 y 3,040). La banda se abre porque cuanto más lejos, menos seguro.</p>`, box(7));
}

function desempeno(): string {
  return `<div class="pt-grid2">
    ${ph("Conductores (activos, nuevos, reactivados, se fueron)")}
    ${embudo()}
    ${canales()}
    ${proyeccion()}
    ${ph("Origen de los nuevos")}
    ${ph("Productividad")}
    ${ph("Calidad")}
    ${ph("Ingresos (US$)")}
    ${ph("Comparación con el mercado")}
  </div>`;
}

const NOTAS = `<ol class="pmj-notas">
  <li><b>Qué te falta para la meta</b>: misma cuenta que "¿Llegamos?" de Desempeño, así el partner y su KAM ven la misma cifra.</li>
  <li><b>Fecha de los datos</b>: qué semana es y cuándo llega la próxima; avisa si la carga se atrasa.</li>
  <li><b>Tu ejecutivo de cuenta</b>: necesita el WhatsApp y el correo de cada KAM (hoy no están en la base).</li>
  <li><b>Retención en una frase</b>: la misma fórmula de la Presentación, dicha en personas.</li>
  <li><b>Embudo de conversión</b>: sale de la carga mensual de Conversión (solo su CLID). El mercado no tiene ciudad: se compara con Perú, mínimo 5 partners.</li>
  <li><b>Canales</b>: misma carga, segunda pestaña del Excel. Nombres traducidos para el partner.</li>
  <li><b>Hacia dónde vas</b>: antes de llevarlo a producción hay que confirmar que la proyección use solo sus datos.</li></ol>`;

function render(): void {
  const root = document.getElementById("pmjRoot")!;
  const sw = (act: string, v: string, on: boolean, txt: string) => `<button type="button" class="pt-atajo${on ? " is-on" : ""}" data-act="${act}" data-v="${v}">${txt}</button>`;
  const tabs = (["resumen", "desempeno"] as Tab[]).map(k => `<button type="button" class="pt-tab${ST.tab === k ? " is-on" : ""}" data-act="pmjTab" data-v="${k}">${k === "resumen" ? "Resumen" : "Desempeño"}</button>`).join("")
    + `<button type="button" class="pt-tab" disabled>Subflotas</button><button type="button" class="pt-tab" disabled>Mis datos</button>`;
  root.innerHTML = `<div class="pmj-shell">
    <div class="pmj-ctl">
      <div><b>Maqueta · mejoras del portal del partner</b><small>Datos de muestra. Lo marcado como "Nuevo" es lo que se agregaría; lo gris sigue igual que hoy.</small></div>
      <div class="pmj-ctl__sw"><span>Meta:</span>${sw("pmjEsc", "atrasado", ST.esc === "atrasado", "Va atrasado")}${sw("pmjEsc", "camino", ST.esc === "camino", "Va en camino")}
        <span>Datos:</span>${sw("pmjDatos", "aldia", ST.datos === "aldia", "Al día")}${sw("pmjDatos", "atrasados", ST.datos === "atrasados", "Atrasados")}
        <label class="pt-ck"><input type="checkbox" data-act-change="pmjMarcas"${ST.marcas ? " checked" : ""}> Marcar lo nuevo</label></div>
      <details class="pmj-det"><summary>Qué es cada punto</summary>${NOTAS}</details>
    </div>
    <div class="pp pt">${hero()}<nav class="pt-tabs">${tabs}</nav>${ST.tab === "resumen" ? resumen() : desempeno()}</div>
  </div>`;
}

export function mountPortalMejoras(): void {
  const root = document.createElement("div"); root.id = "pmjRoot"; root.className = "pmj-root"; document.body.appendChild(root);
  registerActions({
    pmjTab: (d: DOMStringMap) => { ST.tab = d.v as Tab; render(); },
    pmjEsc: (d: DOMStringMap) => { ST.esc = d.v as typeof ST.esc; render(); },
    pmjDatos: (d: DOMStringMap) => { ST.datos = d.v as typeof ST.datos; render(); },
    pmjMarcas: (_d: DOMStringMap, el: HTMLInputElement) => { ST.marcas = el.checked; render(); },
    pmjNada: () => { /* maqueta: no abre nada */ }
  });
  render();
}
