import { describe, it, expect } from "vitest";
import {
  catPerformance, catCalls, catStrikes, catUfc, segmentoUfc, puntosTiempo, catMystery, catComms, catSocial,
  resolverCat, categoriaFinal, categoriaFinalSheet, resultadoPartner, grupoLanding, tramoCalls, type Cat, type Pilar
} from "./lealtad";

const todos = (c: Cat): Record<Pilar, Cat> => ({ performance: c, calls: c, ufc: c, ms: c, comms: c, social: c });

describe("Performance", () => {
  it("agregadores cumplen con 95%; 3 = Oro, 2 = Plata, 0–1 = Bronce", () => {
    const m = (meta: number, real: number) => ({ meta, real });
    expect(catPerformance([m(100, 95), m(100, 96), m(100, 99)], "agregador")!.cat).toBe("oro");
    expect(catPerformance([m(100, 95), m(100, 94), m(100, 99)], "agregador")!.cat).toBe("plata");
    expect(catPerformance([m(100, 94), m(100, 50), m(100, 99)], "agregador")!.cat).toBe("bronce");
  });
  it("Fleet cumple recién al 100%", () => {
    expect(catPerformance([{ meta: 0.9, real: 0.89 }, { meta: 130, real: 131 }, { meta: 0.7, real: 0.7 }], "fleet")!.cumplidas).toBe(2);
  });
  it("sin metas cargadas no hay categoría calculada", () => {
    expect(catPerformance([{ meta: null, real: 10 }, { meta: 0, real: 5 }], "agregador")).toBeNull();
  });
});

describe("Calls", () => {
  it("el mínimo de llamadas depende del tamaño y pide además una conversión", () => {
    // Lizzo Lima oct-2026: 4.026 AD, 3.632 llamadas, 25% de conversión de nuevos → Oro
    expect(catCalls({ ad: 4026, llamadasNuevos: 1288, convNuevos: 322, llamadasReact: 2344, convReact: 228 })!.cat).toBe("oro");
    // Súper Móvil: 1.350 llamadas pero 17% / 14% → Plata
    expect(catCalls({ ad: 2606, llamadasNuevos: 650, convNuevos: 113, llamadasReact: 700, convReact: 97 })!.cat).toBe("plata");
    // Company VIP: 446 AD y 22 llamadas, por debajo de 62 → Bronce (el Sheet lo anotó "real Bronce")
    expect(catCalls({ ad: 446, llamadasNuevos: 3, convNuevos: 3, llamadasReact: 19, convReact: 18 })!.cat).toBe("bronce");
  });
  it("sin reporte = pendiente, no Bronce silencioso", () => {
    expect(catCalls({ ad: 981, llamadasNuevos: null, convNuevos: null, llamadasReact: null, convReact: null })).toBeNull();
  });
});

describe("Strikes, UFC, Comms y Social", () => {
  it("strikes: 0 Oro, hasta 2 Plata", () => {
    expect([0, 1, 2, 3].map(catStrikes)).toEqual(["oro", "plata", "plata", "bronce"]);
  });
  it("UFC usa umbrales por segmento y conductores activos como base", () => {
    expect(segmentoUfc("agregador", "Lima")).toBe("lima_agregador");
    expect(segmentoUfc("agregador", "Trujillo")).toBe("provincia_agregador");
    expect(catUfc(40, 100, "lima_agregador")!.cat).toBe("oro");
    expect(catUfc(25, 100, "provincia_agregador")!.cat).toBe("oro");
    expect(catUfc(50, 100, "fleet")!.cat).toBe("plata");
    expect(catUfc(5, 0, "fleet")).toBeNull();
  });
  it("Comms suma las ciudades del partner", () => {
    expect(catComms([93, 78], "agregador")!).toEqual({ total: 171, cat: "oro" });
    expect(catComms([11, 70], "agregador")!.cat).toBe("plata");
    expect(catComms([53], "fleet")!.cat).toBe("plata");
  });
  it("Social toma la red con mayor score", () => {
    expect(catSocial([40, 80, null], "agregador")!).toEqual({ score: 80, cat: "oro" });
    expect(catSocial([null], "agregador")).toBeNull();
  });
});

describe("Mystery Shopper", () => {
  it("puntos por tiempo de respuesta", () => {
    expect([0, 5, 6, 15, 16, 30, 31, 59, 60].map(puntosTiempo)).toEqual([50, 50, 35, 35, 25, 25, 10, 10, 0]);
    expect(puntosTiempo("no respondió")).toBe(0);
  });
  it("promedio de las 3 pruebas (Lizzo oct-2026: 85, 90, 70 → Plata)", () => {
    const r = catMystery([{ minutos: 7, calidad: 50 }, { minutos: 1, calidad: 40 }, { minutos: 24, calidad: 45 }])!;
    expect(r.promedio).toBeCloseTo(81.67, 1);
    expect(r.cat).toBe("plata");
  });
  it("sin ninguna prueba hecha = Bronce", () => {
    expect(catMystery([{ minutos: null, calidad: null }, { minutos: null, calidad: null }, { minutos: null, calidad: null }])!.cat).toBe("bronce");
  });
});

