import * as d3 from "d3";
import { extensionZoom, sinAutoscroll } from "../../lib/zoomSeguro";
import { GripVertical, Scan, TriangleAlert } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { diamBarra } from "../../engine/aceros";
import { areaBarra } from "../../engine/aceros";
import {
  CASO_DEFLEXION_INICIAL, distribucionEstribo, peralteEfectivo, phiMnExacto, recalcularCapacidad, seccionesDePayload,
  separacionEstribo, verificarDeflexionViga, type CasoDeflexion, type Recalculo,
} from "../../engine/capacidad";
import { propiedadesTorsion } from "../../engine/torsion";
import { seccionesEditadas } from "../../engine/secciones";
import {
  cajaTexto, ejesDeApoyos, fmt2, formatoCota, ubicarRotulo, ubicarRotulosBarras, type CajaTexto, type LineaBarra,
  type LugarTexto, type RotuloBarra, type Trazo,
} from "../../lib/geometria";
import { asMin, asRequerido, rhoMax } from "../../lib/norma";
import { acomodarBarras } from "../../lib/seccionDibujo";
import { cadenasBastones, faltaEnZona, nombreZona, proponerBaston, zonaAdmiteBaston, zonaEn } from "../../engine/bastones";
import type { MotivoFalla } from "../../lib/mensajesFalla";
import { avisosDeViga, fallasDeViga, fallasFlexion, type FallaViga } from "../../lib/verificaciones";
import { dibujoFisico, useBeamStore, vigaDe, type VistaDetalle } from "../../store/useBeamStore";
import { recalculoFisico, seccionesFisicas } from "../../lib/dibujoFisico";
import type { ApoyoRender, BarraDespiece, Cota, PayloadDiseno, SeccionTransversal } from "../../types/beamDTO";
import { BarPopover, ladoEditado, nombreBarra } from "./BarPopover";
import { ListaFallas } from "./ListaFallas";
import { Cargando } from "../ui/Cargando";
import { StirrupPopover, type EstriboClic } from "./StirrupPopover";
import { despieceConTraslapes, estribosConTraslape } from "../../lib/traslapes";
import { sistemaDeViga } from "../../lib/sistemaViga";

type G = d3.Selection<SVGGElement, unknown, null, undefined>;
const FS = 9;                    // tamaño de texto base (px)
const MARGEN_X = 70;

interface Escalas {
  X: (x: number) => number;
  sx: number;
  sy: number;
  ancho: number;
}

export interface BarraClic {
  barra: BarraDespiece;
  px: number;
  py: number;
  x: number;      // m, abscisa global del clic sobre la barra
  arriba: boolean; // el clic cayó en la mitad superior de la viga
}

interface TipDiag {
  px: number;
  py: number;
  x: number;
}

/** Clic derecho sobre el alzado, fuera de una barra. */
interface MenuAlzado extends TipDiag {
  arriba: boolean;
}

/** Tarjeta de un punto de falla: se abre al pasar el cursor y queda fija con un clic. */
interface TipFalla {
  /** Centro del punto, en coordenadas de pantalla. */
  cx: number;
  cy: number;
  motivos: MotivoFalla[];
  fija: boolean;
  /** Solo avisos en ese punto: la tarjeta va en ámbar. */
  aviso: boolean;
}

/** Clic derecho sobre un diagrama: abscisa y tramo para la memoria de cálculo. */
interface MenuDiag extends TipDiag {
  tramoIdx: number;
}

/** Deflexión que se grafica: la inmediata por carga viva o la diferida (más la inmediata por CV). */
type TipoDeflexion = "inmediata" | "diferida";

/** Clic en el caso de deflexión de un tramo: abre la parte de la tabla 9.2 que limita la deflexión graficada. */
interface MenuCaso { px: number; py: number; tramoIdx: number; tipo: TipoDeflexion }

/**
 * Secciones plegables bajo los diagramas. torsion: null la abre sola si la torsión no es despreciable; deflexion: se
 * calcula solo al abrirla.
 */
interface Paneles {
  /** Momento flector y cortante: abiertos por defecto. */
  momento: boolean; cortante: boolean;
  torsion: boolean | null; deflexion: boolean; tipoDeflexion: TipoDeflexion; casos: Record<number, CasoDeflexion>;
  /** Eje de la grilla de cada apoyo (abscisa a lo largo de la viga); null si el apoyo no está en un eje. */
  ejes: ({ nombre: string; s: number } | null)[];
  /** Corte elegido en el alzado: su sección se resalta y las demás quedan en gris. */
  corte: string | null;
}

interface Callbacks {
  /** Tamaño (px sin zoom) de la vista base: del título hasta el diagrama de cortante, sin torsión ni deflexiones. */
  onBase: (b: { ancho: number; alto: number }) => void;
  onTitulo: (cual: "momento" | "cortante" | "torsion" | "deflexion", abierta: boolean) => void;
  onCorte: (id: string | null) => void;
  onTipoDeflexion: (t: TipoDeflexion) => void;
  onCasoDeflexion: (m: MenuCaso) => void;
  onBarra: (b: BarraClic) => void;
  onMenu: (b: BarraClic) => void;
  onEstribo: (e: EstriboClic) => void;
  onMemoria: (x: number) => void;
  onMenuDiag: (m: MenuDiag) => void;
  onMenuAlzado: (m: MenuAlzado) => void;
  onPuntoFalla: (t: TipFalla) => void;
  onSalirFalla: () => void;
  onTipMom: (t: TipDiag | null) => void;
  onTipCor: (t: TipDiag | null) => void;
  onMarco: (m: MarcoAlzado) => void;
}

/** Lo necesario para señalar una falla sobre el alzado. */
interface MarcoAlzado { e: Escalas; yTop: number; yBot: number }

const colorBarra = (b: BarraDespiece) => (b.tipo.startsWith("CORRIDA") ? "var(--sb-corrida)" : "var(--sb-baston)");
/** Texto con subíndices escritos como «Δ_{CV}» o «ϕT_{n}»: cada uno en un tspan más chico y más abajo. */
function escribir<E extends d3.BaseType>(t: d3.Selection<E, unknown, null, undefined>, s: string, size: number) {
  if (!s.includes("_{")) return t.text(s);
  s.split(/(_\{[^}]*\})/).forEach((parte) => {
    if (!parte) return;
    const sub = parte.startsWith("_{");
    t.append("tspan").attr("font-size", sub ? size * 0.75 : null).attr("baseline-shift", sub ? "sub" : null).text(sub ? parte.slice(2, -1) : parte);
  });
  return t;
}
/** Ancho aproximado de un texto con subíndices (px). */
const anchoTexto = (s: string, size: number) => s.replace(/_\{([^}]*)\}/g, (_, q: string) => q.slice(0, Math.ceil(q.length * 0.75))).length * size * 0.56;
const txt = (g: G, x: number, y: number, t: string, o: { size?: number; color?: string; anchor?: string; weight?: string; deco?: string } = {}) =>
  escribir(g.append("text").attr("x", x).attr("y", y).attr("font-size", o.size ?? FS).attr("fill", o.color ?? "var(--sb-cota)")
    .attr("text-anchor", o.anchor ?? "middle").attr("font-weight", o.weight ?? "normal").attr("text-decoration", o.deco ?? "none"), t, o.size ?? FS);
/** Halo del color del fondo: las líneas que pasan detrás (cortes, estribos) quedan interrumpidas en el texto. */
const conHalo = <E extends d3.BaseType>(t: d3.Selection<E, unknown, null, undefined>) =>
  t.attr("stroke", "var(--sb-bg)").attr("stroke-width", 2.6).attr("stroke-linejoin", "round").attr("paint-order", "stroke");
const linea = (g: G, x1: number, y1: number, x2: number, y2: number, color = "var(--sb-concrete-line)", w = 1, dash?: string) =>
  g.append("line").attr("x1", x1).attr("y1", y1).attr("x2", x2).attr("y2", y2).attr("stroke", color).attr("stroke-width", w)
    .attr("stroke-dasharray", dash ?? null);

function cotaH(g: G, x1: number, x2: number, y: number, texto: string, abajo = false, fina = false) {
  const t = fina ? 2 : 3, w = fina ? 0.45 : 0.7;
  linea(g, x1, y, x2, y, "var(--sb-cota)", w);
  [x1, x2].forEach((x) => {
    linea(g, x, y - t - 1, x, y + t + 1, "var(--sb-cota)", w);
    linea(g, x - t, y + t, x + t, y - t, "var(--sb-cota)", fina ? 0.6 : 1);
  });
  txt(g, (x1 + x2) / 2, abajo ? y + 10 : y - 3, texto, { size: FS - 1 });
}

function rotura(g: G, x1: number, x2: number, y: number) {
  const xc = (x1 + x2) / 2, d = Math.min(6, (x2 - x1) / 6);
  g.append("path").attr("d", `M${x1 - 6},${y} L${xc - d},${y} L${xc - d / 2},${y - 4} L${xc + d / 2},${y + 4} L${xc + d},${y} L${x2 + 6},${y}`)
    .attr("fill", "none").attr("stroke", "var(--sb-concrete-line)").attr("stroke-width", 0.8);
}

/** Muñones de apoyos y contorno de la viga en una franja (alzado y marcos de los diagramas). Sin muñón arriba si el apoyo termina en este nivel. */
function contornoViga(g: G, p: PayloadDiseno, e: Escalas, yTop: number, yBot: number, sobre: number, bajo: number, achurar = false) {
  const ap = p.apoyos_render;
  const arriba = (a: ApoyoRender) => (a.continua_arriba === false ? 0 : sobre);
  if (achurar) {
    ap.filter((a) => a.tipo === "placa").forEach((a) => {
      g.append("rect").attr("x", e.X(a.x_inicio)).attr("y", yTop - arriba(a)).attr("width", e.X(a.x_fin) - e.X(a.x_inicio))
        .attr("height", yBot + bajo - (yTop - arriba(a))).attr("fill", "url(#sb-achurado)").attr("stroke", "none");
    });
  }
  linea(g, e.X(ap[0].x_inicio), yTop, e.X(ap[ap.length - 1].x_fin), yTop);
  p.tramos_render.forEach((t) => linea(g, e.X(t.x_inicio), yBot, e.X(t.x_fin), yBot));
  ap.forEach((a, i) => {
    const x0 = e.X(a.x_inicio), x1 = e.X(a.x_fin);
    [[x0, i === 0], [x1, i === ap.length - 1]].forEach(([x, ext]) => {
      if (ext) linea(g, x as number, yTop - arriba(a), x as number, yBot + bajo);
      else {
        if (arriba(a)) linea(g, x as number, yTop - arriba(a), x as number, yTop);
        linea(g, x as number, yBot, x as number, yBot + bajo);
      }
    });
    if (arriba(a)) rotura(g, x0, x1, yTop - arriba(a));
    rotura(g, x0, x1, yBot + bajo);
  });
}

/**
 * Se llama con el payload y el recálculo del modelo físico (`dibujoFisico`, `recalculoFisico`): caras reales de los
 * apoyos y acero y estribos medidos desde ellas, con las medidas del diseño. `p` y `pVis` son el mismo payload físico.
 */
