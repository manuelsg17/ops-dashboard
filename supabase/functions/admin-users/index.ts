// admin-users — Edge Function para administrar usuarios (Track C1).
//
// POR QUÉ EXISTE: crear/invitar usuarios y cambiar su rol (app_metadata.role)
// requiere la Admin API de Supabase, que necesita la service_role key. Esa key
// da acceso TOTAL saltándose RLS, así que JAMÁS puede vivir en el frontend
// (que es público). Acá vive del lado del servidor, en las env vars de la
// función, y el cliente solo puede pedir acciones acotadas.
//
// Lo que NO pasa por acá: los grants de user_permissions y el mapeo
// partner_users se escriben con PostgREST normal desde el cliente — ya están
// protegidos por RLS admin-only y auditados por trigger. Acá solo lo que
// obliga la Admin API.
//
// ── SEGURIDAD ───────────────────────────────────────────────────────────────
// verify_jwt=true (config de la plataforma) SOLO garantiza que el JWT es
// válido — CUALQUIER usuario autenticado (un viewer, un partner externo)
// pasaría ese filtro. Por eso el chequeo real de rol admin va ACÁ ADENTRO,
// validando el token del llamante con la anon key ANTES de tocar el cliente
// service_role. Ese orden es el punto: primero verificar, después privilegiar.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const ROLES_VALIDOS = ["admin", "kam", "viewer", "partner", "hub"];

// GitHub Pages se retiró (24-sep-2026): su dominio ya no está permitido (2-oct-2026).
const ALLOWED_ORIGINS = [
  "https://ops-dashboard-opsteam1.vercel.app",
  "http://localhost:8765",
  "http://127.0.0.1:8765",
  "http://localhost:4173",
  "http://127.0.0.1:4173"
];

function getCorsHeaders(req: Request) {
  const origin = req.headers.get("origin") || "";
  const corsOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": corsOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
  };
}

