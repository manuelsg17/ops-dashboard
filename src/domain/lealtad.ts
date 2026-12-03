// domain/lealtad.ts — Motor del Programa de Lealtad (Fidelización Perú 2026). PURO: sin STATE ni DOM.
//
// Replica las fórmulas del Google Sheet "(Taxi) Park Monthly Tracker / Parks PE" (pestañas de
// octubre 2026), salvo la CATEGORÍA FINAL, que usa la regla del PROGRAMA (decisión de Manuel,
// 2-dic-2026) y no la columna CF del Sheet. Detalle en docs/plan-programa-lealtad.md.
//
// Unidad de evaluación: partner + ciudad. Comms, Mystery Shopper y Social Media se evalúan por
// PARTNER (todas sus ciudades) y esa categoría se repite en cada ciudad, como en el Sheet.

export type Cat = "oro" | "plata" | "bronce";
export type Tipo = "agregador" | "fleet";
export type Pilar = "performance" | "calls" | "ufc" | "ms" | "comms" | "social";

export const PILARES: Pilar[] = ["performance", "calls", "ufc", "ms", "comms", "social"];

/** Pilares que NO pueden ser la única Plata de un partner Oro (regla del programa). */
export const PILARES_SIN_PLATA_EN_ORO: Pilar[] = ["performance", "ms"];

const conUmbral = (v: number, oro: number, plata: number): Cat => (v >= oro ? "oro" : v >= plata ? "plata" : "bronce");

// ── Rúbricas (octubre 2026). Versionables: en la base vivirán en lealtad_reglas. ──────────────
export const RUBRICA = {
  performance: { cumpleAgregador: 0.95, cumpleFleet: 1, oro: 3, plata: 2 },
  calls: {
    tramos: [ // por tamaño del partner-ciudad (AD del mes)
      // minPorTipo (PDF sep-2026, pág. 6): un % de conversión solo cuenta si ESE tipo (nuevos o
      // reactivados) tuvo al menos esas llamadas efectivas. Igual para Oro y Plata.
      { desdeAd: 1000, oro: 500, plata: 251, minPorTipo: 150 },
      { desdeAd: 500, oro: 250, plata: 126, minPorTipo: 75 },
      { desdeAd: 0, oro: 125, plata: 62, minPorTipo: 38 }
    ],
    convNuevos: { oro: 0.25, plata: 0.15 },
    convReact: { oro: 0.15, plata: 0.10 }
  },
  strikes: { oroMax: 0, plataMax: 2 },
  ufc: {
    lima_agregador: { oro: 0.40, plata: 0.30 },
    provincia_agregador: { oro: 0.25, plata: 0.20 },
    fleet: { oro: 0.65, plata: 0.45 }
  },
  ms: { oro: 85, plata: 60 },
  comms: { agregador: { oro: 110, plata: 80 }, fleet: { oro: 70, plata: 50 } },
  social: { agregador: { oro: 75, plata: 45 }, fleet: { oro: 60, plata: 30 } }
} as const;

// ── Performance ───────────────────────────────────────────────────────────────────────────────
/** Una meta: [meta, resultado]. Vacía o meta 0 = no cumplida (igual que el Sheet). */
export type MetaPar = { meta: number | null; real: number | null };

export function cumpleMeta(m: MetaPar, tipo: Tipo): boolean {
  if (m.meta == null || m.real == null || m.meta === 0 || m.real === 0) return false;
  const umbral = tipo === "fleet" ? RUBRICA.performance.cumpleFleet : RUBRICA.performance.cumpleAgregador;
  return m.real / m.meta >= umbral;
}

/** Agregadores: AD, SH y N+R. Fleet: utilización, SH x AC y aceptación. null si no hay ninguna meta cargada. */
export function catPerformance(metas: MetaPar[], tipo: Tipo): { cumplidas: number; cat: Cat } | null {
  if (!metas.some(m => m.meta != null && m.meta !== 0)) return null;
  const cumplidas = metas.filter(m => cumpleMeta(m, tipo)).length;
  const r = RUBRICA.performance;
  return { cumplidas, cat: cumplidas >= r.oro ? "oro" : cumplidas >= r.plata ? "plata" : "bronce" };
}

// ── Calls (agregadores) ───────────────────────────────────────────────────────────────────────
export type Llamadas = {
  ad: number;
  llamadasNuevos: number | null; convNuevos: number | null;
  llamadasReact: number | null; convReact: number | null;
};

export function tramoCalls(ad: number) {
  return RUBRICA.calls.tramos.find(t => ad >= t.desdeAd)!;
}