function dibujarDetalle(
  svg: SVGSVGElement, p: PayloadDiseno, pVis: PayloadDiseno, rec: Recalculo, secs: SeccionTransversal[], ancho: number,
  editadas: Set<string>, tramoEstriboActivo: number | null, vd: VistaDetalle, cb: Callbacks, nombre: string, fallas: FallaViga[], avisos: FallaViga[], ignoradas: string[],
  paneles: Paneles,
): number {
  const { onBarra, onMenu, onEstribo } = cb;
  const sel = d3.select(svg);
  if (sel.select("defs").empty()) {
    sel.append("defs").append("pattern").attr("id", "sb-achurado").attr("patternUnits", "userSpaceOnUse").attr("width", 6).attr("height", 6)
      .attr("patternTransform", "rotate(45)")
      .append("line").attr("x1", 0).attr("y1", 0).attr("x2", 0).attr("y2", 6).attr("stroke", "var(--sb-concrete-line)").attr("stroke-width", 0.7);
    sel.select("defs").append("pattern").attr("id", "sb-confinamiento").attr("patternUnits", "userSpaceOnUse").attr("width", 7).attr("height", 7)
      .attr("patternTransform", "rotate(45)")
      .append("line").attr("x1", 0).attr("y1", 0).attr("x2", 0).attr("y2", 7).attr("stroke", "#5b6470").attr("stroke-opacity", 0.55).attr("stroke-width", 0.8);
  }
  let raiz = sel.select<SVGGElement>("g.raiz");
  if (raiz.empty()) raiz = sel.append("g").attr("class", "raiz");
  raiz.selectAll("*").remove();
  const g = raiz as G;
  const L = p.geometria_global.largo_total;
  const H = p.geometria_global.altura_maxima;
  const factorEsc = vd.escala12 ? 1.2 : 1.0;
  const anchoDibujo = Math.round(ancho * factorEsc);
  const sx = Math.max(20, (anchoDibujo - 2 * MARGEN_X) / L);
  const sy = Math.max(sx * 2, 70 * factorEsc);
  const e: Escalas = { X: (x) => MARGEN_X + x * sx, sx, sy, ancho: anchoDibujo };
  let y = 26;

  // Título
  txt(g, e.X(L / 2), y, nombre, { size: FS + 1, deco: "underline" });
  y += 22;
  // Ejes de la grilla en cada apoyo: burbuja arriba y línea de eje que baja por el apoyo (se completa tras el alzado)
  const ejesApoyo = paneles.ejes.filter((q): q is { nombre: string; s: number } => q !== null);
  const yBurbuja = y + 4, R_EJE = 8;
  // Algo más de aire bajo la burbuja para que no se junte con la cadena de cotas de las caras
  if (ejesApoyo.length) {
    ejesApoyo.forEach((q) => {
      g.append("circle").attr("cx", e.X(q.s)).attr("cy", yBurbuja).attr("r", R_EJE)
        .attr("fill", "var(--sb-bg)").attr("stroke", "var(--sb-text-dim)").attr("stroke-width", 0.8);
      txt(g, e.X(q.s), yBurbuja + 3.5, q.nombre, { size: FS - 1 });
    });
    y += 36;
  }

  const cadenas = cadenasBastones(p, rec.barras);
  const filasDe = (cara: "sup" | "inf") => Math.max(0, ...cadenas.filter((c) => c.cara === cara).map((c) => (c.fila ?? 0) + 1));
  if (vd.cotas) {
    p.cotas.caras.forEach((c) => cotaH(g, e.X(c.x1), e.X(c.x2), y, formatoCota(c.valor)));
    y += 18;
    y += 15 * filasDe("sup") + 26;
  } else {
    y += 16;
  }

  // Alzado
  const yTop = y, yBot = y + H * sy;
  const Ye = (yy: number) => yTop + (H - yy) * sy;
  cb.onMarco({ e, yTop, yBot });
  const gAlz = g.append("g");
  contornoViga(gAlz, pVis, e, yTop, yBot, 26, 30, true);
  // Misma luz (11 px) entre el muñón de columna y la primera cota, arriba (muñón de 26) y abajo (muñón de 30)
  const yCadena = (c: Cota) => (c.cara === "sup" ? yTop - 37 - 15 * (c.fila ?? 0) : yBot + 41 + 15 * (c.fila ?? 0));
  // Vigas que cruzan: su corte real b × h achurado, por debajo de estribos y barras; el nombre y la sección al pasar el cursor
  (pVis.vigas_cruzadas ?? []).forEach((c) => {
    gAlz.append("polygon").attr("points", c.contorno.map(([x, prof]) => `${e.X(x)},${yTop + Math.min(prof, H) * sy}`).join(" "))
      .attr("fill", "url(#sb-achurado)").attr("stroke", "var(--sb-concrete-line)").attr("stroke-width", 0.8)
      .append("title").text(`Viga que cruza: ${c.etiqueta ?? ""}`);
  });
  // Zona de confinamiento (referencial): 2h a cada lado de los apoyos, nudo incluido
  if (vd.confinamiento) {
    const Lo = (k: number) => {
      const t = p.tramos_render[k], er = rec.estribos[k];
      return !t || er?.viga_chata ? 0 : Math.min((2 * t.h_cm) / 100, (t.x_fin - t.x_inicio) / 2);
    };
    const gConf = gAlz.append("g").attr("pointer-events", "none");
    p.apoyos_render.forEach((a, i) => {
      const x0 = a.x_inicio - Lo(i - 1), x1 = a.x_fin + Lo(i);
      [["url(#sb-confinamiento)", 1], ["#5b6470", 0.14]].forEach(([fill, op]) => {
        gConf.append("rect").attr("x", e.X(x0)).attr("y", yTop).attr("width", e.X(x1) - e.X(x0)).attr("height", yBot - yTop)
          .attr("fill", fill as string).attr("opacity", op as number);
      });
    });
  }
  // Clic derecho sobre la viga: agregar un bastón en esa zona
  const yMedio = (yTop + yBot) / 2;
  p.tramos_render.forEach((t) => {
    gAlz.append("rect").attr("x", e.X(t.x_inicio)).attr("y", yTop - 10).attr("width", e.X(t.x_fin) - e.X(t.x_inicio)).attr("height", yBot - yTop + 20).attr("fill", "transparent");
  });
  gAlz.on("contextmenu", (ev: MouseEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    const r = svg.getBoundingClientRect();
    const [mx, my] = d3.pointer(ev, gAlz.node());
    cb.onMenuAlzado({ px: ev.clientX - r.left, py: ev.clientY - r.top, x: (mx - MARGEN_X) / e.sx, arriba: my < yMedio });
  });
  // Estribos por tramo (clicables: abren el editor «Estribos · Tramo N» e iluminan en cian)
  const gEstribos = gAlz.append("g");
  rec.estribos.forEach((er) => {
    const tr = p.tramos_render[er.tramo_idx];
    const activo = tramoEstriboActivo === er.tramo_idx;
    const gTr = gEstribos.append("g").style("cursor", "pointer");
    const ySupPx = Ye(er.y_superior), yInfPx = Ye(er.y_inferior);
    gTr.append("rect")
      .attr("x", e.X(tr.x_inicio))
      .attr("y", Math.min(ySupPx, yInfPx))
      .attr("width", Math.max(4, e.X(tr.x_fin) - e.X(tr.x_inicio)))
      .attr("height", Math.max(8, Math.abs(yInfPx - ySupPx)))
      .attr("fill", "transparent");
    const gLineas = gTr.append("g");
    er.x_estribos.forEach((x) => {
      linea(gLineas, e.X(x), ySupPx, e.X(x), yInfPx, activo ? "var(--sb-hover)" : "var(--sb-estribo)", activo ? 1.5 : 0.7);
    });
    gTr.on("mouseenter", () => {
      gLineas.selectAll("line").attr("stroke", "var(--sb-hover)").attr("stroke-width", 1.5);
    }).on("mouseleave", () => {
      if (!activo) gLineas.selectAll("line").attr("stroke", "var(--sb-estribo)").attr("stroke-width", 0.7);
    }).on("click", (ev: MouseEvent) => {
      ev.stopPropagation();
      const r = svg.getBoundingClientRect();
      onEstribo({ tramoIdx: er.tramo_idx, px: ev.clientX - r.left, py: ev.clientY - r.top });
    });
    gTr.append("title").text(`Estribos · Tramo ${er.tramo_idx + 1} (${er.n_estribos} estribos) — clic para editar distribución`);
    // Tramo en edición: barrita cian bajo la primera zona confinada
    if (activo && er.Lo > 0) {
      gTr.append("rect").attr("x", e.X(tr.x_inicio)).attr("y", yBot + 6).attr("width", Math.max(2, er.Lo * e.sx))
        .attr("height", 2.5).attr("fill", "var(--sb-hover)");
    }
  });

  // Marcas de cortes: clic en una resalta su sección transversal (las demás en gris); clic en otro lugar, todo normal
  if (vd.secciones) {
    secs.forEach((s) => {
      const id = String(s.id_corte), activo = paneles.corte === id, apagado = paneles.corte !== null && !activo;
      const color = activo ? "var(--sb-select)" : "var(--sb-cut)";
      const gC = gAlz.append("g").style("cursor", "pointer").attr("opacity", apagado ? 0.35 : 1)
        .on("click", (ev: MouseEvent) => { ev.stopPropagation(); cb.onCorte(activo ? null : id); });
      linea(gC, e.X(s.x_global), yTop - 24, e.X(s.x_global), yBot + 26, "transparent", 8);
      linea(gC, e.X(s.x_global), yTop - 14, e.X(s.x_global), yBot + 16, color, activo ? 1.4 : 0.8, "4 3");
      txt(gC, e.X(s.x_global), yTop - 16, id, { size: FS - 1.5, color, weight: activo ? "700" : "normal" });
      txt(gC, e.X(s.x_global), yBot + 24, id, { size: FS - 1.5, color, weight: activo ? "700" : "normal" });
      gC.append("title").text(`Corte ${id}-${id}: clic para resaltar su sección`);
    });
  }

  // Barras longitudinales (clicables)
  const gBar = g.append("g");
  const cajasEtiqueta: CajaTexto[] = [];
  const lineasBarra: LineaBarra[] = [];
  const rotulos: { r: RotuloBarra; etiqueta: string; color: string }[] = [];
  rec.barras.forEach((b) => {
    const dc = rec.dcBarra[b.id_barra];
    const editada = editadas.has(b.id_barra);
    const falla = !dc.cumple;
    const color = falla && editada ? "var(--sb-fail)" : colorBarra(b);
    const d = b.geometria_svg.map(([x, yy], i) => `${i ? "L" : "M"}${e.X(x)},${Ye(yy)}`).join(" ");
    const grupo = gBar.append("g").style("cursor", "pointer");
    grupo.append("path").attr("d", d).attr("fill", "none").attr("stroke", "transparent").attr("stroke-width", 9);
    const trazo = grupo.append("path").attr("d", d).attr("fill", "none").attr("stroke", color)
      .attr("stroke-width", b.tipo.startsWith("CORRIDA") ? 1.6 : 1.4);
    const evento = (ev: MouseEvent): BarraClic => {
      const r = svg.getBoundingClientRect();
      const [mx, my] = d3.pointer(ev, gBar.node());
      return { barra: b, px: ev.clientX - r.left, py: ev.clientY - r.top, x: (mx - MARGEN_X) / e.sx, arriba: my < yMedio };
    };
    grupo.on("mouseenter", () => trazo.attr("stroke", "#10b981").attr("stroke-width", 2.6))
      .on("mouseleave", () => trazo.attr("stroke", color).attr("stroke-width", b.tipo.startsWith("CORRIDA") ? 1.6 : 1.4))
      .on("click", (ev: MouseEvent) => { ev.stopPropagation(); onBarra(evento(ev)); })
      .on("contextmenu", (ev: MouseEvent) => { ev.preventDefault(); ev.stopPropagation(); onMenu(evento(ev)); });
    grupo.append("title").text(`${b.rotulo_texto} · D/C = ${dc.dc.toFixed(2)} (clic: editar · clic derecho: opciones)`);
    const yb = Ye(b.geometria_svg[b.gancho_inicio > 0 ? 1 : 0][1]);
    lineasBarra.push({ id: b.id_barra, x0: e.X(b.x_inicio), x1: e.X(b.x_fin), y: yb });
    if (vd.cotas) {
      const etiqueta = `${b.cantidad}ø${b.diametro}`;
      const ancho = etiqueta.length * (FS - 1.5) * 0.56 + 4;
      if (b.tipo.startsWith("CORRIDA")) {
        p.tramos_render.forEach((t) => {
          const xc = e.X((t.x_inicio + t.x_fin) / 2), yc = b.cara === "sup" ? yTop - 3 : yBot + 9;
          conHalo(txt(gBar, xc, yc, etiqueta, { size: FS - 1.5, color: "var(--sb-corrida)" }));
          // Los rótulos de las corridas ocupan su lugar: los de los bastones no se les encima
          cajasEtiqueta.push([xc - ancho / 2, yc - (FS - 1), xc + ancho / 2, yc + 1]);
        });
      } else {
        // Sobre el tramo y no sobre el apoyo, como en los apoyos extremos
        const ap = b.apoyo_idx !== null ? p.apoyos_render[b.apoyo_idx] : null;
        const rangos: [number, number][] = ap
          ? [[ap.x_fin, b.x_fin] as [number, number], [b.x_inicio, ap.x_inicio] as [number, number]].filter(([a0, a1]) => a1 - a0 > 0.05)
          : [[b.x_inicio, b.x_fin]];
        rotulos.push({
          r: { id: b.id_barra, rangos: (rangos.length ? rangos : [[b.x_inicio, b.x_fin] as [number, number]]).map(([a0, a1]) => [e.X(a0), e.X(a1)] as [number, number]),
            yBarra: yb, abajo: b.cara === "sup", ancho, alto: FS - 1 },
          etiqueta, color,
        });
      }
    }
  });
  // Rótulos de bastones al final, ya con todas las barras y las corridas conocidas: sin encimarse ni tapar barras ajenas
  const ubicados = ubicarRotulosBarras(rotulos.map((q) => q.r), lineasBarra, cajasEtiqueta);
  rotulos.forEach(({ r, etiqueta, color }) => {
    const u = ubicados.get(r.id);
    if (!u) return;
    if (u.guia) linea(gBar, u.guia[0], u.guia[1], u.guia[2], u.guia[3], color, 0.5).attr("opacity", 0.75).attr("pointer-events", "none");
    conHalo(txt(gBar, u.x, u.y, etiqueta, { size: FS - 1.5, color })).attr("pointer-events", "none");
  });

  // Puntos de falla, por encima de barras y rótulos: ϕMn < Mu en la cara de un apoyo (sobre el apoyo) o en el vano
  const fallaEn = new Map<string, number>();
  const motivos = new Map<string, MotivoFalla[]>();
  const flexion = fallasFlexion(rec).sort((a, b) => b.exceso - a.exceso);
  flexion.forEach((f) => {
    if (!fallaEn.has(f.clave)) {
      const i = Number(f.clave.slice(1));
      fallaEn.set(f.clave, f.clave.startsWith("a") ? (pVis.apoyos_render[i].x_inicio + pVis.apoyos_render[i].x_fin) / 2 : f.x);
    }
    motivos.set(f.clave, [...(motivos.get(f.clave) ?? []), f]);
  });
  // Las demás verificaciones que no cumplen (ρmáx, cortante…): en el apoyo o a media luz, con su motivo
  const anotar = (f: FallaViga) => {
    const clave = f.apoyoIdx !== null ? `a${f.apoyoIdx}` : f.tramoIdx !== null ? `t${f.tramoIdx}` : null;
    if (clave === null) return null;
    if (!fallaEn.has(clave)) {
      const idx = f.apoyoIdx ?? f.tramoIdx!;
      const obj = f.apoyoIdx !== null ? pVis.apoyos_render[idx] : pVis.tramos_render[idx];
      fallaEn.set(clave, (obj.x_inicio + obj.x_fin) / 2);
    }
    motivos.set(clave, [...(motivos.get(clave) ?? []), f]);
    return clave;
  };
  fallas.filter((f) => !(f.esFlexion && flexion.length)).forEach(anotar);
  const conFalla = new Set(fallaEn.keys());
  // Los avisos (gancho que no cabe) van en ámbar, salvo que en ese punto también haya una falla
  avisos.forEach(anotar);
  const gFallas = g.append("g");
  fallaEn.forEach((x, clave) => {
    const cy = yTop - (clave.startsWith("a") ? 34 : 30);
    const esAviso = !conFalla.has(clave);
    const apagado = (motivos.get(clave) ?? []).every((m) => m.id && ignoradas.includes(m.id));
    const gPunto = gFallas.append("g").attr("class", "punto-falla").attr("data-x", e.X(x)).attr("data-y", cy).style("cursor", "pointer").attr("opacity", apagado ? 0.5 : 1);
    gPunto.append("circle").attr("r", 13).attr("fill", "transparent");
    const disco = gPunto.append("circle").attr("r", 7).attr("fill", apagado ? "#9ca3af" : esAviso ? "#d97706" : "#dc2626").attr("stroke", "#ffffff").attr("stroke-width", 1.2);
    gPunto.append("text").attr("text-anchor", "middle").attr("dy", "0.36em").attr("font-size", 10.5).attr("font-weight", 700)
      .attr("fill", "#ffffff").attr("pointer-events", "none").text("!");
    const abrir = (ev: MouseEvent, fija: boolean) => {
      const r = (ev.currentTarget as SVGGElement).getBoundingClientRect();
      cb.onPuntoFalla({ cx: r.left + r.width / 2, cy: r.top + r.height / 2, motivos: motivos.get(clave) ?? [], fija, aviso: esAviso });
    };
    gPunto.on("mouseenter", (ev: MouseEvent) => { disco.attr("r", 8.5); abrir(ev, false); })
      .on("mouseleave", () => { disco.attr("r", 7); cb.onSalirFalla(); })
      .on("mousedown", (ev: MouseEvent) => ev.stopPropagation())   // que el clic no se vuelva arrastre del dibujo
      .on("dblclick", (ev: MouseEvent) => ev.stopPropagation())
      .on("click", (ev: MouseEvent) => { ev.stopPropagation(); abrir(ev, true); });
  });
  if (ejesApoyo.length) {
    // Por detrás de todo, hasta el final del muñón inferior
    const gEje = g.insert("g", ":first-child").attr("pointer-events", "none");
    ejesApoyo.forEach((q) => linea(gEje, e.X(q.s), yBurbuja + R_EJE, e.X(q.s), yBot + 30, "var(--sb-text-dim)", 0.6, "10 3 2 3"));
  }
  y = yBot + 41;

  // Cadenas de cotas de bastones, con una línea de referencia hasta el extremo de cada barra; rótulos de estribos
  if (vd.cotas) {
    const gCot = g.insert("g", "g").attr("pointer-events", "none");
    cadenas.forEach((c) => {
      const yy = yCadena(c);
      linea(gCot, e.X(c.x_ref!), yy, e.X(c.x_ref!), Ye(c.y_ref!), "var(--sb-cota)", 0.5, "2 2");
      cotaH(gCot, e.X(c.x1), e.X(c.x2), yy, formatoCota(c.valor), c.cara === "inf");
    });
    y += 15 * filasDe("inf") + 14;
  }
  const fcViga = vigaDe(useBeamStore.getState().edificio, p.id_viga)?.viga.tramos[0]?.fc ?? 210;
  const conTraslapes = despieceConTraslapes(rec.barras, pVis, fcViga);
  estribosConTraslape(rec.estribos, conTraslapes, pVis, fcViga).forEach((er) => {
    const t = p.tramos_render[er.tramo_idx];
    const xc = e.X((t.x_inicio + t.x_fin) / 2);
    const suf = er.solo_izquierda ? "desde izq." : "c/ext";
    const prefR = er.n_ramas > 2 ? `${er.n_ramas}r ` : "1";
    const dist = `${distribucionEstribo(er)} ${suf}`;
    // La cantidad (er.n_estribos) queda para el metrado; el plano solo lleva la distribución
    const lineas = (t.x_fin - t.x_inicio) * e.sx > (dist.length + 16) * 4.6
      ? [`Estribos ${prefR}ø${er.diametro}: ${dist}`]
      : [`Estribos ${prefR}ø${er.diametro}:`, dist];
    // La separación en el traslape solo se ve con el despiece a la vista (no va al plano de AutoCAD)
    if (vd.despiece && er.s_traslape) lineas.push(`(@${formatoCota(er.s_traslape)} en traslape)`);
    const gLbl = g.append("g").style("cursor", "pointer")
      .on("click", (ev: MouseEvent) => {
        ev.stopPropagation();
        const r = svg.getBoundingClientRect();
        onEstribo({ tramoIdx: er.tramo_idx, px: ev.clientX - r.left, py: ev.clientY - r.top });
      });
    const colLbl = tramoEstriboActivo === er.tramo_idx ? "var(--sb-hover)" : "var(--sb-estribo-txt)";
    lineas.forEach((l, i) => txt(gLbl, xc, y + i * 11, l, { size: FS - 1, color: colLbl }));
  });
  y += 38;

  // Secciones transversales (las deflexiones se ven en su propio gráfico, más abajo)
  if (vd.secciones) {
    y = dibujarSecciones(g, secs, e, y, paneles.corte);
  }

  // Despiece
  if (vd.despiece) {
    y = dibujarDespiece(g, conTraslapes, e, y + 6, editadas, rec);
  }

  // Diagramas sincronizados
  if (vd.diagramas) {
    // La línea guía de los diagramas se repite sobre el alzado, en la misma abscisa
    const alzado: [number, number] = [yTop - 12, yBot + 12];
    y = dibujarMomentos(g, pVis, rec, e, y + 14, cb, paneles.momento, alzado);
    y = dibujarCortantes(g, pVis, p, rec, e, y + 18, cb, paneles.cortante, alzado);
    cb.onBase({ ancho: anchoDibujo + 10, alto: y + 8 });
    y = dibujarTorsion(g, pVis, rec, e, y + 18, paneles.torsion, cb);
    y = dibujarDeflexiones(g, pVis, p, rec, e, y + 18, paneles, cb);
  } else cb.onBase({ ancho: anchoDibujo + 10, alto: y + 8 });
  return y + 30;
}

