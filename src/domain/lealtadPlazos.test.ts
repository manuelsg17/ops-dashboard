import { describe, it, expect } from "vitest";
import { plazos, diasHasta, estadoEnvio } from "./lealtadPlazos";

describe("plazos", () => {
  it("partner hasta el 5 y cierre interno el 15 del mes siguiente, también en diciembre", () => {
    expect(plazos("2026-11-01")).toEqual({ partner: "2026-12-05", interno: "2026-12-15" });
    expect(plazos("2026-12-01")).toEqual({ partner: "2027-01-05", interno: "2027-01-15" });
  });
  it("días hasta la fecha: hoy = 0, pasado negativo", () => {
    const hoy = new Date(2026, 11, 3, 18, 30);
    expect(diasHasta("2026-12-05", hoy)).toBe(2);
    expect(diasHasta("2026-12-03", hoy)).toBe(0);
    expect(diasHasta("2026-12-01", hoy)).toBe(-2);
  });
});

describe("estadoEnvio", () => {
  const us = [
    { clid: "A", ciudad: "LIMA", tipo: "agregador" as const, llamadas: "enviado" as const },
    { clid: "A", ciudad: "AREQUIPA", tipo: "agregador" as const, llamadas: "borrador" as const },
    { clid: "B", ciudad: "LIMA", tipo: "fleet" as const },
    { clid: "C", ciudad: "LIMA", tipo: "agregador" as const, llamadas: "validado" as const }
  ];
  it("parcial, sin enviar y completo; Fleet solo debe comunicaciones", () => {
    const r = estadoEnvio(us, [{ clid: "A", estado: "enviado" }, { clid: "C", estado: "corregir" }]);
    const de = (c: string) => r.find(x => x.clid === c)!;
    expect(de("A")).toMatchObject({ estado: "parcial", total: 3, faltan: [{ tipo: "llamadas", ciudad: "AREQUIPA" }] });
    expect(de("B")).toMatchObject({ estado: "sin", total: 1, faltan: [{ tipo: "comms" }] });
    expect(de("C")).toMatchObject({ estado: "parcial", faltan: [{ tipo: "comms" }] });   // devuelto para corregir = pendiente
  });
  it("la carga manual del KAM cuenta como enviada", () => {
    const r = estadoEnvio([us[2]], [{ clid: "B", estado: "validado", manual: true }]);
    expect(r[0].estado).toBe("completo");
  });
});
