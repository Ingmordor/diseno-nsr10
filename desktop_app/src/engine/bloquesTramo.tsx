// Datos de flexión, corte y verificaciones de cada tramo, con las ediciones manuales aplicadas: una sola fuente para
// la tabla «Diseño por flexión y corte», la memoria y los avisos de lo que no verifica.

import type { ReactNode } from "react";
import { asMin, asMinExigido, limitesConfinamiento, rhoMax, separacionPorCorte } from "../lib/norma";
import type { Cara, EdicionEstribo, PayloadDiseno, SistemaEstructural, TramoRender } from "../types/beamDTO";
import { areaBarra, diamBarra } from "./aceros";
import { analizarSeccionDoble, finConfinamiento, peralteEfectivo, separacionEstribo, phiMnExacto, seccionesDePayload, verificarGanchos, type AnalisisSeccionDoble, type Recalculo, type SeccionTramo } from "./capacidad";
import { disenoTorsion } from "./torsion";

export const f2 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(2) : "-");
export const f1 = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(1) : "-");
export const fDim = (v: number) => (Number.isInteger(v) ? String(v) : f1(v));

export const NOMBRES_SISTEMA: Record<string, string> = {
  porticos: "Pórticos (E.060 21.5)",
  muros: "Muros o dual tipo I (E.060 21.4)",
  albanileria: "Albañilería (momentos × 1.25)",
  no_sismica: "Solo gravedad: sin responsabilidad sísmica (E.060 cap. 7, 10, 11 y 12)",
};

/**
 * |V| (tonf) a x (m) de la cara izquierda con el sismo del pórtico × 2.5 (E.060 21.4.3 b): el mayor de
 * 1.25(CM+CV) ± 2.5 CS y 0.9 CM ± 2.5 CS, como TramoContinuo.cortante_sismo_25. null si el modelo no trae fuerzas por caso.
 */
function cortanteSismo25(tr: TramoRender | undefined, x: number): number | null {
  const casos = tr?.casos, xs = tr?.x_casos;
  if (!casos?.CM || !casos.CV || !xs) return null;
  const elegido = tr?.caso_sismo === "SX" || tr?.caso_sismo === "SY" ? casos[tr.caso_sismo] : undefined;
  const sismos = elegido ? [elegido] : [casos.SX, casos.SY].filter((q) => q !== undefined);
  if (!sismos.length) return null;
  const vs = Math.max(...sismos.map((q) => Math.max(Math.abs(interpEn(xs, q.V_max, x)), Math.abs(interpEn(xs, q.V_min, x)))));
  const vcm = interpEn(xs, casos.CM.V_max, x), vcv = interpEn(xs, casos.CV.V_max, x);
  return Math.max(Math.abs(1.25 * (vcm + vcv)), Math.abs(0.9 * vcm)) + 2.5 * vs;
}

function interpEn(xs: number[], ys: number[], xObj: number): number {
  if (!xs.length || !ys.length) return 0;
  const n = Math.min(xs.length, ys.length);
  if (xObj <= xs[0]) return ys[0];
  if (xObj >= xs[n - 1]) return ys[n - 1];
  for (let i = 0; i < n - 1; i++) {
    if (xObj <= xs[i + 1]) {
      const dx = xs[i + 1] - xs[i];
      const t = dx > 1e-9 ? (xObj - xs[i]) / dx : 0;
      return ys[i] + t * (ys[i + 1] - ys[i]);
    }
  }
  return ys[n - 1];
}

export function Estado({ ok, aviso = false }: { ok: boolean; aviso?: boolean }) {
  if (!ok && aviso) return <span className="font-semibold text-[var(--sb-label-orange)]">Aviso</span>;
  return <span className={ok ? "font-semibold text-[var(--sb-text)]" : "font-semibold text-[var(--sb-fail)]"}>{ok ? "OK" : "NO"}</span>;
}

interface ColFlexion {
  etiqueta: string;
  Mu: number;
  d: number;
  req?: number;
  As: number;
  As_c: number;
  d_c: number;
  corr: string;
  bas: string;
  doble: AnalisisSeccionDoble;
  phiDiseno: number;
  /** As requerido con el criterio de mínimo de la norma elegida. */
  asReq: number;
}