/** «Sup.: ● 3ø3/4" + ○ 2ø5/8"»: como en la sección, bastones rellenos y corridas en anillo. */
function textoCara(g: G, x: number, y: number, s: SeccionTransversal, cara: "sup" | "inf") {
  const grupos = (corrida: boolean) => {
    const m = new Map<string, number>();
    s.varillas.filter((v) => v.cara === cara && v.tipo.startsWith("CORRIDA") === corrida && v.tipo !== "PIEL")
      .forEach((v) => m.set(v.diametro, (m.get(v.diametro) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => diamBarra(b[0]) - diamBarra(a[0])).map(([d, n]) => `${n}ø${d}`).join(" + ");
  };
  const partes = [{ t: grupos(false), c: "var(--sb-baston)", s: "● " }, { t: grupos(true), c: "var(--sb-corrida)", s: "○ " }].filter((q) => q.t);
  const t = g.append("text").attr("x", x).attr("y", y).attr("font-size", FS - 2).attr("fill", "var(--sb-cota)").attr("text-anchor", "middle");
  t.append("tspan").text(cara === "sup" ? "Sup.: " : "Inf.: ");
  partes.forEach((q, i) => {
    if (i) t.append("tspan").text(" + ");
    t.append("tspan").attr("fill", q.c).text(q.s);
    t.append("tspan").text(q.t);
  });
}

/** `corte`: sección resaltada desde su marca en el alzado; las demás quedan en gris. */
function dibujarSecciones(g: G, secs: SeccionTransversal[], e: Escalas, y0: number, corte: string | null): number {
  const n = secs.length;
  if (!n) return y0;
  const util = e.ancho - 40;
  const porFila = Math.max(3, Math.min(n, Math.floor(util / 110)));
  const slot = util / porFila;
  const hMax = Math.max(...secs.map((s) => s.h));
  const ala = 0.25, losa = 0.2;
  const ss = Math.min(68, (slot * 0.6) / Math.max(...secs.map((s) => s.b + 2 * ala)), 44 / hMax);
  const altoFila = hMax * ss + (secs.some((s) => s.texto_piel && !/^no requerido/i.test(s.texto_piel)) ? 81 : 72);
  secs.forEach((s, k) => {
    const fila = Math.floor(k / porFila);
    const cx = 20 + slot * ((k % porFila) + 0.5);
    const x0 = cx - (s.b * ss) / 2;
    const yT = y0 + 6 + fila * altoFila;
    const P = (px: number, py: number): [number, number] => [x0 + px * ss, yT + (s.h - py) * ss];
    // La sección elegida queda como siempre (sin marco ni fondo); las demás se apagan
    const activa = corte !== null && String(s.id_corte) === corte;
    const gS = g.append("g");
    if (corte !== null && !activa) gS.attr("opacity", 0.3).style("filter", "grayscale(1)");
    const contorno: [number, number][] = [P(-ala, s.h), P(s.b + ala, s.h), P(s.b + ala, s.h - losa), P(s.b, s.h - losa), P(s.b, 0), P(0, 0), P(0, s.h - losa), P(-ala, s.h - losa)];
    gS.append("polygon").attr("points", contorno.map((q) => q.join(",")).join(" ")).attr("fill", "var(--sb-section-fill)")
      .attr("stroke", "var(--sb-concrete-line)").attr("stroke-width", 0.6).attr("stroke-linejoin", "miter");
    // El alma continúa dentro de la losa
    [0, s.b].forEach((x) => linea(gS, ...P(x, s.h), ...P(x, s.h - losa), "var(--sb-concrete-line)", 0.4, "2 1.5"));
    // Estribo de esquinas redondeadas, concéntricas con las barras de esquina, y su gancho a 135°
    const xsE = s.estribo.map((q) => q[0]), ysE = s.estribo.map((q) => q[1]);
    const [ex0, ey0] = P(Math.min(...xsE), Math.max(...ysE)), [ex1, ey1] = P(Math.max(...xsE), Math.min(...ysE));
    // Barras dentro del estribo: la holgura incluye los grosores de ambas líneas y deja ver un filo entre ellas
    const { circulos, radioEstribo: radio } = acomodarBarras(
      s.varillas.map((v) => { const [cx, cy] = P(v.x, v.y); return { v, cx, cy, r: Math.max(0.72, v.r * ss * 0.6) }; }),
      ex0, ex1, ey0, ey1, 0.6);
    gS.append("rect").attr("x", ex0).attr("y", ey0).attr("width", ex1 - ex0).attr("height", ey1 - ey0).attr("rx", radio)
      .attr("fill", "none").attr("stroke", "var(--sb-text)").attr("stroke-width", 0.55);
    const largoG = Math.max(6.5, 0.1 * ss), sepG = Math.max(1, 0.016 * ss), c45 = Math.SQRT1_2;
    [-1, 1].forEach((q) => {
      const ax = ex0 + radio * 0.3 + q * sepG * c45 * 0.5, ay = ey0 + radio * 0.3 - q * sepG * c45 * 0.5;
      linea(gS, ax, ay, ax + largoG * c45, ay + largoG * c45, "var(--sb-text)", 0.55).attr("stroke-linecap", "round");
    });
    // Corridas como anillos y bastones rellenos, a su diámetro real
    circulos.forEach(({ v, cx: vx, cy: vy, r: rv }) => {
      const corrida = v.tipo.startsWith("CORRIDA"), color = corrida ? "var(--sb-corrida)" : v.tipo === "PIEL" ? "var(--sb-estribo)" : "var(--sb-baston)";
      gS.append("circle").attr("cx", vx).attr("cy", vy).attr("r", rv)
        .attr("fill", corrida ? "var(--sb-section-fill)" : color).attr("stroke", color).attr("stroke-width", 0.4);
    });
    const [xa, ya] = P(0, 0), [xb] = P(s.b, 0), [, yh] = P(0, s.h);
    const xBorde = P(s.b + ala, 0)[0], xr = xBorde + 12;
    // Líneas auxiliares cortas e iguales, separadas de la sección
    cotaH(gS, xa, xb, ya + 9, formatoCota(s.b), true, true);
    linea(gS, xr - 3, yh, xr + 3, yh, "var(--sb-cota)", 0.35);
    linea(gS, xr - 3, ya, xr + 3, ya, "var(--sb-cota)", 0.35);
    linea(gS, xr, yh, xr, ya, "var(--sb-cota)", 0.45);
    [yh, ya].forEach((y) => linea(gS, xr - 2, y + 2, xr + 2, y - 2, "var(--sb-cota)", 0.6));
    gS.append("text").attr("transform", `translate(${xr + 9},${(ya + yh) / 2}) rotate(-90)`).attr("font-size", FS - 1)
      .attr("fill", "var(--sb-cota)").attr("text-anchor", "middle").text(formatoCota(s.h));
    textoCara(gS, cx, ya + 31, s, "sup");
    textoCara(gS, cx, ya + 40, s, "inf");
    // Refuerzo de piel (E.060 10.6.7) o longitudinal de torsión, cuando se requiere
    const piel = s.texto_piel && !/^no requerido/i.test(s.texto_piel);
    if (piel) txt(gS, cx, ya + 49, `Lat: ${s.texto_piel}`, { size: FS - 1.5, color: "var(--sb-text-dim)" });
    txt(gS, cx, ya + (piel ? 61 : 52), `${s.id_corte} - ${s.id_corte}`, { size: FS - 0.5, color: "var(--sb-cut)", deco: "underline" });
  });
  return y0 + Math.ceil(n / porFila) * altoFila - 4;
}

/** px que se corre cada pieza que empalma respecto de la anterior (una barra sobre la otra). */
const DESFASE_TRASLAPE = 4;

function dibujarDespiece(g: G, barras: BarraDespiece[], e: Escalas, y0: number, editadas: Set<string>, rec: Recalculo): number {
  txt(g, MARGEN_X - 40, y0, "Despiece", { size: FS - 0.5, anchor: "start" });
  let y = y0 + 12;
  (["sup", "inf"] as const).forEach((cara) => {
    txt(g, MARGEN_X - 22, y, cara === "sup" ? "Acero superior" : "Acero inferior", { size: FS - 1.5, anchor: "start", color: "var(--sb-text-dim)" });
    y += 14;
    // Una barra empalmada escalonada da una fila por grupo; cada fila, sus piezas
    type Fila = { b: BarraDespiece; cantidad: number; piezas: { x0: number; x1: number; L: number }[]; traslapes: NonNullable<BarraDespiece["traslapes"]> };
    const lista: Fila[] = barras.filter((b) => b.cara === cara)
      .sort((a, b) => Number(!a.tipo.startsWith("CORRIDA")) - Number(!b.tipo.startsWith("CORRIDA")) || a.x_inicio - b.x_inicio)
      .flatMap((b) => (b.grupos_traslape?.length
        ? b.grupos_traslape.map((gr) => ({ b, cantidad: gr.cantidad, piezas: gr.piezas, traslapes: gr.traslapes }))
        : [{ b, cantidad: b.cantidad, piezas: [{ x0: b.x_inicio, x1: b.x_fin, L: b.longitud_total }], traslapes: [] }]));
    const conTraslape = lista.some((f) => f.traslapes.length);
    const alto = conTraslape ? 28 : 22;
    const filas: { fin: number }[] = [];
    const posFila = lista.map((f) => {
      let k = filas.findIndex((r) => r.fin + 0.4 < f.b.x_inicio);
      if (k < 0) { filas.push({ fin: f.b.x_fin }); k = filas.length - 1; } else filas[k].fin = f.b.x_fin;
      return k;
    });
    lista.forEach(({ b, cantidad, piezas, traslapes }, i) => {
      const yy = y + posFila[i] * alto + (conTraslape ? 14 : 8);
      const color = editadas.has(b.id_barra) && !rec.dcBarra[b.id_barra].cumple ? "var(--sb-fail)" : colorBarra(b);
      const x0 = e.X(b.x_inicio), x1 = e.X(b.x_fin);
      const s = cara === "sup" ? 1 : -1;
      const nombre = `${cantidad}ø${b.diametro.replace(/^Ø/, "")}${b.aviso_traslape?.includes("mecánico") ? " (empalme mecánico)" : ""}`;
      // Cada pieza con su rótulo y su largo recto, una corrida bajo la anterior (DESFASE) para que en el empalme se vea una
      // barra sobre la otra, como el detalle de traslapes; los ganchos en los extremos de la barra
      const yP = (k: number) => yy + (k % 2) * DESFASE_TRASLAPE;
      piezas.forEach((pz, k) => {
        const y = yP(k);
        let d = `M${e.X(pz.x0)},${y} L${e.X(pz.x1)},${y}`;
        if (k === 0 && b.gancho_inicio > 0) d = `M${e.X(pz.x0)},${y + s * 6} L${e.X(pz.x0)},${y} L${e.X(pz.x1)},${y}`;
        if (k === piezas.length - 1 && b.gancho_fin > 0) d += ` L${e.X(pz.x1)},${y + s * 6}`;
        g.append("path").attr("d", d).attr("fill", "none").attr("stroke", color).attr("stroke-width", 1.3);
        const xc = (e.X(pz.x0) + e.X(pz.x1)) / 2;
        txt(g, xc, yy - 3, `${nombre}  L = ${pz.L.toFixed(2)}`, { size: FS - 1.5, color });
        txt(g, xc, yy + DESFASE_TRASLAPE + 8, (pz.x1 - pz.x0).toFixed(2), { size: FS - 2.5, color: "var(--sb-text-dim)" });
      });
      // Empalme: las dos barras superpuestas con sus amarres (trazos oblicuos entre ellas) y la cota T encima
      traslapes.forEach((tr, k) => {
        const a = e.X(tr.x0), c = e.X(tr.x1), y0 = yP(k), y1 = yP(k + 1), yA = Math.min(y0, y1), yB = Math.max(y0, y1);
        for (let xr = a + 2; xr + 2 <= c; xr += 4) linea(g, xr, yA, xr + 2, yB, "var(--sb-text)", 0.8);
        const ya = yy - 11;
        linea(g, a, ya, c, ya, "var(--sb-text)", 0.8);
        [a, c].forEach((xx) => { linea(g, xx, ya - 3, xx, ya + 3, "var(--sb-text)", 0.8); linea(g, xx - 2, ya + 2, xx + 2, ya - 2, "var(--sb-text)", 0.8); });
        txt(g, (a + c) / 2, ya - 3, `T = ${tr.T.toFixed(2)} (${tr.claseB ? "B" : "A"})`, { size: FS - 2.5, color: "var(--sb-text)" });
      });
      if (b.gancho_inicio > 0) txt(g, x0 - 4, yy + 3, b.gancho_inicio.toFixed(2), { size: FS - 2.5, anchor: "end", color: "var(--sb-text-dim)" });
      if (b.gancho_fin > 0) txt(g, x1 + 4, yy + 3, b.gancho_fin.toFixed(2), { size: FS - 2.5, anchor: "start", color: "var(--sb-text-dim)" });
    });
    y += filas.length * alto + 10;
  });
  return y;
}

/**
 * Franja de un diagrama: la viga es una sola línea base (sin peralte) y se dibujan los muñones de las columnas y
 * placas; espacio `alto` arriba (−) y abajo (+).
 */
function marcoDiagrama(g: G, p: PayloadDiseno, e: Escalas, y0: number, alto: number): { yTop: number; yBot: number } {
  const yTop = y0 + alto + 6;
  const yBot = yTop;
  contornoViga(g, p, e, yTop, yBot, alto + 6, alto + 6, false);
  return { yTop, yBot };
}

/** y de un valor ≥ 0 medido desde la base: sentido −1 hacia arriba, +1 hacia abajo. */
const yDe = (base: number, v: number, k: number, sentido: 1 | -1) => base + sentido * v * k;

function areaDesde(g: G, e: Escalas, xs: number[], vals: number[], base: number, k: number, sentido: 1 | -1, fill: string, stroke: string) {
  const pts = [[e.X(xs[0]), base], ...xs.map((x, i) => [e.X(x), yDe(base, vals[i], k, sentido)]), [e.X(xs[xs.length - 1]), base]];
  g.append("polygon").attr("points", pts.map((q) => q.join(",")).join(" ")).attr("fill", fill).attr("stroke", "none");
  g.append("path").attr("d", xs.map((x, i) => `${i ? "L" : "M"}${e.X(x)},${yDe(base, vals[i], k, sentido)}`).join(" "))
    .attr("fill", "none").attr("stroke", stroke).attr("stroke-width", 1.2);
}

/**
 * Curva de capacidad continua: verde, en rojo los segmentos donde no alcanza la demanda. Con `escalones` (ϕVn, que cambia
 * de golpe con la separación de estribos) cada salto se dibuja vertical, a mitad de las dos estaciones que lo encierran.
 */
function curvaCapacidad(g: G, e: Escalas, xs: number[], cap: number[], dem: number[], base: number, k: number, sentido: 1 | -1,
                        escalones = false) {
  for (let i = 0; i < xs.length - 1; i++) {
    const color = cap[i] < dem[i] - 1e-3 || cap[i + 1] < dem[i + 1] - 1e-3 ? "var(--sb-fail)" : "var(--sb-phi)";
    const y0 = yDe(base, cap[i], k, sentido), y1 = yDe(base, cap[i + 1], k, sentido);
    if (escalones && Math.abs(cap[i + 1] - cap[i]) > 0.05) {
      const xm = e.X((xs[i] + xs[i + 1]) / 2);
      linea(g, e.X(xs[i]), y0, xm, y0, color, 1.4);
      linea(g, xm, y0, xm, y1, color, 1.4);
      linea(g, xm, y1, e.X(xs[i + 1]), y1, color, 1.4);
    } else linea(g, e.X(xs[i]), y0, e.X(xs[i + 1]), y1, color, 1.4);
  }
}

function leyenda(g: G, x: number, y: number, items: { color: string; texto: string; tipo: "area" | "linea"; dash?: string }[]) {
  items.forEach((it, i) => {
    const yy = y + i * 11;
    if (it.tipo === "area") g.append("rect").attr("x", x).attr("y", yy - 6).attr("width", 9).attr("height", 7).attr("fill", it.color).attr("fill-opacity", 0.6).attr("stroke", it.color);
    else linea(g, x, yy - 2.5, x + 9, yy - 2.5, it.color, 1.4, it.dash);
    txt(g, x + 13, yy, it.texto, { size: FS - 2, anchor: "start" });
  });
}

/**
 * Zona sensible del diagrama: línea guía + tooltip; en el de momentos, además, clic (memoria en el punto) y clic derecho
 * (menú de memoria). `alzado`: franja [y0, y1] del alzado donde se repite la línea guía, en la misma abscisa.
 */
function zonaInteractiva(g: G, p: PayloadDiseno, rec: Recalculo, e: Escalas, yA: number, yB: number,
                         cb: Callbacks, onTip: (t: TipDiag | null) => void, conMemoria = false, alzado?: [number, number]) {
  const guiaDiagrama = linea(g, 0, yA, 0, yB, "var(--sb-text-dim)", 0.6, "3 2");
  const guiaAlzado = alzado ? linea(g, 0, alzado[0], 0, alzado[1], "var(--sb-hover)", 0.8, "3 2") : null;
  const lineas = [guiaDiagrama, ...(guiaAlzado ? [guiaAlzado] : [])];
  lineas.forEach((l) => l.style("display", "none").attr("pointer-events", "none"));
  const guia = {
    style: (_: "display", v: string | null) => { lineas.forEach((l) => (v === null ? l.style("display", null) : l.style("display", v))); return guia; },
    attr: (k: "x1" | "x2", v: number) => { lineas.forEach((l) => l.attr(k, v)); return guia; },
  };
  const xMin = rec.curvas[0]?.x_global[0] ?? 0, xMax = rec.curvas[rec.curvas.length - 1]?.x_global.slice(-1)[0] ?? 0;
  const enX = (ev: MouseEvent) => {
    const [mx] = d3.pointer(ev);
    const r = (g.node()!.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    return { mx, x: (mx - MARGEN_X) / e.sx, px: ev.clientX - r.left, py: ev.clientY - r.top };
  };
  const zona = g.append("rect").attr("x", e.X(0)).attr("y", yA).attr("width", e.X(p.geometria_global.largo_total) - e.X(0))
    .attr("height", yB - yA).attr("fill", "transparent").style("cursor", "crosshair")
    .on("mousemove", (ev: MouseEvent) => {
      const q = enX(ev);
      if (q.x < xMin || q.x > xMax) { guia.style("display", "none"); onTip(null); return; }
      guia.attr("x1", q.mx).attr("x2", q.mx).style("display", null);
      onTip({ px: q.px, py: q.py, x: q.x });
    })
    .on("mouseleave", () => { guia.style("display", "none"); onTip(null); });
  if (!conMemoria) return;
  zona.on("click", (ev: MouseEvent) => { ev.stopPropagation(); cb.onMemoria(Math.max(0, enX(ev).x)); })
    .on("contextmenu", (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      const q = enX(ev);
      const c = rec.curvas.find((cv) => q.x >= cv.x_global[0] - 1e-6 && q.x <= cv.x_global[cv.x_global.length - 1] + 1e-6)
        ?? rec.curvas.reduce((a, cv) => (Math.abs((cv.x_global[0] + cv.x_global[cv.x_global.length - 1]) / 2 - q.x)
          < Math.abs((a.x_global[0] + a.x_global[a.x_global.length - 1]) / 2 - q.x) ? cv : a));
      onTip(null);
      cb.onMenuDiag({ px: q.px, py: q.py, x: Math.min(xMax, Math.max(xMin, q.x)), tramoIdx: c.tramo_idx });
    });
}

/** La línea de As máx aparece desde esta fracción de su momento. */
const CERCA_AS_MAX = 0.9;

/** «As,mín» o «As,máx» con subíndice, centrado en x; devuelve su caja para que ningún otro texto la tape. */
function rotuloAs(g: G, x: number, y: number, nombre: string, color: string): CajaTexto {
  const t = g.append("text").attr("x", x).attr("y", y).attr("font-size", FS - 2).attr("text-anchor", "middle").attr("fill", color).attr("font-style", "italic").attr("pointer-events", "none");
  t.append("tspan").text("A");
  t.append("tspan").attr("font-size", FS - 4).attr("dy", 2).text(`s,${nombre}`);
  return cajaTexto({ x, y: y + 2, anchor: "middle" }, 24, FS);
}

/** Polilínea (px) de una curva del diagrama. */
const trazoDe = (e: Escalas, xs: number[], vals: number[], base: number, k: number, sentido: 1 | -1): Trazo =>
  xs.map((x, i) => [e.X(x), yDe(base, vals[i], k, sentido)]);

/** Línea base y caras de los apoyos de un diagrama: los textos tampoco las cruzan. */
function trazosMarco(p: PayloadDiseno, e: Escalas, yBase: number, alto: number): Trazo[] {
  const ap = p.apoyos_render;
  return [
    [[e.X(ap[0].x_inicio), yBase], [e.X(ap[ap.length - 1].x_fin), yBase]],
    ...ap.flatMap((a) => [a.x_inicio, a.x_fin].map((x): Trazo => [[e.X(x), yBase - alto - 6], [e.X(x), yBase + alto + 6]])),
  ];
}

/** Valor de un diagrama por colocar: se prueba cada lugar en orden hasta uno que no toque curvas ni textos. */
interface ValorDiagrama { t: string; color: string; lugares: LugarTexto[] }

/** Lugares de un valor en el extremo de una curva (px, py); `desde` es 1 en el extremo izquierdo y −1 en el derecho. */
const lugaresExtremo = (px: number, py: number, desde: 1 | -1, arribaPrimero: boolean): LugarTexto[] => {
  const anchor = desde > 0 ? "start" : "end";
  const ys = arribaPrimero ? [py - 4, py + 11, py - 13, py + 20] : [py + 11, py - 4, py + 20, py - 13];
  return [3, 18, 34].flatMap((dx) => ys.map((y) => ({ x: px + desde * dx, y, anchor })));
};

/** Lugares de un valor (px, py) de un tramo que va de xa a xb (px): encima o debajo, y algo corrido a los lados, sin salir del tramo. */
const lugaresMedio = (px: number, py: number, arribaPrimero: boolean, xa: number, xb: number, t: string): LugarTexto[] => {
  const ys = arribaPrimero ? [py - 4, py + 11, py - 13, py + 20] : [py + 11, py - 4, py + 20, py - 13];
  const m = anchoTexto(t, FS - 2) / 2 + 3;
  const dentro = (x: number) => Math.min(Math.max(x, xa + m), Math.max(xa + m, xb - m));
  return [0, -28, 28, -56, 56].flatMap((dx) => ys.map((y) => ({ x: dentro(px + dx), y, anchor: "middle" as const })));
};

/** Escribe los valores de un diagrama sin tapar las curvas ni otros textos; un halo del color del fondo los separa de lo que quede cerca. */
function colocarValores(g: G, valores: ValorDiagrama[], trazos: Trazo[], ocupadas: CajaTexto[]) {
  valores.forEach((v) => {
    const l = ubicarRotulo(v.lugares, anchoTexto(v.t, FS - 2), FS - 2, trazos, ocupadas);
    txt(g, l.x, l.y, v.t, { size: FS - 2, anchor: l.anchor, color: v.color })
      .attr("stroke", "var(--sb-bg)").attr("stroke-width", 2.4).attr("stroke-linejoin", "round").attr("paint-order", "stroke").attr("pointer-events", "none");
  });
}

/** Señala sobre el alzado dónde ocurre cada falla: un óvalo sobre el acero, o un marco sobre los estribos o el apoyo. */
function dibujarResaltes(g: G, p: PayloadDiseno, m: MarcoAlzado, motivos: MotivoFalla[]) {
  const { e, yTop, yBot } = m;
  const LoDe = (k: number) => {
    const t = p.tramos_render[k];
    return Math.min((2 * t.h_cm) / 100, (t.x_fin - t.x_inicio) / 2);
  };
  const ovalo = (cx: number, cy: number, rx: number, ry: number) =>
    g.append("ellipse").attr("cx", cx).attr("cy", cy).attr("rx", rx).attr("ry", ry);
  const marco = (x0: number, x1: number, y0: number, y1: number) =>
    g.append("rect").attr("x", e.X(x0)).attr("y", y0).attr("width", Math.max(6, e.X(x1) - e.X(x0))).attr("height", y1 - y0).attr("rx", 4);
  const yCara = (cara?: "sup" | "inf") => (cara === "sup" ? yTop + 9 : cara === "inf" ? yBot - 9 : (yTop + yBot) / 2);
  motivos.forEach((q) => {
    const f = q as Partial<FallaViga>, lugar = q.lugar;
    if (!lugar) return;
    const k = f.tramoIdx ?? null, a = f.apoyoIdx ?? null;
    const tramos = k !== null ? [k] : p.tramos_render.map((_, i) => i);
    if (lugar.zona === "corrida") {
      // Sobre la etiqueta del acero corrido de cada tramo
      tramos.forEach((i) => {
        const t = p.tramos_render[i];
        ovalo(e.X((t.x_inicio + t.x_fin) / 2), lugar.cara === "sup" ? yTop - 6 : yBot + 6, 30, 11);
      });
    } else if (lugar.zona === "baston") {
      if (lugar.x !== undefined) { ovalo(e.X(lugar.x), yCara(lugar.cara), 24, 15); return; }
      tramos.forEach((i) => {
        const t = p.tramos_render[i], d = Math.min(0.5, (t.x_fin - t.x_inicio) / 4);
        const x = lugar.lado === "izq" ? t.x_inicio + d : lugar.lado === "der" ? t.x_fin - d : (t.x_inicio + t.x_fin) / 2;
        ovalo(e.X(x), yCara(lugar.cara), 28, 15);
      });
    } else if (lugar.zona === "estribos") {
      tramos.forEach((i) => {
        const t = p.tramos_render[i], Lo = LoDe(i);
        if (lugar.lado === "centro") marco(t.x_inicio + Lo, t.x_fin - Lo, yTop - 3, yBot + 3);
        if (lugar.lado !== "centro" && lugar.lado !== "der") marco(t.x_inicio, t.x_inicio + Lo, yTop - 3, yBot + 3);
        if (lugar.lado !== "centro" && lugar.lado !== "izq") marco(t.x_fin - Lo, t.x_fin, yTop - 3, yBot + 3);
      });
    } else if (lugar.zona === "apoyo" && a !== null) {
      const ap = p.apoyos_render[a];
      marco(ap.x_inicio, ap.x_fin, yTop - 18, yBot + 18);
    } else {
      tramos.forEach((i) => marco(p.tramos_render[i].x_inicio, p.tramos_render[i].x_fin, yTop - 3, yBot + 3));
    }
  });
  g.selectAll("ellipse, rect").attr("fill", "rgba(220, 38, 38, 0.08)").attr("stroke", "#dc2626").attr("stroke-width", 1.6).attr("stroke-dasharray", "5 3").attr("pointer-events", "none")
    .append("animate").attr("attributeName", "stroke-opacity").attr("values", "1;0.25;1").attr("dur", "1.2s").attr("repeatCount", "indefinite");
}

function dibujarMomentos(g: G, pVis: PayloadDiseno, rec: Recalculo, e: Escalas, y0: number, cb: Callbacks, abierta: boolean,
                         alzado: [number, number]): number {
  tituloPlegable(g, y0, "Momento flector", abierta, "", "var(--sb-text-dim)", () => cb.onTitulo("momento", !abierta));
  if (!abierta) return y0 + 6;
  const alto = 56;
  const { yTop, yBot } = marcoDiagrama(g, pVis, e, y0 + 10, alto);
  const curvas = rec.curvas;
  const maxM = Math.max(1, ...curvas.flatMap((c) => [
    ...c.Mu_neg.map(Math.abs), ...c.Mu_pos, ...c.phiMn_sup.map(Math.abs), ...c.phiMn_inf]));
  const k = alto / maxM;
  const secciones = seccionesDePayload(pVis);
  const sistema = pVis.viga.config.sistema_estructural;
  const trazos = trazosMarco(pVis, e, yTop, alto), ocupadas: CajaTexto[] = [], valores: ValorDiagrama[] = [];
  curvas.forEach((c) => {
    const xs = c.x_global;
    const muN = c.Mu_neg.map(Math.abs), muP = c.Mu_pos.map((v) => Math.max(0, v));
    // ϕMn real: incluye la pendiente del desarrollo (Ld) desde el punto de corte de cada barra
    const capN = c.phiMn_sup.map(Math.abs), capP = c.phiMn_inf.map(Math.abs);
    // Momento negativo: desde el borde superior de la viga hacia arriba
    areaDesde(g, e, xs, muN, yTop, k, -1, "var(--sb-mneg-fill)", "var(--sb-mneg-stroke)");
    curvaCapacidad(g, e, xs, capN, muN, yTop, k, -1);
    // Momento positivo: desde el borde inferior hacia abajo
    areaDesde(g, e, xs, muP, yBot, k, 1, "var(--sb-mpos-fill)", "var(--sb-mpos-stroke)");
    curvaCapacidad(g, e, xs, capP, muP, yBot, k, 1);
    trazos.push(trazoDe(e, xs, muN, yTop, k, -1), trazoDe(e, xs, capN, yTop, k, -1), trazoDe(e, xs, muP, yBot, k, 1), trazoDe(e, xs, capP, yBot, k, 1));

    const n = xs.length - 1, kc = Math.floor(n / 2);
    ([[0, 1], [n, -1]] as const).forEach(([i, desde]) => {
      if (muN[i] < 0.005) return;
      valores.push({ t: fmt2(muN[i]), color: "var(--sb-mneg-stroke)", lugares: lugaresExtremo(e.X(xs[i]), yDe(yTop, muN[i], k, -1), desde, false) });
    });
    const xa = e.X(xs[0]), xb = e.X(xs[n]);
    const medio = (v: number, i: number, base: number, sentido: 1 | -1, arriba: boolean, color: string) => {
      const t = fmt2(v);
      valores.push({ t, color, lugares: lugaresMedio(e.X(xs[i]), yDe(base, v, k, sentido), arriba, xa, xb, t) });
    };
    const kMax = muP.reduce((a, v, i) => (v > muP[a] ? i : a), 0);
    if (muP[kMax] > 0.005) medio(muP[kMax], kMax, yBot, 1, true, "var(--sb-mpos-stroke)");
    const fallaN = capN[kc] < muN[kc] - 1e-3, fallaP = capP[kc] < muP[kc] - 1e-3;
    medio(capN[kc], kc, yTop, -1, true, fallaN ? "var(--sb-fail)" : "var(--sb-phi)");
    medio(capP[kc], kc, yBot, 1, false, fallaP ? "var(--sb-fail)" : "var(--sb-phi)");

    // Lo que resiste la sección con As mínimo y máximo: solo si no se cumple o se está cerca del máximo, sin cambiar la escala
    const cfg = pVis.viga.config, s = secciones[c.tramo_idx], d = peralteEfectivo(cfg, s, 1.588, 1);
    const mMin = phiMnExacto(asMin(s.fc, s.fy, s.b, s.h, d, cfg.criterios_aci !== false), d, 0, 0, s, false);
    const mMax = phiMnExacto(rhoMax(s.fc, s.fy, sistema) * s.b * d, d, 0, 0, s, false);
    ([[yTop, -1, capN], [yBot, 1, capP]] as const).forEach(([base, sentido, cap]) => {
      // Sin los extremos del tramo: allí ϕMn baja por el desarrollo de las barras
      const interior = cap.slice(Math.ceil(n * 0.1), Math.floor(n * 0.9) + 1);
      const faltaMin = Math.min(...interior) < mMin - 1e-3, excedeMax = Math.max(...cap) > mMax + 1e-3, cercaMax = Math.max(...cap) >= CERCA_AS_MAX * mMax;
      ([["mín", mMin, faltaMin, faltaMin], ["máx", mMax, cercaMax, excedeMax]] as const).forEach(([nombre, m, ver, falla]) => {
        if (!ver || m > maxM * 1.15) return;
        const yy = yDe(base, m, k, sentido), color = falla ? "var(--sb-fail)" : "var(--sb-text-dim)";
        linea(g, e.X(xs[0]), yy, e.X(xs[n]), yy, color, 0.6, "3 3").attr("pointer-events", "none");
        trazos.push([[e.X(xs[0]), yy], [e.X(xs[n]), yy]]);
        // A 2/3 de la luz libre: arriba de la línea en el diagrama negativo y debajo en el positivo
        ocupadas.push(rotuloAs(g, e.X(xs[0] + (2 / 3) * (xs[n] - xs[0])), yy + (sentido < 0 ? -5 : 8), nombre, color));
      });
    });
  });
  colocarValores(g, valores, trazos, ocupadas);
  zonaInteractiva(g, pVis, rec, e, yTop - alto - 6, yBot + alto + 6, cb, cb.onTipMom, true, alzado);
  leyenda(g, e.X(pVis.geometria_global.largo_total) + 14, (yTop + yBot) / 2 - 11, [
    { color: "var(--sb-mneg-stroke)", texto: "M_{u} −", tipo: "area" }, { color: "var(--sb-mpos-stroke)", texto: "M_{u} +", tipo: "area" },
    { color: "var(--sb-phi)", texto: "ϕM_{n}", tipo: "linea" }]);
  return yBot + alto + 18;
}

/** Curvas de cortante por capacidad lineal a lo largo del tramo (sismo → y sismo ←). */
function cortanteCapacidadTramo(p: PayloadDiseno, rec: Recalculo, k: number, u: number) {
  const c = p.curvas_analiticas[k];
  const detT = p.detallado?.tramos?.[k];
  const cap = detT?.capacidades;
  const Ln = Math.max(0.1, (c.x_global[c.x_global.length - 1] ?? 1) - (c.x_global[0] ?? 0));
  const mn = (v: number) => Math.abs(v ?? 0) / 0.9;
  // Con los datos del motor (V1, V2 con Mpr y la gravedad amplificada de cada cara) la recta es la misma con la que se
  // diseñaron los estribos: la gravedad baja de cada cara a cero en el centro. Diseños antiguos: aproximación con Mn
  const est = detT?.estribos as { V1_cap?: number; V2_cap?: number; Vg_izq?: number; Vg_der?: number } | undefined;
  const exacto = est?.V1_cap !== undefined && est.V2_cap !== undefined && est.Vg_izq !== undefined && est.Vg_der !== undefined;
  const vCapID = exacto ? est!.V2_cap! : cap ? (mn(cap.izq.phiMn_inf) + mn(cap.der.phiMn_sup)) / Ln : c.Ve_der * 0.5;
  const vCapDI = exacto ? est!.V1_cap! : cap ? (mn(cap.izq.phiMn_sup) + mn(cap.der.phiMn_inf)) / Ln : c.Ve_izq * 0.5;
  const vgIzq = exacto ? est!.Vg_izq! : Math.max(0, c.Ve_izq - vCapDI);
  const vgDer = exacto ? est!.Vg_der! : Math.max(0, c.Ve_der - vCapID);
  const vgU = exacto ? -vgIzq * Math.max(0, 1 - 2 * u) + vgDer * Math.max(0, 2 * u - 1) : -vgIzq * (1 - u) + vgDer * u;
  // Con barras editadas la capacidad cambia: la gravedad sigue igual y (Mi + Md)/Ln sale de las caras recalculadas
  const r = rec.curvas[k], n = r.x_global.length - 1;
  // En pórticos el cambio pasa de Mn a Mpr con un factor 1.25, que basta para seguir la edición en el diagrama
  const fp = p.viga.config.sistema_estructural === "porticos" ? 1.25 : 1;
  const vCapIDr = rec.editado ? vCapID + (fp * (mn(r.phiMn_inf[0]) + mn(r.phiMn_sup[n])) - fp * (cap ? mn(cap.izq.phiMn_inf) + mn(cap.der.phiMn_sup) : 0)) / Ln : vCapID;
  const vCapDIr = rec.editado ? vCapDI + (fp * (mn(r.phiMn_sup[0]) + mn(r.phiMn_inf[n])) - fp * (cap ? mn(cap.izq.phiMn_sup) + mn(cap.der.phiMn_inf) : 0)) / Ln : vCapDI;
  const vSismoDer = vgU + vCapIDr;   // sismo → (positivo hacia extremo derecho)
  const vSismoIzq = vgU - vCapDIr;   // sismo ← (negativo hacia extremo izquierdo)
  return { vSismoDer, vSismoIzq, vgU, vCapAbs: Math.max(Math.abs(vSismoDer), Math.abs(vSismoIzq)) };
}

/** Parte de la recta (x0,v0)–(x1,v1) con el signo pedido, en valor absoluto. */
function tramoConSigno(x0: number, v0: number, x1: number, v1: number, signo: 1 | -1): [number, number, number, number] | null {
  const a = signo * v0, b = signo * v1;
  if (a <= 0 && b <= 0) return null;
  if (a >= 0 && b >= 0) return [x0, a, x1, b];
  const xc = x0 + ((x1 - x0) * a) / (a - b);
  return a > 0 ? [x0, a, xc, 0] : [xc, 0, x1, b];
}

function dibujarCortantes(g: G, pVis: PayloadDiseno, p: PayloadDiseno, rec: Recalculo, e: Escalas, y0: number, cb: Callbacks,
                          abierta: boolean, alzado: [number, number]): number {
  tituloPlegable(g, y0, "Cortante de diseño", abierta, "", "var(--sb-text-dim)", () => cb.onTitulo("cortante", !abierta));
  if (!abierta) return y0 + 6;
  const alto = 52;
  const { yTop, yBot } = marcoDiagrama(g, pVis, e, y0 + 10, alto);
  const curvas = rec.curvas;
  const maxV = Math.max(1, ...curvas.flatMap((c) => [...c.Vu_max.map(Math.abs), ...c.Vu_min.map(Math.abs), ...c.phiVn, c.Ve_izq, c.Ve_der]));
  const k = alto / maxV;
  const trazos = trazosMarco(pVis, e, yTop, alto), ocupadas: CajaTexto[] = [], valores: ValorDiagrama[] = [];

  curvas.forEach((c) => {
    const xs = c.x_global;
    const vPos = c.Vu_max.map((v) => Math.max(0, v)), vNeg = c.Vu_min.map((v) => Math.abs(Math.min(0, v)));
    // Positivos desde el borde superior hacia arriba; negativos desde el inferior hacia abajo
    areaDesde(g, e, xs, vPos, yTop, k, -1, "var(--sb-mpos-fill)", "var(--sb-mpos-stroke)");
    areaDesde(g, e, xs, vNeg, yBot, k, 1, "var(--sb-mneg-fill)", "var(--sb-mneg-stroke)");
    curvaCapacidad(g, e, xs, c.phiVn, vPos, yTop, k, -1, true);
    curvaCapacidad(g, e, xs, c.phiVn, vNeg, yBot, k, 1, true);

    const x0 = xs[0], x1 = xs[xs.length - 1];
    // Ve de cada sentido del sismo, por tramos rectos (la gravedad cambia de pendiente en el centro); solo su parte con signo
    const us = [...Array.from({ length: 20 }, (_, i) => i / 20), 0.5, 1].sort((a, b) => a - b);
    const caps = us.map((u) => cortanteCapacidadTramo(p, rec, c.tramo_idx, u));
    const segs = (clave: "vSismoDer" | "vSismoIzq", signo: 1 | -1) => us.slice(0, -1).flatMap((u, i) => {
      const s = tramoConSigno(x0 + u * (x1 - x0), caps[i][clave], x0 + us[i + 1] * (x1 - x0), caps[i + 1][clave], signo);
      return s ? [s] : [];
    });
    const sDerT = segs("vSismoDer", 1), sIzqT = segs("vSismoIzq", -1);
    sDerT.forEach((s) => linea(g, e.X(s[0]), yDe(yTop, s[1], k, -1), e.X(s[2]), yDe(yTop, s[3], k, -1), "var(--sb-vcap1)", 1.15));
    sIzqT.forEach((s) => linea(g, e.X(s[0]), yDe(yBot, s[1], k, 1), e.X(s[2]), yDe(yBot, s[3], k, 1), "var(--sb-vcap2)", 1.15));
    trazos.push(trazoDe(e, xs, vPos, yTop, k, -1), trazoDe(e, xs, vNeg, yBot, k, 1), trazoDe(e, xs, c.phiVn, yTop, k, -1), trazoDe(e, xs, c.phiVn, yBot, k, 1));
    sDerT.forEach((s) => trazos.push([[e.X(s[0]), yDe(yTop, s[1], k, -1)], [e.X(s[2]), yDe(yTop, s[3], k, -1)]]));
    sIzqT.forEach((s) => trazos.push([[e.X(s[0]), yDe(yBot, s[1], k, 1)], [e.X(s[2]), yDe(yBot, s[3], k, 1)]]));

    const n = xs.length - 1, kc = Math.floor(n / 2);
    const extremo = (v: number, i: number, desde: 1 | -1, base: number, sentido: 1 | -1, color: string) => {
      if (v > 0.005) valores.push({ t: fmt2(v), color, lugares: lugaresExtremo(e.X(xs[i]), yDe(base, v, k, sentido), desde, sentido < 0) });
    };
    extremo(vNeg[0], 0, 1, yBot, 1, "var(--sb-mneg-stroke)");
    extremo(vPos[n], n, -1, yTop, -1, "var(--sb-mpos-stroke)");
    extremo(vPos[0], 0, 1, yTop, -1, "var(--sb-mpos-stroke)");
    extremo(vNeg[n], n, -1, yBot, 1, "var(--sb-mneg-stroke)");
    const tVn = fmt2(c.phiVn[kc]);
    valores.push({ t: tVn, color: "var(--sb-phi)", lugares: lugaresMedio(e.X((x0 + x1) / 2), yDe(yTop, c.phiVn[kc], k, -1), true, e.X(x0), e.X(x1), tVn) });
    if (Math.abs(c.phiVn[0] - c.phiVn[kc]) > 0.05) extremo(c.phiVn[0], 0, 1, yTop, -1, "var(--sb-phi)");
    if (Math.abs(c.phiVn[n] - c.phiVn[kc]) > 0.05) extremo(c.phiVn[n], n, -1, yTop, -1, "var(--sb-phi)");
  });
  colocarValores(g, valores, trazos, ocupadas);

  zonaInteractiva(g, pVis, rec, e, yTop - alto, yBot + alto, cb, cb.onTipCor, false, alzado);
  leyenda(g, e.X(pVis.geometria_global.largo_total) + 14, (yTop + yBot) / 2 - 22, [
    { color: "var(--sb-mpos-stroke)", texto: "V_{u} +", tipo: "area" },
    { color: "var(--sb-mneg-stroke)", texto: "V_{u} −", tipo: "area" },
    { color: "var(--sb-phi)", texto: "ϕV_{n}", tipo: "linea" },
    { color: "var(--sb-vcap1)", texto: "V_{e} →", tipo: "linea", dash: "3 2" },
    { color: "var(--sb-vcap2)", texto: "V_{e} ←", tipo: "linea", dash: "3 2" },
  ]);
  return yBot + alto + 14;
}

/** Título de una sección plegable: flecha, nombre y su estado al costado; clic para abrir o cerrar. */
function tituloPlegable(g: G, y: number, texto: string, abierta: boolean, estado: string, colorEstado: string, onClic?: () => void) {
  const gt = g.append("g");
  const t = `${onClic ? (abierta ? "▾ " : "▸ ") : ""}${texto}`;
  const ancho = anchoTexto(t, FS - 1.5);
  txt(gt, MARGEN_X - 20, y, t, { size: FS - 1.5, anchor: "start", color: "var(--sb-text-dim)" });
  if (estado) txt(gt, MARGEN_X - 20 + ancho + 8, y, estado, { size: FS - 2, anchor: "start", color: colorEstado });
  if (!onClic) return;
  gt.insert("rect", ":first-child").attr("x", MARGEN_X - 24).attr("y", y - FS).attr("width", ancho + 16 + anchoTexto(estado, FS - 2))
    .attr("height", FS + 5).attr("fill", "transparent");
  gt.style("cursor", "pointer").on("click", (ev: MouseEvent) => { ev.stopPropagation(); onClic(); })
    .append("title").text(abierta ? "Clic para ocultar" : "Clic para mostrar");
}

/**
 * Torsión (E.060 11.6): envolvente |Tu| con ϕTth (umbral, bajo el cual se desprecia), ϕTcr (fisuración) y ϕTn de los
 * estribos cerrados colocados. Si en ningún tramo Tu supera el umbral, solo se muestra el título salvo que se abra.
 */
function dibujarTorsion(g: G, pVis: PayloadDiseno, rec: Recalculo, e: Escalas, y0: number, abierta: boolean | null, cb: Callbacks): number {
  const secs = seccionesDePayload(pVis);
  const datos = rec.curvas.flatMap((c) => {
    if (!c.Tu_max || !c.Tu_min) return [];
    const s = secs[c.tramo_idx], er = rec.estribos[c.tramo_idx], tr = pVis.tramos_render[c.tramo_idx];
    const pr = propiedadesTorsion(s.fc, s.fy, s.b, s.h, s.rec_libre, er ? diamBarra(er.diametro) || s.db_estribo : s.db_estribo);
    const tu = c.Tu_max.map((v, i) => Math.max(Math.abs(v), Math.abs(c.Tu_min![i] ?? 0)));
    const tn = c.x_global.map((x) => {
      if (!er || !tr) return 0;
      const dCara = er.solo_izquierda ? x - tr.x_inicio : Math.min(x - tr.x_inicio, tr.x_fin - x);
      return pr.phiTn(areaBarra(er.diametro), Math.max(2, separacionEstribo(er, dCara) * 100));
    });
    return [{ xs: c.x_global, tu, tn, umbral: pr.umbral, tcr: pr.phiTcr }];
  });
  const tuMax = Math.max(0, ...datos.flatMap((d) => d.tu));
  const despreciable = datos.every((d) => Math.max(...d.tu) <= d.umbral + 1e-6);
  const mostrar = datos.length > 0 && (abierta ?? !despreciable);
  const estado = !datos.length ? "· el modelo no trae el torsor" : despreciable
    ? `· despreciable: T_{u} máx = ${fmt2(tuMax)} ≤ ϕT_{th}` : `· T_{u} máx = ${fmt2(tuMax)} tonf·m supera ϕT_{th}`;
  tituloPlegable(g, y0, "Torsión", mostrar, estado, despreciable ? "var(--sb-text-dim)" : "#d97706",
    datos.length ? () => cb.onTitulo("torsion", !mostrar) : undefined);
  if (!mostrar) return y0 + 6;

  const alto = 46, yBase = y0 + 10 + alto + 6;
  contornoViga(g, pVis, e, yBase, yBase, alto + 6, 8, false);
  // La escala la fijan Tu y ϕTcr: ϕTn suele ser mucho mayor y se corta arriba con su valor escrito
  const ref = Math.max(0.01, ...datos.flatMap((d) => [...d.tu, d.tcr])) * 1.15, k = alto / ref, tope = ref * 1.05;
  const ap = pVis.apoyos_render;
  const trazos: Trazo[] = [[[e.X(ap[0].x_inicio), yBase], [e.X(ap[ap.length - 1].x_fin), yBase]]], valores: ValorDiagrama[] = [];
  datos.forEach((d) => {
    const { xs } = d, n = xs.length - 1, kc = Math.floor(n / 2), xa = e.X(xs[0]), xb = e.X(xs[n]);
    const tnVis = d.tn.map((v) => Math.min(v, tope));
    areaDesde(g, e, xs, d.tu, yBase, k, -1, "var(--sb-mneg-fill)", "var(--sb-mneg-stroke)");
    curvaCapacidad(g, e, xs, tnVis, d.tu, yBase, k, -1, true);
    ([[d.tcr, "#d97706", "5 3", "ϕT_{cr}"], [d.umbral, "var(--sb-text-dim)", "2 2", "ϕT_{th}"]] as const).forEach(([v, color, dash, nombre]) => {
      const yy = yDe(yBase, v, k, -1);
      linea(g, xa, yy, xb, yy, color, 0.8, dash).attr("pointer-events", "none");
      trazos.push([[xa, yy], [xb, yy]]);
      valores.push({ t: `${nombre} ${fmt2(v)}`, color, lugares: lugaresExtremo(xa, yy, 1, true) });
    });
    trazos.push(trazoDe(e, xs, d.tu, yBase, k, -1), trazoDe(e, xs, tnVis, yBase, k, -1));
    const iMax = d.tu.reduce((a, v, i) => (v > d.tu[a] ? i : a), 0);
    if (d.tu[iMax] > 0.005) {
      const t = fmt2(d.tu[iMax]);
      valores.push({ t, color: "var(--sb-mneg-stroke)", lugares: lugaresMedio(e.X(xs[iMax]), yDe(yBase, d.tu[iMax], k, -1), true, xa, xb, t) });
    }
    const t = `ϕT_{n} ${fmt2(d.tn[kc])}`;
    valores.push({ t, color: d.tn[kc] < d.tu[kc] ? "var(--sb-fail)" : "var(--sb-phi)", lugares: lugaresMedio((xa + xb) / 2, yDe(yBase, tnVis[kc], k, -1), false, xa, xb, t) });
  });
  colocarValores(g, valores, trazos, []);
  leyenda(g, e.X(pVis.geometria_global.largo_total) + 14, yBase - alto + 4, [
    { color: "var(--sb-mneg-stroke)", texto: "|T_{u}|", tipo: "area" },
    { color: "var(--sb-phi)", texto: "ϕT_{n}", tipo: "linea" },
    { color: "#d97706", texto: "ϕT_{cr}", tipo: "linea", dash: "5 3" },
    { color: "var(--sb-text-dim)", texto: "ϕT_{th}", tipo: "linea", dash: "2 2" },
  ]);
  return yBase + 16;
}

/**
 * Deflexiones en servicio (E.060 9.6): se calculan al abrir la sección. Deformada de cada tramo, una a la vez (inmediata
 * por CV o diferida + CV), con el límite que le fija el caso de la tabla 9.2 elegido para ese tramo.
 */
function dibujarDeflexiones(g: G, pVis: PayloadDiseno, p: PayloadDiseno, rec: Recalculo, e: Escalas, y0: number, paneles: Paneles, cb: Callbacks): number {
  const def = paneles.deflexion ? verificarDeflexionViga(p, rec, paneles.casos) : null;
  // Abierta, el estado va después del selector de deflexión
  tituloPlegable(g, y0, "Deflexiones", !!def, def ? "" : "· E.060 9.6", "var(--sb-text-dim)", () => cb.onTitulo("deflexion", !def));
  if (!def) return y0 + 6;

  // Una deflexión a la vez, con su límite y su parte de la tabla 9.2
  const inm = paneles.tipoDeflexion === "inmediata";
  const COLOR = inm ? "var(--sb-mpos-stroke)" : "#ea580c";
  const datos = def.tramos.map((dt) => ({
    dt, vs: inm ? dt.curva.cv : dt.curva.dif, delta: inm ? dt.delta_cv_mm : dt.delta_dif_mm,
    lim: inm ? dt.lim_inm_mm : dt.lim_dif_mm, den: inm ? dt.den_inm : dt.den_dif,
  }));
  const cumple = datos.every((q) => q.lim === null || q.delta <= q.lim + 1e-3);

  // Selector junto al título: «Inmediata | Diferida»
  const svg = g.node()!.ownerSVGElement as SVGSVGElement;
  let xs = MARGEN_X - 20 + anchoTexto("▾ Deflexiones", FS - 1.5) + 10;
  (["inmediata", "diferida"] as const).forEach((t) => {
    const activo = paneles.tipoDeflexion === t, texto = t === "inmediata" ? "Inmediata" : "Diferida";
    const gs = g.append("g").style("cursor", activo ? "default" : "pointer").on("click", (ev: MouseEvent) => { ev.stopPropagation(); if (!activo) cb.onTipoDeflexion(t); });
    const w = anchoTexto(texto, FS - 2) + 10;
    gs.append("rect").attr("x", xs).attr("y", y0 - FS + 1).attr("width", w).attr("height", FS + 4).attr("rx", 2)
      .attr("fill", activo ? "var(--sb-hover-ui)" : "transparent").attr("stroke", activo ? "var(--sb-border-strong)" : "var(--sb-border)").attr("stroke-width", 0.6);
    txt(gs, xs + w / 2, y0, texto, { size: FS - 2, color: activo ? "var(--sb-text)" : "var(--sb-text-dim)", weight: activo ? "600" : "normal" })
      .append("title").text(t === "inmediata" ? "Deflexión inmediata por carga viva" : "Deflexión diferida por cargas sostenidas más la inmediata por carga viva");
    xs += w + 2;
  });
  txt(g, xs + 6, y0, `· ${cumple ? "cumple" : "no cumple"}`, { size: FS - 2, anchor: "start", color: cumple ? "var(--sb-ok)" : "var(--sb-fail)" });

  // Lo que fija el límite en cada tramo: piso o techo (inmediata), o los elementos que soporta (diferida); clic para cambiarlo
  const ocupadas: CajaTexto[] = [];
  datos.forEach(({ dt }) => {
    const t = pVis.tramos_render[dt.tramo_idx], xc = e.X((t.x_inicio + t.x_fin) / 2);
    const nombre = inm ? (dt.caso.techo ? "Techo plano" : "Piso")
      : dt.caso.elementos === "danables" ? "Elementos que pueden dañarse" : dt.caso.elementos === "no_danables" ? "Elementos que no se dañan" : "Sin elementos ligados: no se limita";
    const texto = `${nombre} ▾`;
    const gc = g.append("g").style("cursor", "pointer").on("click", (ev: MouseEvent) => {
      ev.stopPropagation();
      const r = svg.getBoundingClientRect();
      cb.onCasoDeflexion({ px: ev.clientX - r.left, py: ev.clientY - r.top, tramoIdx: dt.tramo_idx, tipo: paneles.tipoDeflexion });
    });
    txt(gc, xc, y0 + 16, texto, { size: FS - 2, color: "var(--sb-hover)" })
      .append("title").text("Caso de la tabla 9.2 que fija el límite en este tramo");
    ocupadas.push(cajaTexto({ x: xc, y: y0 + 16, anchor: "middle" }, anchoTexto(texto, FS - 2), FS));
  });

  const alto = 50, yBase = y0 + 32;
  contornoViga(g, pVis, e, yBase, yBase, 8, alto + 6, false);
  const ref = Math.max(0.1, ...datos.flatMap((q) => [...q.vs, q.lim ?? 0])) * 1.08, k = alto / ref;
  const ap = pVis.apoyos_render;
  const trazos: Trazo[] = [[[e.X(ap[0].x_inicio), yBase], [e.X(ap[ap.length - 1].x_fin), yBase]]], valores: ValorDiagrama[] = [];
  datos.forEach(({ dt, vs, delta, lim, den }) => {
    const { x } = dt.curva, n = x.length - 1, xa = e.X(x[0]), xb = e.X(x[n]);
    const excede = lim !== null && delta > lim + 1e-3;
    g.append("path").attr("d", x.map((xx, i) => `${i ? "L" : "M"}${e.X(xx)},${yDe(yBase, vs[i], k, 1)}`).join(" "))
      .attr("fill", "none").attr("stroke", excede ? "var(--sb-fail)" : COLOR).attr("stroke-width", 1.4).attr("pointer-events", "none");
    trazos.push(trazoDe(e, x, vs, yBase, k, 1));
    if (lim !== null && den !== null) {
      const yy = yDe(yBase, lim, k, 1), c = excede ? "var(--sb-fail)" : COLOR;
      linea(g, xa, yy, xb, yy, c, 0.8, "5 3").attr("pointer-events", "none");
      trazos.push([[xa, yy], [xb, yy]]);
      valores.push({ t: `L/${den} = ${lim.toFixed(1)} mm`, color: c, lugares: lugaresExtremo(xb, yy, -1, false) });
    }
    const kc = Math.floor(n / 2), t = `${delta.toFixed(1)} mm`;
    valores.push({ t, color: excede ? "var(--sb-fail)" : COLOR, lugares: lugaresMedio(e.X(x[kc]), yDe(yBase, vs[kc], k, 1), false, xa, xb, t) });
  });
  colocarValores(g, valores, trazos, ocupadas);
  leyenda(g, e.X(pVis.geometria_global.largo_total) + 14, yBase + 8, [
    { color: COLOR, texto: inm ? "Δ_{CV}" : "Δ_{dif} + Δ_{CV}", tipo: "linea" },
    { color: COLOR, texto: "límite", tipo: "linea", dash: "5 3" },
  ]);
  return yBase + alto + 14;
}

export function DetalladoView() {
  const svgRef = useRef<SVGSVGElement>(null);
  const contRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const transformRef = useRef<d3.ZoomTransform>(d3.zoomIdentity);
  /** Vista base (del título al cortante): lo que encuadra el botón y el doble clic, abiertas o no la torsión y las deflexiones. */
  const baseRef = useRef({ ancho: 0, alto: 0 });
  const encuadrar = () => {
    const svg = svgRef.current, zoom = zoomRef.current, b = baseRef.current;
    if (!svg || !zoom || b.ancho <= 0 || b.alto <= 0) return;
    const w = svg.clientWidth, h = svg.clientHeight;
    const k = Math.min(10, Math.max(0.25, Math.min(w / b.ancho, h / b.alto) * 0.98));
    const t = d3.zoomIdentity.translate((w - b.ancho * k) / 2, Math.max(0, (h - b.alto * k) / 2)).scale(k);
    d3.select(svg).transition().duration(200).call(zoom.transform, t);
  };
  const encuadrarRef = useRef(encuadrar);
  encuadrarRef.current = encuadrar;
  const [ancho, setAncho] = useState(800);
  const [altoPanel, setAltoPanel] = useState(700);
  const [clic, setClic] = useState<BarraClic | null>(null);
  const [estriboClic, setEstriboClic] = useState<EstriboClic | null>(null);
  const [menu, setMenu] = useState<BarraClic | null>(null);
  const [tipMom, setTipMom] = useState<TipDiag | null>(null);
  const [tipCor, setTipCor] = useState<TipDiag | null>(null);
  const [menuDiag, setMenuDiag] = useState<MenuDiag | null>(null);
  const [menuAlzado, setMenuAlzado] = useState<MenuAlzado | null>(null);
  const [tipFalla, setTipFalla] = useState<TipFalla | null>(null);
  const [momentoAbierto, setMomentoAbierto] = useState(true);
  const [cortanteAbierto, setCortanteAbierto] = useState(true);
  const [torsionAbierta, setTorsionAbierta] = useState<boolean | null>(null);
  const [deflexionAbierta, setDeflexionAbierta] = useState(false);
  const [tipoDeflexion, setTipoDeflexion] = useState<TipoDeflexion>("inmediata");
  const [menuCaso, setMenuCaso] = useState<MenuCaso | null>(null);
  const [corte, setCorte] = useState<string | null>(null);
  const casosViga = useBeamStore((s) => (s.vigaActiva ? s.casosDeflexion[s.vigaActiva] : undefined));
  const setCasoDeflexion = useBeamStore((s) => s.setCasoDeflexion);
  const timerTip = useRef<number | undefined>(undefined);
  const offsets = useBeamStore((s) => s.offsetsApoyos);
  const editarBarra = useBeamStore((s) => s.editarBarra);
  const setMensaje = useBeamStore((s) => s.setMensaje);

  const abrirCorte = useBeamStore((s) => s.abrirCorte);
  const idViga = useBeamStore((s) => s.vigaActiva);
  const ed = useBeamStore((s) => s.edificio);
  const p = useBeamStore((s) => (s.vigaActiva ? s.disenos[s.vigaActiva] : undefined));
  const ediciones = useBeamStore((s) => (s.vigaActiva ? s.ediciones[s.vigaActiva] : undefined));
  const edicionesEstribos = useBeamStore((s) => (s.vigaActiva ? s.edicionesEstribos[s.vigaActiva] : undefined));
  const vd = useBeamStore((s) => s.vistaDetalle);
  const pestanaActiva = useBeamStore((s) => s.pestanaIzq === "detallado" && s.detalladoAbierto);
  const tema = useBeamStore((s) => s.tema);
  const ocupado = useBeamStore((s) => s.ocupado);
  const abrirModal = useBeamStore((s) => s.abrirModal);

  const rec = useMemo(
    () => (p ? recalcularCapacidad(p, ediciones ?? {}, edicionesEstribos ?? {}) : null),
    [p, ediciones, edicionesEstribos],
  );
  const secs = useMemo(() => (p && rec ? seccionesEditadas(p, rec.barras, rec.estribos) : []), [p, rec]);
  const config = useBeamStore((s) => s.config);
  const fallas = useMemo(() => {
    const viga = vigaDe(ed, idViga);
    if (!p || !rec || !viga) return [];
    return fallasDeViga(p, rec, { edB: ediciones ?? {}, edE: edicionesEstribos ?? {}, sistema: sistemaDeViga(config, useBeamStore.getState().edificio, viga) });
  }, [p, rec, ed, idViga, ediciones, edicionesEstribos, config]);
  const avisos = useMemo(() => (p && rec ? avisosDeViga(p, rec) : []), [p, rec]);
  const [verFallas, setVerFallas] = useState(false);
  const ignoradas = useBeamStore((s) => (s.vigaActiva ? s.ignoradas[s.vigaActiva] : undefined));
  const listaIgnoradas = useMemo(() => ignoradas ?? [], [ignoradas]);
  const viva = (m: MotivoFalla) => !m.id || !listaIgnoradas.includes(m.id);
  const fallasVivas = fallas.filter(viva).length, avisosVivos = avisos.filter(viva).length, apagadas = fallas.length + avisos.length - fallasVivas - avisosVivos;
  /** Fallas señaladas sobre el dibujo, tras pulsar un punto o una fila de la lista. */
  const [resalte, setResalte] = useState<MotivoFalla[]>([]);
  const marcoRef = useRef<MarcoAlzado | null>(null);
  const [posLista, setPosLista] = useState({ x: 6, y: 6 });
  const arrastreLista = useRef<{ x: number; y: number } | null>(null);
  // Dibujo en el modelo físico, como el envío a AutoCAD: muñones y concreto con las caras reales (punto de inserción de
  // ETABS, columnas movidas en planta, muros unidos) y el acero y los estribos medidos desde esas caras
  const fisico = useMemo(() => {
    const viga = vigaDe(ed, idViga);
    return p && viga && ed ? dibujoFisico(p, viga, ed, offsets) : null;
  }, [p, ed, idViga, offsets]);
  const pVis = fisico?.pVis ?? p;
  const recVis = useMemo(() => (rec && fisico ? recalculoFisico(rec, fisico.mapa) : rec), [rec, fisico]);
  const secsVis = useMemo(() => (fisico ? seccionesFisicas(secs, fisico.mapa) : secs), [secs, fisico]);

  useEffect(() => {
    const el = contRef.current;
    if (!el) return;
    const medir = () => {
      setAncho(Math.max(600, el.clientWidth));
      setAltoPanel(Math.max(300, el.clientHeight));
    };
    medir();
    // Mientras se arrastra un divisor o se cambia el tamaño de la ventana, el dibujo (que D3 rehace completo) se
    // actualiza una sola vez al detenerse, no en cada píxel
    let espera = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(espera);
      espera = window.setTimeout(medir, 120);
    });
    ro.observe(el);
    return () => { ro.disconnect(); window.clearTimeout(espera); };
  }, []);

  // Navegación libre en las 4 direcciones (arrastre izq./central, rueda de zoom/paneo y doble clic para encuadrar)
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const sel = d3.select(svg);
    const zoom = d3.zoom<SVGSVGElement, unknown>()
      .extent(extensionZoom)
      .scaleExtent([0.25, 10])
      .clickDistance(5)
      .filter((ev: Event) => {
        if (ev.type === "wheel") return true;
        if (ev.type === "mousedown") {
          const me = ev as MouseEvent;
          return me.button === 0 || me.button === 1;
        }
        return !ev.type.startsWith("dblclick");
      })
      .on("zoom", (ev) => {
        transformRef.current = ev.transform;
        sel.select<SVGGElement>("g.raiz").attr("transform", ev.transform.toString());
        escalarPuntosFalla(svg, ev.transform.k);
        if (ev.sourceEvent) {
          setClic(null);
          setEstriboClic(null);
          setMenu(null);
          setMenuDiag(null);
          setMenuAlzado(null);
          setTipFalla(null);
          setTipMom(null);
          setTipCor(null);
        }
      });
    zoomRef.current = zoom;
    sel.call(zoom).on("dblclick.zoom", () => encuadrarRef.current());
    return sinAutoscroll(svg);
  }, []);

  // Flechas del teclado para navegar arriba, abajo, izquierda y derecha en el detallado
  useEffect(() => {
    if (!pestanaActiva) return;
    const onKey = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (!svgRef.current || !zoomRef.current) return;
      const paso = 75 / (transformRef.current.k || 1);
      const mapa: Record<string, [number, number]> = {
        ArrowLeft: [paso, 0],
        ArrowRight: [-paso, 0],
        ArrowUp: [0, paso],
        ArrowDown: [0, -paso],
      };
      const d = mapa[ev.key];
      if (!d) return;
      ev.preventDefault();
      d3.select(svgRef.current).call(zoomRef.current.translateBy, d[0], d[1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pestanaActiva]);

  useEffect(() => {
    transformRef.current = d3.zoomIdentity;
    if (svgRef.current && zoomRef.current) d3.select(svgRef.current).call(zoomRef.current.transform, d3.zoomIdentity);
    setClic(null);
    setEstriboClic(null);
    setMenu(null);
    setMenuDiag(null);
    setMenuAlzado(null);
    setMenuCaso(null);
    setResalte([]);
    setTorsionAbierta(null);   // cada viga decide de nuevo según su torsión
    setCorte(null);
  }, [idViga]);

  // Al redibujar desaparece el punto bajo el cursor y no llega su «mouseleave»
  useEffect(() => setTipFalla(null), [rec, idViga, vd, ancho]);

  const cancelarCierreTip = () => window.clearTimeout(timerTip.current);
  /** Da tiempo a pasar del punto a la tarjeta sin que se cierre. */
  const cerrarTipLuego = () => {
    cancelarCierreTip();
    timerTip.current = window.setTimeout(() => setTipFalla((t) => (t?.fija ? t : null)), 350);
  };

  useEffect(() => {
    const svg = svgRef.current;
    const viga = vigaDe(ed, idViga);
    if (!svg || !p || !pVis || !rec || !recVis || !viga) return;
    const editadas = new Set(Object.keys(ediciones ?? {}));
    // Se dibuja con el modelo físico (pVis, recVis); los clics vuelven a las abscisas y barras del diseño
    const aDiseno = (x: number) => (fisico ? fisico.mapa.inv(x) : x);
    const barraDiseno = (b: BarraClic): BarraClic => ({ ...b, x: aDiseno(b.x), barra: rec.barras.find((q) => q.id_barra === b.barra.id_barra) ?? b.barra });
    dibujarDetalle(svg, pVis, pVis, recVis, secsVis, ancho, editadas, estriboClic?.tramoIdx ?? null, vd, {
      onTitulo: (cual, abierta) => ({ momento: setMomentoAbierto, cortante: setCortanteAbierto, torsion: setTorsionAbierta, deflexion: setDeflexionAbierta })[cual](abierta),
      onCorte: setCorte,
      onTipoDeflexion: (t) => { setMenuCaso(null); setTipoDeflexion(t); },
      onCasoDeflexion: (m) => { setClic(null); setMenu(null); setMenuDiag(null); setMenuAlzado(null); setMenuCaso(m); },
      onBarra: (b) => { setMenu(null); setMenuDiag(null); setEstriboClic(null); setClic(barraDiseno(b)); },
      onMenu: (b) => { setClic(null); setMenuDiag(null); setEstriboClic(null); setMenu(barraDiseno(b)); },
      onEstribo: (ec) => { setClic(null); setMenu(null); setMenuDiag(null); setEstriboClic(ec); },
      onMemoria: (x) => abrirModal("memoria", { tipo: "punto", x: aDiseno(x) }),
      onMenuDiag: (m) => { setClic(null); setMenu(null); setEstriboClic(null); setMenuAlzado(null); setMenuDiag(m); },
      onMenuAlzado: (m) => { setClic(null); setMenu(null); setMenuDiag(null); setEstriboClic(null); setMenuAlzado({ ...m, x: aDiseno(m.x) }); },
      onPuntoFalla: (t) => { cancelarCierreTip(); setTipFalla((q) => (q?.fija && !t.fija ? q : t)); if (t.fija) setResalte(t.motivos); },
      onMarco: (m) => { marcoRef.current = m; },
      onBase: (b) => { baseRef.current = b; },
      onSalirFalla: cerrarTipLuego,
      onTipMom: (t) => { setTipCor(null); setTipMom(t); },
      onTipCor: (t) => { setTipMom(null); setTipCor(t); },
    }, p.grupo && p.grupo.length > 1 ? `${viga.label} · típico: envolvente de ${p.grupo.length} pórticos` : p.viga.nombre, fallas, avisos, listaIgnoradas,
    { momento: momentoAbierto, cortante: cortanteAbierto, torsion: torsionAbierta, deflexion: deflexionAbierta, tipoDeflexion, casos: casosViga ?? {},
      ejes: ed ? ejesDeApoyos(ed, viga, p.apoyos_render) : [], corte });
    d3.select(svg).select<SVGGElement>("g.raiz").attr("transform", transformRef.current.toString());
    escalarPuntosFalla(svg, transformRef.current.k);
  }, [p, pVis, rec, recVis, secsVis, fisico, ancho, tema, ed, idViga, ediciones, edicionesEstribos, estriboClic?.tramoIdx, vd, abrirModal, fallas, avisos, listaIgnoradas, momentoAbierto, cortanteAbierto, torsionAbierta, deflexionAbierta, tipoDeflexion, casosViga, corte]);

  // Con un corte resaltado, un clic en cualquier otro lugar del dibujo vuelve todo a lo normal
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || corte === null) return;
    const soltar = () => setCorte(null);
    svg.addEventListener("click", soltar);
    return () => svg.removeEventListener("click", soltar);
  }, [corte]);

  // Marcador de la falla elegida; si queda fuera de la vista, el dibujo se lleva hasta ella
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const raiz = d3.select(svg).select<SVGGElement>("g.raiz");
    raiz.select("g.resaltes").remove();
    if (!resalte.length || !p || !pVis || !marcoRef.current) return;
    const g = raiz.append("g").attr("class", "resaltes");
    // El dibujo está en el modelo físico: la abscisa de cada falla también
    const enDibujo = fisico ? resalte.map((m) => (m.lugar?.x !== undefined ? { ...m, lugar: { ...m.lugar, x: fisico.mapa.x(m.lugar.x) } } : m)) : resalte;
    dibujarResaltes(g as unknown as G, pVis, marcoRef.current, enDibujo);
    const nodo = g.node();
    if (!nodo || !nodo.childElementCount || !zoomRef.current) return;
    const a = nodo.getBoundingClientRect(), v = svg.getBoundingClientRect();
    if (a.right < v.left || a.left > v.right || a.bottom < v.top || a.top > v.bottom) {
      const c = nodo.getBBox();
      d3.select(svg).transition().duration(220).call(zoomRef.current.translateTo, c.x + c.width / 2, c.y + c.height / 2);
    }
  }, [resalte, p, pVis, fisico, rec, secs, ancho, tema, ed, idViga, ediciones, edicionesEstribos, estriboClic?.tramoIdx, vd, abrirModal, fallas, avisos, listaIgnoradas, momentoAbierto, cortanteAbierto, torsionAbierta, deflexionAbierta, tipoDeflexion, casosViga]);

  useEffect(() => {
    if (!menu && !menuDiag && !menuAlzado && !menuCaso) return;
    const cerrar = (e: Event) => {
      if ((e.target as HTMLElement).closest?.("[data-menu-contextual]")) return;
      setMenu(null);
      setMenuDiag(null);
      setMenuAlzado(null);
      setMenuCaso(null);
    };
    window.addEventListener("pointerdown", cerrar, true);
    return () => window.removeEventListener("pointerdown", cerrar, true);
  }, [menu, menuDiag, menuAlzado, menuCaso]);

  /** Coloca el bastón propuesto para la zona del clic y lo informa. */
  const agregar = (x: number, arriba: boolean) => {
    const z = p && zonaEn(p, x, arriba);
    if (!p || !rec || !z || !zonaAdmiteBaston(z)) return;
    const q = proponerBaston(p, rec, z, Object.keys(ediciones ?? {}));
    editarBarra(q.id, q.edicion);
    setMensaje(`Agregado ${q.texto} (${nombreZona(z)}, Tramo ${z.tramoIdx + 1}). Clic sobre la barra para editarla.`);
  };

  return (
    <div ref={contRef} className="absolute inset-0 overflow-hidden bg-[var(--sb-bg)]">
      {!p && (ocupado ? <div className="absolute inset-0"><Cargando texto="Diseñando la viga…" /></div> : (
        <div className="absolute inset-0 flex items-center justify-center text-[11px] text-[var(--sb-text-dim)]">
          Seleccione una viga en la planta o en la vista 3D.
        </div>
      ))}
      <svg ref={svgRef} className="block h-full w-full cursor-grab select-none active:cursor-grabbing"
           onClick={() => { setClic(null); setEstriboClic(null); setMenu(null); setMenuDiag(null); setResalte([]); }} />
      {vd.confinamiento && p && (
        <div className="pointer-events-none absolute right-[34px] top-1.5 z-20 flex h-[22px] items-center gap-1 rounded-[3px] bg-[var(--sb-bg)] px-1 text-[10px] text-[var(--sb-text-dim)]">
          <svg width={14} height={9}><rect x={0.5} y={0.5} width={13} height={8} fill="url(#sb-confinamiento)" stroke="#5b6470" strokeWidth={0.6} /></svg>
          Zona de confinamiento
        </div>
      )}
      {p && (
        <button type="button" title="Encuadrar el detallado (doble clic en el dibujo hace lo mismo)" onClick={encuadrar}
                className="absolute right-1.5 top-1.5 z-20 flex h-[22px] w-[24px] items-center justify-center rounded-[3px] border border-[var(--sb-border)] bg-[var(--sb-bg)] text-[var(--sb-text-dim)] shadow-sm hover:bg-[var(--sb-hover-ui)] hover:text-[var(--sb-text)]">
          <Scan size={13} />
        </button>
      )}
      {fallas.length + avisos.length > 0 && (
        <div className="absolute z-20 max-w-[min(560px,90%)] text-[10.5px] text-[var(--sb-text)]" style={{ left: posLista.x, top: posLista.y }}>
          <div className="flex items-stretch gap-[2px]">
          <span title="Arrastre para mover la lista" className="flex w-[13px] cursor-move touch-none items-center justify-center rounded-[3px] border border-[var(--sb-border)] bg-[var(--sb-bg)] text-[var(--sb-text-dim)] shadow-sm"
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); arrastreLista.current = { x: e.clientX - posLista.x, y: e.clientY - posLista.y }; }}
                onPointerMove={(e) => {
                  const q = arrastreLista.current, c = contRef.current;
                  if (!q || !c) return;
                  setPosLista({ x: Math.max(0, Math.min(e.clientX - q.x, c.clientWidth - 60)), y: Math.max(0, Math.min(e.clientY - q.y, c.clientHeight - 24)) });
                }}
                onPointerUp={() => { arrastreLista.current = null; }}><GripVertical size={10} /></span>
          <button type="button" onClick={() => { if (verFallas) setResalte([]); setVerFallas(!verFallas); }} title="Lo que este pórtico no cumple"
                  className={`flex h-[20px] items-center gap-1 rounded-[3px] border bg-[var(--sb-bg)] px-1.5 font-medium shadow-sm hover:bg-[var(--sb-hover-ui)] ${
                    fallasVivas ? "border-[var(--sb-fail)] text-[var(--sb-fail)]" : avisosVivos ? "border-[#d97706] text-[#d97706]" : "border-[var(--sb-border)] text-[var(--sb-text-dim)] opacity-70"}`}>
            <TriangleAlert size={11} />
            {fallasVivas ? `No verifica: ${fallasVivas} ${fallasVivas === 1 ? "motivo" : "motivos"}` : avisosVivos ? `${avisosVivos} ${avisosVivos === 1 ? "aviso" : "avisos"}` : `${apagadas} ${apagadas === 1 ? "alerta ignorada" : "alertas ignoradas"}`}
            {(fallasVivas > 0 || avisosVivos > 0) && apagadas > 0 && <span className="font-normal opacity-70"> · {apagadas} {apagadas === 1 ? "ignorada" : "ignoradas"}</span>}
          </button>
          </div>
          {verFallas && (
            <div className="sb-scroll mt-1 max-h-[260px] overflow-y-auto rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] px-2 py-1 text-[11px] leading-[15px] shadow-lg">
              <ListaFallas motivos={[...fallas, ...avisos]} idViga={idViga} onUbicar={(m) => setResalte([m])} />
            </div>
          )}
        </div>
      )}
      {tipFalla && tipFalla.motivos.length > 0 && (
        <TarjetaFalla key={`${tipFalla.cx},${tipFalla.cy}`} tip={tipFalla} idViga={idViga}
                      onEntrar={cancelarCierreTip} onSalir={cerrarTipLuego} onUbicar={(m) => setResalte([m])}
                      onFijar={() => setTipFalla((t) => t && { ...t, fija: true })} onCerrar={() => { setTipFalla(null); setResalte([]); }} />
      )}
      {clic && p && rec?.dcBarra[clic.barra.id_barra] && (
        <BarPopover clic={clic} original={p.barras_despiece.find((b) => b.id_barra === clic.barra.id_barra) ?? ediciones?.[clic.barra.id_barra]?.nueva ?? clic.barra}
                    edicion={ediciones?.[clic.barra.id_barra]} dc={rec.dcBarra[clic.barra.id_barra]}
                    anchoPanel={contRef.current?.clientWidth ?? ancho} altoPanel={altoPanel}
                    onCerrar={() => setClic(null)} />
      )}
      {menuDiag && (
        <MenuFlotante px={menuDiag.px} py={menuDiag.py} ancla={svgRef.current}>
          <button type="button" className="block w-full px-3 py-[5px] text-left hover:bg-[var(--sb-hover-ui)]"
                  onClick={() => { abrirModal("memoria", { tipo: "punto", x: menuDiag.x }); setMenuDiag(null); }}>
            Memoria de cálculo en este punto (x = {menuDiag.x.toFixed(2)} m)
          </button>
          <button type="button" className="block w-full px-3 py-[5px] text-left hover:bg-[var(--sb-hover-ui)]"
                  onClick={() => { abrirModal("memoria", { tipo: "tramo", tramoIdx: menuDiag.tramoIdx }); setMenuDiag(null); }}>
            Memoria de cálculo de este tramo (Tramo {menuDiag.tramoIdx + 1})
          </button>
        </MenuFlotante>
      )}
      {estriboClic && p && rec && p.estribos_render[estriboClic.tramoIdx] && (
        <StirrupPopover clic={estriboClic}
                        original={p.estribos_render[estriboClic.tramoIdx]}
                        edicion={edicionesEstribos?.[estriboClic.tramoIdx]}
                        anchoPanel={contRef.current?.clientWidth ?? ancho}
                        altoPanel={altoPanel}
                        onCerrar={() => setEstriboClic(null)} />
      )}
      {menu && p && rec?.dcBarra[menu.barra.id_barra] && (
        <MenuBarra m={menu} p={p} rec={rec} ancla={svgRef.current} onEditar={() => { setClic(menu); setMenu(null); }}
                   onAgregar={() => { agregar(menu.x, menu.arriba); setMenu(null); }}
                   onCorte={(clave) => { abrirCorte(clave); setMenu(null); }} />
      )}
      {menuAlzado && p && rec && zonaEn(p, menuAlzado.x, menuAlzado.arriba) && (
        <MenuFlotante px={menuAlzado.px} py={menuAlzado.py} ancla={svgRef.current}>
          {filasBaston(p, rec, menuAlzado.x, menuAlzado.arriba, () => { agregar(menuAlzado.x, menuAlzado.arriba); setMenuAlzado(null); }).map((it, i) => (
            <button key={i} type="button" disabled={it.off} onClick={it.f}
                    className={`block w-full px-3 py-[5px] text-left ${it.off ? "text-[var(--sb-text-dim)]" : "hover:bg-[var(--sb-hover-ui)]"} ${it.off ? "border-b border-[var(--sb-border)]" : ""}`}>
              {it.t}
            </button>
          ))}
        </MenuFlotante>
      )}
      {menuCaso && idViga && (() => {
        const actual = casosViga?.[menuCaso.tramoIdx] ?? CASO_DEFLEXION_INICIAL;
        const elegir = (c: CasoDeflexion) => { setCasoDeflexion(idViga, menuCaso.tramoIdx, c); setMenuCaso(null); };
        const cv = <>Δ<sub>CV</sub></>, dif = <>Δ<sub>dif</sub> + Δ<sub>CV</sub></>;
        const fila = (marcado: boolean, texto: string, detalle: ReactNode, c: CasoDeflexion) => (
          <button key={texto} type="button" onClick={() => elegir(c)} className="flex w-full items-baseline gap-2 px-3 py-[4px] text-left hover:bg-[var(--sb-hover-ui)]">
            <span className="w-[10px] shrink-0">{marcado ? "●" : ""}</span>
            <span className="flex-1">{texto}</span>
            <span className="text-[var(--sb-text-dim)]">{detalle}</span>
          </button>
        );
        return (
          <MenuFlotante px={menuCaso.px} py={menuCaso.py} ancla={svgRef.current}>
            {menuCaso.tipo === "inmediata" ? <>
              <div className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--sb-text-dim)]">Tramo {menuCaso.tramoIdx + 1} · deflexión inmediata (E.060 tabla 9.2)</div>
              {fila(!actual.techo, "Piso", <>{cv} ≤ L/360</>, { ...actual, techo: false })}
              {fila(actual.techo, "Techo plano", <>{cv} ≤ L/180</>, { ...actual, techo: true })}
            </> : <>
              <div className="px-3 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--sb-text-dim)]">Tramo {menuCaso.tramoIdx + 1} · deflexión diferida (E.060 tabla 9.2)</div>
              <div className="px-3 pb-1 text-[10px] text-[var(--sb-text-dim)]">Elementos no estructurales que soporta o a los que está ligado</div>
              {fila(actual.elementos === "danables", "Pueden dañarse (tabiques, vidrios)", <>{dif} ≤ L/480</>, { ...actual, elementos: "danables" })}
              {fila(actual.elementos === "no_danables", "No se dañan", <>{dif} ≤ L/240</>, { ...actual, elementos: "no_danables" })}
              {fila(actual.elementos === "ninguno", "Ninguno", "no se limita", { ...actual, elementos: "ninguno" })}
            </>}
          </MenuFlotante>
        );
      })()}
      {tipMom && p && rec && <TooltipMomento tip={tipMom} p={p} rec={rec} anchoPanel={contRef.current?.clientWidth ?? ancho} altoPanel={altoPanel} />}
      {tipCor && p && rec && <TooltipCortante tip={tipCor} p={p} rec={rec} anchoPanel={contRef.current?.clientWidth ?? ancho} altoPanel={altoPanel} />}
    </div>
  );
}

