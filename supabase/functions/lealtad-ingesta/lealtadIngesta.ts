// ⚠️ ARCHIVO GENERADO — NO EDITAR ACA.
// Copia exacta de src/domain/lealtadIngesta.ts, sincronizada por scripts/sync-ingest-parser.mjs.
// Editá el original y corré `npm run sync:ingest`. El CI falla si difieren.
// Ingesta automática del programa de lealtad (plan, §5): Social Media, Comms y UFC.
// Pura y sin dependencias: la usan los tests y, copiada por `npm run sync:ingest`, la Edge
// Function `lealtad-ingesta` (una Edge Function no puede importar de src/).
//
// - Social Media: filas del chart "AI SCORING CHART" (DataLens ijnu0d20bicq3, dashboard
//   efjr2jjq3jluz). No trae CLID: el partner se cruza por NOMBRE normalizado, primero contra
//   los alias que cargó el KAM y después contra `partners.partner`. El chart envuelve el score en
//   IFNULL(..., 0): un 0 es "sin score", no un puntaje real (nadie con posts saca 0).
// - Comms: una fila por envío de Fleetroom (fleet_communications.mailings): db_id, id, fecha.
// - UFC: autos en Comfort / Comfort+ / Premier (= clase `Ultima` en Perú) por clid + ciudad del mes, SIN
//   contar dos veces: las clases son anidadas (ver ufcDeClases).

export type FilaRed = { nombre: string; red: string; url: string | null; score: number | null; comentario: string | null };
export type FilaComm = { db_id: string; id_envio: string; fecha: string; titulo: string | null; destinatarios: number | null; vistas: number | null };
export type FilaUfc = { clid: string; ciudad: string; total_ufc: number };

/** Nombre comparable: sin tildes, minúsculas, sin signos ni palabras de razón social. */
export function normNombre(s: unknown): string {
  return String(s ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(s a c|sac|s a|sa|eirl|srl|e i r l|peru|yango)\b/g, " ")
    .replace(/\s+/g, " ").trim();
}

const clave = (fila: Record<string, unknown>, ...busca: string[]) =>
  Object.keys(fila).find(k => busca.every(b => k.toLowerCase().includes(b.toLowerCase())));

/** Filas del chart (objetos por columna, como las devuelve la API de datos) → una por red. */
export function parseSocial(filas: Record<string, unknown>[], pais = "Peru"): { filas: FilaRed[]; descartadas: number } {
  const out: FilaRed[] = [];
  let descartadas = 0;
  for (const f of filas) {
    const kPais = clave(f, "country");
    if (kPais && normNombre(f[kPais]) !== normNombre(pais)) continue;
    const kNombre = clave(f, "partner name"), kRed = clave(f, "platform"), kScore = clave(f, "ai score");
    const kResumen = clave(f, "ai summary");
    // La columna combinada URL([Partner name], [Social media link]) también contiene "social media link".
    const kLink = Object.keys(f).find(k => /social media link/i.test(k) && !/partner name/i.test(k));
    let nombre = kNombre ? f[kNombre] : null, url: unknown = kLink ? f[kLink] : null;
    // URL([Partner name], [Social media link]) llega como JSON: {"url": "...", "content": {"content": "Nombre"}}.
    if (typeof nombre === "string" && nombre.trim().startsWith("{")) {
      try { const o = JSON.parse(nombre); url = url || o.url; nombre = o.content?.content ?? o.content ?? null; } catch { /* queda como texto */ }
    } else if (nombre && typeof nombre === "object") {
      const o = nombre as { url?: string; content?: { content?: string } | string };
      url = url || o.url; nombre = typeof o.content === "object" ? o.content?.content : o.content;
    }
    const red = kRed ? String(f[kRed] ?? "").trim() : "";
    const n = typeof nombre === "string" ? nombre.trim() : "";
    if (!n || !red) { descartadas++; continue; }
    const s = kScore ? Number(f[kScore]) : NaN;
    out.push({
      nombre: n, red: red.toLowerCase(),
      url: typeof url === "string" && /^https?:\/\//.test(url) ? url : null,
      score: Number.isFinite(s) && s > 0 && s <= 100 ? s : null,
      comentario: kResumen && f[kResumen] ? String(f[kResumen]).slice(0, 2000) : null
    });
  }
  return { filas: out, descartadas };
}

