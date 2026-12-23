// Análisis de un tramo de escalera, para el panel «Escalera» y su memoria (como graficosZapata.tsx): el tramo a escala
// real con la carga última de cada zona, la viga simplemente apoyada entre los ejes de sus apoyos con sus reacciones, y
// debajo, alineados, el diagrama de momentos (positivo hacia abajo) con los Mu de diseño (M⁺ = α·Mmáx y el M⁻ de cada
// apoyo, los de la verificación) y el de cortantes con Vu en las secciones a d de la cara. Diagramas con el criterio de
// vigas y losas: positivo azul y negativo rojo, relleno suave y la curva encima. Un <g> de w × h con la paleta de la app
// o con la de la memoria (los mismos colores, con su letra).
import { HALO } from "./graficosComunes";
import { geoEscalera } from "../../lib/escalera";
import type { Escalera, ResultadoEscalera } from "../../types/escaleraDTO";
import { PALETA_ZAPATA_APP, type PaletaZapata } from "./graficosZapata";

const G_CONCRETO = 1.3, G_LINEA = 1, G_FINO = 0.6;
const G_CURVA = 1.2, G_MARCA = 0.9;          // curva de un diagrama y marcas de diseño, como vigas y losas
const ALTO_CARGA = 26;          // px de la carga mayor
const n2 = (v: number) => v.toFixed(2);
// Mismos tokens que los diagramas de vigas (DetalladoView); en la hoja de la memoria valen los del tema claro
const POSITIVO = { linea: "var(--sb-mpos-stroke)", relleno: "var(--sb-mpos-fill)" };
const NEGATIVO = { linea: "var(--sb-mneg-stroke)", relleno: "var(--sb-mneg-fill)" };
// Halo del texto sobre un diagrama: el fondo de la vista (blanco en la hoja .sb-imprimible)
// Rótulo de un diagrama y su ancho estimado (el de anchoTexto de AlzadoEstribos), para ubicarlo sin montarse con otro
type Rotulo = { x: number; y: number; ancla: "start" | "middle" | "end"; t: string };
const anchoTexto = (t: string, fs: number) => t.length * fs * 0.55;

/** Serie [x, v] con los cruces por cero intercalados: cada signo se rellena justo hasta el cero, sin escalones. */
function conCeros(xs: number[], vs: number[]): [number, number][] {
  const out: [number, number][] = [];
  xs.forEach((x, i) => {
    const v0 = vs[i - 1];
    if (i && v0 * vs[i] < 0) out.push([xs[i - 1] + ((x - xs[i - 1]) * v0) / (v0 - vs[i]), 0]);
    out.push([x, vs[i]]);
  });
  return out;
}

/** La parte de un signo de un diagrama: relleno desde la base y la curva encima, sin trazo sobre la base (areaDesde de vigas). */
function Signo({ serie, signo, X, Y, y0 }: { serie: [number, number][]; signo: 1 | -1; X: (x: number) => number; Y: (v: number) => number; y0: number }) {
  const v = (q: number) => (signo > 0 ? Math.max(0, q) : Math.min(0, q)), c = signo > 0 ? POSITIVO : NEGATIVO;
  if (!serie.some(([, q]) => Math.abs(v(q)) > 1e-9)) return null;
  let d = "", abierta = false;
  for (let i = 1; i < serie.length; i++) {
    const a = v(serie[i - 1][1]), b = v(serie[i][1]);
    if (!a && !b) { abierta = false; continue; }
    if (!abierta) { d += `M${X(serie[i - 1][0])},${Y(a)}`; abierta = true; }
    d += `L${X(serie[i][0])},${Y(b)}`;
  }
  const xa = X(serie[0][0]), xb = X(serie[serie.length - 1][0]);
  return (
    <g>
      <polygon points={`${xa},${y0} ${serie.map(([x, q]) => `${X(x)},${Y(v(q))}`).join(" ")} ${xb},${y0}`} fill={c.relleno} stroke="none" />
      <path d={d} fill="none" stroke={c.linea} strokeWidth={G_CURVA} strokeLinejoin="round" />
    </g>
  );
}

