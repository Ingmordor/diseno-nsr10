// Vista AUTOCAD de un plano (placas, cimentación y columnas): las primitivas de lib/planoMuro.ts dibujadas a escala real,
// primitiva por primitiva, igual que las dibuja el motor en AutoCAD. Textos y cotas también a escala (como en el plano):
// al acercar, se leen como en AutoCAD.
// Con `autocad` (la vista fiel, por defecto) se pinta como en AutoCAD: sin rellenos, cada primitiva con el color de su
// capa (lib/estiloAutocad.ts), texto inclinado y cotas verdes con texto rojo. Sin él, con la paleta de secciones de la app.
import type { ReactNode } from "react";
import { COLOR_SECCION } from "../../lib/coloresSeccion";
import { FUENTE_AUTOCAD, FUENTE_POR_ALTURA, aciHex, type TintaAutocad } from "../../lib/estiloAutocad";
import { AUX_ADENTRO, AUX_AFUERA, H_COTA, H_TEXTO, H_TITULO, MARCA_COTA, TRAZO_SEGMENTADO, type CapaPlano, type ColorPlano, type PlanoMuro, type RolTrazo, COLORES_PLANO } from "../../lib/planoMuro";
import type { P2 } from "../../lib/piezasTransversales";

const COLOR_ROL: Record<RolTrazo, string> = {
  contorno: COLOR_SECCION.borde, limite: COLOR_SECCION.borde, estribo: COLOR_SECCION.estribo,
  estriboComp: COLOR_SECCION.estriboComplementario, grapa: COLOR_SECCION.grapa, horizontal: COLOR_SECCION.estriboComplementario,
  guia: "var(--sb-text-dim)", simbolo: "var(--sb-text-dim)", barra: COLOR_SECCION.barra,
};
/** Separación del texto de una cota a su línea (m): TextPosition del motor. */
const TEXTO_COTA = 0.035;

/** `X`, `Y`: de cm de la sección a px; `k`: px por cm. `tinta`: todo en un color (memoria en blanco y negro).
 *  `autocad`: colores y estilo de AutoCAD (vista fiel). */
