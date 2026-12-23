// Datos del plano de una viga (AutoCAD, .dxf y su elevación en el pórtico): el payload del diseño en el modelo físico,
// como el detallado en pantalla (caras reales de los apoyos), con las barras y estribos editados, sus traslapes, las
// secciones y las cadenas de cotas de bastones recalculadas.
import { cadenasBastones } from "../engine/bastones";
import { recalcularCapacidad } from "../engine/capacidad";
import { seccionesEditadas } from "../engine/secciones";
import { dibujoFisico, recalculoFisico } from "./dibujoFisico";
import { despieceConTraslapes, estribosConTraslape } from "./traslapes";
import { estribosEnApoyos } from "./estribosApoyo";
import { pielEnTramos } from "./pielViga";
import type { EdicionBarra, EdicionEstribo, Edificio, OffsetApoyo, PayloadDiseno, VigaEdificio } from "../types/beamDTO";

export function payloadPlanoViga(pl: PayloadDiseno, v: VigaEdificio, ed: Edificio, offsets: Record<string, OffsetApoyo>,
                                 edB: Record<string, EdicionBarra> = {}, edE: Record<number, EdicionEstribo> = {},
                                 montajeApagado: number[] = []): PayloadDiseno {
  const { pVis: dibujo, mapa } = dibujoFisico(pl, v, ed, offsets);
  const rec = recalculoFisico(recalcularCapacidad(pl, edB, edE), mapa);
  const fc = v.viga.tramos[0]?.fc ?? 210;
  const conTraslapes = despieceConTraslapes(rec.barras, dibujo, fc);
  const estribos = estribosConTraslape(rec.estribos, conTraslapes, dibujo, fc);
  return {
    ...dibujo,
    barras_despiece: conTraslapes.map((b) => ({ ...b, rotulo_cad: b.rotulo_texto.replace(/Ø/g, "%%C") })),
    estribos_render: estribos,
    estribos_apoyos: estribosEnApoyos(dibujo.apoyos_render, rec.barras, estribos, montajeApagado),
    piel_render: pielEnTramos(dibujo.apoyos_render, dibujo.tramos_render, rec.estribos, rec.barras),
    secciones_transversales: seccionesEditadas(dibujo, rec.barras, rec.estribos),
    cotas: { ...dibujo.cotas, bastones: cadenasBastones(dibujo, rec.barras) },
  } as PayloadDiseno;
}
