// lealtadUi.ts — Piezas de presentación compartidas por la pestaña interna, el portal del partner y el hub.
import { t, getLang, mesLabel } from "./core/i18n";
import { escapeHTML as e } from "./core/security";
import type { Cat, Pilar } from "./domain/lealtad";
import { mesMeta, type Detalle, type UnidadReal } from "./domain/lealtadUnidad";

export type CatF = Cat | "pend";
export const catF = (c: Cat | null | undefined): CatF => c || "pend";

export const nombreCat = (c: CatF): string =>
  c === "oro" ? t("lea.cat.oro") : c === "plata" ? t("lea.cat.plata") : c === "bronce" ? t("lea.cat.bronce") : t("lea.cat.pend");

export const nombrePilar = (p: Pilar): string => ({
  performance: t("lea.pilar.performance"), calls: t("lea.pilar.calls"), ufc: t("lea.pilar.ufc"),
  ms: t("lea.pilar.ms"), comms: t("lea.pilar.comms"), social: t("lea.pilar.social")
}[p]);

/** Calls para agregadores, Strikes para Fleet. */
export const nombrePilarDe = (p: Pilar, u: Pick<UnidadReal, "tipo">): string =>
  p === "calls" && u.tipo === "fleet" ? t("lea.pilar.strikes") : nombrePilar(p);

export const nombreGrupo = (g: string): string => ({
  todo_oro: t("lea.grupo.todo_oro"), una_plata: t("lea.grupo.una_plata"), dos_platas: t("lea.grupo.dos_platas"),
  tres_mas_platas: t("lea.grupo.tres_mas_platas"), un_bronce: t("lea.grupo.un_bronce"),
  dos_mas_bronces: t("lea.grupo.dos_mas_bronces"), incompleto: t("lea.grupo.incompleto")
} as Record<string, string>)[g] || g;

export const badgeCat = (c: Cat | null, o: { manual?: boolean; fuerte?: boolean; title?: string } = {}) =>
  `<span class="lea-cat lea-cat--${catF(c)}${o.manual ? " lea-cat--kam" : ""}${o.fuerte ? " lea-cat--fuerte" : ""}"${o.title ? ` title="${e(o.title)}"` : ""}>${e(nombreCat(catF(c)))}</span>`;

export const textoDetalle = (d: Detalle): string => t(d.k, d.p as any);

export const etiquetaMes = (mes: string): string => { const m = mesMeta(mes); return `${mesLabel(m.nombre)} ${m.anio}`; };

/** "2026-12-05" → "5 de diciembre" / "December 5" / "5 декабря" según el idioma de la UI. */
export const fechaLarga = (iso: string): string => {
  const [y, m, d] = iso.split("-").map(Number);
  const loc = getLang() === "en" ? "en-US" : getLang() === "ru" ? "ru-RU" : "es-PE";
  return new Date(y, m - 1, d).toLocaleDateString(loc, { day: "numeric", month: "long" });
};

export const esDrive = (v: string) => /^https:\/\/(drive|docs)\.google\.com\/\S+$/i.test(String(v || "").trim());
