// lealtad-ingesta — Carga automática de los insumos del programa de lealtad (plan §5).
//
// Quien llama es una tarea programada (no un usuario), igual que ingest-taxiparks: consulta la
// fuente con SUS credenciales (DataLens para Social Media, YT para Comms y UFC) y hace POST acá
// con las filas en JSON. Esta función solo valida y hace UPSERT con service_role.
//
//   POST { "tipo": "social" | "comunicaciones" | "ufc", "mes": "2026-11", "filas": [...],
//          "dry_run": false, "source": "texto libre" }
//
// Defensas (mismo modelo de amenaza que ingest-taxiparks, ver su encabezado):
//   - Bearer LEALTAD_INGEST_TOKEN con comparación de tiempo constante; sin token configurado → 500.
//   - Tope de tamaño ANTES de leer el cuerpo y tope de filas.
//   - Solo UPSERT en tablas lealtad_*; nunca borra. Un mes cerrado no se toca.
//   - La lógica de parseo/cruce es la MISMA que testea el repo: lealtadIngesta.ts es una copia
//     generada de src/domain/lealtadIngesta.ts (`npm run sync:ingest`; el CI falla si difieren).
//   - Todo intento autenticado queda en ingest_log (scale = "lealtad_<tipo>").

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { parseSocial, resolverClid, validarComms, validarUfc, mesISO, normNombre } from "./lealtadIngesta.ts";

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_FILAS = 50000;
const TABLA: Record<string, string> = { social: "lealtad_redes", comunicaciones: "lealtad_comunicaciones", ufc: "lealtad_ufc" };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function tokenValido(recibido: string, esperado: string): boolean {
  if (recibido.length !== esperado.length) return false;
  let dif = 0;
  for (let i = 0; i < recibido.length; i++) dif |= recibido.charCodeAt(i) ^ esperado.charCodeAt(i);
  return dif === 0;
}

Deno.serve(async (req: Request) => {
  const t0 = Date.now();
  if (req.method !== "POST") return json({ error: "Solo POST." }, 405);

  const esperado = Deno.env.get("LEALTAD_INGEST_TOKEN");
  if (!esperado) return json({ error: "LEALTAD_INGEST_TOKEN no configurado en la función." }, 500);
  const auth = req.headers.get("Authorization") ?? "";
  const recibido = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  // Sin bitácora en el 401: si no, cualquiera podría llenar ingest_log sin autenticarse.
  if (!recibido || !tokenValido(recibido, esperado)) return json({ error: "No autorizado." }, 401);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let tipo = "?", origen = "";
  const bitacora = async (status: string, extra: Record<string, unknown> = {}) => {
    try {
      await admin.from("ingest_log").insert({ scale: `lealtad_${tipo}`, tabla: TABLA[tipo] ?? "?", status, formato: "json", origen, duracion_ms: Date.now() - t0, ...extra });
    } catch (_) { /* la bitácora nunca tumba la ingesta */ }
  };

  const largo = Number(req.headers.get("content-length") || 0);
  if (largo > MAX_BYTES) return json({ error: `Cuerpo demasiado grande: ${largo} bytes. Máximo ${MAX_BYTES}.` }, 413);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch (_) { return json({ error: "Cuerpo JSON inválido." }, 400); }

  tipo = String(body.tipo || "");
  origen = String(body.source || "").slice(0, 120);
  if (!TABLA[tipo]) return json({ error: "tipo inválido: usa social | comunicaciones | ufc." }, 400);
  const filas = Array.isArray(body.filas) ? body.filas as Record<string, unknown>[] : null;
  if (!filas || !filas.length) { await bitacora("rechazado", { error: "Sin filas" }); return json({ error: "Falta `filas`." }, 400); }
  if (filas.length > MAX_FILAS) { await bitacora("rechazado", { error: `${filas.length} filas` }); return json({ error: `Demasiadas filas (${filas.length}).` }, 413); }
  const dryRun = body.dry_run === true;

  const mes = mesISO(body.mes);
  if (tipo !== "comunicaciones") {
    if (!mes) { await bitacora("rechazado", { error: "mes inválido" }); return json({ error: "Falta `mes` (YYYY-MM)." }, 400); }
    const { data: cerrado } = await admin.from("lealtad_cierre").select("cerrado_at").eq("mes", mes).not("cerrado_at", "is", null).maybeSingle();
    if (cerrado) { await bitacora("rechazado", { error: `mes ${mes} cerrado` }); return json({ error: `El mes ${mes} ya está cerrado: no se modifica.` }, 409); }
  }

  try {
    let registros: Record<string, unknown>[] = [], onConflict = "", avisos: string[] = [], extra: Record<string, unknown> = {};

    if (tipo === "social") {
      const { filas: redes, descartadas } = parseSocial(filas, String(body.pais || "Peru"));
      const [{ data: alias }, { data: partners }] = await Promise.all([
        admin.from("lealtad_alias").select("nombre_norm, clid").eq("fuente", "social"),
        admin.from("partners").select("clid, partner")
      ]);
      const mapa = new Map((alias || []).map(a => [a.nombre_norm as string, a.clid as string]));
      const porClave = new Map<string, Record<string, unknown>>();
      const sinCruzar = new Set<string>();
      for (const r of redes) {
        const clid = resolverClid(r.nombre, mapa, (partners || []) as { clid: string; partner: string }[]);
        if (!clid) { sinCruzar.add(r.nombre); continue; }
        const k = `${clid}|${r.red}`, previo = porClave.get(k);
        // Dos filas de la misma red para el mismo partner: se queda la de mayor score.
        if (previo && Number(previo.score ?? -1) >= Number(r.score ?? -1)) continue;
        porClave.set(k, { mes, clid, red: r.red, url: r.url, score: r.score, comentario_ia: r.comentario, nombre_fuente: r.nombre });
      }
      registros = [...porClave.values()];
      onConflict = "mes,clid,red";
      if (descartadas) avisos.push(`${descartadas} filas sin nombre o red`);
      extra = { sin_cruzar: [...sinCruzar].sort(), sin_cruzar_norm: [...sinCruzar].map(normNombre) };
      if (sinCruzar.size) avisos.push(`${sinCruzar.size} nombres sin cruzar con un CLID: cárgalos como alias en Lealtad`);
    } else if (tipo === "comunicaciones") {
      const { filas: c, invalidas } = validarComms(filas);
      registros = c; onConflict = "db_id,id_envio";
      if (invalidas) avisos.push(`${invalidas} filas sin db_id, id o fecha`);
    } else {
      const { filas: u, invalidas } = validarUfc(filas);
      registros = u.map(x => ({ ...x, mes, fuente: "auto" })); onConflict = "mes,clid,ciudad";
      if (invalidas) avisos.push(`${invalidas} filas inválidas`);
    }

    if (!dryRun && registros.length) {
      for (let i = 0; i < registros.length; i += 1000) {
        const { error } = await admin.from(TABLA[tipo]).upsert(registros.slice(i, i + 1000), { onConflict });
        if (error) throw new Error(error.message);
      }
    }
    await bitacora(dryRun ? "dry_run" : "ok", { filas_recibidas: filas.length, filas_escritas: dryRun ? 0 : registros.length, avisos, periodos: mes ? [mes] : null });
    return json({ ok: true, dry_run: dryRun, tipo, mes, recibidas: filas.length, escritas: dryRun ? 0 : registros.length, avisos, ...extra });
  } catch (e) {
    await bitacora("error", { error: (e as Error).message, filas_recibidas: filas.length });
    return json({ error: `No se pudo cargar: ${(e as Error).message}` }, 500);
  }
});