/** null = el partner no envió reporte (se muestra como pendiente, no como Bronce silencioso).
 *  conMinimo: aplica el mínimo de llamadas efectivas por tipo (PDF sep-2026). false = regla anterior,
 *  solo para comparar. Octubre se recalculó con el mínimo (decisión de Manuel, 2-dic-2026). */
export function catCalls(l: Llamadas, conMinimo = true): { efectivas: number; pctNuevos: number; pctReact: number; cuentaNuevos: boolean; cuentaReact: boolean; cat: Cat } | null {
  if (l.llamadasNuevos == null && l.llamadasReact == null) return null;
  const ln = l.llamadasNuevos || 0, lr = l.llamadasReact || 0;
  const efectivas = ln + lr;
  const pctNuevos = ln > 0 ? (l.convNuevos || 0) / ln : 0;
  const pctReact = lr > 0 ? (l.convReact || 0) / lr : 0;
  const t = tramoCalls(l.ad), c = RUBRICA.calls;
  const cuentaNuevos = !conMinimo || ln >= t.minPorTipo, cuentaReact = !conMinimo || lr >= t.minPorTipo;
  const pasa = (n: number, r: number) => (cuentaNuevos && pctNuevos >= n) || (cuentaReact && pctReact >= r);
  const cat: Cat =
    efectivas >= t.oro && pasa(c.convNuevos.oro, c.convReact.oro) ? "oro"
    : efectivas >= t.plata && pasa(c.convNuevos.plata, c.convReact.plata) ? "plata"
    : "bronce";
  return { efectivas, pctNuevos, pctReact, cuentaNuevos, cuentaReact, cat };
}

// ── Strikes (Fleet; ocupan el lugar de Calls) ──────────────────────────────────────────────────
export function catStrikes(n: number | null): Cat | null {
  if (n == null) return null;
  return n <= RUBRICA.strikes.oroMax ? "oro" : n <= RUBRICA.strikes.plataMax ? "plata" : "bronce";
}

// ── UFC: autos en Comfort/Comfort+/Premier ÷ conductores activos (sin TukTuk) ───────────────────
export type SegmentoUfc = keyof typeof RUBRICA.ufc;
export function segmentoUfc(tipo: Tipo, ciudad: string): SegmentoUfc {
  if (tipo === "fleet") return "fleet";
  return ciudad.trim().toLowerCase() === "lima" ? "lima_agregador" : "provincia_agregador";
}
export function catUfc(ufc: number | null, ad: number | null, seg: SegmentoUfc): { pct: number; cat: Cat } | null {
  if (ufc == null || !ad) return null;
  const pct = ufc / ad, r = RUBRICA.ufc[seg];
  return { pct, cat: conUmbral(pct, r.oro, r.plata) };
}

// ── Mystery Shopper (por partner, 3 pruebas) ─────────────────────────────────────────────────
/** minutos: número, o texto ("no respondió", "derivó a soporte"...) que vale 0 puntos de tiempo. */
export type PruebaMs = { minutos: number | string | null; calidad: number | null };

export function puntosTiempo(min: number | string | null): number {
  if (typeof min !== "number") return 0;
  return min <= 5 ? 50 : min <= 15 ? 35 : min <= 30 ? 25 : min <= 59 ? 10 : 0;
}
export function puntajePrueba(p: PruebaMs): number {
  return puntosTiempo(p.minutos) + (typeof p.calidad === "number" ? p.calidad : 0);
}
/** Sin ninguna prueba cargada = Bronce (como el Sheet): el hub no logró evaluar al partner. */
export function catMystery(pruebas: PruebaMs[]): { promedio: number; cat: Cat } | null {
  if (!pruebas.length) return null;
  const vacias = pruebas.every(p => (p.minutos == null || p.minutos === "") && p.calidad == null);
  if (vacias) return { promedio: 0, cat: "bronce" };
  const tres = [0, 1, 2].map(i => pruebas[i] ? puntajePrueba(pruebas[i]) : 0);
  const promedio = (tres[0] + tres[1] + tres[2]) / 3;
  return { promedio, cat: conUmbral(promedio, RUBRICA.ms.oro, RUBRICA.ms.plata) };
}

// ── Comms (por partner, suma de ciudades) ─────────────────────────────────────────────────────
export function catComms(porCiudad: (number | null)[], tipo: Tipo): { total: number; cat: Cat } | null {
  if (!porCiudad.some(v => v != null)) return null;
  const total = porCiudad.reduce<number>((s, v) => s + (v || 0), 0);
  const r = RUBRICA.comms[tipo];
  return { total, cat: conUmbral(total, r.oro, r.plata) };
}

