import { describe, it, expect } from "vitest";
import {
  construirUnidadesReales, calcularPerformance, mesIso, mesMeta, mesMas, mesEvaluadoPorDefecto, idUnidad,
  type Insumos, type FilaUnidad, type FilaRend, type FilaMeta
} from "./lealtadUnidad";

const MES = "2026-11-01";
const unid = (p: Partial<FilaUnidad> = {}): FilaUnidad => ({ mes: MES, clid: "C1", ciudad: "LIMA", partner: "Partner Uno", tipo: "agregador", kam: "Ana", ad: 1200, ...p });
const vacio = (): Insumos => ({
  unidades: [unid()], llamadas: [], strikes: [], mystery: [], comunicaciones: [], parks: [], redes: [], ufc: [], manual: [], performance: new Map()
});
const llam = (estado: any, extra: any = {}) => ({
  mes: MES, clid: "C1", ciudad: "LIMA", llamadas_nuevos: 400, conv_nuevos: 120, llamadas_react: 200, conv_react: 10,
  drive_url: "https://drive.google.com/x", estado, nota_kam: null, ...extra
});
const ms3 = (min: number, cal: number) => [1, 2, 3].map(p => ({ clid: "C1", prueba: p, minutos: min, calidad: cal, nota: null }));

describe("meses", () => {
  it("convierte el mes a lo que guardan rendimiento_mensual y metas", () => {
    expect(mesIso(MES)).toBe("2026-11");
    expect(mesMeta(MES)).toEqual({ nombre: "NOVIEMBRE", anio: 2026 });
    expect(mesMas("2026-12-01", -1)).toBe("2026-11-01");
    expect(mesMas("2026-12-01", 1)).toBe("2027-01-01");
    expect(mesMas("2027-01-01", -1)).toBe("2026-12-01");
    expect(mesEvaluadoPorDefecto(new Date(2026, 11, 3))).toBe("2026-11-01");
    expect(mesEvaluadoPorDefecto(new Date(2027, 0, 5))).toBe("2026-12-01");
  });
});

