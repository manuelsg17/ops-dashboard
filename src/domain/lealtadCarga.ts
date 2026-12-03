// domain/lealtadCarga.ts — Carga MANUAL de insumos del programa de lealtad (1ª etapa):
// UFC, Comms y el puntaje de IA de redes sociales, pegados desde Excel/Sheets o subidos como CSV.
// PURO: sin STATE, DOM ni red. La vista (src/lealtadCarga.ts) muestra la revisión y guarda.
//
// Reglas:
//  - El partner se identifica por CLID o por nombre. El nombre se cruza contra las cuentas del mes
//    (y los alias del KAM); un nombre ambiguo o desconocido es un error de esa línea, nunca se adivina.
//  - UFC es por partner + ciudad: si el partner opera en una sola ciudad la columna Ciudad es opcional.
//  - Comms es un total del mes por partner. Redes: una fila por red, puntaje de 0 a 100.
//  - Una línea con error no se guarda; las demás sí (la vista lo dice antes de guardar).

import { normNombre } from "./lealtadIngesta";

export type TipoCarga = "ufc" | "comms" | "social";
export type Cuenta = { clid: string; partner: string; ciudad: string };
/** Mensaje traducible: clave i18n + parámetros (igual que Detalle en lealtadUnidad). */
export type Msg = { k: string; p?: Record<string, string | number> };

export type FilaCarga = {
  linea: number; clid: string; partner: string; ciudad: string | null;
  valor: number; red?: string; url?: string | null; comentario?: string | null;
};
export type ResultadoCarga = { filas: FilaCarga[]; errores: { linea: number; msg: Msg }[]; faltaColumna: Msg | null };

// ── Tabla pegada o CSV → filas de texto ────────────────────────────────────────────────────────
/** Detecta el separador (tab de Excel/Sheets, ";" o ","), respeta comillas y descarta líneas vacías. */
export function parseTabla(texto: string): string[][] {
  const limpio = String(texto ?? "").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const primera = limpio.split("\n").find(l => l.trim()) || "";
  const sep = primera.includes("\t") ? "\t" : (primera.split(";").length > primera.split(",").length ? ";" : ",");
  const filas: string[][] = [];
  let fila: string[] = [], celda = "", comillas = false;
  for (let i = 0; i < limpio.length; i++) {
    const c = limpio[i];
    if (comillas) {
      if (c === '"' && limpio[i + 1] === '"') { celda += '"'; i++; }
      else if (c === '"') comillas = false;
      else celda += c;
    } else if (c === '"' && celda === "") comillas = true;
    else if (c === sep) { fila.push(celda.trim()); celda = ""; }
    else if (c === "\n") { fila.push(celda.trim()); filas.push(fila); fila = []; celda = ""; }
    else celda += c;
  }
  fila.push(celda.trim()); filas.push(fila);
  return filas.filter(f => f.some(c => c !== ""));
}

/** "1,234" / "1.234" / "72,5" / "45%" → número (null si no es número). */
export function numero(v: string): number | null {
  let s = String(v ?? "").trim().replace(/%$/, "").replace(/\s/g, "");
  if (!s) return null;
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) s = s.replace(/[.,]/g, "");   // separador de miles
  else s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// ── Columnas por nombre (en español o inglés, sin importar mayúsculas ni tildes) ──────────────
const COLS = {
  clid: ["clid"],
  partner: ["partner", "nombre", "partner name", "flota", "park"],
  ciudad: ["ciudad", "city"],
  ufc: ["ufc", "autos ufc", "total ufc", "total_ufc"],
  comms: ["comunicaciones", "comms", "envios", "total"],
  red: ["red", "platform", "plataforma", "red social"],
  score: ["puntaje", "score", "ai score", "calificacion", "nota"],
  url: ["link", "url", "enlace", "social media link"],
  comentario: ["comentario", "comentario ia", "ai summary", "resumen"]
} as const;
const norm = (s: string) => normNombre(s).replace(/ /g, "");
function columna(cab: string[], nombres: readonly string[]): number {
  const ns = nombres.map(norm);
  const exacta = cab.findIndex(c => ns.includes(norm(c)));
  if (exacta >= 0) return exacta;
  return cab.findIndex(c => ns.some(n => n.length > 3 && norm(c).includes(n)));
}