// ── Social Media (por partner; puede registrar varias redes, cuenta la de mayor score) ──────────
export function catSocial(scores: (number | null)[], tipo: Tipo): { score: number; cat: Cat } | null {
  const v = scores.filter((s): s is number => typeof s === "number");
  if (!v.length) return null;
  const score = Math.max(...v), r = RUBRICA.social[tipo];
  return { score, cat: conUmbral(score, r.oro, r.plata) };
}

// ── Categoría manual del KAM ────────────────────────────────────────────────────────────────
/** El KAM puede fijar una categoría (p. ej. en octubre Performance y UFC se tipearon). Manda sobre la calculada. */
export function resolverCat(calculada: Cat | null, manual: Cat | null | undefined): { cat: Cat | null; manual: boolean } {
  if (manual) return { cat: manual, manual: true };
  return { cat: calculada, manual: false };
}

// ── Categoría final (regla del PROGRAMA) ───────────────────────────────────────────────────────
export type Perfil = { oro: number; plata: number; bronce: number; faltan: number };

export function perfil(cats: Partial<Record<Pilar, Cat | null>>): Perfil {
  const p: Perfil = { oro: 0, plata: 0, bronce: 0, faltan: 0 };
  for (const k of PILARES) { const c = cats[k]; if (c) p[c]++; else p.faltan++; }
  return p;
}

/**
 * Oro: todos los pilares en Oro, con máximo 1 Plata y esa Plata no puede ser Performance ni Mystery Shopper.
 * Bronce: 2 o más pilares en Bronce. El resto: Plata.
 * null si falta algún pilar y el resultado todavía puede cambiar.
 */
export function categoriaFinal(cats: Partial<Record<Pilar, Cat | null>>): Cat | null {
  const p = perfil(cats);
  if (p.bronce >= 2) return "bronce";                  // ya no hay vuelta atrás
  if (p.faltan > 0) return null;
  const plataProhibida = PILARES_SIN_PLATA_EN_ORO.some(k => cats[k] === "plata");
  if (p.bronce === 0 && p.plata <= 1 && !plataProhibida) return "oro";
  return "plata";
}

/** Regla de la columna CF del Sheet (solo para comparar contra el histórico). */
export function categoriaFinalSheet(cats: Partial<Record<Pilar, Cat | null>>): Cat {
  const p = perfil(cats);
  if (p.bronce >= 2) return "bronce";
  if (p.oro === PILARES.length) return "oro";
  return "plata";
}

// ── Resultado por partner (todas sus ciudades), como la columna RESULTADO del Sheet ─────────────
export type Resultado = Cat | "revisar";
export function resultadoPartner(finales: (Cat | null)[]): Resultado {
  const n = { oro: 0, plata: 0, bronce: 0 };
  for (const c of finales) if (c) n[c]++;
  const total = n.oro + n.plata + n.bronce;
  if (!total) return "revisar";
  if (n.plata > n.bronce) return "plata";
  if (n.bronce > n.plata || n.bronce > n.oro) return "bronce";
  if (n.oro / total >= 0.6 && n.bronce === 0) return "oro";
  return "revisar";
}

// ── Landing list: grupos para la reunión de cupos ───────────────────────────────────────────────
export type GrupoLanding = "todo_oro" | "una_plata" | "dos_platas" | "tres_mas_platas" | "un_bronce" | "dos_mas_bronces" | "incompleto";

/** Grupo por mezcla de categorías. "Sin Bronce" = todo_oro + una_plata + dos_platas + tres_mas_platas. */
export function grupoLanding(cats: Partial<Record<Pilar, Cat | null>>): GrupoLanding {
  const p = perfil(cats);
  if (p.bronce >= 2) return "dos_mas_bronces";
  if (p.faltan > 0) return "incompleto";
  if (p.bronce === 1) return "un_bronce";
  if (p.plata === 0) return "todo_oro";
  if (p.plata === 1) return "una_plata";
  if (p.plata === 2) return "dos_platas";
  return "tres_mas_platas";
}

export const ORDEN_GRUPOS: GrupoLanding[] = ["todo_oro", "una_plata", "dos_platas", "tres_mas_platas", "un_bronce", "dos_mas_bronces", "incompleto"];
export const esSinBronce = (g: GrupoLanding) => g === "todo_oro" || g === "una_plata" || g === "dos_platas" || g === "tres_mas_platas";