function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...getCorsHeaders(req), "Content-Type": "application/json" }
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: getCorsHeaders(req) });

  const url     = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const svcKey  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // ── 1. Validar QUIÉN llama, con SU token (no con service_role) ────────────
  const authHeader = req.headers.get("Authorization") ?? "";
  const asCaller = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } }
  });
  const { data: { user }, error: authErr } = await asCaller.auth.getUser();
  if (authErr || !user) return json(req, { error: "No autenticado." }, 401);

  const callerRole = (user.app_metadata as Record<string, unknown> | null)?.role;
  if (callerRole !== "admin") {
    return json(req, { error: "Requiere rol admin." }, 403);
  }

  // ── 2. Recién ahora, cliente privileged ─────────────────────────────────
  const admin = createClient(url, svcKey, { auth: { persistSession: false } });

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch (_) { /* sin body */ }
  const action = String(body.action || "");

  try {
    // ── LISTAR usuarios (lo único de auth.users que el cliente no puede leer)
    if (action === "list") {
      const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (error) throw error;
      const users = (data?.users || []).map(u => ({
        id:    u.id,
        email: u.email,
        // Sin rol = null (2-oct-2026). Antes se mostraba como "viewer" y una
        // cuenta registrada sola (sin acceso real) pasaba por interna.
        role:  (u.app_metadata as Record<string, unknown> | null)?.role ?? null,
        // KAM vinculado (app_metadata.kam). Siempre presente (null si no hay):
        // el cliente usa la PRESENCIA de la clave para saber que esta versión
        // de la función ya soporta `setKam`.
        kam:   ((u.app_metadata as Record<string, unknown> | null)?.kam as string | undefined) ?? null,
        lastSignInAt: u.last_sign_in_at,
        createdAt:    u.created_at
      }));
      return json(req, { users });
    }

    // ── INVITAR usuario nuevo + fijarle rol ──────────────────────────────────
    if (action === "invite") {
      const email = String(body.email || "").trim().toLowerCase();
      const role  = String(body.role || "viewer");
      if (!email)                     return json(req, { error: "Falta email." }, 400);
      if (!ROLES_VALIDOS.includes(role)) return json(req, { error: `Rol inválido: ${role}` }, 400);

      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
        data: {}
      });
      if (error) throw error;
      const newId = data?.user?.id;
      if (newId) {
        const { error: upErr } = await admin.auth.admin.updateUserById(newId, {
          app_metadata: { role }
        });
        if (upErr) throw upErr;
      }
      return json(req, { ok: true, userId: newId, email, role });
    }

    // ── CAMBIAR el rol de un usuario existente ───────────────────────────────
    if (action === "setRole") {
      const userId = String(body.userId || "");
      const role   = String(body.role || "");
      if (!userId)                       return json(req, { error: "Falta userId." }, 400);
      if (!ROLES_VALIDOS.includes(role)) return json(req, { error: `Rol inválido: ${role}` }, 400);
      // Guard anti-lockout: no permitir que un admin se quite a SÍ MISMO el rol
      // admin (se quedaría sin poder volver a entrar a administrar).
      if (userId === user.id && role !== "admin") {
        return json(req, { error: "No puedes quitarte tu propio rol admin." }, 400);
      }
      const { error } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { role }
      });
      if (error) throw error;
      return json(req, { ok: true, userId, role });
    }

    // ── FIJAR / QUITAR el KAM vinculado (app_metadata.kam) ──────────────────
    // La Calculadora lo usa para preseleccionar la cartera (STATE.myKam). Mismo
    // camino que setRole: updateUserById hace MERGE de app_metadata (no pisa
    // `role`). kam = null o "" lo QUITA (GoTrue borra la clave con null). Como
    // el rol, se hornea en el JWT: aplica cuando la persona vuelve a entrar.
    if (action === "setKam") {
      const userId = String(body.userId || "");
      if (!userId) return json(req, { error: "Falta userId." }, 400);
      const raw = body.kam;
      if (raw != null && typeof raw !== "string") return json(req, { error: "KAM inválido." }, 400);
      const kam = raw == null ? "" : raw.trim();
      if (kam.length > 60) return json(req, { error: "KAM inválido: máximo 60 caracteres." }, 400);
      const { error } = await admin.auth.admin.updateUserById(userId, {
        app_metadata: { kam: kam || null }
      });
      if (error) throw error;
      return json(req, { ok: true, userId, kam: kam || null });
    }

    // ── ELIMINAR usuario (irreversible) ─────────────────────────────────────
    // Borra la cuenta de auth.users. Los mapeos de partner_users y los grants de
    // user_permissions se van solos por ON DELETE CASCADE. El audit_log NO se
    // toca: guarda `user_email` desnormalizado justamente para que la historia
    // de "quién cambió qué" sobreviva a la baja de la cuenta.
    if (action === "deleteUser") {
      const userId = String(body.userId || "");
      if (!userId) return json(req, { error: "Falta userId." }, 400);

      // Guard 1 — anti-lockout personal: nadie se borra a sí mismo. Es el error
      // más fácil de cometer y el único sin vuelta atrás desde la propia UI.
      if (userId === user.id) {
        return json(req, { error: "No puedes eliminar tu propia cuenta." }, 400);
      }

      // Guard 2 — anti-lockout del proyecto: no dejar el sistema sin ningún
      // admin. Sin esto, borrar al último admin deja la administración de
      // usuarios inaccesible desde la app y hay que ir a arreglarlo por SQL.
      const { data: target, error: getErr } = await admin.auth.admin.getUserById(userId);
      if (getErr) throw getErr;
      const targetRole = (target?.user?.app_metadata as Record<string, unknown> | null)?.role;
      if (targetRole === "admin") {
        const { data: all, error: listErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
        if (listErr) throw listErr;
        const admins = (all?.users || []).filter(
          u => (u.app_metadata as Record<string, unknown> | null)?.role === "admin"
        );
        if (admins.length <= 1) {
          return json(req, { error: "Es el último administrador: no se puede eliminar." }, 400);
        }
      }

      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) throw error;
      return json(req, { ok: true, userId, email: target?.user?.email ?? null });
    }

    // ── FORZAR logout (el rol se hornea en el JWT: sin re-login no aplica) ───
    if (action === "signOut") {
      const userId = String(body.userId || "");
      if (!userId) return json(req, { error: "Falta userId." }, 400);
      const { error } = await admin.auth.admin.signOut(userId, "global");
      if (error) throw error;
      return json(req, { ok: true });
    }

    return json(req, { error: `Acción desconocida: ${action}` }, 400);
  } catch (e) {
    // Mensaje acotado: no filtrar internals de Supabase al cliente.
    return json(req, { error: (e as Error).message || "Error interno." }, 500);
  }
});