/** Tramo de x donde la serie está por encima de `nivel` (de su primer a su último cruce); null si no lo cruza. */
function sobreNivel(xs: number[], vs: number[], nivel: number): [number, number] | null {
  let a: number | null = null, b: number | null = null;
  for (let i = 1; i < xs.length; i++) {
    const v0 = vs[i - 1] - nivel, v1 = vs[i] - nivel;
    if (v0 < 0 && v1 >= 0 && a === null) a = xs[i - 1] + ((xs[i] - xs[i - 1]) * -v0) / (v1 - v0);
    if (v0 >= 0 && v1 < 0) b = xs[i - 1] + ((xs[i] - xs[i - 1]) * v0) / (v0 - v1);
  }
  return a !== null && b !== null ? [a, b] : null;
}

/** Alto de la figura de la memoria para un ancho w: el que deja el tramo a la escala que permite el ancho (su banda es el
 *  40 % del alto), entre 430 y 600 px; así un tramo bajo no queda perdido en blanco ni uno alto se achica. */
export function altoAnalisisEscalera(e: Escalera, r: ResultadoEscalera, w: number): number {
  const g = geoEscalera(e), a = r.analisis, xs = g.contorno.map((q) => q[0]), ys = g.contorno.map((q) => q[1]);
  const k = (w - 128) / (Math.max(...xs, a.x_fin) - Math.min(...xs, a.x_ini));
  return Math.round(Math.min(600, Math.max(430, ((Math.max(...ys) - Math.min(...ys)) * k + ALTO_CARGA + 30) / 0.4)));
}

