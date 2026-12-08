// Lee las plantillas versión 1 directamente del archivo de migración, para que las pruebas unitarias
// usen los textos reales sin conectarse a la base de datos.
import { CatalogoPlantillas, type FilaPlantilla } from "../../plantillas.ts";

// Todas las migraciones de plantillas, en orden: el catalogo se queda con la version activa mas alta.
const MIGRACIONES = [
  "20261210000400_auditoria_plantillas_datos.sql",
  "20261210000800_auditoria_plantillas_anclaje_v2.sql",
].map((n) => new URL(`../../../../migrations/${n}`, import.meta.url));

export async function filasDeMigracion(): Promise<FilaPlantilla[]> {
  let sql = "";
  for (let i = 0; i < MIGRACIONES.length; i++) sql += "\n" + await Deno.readTextFile(MIGRACIONES[i]);
  const patron = /\('([a-z0-9_.]+)', '([a-z]{2})', (\d+), \$t\$([\s\S]*?)\$t\$\)/g;
  const filas: FilaPlantilla[] = [];
  let m = patron.exec(sql);
  while (m !== null) {
    filas.push({ clave: m[1], idioma: m[2], version: Number(m[3]), texto: m[4] });
    m = patron.exec(sql);
  }
  if (filas.length === 0) throw new Error("no se encontraron plantillas en la migracion");
  return filas;
}

export async function catalogoDeMigracion(): Promise<CatalogoPlantillas> {
  return new CatalogoPlantillas(await filasDeMigracion());
}
