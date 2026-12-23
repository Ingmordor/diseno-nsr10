import * as d3 from "d3";
import { extensionZoom, filtroPaneo, sinAutoscroll } from "../../lib/zoomSeguro";
import { useEffect, useMemo, useRef } from "react";
import { ajustarAnotaciones } from "../../lib/anotaciones";
import { NOMBRE_FUERZA, claveFuerzaVista, fmt2, placaEnModo, tramosEnPlanta, seccionTxt } from "../../lib/geometria";
import { filtroDe, NOMBRE_MODO, useBeamStore, type ColorArea, type FiltroElementos } from "../../store/useBeamStore";
import { useVistaPanel } from "../../store/vistaPanel";
import { muroComoAlbanileria } from "../../lib/sistemaProyecto";
import type { Edificio, FuerzasElemento, ModoDiseno, OffsetApoyo, VigaEdificio } from "../../types/beamDTO";

const K = 40;              // px por metro a zoom 1
type Sel = d3.Selection<SVGGElement, unknown, null, undefined>;
const X = (s: number) => s * K;
const Y = (z: number) => -z * K;

interface ApoyoElev { sa: number; sb: number; tipo: string; label: string }
interface TramoElev { idx: number; sa: number; sb: number }

/** Abscisa inicial (m) del pórtico a lo largo de su eje: x para pórticos en X, y para pórticos en Y. */
const s0De = (v: VigaEdificio) => (v.direccion === "X" ? Math.min(v.x1, v.x2) : Math.min(v.y1, v.y2));

/**
 * Apoyos y tramos del pórtico en abscisas globales del eje. `delta(label)` es el desplazamiento gráfico de la
 * columna/placa movida en planta, proyectado sobre el eje (solo cambia el dibujo de los apoyos).
 */
function geometria(v: VigaEdificio, delta: (label: string) => number = () => 0): { apoyos: ApoyoElev[]; tramos: TramoElev[] } {
  const s0 = s0De(v);
  const tp = tramosEnPlanta(v);
  const ap = v.viga.apoyos;
  const apoyos: ApoyoElev[] = ap.map((a, k) => {
    const sb = (k === 0 ? s0 + a.dimension_paralela : s0 + tp[k - 1].s0 + tp[k - 1].L + a.dimension_paralela) + delta(a.label);
    return { sa: sb - a.dimension_paralela, sb, tipo: a.tipo, label: a.label };
  });
  return { apoyos, tramos: tp.map((t) => ({ idx: t.idx, sa: s0 + t.s0, sb: s0 + t.s0 + t.L })) };
}

function burbuja(g0: Sel, s: number, z: number, texto: string) {
  const g = g0.append("g").attr("data-ancla", `${X(s)},${Y(z)},${0.26 * K}`);
  g.append("circle").attr("cx", X(s)).attr("cy", Y(z)).attr("r", 0.3 * K).attr("fill", "var(--sb-bg)")
    .attr("stroke", "var(--sb-bubble)").attr("vector-effect", "non-scaling-stroke");
  g.append("text").attr("x", X(s)).attr("y", Y(z)).attr("dy", "0.35em").attr("text-anchor", "middle")
    .attr("font-size", 0.26 * K).attr("fill", "var(--sb-bubble)").text(texto);
}