describe("construirUnidadesReales", () => {
  it("un pilar sin insumo es null (falta insumo), nunca Bronce", () => {
    const [u] = construirUnidadesReales(vacio());
    for (const p of ["performance", "calls", "ufc", "ms", "comms", "social"] as const) expect(u.pilares[p].cat).toBeNull();
    expect(u.final).toBeNull();
    expect(u.grupo).toBe("incompleto");
  });

  it("Calls: solo cuenta el reporte validado; el enviado queda pendiente", () => {
    const enviado = vacio(); enviado.llamadas = [llam("enviado")];
    const [a] = construirUnidadesReales(enviado);
    expect(a.pilares.calls.cat).toBeNull();
    expect(a.pilares.calls.detalle.k).toBe("lea.det.callsPorValidar");

    const val = vacio(); val.llamadas = [llam("validado")];
    const [b] = construirUnidadesReales(val);
    // 600 llamadas ≥ 500 (tramo ≥1000 AD) y nuevos 30 % ≥ 25 % con 400 ≥ 150 efectivas → Oro
    expect(b.pilares.calls.cat).toBe("oro");
    expect(b.insumos.efectivas).toBe(600);
  });

  it("Calls: borrador y 'corregir' también quedan sin categoría", () => {
    for (const estado of ["borrador", "corregir"]) {
      const x = vacio(); x.llamadas = [llam(estado, { nota_kam: "faltan días" })];
      expect(construirUnidadesReales(x)[0].pilares.calls.cat).toBeNull();
    }
  });

  it("Fleet usa strikes en lugar de llamadas", () => {
    const x = vacio(); x.unidades = [unid({ tipo: "fleet" })]; x.strikes = [{ clid: "C1", ciudad: "LIMA", strikes: 2 }];
    const [u] = construirUnidadesReales(x);
    expect(u.pilares.calls.cat).toBe("plata");
    expect(u.insumos.strikes).toBe(2);
  });

  it("UFC = autos UFC / AD, con el segmento de la ciudad", () => {
    const x = vacio(); x.ufc = [{ clid: "C1", ciudad: "LIMA", total_ufc: 500 }]; // 500/1200 = 41.7 % ≥ 40 % Lima
    expect(construirUnidadesReales(x)[0].pilares.ufc.cat).toBe("oro");
    const y = vacio(); y.unidades = [unid({ ciudad: "TRUJILLO", ad: 1000 })]; y.ufc = [{ clid: "C1", ciudad: "TRUJILLO", total_ufc: 220 }]; // 22 % provincia → Plata
    expect(construirUnidadesReales(y)[0].pilares.ufc.cat).toBe("plata");
  });

  it("Mystery: necesita las 3 pruebas; el 'no respondió' vale 0", () => {
    const dos = vacio(); dos.mystery = ms3(3, 50).slice(0, 2);
    const [a] = construirUnidadesReales(dos);
    expect(a.pilares.ms.cat).toBeNull();
    expect(a.insumos.msHechas).toBe(2);

    const tres = vacio(); tres.mystery = ms3(3, 40);   // 50 + 40 = 90 ≥ 85
    expect(construirUnidadesReales(tres)[0].pilares.ms.cat).toBe("oro");

    const cero = vacio(); cero.mystery = ms3(3, 40).map(m => ({ ...m, respuestas: { cero: "No respondió" } }));
    expect(construirUnidadesReales(cero)[0].pilares.ms.cat).toBe("bronce");
  });

  it("Comms suma el mes de los parks que cuentan, por partner", () => {
    const x = vacio();
    x.parks = [
      { clid: "C1", db_id: "a", ciudad: "LIMA", cuenta_comms: true },
      { clid: "C1", db_id: "b", ciudad: "LIMA", cuenta_comms: true },
      { clid: "C1", db_id: "c", ciudad: "LIMA", cuenta_comms: false }
    ];
    x.comunicaciones = [...Array(60).fill({ db_id: "a" }), ...Array(55).fill({ db_id: "b" }), ...Array(99).fill({ db_id: "c" })];
    const [u] = construirUnidadesReales(x);
    expect(u.insumos.comms).toBe(115);            // 60 + 55; el park "c" no cuenta
    expect(u.pilares.comms.cat).toBe("oro");      // ≥ 110 agregador
  });

  it("Comms cargado a mano manda sobre el conteo de envíos", () => {
    const x = vacio();
    x.parks = [{ clid: "C1", db_id: "a", ciudad: "LIMA", cuenta_comms: true }];
    x.comunicaciones = Array(5).fill({ db_id: "a" });
    x.commsMes = [{ clid: "C1", total: 90 }];
    const [u] = construirUnidadesReales(x);
    expect(u.insumos.comms).toBe(90);
    expect(u.pilares.comms.cat).toBe("plata");    // 80 ≤ 90 < 110
  });

  it("Comms reportado por el partner: solo cuenta validado", () => {
    const x = vacio();
    x.parks = [{ clid: "C1", db_id: "a", ciudad: "LIMA", cuenta_comms: true }];
    x.comunicaciones = Array(120).fill({ db_id: "a" });
    x.commsMes = [{ clid: "C1", total: 90, estado: "enviado" }];
    let [u] = construirUnidadesReales(x);
    expect(u.pilares.comms.cat).toBeNull();       // en revisión: no cae al conteo de envíos
    expect(u.pilares.comms.detalle.k).toBe("lea.det.commsRevision");
    x.commsMes = [{ clid: "C1", total: 90, estado: "validado" }];
    [u] = construirUnidadesReales(x);
    expect(u.pilares.comms.cat).toBe("plata");
  });

  it("Comms: parks configurados sin envíos = 0 (Bronce); sin parks = falta insumo", () => {
    const x = vacio(); x.parks = [{ clid: "C1", db_id: "a", ciudad: "LIMA", cuenta_comms: true }];
    expect(construirUnidadesReales(x)[0].pilares.comms.cat).toBe("bronce");
    expect(construirUnidadesReales(vacio())[0].pilares.comms.cat).toBeNull();
  });

  it("Social toma el mayor score de las redes", () => {
    const x = vacio(); x.redes = [{ clid: "C1", red: "fb", score: 40 }, { clid: "C1", red: "ig", score: 80 }];
    const [u] = construirUnidadesReales(x);
    expect(u.pilares.social.cat).toBe("oro");
    expect(u.insumos.social).toBe(80);
  });

  it("la categoría manual manda sobre la calculada y sobre la falta de insumo", () => {
    const x = vacio(); x.llamadas = [llam("validado")]; x.manual = [
      { clid: "C1", ciudad: "LIMA", pilar: "calls", cat: "bronce", nota: "real: bronce" },
      { clid: "C1", ciudad: "LIMA", pilar: "performance", cat: "oro" }
    ];
    const [u] = construirUnidadesReales(x);
    expect(u.pilares.calls).toMatchObject({ cat: "bronce", calc: "oro", manual: true, notaManual: "real: bronce" });
    expect(u.pilares.performance).toMatchObject({ cat: "oro", calc: null, manual: true });
  });

  it("categoría final con la regla del programa: 6 pilares completos", () => {
    const x = vacio();
    x.performance = new Map([[idUnidad("C1", "LIMA"), { tipo: "agregador", partes: [], cumplidas: 3, cat: "oro", incompleta: false }]]);
    x.llamadas = [llam("validado")]; x.ufc = [{ clid: "C1", ciudad: "LIMA", total_ufc: 600 }]; x.mystery = ms3(3, 40);
    x.parks = [{ clid: "C1", db_id: "a", ciudad: "LIMA", cuenta_comms: true }]; x.comunicaciones = Array(120).fill({ db_id: "a" });
    x.redes = [{ clid: "C1", red: "ig", score: 90 }];
    const [u] = construirUnidadesReales(x);
    expect(u.final).toBe("oro");
    expect(u.grupo).toBe("todo_oro");
  });

  it("dos Bronce definen la final aunque falten pilares", () => {
    const x = vacio(); x.manual = [
      { clid: "C1", ciudad: "LIMA", pilar: "calls", cat: "bronce" }, { clid: "C1", ciudad: "LIMA", pilar: "ufc", cat: "bronce" }
    ];
    expect(construirUnidadesReales(x)[0].final).toBe("bronce");
  });
});