/** Los puntos de falla conservan su tamaño en pantalla con cualquier zoom: siempre fáciles de ver y de pulsar. */
function escalarPuntosFalla(svg: SVGSVGElement, k: number) {
  d3.select(svg).selectAll<SVGGElement, unknown>("g.punto-falla").attr("transform", function () {
    return `translate(${this.getAttribute("data-x")},${this.getAttribute("data-y")}) scale(${1 / k})`;
  });
}

/**
 * Mensajes de un punto de falla, por delante de todo. Va encima del punto y centrada con él, para no tapar la viga;
 * solo si no cabe arriba baja debajo. Fija, se cierra con la ×, Esc o un clic fuera.
 */
function TarjetaFalla({ tip, idViga, onEntrar, onSalir, onFijar, onCerrar, onUbicar }: { tip: TipFalla; idViga: string | null; onEntrar: () => void; onSalir: () => void; onFijar: () => void; onCerrar: () => void; onUbicar: (m: MotivoFalla) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: tip.cx, top: tip.cy - 12, visibility: "hidden" as "hidden" | "visible" });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const arriba = tip.cy - 12 - height;
    setPos({
      left: Math.max(4, Math.min(tip.cx - width / 2, window.innerWidth - width - 4)),
      top: arriba >= 4 ? arriba : Math.min(tip.cy + 12, window.innerHeight - height - 4),
      visibility: "visible",
    });
  }, [tip.cx, tip.cy]);
  useEffect(() => {
    if (!tip.fija) return;
    const fuera = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onCerrar(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onCerrar(); };
    window.addEventListener("pointerdown", fuera, true);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", fuera, true); window.removeEventListener("keydown", esc); };
  }, [tip.fija]); // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(
    <div ref={ref} data-tarjeta-falla onMouseEnter={onEntrar} onMouseLeave={onSalir}
         className={`sb-scroll fixed z-[60] max-h-[300px] w-max max-w-[min(340px,90vw)] overflow-y-auto rounded-[3px] border ${tip.aviso ? "border-[#d97706]" : "border-[var(--sb-fail)]"} bg-[var(--sb-bg)] py-1 pl-2 pr-1.5 text-[11px] leading-[15px] text-[var(--sb-text)] shadow-xl`}
         style={pos}>
      {tip.fija && (
        <button type="button" aria-label="Cerrar" onClick={onCerrar}
                className="float-right ml-1 flex h-[14px] w-[14px] items-center justify-center rounded-[2px] leading-none text-[var(--sb-text-dim)] hover:bg-[var(--sb-hover-ui)]">×</button>
      )}
      <ListaFallas motivos={tip.motivos} idViga={idViga} onInfo={onFijar} onUbicar={onUbicar} breve />
    </div>, document.body);
}