/** Diagrama M33 (negativo arriba, rojo; positivo abajo, azul) o V22 (positivo arriba, azul; negativo abajo, naranja). */
function diagrama(g: Sel, v: VigaEdificio, z: number, campo: "M" | "V", escala: number) {
  const s0 = s0De(v);
  tramosEnPlanta(v).forEach((tp) => {
    const t = v.viga.tramos[tp.idx];
    const series: [number[], 1 | -1, string, string][] = campo === "M"
      ? [[t.Mmin, 1, "var(--sb-mom-neg-fill)", "var(--sb-mom-neg)"], [t.Mmax, -1, "var(--sb-mom-pos-fill)", "var(--sb-mom-pos)"]]
      : [[t.Vmax, 1, "var(--sb-mpos-fill)", "var(--sb-mpos-stroke)"], [t.Vmin, -1, "var(--sb-mneg-fill)", "var(--sb-mneg-stroke)"]];
    series.forEach(([vals, arriba, fill, stroke]) => {
      // Altura sobre la línea de nivel: M⁻ y V⁺ hacia arriba; M⁺ y V⁻ hacia abajo
      const alto = vals.map((q) => (campo === "M" ? (arriba > 0 ? Math.max(0, -q) : -Math.max(0, q)) : (arriba > 0 ? Math.max(0, q) : Math.min(0, q))));
      const pts = [[X(s0 + tp.s0 + t.x[0]), Y(z)], ...t.x.map((x, k) => [X(s0 + tp.s0 + x), Y(z + alto[k] * escala)]),
        [X(s0 + tp.s0 + t.x[t.x.length - 1]), Y(z)]];
      g.append("polygon").attr("points", pts.map((q) => q.join(",")).join(" ")).attr("fill", fill).attr("stroke", stroke)
        .attr("stroke-width", 0.9).attr("vector-effect", "non-scaling-stroke").attr("pointer-events", "none");
      let kExt = 0;
      alto.forEach((a, k) => { if (Math.abs(a) > Math.abs(alto[kExt])) kExt = k; });
      new Set([0, kExt, alto.length - 1]).forEach((k) => {
        if (Math.abs(alto[k]) < 0.05) return;
        const tx = X(s0 + tp.s0 + t.x[k]), ty = Y(z + alto[k] * escala) - Math.sign(alto[k]) * 0.14 * K;
        const caja = g.append("g").attr("pointer-events", "none").attr("data-ancla", `${tx},${ty},${0.14 * K}`);
        const texto = fmt2(vals[k]);
        caja.append("rect").attr("x", tx - texto.length * 0.045 * K).attr("y", ty - 0.1 * K).attr("width", texto.length * 0.09 * K)
          .attr("height", 0.2 * K).attr("fill", "var(--sb-bg)").attr("stroke", stroke).attr("stroke-width", 0.5).attr("vector-effect", "non-scaling-stroke");
        caja.append("text").attr("x", tx).attr("y", ty).attr("dy", "0.35em").attr("text-anchor", "middle")
          .attr("font-size", 0.14 * K).attr("fill", stroke).text(texto);
      });
    });
  });
}

/** Diagrama de un elemento vertical a lo largo de su altura: positivos a la derecha (azul), negativos a la izquierda (rojo). */
function diagramaVertical(g: Sel, f: FuerzasElemento, clave: string, s: number, z0: number, z1: number, escala: number) {
  const st = f.estaciones ?? [];
  ([[f[`${clave}_max`], 1, "var(--sb-mom-pos-fill)", "var(--sb-mom-pos)"], [f[`${clave}_min`], -1, "var(--sb-mom-neg-fill)", "var(--sb-mom-neg)"]] as const).forEach(([vals, signo, fill, stroke]) => {
    if (!vals?.length) return;
    const dist = vals.map((q) => (signo > 0 ? Math.max(0, q) : Math.min(0, q)));
    const zEn = (k: number) => Math.min(z1, z0 + st[k]);
    const pts = [[X(s), Y(zEn(0))], ...dist.map((q, k) => [X(s + q * escala), Y(zEn(k))]), [X(s), Y(zEn(st.length - 1))]];
    g.append("polygon").attr("points", pts.map((q) => q.join(",")).join(" ")).attr("fill", fill).attr("stroke", stroke)
      .attr("stroke-width", 0.9).attr("vector-effect", "non-scaling-stroke").attr("pointer-events", "none");
    let kExt = 0;
    dist.forEach((q, k) => { if (Math.abs(q) > Math.abs(dist[kExt])) kExt = k; });
    if (Math.abs(dist[kExt]) > 0.005) {
      g.append("text").attr("x", X(s + dist[kExt] * escala + signo * 0.05)).attr("y", Y(zEn(kExt))).attr("dy", "0.35em").attr("text-anchor", signo > 0 ? "start" : "end")
        .attr("font-size", 0.14 * K).attr("fill", stroke).attr("pointer-events", "none").text(fmt2(dist[kExt]));
    }
  });
}