export function GraficoAnalisisEscalera({ e, r, w, h, p = PALETA_ZAPATA_APP }: { e: Escalera; r: ResultadoEscalera; w: number; h: number; p?: PaletaZapata }) {
  const g = geoEscalera(e), a = r.analisis, espejo = e.sentido === -1;
  const xs = g.contorno.map((q) => q[0]), ys = g.contorno.map((q) => q[1]);
  const xMin = Math.min(...xs, a.x_ini), xMax = Math.max(...xs, a.x_fin), yMin = Math.min(...ys), yMax = Math.max(...ys);
  const ML = 64, MR = 64, fs = p.fs;
  // Tres bandas: el tramo con sus cargas (a escala real, hasta ~40 % del alto) y los dos diagramas
  const altoTramo = Math.max(60, h * 0.40 - ALTO_CARGA - 30);
  const k = Math.min((w - ML - MR) / (xMax - xMin), altoTramo / (yMax - yMin));
  const x0 = (w - (xMax - xMin) * k) / 2;
  const X = (x: number) => (espejo ? x0 + (xMax - x) * k : x0 + (x - xMin) * k);
  const yTope = 26 + ALTO_CARGA + 14, Y = (y: number) => yTope + (yMax - y) * k;
  const yViga = Y(yMin) + 16;
  const resto = h - yViga - 26, altoM = Math.max(30, resto * 0.52 - 26), altoV = Math.max(24, resto * 0.48 - 30);
  // Hacia arriba, el M⁻ del voladizo y el de diseño en cada apoyo (el que verifica el acero superior)
  const yBase = yViga + 30, mNeg = Math.max(0, ...a.M.map((m) => -m), a.Mneg_i, a.Mneg_s), kM = altoM / Math.max(a.Mmax + mNeg, 1e-9);
  const vMax = Math.max(...a.V.map(Math.abs)), kV = (altoV / 2) / Math.max(vMax, 1e-9), yM0 = yBase + mNeg * kM, yV0 = yBase + altoM + 34 + altoV / 2;
  const wMax = Math.max(...r.zonas.map((z) => z.wu), 1e-9);
  // Zonas contiguas con la misma carga (el descanso y su tramo sobre el apoyo) se dibujan y rotulan como una sola: sin
  // una franja de flechas suelta ni el mismo valor dos veces
  const zonas = r.zonas.reduce<{ x0: number; x1: number; wu: number }[]>((acc, z) => {
    const u = acc[acc.length - 1];
    if (u && Math.abs(u.x1 - z.x0) < 1e-6 && Math.abs(u.wu - z.wu) < 1e-6) u.x1 = z.x1; else acc.push({ x0: z.x0, x1: z.x1, wu: z.wu });
    return acc;
  }, []);
  // Con el tramo en espejo (sube hacia la izquierda) el cortante se lee de izquierda a derecha, como en vigas: cambia de signo
  const sv = espejo ? -1 : 1;
  const YM = (m: number) => yM0 + m * kM, YV = (v: number) => yV0 - sv * v * kV;
  const serieM = conCeros(a.x, a.M), serieV = conCeros(a.x, a.V.map((v) => sv * v));
  const ancla = (x: number) => (X(x) < w / 2 ? "start" : "end");
  // Caja de un rótulo (ancho estimado con la letra de la vista) y si choca con otro: en x con 8 px de aire, en y un renglón
  const caja = (q: Rotulo) => { const an = anchoTexto(q.t, fs), x0 = q.ancla === "start" ? q.x : q.ancla === "end" ? q.x - an : q.x - an / 2; return [x0, x0 + an]; };
  const chocan = (p: Rotulo, q: Rotulo) => Math.abs(p.y - q.y) < fs + 1 && caja(p)[0] < caja(q)[1] + 8 && caja(q)[0] < caja(p)[1] + 8;
  const cabe = (q: Rotulo) => caja(q)[0] >= 2 && caja(q)[1] <= w - 2;
  // Valor de cada zona sobre su propia banda, con la unidad si cabe; si se monta con el de la vecina, sube un renglón
  const rotCarga = zonas.reduce<Rotulo[]>((acc, z) => {
    const xa = Math.min(X(z.x0), X(z.x1)), xb = Math.max(X(z.x0), X(z.x1)), yb = yTope - 8;
    const conU = `${n2(z.wu)} tonf/m`, t = anchoTexto(conU, fs) <= xb - xa - 4 ? conU : n2(z.wu);
    const q: Rotulo = { x: (xa + xb) / 2, y: yb - Math.max(8, (z.wu / wMax) * ALTO_CARGA) - 4, ancla: "middle", t };
    const prev = acc[acc.length - 1];
    acc.push(prev && chocan(prev, q) ? { ...q, y: Math.min(q.y, prev.y) - fs - 1 } : q);
    return acc;
  }, []);
  // M⁺ de diseño (α·Mmáx): si α < 1, una cuerda a su nivel dentro del diagrama y el rótulo por fuera, bajo ese nivel y a
  // su lado (ahí la curva ya va por encima, nada la cruza), a la derecha o, si no cabe, a la izquierda; con α = 1 es el
  // máximo y el rótulo va bajo la curva
  const yMd = YM(a.Mpos), cuerda = a.Mmax - a.Mpos > 0.005 ? sobreNivel(a.x, a.M, a.Mpos) : null;
  const rotPos = ((): Rotulo => {
    const t = `Mu⁺ = ${n2(a.Mpos)} tonf·m`, bajo: Rotulo = { x: X(a.x_Mmax), y: YM(a.Mmax) + fs + 3, ancla: "middle", t };
    if (!cuerda) return bajo;
    const c0 = Math.min(X(cuerda[0]), X(cuerda[1])), c1 = Math.max(X(cuerda[0]), X(cuerda[1]));
    return [{ x: c1 + 10, y: yMd + fs + 2, ancla: "start", t } as Rotulo, { x: c0 - 10, y: yMd + fs + 2, ancla: "end", t } as Rotulo].find(cabe) ?? bajo;
  })();
  // M⁻ de cada apoyo, de izquierda a derecha en pantalla. Los rótulos van hacia el centro si caben los dos; si no, uno
  // solo centrado cuando valen lo mismo, o cada uno a su lado libre (hacia afuera). Nunca se montan, ni en un tramo corto
  const apoyosM = ([[a.xi, a.Mneg_i, a.Mvol_i], [a.xs, a.Mneg_s, a.Mvol_s]] as const)
    .filter(([, m]) => m > 0.005).map(([x, m, vol]) => ({ x, m, vol })).sort((p, q) => X(p.x) - X(q.x));
  const rotNeg = ((): Rotulo[] => {
    const rot = (x: number, m: number, lado: "start" | "end"): Rotulo => ({ x: X(x) + (lado === "start" ? 3 : -3), y: YM(-m) - 4, ancla: lado, t: `Mu⁻ = ${n2(m)} tonf·m` });
    if (apoyosM.length < 2) return apoyosM.map((q) => rot(q.x, q.m, ancla(q.x)));
    const [iz, de] = apoyosM, adentro = [rot(iz.x, iz.m, "start"), rot(de.x, de.m, "end")];
    if (!chocan(adentro[0], adentro[1])) return adentro;
    if (adentro[0].t === adentro[1].t) return [{ x: (X(iz.x) + X(de.x)) / 2, y: Math.min(adentro[0].y, adentro[1].y), ancla: "middle", t: adentro[0].t }];
    // Hacia afuera, sin salirse del dibujo: el que no cabe se corre hacia adentro, por encima de su marca
    const afuera = [rot(iz.x, iz.m, "end"), rot(de.x, de.m, "start")].map((q) => {
      const an = anchoTexto(q.t, fs);
      return { ...q, x: q.ancla === "end" ? Math.max(q.x, 2 + an) : Math.min(q.x, w - 2 - an) };
    });
    if (!chocan(afuera[0], afuera[1])) return afuera;
    // Un dibujo tan angosto que ni así caben: un solo rótulo con los dos valores, de izquierda a derecha (otro renglón
    // más arriba chocaría con las reacciones)
    return [{ x: (X(iz.x) + X(de.x)) / 2, y: Math.min(adentro[0].y, adentro[1].y), ancla: "middle", t: `Mu⁻ = ${n2(iz.m)} y ${n2(de.m)} tonf·m` }];
  })();
  return (
    <g fontFamily={p.fuente} fontSize={fs}>
      {/* Tramo y cargas últimas por zona */}
      <polygon points={g.contorno.map((q) => `${X(q[0])},${Y(q[1])}`).join(" ")} fill={p.concreto} stroke={p.borde} strokeWidth={G_CONCRETO} strokeLinejoin="round" />
      {zonas.map((z, i) => {
        const xa = Math.min(X(z.x0), X(z.x1)), xb = Math.max(X(z.x0), X(z.x1)), alto = Math.max(8, (z.wu / wMax) * ALTO_CARGA), yb = yTope - 8;
        const nf = Math.max(2, Math.round((xb - xa) / 22)), q = rotCarga[i];
        return (
          <g key={i}>
            <rect x={xa} y={yb - alto} width={xb - xa} height={alto} fill={p.rellenoPresion} stroke={p.presion} strokeWidth={G_FINO} />
            {Array.from({ length: nf + 1 }, (_, j) => { const x = xa + ((xb - xa) * j) / nf; return <path key={j} d={`M${x},${yb - alto}V${yb}M${x - 2.2},${yb - 4}L${x},${yb}L${x + 2.2},${yb - 4}`} fill="none" stroke={p.presion} strokeWidth={G_FINO} />; })}
            <text x={q.x} y={q.y} textAnchor="middle" fill={p.texto}>{q.t}</text>
          </g>
        );
      })}
      {/* Viga idealizada, apoyos y reacciones */}
      <line x1={X(a.x_ini)} y1={yViga} x2={X(a.x_fin)} y2={yViga} stroke={p.borde} strokeWidth={G_LINEA} />
      {([[a.xi, a.Ri_u], [a.xs, a.Rs_u]] as const).map(([x, R], i) => (
        <g key={i}>
          <path d={`M${X(x)},${yViga}l-5,9h10z`} fill="none" stroke={p.borde} strokeWidth={G_LINEA} strokeLinejoin="round" />
          <text x={X(x) + (X(x) < w / 2 ? -9 : 9)} y={yViga + 9} textAnchor={X(x) < w / 2 ? "end" : "start"} fill={p.texto}>{n2(R)} tonf</text>
        </g>
      ))}
      <text x={w / 2} y={yViga - 4} textAnchor="middle" fill={p.tenue}>L = {n2(a.L)} m</text>
      {/* Momentos (positivo abajo, azul; negativo arriba, rojo) con los Mu de diseño */}
      {[1, -1].map((s) => <Signo key={s} serie={serieM} signo={s as 1 | -1} X={X} Y={YM} y0={yM0} />)}
      <line x1={X(a.x_ini)} y1={yM0} x2={X(a.x_fin)} y2={yM0} stroke={p.borde} strokeWidth={G_LINEA} />
      {cuerda && <line x1={X(cuerda[0])} y1={yMd} x2={X(cuerda[1])} y2={yMd} stroke={POSITIVO.linea} strokeWidth={G_MARCA} strokeDasharray="4 3" />}
      {a.Mpos > 0.005 && <text x={rotPos.x} y={rotPos.y} textAnchor={rotPos.ancla} fill={POSITIVO.linea} {...HALO}>{rotPos.t}</text>}
      {/* M⁻ de cada apoyo: sobre la curva si la da el voladizo; si no, su marca, como el momento mínimo de losas */}
      {apoyosM.map(({ x, m, vol }, i) => m - vol > 0.005 && (
        <g key={i} stroke={NEGATIVO.linea} strokeWidth={G_MARCA}>
          <line x1={X(x)} y1={YM(-vol)} x2={X(x)} y2={YM(-m)} strokeDasharray="3 2" />
          <line x1={X(x) - 4} y1={YM(-m)} x2={X(x) + 4} y2={YM(-m)} />
        </g>
      ))}
      {rotNeg.map((q, i) => <text key={i} x={q.x} y={q.y} textAnchor={q.ancla} fill={NEGATIVO.linea} {...HALO}>{q.t}</text>)}
      <text x={Math.min(X(a.x_ini), X(a.x_fin)) - 8} y={yM0 + 3} textAnchor="end" fill={p.tenue}>M</text>
      {/* Cortantes (positivo arriba, azul; negativo abajo, rojo) y las secciones a d de la cara */}
      {[1, -1].map((s) => <Signo key={s} serie={serieV} signo={s as 1 | -1} X={X} Y={(v) => yV0 - v * kV} y0={yV0} />)}
      <line x1={X(a.x_ini)} y1={yV0} x2={X(a.x_fin)} y2={yV0} stroke={p.borde} strokeWidth={G_LINEA} />
      {[r.corte.inf, r.corte.sup].map((s, i) => {
        const v = a.V[a.x.reduce((m, x, j) => (Math.abs(x - s.x) < Math.abs(a.x[m] - s.x) ? j : m), 0)], yv = YV(v);
        return (
          <g key={i}>
            <line x1={X(s.x)} y1={yV0} x2={X(s.x)} y2={yv} stroke={p.tenue} strokeWidth={0.8} strokeDasharray="2 2" />
            <text x={X(s.x) + (ancla(s.x) === "start" ? 5 : -5)} y={yv + (yv <= yV0 ? -4 : fs + 2)} textAnchor={ancla(s.x)} fill={s.dc > 1 + 1e-9 ? "var(--sb-fail)" : p.texto} {...HALO}>Vu = {n2(s.vu)} tonf</text>
          </g>
        );
      })}
      <text x={Math.min(X(a.x_ini), X(a.x_fin)) - 8} y={yV0 + 3} textAnchor="end" fill={p.tenue}>V</text>
    </g>
  );
}
