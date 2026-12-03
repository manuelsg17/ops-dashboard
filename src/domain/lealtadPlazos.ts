// domain/lealtadPlazos.ts — Plazos del programa de lealtad y estado de envío de los partners.
// PURO: sin STATE, DOM ni red.
//
// Reglas (Manuel, 3-dic-2026):
//  - Todo es de corte mensual (llamadas, comunicaciones, UFC): se evalúa el mes M.
//  - El partner envía sus reportes (llamadas y comunicaciones) hasta el DÍA 5 del mes M+1.
//  - El DÍA 15 de M+1 es el plazo interno de Yango para juntar todo y presentar el resultado.
//  - El plazo del partner no bloquea el envío: solo marca a quién le falta (sin enviar o parcial).

import { mesMas } from "./lealtadUnidad";

export const DIA_PARTNER = 5;
export const DIA_INTERNO = 15;

const iso = (mes: string, dia: number) => `${mes.slice(0, 8)}${String(dia).padStart(2, "0")}`;

/** Fechas límite (YYYY-MM-DD) para el mes evaluado `mes` (YYYY-MM-01). */
export function plazos(mes: string): { partner: string; interno: string } {
  const sig = mesMas(mes, 1);
  return { partner: iso(sig, DIA_PARTNER), interno: iso(sig, DIA_INTERNO) };
}

/** Días calendario desde `hoy` hasta `fecha` (0 = es hoy; negativo = ya pasó). Usa la fecha local. */
export function diasHasta(fecha: string, hoy = new Date()): number {
  const [y, m, d] = fecha.split("-").map(Number);
  const a = Date.UTC(y, m - 1, d);
  const b = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  return Math.round((a - b) / 86400000);
}

export type EstadoReporte = "borrador" | "enviado" | "corregir" | "validado" | null | undefined;
/** Enviado = el partner lo mandó (aunque el KAM aún no lo valide). Corregir vuelve a contar como pendiente. */
export const enviado = (e: EstadoReporte) => e === "enviado" || e === "validado";

export type Falta = { tipo: "llamadas"; ciudad: string } | { tipo: "comms" };
export type EnvioPartner = { clid: string; estado: "completo" | "parcial" | "sin"; faltan: Falta[]; total: number };

/**
 * Estado de envío por partner (clid). Lo que el partner debe mandar:
 *  - un reporte de llamadas por cada cuenta agregador (partner + ciudad);
 *  - un reporte de comunicaciones por partner (vale para todas sus ciudades).
 * Una carga manual del KAM (`commsManual`) cuenta como enviada.
 */
export function estadoEnvio(
  unidades: { clid: string; ciudad: string; tipo: "agregador" | "fleet"; llamadas?: EstadoReporte }[],
  comms: { clid: string; estado: EstadoReporte; manual?: boolean }[]
): EnvioPartner[] {
  const porClid = new Map<string, typeof unidades>();
  for (const u of unidades) (porClid.get(u.clid) || porClid.set(u.clid, []).get(u.clid)!).push(u);
  const out: EnvioPartner[] = [];
  for (const [clid, us] of porClid) {
    const faltan: Falta[] = [];
    let total = 0;
    for (const u of us.filter(x => x.tipo === "agregador").sort((a, b) => a.ciudad.localeCompare(b.ciudad))) {
      total++;
      if (!enviado(u.llamadas)) faltan.push({ tipo: "llamadas", ciudad: u.ciudad });
    }
    total++;
    const c = comms.find(x => x.clid === clid);
    if (!(c && (c.manual || enviado(c.estado)))) faltan.push({ tipo: "comms" });
    out.push({ clid, faltan, total, estado: faltan.length === 0 ? "completo" : faltan.length === total ? "sin" : "parcial" });
  }
  return out;
}