function dibujar(raiz: Sel, ed: Edificio, eje: { eje: string; direccion: string }, vis: { m33: boolean; v22: boolean; m22?: boolean; v33?: boolean; p: boolean; ejes: boolean },
                 colorArea: ColorArea, alClic: (id: string) => void, alDoble: (id: string) => void,
                 offs: Record<string, OffsetApoyo> = {}, filtro: FiltroElementos = { vigas: true, columnas: true, muros: true }, modo: ModoDiseno = "vigas",
                 vistaP = false) {
  raiz.selectAll("*").remove();
  const vigas = ed.vigas.filter((v) => v.eje === eje.eje && v.direccion === eje.direccion);
  if (!vigas.length) return null;
  const niveles = [...ed.niveles].sort((a, b) => a.z - b.z);
  const zBase = niveles[0].z - niveles[0].altura, zTop = niveles[niveles.length - 1].z;
  const deltaEn = (v: VigaEdificio) => (label: string) => {
    const els = ed.columnas.filter((c) => c.label === label && (c.nivel == null || c.nivel === v.nivel));
    const o = els.map((e) => offs[e.id]).find(Boolean);
    return o ? (v.direccion === "X" ? o.dx : o.dy) : 0;
  };
  const geos = vigas.map((v) => ({ v, ...geometria(v, deltaEn(v)), z: ed.niveles.find((n) => n.nombre === v.nivel)?.z ?? 0 }));
  const sMin = Math.min(...geos.flatMap((q) => q.apoyos.map((a) => a.sa))), sMax = Math.max(...geos.flatMap((q) => q.apoyos.map((a) => a.sb)));

  const gNiv = raiz.append("g"), gEjes = raiz.append("g"), gCol = raiz.append("g"), gVig = raiz.append("g"), gDiag = raiz.append("g"), gTxt = raiz.append("g");

  // Líneas de nivel con su rótulo a la izquierda
  niveles.forEach((n) => {
    gNiv.append("line").attr("x1", X(sMin - 1.2)).attr("x2", X(sMax + 0.8)).attr("y1", Y(n.z)).attr("y2", Y(n.z))
      .attr("stroke", "var(--sb-grid)").attr("stroke-width", 0.6).attr("vector-effect", "non-scaling-stroke");
    gNiv.append("text").attr("x", X(sMin - 1.3)).attr("y", Y(n.z) - 3).attr("text-anchor", "end").attr("font-size", 0.18 * K)
      .attr("fill", "var(--sb-text-dim)").text(`${n.nombre} - Z = ${n.z.toFixed(2)} (m)`);
  });

  // Ejes transversales con burbujas arriba
  if (vis.ejes) {
    const orient = eje.direccion === "X" ? "X" : "Y";
    ed.ejes.filter((e) => e.orientacion === orient && e.coordenada >= sMin - 0.5 && e.coordenada <= sMax + 0.5).forEach((e) => {
      gEjes.append("line").attr("x1", X(e.coordenada)).attr("x2", X(e.coordenada)).attr("y1", Y(zBase - 0.3)).attr("y2", Y(zTop + 0.6))
        .attr("stroke", "var(--sb-grid)").attr("stroke-width", 0.6).attr("stroke-dasharray", "10 3 2 3").attr("vector-effect", "non-scaling-stroke");
      burbuja(gEjes, e.coordenada, zTop + 0.95, e.nombre);
    });
  }

  // Columnas / placas de cada entrepiso (bajo cada pórtico de ese nivel)
  geos.forEach(({ v, apoyos, z }) => {
    const n = ed.niveles.find((q) => q.nombre === v.nivel)!;
    apoyos.filter((a) => (a.tipo === "placa" ? filtro.muros : filtro.columnas)).forEach((a) => {
      // El muro cortado por el pórtico va en su dirección: la misma regla de la planta y el 3D
      const pl = ed.placas.find((q) => q.label === a.label && (q.nivel ?? v.nivel) === v.nivel);
      const claseMuro = (pl ? muroComoAlbanileria(pl, useBeamStore.getState().config, colorArea) : colorArea === "albanileria") ? "alb" : "conc";
      const fillPlaca = `var(--sb-wall-${claseMuro})`, strokePlaca = `var(--sb-wall-${claseMuro}-stroke)`;
      gCol.append("rect").attr("x", X(a.sa)).attr("y", Y(z)).attr("width", (a.sb - a.sa) * K).attr("height", n.altura * K)
        .attr("fill", a.tipo === "placa" ? fillPlaca : "var(--sb-col-fill)").attr("fill-opacity", 1)
        .attr("stroke", a.tipo === "placa" ? strokePlaca : "var(--sb-col-stroke)").attr("stroke-width", 0.8).attr("vector-effect", "non-scaling-stroke")
        .append("title").text(`${a.label} (${a.tipo})`);
    });
  });

  // Vigas: un rectángulo por tramo (clic: seleccionar, doble clic: detallado)
  (filtro.vigas ? geos : []).forEach(({ v, tramos, z }) => {
    const h = v.h / 100;
    tramos.forEach((t) => {
      gVig.append("rect").attr("data-viga", v.id_viga).attr("x", X(t.sa)).attr("y", Y(z)).attr("width", (t.sb - t.sa) * K)
        .attr("height", h * K).attr("vector-effect", "non-scaling-stroke").style("cursor", "pointer")
        .on("click", () => { if (modo === "vigas") alClic(v.id_viga); })
        .on("dblclick", (ev: MouseEvent) => { ev.stopPropagation(); if (modo === "vigas") alDoble(v.id_viga); })
        .append("title").text(`${v.label} · Tramo ${t.idx + 1} (${seccionTxt(v.b / 100, h)})${modo === "vigas" ? " — doble clic: detallado" : ""}`);
      gTxt.append("text").attr("x", X((t.sa + t.sb) / 2)).attr("y", Y(z - 0.12)).attr("text-anchor", "middle").attr("dy", "0.35em")
        .attr("font-size", 0.13 * K).attr("fill", "var(--sb-text-dim)").attr("pointer-events", "none").text(`B${t.idx + 1}`);
    });
  });

  // Las fuerzas se muestran solo en los elementos que se están diseñando
  const clave = vistaP ? "P" : claveFuerzaVista(vis);
  if (modo !== "vigas" && clave) {
    const altoMax = Math.min(1.2, 0.42 * Math.min(...niveles.map((n) => n.altura)));
    const series = geos.flatMap(({ v, apoyos, z }) => {
      const n = ed.niveles.find((q) => q.nombre === v.nivel)!;
      return apoyos.flatMap((a) => {
        const etiquetas = a.label.split("+");
        const el = modo === "columnas"
          ? ed.columnas.find((c) => filtro.columnas && etiquetas.includes(c.label) && c.nivel === v.nivel)
          : ed.placas.find((p) => filtro.muros && placaEnModo(p, modo) && etiquetas.includes(p.label) && p.nivel === v.nivel && p.fuerzas);
        return el?.fuerzas?.estaciones?.length ? [{ f: el.fuerzas, s: (a.sa + a.sb) / 2, z0: z - n.altura, z1: z }] : [];
      });
    });
    let maxAbs = 1e-6;
    series.forEach(({ f }) => [...(f[`${clave}_max`] ?? []), ...(f[`${clave}_min`] ?? [])].forEach((q) => { maxAbs = Math.max(maxAbs, Math.abs(q)); }));
    series.forEach(({ f, s, z0, z1 }) => diagramaVertical(gDiag, f, clave, s, z0, z1, altoMax / maxAbs));
  }

  if (modo === "vigas" && filtro.vigas && (vis.m33 || vis.v22)) {
    const campo = vis.v22 && !vis.m33 ? "V" : "M";
    let maxAbs = 1;
    vigas.forEach((v) => v.viga.tramos.forEach((t) =>
      (campo === "M" ? [...t.Mmax, ...t.Mmin] : [...t.Vmax, ...t.Vmin]).forEach((q) => { maxAbs = Math.max(maxAbs, Math.abs(q)); })));
    const altoMax = Math.min(1.2, 0.42 * Math.min(...niveles.map((n) => n.altura)));
    geos.forEach(({ v, z }) => diagrama(gDiag, v, z, campo, altoMax / maxAbs));
  }
  return { sMin, sMax, zBase, zTop };
}