/** Partner de una celda: CLID exacto de una cuenta del mes, o nombre (alias primero) con un solo CLID. */
export function resolverPartner(v: string, cuentas: Cuenta[], alias = new Map<string, string>()): { clid: string } | { error: Msg } {
  const s = String(v ?? "").trim();
  if (!s) return { error: { k: "lea.cg.err.sinPartner" } };
  if (cuentas.some(c => c.clid === s)) return { clid: s };
  const k = normNombre(s);
  const a = alias.get(k);
  if (a && cuentas.some(c => c.clid === a)) return { clid: a };
  const hits = [...new Set(cuentas.filter(c => normNombre(c.partner) === k).map(c => c.clid))];
  if (hits.length === 1) return { clid: hits[0] };
  return { error: hits.length > 1 ? { k: "lea.cg.err.ambiguo", p: { v: s } } : { k: "lea.cg.err.noExiste", p: { v: s } } };
}

/** Revisa la tabla pegada para un tipo de carga y devuelve lo que se guardaría y los errores por línea. */
export function prepararCarga(tipo: TipoCarga, texto: string, cuentas: Cuenta[], alias = new Map<string, string>()): ResultadoCarga {
  const t = parseTabla(texto);
  const res: ResultadoCarga = { filas: [], errores: [], faltaColumna: null };
  if (t.length < 2) { res.faltaColumna = { k: "lea.cg.err.vacio" }; return res; }
  const cab = t[0];
  const iClid = columna(cab, COLS.clid), iPartner = columna(cab, COLS.partner), iCiudad = columna(cab, COLS.ciudad);
  const iValor = columna(cab, tipo === "ufc" ? COLS.ufc : tipo === "comms" ? COLS.comms : COLS.score);
  const iRed = columna(cab, COLS.red), iUrl = columna(cab, COLS.url), iCom = columna(cab, COLS.comentario);
  if (iClid < 0 && iPartner < 0) { res.faltaColumna = { k: "lea.cg.err.colPartner" }; return res; }
  if (iValor < 0) { res.faltaColumna = { k: "lea.cg.err.colValor", p: { c: tipo === "ufc" ? "UFC" : tipo === "comms" ? "Comunicaciones" : "Puntaje" } }; return res; }
  if (tipo === "social" && iRed < 0) { res.faltaColumna = { k: "lea.cg.err.colValor", p: { c: "Red" } }; return res; }

  const vistos = new Set<string>();
  t.slice(1).forEach((f, i) => {
    const linea = i + 2;
    const err = (msg: Msg) => res.errores.push({ linea, msg });
    const idCelda = (iClid >= 0 && f[iClid]) ? f[iClid] : (iPartner >= 0 ? f[iPartner] : "");
    const r = resolverPartner(idCelda, cuentas, alias);
    if ("error" in r) return err(r.error);
    const propias = cuentas.filter(c => c.clid === r.clid);
    const partner = propias[0].partner;
    const valor = numero(f[iValor] ?? "");
    if (valor == null) return err({ k: "lea.cg.err.valor", p: { v: f[iValor] ?? "" } });
    if (valor < 0) return err({ k: "lea.cg.err.negativo" });

    if (tipo === "ufc") {
      if (!Number.isInteger(valor)) return err({ k: "lea.cg.err.entero" });
      const cTxt = iCiudad >= 0 ? (f[iCiudad] || "").trim() : "";
      let ciudad: string | null;
      if (cTxt) {
        ciudad = propias.find(c => normNombre(c.ciudad) === normNombre(cTxt))?.ciudad ?? null;
        if (!ciudad) return err({ k: "lea.cg.err.ciudad", p: { p: partner, c: cTxt } });
      } else if (propias.length === 1) ciudad = propias[0].ciudad;
      else return err({ k: "lea.cg.err.faltaCiudad", p: { p: partner } });
      const k = `${r.clid}|${ciudad}`;
      if (vistos.has(k)) return err({ k: "lea.cg.err.repetida" });
      vistos.add(k);
      res.filas.push({ linea, clid: r.clid, partner, ciudad, valor });
    } else if (tipo === "comms") {
      if (!Number.isInteger(valor)) return err({ k: "lea.cg.err.entero" });
      if (vistos.has(r.clid)) return err({ k: "lea.cg.err.repetida" });
      vistos.add(r.clid);
      res.filas.push({ linea, clid: r.clid, partner, ciudad: null, valor });
    } else {
      if (valor > 100) return err({ k: "lea.cg.err.score" });
      const red = (f[iRed] || "").trim().toLowerCase();
      if (!red) return err({ k: "lea.cg.err.sinRed" });
      const k = `${r.clid}|${red}`;
      if (vistos.has(k)) return err({ k: "lea.cg.err.repetida" });
      vistos.add(k);
      const url = iUrl >= 0 && /^https?:\/\//i.test(f[iUrl] || "") ? f[iUrl].trim() : null;
      res.filas.push({ linea, clid: r.clid, partner, ciudad: null, valor, red, url,
        comentario: iCom >= 0 && f[iCom] ? f[iCom].slice(0, 2000) : null });
    }
  });
  return res;
}
