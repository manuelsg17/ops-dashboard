// dev/lealtad/datos.ts — Convierte el extracto del Park Monthly Tracker (octubre 2026) a las
// entradas del motor (domain/lealtad.ts). SOLO dev: lo usan la maqueta ?ui=lealtad y la
// verificación contra el Sheet. Los datos reales viven en octubre.local.json, que NO se commitea
// (el repo es público); sin ese archivo la maqueta muestra un aviso.

import {
  PILARES, catCalls, catStrikes, catUfc, segmentoUfc, catMystery, catComms, catSocial, catPerformance,
  resolverCat, categoriaFinal, categoriaFinalSheet, grupoLanding, type Cat, type Pilar, type Tipo, type GrupoLanding, type PruebaMs
} from "../../domain/lealtad";

export type Extracto = {
  mes: string;
  /** [kam, tipo, partner, ciudad, perf, calls, ufc, ms, comms, social, CF] */
  unidades: [string, Tipo, string, string, string, string, string, string, string, string, string][];
  perf: Record<string, (number | string | null)[]>;
  calls: Record<string, (number | string | null)[]>;
  strikes: Record<string, [number | null, string]>;
  ufc: Record<string, [number | null, number | null, string, number | null]>;
  ms: Record<string, (number | string | null)[]>;
  comms: Record<string, { cat: string; c: [string, number | null][] }>;
  social: Record<string, [number | null, string, string | null]>;
  res: Record<string, [number, number, number, string]>;
};

export type CeldaPilar = { cat: Cat | null; manual: boolean; sheet: Cat | null; detalle: string };

export type UnidadLealtad = {
  id: string; kam: string; tipo: Tipo; partner: string; ciudad: string;
  pilares: Record<Pilar, CeldaPilar>;
  final: Cat | null; finalSheet: Cat; cfSheet: Cat | null; grupo: GrupoLanding;
  insumos: { ad: number | null; llamadas: number[] | null; strikes: number | null; ms: PruebaMs[]; comms: number | null; nota: string | null };
};

const toCat = (s: unknown): Cat | null => {
  const v = String(s ?? "").trim().toLowerCase();
  return v === "oro" || v === "plata" || v === "bronce" ? v : null;
};
const num = (v: unknown): number | null => (typeof v === "number" ? v : null);
const clave = (s: string) => s.trim().toLowerCase();
const porNombre = <T>(obj: Record<string, T>) => {
  const m = new Map<string, T>();
  for (const [k, v] of Object.entries(obj)) m.set(clave(k), v);
  return (nombre: string) => m.get(clave(nombre));
};
const n0 = (v: number) => Math.round(v).toLocaleString("es-PE");
const pct = (v: number) => (v * 100).toFixed(1) + "%";

export function construirUnidades(x: Extracto): UnidadLealtad[] {
  const msDe = porNombre(x.ms), commsDe = porNombre(x.comms), socialDe = porNombre(x.social);
  return x.unidades.map(([kam, tipo, partner, ciudad, sPerf, sCalls, sUfc, sMs, sComms, sSocial, sCf]) => {
    const id = partner + ciudad;
    const sheet: Record<Pilar, Cat | null> = {
      performance: toCat(sPerf), calls: toCat(sCalls), ufc: toCat(sUfc), ms: toCat(sMs), comms: toCat(sComms), social: toCat(sSocial)
    };
    const celdas = {} as Record<Pilar, CeldaPilar>;
    const poner = (p: Pilar, calc: Cat | null, detalle: string) => {
      // Lo que el Sheet tiene tipeado sin insumos para calcular se toma como categoría manual del KAM.
      const r = resolverCat(calc, calc == null ? sheet[p] : null);
      celdas[p] = { cat: r.cat, manual: r.manual, sheet: sheet[p], detalle };
    };

    // Performance: en octubre las metas están vacías y la categoría se tipeó.
    const pf = x.perf[id] || [];
    const perf = catPerformance([
      { meta: num(pf[0]), real: num(pf[1]) }, { meta: num(pf[2]), real: num(pf[3]) }, { meta: num(pf[4]), real: num(pf[5]) }
    ], tipo);
    poner("performance", perf?.cat ?? null, perf ? `${perf.cumplidas} de 3 metas` : "Metas sin cargar en el Sheet");

    // Calls (agregadores) / Strikes (Fleet)
    let llamadas: number[] | null = null, strikes: number | null = null, nota: string | null = null, ad: number | null = null;
    if (tipo === "fleet") {
      strikes = num(x.strikes[id]?.[0]);
      const c = catStrikes(strikes);
      poner("calls", c, strikes == null ? "Sin registro de strikes" : `${strikes} strikes`);
    } else {
      const c = x.calls[id] || [];
      ad = num(c[0]);
      nota = (c[7] as string) || (c[6] as string) || null;
      const ln = num(c[1]), cn = num(c[2]), lr = num(c[3]), cr = num(c[4]);
      const r = catCalls({ ad: ad || 0, llamadasNuevos: ln, convNuevos: cn, llamadasReact: lr, convReact: cr }); // con el mínimo por tipo del PDF (Manuel recalculó octubre el 2-dic-2026)
      if (r) llamadas = [ln || 0, cn || 0, lr || 0, cr || 0];
      poner("calls", r?.cat ?? null, r ? `${n0(r.efectivas)} llamadas · nuevos ${pct(r.pctNuevos)} · reactivados ${pct(r.pctReact)}` : (c[6] as string) || "Sin reporte");
    }

    // UFC: en octubre solo hay la categoría tipeada.
    const u = x.ufc[id];
    const uc = u ? catUfc(num(u[1]), num(u[0]), segmentoUfc(tipo, ciudad)) : null;
    poner("ufc", uc?.cat ?? null, uc ? `${pct(uc.pct)} en Comfort+` : "Conteo UFC sin cargar");

    // Mystery Shopper (por partner)
    const m = msDe(partner);
    const pruebas: PruebaMs[] = m ? [0, 1, 2].map(i => ({ minutos: (m[i * 2] as number | string | null) ?? null, calidad: num(m[i * 2 + 1]) })) : [];
    const mc = catMystery(pruebas);
    poner("ms", mc?.cat ?? null, mc ? `Promedio ${mc.promedio.toFixed(0)} pts` : "Sin pruebas");

    // Comms (por partner, suma de ciudades)
    const co = commsDe(partner);
    const cc = co ? catComms(co.c.map(([, v]) => v), tipo) : null;
    poner("comms", cc?.cat ?? null, cc ? `${n0(cc.total)} comunicaciones (todas sus ciudades)` : "Sin conteo");

    // Social Media: en octubre solo hay la categoría tipeada.
    const so = socialDe(partner);
    const sc = so ? catSocial([num(so[0])], tipo) : null;
    poner("social", sc?.cat ?? null, sc ? `Score ${sc.score}` : "Score sin cargar");

    const cats = Object.fromEntries(PILARES.map(p => [p, celdas[p].cat])) as Record<Pilar, Cat | null>;
    return {
      id, kam, tipo, partner, ciudad, pilares: celdas,
      final: categoriaFinal(cats), finalSheet: categoriaFinalSheet(cats), cfSheet: toCat(sCf), grupo: grupoLanding(cats),
      insumos: { ad, llamadas, strikes, ms: pruebas, comms: cc?.total ?? null, nota }
    };
  });
}
