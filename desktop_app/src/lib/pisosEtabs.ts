// Pisos típicos definidos en ETABS (Story Data: Master Story y Similar To). Son los pisos típicos por defecto de vigas,
// columnas y losas (se pueden cambiar en cada módulo) y el alcance de las marcas por tramo y por apoyo de las vigas: una
// marca en un piso vale para todos los similares a él. En vigas, la planta muestra solo los pisos maestros.
import type { Edificio } from "../types/beamDTO";

/** Cada piso maestro con los que son similares a él (patrón: el maestro); solo grupos de 2 o más pisos. */
export function tipicosEtabs(ed: Edificio): { niveles: string[]; patron: string }[] {
  const orden = [...ed.niveles].sort((a, b) => a.z - b.z);
  return orden.filter((n) => n.es_maestro).map((m) => ({ patron: m.nombre, niveles: orden.filter((n) => n === m || n.similar_a === m.nombre).map((n) => n.nombre) }))
    .filter((g) => g.niveles.length > 1);
}

/** Pisos típicos de ETABS como nivel → «Típico k» (los diálogos de vigas y columnas). */
export function gruposEtabs(ed: Edificio): Record<string, string> {
  const out: Record<string, string> = {};
  tipicosEtabs(ed).forEach((g, k) => g.niveles.forEach((n) => { out[n] = `Típico ${k + 1}`; }));
  return out;
}

/** Niveles del piso típico de ETABS al que pertenece `nivel` (él solo si no es típico). */
export function nivelesTipicoEtabs(ed: Edificio, nivel: string): string[] {
  return tipicosEtabs(ed).find((g) => g.niveles.includes(nivel))?.niveles ?? [nivel];
}

const enGrupo = (g: string | undefined): g is string => !!g && g !== "Independiente";

/** Pisos típicos de vigas con que se trabaja: los elegidos si siguen valiendo para este modelo (todos sus niveles existen y
 *  hay alguno); si no, los de ETABS. «Todo aparte» se guarda como todos «Independiente», así que se respeta. */
export function gruposPisosVigentes(ed: Edificio, gp: Record<string, string>): Record<string, string> {
  const niveles = new Set(ed.niveles.map((n) => n.nombre));
  const claves = Object.keys(gp);
  return claves.length && claves.every((k) => niveles.has(k)) ? gp : gruposEtabs(ed);
}

/** Niveles del piso típico de vigas de `nivel` (de abajo hacia arriba; él solo si es independiente). */
function nivelesDelGrupo(ed: Edificio, gp: Record<string, string>, nivel: string): Edificio["niveles"] {
  const g = gp[nivel];
  const orden = [...ed.niveles].sort((a, b) => a.z - b.z);
  return enGrupo(g) ? orden.filter((n) => gp[n.nombre] === g) : orden.filter((n) => n.nombre === nivel);
}

/** Piso maestro del piso típico de `nivel`: el que ETABS marca como maestro (Story Data) o, si no hay, el más bajo. Es el
 *  que se muestra en la planta de vigas: su diseño es la envolvente de todo el grupo. */
export function pisoMaestro(ed: Edificio, gp: Record<string, string>, nivel: string): string {
  const grupo = nivelesDelGrupo(ed, gp, nivel);
  return (grupo.find((n) => n.es_maestro) ?? grupo[0])?.nombre ?? nivel;
}

/** Niveles que se recorren en la planta de vigas: los pisos maestros y los independientes, de abajo hacia arriba. */
export function pisosMaestros(ed: Edificio, gp: Record<string, string>): string[] {
  return [...ed.niveles].sort((a, b) => a.z - b.z).map((n) => n.nombre).filter((n) => pisoMaestro(ed, gp, n) === n);
}

/** «Story1–Story9»: los pisos que engloba el maestro de `nivel`; null si es un piso independiente. */
export function rangoPisos(ed: Edificio, gp: Record<string, string>, nivel: string): string | null {
  const grupo = nivelesDelGrupo(ed, gp, nivel);
  return grupo.length > 1 ? `${grupo[0].nombre}–${grupo[grupo.length - 1].nombre}` : null;
}