/**
 * Menú contextual por delante de toda ventana: se monta en <body> para que no lo recorten el panel ni las demás
 * ventanas acopladas, y se mantiene dentro de la pantalla.
 */
function MenuFlotante({ px, py, ancla, children }: { px: number; py: number; ancla: SVGSVGElement | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const r = ancla?.getBoundingClientRect();
  const [pos, setPos] = useState({ left: (r?.left ?? 0) + px + 4, top: (r?.top ?? 0) + py + 4 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos((q) => ({ left: Math.max(4, Math.min(q.left, window.innerWidth - width - 4)), top: Math.max(4, Math.min(q.top, window.innerHeight - height - 4)) }));
  }, []);
  return createPortal(
    <div ref={ref} data-menu-contextual className="fixed z-[60] min-w-[280px] rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] py-1 text-[11px] text-[var(--sb-text)] shadow-xl"
         style={pos} onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
      {children}
    </div>, document.body);
}

/** Filas del menú contextual para la zona del clic: qué falta allí y el bastón que se puede agregar. */
function filasBaston(p: PayloadDiseno, rec: Recalculo, x: number, arriba: boolean, onAgregar: () => void): { t: string; f?: () => void; off?: boolean }[] {
  const z = zonaEn(p, x, arriba);
  if (!z) return [];
  if (!zonaAdmiteBaston(z)) return [{ t: "Zona central superior: aquí no se colocan bastones", off: true }];
  const q = faltaEnZona(p, rec, z);
  const nombre = nombreZona(z);
  const estado = q.falta > 1e-3
    ? `${nombre}: falta ${q.falta.toFixed(2)} cm² en x = ${q.x.toFixed(2)} m (requerido ${q.req.toFixed(2)}, colocado ${q.col.toFixed(2)})`
    : `${nombre}: no falta acero`;
  return [{ t: estado, off: true }, { t: `Agregar bastón ${proponerBaston(p, rec, z, []).texto} (${nombre})`, f: onAgregar }];
}

/** Menú contextual (clic derecho) de una barra longitudinal. */
function MenuBarra({ m, p, rec, ancla, onEditar, onAgregar, onCorte }: {
  m: BarraClic; p: PayloadDiseno; rec: Recalculo; ancla: SVGSVGElement | null; onEditar: () => void; onAgregar: () => void; onCorte: (clave: string) => void;
}) {
  const b = m.barra;
  const dc = rec.dcBarra[b.id_barra];
  const lado = ladoEditado(b, p, m.x);
  const nombre = nombreBarra(b, lado);
  const [corto, tramo] = nombre.split(" - ");
  const corrida = b.tipo.startsWith("CORRIDA");
  const texto = `${b.cantidad}ø${b.diametro}`;
  const agregada = b.id_barra.startsWith("AGREGADO_");
  const filaAgregar = filasBaston(p, rec, m.x, m.arriba, onAgregar).filter((q) => !q.off);
  const items: { t: string; f?: () => void; off?: boolean }[] = [
    { t: `${corto.toLowerCase()}: ${dc.cumple ? "no falta acero" : "falta acero"} (colocado ${dc.As_col.toFixed(2)} cm² en la sección más exigente)`, off: true },
    { t: `Editar ${corrida ? "corrida" : "bastón"} ${texto} (${corto.toLowerCase()})`, f: onEditar },
    ...filaAgregar,
    { t: `Cálculo del corte: ${texto} (${corto.toLowerCase()}${tramo ? `, ${tramo}` : ""})`, f: corrida || agregada ? undefined : () => onCorte(`${b.id_barra}|${lado ?? ""}`), off: corrida || agregada },
  ];
  return (
    <MenuFlotante px={m.px} py={m.py} ancla={ancla}>
      {items.map((it, i) => (
        <button key={i} type="button" disabled={it.off} onClick={it.f}
                className={`block w-full px-3 py-[5px] text-left ${it.off ? "text-[var(--sb-text-dim)]" : "hover:bg-[var(--sb-hover-ui)]"} ${i === 0 ? "border-b border-[var(--sb-border)]" : ""}`}>
          {it.t}
        </button>
      ))}
    </MenuFlotante>
  );
}

/** Tooltip del diagrama de momentos en la abscisa del cursor. */
function TooltipMomento({ tip, p, rec, anchoPanel, altoPanel }: {
  tip: TipDiag; p: PayloadDiseno; rec: Recalculo; anchoPanel: number; altoPanel: number;
}) {
  const c = rec.curvas.find((q) => tip.x >= q.x_global[0] - 1e-6 && tip.x <= q.x_global[q.x_global.length - 1] + 1e-6);
  if (!c) return null;
  const s = seccionesDePayload(p)[c.tramo_idx];
  const cfg = p.viga.config;
  const val = (ys: number[]) => {
    const xs = c.x_global;
    const i = Math.max(1, xs.findIndex((x) => x >= tip.x));
    const t = (tip.x - xs[i - 1]) / Math.max(1e-9, xs[i] - xs[i - 1]);
    return ys[i - 1] + (ys[i] - ys[i - 1]) * Math.min(1, Math.max(0, t));
  };
  const cara = (lado: "sup" | "inf") => {
    const bs = rec.barras.filter((b) => b.cara === lado && b.x_inicio <= tip.x && tip.x <= b.x_fin);
    const As = bs.reduce((a, b) => a + b.area, 0);
    const capas = Math.max(1, ...bs.map((b) => b.capa));
    const d = peralteEfectivo(cfg, s, Math.max(0, ...bs.map((b) => diamBarra(b.diametro))), capas);
    const Mu = Math.abs(val(lado === "sup" ? c.Mu_neg : c.Mu_pos));
    return { Mu, As, req: asRequerido(Mu, s.b, d, s.fc, s.fy), phi: Math.abs(val(lado === "sup" ? c.phiMn_sup : c.phiMn_inf)) };
  };
  const n = cara("sup"), q = cara("inf");
  const f = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : "—");
  const fila = (t: string, r: typeof n) => (
    <div className={r.Mu > r.phi + 1e-3 ? "text-[var(--sb-fail)]" : ""}>
      {t}: M<sub>u</sub> {f(r.Mu)}{"  "}A<sub>s</sub> {f(r.req)}/{f(r.As)} cm²{"  "}ϕM<sub>n</sub> {f(r.phi)} tonf·m
    </div>
  );
  return (
    <div className="pointer-events-none absolute z-30 whitespace-pre rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] px-1.5 py-1 font-mono text-[10px] leading-[14px] shadow-md"
         style={{ left: Math.max(4, Math.min(tip.px + 14, anchoPanel - 330)), top: Math.max(4, Math.min(tip.py + 14, altoPanel - 66)) }}>
      <div>x={tip.x.toFixed(2)} m{"  "}Tramo {c.tramo_idx + 1}</div>
      {fila("M−", n)}
      {fila("M+", q)}
    </div>
  );
}

