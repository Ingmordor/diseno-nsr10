// Piezas comunes de todas las memorias de cálculo (vigas, columnas, placas, zapatas, losas, albañilería, escaleras):
// encabezado, títulos, párrafo, ecuación, tabla, figura y su pie. Un solo estilo de libro: quien lee ya conoce la norma, así
// que el encabezado solo la nombra una vez y los pies de figura y títulos de tabla dicen qué es, sin repetir lo que se ve.
import katex from "katex";
import { Fragment, isValidElement, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** Variables de color de la app en negro sobre blanco, para una figura de la hoja que reúsa un componente del visor. */
export const TINTA_HOJA = { "--sb-text": "#000", "--sb-text-dim": "#000", "--sb-cota": "#000", "--sb-bg": "#fff" } as CSSProperties;

export function Tex({ f, bloque = false }: { f: string; bloque?: boolean }) {
  const html = useMemo(() => katex.renderToString(f, { throwOnError: false, displayMode: bloque }), [f, bloque]);
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Ecuación con su referencia normativa en gris debajo (texto, o con un símbolo como fórmula: TexT). */
export function Ec({ f, ref_ }: { f: string; ref_?: ReactNode }) {
  return (
    <div className="sb-bloque my-1">
      <Tex bloque f={f} />
      {ref_ && <div className="-mt-2 mb-2 text-center text-[11px] italic text-[#555]">{ref_}</div>}
    </div>
  );
}

/** Encabezado de todas las memorias, en este orden: «Memoria de cálculo», el elemento estructural («Vigas de concreto
 *  armado», «Muros de albañilería confinada»…), su identificación y medidas, y la norma (una sola vez). `titulo` solo
 *  para algo que no es un elemento (p. ej. un control de deflexiones). */
export function Encabezado({ elemento, detalle, norma = "Según la NSR-10 (Título C)", titulo = "Memoria de cálculo" }: {
  elemento?: ReactNode; detalle?: ReactNode; norma?: string; titulo?: ReactNode;
}) {
  return (
    <header className="text-center">
      <h1 className="text-[22px]">{titulo}</h1>
      {elemento && <p className="mt-0.5 text-[16px]">{elemento}</p>}
      {detalle && <p className="mt-1 text-[12.5px]">{detalle}</p>}
      <p className="mt-0.5 text-[12.5px] italic text-[#444]">{norma}</p>
    </header>
  );
}

/** Tabla de datos de todas las memorias, como la de albañilería: el símbolo (TeX), su valor con unidades y qué es, en
 *  pocas palabras y sin citas de la norma. Solo lo que el cálculo usa. */
export function TablaParametros({ titulo, filas }: { titulo: string; filas: [simbolo: string, valor: ReactNode, descripcion: ReactNode][] }) {
  return <TablaMem titulo={titulo} cab={["Parámetro", "Valor", "Descripción"]} centro={[1]} izq={[2]}
                   filas={filas.map(([f, v, d]) => [<Tex key="s" f={f} />, v, d])} />;
}

// Símbolos de la norma escritos como texto («Av», «fy», «f'c», «ϕVc», «Mpr,i», «Aoh», «Ph»…): la letra y su subíndice,
// como en la E.060. Solo una lista cerrada de símbolos, con límites de palabra, para no tocar el castellano. «de» (d con
// subíndice e) solo tras un número y sin una palabra detrás: «24 de», «48 de, b», nunca «9.2 de la E.060». Las fuerzas
// últimas por eje (Pu, Mux, Vud…) van antes que Mu y Vu, para que «Mux» sea M con subíndice ux y no quede a medias
const SIMBOLO = new RegExp(
  "(?<![A-Za-zÀ-ÿ\\d])(A's|f's|f'c|f'y|Aoh|Acp|Pcp|Ao|Av|At|As|Ph|Pu|Vud|Vux|Vuy|Mux|Muy|Vu|Vc|Vs|Vn|Ve|Vg|Mu|Mn|Mpr|Tu|Tn|Tcr|Ln|Lo|fy|fs|db|Ec|Icr|Ig|Ie|Ah|Act|Ms|dc|hs|hp)(,[idj])?(?![\\p{L}\\d'])"
  + "|(?<=\\d\\s?)(de)(?=[^\\p{L}\\s]|\\s+[^\\p{L}\\s\\d]|\\s*$)",
  "gu");
/** Signos de una expresión: solo en un texto que los tiene («s ≤ 24 de») el «de» es un símbolo. */
const EXPRESION = /[≤≥=<>·@±×]/;
function partirSimbolo(t: string): [string, string] {
  if (t.startsWith("A'") || t.startsWith("f'")) return [t.slice(0, 2), t.slice(2)];
  return [t[0], t.slice(1)];
}

/** Texto con los símbolos de la norma en notación matemática: «Av» → A con subíndice v, «Mpr,i» → M con subíndice pr,i.
 *  `prosa`: un párrafo, donde «de» es siempre la preposición. */
export function conSubindices(texto: string, prosa = false): ReactNode {
  const partes: ReactNode[] = [];
  let ultimo = 0, k = 0;
  const deSimbolo = !prosa && EXPRESION.test(texto);
  for (const m of texto.matchAll(SIMBOLO)) {
    if (m[3] && !deSimbolo) continue;
    const sim = m[1] ?? m[3], idx = m.index ?? 0;
    if (idx > ultimo) partes.push(texto.slice(ultimo, idx));
    const [base, sub] = partirSimbolo(sim);
    partes.push(<span key={k++} className="whitespace-nowrap">{base}<sub className="text-[0.75em]">{sub}{m[2] ?? ""}</sub></span>);
    ultimo = idx + m[0].length;
  }
  if (!partes.length) return texto;
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return <>{partes}</>;
}

/** Aplica `conSubindices` a los textos sueltos de un contenido (sin entrar en elementos). */
export function formulas(c: ReactNode, prosa = false): ReactNode {
  if (typeof c === "string") return conSubindices(c, prosa);
  if (Array.isArray(c)) return c.map((q, i) => <Fragment key={i}>{formulas(q, prosa)}</Fragment>);
  return c;
}

/** Fórmula dentro de una tabla o un párrafo, a la altura del texto (KaTeX sale un 21 % más grande), con el texto que la
 *  acompaña antes o después sin partirse («A_s» + « del análisis»): la misma pieza que `fx` en la memoria de vigas. */
export const TexT = ({ f, antes, despues }: { f: string; antes?: ReactNode; despues?: ReactNode }) =>
  <span className="whitespace-nowrap">{antes}<span style={{ fontSize: "0.84em" }}><Tex f={f} /></span>{despues}</span>;
/** Armado dentro de una fórmula, con la notación del plano: Ø1/4"@.25 → texto con su comilla. */
export const texArmado = (t: string | null | undefined): string => `\\text{${(t ?? "—").replace(/"/g, "''")}}`;
/** Símbolo con subíndice en la letra del texto («M» + «CM»), como los que escribe `conSubindices`. */
export const Sub = ({ b, s }: { b: ReactNode; s: ReactNode }) => <span className="whitespace-nowrap">{b}<sub className="text-[0.75em]">{s}</sub></span>;

export const Estado = ({ ok }: { ok: boolean }) => <b className="whitespace-nowrap">{ok ? "Cumple" : "No cumple"}</b>;
// El pie no se separa de su figura al paginar (PDF)
export const Pie = ({ n, children }: { n: number; children: ReactNode }) => <p className="sb-pie mb-4 mt-1.5 text-center text-[12.5px]" style={{ breakBefore: "avoid" }}><b>Figura {n}.</b> {children}</p>;
export const H2 = ({ children }: { children: ReactNode }) => <h2 className="mt-6 text-[16px] font-bold">{children}</h2>;
export const H3 = ({ children }: { children: ReactNode }) => <h3 className="mt-4 text-[13.5px] font-bold">{children}</h3>;
export const P = ({ children }: { children: ReactNode }) => <p className="my-1.5 text-justify text-[12.5px]">{formulas(children, true)}</p>;

const LARGO_TEXTO = 26;        // una celda más larga que esto es una descripción: su columna va a la izquierda
/** Texto de una celda, si se puede leer (cadena, número o elemento con texto simple dentro). */
function textoDe(c: ReactNode): string | null {
  if (c === null || c === undefined || typeof c === "boolean") return "";
  if (typeof c === "string" || typeof c === "number") return String(c);
  if (Array.isArray(c)) { const t = c.map(textoDe); return t.some((q) => q === null) ? null : t.join(""); }
  if (isValidElement(c)) return textoDe((c.props as { children?: ReactNode }).children) ?? "";
  return null;
}

/** Celda de `TablaMem` que ocupa `n` columnas: un valor común a varias o, con `izq`, el título de una sección. */
export function Unida(_p: { n: number; izq?: boolean; children?: ReactNode }): null { return null; }
type PropsUnida = Parameters<typeof Unida>[0];
const unida = (c: ReactNode): PropsUnida | null => (isValidElement(c) && c.type === Unida ? (c.props as PropsUnida) : null);

/** Tabla de la memoria: filetes negros arriba, bajo la cabecera y al pie. Se ajusta a su contenido y va centrada (no se
 *  estira al ancho de la hoja). La primera columna (el concepto) va a la izquierda; las columnas de valores, centradas con
 *  su título; una columna con textos largos, a la izquierda. `izq` / `centro`: columnas forzadas a un lado.
 *  `cab`: los títulos, o las filas de una cabecera propia (<tr>…</tr>) cuando agrupa columnas.
 *  `grupos`: columnas donde empieza un grupo (filete vertical fino); `compacta`: letra menor, para tablas muy anchas.
 *  Una celda `<Unida n>` ocupa varias columnas. Si no cabe en la hoja, se aprieta sola (menos aire y luego letra algo
 *  menor): nunca sobresale del papel, ni en la vista previa ni en el PDF. */
export function TablaMem({ titulo, cab, filas, izq = [], centro = [], grupos = [], compacta = false }: {
  titulo?: string; cab: string[] | ReactNode; filas: ReactNode[][]; izq?: number[]; centro?: number[]; grupos?: number[]; compacta?: boolean;
}) {
  const anchos = filas.map((f) => f.map((c) => unida(c)?.n ?? 1));
  const n = Math.max(0, ...anchos.map((a) => a.reduce((s, v) => s + v, 0)));
  // Columna en que empieza cada celda (una celda unida ocupa varias)
  const inicio = anchos.map((a) => { let j = 0; return a.map((v) => { const j0 = j; j += v; return j0; }); });
  const centrada = Array.from({ length: n }, (_, j) => {
    if (centro.includes(j)) return true;
    if (izq.includes(j) || j === 0) return false;
    return filas.every((f, i) => { const k = inicio[i].indexOf(j); return k < 0 || anchos[i][k] > 1 || (textoDe(f[k])?.length ?? 0) <= LARGO_TEXTO; });
  });
  // Con muchas columnas, menos aire entre ellas: que la tabla quepa en la hoja sin partir celdas
  const caja = useRef<HTMLDivElement>(null);
  const [apretar, setApretar] = useState(0);
  useLayoutEffect(() => {
    const t = caja.current?.querySelector("table");
    if (caja.current && t && apretar < 3 && t.offsetWidth > caja.current.clientWidth + 1) setApretar(apretar + 1);
  });
  const aire = ["px-3", "px-1.5", "px-1"][Math.min(2, (n >= 20 ? 2 : n >= 8 ? 1 : 0) + apretar)];
  const letra = compacta || apretar >= 3 ? "text-[10px]" : apretar >= 2 ? "text-[11px]" : "text-[12px]";
  const lado = (j: number) => `${aire} ${centrada[j] ? "text-center" : "text-left"}${grupos.includes(j) ? " border-l border-black" : ""}`;
  return (
    <div ref={caja} className="sb-bloque my-3 flex justify-center">
      <div className="max-w-full">
        {titulo && <div className="mb-1 text-[12.5px]"><b>{titulo.split(".")[0]}.</b>{titulo.slice(titulo.indexOf(".") + 1)}</div>}
        <table className={`min-w-full border-collapse ${letra}`}>
          <thead className="border-y-[1.5px] border-black">
            {/* El título corto de una columna de valores no se parte («Apoyo 1» en un renglón) */}
            {Array.isArray(cab) ? <tr>{(cab as ReactNode[]).map((c, j) => <th key={j} className={`py-1 font-semibold ${lado(j)}${centrada[j] && (textoDe(c)?.length ?? 99) <= 14 ? " whitespace-nowrap" : ""}`}>{formulas(c)}</th>)}</tr> : cab}
          </thead>
          <tbody>
            {filas.map((f, i) => (
              <tr key={i} className={i === filas.length - 1 ? "border-b-[1.5px] border-black" : ""}>
                {f.map((c, k) => {
                  const u = unida(c), j = inicio[i][k];
                  return u ? <td key={k} colSpan={u.n} className={`py-[2px] align-middle ${aire} ${u.izq ? "text-left" : "text-center whitespace-nowrap"}${grupos.includes(j) ? " border-l border-black" : ""}`}>{u.children}</td>
                    : <td key={k} className={`py-[2px] align-middle ${lado(j)} ${centrada[j] ? "whitespace-nowrap" : ""}`}>{formulas(c)}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Figura de ancho fijo (viewBox) que se ajusta a la hoja, centrada; no se parte entre páginas. Trazos y textos nítidos:
 *  la letra de la hoja y su tamaño fijo (no se deforma al achicarse). */
export function Fig({ w, h, children }: { w: number; h: number; children: ReactNode }) {
  return <svg viewBox={`0 0 ${w} ${h}`} className="mx-auto block w-full" style={{ maxWidth: w, breakInside: "avoid" }} preserveAspectRatio="xMidYMid meet"
              fontFamily="serif" textRendering="geometricPrecision">{children}</svg>;
}
