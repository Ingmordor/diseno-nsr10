// Sistema con el que se diseña cada pórtico: el sísmico de su dirección o «solo gravedad» (sin requisitos del cap. 21).
// Es la única regla de la app: la usan el diseño (lo que se envía al motor), las verificaciones al editar, la memoria,
// la planta, el 3D y el IFC. Un pórtico va solo por gravedad si el usuario lo marcó, si está en el nivel de gravedad o
// debajo (sótanos bajo la base sísmica) o si todos sus tramos son chatos (h ≤ h_max, el peralte de la losa). En un eje con
// tramos chatos y peraltados, el motor diseña cada tramo chato por gravedad y marca el tramo (TramoRender.gravedad).
import type { ConfigProyecto, Edificio, SistemaEstructural, TramoRender, VigaEdificio } from "../types/beamDTO";

export type MotivoGravedad = "manual" | "nivel" | "chata" | "apoyos";

/** Peralte máximo de una viga chata (cm): el de la losa (17, 20 o 25). Criterio fijo del proyecto. */
export const H_MAX_VIGA_CHATA = 25;

/** Tramo chato: peralte de losa, h ≤ 25 cm, como ConfiguracionArmado.es_chata del motor. */
export const esTramoChato = (h: number, hMax = H_MAX_VIGA_CHATA): boolean => h <= hMax + 1e-9;

/** Viga chata: todos sus tramos lo son. */
export function esVigaChata(v: VigaEdificio, hMax = H_MAX_VIGA_CHATA): boolean {
  return v.viga.tramos.length > 0 && v.viga.tramos.every((t) => esTramoChato(t.h, hMax));
}

/** Ningún tramo llega a dos columnas o placas: viga apoyada en vigas de otra dirección o voladizo (el motor diseña cada
 *  uno de esos tramos por gravedad). */
export function sinElementosVerticales(v: VigaEdificio): boolean {
  const ap = v.viga.apoyos, noVertical = (k: number) => ap[k]?.tipo === "viga" || ap[k]?.tipo === "libre";
  return v.viga.tramos.length > 0 && v.viga.tramos.every((_, k) => noVertical(k) || noVertical(k + 1));
}

/** Sistema de un tramo: solo gravedad si el motor lo diseñó así (chato), si no el del pórtico. */
export const sistemaTramo = (tr: Pick<TramoRender, "gravedad"> | undefined, sistema: SistemaEstructural): SistemaEstructural =>
  tr?.gravedad ? "no_sismica" : sistema;

/** Por qué el pórtico va solo por gravedad según las reglas automáticas (sin la decisión manual), o null. */
export function motivoAutomatico(cfg: ConfigProyecto, ed: Edificio | null, v: VigaEdificio): Exclude<MotivoGravedad, "manual"> | null {
  if (cfg.nivel_gravedad && ed) {
    const zTope = ed.niveles.find((n) => n.nombre === cfg.nivel_gravedad)?.z;
    const z = ed.niveles.find((n) => n.nombre === v.nivel)?.z;
    if (zTope !== undefined && z !== undefined && z <= zTope + 1e-6) return "nivel";
  }
  if (esVigaChata(v)) return "chata";
  if (sinElementosVerticales(v)) return "apoyos";
  return null;
}

/** Por qué el pórtico va solo por gravedad (la decisión manual manda), o null si se diseña con su sistema sísmico. */
export function motivoGravedad(cfg: ConfigProyecto, ed: Edificio | null, v: VigaEdificio): MotivoGravedad | null {
  const manual = cfg.gravedad_vigas?.[v.id_viga];
  if (manual !== undefined) return manual ? "manual" : null;
  return motivoAutomatico(cfg, ed, v);
}

/** Sistema sísmico de la dirección del pórtico (el que tendría sin la regla de gravedad). */
export function sistemaDireccion(cfg: ConfigProyecto, v: Pick<VigaEdificio, "direccion"> | undefined): SistemaEstructural {
  return v?.direccion === "Y" ? cfg.sistema_y : cfg.sistema_x;
}

/** Sistema con el que se diseña el pórtico. */
export function sistemaDeViga(cfg: ConfigProyecto, ed: Edificio | null, v: VigaEdificio | undefined): SistemaEstructural {
  if (!v) return cfg.sistema_x;
  return motivoGravedad(cfg, ed, v) ? "no_sismica" : sistemaDireccion(cfg, v);
}

/** Sistema de cada pórtico que no es el de su dirección (lo que el motor debe saber además de sistema_x/y). */
export function sistemasEspeciales(cfg: ConfigProyecto, ed: Edificio | null): Record<string, SistemaEstructural> {
  const out: Record<string, SistemaEstructural> = {};
  ed?.vigas.forEach((v) => { if (motivoGravedad(cfg, ed, v)) out[v.id_viga] = "no_sismica"; });
  return out;
}

export const TEXTO_MOTIVO: Record<MotivoGravedad, string> = {
  manual: "marcado a mano",
  nivel: "nivel bajo la base sísmica",
  chata: "viga chata",
  apoyos: "apoyada en vigas",
};
