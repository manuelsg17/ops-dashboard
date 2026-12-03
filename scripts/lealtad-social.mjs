#!/usr/bin/env node
// scripts/lealtad-social.mjs — Lleva el puntaje IA de redes sociales (DataLens) al programa de lealtad.
//
// Lee el chart "AI SCORING CHART" (ijnu0d20bicq3) con TU token de DataLens y hace POST a la Edge
// Function lealtad-ingesta (tipo "social"). La función cruza nombres → CLID y hace UPSERT en
// lealtad_redes. El scoring es una foto sin historia: correrlo una vez al mes (tarea programada).
//
//   node scripts/lealtad-social.mjs                 # mes anterior al de hoy (el que se evalúa)
//   node scripts/lealtad-social.mjs --mes 2026-11   # un mes concreto
//   node scripts/lealtad-social.mjs --dry-run       # valida y cruza, no escribe
//
// Variables de entorno (nunca se imprimen):
//   DATALENS_TOKEN        OAuth de DataLens de quien corre la tarea.
//   LEALTAD_INGEST_TOKEN  el mismo secreto de la función; si falta, se lee de ~/.ops_dashboard_lealtad.env.

import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CHART = "ijnu0d20bicq3";
const URL_FN = "https://oqakoinyzvdgqilxwjjv.supabase.co/functions/v1/lealtad-ingesta";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const iMes = args.indexOf("--mes");
let mes = iMes >= 0 ? args[iMes + 1] : null;
if (!mes) {
  const d = new Date();
  d.setDate(1); d.setMonth(d.getMonth() - 1);
  mes = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
if (!/^\d{4}-\d{2}$/.test(mes)) { console.error("--mes debe ser YYYY-MM"); process.exit(2); }

let ingest = process.env.LEALTAD_INGEST_TOKEN;
const archivo = join(homedir(), ".ops_dashboard_lealtad.env");
if (!ingest && existsSync(archivo)) {
  ingest = readFileSync(archivo, "utf8").match(/^LEALTAD_INGEST_TOKEN=(.+)$/m)?.[1]?.trim();
}
const dl = process.env.DATALENS_TOKEN;
if (!dl) { console.error("Falta DATALENS_TOKEN."); process.exit(2); }
if (!ingest) { console.error(`Falta LEALTAD_INGEST_TOKEN (ni en el entorno ni en ${archivo}).`); process.exit(2); }

// 1. Chart → filas {columna: valor}
const r = await fetch("https://charts.yandex-team.ru/api/run", {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `OAuth ${dl}` },
  body: JSON.stringify({ id: CHART })
});
if (!r.ok) { console.error(`DataLens respondió ${r.status}.`); process.exit(1); }
const data = (await r.json())?.data;
if (!data?.head || !data?.rows) { console.error("El chart no devolvió una tabla (¿cambió su tipo?)."); process.exit(1); }
const nombres = data.head.map(h => h.name || h.title || h.id);
const filas = data.rows.map(row => Object.fromEntries(row.cells.map((c, i) => [nombres[i], c.value])))
  .filter(f => String(f.Country ?? "").trim().toLowerCase() === "peru");
if (!filas.length) { console.error("El chart no trae filas de Perú."); process.exit(1); }

// 2. POST a la función
const p = await fetch(URL_FN, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${ingest}` },
  body: JSON.stringify({ tipo: "social", mes, filas, dry_run: dryRun, source: "scripts/lealtad-social.mjs" })
});
const res = await p.json().catch(() => ({}));
if (!p.ok) { console.error(`lealtad-ingesta respondió ${p.status}: ${res.error ?? ""}`); process.exit(1); }
const sin = res.sin_cruzar ?? [];
console.log(`Mes ${res.mes} · ${res.dry_run ? "prueba en seco" : "guardado"} · filas de Perú ${filas.length} · escritas ${res.escritas}`);
if (res.avisos?.length) console.log(`Avisos: ${res.avisos.join(" | ")}`);
if (sin.length) console.log(`Sin cruzar (${sin.length}; cargar como alias en Programa de lealtad → Redes sin cruzar): ${sin.slice(0, 30).join(", ")}${sin.length > 30 ? "…" : ""}`);