/** Tooltip del diagrama de cortantes en la abscisa del cursor (E.060 21.4.3). */
function TooltipCortante({ tip, p, rec, anchoPanel, altoPanel }: {
  tip: TipDiag; p: PayloadDiseno; rec: Recalculo; anchoPanel: number; altoPanel: number;
}) {
  const c = rec.curvas.find((q) => tip.x >= q.x_global[0] - 1e-6 && tip.x <= q.x_global[q.x_global.length - 1] + 1e-6);
  if (!c) return null;
  const k = c.tramo_idx;
  const er = rec.estribos[k];
  const tr = p.tramos_render[k];
  const xs = c.x_global;
  const interp = (ys: number[]) => {
    const idx = Math.max(1, xs.findIndex((x) => x >= tip.x));
    const t = (tip.x - xs[idx - 1]) / Math.max(1e-9, xs[idx] - xs[idx - 1]);
    return ys[idx - 1] + (ys[idx] - ys[idx - 1]) * Math.min(1, Math.max(0, t));
  };

  const x0 = xs[0], x1 = xs[xs.length - 1];
  const u = Math.min(1, Math.max(0, (tip.x - x0) / Math.max(1e-6, x1 - x0)));
  const cap = cortanteCapacidadTramo(p, rec, k, u);
  const vAna = Math.max(Math.abs(interp(c.Vu_max)), Math.abs(interp(c.Vu_min)));
  const vSismo = Math.max(0, vAna - Math.abs(cap.vgU));
  const vSismo25 = Math.abs(cap.vgU) + 2.5 * vSismo;
  const vSismicoLim = Math.min(cap.vCapAbs, vSismo25);
  const vDis = Math.max(vAna, vSismicoLim);
  const rige = vAna >= vSismicoLim - 1e-3
    ? <>rige V<sub>u</sub> del análisis</>
    : cap.vCapAbs <= vSismo25
      ? <>rige capacidad M<sub>n</sub></>
      : "rige sismo × 2.5";

  const phi = Math.abs(interp(c.phiVn));
  const sCm = er && tr ? separacionEstribo(er, er.solo_izquierda ? tip.x - tr.x_inicio : Math.min(tip.x - tr.x_inicio, tr.x_fin - tip.x)) * 100 : 0;
  const sTxt = sCm % 1 === 0 ? sCm.toFixed(0) : sCm.toFixed(1);
  const falla = vDis > phi + 1e-3;

  return (
    <div className="pointer-events-none absolute z-30 whitespace-nowrap rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] px-2 py-1 font-mono text-[10px] leading-[14px] shadow-md"
         style={{ left: Math.max(4, Math.min(tip.px + 14, anchoPanel - 310)), top: Math.max(4, Math.min(tip.py - 78, altoPanel - 90)) }}>
      <div className="font-sans font-semibold">x {tip.x.toFixed(2)} m · Tramo {k + 1}</div>
      <div>V<sub>u</sub> diseño {fmt2(vDis)} <span className="font-sans text-[var(--sb-text-dim)]">({rige})</span></div>
      <div>V<sub>e</sub> capacidad (M<sub>n</sub>) {fmt2(cap.vCapAbs)} tonf</div>
      <div>sismo × 2.5 {fmt2(vSismo25)} tonf · V<sub>u</sub> análisis {fmt2(vAna)} tonf</div>
      <div className={falla ? "font-semibold text-[var(--sb-fail)]" : "text-[var(--sb-phi)]"}>
        ϕV<sub>n</sub> {fmt2(phi)} tonf {er ? `ø${er.diametro} @${sTxt}` : ""}
      </div>
    </div>
  );
}