export function ElevacionView() {
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const transformRef = useRef<d3.ZoomTransform | null>(null);
  const ajustadoPara = useRef("");
  const ed = useBeamStore((s) => s.edificio);
  const { vis, eje } = useVistaPanel();
  const colorArea = useBeamStore((s) => s.colorArea);
  const filtro = useMemo(() => filtroDe(vis), [vis]);
  const modo = useBeamStore((s) => s.modoDiseno);
  const offsets = useBeamStore((s) => s.offsetsApoyos);
  const activa = useBeamStore((s) => s.vigaActiva);
  const resumen = useBeamStore((s) => s.resumen);
  const seleccionar = useBeamStore((s) => s.seleccionarViga);
  const visualizacion = useBeamStore((s) => s.visualizacion);
  const dibujarRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const sel = d3.select(svg);
    const zoom = d3.zoom<SVGSVGElement, unknown>().extent(extensionZoom).filter(filtroPaneo).scaleExtent([0.1, 25]).on("zoom", (e) => {
      transformRef.current = e.transform;
      const raiz = sel.select<SVGGElement>("g.raiz").attr("transform", e.transform.toString());
      ajustarAnotaciones(raiz.node(), e.transform.k, useBeamStore.getState().visualizacion);
    });
    zoomRef.current = zoom;
    // Doble clic en el fondo: vuelve al encuadre inicial
    sel.call(zoom).on("dblclick.zoom", () => { ajustadoPara.current = ""; dibujarRef.current(); });
    const ro = new ResizeObserver(() => { ajustadoPara.current = ""; dibujarRef.current(); });
    ro.observe(svg);
    const quitarAutoscroll = sinAutoscroll(svg);
    return () => { ro.disconnect(); quitarAutoscroll(); };
  }, []);

    const estilizar = () => {
    if (!svgRef.current) return;
    d3.select(svgRef.current).selectAll<SVGRectElement, unknown>("rect[data-viga]").each(function () {
      const id = this.getAttribute("data-viga")!;
      const falla = modo === "vigas" && resumen[id] && !resumen[id].aprobado;
      d3.select(this)
        .attr("fill", id === activa ? "var(--sb-select)" : falla ? "var(--sb-beam-fail-fill)" : "var(--sb-beam-fill)")
        .attr("fill-opacity", id === activa ? 0.55 : 1)
        .attr("stroke", falla ? "var(--sb-fail)" : "var(--sb-beam-stroke)").attr("stroke-width", falla || id === activa ? 1.5 : 0.8);
    });
  };

  const dibujarTodo = () => {
    const svg = svgRef.current;
    if (!svg || !ed || !eje) return;
    const { width, height } = svg.getBoundingClientRect();
    if (width < 10 || height < 10) return;
    const sel = d3.select(svg);
    let raiz = sel.select<SVGGElement>("g.raiz");
    if (raiz.empty()) raiz = sel.append("g").attr("class", "raiz");
    const ext = dibujar(raiz, ed, eje, vis, colorArea, (id) => void seleccionar(id, false), (id) => void seleccionar(id, true), offsets, filtro, modo, vis.p);
    estilizar();
    const clave = `${ed.nombre}|${eje.eje}|${eje.direccion}`;
    if (ext && zoomRef.current && ajustadoPara.current !== clave) {
      ajustadoPara.current = clave;
      // Margen izquierdo para los rótulos de nivel («T4 - Z = 12.35 (m)»)
      const wM = (ext.sMax - ext.sMin + 7.5) * K, hM = (ext.zTop - ext.zBase + 2.2) * K;
      const k = Math.min(width / wM, height / hM) * 0.95;
      const cx = X((ext.sMin + ext.sMax) / 2 - 2.6), cy = Y((ext.zBase + ext.zTop) / 2 + 0.4);
      sel.call(zoomRef.current.transform, d3.zoomIdentity.translate(width / 2 - cx * k, height / 2 - cy * k).scale(k));
    } else if (transformRef.current) {
      raiz.attr("transform", transformRef.current.toString());
    }
    ajustarAnotaciones(raiz.node(), transformRef.current?.k ?? 1, visualizacion);
  };
  dibujarRef.current = dibujarTodo;
  const sistemas = useBeamStore((s) => `${s.config.sistema_x}|${s.config.sistema_y}`);
  useEffect(dibujarTodo, [ed, eje, vis, colorArea, sistemas, offsets, filtro, modo, visualizacion]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(estilizar, [activa, resumen, modo]); // eslint-disable-line react-hooks/exhaustive-deps

  const elementos = NOMBRE_MODO[modo].charAt(0).toUpperCase() + NOMBRE_MODO[modo].slice(1);
  const cf = claveFuerzaVista(vis);
  const leyenda = modo === "vigas" && !vis.p ? (vis.v22 && !vis.m33 ? `${elementos}: fuerza cortante V2-2 - envolvente de diseño (tonf)`
    : vis.m33 ? `${elementos}: momento flector M3-3 - envolvente de diseño (tonf-m)` : null)
    : !cf ? null : cf === "P" ? `${elementos}: fuerza axial P - envolvente de diseño (tonf)` : `${elementos}: ${NOMBRE_FUERZA[cf]} - envolvente de diseño (${cf.startsWith("M") ? "tonf-m" : "tonf"})`;
  return (
    <div className="absolute inset-0 bg-[var(--sb-bg)]">
      <svg ref={svgRef} className="sb-anot h-full w-full" />
      {leyenda && (
        <div className="absolute bottom-2 left-1.5 rounded-[2px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] px-1 text-[9.5px]">{leyenda}</div>
      )}
      {!eje && <div className="absolute inset-0 flex items-center justify-center text-[11px] text-[var(--sb-text-dim)]">Doble clic en una viga de la planta para ver la elevación de su eje.</div>}
    </div>
  );
}
