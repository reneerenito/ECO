// Lee las plantillas versión 1 directamente del archivo de migración, para que las pruebas unitarias
// usen los textos reales sin conectarse a la base de datos.
import { CatalogoPlantillas, type FilaPlantilla } from "../../plantillas.ts";

const MIGRACION = new URL(
  "../../../../migrations/20261210000400_auditoria_plantillas_datos.sql",
  import.meta.url,
);

export async function filasDeMigracion(): Promise<FilaPlantilla[]> {
  const sql = await Deno.readTextFile(MIGRACION);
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
