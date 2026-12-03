// Copia src/domain/taxiparks.ts dentro de la Edge Function ingest-taxiparks.
//
// POR QUE HACE FALTA: una Edge Function se despliega con SU bundle, no puede
// importar de src/. Sin esta copia habria que reescribir el parser del lado del
// servidor — dos versiones del mapeo de 50 measures que tarde o temprano
// divergen, que es exactamente lo que este proyecto viene evitando.
//
//   npm run sync:ingest        genera la copia
//   npm run sync:ingest -- --check   falla si estan desincronizadas (lo usa el CI)
import { readFileSync, writeFileSync } from "node:fs";

// Pares origen → copia dentro de cada Edge Function.
const PARES = [
  ["src/domain/taxiparks.ts", "supabase/functions/ingest-taxiparks/taxiparks.ts"],
  ["src/domain/lealtadIngesta.ts", "supabase/functions/lealtad-ingesta/lealtadIngesta.ts"]
];
const aviso = (origen) =>
`// ⚠️ ARCHIVO GENERADO — NO EDITAR ACA.
// Copia exacta de ${origen}, sincronizada por scripts/sync-ingest-parser.mjs.
// Editá el original y corré \`npm run sync:ingest\`. El CI falla si difieren.
`;

let malos = 0;
for (const [ORIGEN, DESTINO] of PARES) {
  const contenido = aviso(ORIGEN) + readFileSync(ORIGEN, "utf8");
  if (process.argv.includes("--check")) {
    let actual = "";
    try { actual = readFileSync(DESTINO, "utf8"); } catch { /* no existe */ }
    if (actual !== contenido) {
      console.error(`\n✗ ${DESTINO} esta desincronizado con ${ORIGEN}.\n  Corré: npm run sync:ingest\n`);
      malos++;
    } else console.log(`✓ ${DESTINO} sincronizado con ${ORIGEN}`);
  } else {
    writeFileSync(DESTINO, contenido);
    console.log(`✓ ${DESTINO} regenerado desde ${ORIGEN}`);
  }
}
if (malos) process.exit(1);
