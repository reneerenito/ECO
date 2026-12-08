// Unico punto de acceso a datos del informe (design §11 paso 3; R8.12). Toda consulta de datos de un
// titular lleva `creador_id = {creador}` de forma explicita. Se conecta con privilegios de servicio (la
// funcion valida antes la propiedad en codigo) y no usa el JWT del titular, porque `authenticated` no
// puede leer corridas, plantillas ni modelos.
import { validezDeModelos } from "../auditoria/fases/validar.ts";
import type { Ejecutor } from "../auditoria/bd.ts";

/** Lo unico que se le pide a la base: una etiqueta de plantilla (cliente `postgres` o un espia de pruebas). */
export type Db = Ejecutor;

export interface CorridaInforme {
  id: string;
  periodo: string;
  modo: "real" | "simulado";
  estado: string;
  alfa: number;
  versionMetodologia: string;
}

export interface FilaResultado {
  obraId: string;
  modeloId: string;
  titulo: string;
  modelo: string;
  prueba: string;
  nivel: string;
  pCrudo: number;
  pAjustado: number | null;
  k: number;
}

export interface TotalesTitular {
  obrasAuditadas: number;
  detecciones: number;
  totalResultados: number;
}

export interface ControlesCorrida {
  negativosTotal: number;
  negativosConDeteccion: number;
  positivosTotal: number;
  positivosDetectados: number;
  modelosInvalidos: string[];
}

export interface CursorInforme {
  obraId: string;
  modeloId: string;
}