function datosFlexionTramo(
  p: PayloadDiseno,
  k: number,
  sec: SeccionTramo,
  rec: Recalculo,
  hayEdicionBarras: boolean,
  sistema: SistemaEstructural,
): { cols: ColFlexion[]; filas: ReactNode[][]; tsv: string[][] } {
  const det = p.detallado!;
  const cfg = p.viga.config;
  const t = det.tramos[k];
  const tr = p.tramos_render[k];
  const cap = t.capacidades;
  const nSup = det.nudos.superior;
  const nInf = det.nudos.inferior;
  const ai = t.apoyo_izq as number;
  const ad = t.apoyo_der as number;
  const { fc, fy } = sec;
  const b = sec.b;
  const h = sec.h;

  const baston = (nudo: { piezas: { lados: string[]; seleccion: string }[] }, lado: string) =>
    nudo.piezas.filter((q) => q.lados.includes(lado)).map((q) => q.seleccion).join(" + ") || "-";

  const d1Sup = peralteEfectivo(cfg, sec, diamBarra(det.corridas.sup.diametro) || 1.588, 1);
  const d1Inf = peralteEfectivo(cfg, sec, diamBarra(det.corridas.inf.diametro) || 1.588, 1);
  const dcSupBase = Math.max(3, h - d1Sup);
  const dcInfBase = Math.max(3, h - d1Inf);

  const aceroEnX = (x: number, cara: Cara) => {
    const bs = rec.barras.filter((q) => q.cara === cara && q.x_inicio - 1e-4 <= x && x <= q.x_fin + 1e-4);
    const As = bs.reduce((acc, q) => acc + q.area, 0);
    const capas = bs.length ? Math.max(1, ...bs.map((q) => q.capa)) : 1;
    const db = bs.length ? Math.max(...bs.map((q) => diamBarra(q.diametro))) : 1.588;
    const corrBs = bs.filter((q) => q.tipo.startsWith("CORRIDA"));
    const basBs = bs.filter((q) => !q.tipo.startsWith("CORRIDA"));
    const fmt = (arr: typeof bs) => (arr.length ? arr.map((q) => `${q.cantidad}ø${q.diametro}`).join(" + ") : "-");
    return { As, d: peralteEfectivo(cfg, sec, db, capas), corr: fmt(corrBs), bas: fmt(basBs) };
  };

  let rawCols: Omit<ColFlexion, "doble" | "phiDiseno" | "asReq">[];
  if (hayEdicionBarras && tr) {
    const xI = tr.x_inicio + 0.005;
    const xC = (tr.x_inicio + tr.x_fin) / 2;
    const xD = tr.x_fin - 0.005;
    const sI = aceroEnX(xI, "sup"), iI = aceroEnX(xI, "inf");
    const sC = aceroEnX(xC, "sup"), iC = aceroEnX(xC, "inf");
    const sD = aceroEnX(xD, "sup"), iD = aceroEnX(xD, "inf");
    rawCols = [
      { etiqueta: "Bastón sup. izq.", Mu: cap.izq.Mu_neg, d: sI.d, As: sI.As, As_c: iI.As, d_c: dcInfBase, corr: sI.corr, bas: sI.bas },
      { etiqueta: "Bastón sup. der.", Mu: cap.der.Mu_neg, d: sD.d, As: sD.As, As_c: iD.As, d_c: dcInfBase, corr: sD.corr, bas: sD.bas },
      { etiqueta: "Bastón inf. izq.", Mu: cap.izq.Mu_pos, d: iI.d, As: iI.As, As_c: sI.As, d_c: dcSupBase, corr: iI.corr, bas: iI.bas },
      { etiqueta: "Centro inf.", Mu: cap.centro.Mu_pos, d: iC.d, As: iC.As, As_c: sC.As, d_c: dcSupBase, corr: iC.corr, bas: iC.bas },
      { etiqueta: "Bastón inf. der.", Mu: cap.der.Mu_pos, d: iD.d, As: iD.As, As_c: sD.As, d_c: dcSupBase, corr: iD.corr, bas: iD.bas },
    ];
  } else {
    rawCols = [
      {
        etiqueta: "Bastón sup. izq.",
        Mu: cap.izq.Mu_neg,
        d: cap.izq.d_sup,
        req: nSup[ai].lados.der?.As_req,
        As: cap.izq.As_sup,
        As_c: cap.izq.As_inf,
        d_c: Math.max(3, h - cap.izq.d_inf),
        corr: det.corridas.sup.texto,
        bas: baston(nSup[ai], "der"),
      },
      {
        etiqueta: "Bastón sup. der.",
        Mu: cap.der.Mu_neg,
        d: cap.der.d_sup,
        req: nSup[ad].lados.izq?.As_req,
        As: cap.der.As_sup,
        As_c: cap.der.As_inf,
        d_c: Math.max(3, h - cap.der.d_inf),
        corr: det.corridas.sup.texto,
        bas: baston(nSup[ad], "izq"),
      },
      {
        etiqueta: "Bastón inf. izq.",
        Mu: cap.izq.Mu_pos,
        d: cap.izq.d_inf,
        req: nInf[ai].lados.der?.As_req,
        As: cap.izq.As_inf,
        As_c: cap.izq.As_sup,
        d_c: dcSupBase,
        corr: det.corridas.inf.texto,
        bas: baston(nInf[ai], "der"),
      },
      {
        etiqueta: "Centro inf.",
        Mu: cap.centro.Mu_pos,
        d: cap.centro.d_inf,
        req: t.balancin.requiere ? t.balancin.As_req : det.corridas.inf.As_req,
        As: cap.centro.As_inf,
        As_c: det.corridas.sup.area,
        d_c: dcSupBase,
        corr: det.corridas.inf.texto,
        bas: t.balancin.requiere ? t.balancin.seleccion : "-",
      },
      {
        etiqueta: "Bastón inf. der.",
        Mu: cap.der.Mu_pos,
        d: cap.der.d_inf,
        req: nInf[ad].lados.izq?.As_req,
        As: cap.der.As_inf,
        As_c: cap.der.As_sup,
        d_c: dcSupBase,
        corr: det.corridas.inf.texto,
        bas: baston(nInf[ad], "izq"),
      },
    ];
  }

  const aciFlex = cfg.criterios_aci !== false;
  const cols: ColFlexion[] = rawCols.map((c) => {
    const doble = analizarSeccionDoble(c.Mu, c.As, c.d, c.As_c, c.d_c, sec, cfg.considerar_as_compresion, rhoMax(fc, fy, sistema));
    const phiDiseno = cfg.considerar_as_compresion ? doble.phiMn_con_As : doble.phiMn_sin_As;
    // Si el análisis pide menos que el mínimo: ACI 318 admite 4/3·As; la E.060 sísmica exige siempre el mínimo
    const asReq = Math.max(doble.As_req, asMinExigido(doble.As_req, asMin(fc, fy, b, h, c.d, aciFlex), aciFlex));
    return { ...c, doble, phiDiseno, asReq };
  });

  const asMinCol = (c: ColFlexion) => asMin(fc, fy, b, h, c.d, aciFlex);
  const asRequeridoCol = (c: ColFlexion) => c.asReq;
  const def: [string, string, (c: ColFlexion) => string | ReactNode, (c: ColFlexion) => string][] = [
    ["Mu", "tonf·m", (c) => f2(c.Mu), (c) => f2(c.Mu)],
    ["b", "cm", () => fDim(b), () => fDim(b)],
    ["h", "cm", () => fDim(h), () => fDim(h)],
    ["d", "cm", (c) => f1(c.d), (c) => f1(c.d)],
    ["As del análisis", "cm²", (c) => f2(c.doble.As_req), (c) => f2(c.doble.As_req)],
    ["As requerido", "cm²", (c) => f2(asRequeridoCol(c)), (c) => f2(asRequeridoCol(c))],
    ["As mín", "cm²", (c) => f2(asMinCol(c)), (c) => f2(asMinCol(c))],
    ["ρmáx·b·d", "cm²", (c) => f2(c.doble.As_max_base), (c) => f2(c.doble.As_max_base)],
    ["+ A's·f's/fy", "cm²", (c) => f2(c.doble.deltaAs_comp), (c) => f2(c.doble.deltaAs_comp)],
    ["As máx", "cm²", (c) => f2(c.doble.As_max), (c) => f2(c.doble.As_max)],
    ["As diseño (colocado)", "cm²", (c) => f2(c.As), (c) => f2(c.As)],
    ["Corrida", "-", (c) => c.corr.replace(/Ø/g, "ø"), (c) => c.corr.replace(/Ø/g, "ø")],
    ["Bastón", "-", (c) => c.bas.replace(/Ø/g, "ø"), (c) => c.bas.replace(/Ø/g, "ø")],
    ["A's (compresión)", "cm²", (c) => f2(c.As_c), (c) => f2(c.As_c)],
    ["d'", "cm", (c) => f1(c.d_c), (c) => f1(c.d_c)],
    ["c", "cm", (c) => f2(c.doble.c), (c) => f2(c.doble.c)],
    ["a = β1·c", "cm", (c) => f2(c.doble.a), (c) => f2(c.doble.a)],
    ["f's", "kg/cm²", (c) => String(Math.round(c.doble.fs_prima)), (c) => String(Math.round(c.doble.fs_prima))],
    ["A's fluye", "-", (c) => c.doble.fluye, (c) => c.doble.fluye],
    ["Sección", "-", (c) => c.doble.seccion, (c) => c.doble.seccion],
    ["ϕMn sin A's", "tonf·m", (c) => f2(c.doble.phiMn_sin_As), (c) => f2(c.doble.phiMn_sin_As)],
    ["ϕMn con A's", "tonf·m", (c) => f2(c.doble.phiMn_con_As), (c) => f2(c.doble.phiMn_con_As)],
    ["Requiere A's", "-", (c) => (c.doble.requiere_As ? "Sí" : "No"), (c) => (c.doble.requiere_As ? "Sí" : "No")],
    [
      "ϕMn ≥ Mu",
      "-",
      (c) => <Estado ok={c.phiDiseno >= c.Mu - 1e-3} />,
      (c) => (c.phiDiseno >= c.Mu - 1e-3 ? "OK" : "NO"),
    ],
  ];

  return {
    cols,
    filas: def.map(([n, u, fn]) => [n, u, ...cols.map(fn)]),
    tsv: def.map(([n, u, , fnT]) => [n, u, ...cols.map(fnT)]),
  };
}