export function VistaPlanoMuro({ plano, X, Y, k, tinta, autocad }: {
  plano: PlanoMuro; X: (x: number) => number; Y: (y: number) => number; k: number; tinta?: string; autocad?: TintaAutocad;
}) {
  const cad = autocad;
  // Color de una capa del plano en AutoCAD, o el propio del elemento (barras por diámetro, acero inferior / superior)
  const deCapa = (capa: CapaPlano) => (cad ? { concreto: cad.concreto, acero: cad.acero, cotas: cad.cotas, rotulos: cad.rotulos, titulos: cad.titulos }[capa] : undefined);
  const propio = (c?: ColorPlano) => (c ? (cad ? aciHex(COLORES_PLANO[c].aci) : COLORES_PLANO[c].css) : undefined);
  const color = (rol: RolTrazo) => tinta ?? COLOR_ROL[rol];
  const cotaC = tinta ?? cad?.cotas ?? "var(--sb-cota)", cotaTxt = tinta ?? cad?.textoCotas ?? "var(--sb-cota)";
  const textoC = tinta ?? "var(--sb-text)", tenueC = tinta ?? "var(--sb-text-dim)";
  const km = k * 100;                                       // px por metro
  const e = plano.escala ?? 1;                               // textos y cotas a la escala del plano
  const P = (q: P2): [number, number] => [X(q[0] * 100), Y(q[1] * 100)];
  // Texto: en AutoCAD la altura es la de las mayúsculas, con su inclinación (ROMANS a 15°) y sin negrita
  const fuente = (h: number) => (cad ? h * FUENTE_POR_ALTURA : h);
  const estiloTexto = cad ? { fontFamily: FUENTE_AUTOCAD } : {};
  const inclinar = cad ? ` skewX(${-cad.oblicuo})` : "";
  // Ancho de AutoCAD: ROMANS ocupa 0.62·h por carácter (motor: cuadro.ANCHO_CAR), más angosta que su versión TrueType
  const anchoCad = (texto: string, hpx: number) => (cad && texto.length ? { textLength: texto.length * 0.62 * hpx * cad.factorAncho, lengthAdjust: "spacingAndGlyphs" as const } : {});
  const linea = (a: P2, b: P2, w = 0.7, c = cotaC) => {
    const [x1, y1] = P(a), [x2, y2] = P(b);
    return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} strokeWidth={cad ? 1 : w} vectorEffect={cad ? "non-scaling-stroke" : undefined} />;
  };
  const cota = (c: PlanoMuro["cotas"][number], i: number): ReactNode => {
    const s = Math.sign(c.ref - c.pos) || -1;               // hacia el objeto acotado
    const mc = MARCA_COTA * e, ad = AUX_ADENTRO * e, af = AUX_AFUERA * e, tc = TEXTO_COTA * e;
    const marca = (q: P2) => linea([q[0] - mc / 2, q[1] - mc / 2], [q[0] + mc / 2, q[1] + mc / 2], 1.1);
    const fs = fuente(H_COTA * km * e), med = (c.a + c.b) / 2, ac = anchoCad(c.texto, H_COTA * km * e);
    if (c.vertical) {
      const [tx, ty] = P([c.pos + tc, med]);
      return (
        <g key={`c${i}`}>
          {[c.a, c.b].map((y, j) => <g key={j}>{linea([c.pos + s * ad, y], [c.pos - s * af, y])}{marca([c.pos, y])}</g>)}
          {linea([c.pos, c.a], [c.pos, c.b])}
          <text transform={`translate(${tx},${ty}) rotate(-90)${inclinar}`} textAnchor="middle" dominantBaseline="central" fontSize={fs} fill={cotaTxt} {...estiloTexto} {...ac}>{c.texto}</text>
        </g>
      );
    }
    const [tx, ty] = P([med, c.pos - tc]);
    return (
      <g key={`c${i}`}>
        {[c.a, c.b].map((x, j) => <g key={j}>{linea([x, c.pos + s * ad], [x, c.pos - s * af])}{marca([x, c.pos])}</g>)}
        {linea([c.a, c.pos], [c.b, c.pos])}
        <text transform={`translate(${tx},${ty})${inclinar}`} textAnchor="middle" dominantBaseline="central" fontSize={fs} fill={cotaTxt} {...estiloTexto} {...ac}>{c.texto}</text>
      </g>
    );
  };
  const contornos = cad ? [] : plano.trazos.filter((t) => t.rol === "contorno");   // AutoCAD no rellena el concreto
  return (
    <g pointerEvents="none">
      {contornos.map((t, i) => <polygon key={`h${i}`} points={t.puntos.map((q) => P(q).join(",")).join(" ")} fill={tinta ? "#f0f0f0" : COLOR_SECCION.concreto} stroke="none" />)}
      {plano.trazos.map((t, i) => {
        const pts = t.puntos.map((q) => P(q).join(",")).join(" ");
        const ancho = cad ? 1 : t.grosor ? Math.max(1.1, t.grosor * km * 0.55) : t.rol === "contorno" ? 0.9 : 0.7;
        const props = {
          fill: "none", stroke: tinta ?? propio(t.color) ?? deCapa(t.capa) ?? color(t.rol), strokeWidth: ancho, strokeLinejoin: "round" as const, strokeLinecap: "round" as const,
          strokeDasharray: t.segmentado ? `${TRAZO_SEGMENTADO[0] * km} ${TRAZO_SEGMENTADO[1] * km}` : undefined,
          // Como en AutoCAD (sin grosor de línea a la vista): 1 px a cualquier zoom, en columnas, placas y cimentación
          vectorEffect: cad ? ("non-scaling-stroke" as const) : undefined,
        };
        return t.cerrado ? <polygon key={i} points={pts} {...props} /> : <polyline key={i} points={pts} {...props} />;
      })}
      {plano.barras.map((b, i) => { const [x, y] = P(b.c); return <circle key={`b${i}`} cx={x} cy={y} r={Math.max(1.1, b.r * km)} fill={tinta ?? propio(b.color) ?? (cad ? cad.acero : COLOR_SECCION.barra)} />; })}
      {plano.cotas.map(cota)}
      {plano.textos.map((t, i) => {
        const [x, y] = P(t.p);
        const titulo = t.altura === "titulo";
        return (
          <text key={`t${i}`} x={0} y={0} transform={`translate(${x},${y})${t.giro ? ` rotate(${-t.giro})` : ""}${inclinar}`} fontSize={fuente((titulo ? H_TITULO : H_TEXTO) * km * e)}
                fontWeight={titulo && !cad ? 600 : 400} {...estiloTexto} {...anchoCad(t.texto, (titulo ? H_TITULO : H_TEXTO) * km * e)}
                fill={tinta ?? propio(t.color) ?? deCapa(t.capa) ?? (titulo ? textoC : tenueC)} dominantBaseline={t.alinear === "centro" ? "central" : "alphabetic"}
                textAnchor={t.alinear === "centro" ? "middle" : t.alinear === "izq" ? "start" : "end"}>{t.texto}</text>
        );
      })}
    </g>
  );
}

/** Botón de la esquina superior izquierda de las vistas AUTOCAD: cambia entre la vista como en AutoCAD y la de la app. */
export function BotonVistaAutocad({ fiel, onCambiar }: { fiel: boolean; onCambiar: (v: boolean) => void }) {
  return (
    <button type="button" onClick={() => onCambiar(!fiel)}
            title={fiel ? "Ver con la apariencia de la app" : "Ver como se verá en AutoCAD (fondo oscuro y colores de capa)"}
            className="absolute left-1.5 top-1.5 z-20 rounded-[3px] border border-[var(--sb-border)] bg-[var(--sb-bg)] px-1.5 py-[2px] text-[9.5px] font-semibold text-[var(--sb-text-dim)] shadow-sm hover:text-[var(--sb-text)]">
      {fiel ? "Vista app" : "Vista AutoCAD"}
    </button>
  );
}