export function consultasInforme(db: Db, creadorId: string) {
  return {
    // --- datos del titular: todas filtran por creador_id ---------------------------------------
    async existe(): Promise<boolean> {
      const filas = await db`select id from creadores where id = ${creadorId}::uuid`;
      return filas.length > 0;
    },

    async titularDeUsuario(userId: string): Promise<string | null> {
      const filas = await db`select id from creadores where user_id = ${userId}::uuid`;
      return filas.length > 0 ? (filas[0].id as string) : null;
    },

    async consentimiento(porDefecto: string): Promise<boolean> {
      const [f] = await db`select auditoria_consentimiento(${creadorId}::uuid, ${porDefecto}) as activo`;
      return f.activo === true;
    },

    async idiomaPreferido(): Promise<string | null> {
      const filas = await db`
        select idioma_informe from auditoria_preferencias where creador_id = ${creadorId}::uuid`;
      return filas.length > 0 ? ((filas[0].idioma_informe as string | null) ?? null) : null;
    },

    async obrasElegibles(): Promise<number> {
      const [f] = await db`
        select count(*)::int as n from obras
         where creador_id = ${creadorId}::uuid and tipo = 'texto' and estado = 'lista' and regla <> 'prohibido'`;
      return Number(f.n);
    },

    async totales(corrida: CorridaInforme): Promise<TotalesTitular> {
      const [f] = await db`
        select count(distinct obra_id)::int as obras,
               count(*) filter (where nivel in ('evidencia', 'indicio'))::int as detecciones,
               count(*)::int as total
          from auditoria_resultados
         where creador_id = ${creadorId}::uuid and corrida_id = ${corrida.id}::uuid
           and modo = ${corrida.modo} and (${corrida.modo} = 'simulado' or visible_titular)`;
      return {
        obrasAuditadas: Number(f.obras),
        detecciones: Number(f.detecciones),
        totalResultados: Number(f.total),
      };
    },

    async pagina(
      corrida: CorridaInforme,
      limite: number,
      cursor: CursorInforme | null,
    ): Promise<FilaResultado[]> {
      const obraCursor = cursor?.obraId ?? "00000000-0000-0000-0000-000000000000";
      const modeloCursor = cursor?.modeloId ?? "00000000-0000-0000-0000-000000000000";
      const filas = await db`
        select r.obra_id, r.modelo_id, o.titulo, m.proveedor || '/' || m.id_modelo as modelo,
               r.prueba, r.nivel, r.p_crudo, r.p_ajustado, r.k_detecciones
          from auditoria_resultados r
          join obras o on o.id = r.obra_id
          join auditoria_modelos m on m.id = r.modelo_id
         where r.creador_id = ${creadorId}::uuid and r.corrida_id = ${corrida.id}::uuid
           and r.modo = ${corrida.modo} and (${corrida.modo} = 'simulado' or r.visible_titular)
           and (${cursor === null} or (r.obra_id, r.modelo_id) > (${obraCursor}::uuid, ${modeloCursor}::uuid))
         order by r.obra_id, r.modelo_id, r.prueba
         limit ${limite + 1}`;
      const salida: FilaResultado[] = [];
      for (const f of filas) {
        salida.push({
          obraId: f.obra_id as string,
          modeloId: f.modelo_id as string,
          titulo: f.titulo as string,
          modelo: f.modelo as string,
          prueba: f.prueba as string,
          nivel: f.nivel as string,
          pCrudo: Number(f.p_crudo),
          pAjustado: f.p_ajustado === null ? null : Number(f.p_ajustado),
          k: Number(f.k_detecciones),
        });
      }
      return salida;
    },

    // --- datos globales de la corrida: no contienen nada de otros titulares ---------------------
    async corrida(mes: string | null, modo: "real" | "simulado"): Promise<CorridaInforme | null> {
      const filas = mes === null
        ? await db`
            select id, periodo, modo, estado, alfa, version_metodologia from auditoria_corridas
             where modo = ${modo} and fase = 'terminada' and estado in ('completada', 'parcial', 'abortada_presupuesto')
             order by periodo desc limit 1`
        : await db`
            select id, periodo, modo, estado, alfa, version_metodologia from auditoria_corridas
             where modo = ${modo} and periodo = ${mes} and fase = 'terminada'
               and estado in ('completada', 'parcial', 'abortada_presupuesto')`;
      if (filas.length === 0) return null;
      const f = filas[0];
      return {
        id: f.id as string,
        periodo: f.periodo as string,
        modo: f.modo as "real" | "simulado",
        estado: f.estado as string,
        alfa: Number(f.alfa),
        versionMetodologia: f.version_metodologia as string,
      };
    },

    async modelosSondeados(corridaId: string): Promise<string[]> {
      const filas = await db`
        select distinct m.proveedor || '/' || m.id_modelo as nombre
          from auditoria_sondeos s join auditoria_modelos m on m.id = s.modelo_id
         where s.corrida_id = ${corridaId}::uuid order by 1`;
      const salida: string[] = [];
      for (const f of filas) salida.push(f.nombre as string);
      return salida;
    },

    async controles(corridaId: string): Promise<ControlesCorrida> {
      const [c] = await db`
        select count(*) filter (where tipo = 'control_negativo' and estado = 'ok')::int as neg,
               count(*) filter (where tipo = 'control_negativo' and estado = 'ok'
                                  and detecto_control_id is not null)::int as neg_det,
               count(*) filter (where tipo = 'control_positivo')::int as pos,
               count(*) filter (where tipo = 'control_positivo' and detecto_objetivo is true)::int as pos_det
          from auditoria_sondeos where corrida_id = ${corridaId}::uuid`;
      const validez = await validezDeModelos(db, corridaId);
      const invalidos: string[] = [];
      for (let i = 0; i < validez.length; i++) {
        if (validez[i].positivoValido && validez[i].negativosLimpios) continue;
        const [m] = await db`
          select proveedor || '/' || id_modelo as nombre from auditoria_modelos
           where id = ${validez[i].modeloId}::uuid`;
        if (m) invalidos.push(m.nombre as string);
      }
      invalidos.sort();
      return {
        negativosTotal: Number(c.neg),
        negativosConDeteccion: Number(c.neg_det),
        positivosTotal: Number(c.pos),
        positivosDetectados: Number(c.pos_det),
        modelosInvalidos: invalidos,
      };
    },

    async plantillas(idioma: string, clavesRequeridas: string[]): Promise<Map<string, string>> {
      const filas = await db`
        select distinct on (clave) clave, texto from auditoria_plantillas
         where idioma = ${idioma} and activa and clave = any(${clavesRequeridas}::text[])
         order by clave, version desc`;
      const mapa = new Map<string, string>();
      for (const f of filas) mapa.set(f.clave as string, f.texto as string);
      return mapa;
    },
  };
}

export type ConsultasInforme = ReturnType<typeof consultasInforme>;