function filasVerifFlexion(
  p: PayloadDiseno,
  k: number,
  sec: SeccionTramo,
  cols: ColFlexion[],
  rec: Recalculo,
  sistema: SistemaEstructural,
): { filas: ReactNode[][]; tsv: string[][] } {
  const det = p.detallado!;
  const cfg = p.viga.config;
  const tr = p.tramos_render[k];
  const { fc, fy, b } = sec;

  const xm = tr ? (tr.x_inicio + tr.x_fin) / 2 : 0;
  const corrSupBs = rec.barras.filter((q) => q.cara === "sup" && q.tipo.startsWith("CORRIDA") && q.x_inicio <= xm && xm <= q.x_fin);
  const corrInfBs = rec.barras.filter((q) => q.cara === "inf" && q.tipo.startsWith("CORRIDA") && q.x_inicio <= xm && xm <= q.x_fin);
  const nCorrSup = corrSupBs.length ? corrSupBs.reduce((a, q) => a + q.cantidad, 0) : (det.corridas.sup.cantidad as number);
  const nCorrInf = corrInfBs.length ? corrInfBs.reduce((a, q) => a + q.cantidad, 0) : (det.corridas.inf.cantidad as number);
  const areaCorrSup = corrSupBs.length ? corrSupBs.reduce((a, q) => a + q.area, 0) : (det.corridas.sup.area as number);
  const areaCorrInf = corrInfBs.length ? corrInfBs.reduce((a, q) => a + q.area, 0) : (det.corridas.inf.area as number);

  const dSup1 = peralteEfectivo(cfg, sec, diamBarra(det.corridas.sup.diametro) || 1.588, 1);
  const dInf1 = peralteEfectivo(cfg, sec, diamBarra(det.corridas.inf.diametro) || 1.588, 1);
  const aci = cfg.criterios_aci !== false;
  const asMinSup = asMin(fc, fy, b, sec.h, dSup1, aci);
  const asMinInf = asMin(fc, fy, b, sec.h, dInf1, aci);

  const limAsMax = (c: ColFlexion) => c.doble.As_max;
  const gob = cols.reduce((best, c) => (c.As / Math.max(1e-3, limAsMax(c)) > best.As / Math.max(1e-3, limAsMax(best)) ? c : best), cols[0]);
  const limGob = limAsMax(gob);

  const phiInfIzq = cols[2].phiDiseno;
  const phiInfDer = cols[4].phiDiseno;
  // Manda el diagrama, como en k1 (decisión del usuario): la corrida ≥ k2 del mayor Mu de diseño en las caras, igual
  // que el motor; no de la resistencia colocada, que sube al redondear las barras
  const muMaxCaras = Math.max(...[cols[0], cols[1], cols[2], cols[4]].map((c) => Math.abs(c.Mu)));
  const k2 = Number(det.tramos?.[k]?.curvas?.k2 ?? 0.25);
  const k2Txt = Math.abs(k2 - 0.25) < 1e-6 ? "1/4" : k2.toFixed(2);

  const phiCorrSup = phiMnExacto(areaCorrSup, dSup1, areaCorrInf, Math.max(3, sec.h - dInf1), sec, cfg.considerar_as_compresion);
  const phiCorrInf = phiMnExacto(areaCorrInf, dInf1, areaCorrSup, Math.max(3, sec.h - dSup1), sec, cfg.considerar_as_compresion);

  // Solo gravedad: sin los requisitos de flexión del cap. 21 (k1, k2 y mínimo de la corrida); las 2 corridas por cara
  // quedan como integridad estructural (7.13), igual que en el motor
  const sism = sistema !== "no_sismica";
  const artCorr = !sism ? "7.13" : sistema === "porticos" ? "21.5.2.1" : "21.4.4.1";
  const artCap = sistema === "porticos" ? "21.5.2.2" : "21.4.4.3";
  const k1 = sistema === "porticos" ? 0.5 : 1 / 3;
  const k1Txt = sistema === "porticos" ? "1/2" : "1/3";

  const items: { desc: string; norma: string; unidad: string; lim: string; col: string; ok: boolean; aviso?: boolean }[] = [
    { desc: "Mínimo 2 barras corridas superiores", norma: artCorr, unidad: "barras", lim: "2", col: String(nCorrSup), ok: nCorrSup >= 2 },
    { desc: "Mínimo 2 barras corridas inferiores", norma: artCorr, unidad: "barras", lim: "2", col: String(nCorrInf), ok: nCorrInf >= 2 },
    // Con ACI 318 el mínimo se exige por sección con 4/3·As; solo la E.060 sísmica lo pide a la corrida
    ...(aci || !sism ? [] : [
      { desc: "Corrida superior ≥ As mín (máx(0.7√f'c/fy·b·d, As de 1.2Mcr))", norma: artCorr, unidad: "cm²", lim: f2(asMinSup), col: f2(areaCorrSup), ok: areaCorrSup >= asMinSup - 1e-3 },
      { desc: "Corrida inferior ≥ As mín (máx(0.7√f'c/fy·b·d, As de 1.2Mcr))", norma: artCorr, unidad: "cm²", lim: f2(asMinInf), col: f2(areaCorrInf), ok: areaCorrInf >= asMinInf - 1e-3 },
    ]),
    {
      desc: cfg.considerar_as_compresion
        ? `As colocado ≤ As máx (ρmáx·b·d + A's·f's/fy) · ${gob.etiqueta}`
        : `As colocado ≤ As máx · ${gob.etiqueta}`,
      norma: cfg.considerar_as_compresion ? "10.3.4" : (sistema === "porticos" ? "21.5.2.1" : "10.3.4"),
      unidad: "cm²",
      lim: f2(limGob),
      col: f2(gob.As),
      ok: gob.As <= limGob + 1e-2,
    },
    // Con el momento negativo de esa misma cara (diagrama amplificado del cap. 21), no con la resistencia colocada.
    // En un extremo liberado (rótula en ETABS) no hay nudo que transmita momento: la regla no aplica
    ...(!sism ? [] : ([["izquierda", "liberado_izq", cols[0].Mu, phiInfIzq], ["derecha", "liberado_der", cols[1].Mu, phiInfDer]] as const).map(([lado, clave, muNeg, inf]) =>
      det.tramos?.[k]?.[clave]
        ? { desc: `Cara ${lado}: ϕMn⁺ ≥ ${k1Txt} Mu⁻ (no aplica: extremo liberado)`, norma: artCap, unidad: "tonf·m", lim: "—", col: f2(inf), ok: true }
        : { desc: `Cara ${lado}: ϕMn⁺ ≥ ${k1Txt} Mu⁻`, norma: artCap, unidad: "tonf·m", lim: f2(k1 * Math.abs(muNeg)), col: f2(inf), ok: inf >= k1 * Math.abs(muNeg) - 1e-3 })),
    ...(!sism ? [] : [
      { desc: `Cualquier sección: ϕMn⁻ ≥ ${k2Txt} del mayor Mu en las caras`, norma: artCap, unidad: "tonf·m", lim: f2(k2 * muMaxCaras), col: f2(phiCorrSup), ok: phiCorrSup >= k2 * muMaxCaras - 1e-3 },
      { desc: `Cualquier sección: ϕMn⁺ ≥ ${k2Txt} del mayor Mu en las caras`, norma: artCap, unidad: "tonf·m", lim: f2(k2 * muMaxCaras), col: f2(phiCorrInf), ok: phiCorrInf >= k2 * muMaxCaras - 1e-3 },
    ]),
  ];

  // Anclaje con gancho en los apoyos extremos del tramo, con las barras actuales
  const t = det.tramos[k];
  verificarGanchos(p, rec.barras)
    .filter((v) => (v.ambito.startsWith(`Apoyo ${t.apoyo_izq} `) || v.ambito.startsWith(`Apoyo ${t.apoyo_der} `)) && !v.cumple)
    .forEach((v) => {
      items.push({
        desc: `${v.ambito}: ${v.descripcion}`,
        norma: v.norma.replace("E.060 ", ""),
        unidad: "m",
        lim: f2(v.limite),
        col: f2(v.valor),
        ok: v.cumple,
        aviso: true,
      });
    });

  return {
    filas: items.map((it) => [it.desc, it.norma, it.unidad, it.lim, it.col, <Estado ok={it.ok} aviso={it.aviso} />]),
    tsv: items.map((it) => [it.desc, it.norma, it.unidad, it.lim, it.col, it.ok ? "OK" : it.aviso ? "Aviso" : "NO"]),
  };
}