describe("Categoría final (regla del programa)", () => {
  it("todo Oro = Oro", () => expect(categoriaFinal(todos("oro"))).toBe("oro"));
  it("una sola Plata en un pilar permitido sigue siendo Oro (el Sheet daba Plata)", () => {
    const c = { ...todos("oro"), comms: "plata" as Cat };
    expect(categoriaFinal(c)).toBe("oro");
    expect(categoriaFinalSheet(c)).toBe("plata");
  });
  it("la Plata en Performance o Mystery Shopper quita el Oro", () => {
    expect(categoriaFinal({ ...todos("oro"), performance: "plata" })).toBe("plata");
    expect(categoriaFinal({ ...todos("oro"), ms: "plata" })).toBe("plata");
  });
  it("dos Platas = Plata; un Bronce = Plata; dos Bronces = Bronce", () => {
    expect(categoriaFinal({ ...todos("oro"), comms: "plata", social: "plata" })).toBe("plata");
    expect(categoriaFinal({ ...todos("oro"), social: "bronce" })).toBe("plata");
    expect(categoriaFinal({ ...todos("oro"), social: "bronce", calls: "bronce" })).toBe("bronce");
  });
  it("falta un pilar: sin resultado, salvo que ya tenga 2 Bronces", () => {
    expect(categoriaFinal({ ...todos("oro"), ufc: null })).toBeNull();
    expect(categoriaFinal({ ...todos("oro"), ufc: null, ms: "bronce", comms: "bronce" })).toBe("bronce");
  });
  it("la categoría manual del KAM manda", () => {
    expect(resolverCat("bronce", "oro")).toEqual({ cat: "oro", manual: true });
    expect(resolverCat("plata", null)).toEqual({ cat: "plata", manual: false });
  });
});

describe("Resultado por partner y grupos de landing list", () => {
  it("replica la columna RESULTADO del Sheet", () => {
    expect(resultadoPartner(["oro", "oro", "oro"])).toBe("oro");
    expect(resultadoPartner(["plata", "plata", "oro"])).toBe("plata");
    expect(resultadoPartner(["bronce"])).toBe("bronce");
    expect(resultadoPartner(["oro", "bronce"])).toBe("bronce");
    expect(resultadoPartner(["oro", "plata", "bronce"])).toBe("revisar");
  });
  it("agrupa por mezcla de categorías", () => {
    expect(grupoLanding(todos("oro"))).toBe("todo_oro");
    expect(grupoLanding({ ...todos("oro"), ms: "plata" })).toBe("una_plata");
    expect(grupoLanding({ ...todos("oro"), ms: "plata", comms: "plata" })).toBe("dos_platas");
    expect(grupoLanding({ ...todos("oro"), calls: "bronce" })).toBe("un_bronce");
    expect(grupoLanding({ ...todos("plata"), calls: "bronce", ufc: "bronce" })).toBe("dos_mas_bronces");
    expect(grupoLanding({ ...todos("oro"), social: null })).toBe("incompleto");
  });
});

describe("Calls: mínimo de llamadas efectivas por tipo (PDF sep-2026)", () => {
  it("un % alto con pocas llamadas de ese tipo no cuenta", () => {
    // 2212 AD → tramo >1000: Oro 500 efectivas, mínimo 150 por tipo. 110 nuevos (66%) no llega al mínimo.
    const l = { ad: 2212, llamadasNuevos: 110, convNuevos: 73, llamadasReact: 436, convReact: 26 };
    expect(catCalls(l)!.cat).toBe("bronce");
    expect(catCalls(l)!.cuentaNuevos).toBe(false);
    expect(catCalls(l, false)!.cat).toBe("oro"); // regla anterior (octubre)
  });
  it("con el mínimo cumplido el % sí cuenta", () => {
    expect(catCalls({ ad: 300, llamadasNuevos: 38, convNuevos: 10, llamadasReact: 90, convReact: 0 })!.cat).toBe("oro");
    expect(catCalls({ ad: 300, llamadasNuevos: 37, convNuevos: 10, llamadasReact: 91, convReact: 0 })!.cat).toBe("bronce");
  });
  it("el mínimo depende del tramo de conductores activos", () => {
    expect(tramoCalls(1001).minPorTipo).toBe(150);
    expect(tramoCalls(600).minPorTipo).toBe(75);
    expect(tramoCalls(100).minPorTipo).toBe(38);
  });
});
