import { describe, it, expect } from "vitest";
import { normNombre, parseSocial, resolverClid, validarComms, validarUfc, mesISO, ufcDeClases } from "./lealtadIngesta";

describe("Social Media desde el chart de DataLens", () => {
  const fila = (pais: string, nombre: string, red: string, score: number) => ({
    Platform: red, Country: pais,
    "URL([Partner name], [Social media link])": JSON.stringify({ type: "url", url: `https://www.tiktok.com/@${nombre}`, content: { type: "text", content: nombre } }),
    "IFNULL([AI SCORE (GPT 4.1)], 0)": score,
    "AI Summary (GPT 4.1)": "Cinco posts recientes"
  });
  it("lee nombre y URL del JSON de la celda y filtra por país", () => {
    const r = parseSocial([fila("Peru", "Transpotaxi", "Tiktok", 89), fila("Nepal", "Iconic Ride", "Tiktok", 89)]);
    expect(r.filas).toEqual([{ nombre: "Transpotaxi", red: "tiktok", url: "https://www.tiktok.com/@Transpotaxi", score: 89, comentario: "Cinco posts recientes" }]);
  });
  it("un 0 del IFNULL es sin score, no un puntaje", () => {
    expect(parseSocial([fila("Peru", "Lizzo", "Instagram", 0)]).filas[0].score).toBeNull();
  });
  it("cruza por alias primero y no adivina si el nombre es ambiguo", () => {
    const partners = [{ clid: "1", partner: "PRIME TAXI S.A.C." }, { clid: "2", partner: "Flota Pe" }, { clid: "3", partner: "Flota PE" }];
    expect(normNombre("PRIME TAXI S.A.C.")).toBe("prime taxi");
    expect(resolverClid("Prime Taxi", new Map(), partners)).toBe("1");
    expect(resolverClid("Flota PE", new Map(), partners)).toBeNull();           // dos CLIDs con ese nombre
    expect(resolverClid("Flota PE", new Map([["flota", "2"]]), partners)).toBeNull();
    expect(resolverClid("Flota PE", new Map([[normNombre("Flota PE"), "2"]]), partners)).toBe("2");
  });
});

describe("Comms y UFC", () => {
  it("acepta las columnas de la tabla de mailings y descarta filas sin clave", () => {
    const r = validarComms([{ park_id: "abc", id: "m1", sent_at: "2026-11-03T10:00:00Z", sent_to_number: 120, read_by_number: 80 }, { park_id: "", id: "m2", sent_at: "2026-11-03" }]);
    expect(r).toEqual({ filas: [{ db_id: "abc", id_envio: "m1", fecha: "2026-11-03", titulo: null, destinatarios: 120, vistas: 80 }], invalidas: 1 });
  });
  it("UFC exige entero no negativo", () => {
    expect(validarUfc([{ clid: "1", ciudad: "Lima", total_ufc: 40 }, { clid: "1", ciudad: "Lima", total_ufc: -1 }, { clid: "1", ciudad: "Lima", total_ufc: 2.5 }]).invalidas).toBe(2);
  });
  it("mes en formato YYYY-MM o primer día", () => {
    expect([mesISO("2026-11"), mesISO("2026-11-01"), mesISO("2026-13"), mesISO("2026-11-15")]).toEqual(["2026-11-01", "2026-11-01", null, null]);
  });
});

describe("ufcDeClases", () => {
  it("no suma clases anidadas: toma el mayor conteo por sub-flota y suma sub-flotas", () => {
    const f = (db_id: string, clase: string, autos: number, ciudad = "Lima") => ({ clid: "C1", ciudad, db_id, clase, autos });
    expect(ufcDeClases([
      f("a", "Comfort", 100), f("a", "Comfort+", 40), f("a", "Ultima", 10),
      f("b", "Comfort", 2), f("b", "Comfort+", 3), f("b", "Ultima", 0),   // el reporte trae más Comfort+ que Comfort
      f("c", "Econom", 500),                                               // no es UFC
      f("d", "Comfort", 7, "Arequipa")
    ])).toEqual([{ clid: "C1", ciudad: "Lima", total_ufc: 103 }, { clid: "C1", ciudad: "Arequipa", total_ufc: 7 }]);
  });
});