/** Datos de flexión y corte por tramo (tabla de diseño y memoria de cálculo), con las ediciones manuales aplicadas. */
export function calcularBloquesTramo(
  p: PayloadDiseno,
  rec: Recalculo,
  edE: Record<number, EdicionEstribo>,
  hayEdicionBarras: boolean,
  sistema: SistemaEstructural,
) {
  const det = p.detallado!;
  const secs = seccionesDePayload(p);

  const cfg = p.viga.config;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (det.tramos as Record<string, any>[]).map((t, k) => {
    const est = t.estribos;
    const ee = edE[k];
    const er = rec.estribos[k];
    const tr = p.tramos_render[k];
    const curva = rec.curvas[k];
    const secBase = secs[k];
    const nomEst: string = ee?.diametro ?? est.nom_est;
    const nRamas: number = ee?.n_ramas ?? est.n_ramas;
    const dbEst = diamBarra(nomEst) || 0.95;
    const sec = { ...secBase, db_estribo: dbEst };

    const flex = datosFlexionTramo(p, k, sec, rec, hayEdicionBarras, sistema);
    const verFlex = filasVerifFlexion(p, k, sec, flex.cols, rec, sistema);

    const Ln = t.L_n as number;
    const b = sec.b;
    const h = sec.h;
    const dCorte = est.d_corte as number;

    // Momentos en las caras para cortante por capacidad: Mn = ϕMn / 0.9; en pórticos, 1.25·Mn (E.060)
    // o, con los criterios del ACI 318, Mpr recalculado con fs = 1.25 fy y ϕ = 1
    const aci = cfg.criterios_aci !== false;
    const mn = (c: ColFlexion) => {
      if (sistema !== "porticos") return Math.abs(c.phiDiseno) / 0.9;
      if (!aci) return (1.25 * Math.abs(c.phiDiseno)) / 0.9;
      const fs = 1.25 * sec.fy, a = (c.As * fs) / (0.85 * sec.fc * sec.b);
      return (c.As * fs * (c.d - a / 2)) / 1e5;
    };
    const sismoID = { i: mn(flex.cols[2]), d: mn(flex.cols[1]) }; // izq. → der.: M+ izq., M− der.
    const sismoDI = { i: mn(flex.cols[0]), d: mn(flex.cols[4]) }; // der. → izq.: M− izq., M+ der.
    const vCapID = Ln > 1e-6 ? (sismoID.i + sismoID.d) / Ln : 0;
    const vCapDI = Ln > 1e-6 ? (sismoDI.i + sismoDI.d) / Ln : 0;

    // Viso = 1.25(CM+CV)·Ln/2 en cada extremo
    const dtoTramo = det.viga?.tramos?.[k];
    const visoDer = dtoTramo?.V_servicio_der != null
      ? Math.abs(dtoTramo.V_servicio_der) * cfg.factor_servicio_vg
      : Math.max(0, (est.Ve_der as number) - vCapID);
    const visoIzq = dtoTramo?.V_servicio_izq != null
      ? Math.abs(dtoTramo.V_servicio_izq) * cfg.factor_servicio_vg
      : Math.max(0, (est.Ve_izq as number) - vCapDI);

    const veDer = hayEdicionBarras ? visoDer + vCapID : (est.Ve_der as number);
    const veIzq = hayEdicionBarras ? visoIzq + vCapDI : (est.Ve_izq as number);

    // Cortante del análisis en cada cara, como el motor y el diagrama (no a d de la cara), y combinación con sismo × 2.5
    const xIzqD = tr?.x_inicio ?? 0;
    const xDerD = tr?.x_fin ?? Ln;
    const vuD_izq = curva ? Math.abs(interpEn(curva.x_global, curva.Vu, xIzqD)) : (est.Vu_izq_analisis as number);
    const vuD_der = curva ? Math.abs(interpEn(curva.x_global, curva.Vu, xDerD)) : (est.Vu_der_analisis as number);

    const ampSismoDer = curva?.Vu_max?.length && curva?.Vu_min?.length
      ? Math.abs(curva.Vu_max[curva.Vu_max.length - 1] - curva.Vu_min[curva.Vu_min.length - 1]) / 2
      : Math.max(0, (est.Vu_der_analisis as number) - visoDer);
    const ampSismoIzq = curva?.Vu_max?.length && curva?.Vu_min?.length
      ? Math.abs(curva.Vu_max[0] - curva.Vu_min[0]) / 2
      : Math.max(0, (est.Vu_izq_analisis as number) - visoIzq);
    const sismo25Der = cortanteSismo25(tr, Ln) ?? visoDer + 2.5 * ampSismoDer;
    const sismo25Izq = cortanteSismo25(tr, 0) ?? visoIzq + 2.5 * ampSismoIzq;

    // La albañilería sigue el criterio de muros, como sistema_flexion del motor
    const comoMuros = sistema === "muros" || sistema === "albanileria";
    const vuDisDer = comoMuros
      ? Math.max(vuD_der, Math.min(veDer, sismo25Der))
      : sistema === "porticos"
        ? Math.max(vuD_der, veDer)
        : vuD_der;
    const vuDisIzq = comoMuros
      ? Math.max(vuD_izq, Math.min(veIzq, sismo25Izq))
      : sistema === "porticos"
        ? Math.max(vuD_izq, veIzq)
        : vuD_izq;
    const vuDisMax = Math.max(vuDisDer, vuDisIzq);

    const phiVc = est.phi_Vc as number;
    // ACI 318 18.6.5.2 (opción aparte): Vc = 0 en la zona de confinamiento de pórticos si el cortante sísmico es ≥ 50 % de Vu
    const vcCero = cfg.vc_cero_confinamiento === true && sistema === "porticos" && !est.viga_chata && vuDisMax > 0 && Math.max(vCapID, vCapDI) >= 0.5 * vuDisMax;
    const phiVcConf = vcCero ? 0 : phiVc;
    const vsMax = est.Vs_max as number;
    const vsReqDer = Math.max(0, (vuDisDer - phiVcConf) / 0.85);
    const vsReqIzq = Math.max(0, (vuDisIzq - phiVcConf) / 0.85);

    const Av = nRamas * areaBarra(nomEst);

    const barrasTramo = rec.barras.filter((q) => tr && q.x_inicio < tr.x_fin - 1e-3 && q.x_fin > tr.x_inicio + 1e-3);
    const dbsLong = barrasTramo.map((q) => diamBarra(q.diametro)).filter((v) => v > 0);
    const dbLongMin = dbsLong.length
      ? Math.min(...dbsLong)
      : Math.min(diamBarra(det.corridas.sup.diametro) || 99, diamBarra(det.corridas.inf.diametro) || 99);
    const dbLongMax = dbsLong.length
      ? Math.max(...dbsLong)
      : Math.max(diamBarra(det.corridas.sup.diametro) || 0, diamBarra(det.corridas.inf.diametro) || 0);
    const dbCompMin = Math.min(
      diamBarra(det.corridas.sup.diametro) || dbLongMin,
      diamBarra(det.corridas.inf.diametro) || dbLongMin,
    );

    const s1Cm = (ee ? ee.s1 : (er?.s1 ?? 0.05)) * 100;
    const tieneConf = ee ? ee.n_confinados > 0 : (est.n_conf ?? er?.n_confinados ?? 0) > 0;
    const sCm = (ee ? (tieneConf ? ee.So : ee.Snc) : (est.So > 0 ? est.So : est.Snc)) * 100;
    const sncCm = (ee ? ee.Snc : est.Snc) * 100;
    const loReal = ee ? er.Lo : (est.Lo > 0 ? est.Lo : (2 * h) / 100);

    // Según la versión de la E.060; en la de 2009, 21.4.4.4 (a) no exige menos de 15 cm por d/4
    const lim = limitesConfinamiento(sistema, cfg.norma_e060);
    const d4 = lim.d4Min15 ? Math.max(dCorte / 4, 15) : dCorte / 4;
    const multDbLong = lim.multDb;
    const topeConfCm = lim.topeCm;
    const sMaxConfCm = est.So_limite != null && !ee
      ? (est.So_limite as number) * 100
      : Math.min(d4, multDbLong * dbLongMin, lim.usa24de ? 24 * dbEst : Infinity, topeConfCm);

    const vsCol = sCm > 1e-6 ? Math.min(vsMax, (Av * sec.fy * dCorte) / (sCm * 1000)) : 0;
    const phiVnCol = est.viga_chata && cfg.viga_chata_sin_vc_estribos ? phiVc : phiVcConf + 0.85 * vsCol;
    const phiVnMax = phiVcConf + 0.85 * vsMax;

    // Separación que pide el corte, también cuando Vs = 0 (Vu ≤ ϕVc): entonces manda el mínimo y de él sale el Vs
    const sepCorte = (Vu: number) => separacionPorCorte({ Vu, phiVc: phiVcConf, Av, fy: sec.fy, fc: sec.fc, b, d: dCorte, de: dbEst, dbLong: dbLongMin, aci });
    const sepDer = sepCorte(vuDisDer), sepIzq = sepCorte(vuDisIzq);
    const celdaS = (q: typeof sepDer) => (q.s === null ? "No se puede diseñar" : f1(q.s));
    // Av/s en cm²/m, para comparar con ETABS: por Vs y, si Vu > ϕVc/2, no menor que el mínimo (E.060 11.5.6.3)
    const avSReq = (Vu: number, Vs: number) => Math.max((Vs * 1000) / (sec.fy * dCorte), Vu > phiVc / 2 ? (Math.max(0.2 * Math.sqrt(sec.fc), 3.5) * b) / sec.fy : 0) * 100;

    const etqMn = sistema === "porticos" ? "Mpr" : "Mn";
    const etqVuDis = sistema === "muros"
      ? "Vu diseño = menor de (a) y (b)"
      : sistema === "porticos"
        ? "Vu diseño = máx((a), análisis)"
        : "Vu diseño";

    const filasCorteIzq: [string, string, ReactNode, ReactNode][] = [
      [`${etqMn},i (cara izquierda)`, "tonf·m", `${f2(sismoID.i)} (M+)`, `${f2(sismoDI.i)} (M−)`],
      [`${etqMn},d (cara derecha)`, "tonf·m", `${f2(sismoID.d)} (M−)`, `${f2(sismoDI.d)} (M+)`],
      ["Ln", "m", f2(Ln), f2(Ln)],
      [`(${etqMn},i + ${etqMn},d) / Ln`, "tonf", f2(vCapID), f2(vCapDI)],
      ["Viso = 1.25(CM+CV)·Ln/2", "tonf", f2(visoDer), f2(visoIzq)],
      ["(a) Vu por capacidad", "tonf", f2(veDer), f2(veIzq)],
      // El sismo × 2.5 es de muros o dual I (E.060 21.4.3 b); en pórticos o dual II no aplica
      ...(comoMuros ? [["(b) V con sismo × 2.5: 1.25(CM+CV) ± 2.5CS, 0.9CM ± 2.5CS", "tonf", f2(sismo25Der), f2(sismo25Izq)] as [string, string, ReactNode, ReactNode]] : []),
      ["Vu del análisis (en la cara)", "tonf", f2(vuD_der), f2(vuD_izq)],
      [etqVuDis, "tonf", f2(vuDisDer), f2(vuDisIzq)],
      [
        vcCero ? "ϕVc en confinamiento (Vc = 0, ACI 318 18.6.5.2)" : est.formula_vc === "detallada" ? "ϕVc (fórmula detallada 11.3.2)" : "ϕVc = ϕ·0.53√f'c·b·d",
        "tonf",
        f2(phiVcConf),
        f2(phiVcConf),
      ],
      ["Vs requerido = (Vu − ϕVc)/ϕ", "tonf", f2(vsReqDer), f2(vsReqIzq)],
      ["Estribo", "-", `ø${nomEst} · ${nRamas} ramas`, `ø${nomEst} · ${nRamas} ramas`],
      ["Av", "cm²", f2(Av), f2(Av)],
      ["Av/s requerido = máx(Vs/(fy·d), Av/s mín)", "cm²/m", f2(avSReq(vuDisDer, vsReqDer)), f2(avSReq(vuDisIzq, vsReqIzq))],
      ["Criterio de s", "-", sepDer.criterio, sepIzq.criterio],
      ["s requerido por corte", "cm", celdaS(sepDer), celdaS(sepIzq)],
      ["Vs con s requerido = Av·fy·d/s", "tonf", f2(sepDer.Vs), f2(sepIzq.Vs)],
      ["s máx. en confinamiento", "cm", f1(sMaxConfCm), f1(sMaxConfCm)],
      ["s colocado (zona de confinamiento)", "cm", f1(sCm), f1(sCm)],
      ["Av/s colocado", "cm²/m", f2((Av / sCm) * 100), f2((Av / sCm) * 100)],
      ["ϕVn = ϕ(Vc + Vs)", "tonf", f2(phiVnCol), f2(phiVnCol)],
      [
        "ϕVn ≥ Vu diseño",
        "-",
        <Estado ok={phiVnCol >= vuDisDer - 1e-3} />,
        <Estado ok={phiVnCol >= vuDisIzq - 1e-3} />,
      ],
    ];

    const tsvCorteIzq = filasCorteIzq.map(([c, u, v1, v2]) => [
      c,
      u,
      typeof v1 === "string" ? v1 : (phiVnCol >= vuDisDer - 1e-3 ? "OK" : "NO"),
      typeof v2 === "string" ? v2 : (phiVnCol >= vuDisIzq - 1e-3 ? "OK" : "NO"),
    ]);

    // Verificaciones normativas de corte y confinamiento (incluye E.060 7.11.1 para A's en compresión)
    const artConf = cfg.norma_e060 === "2019" ? "2019" : sistema === "porticos" ? "21.5.3.2" : "21.4.4.4";
    const artFuera = cfg.norma_e060 === "2019" ? "2019" : sistema === "porticos" ? "21.5.3.4" : "21.4.4.5";
    const s1MaxCm = 5;
    // Cortante de diseño a una distancia de la cara: Ve lineal y envolvente del análisis, con el criterio de la cara (E.060 11.5)
    const vuA = (dx: number): number => (curva ? Math.max(...([["izq", visoIzq, vCapDI, vCapID], ["der", visoDer, vCapID, vCapDI]] as const).map(([lado, viso, va, vb]) => {
      const x = lado === "izq" ? (tr?.x_inicio ?? 0) + dx : (tr?.x_fin ?? Ln) - dx;
      const vg = viso * Math.max(0, 1 - (2 * dx) / Ln);
      const ve = Math.max(vg + va, Math.abs(vg - vb));
      const an = Math.max(Math.abs(interpEn(curva.x_global, curva.Vu_max, x)), Math.abs(interpEn(curva.x_global, curva.Vu_min, x)));
      const v25 = cortanteSismo25(tr, lado === "izq" ? dx : Ln - dx) ?? vg + (2.5 * Math.abs(interpEn(curva.x_global, curva.Vu_max, x) - interpEn(curva.x_global, curva.Vu_min, x))) / 2;
      return comoMuros ? Math.max(an, Math.min(ve, v25)) : sistema === "porticos" ? Math.max(an, ve) : an;
    })) : vuDisMax);
    // Punto más exigido fuera del confinamiento, con la separación que realmente hay en cada punto (transición o resto)
    const phiVnEn = (dx: number) => {
      const sM = er ? separacionEstribo(er, dx) : sncCm / 100;
      return phiVc + 0.85 * (sM > 1e-6 ? Math.min(vsMax, (Av * sec.fy * dCorte) / (sM * 100 * 1000)) : 0);
    };
    let vuEnLo = 0, phiVnResto = phiVnEn(Ln / 2);
    // Solo gravedad: no hay zona confinada que cubra los extremos; se revisa desde la cara del apoyo
    const desde = er ? finConfinamiento(er) : sistema === "no_sismica" ? 0 : Math.min((2 * h) / 100, Ln / 2);
    for (let dx = desde; dx <= Ln / 2 + 1e-9; dx += 0.05) {
      const vu = vuA(dx), phi = phiVnEn(dx);
      if (vu - phi > vuEnLo - phiVnResto) { vuEnLo = vu; phiVnResto = phi; }
    }
    const vuCentro = vuA(Ln / 2);
    const vsReqResto = Math.max(0, vuCentro / 0.85 - phiVc / 0.85);
    // Vu ≤ ϕVc/2: s = mín(16 db, 48 de, b), criterio ACI 318
    const limFuera = aci && vuCentro <= phiVc / 2 ? Math.min(16 * dbLongMin, 48 * dbEst, b)
      : vsReqResto <= (1.1 * Math.sqrt(sec.fc) * b * dCorte) / 1000 ? Math.min(dCorte / 2, 60) : Math.min(dCorte / 4, 30);
    const sAvMin = (Av * sec.fy) / (Math.max(0.2 * Math.sqrt(sec.fc), 3.5) * b);
    const exigeAvMin = vuDisMax > phiVc / 2;
    const dbEstMinMm = dbLongMax > 2.54 + 1e-6 ? 12.7 : sistema === "porticos" || dbLongMax > 1.6 ? 9.5 : 8.0;
    const lim711 = Math.min(16 * dbCompMin, 48 * dbEst, b);
    const reqAsCentro = flex.cols[3].doble.requiere_As;
    const reqAsCara = flex.cols.some((c, idx) => idx !== 3 && c.doble.requiere_As);
    const algunaReqAs = reqAsCentro || reqAsCara;
    const sEval711 = reqAsCentro ? Math.max(sCm, sncCm) : sCm;
    const ok711 = !algunaReqAs || sEval711 <= lim711 + 1e-6;

    let itemsVerCorte: { desc: string; norma: string; unidad: string; lim: string; col: string; ok: boolean }[] = est.viga_chata
      ? [
          { desc: "Viga chata: ϕVc ≥ Vu diseño", norma: "11.5.5", unidad: "tonf", lim: f2(vuDisMax), col: f2(phiVc), ok: phiVc >= vuDisMax - 1e-3 },
          { desc: "Estribos de montaje s ≤ d, 30 cm", norma: "11.5.5", unidad: "cm", lim: "30.0", col: f1(sncCm), ok: sncCm <= 30 + 1e-6 },
        ]
      : [
          { desc: "Zona de confinamiento = 2h", norma: artConf, unidad: "m", lim: f2((2 * h) / 100), col: f2(loReal), ok: loReal >= (2 * h) / 100 - 1e-4 },
          { desc: lim.d4Min15 ? "s ≤ d/4 (no es necesario menor de 15 cm)" : "s ≤ d/4", norma: artConf, unidad: "cm", lim: f1(d4), col: f1(sCm), ok: sCm <= d4 + 1e-6 },
          { desc: `s ≤ ${multDbLong} db (longitudinal)`, norma: artConf, unidad: "cm", lim: f1(multDbLong * dbLongMin), col: f1(sCm), ok: sCm <= multDbLong * dbLongMin + 1e-6 },
          ...(lim.usa24de ? [{ desc: "s ≤ 24 db (estribo)", norma: artConf, unidad: "cm", lim: f1(24 * dbEst), col: f1(sCm), ok: sCm <= 24 * dbEst + 1e-6 }] : []),
          { desc: `s ≤ ${topeConfCm} cm`, norma: artConf, unidad: "cm", lim: f1(topeConfCm), col: f1(sCm), ok: sCm <= topeConfCm + 1e-6 },
          { desc: "Primer estribo a la cara", norma: artConf, unidad: "cm", lim: `≤ ${s1MaxCm}`, col: f1(s1Cm), ok: s1Cm <= s1MaxCm + 1e-6 },
          { desc: "Diámetro de estribo ≥ mínimo según la barra", norma: artConf, unidad: "mm", lim: f1(dbEstMinMm), col: f1(dbEst * 10), ok: dbEst * 10 >= dbEstMinMm - 0.1 },
          { desc: "Con A's requerido: s ≤ 16 db, 48 de, b", norma: "7.11.1", unidad: "cm", lim: f1(lim711), col: f1(sEval711), ok: ok711 },
          { desc: aci && vuCentro <= phiVc / 2 ? "Fuera del confinamiento s ≤ mín(16 db, 48 de, b) (Vu ≤ ϕVc/2, ACI 318)" : limFuera < dCorte / 2 ? "Fuera del confinamiento s ≤ d/4 (Vs > 1.1√f'c·b·d)" : "Fuera del confinamiento s ≤ d/2", norma: artFuera, unidad: "cm", lim: f1(limFuera), col: f1(sncCm), ok: sncCm <= limFuera + 1e-6 },
          { desc: "ϕVn ≥ Vu fuera del confinamiento", norma: "11.5", unidad: "tonf", lim: f2(vuEnLo), col: f2(phiVnResto), ok: phiVnResto >= vuEnLo - 1e-3 },
          ...(exigeAvMin ? [{ desc: "Av ≥ Av mín: s ≤ Av·fy / (máx(0.2√f'c, 3.5)·b)", norma: "11.5.6.3", unidad: "cm", lim: f1(sAvMin), col: f1(Math.max(sCm, sncCm)), ok: Math.max(sCm, sncCm) <= sAvMin + 1e-6 }] : []),
          { desc: "Vu diseño ≤ ϕVn máx (Vs ≤ 2.1√f'c·b·d)", norma: "11.5.7.9", unidad: "tonf", lim: f2(phiVnMax), col: f2(vuDisMax), ok: vuDisMax <= phiVnMax + 1e-3 },
          ...(est.torsion
            ? [{
                desc: "Torsión: Tu ≤ ϕTn umbral (despreciable)",
                norma: "11.6.1",
                unidad: "tonf·m",
                lim: f2(est.torsion.phi_Tn_umbral),
                col: f2(est.torsion.Tu_confinada),
                ok: !est.torsion.requiere_diseno || (est.torsion.dc_strut ?? 0) <= 1.0,
              }]
            : []),
        ];
    // Solo gravedad: sin zona de confinamiento (cap. 21); rigen la separación y el ϕVn del cap. 11 en todo el tramo y el
    // diámetro mínimo del estribo de 7.10.5.1, como en el motor
    if (sistema === "no_sismica" && !est.viga_chata) {
      const conf = new Set(itemsVerCorte.filter((it) => it.norma === artConf && !it.desc.startsWith("Diámetro")));
      itemsVerCorte = itemsVerCorte.filter((it) => !conf.has(it)).map((it) =>
        it.desc.startsWith("Diámetro") ? { ...it, norma: "7.10.5.1" }
          : it.norma === artFuera ? { ...it, desc: it.desc.replace("Fuera del confinamiento s", "Estribos: s"), norma: "11.5.5" }
            : it.desc === "ϕVn ≥ Vu fuera del confinamiento" ? { ...it, desc: "ϕVn ≥ Vu en todo el tramo" } : it);
    }

    // Torsión: en las caras y en el centro del tramo; el excedente de flexión es lo colocado por encima de lo requerido
    const tuAbs = curva?.Tu_max && curva.Tu_min ? curva.Tu_max.map((v, i) => Math.max(Math.abs(v), Math.abs(curva.Tu_min![i]))) : null;
    const cols = flex.cols;
    const torsion = tuAbs ? disenoTorsion({
      fc: sec.fc, fy: sec.fy, b, h, recLibre: sec.rec_libre, dbEst, areaEst: areaBarra(nomEst), nRamas, d: dCorte,
      Tu: Math.max(tuAbs[0], tuAbs[tuAbs.length - 1]),
      TuCentro: Math.max(...tuAbs.filter((_, i) => i >= tuAbs.length * 0.25 && i <= tuAbs.length * 0.75)),
      Vu: vuDisMax, Vs: Math.max(vsReqDer, vsReqIzq), VsCentro: vsReqResto,
      excedenteSup: Math.min(cols[0].As - cols[0].asReq, cols[1].As - cols[1].asReq) || 0,
      excedenteInf: cols[3].As - cols[3].asReq || 0,
    }) : null;

    return {
      k,
      b,
      h,
      torsion,
      flex,
      verFlex,
      filasCorteIzq,
      tsvCorteIzq,
      corte: { phiVn: phiVnCol, vuDer: vuDisDer, vuIzq: vuDisIzq },
      conf: {
        vigaChata: !!est.viga_chata, artConf, artFuera, s1MaxCm, s1Cm, dCorte, dbLongMin, multDbLong, dbEst, topeConfCm,
        sMaxConfCm, loReal, sCm, sncCm, tieneConf, d4, usa24de: lim.usa24de, d4Min15: lim.d4Min15,
      },
      filasVerCorte: itemsVerCorte.map((it) => [it.desc, it.norma, it.unidad, it.lim, it.col, <Estado ok={it.ok} />]),
      tsvVerCorte: itemsVerCorte.map((it) => [it.desc, it.norma, it.unidad, it.lim, it.col, it.ok ? "OK" : "NO"]),
    };
  });
}
