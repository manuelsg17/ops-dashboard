import { describe, it, expect } from "vitest";
import { parseTabla, numero, resolverPartner, prepararCarga, type Cuenta } from "./lealtadCarga";

const cuentas: Cuenta[] = [
  { clid: "100", partner: "ANDINA MOVILIDAD", ciudad: "LIMA" },
  { clid: "100", partner: "ANDINA MOVILIDAD", ciudad: "AREQUIPA" },
  { clid: "200", partner: "Ruta Sur S.A.C.", ciudad: "LIMA" },
  { clid: "300", partner: "Duplicado", ciudad: "LIMA" },
  { clid: "301", partner: "Duplicado", ciudad: "TRUJILLO" }
];

describe("parseTabla", () => {
  it("lee lo pegado desde Excel (tabs) y CSV con comillas y ;", () => {
    expect(parseTabla("CLID\tUFC\n100\t20\n\n")).toEqual([["CLID", "UFC"], ["100", "20"]]);
    expect(parseTabla('Partner;Comentario\r\n"Ruta; Sur";"dijo ""hola"""')).toEqual([["Partner", "Comentario"], ["Ruta; Sur", 'dijo "hola"']]);
    expect(parseTabla("﻿a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("numero", () => {
  it("acepta miles, decimales con coma y %", () => {
    expect(numero("1,234")).toBe(1234);
    expect(numero("1.234")).toBe(1234);
    expect(numero("72,5")).toBe(72.5);
    expect(numero("45%")).toBe(45);
    expect(numero("abc")).toBeNull();
    expect(numero("")).toBeNull();
  });
});

describe("resolverPartner", () => {
  it("CLID exacto, nombre normalizado, alias y errores", () => {
    expect(resolverPartner("200", cuentas)).toEqual({ clid: "200" });
    expect(resolverPartner("ruta sur", cuentas)).toEqual({ clid: "200" });
    expect(resolverPartner("Duplicado", cuentas)).toMatchObject({ error: { k: "lea.cg.err.ambiguo" } });
    expect(resolverPartner("Duplicado", cuentas, new Map([["duplicado", "301"]]))).toEqual({ clid: "301" });
    expect(resolverPartner("Nadie", cuentas)).toMatchObject({ error: { k: "lea.cg.err.noExiste" } });
  });
});

describe("prepararCarga", () => {
  it("UFC: exige ciudad solo si el partner opera en varias", () => {
    const r = prepararCarga("ufc", "Partner\tCiudad\tAutos UFC\nANDINA MOVILIDAD\tlima\t40\nANDINA MOVILIDAD\t\t5\nRuta Sur\t\t12\nRuta Sur\t\t3,5", cuentas);
    expect(r.filas.map(f => [f.clid, f.ciudad, f.valor])).toEqual([["100", "LIMA", 40], ["200", "LIMA", 12]]);
    expect(r.errores.map(e => [e.linea, e.msg.k])).toEqual([[3, "lea.cg.err.faltaCiudad"], [5, "lea.cg.err.entero"]]);
  });
  it("Comms: un total por partner, sin repetidos", () => {
    const r = prepararCarga("comms", "CLID,Comunicaciones\n100,120\n100,30\n200,-1", cuentas);
    expect(r.filas).toHaveLength(1);
    expect(r.errores.map(e => e.msg.k)).toEqual(["lea.cg.err.repetida", "lea.cg.err.negativo"]);
  });
  it("Redes: una fila por red, puntaje 0-100, link opcional", () => {
    const r = prepararCarga("social", "Partner\tRed\tPuntaje\tLink\tComentario IA\nRuta Sur\tInstagram\t72\thttps://ig.com/rs\tBien\nRuta Sur\tTikTok\t120\t\t\nANDINA MOVILIDAD\t\t50\t\t", cuentas);
    expect(r.filas).toEqual([{ linea: 2, clid: "200", partner: "Ruta Sur S.A.C.", ciudad: null, valor: 72, red: "instagram", url: "https://ig.com/rs", comentario: "Bien" }]);
    expect(r.errores.map(e => e.msg.k)).toEqual(["lea.cg.err.score", "lea.cg.err.sinRed"]);
  });
  it("Avisa si falta la columna del partner o del valor", () => {
    expect(prepararCarga("ufc", "Ciudad\tUFC\nLIMA\t3", cuentas).faltaColumna?.k).toBe("lea.cg.err.colPartner");
    expect(prepararCarga("comms", "CLID\tNada\n100\t3", cuentas).faltaColumna?.k).toBe("lea.cg.err.colValor");
    expect(prepararCarga("comms", "", cuentas).faltaColumna?.k).toBe("lea.cg.err.vacio");
  });
});