describe("calcularPerformance", () => {
  const rend = (extra: Partial<FilaRend> = {}): FilaRend => ({ clid: "C1", city: "LIMA", date: "2026-11", activeDrivers: 950, supplyHours: 48000, newPartner: 100, newService: 50, reactivated: 100, ...extra });
  const meta = (extra: Partial<FilaMeta> = {}): FilaMeta => ({ clid: "C1", city: "Lima", mes: "NOVIEMBRE", mYear: 2026, mA: 1000, mNR: 250, mH: 50000, ...extra });
  const u = { clid: "C1", ciudad: "LIMA", tipo: "agregador" as const };

  it("agregador: 95 % de cada meta (AD, SH y N+R combinados)", () => {
    // AD 950/1000 = 95 % ok · SH 48000/50000 = 96 % ok · N+R 250/250 = 100 % ok
    const p = calcularPerformance(u, MES, { comb: [rend()], fleet: [] }, [meta()]);
    expect(p).toMatchObject({ cumplidas: 3, cat: "oro", incompleta: false });
    expect(p!.partes.map(x => x.id)).toEqual(["ad", "sh", "nr"]);
  });

  it("una meta de 94.9 % no cumple; dos cumplidas = Plata", () => {
    const p = calcularPerformance(u, MES, { comb: [rend({ activeDrivers: 949 })] , fleet: [] }, [meta()]);
    expect(p).toMatchObject({ cumplidas: 2, cat: "plata" });
  });

  it("suma las filas del mes y descarta otros meses y ciudades", () => {
    const filas = [rend({ activeDrivers: 500 }), rend({ activeDrivers: 450 }), rend({ date: "2026-10", activeDrivers: 9999 }), rend({ city: "TRUJILLO", activeDrivers: 9999 })];
    const p = calcularPerformance(u, MES, { comb: filas, fleet: [] }, [meta()]);
    expect(p!.partes[0].real).toBe(950);
  });

  it("sin metas del mes, o con meta de otro año o mes → null", () => {
    expect(calcularPerformance(u, MES, { comb: [rend()], fleet: [] }, [])).toBeNull();
    expect(calcularPerformance(u, MES, { comb: [rend()], fleet: [] }, [meta({ mYear: 2025 })])).toBeNull();
    expect(calcularPerformance(u, MES, { comb: [rend()], fleet: [] }, [meta({ mes: "OCTUBRE" })])).toBeNull();
  });

  it("sin filas del mes en la escala mensual → null (el mes aún no está publicado)", () => {
    expect(calcularPerformance(u, MES, { comb: [rend({ date: "2026-10" })], fleet: [] }, [meta()])).toBeNull();
  });

  it("una meta en 0 cuenta como sin meta", () => {
    const p = calcularPerformance(u, MES, { comb: [rend()], fleet: [] }, [meta({ mH: 0, mNR: 0 })]);
    expect(p!.cumplidas).toBe(1);
  });

  it("Fleet: SH por auto y aceptación (≥ 100 %); con meta de utilización queda sin calcular", () => {
    const f = { clid: "C1", ciudad: "LIMA", tipo: "fleet" as const };
    const rows: FilaRend[] = [{ clid: "C1", city: "LIMA", date: "2026-11", internalFleetSh: 3000, ownedFleetActiveCars: 100, acceptanceRate: 0.66, trips: 1000 }];
    const sin = calcularPerformance(f, MES, { comb: [], fleet: rows }, [meta({ mSHcar: 30, mAcc: 65, mUtil: null })]);
    expect(sin!.partes[0]).toMatchObject({ id: "shCar", real: 30, cumple: true });
    expect(sin!.partes[1].real).toBeCloseTo(66);
    expect(sin!.cat).toBe("plata");            // 2 de 3 posibles... utilización sin meta no cumple
    const con = calcularPerformance(f, MES, { comb: [], fleet: rows }, [meta({ mSHcar: 30, mAcc: 65, mUtil: 85 })]);
    expect(con).toMatchObject({ incompleta: true, cat: null });
  });

  it("idUnidad normaliza la ciudad", () => {
    expect(idUnidad("C1", "Lima")).toBe(idUnidad("C1", " LIMA "));
  });
});