/** clid de un nombre del scoring: alias del KAM primero; si no, un único partner con ese nombre. */
export function resolverClid(nombre: string, alias: Map<string, string>, partners: { clid: string; partner: string }[]): string | null {
  const k = normNombre(nombre);
  if (!k) return null;
  const a = alias.get(k);
  if (a) return a;
  const hits = [...new Set(partners.filter(p => normNombre(p.partner) === k).map(p => p.clid))];
  return hits.length === 1 ? hits[0] : null;   // ambiguo o sin match: lo resuelve el KAM con un alias
}

const iso = /^\d{4}-\d{2}-\d{2}/;
export function validarComms(filas: Record<string, unknown>[]): { filas: FilaComm[]; invalidas: number } {
  const out: FilaComm[] = []; let invalidas = 0;
  const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))));
  for (const f of filas) {
    const db_id = String(f.db_id ?? f.park_id ?? "").trim(), id_envio = String(f.id_envio ?? f.id ?? "").trim();
    const fecha = String(f.fecha ?? f.sent_at ?? "").slice(0, 10);
    if (!db_id || !id_envio || !iso.test(fecha)) { invalidas++; continue; }
    out.push({ db_id, id_envio, fecha, titulo: f.titulo ? String(f.titulo).slice(0, 300) : null, destinatarios: num(f.destinatarios ?? f.sent_to_number), vistas: num(f.vistas ?? f.read_by_number) });
  }
  return { filas: out, invalidas };
}

export function validarUfc(filas: Record<string, unknown>[]): { filas: FilaUfc[]; invalidas: number } {
  const out: FilaUfc[] = []; let invalidas = 0;
  for (const f of filas) {
    const clid = String(f.clid ?? "").trim(), ciudad = String(f.ciudad ?? f.city ?? "").trim(), t = Number(f.total_ufc);
    if (!clid || !ciudad || !Number.isInteger(t) || t < 0) { invalidas++; continue; }
    out.push({ clid, ciudad, total_ufc: t });
  }
  return { filas: out, invalidas };
}

/**
 * PROPUESTA, pendiente de la revisión interna de Manuel (3-dic-2026): no se usa todavía.
 * Autos UFC de una cuenta a partir del conteo por clase del reporte (una llamada por clase).
 * Las clases son ANIDADAS: un auto Ultima también trabaja Comfort+ y Comfort, y uno Comfort+ también
 * Comfort, así que el conteo de Comfort ya incluye a los otros dos. Sumar las tres contaría un mismo
 * auto hasta 3 veces (oct-2026, Perú: suma 22.800 contra 14.313 autos Comfort).
 * Por sub-flota (db_id) se toma el MAYOR de los tres conteos (casi siempre Comfort; cubre los pocos
 * casos en que el reporte trae más Comfort+ o Ultima que Comfort) y se suman las sub-flotas.
 */
export function ufcDeClases(filas: { clid: string; ciudad: string; db_id: string; clase: string; autos: number | null }[]): FilaUfc[] {
  const porSub = new Map<string, { clid: string; ciudad: string; max: number }>();
  for (const f of filas) {
    if (!/^(comfort|comfort\+|ultima|premier)$/i.test(f.clase.trim())) continue;
    const k = `${f.clid}|${f.ciudad}|${f.db_id}`, n = Math.max(0, Math.round(Number(f.autos) || 0));
    const v = porSub.get(k);
    if (!v) porSub.set(k, { clid: f.clid, ciudad: f.ciudad, max: n }); else v.max = Math.max(v.max, n);
  }
  const porCuenta = new Map<string, FilaUfc>();
  for (const v of porSub.values()) {
    const k = `${v.clid}|${v.ciudad}`, c = porCuenta.get(k);
    if (c) c.total_ufc += v.max; else porCuenta.set(k, { clid: v.clid, ciudad: v.ciudad, total_ufc: v.max });
  }
  return [...porCuenta.values()];
}

/** "2026-11" o "2026-11-01" → "2026-11-01"; null si no es un mes válido. */
export function mesISO(v: unknown): string | null {
  const m = String(v ?? "").match(/^(\d{4})-(\d{2})(?:-01)?$/);
  return m && +m[2] >= 1 && +m[2] <= 12 ? `${m[1]}-${m[2]}-01` : null;
}
