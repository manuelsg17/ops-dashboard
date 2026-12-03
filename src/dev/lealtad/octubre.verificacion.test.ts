// Reproduce el RESUMEN_OCTUBRE del Park Monthly Tracker con el motor de lealtad.
// Usa octubre.local.json (datos reales, NO versionado). Sin ese archivo el test se salta.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { construirUnidades, type Extracto } from "./datos";
import { PILARES } from "../../domain/lealtad";

const ruta = fileURLToPath(new URL("./octubre.local.json", import.meta.url));
const hay = existsSync(ruta);

describe.skipIf(!hay)("Programa de lealtad: octubre 2026 contra el Sheet", () => {
  const x: Extracto = hay ? JSON.parse(readFileSync(ruta, "utf8")) : null;
  const us = hay ? construirUnidades(x) : [];

  it("la regla CF recalculada coincide con la columna CF del Sheet en todas las unidades", () => {
    // Con las categorías del Sheet como entrada; separa diferencias de pilar de diferencias de regla.
    const dif = us.filter(u => {
      const sheetCats = Object.fromEntries(PILARES.map(p => [p, u.pilares[p].sheet]));
      const p = { oro: 0, plata: 0, bronce: 0 } as Record<string, number>;
      for (const c of Object.values(sheetCats)) if (c) p[c]++;
      const cf = p.bronce >= 2 ? "bronce" : p.oro === 6 ? "oro" : "plata";
      return cf !== u.cfSheet;
    }).map(u => u.id);
    expect(dif).toEqual([]);
  });

  it("informe: pilares recalculados que difieren del Sheet y efecto de la regla del programa", () => {
    const pil: string[] = [];
    for (const u of us) for (const p of PILARES) {
      const c = u.pilares[p];
      if (!c.manual && c.cat !== c.sheet) pil.push(`${u.partner} ${u.ciudad} · ${p}: Sheet ${c.sheet} → motor ${c.cat} (${c.detalle})${u.insumos.nota ? ` [nota: ${u.insumos.nota}]` : ""}`);
    }
    const reg = us.filter(u => u.final !== u.cfSheet).map(u => `${u.partner} ${u.ciudad}: Sheet ${u.cfSheet} → programa ${u.final}`);
    console.log(`\nUnidades: ${us.length}\n\nPilares distintos (${pil.length}):\n${pil.join("\n")}\n\nCategoría final distinta (${reg.length}):\n${reg.join("\n")}\n`);
    expect(us.length).toBe(75);
  });
});
