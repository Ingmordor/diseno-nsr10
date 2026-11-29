import { Info } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { useBeamStore } from "../../store/useBeamStore";
import { sistemasEspeciales } from "../../lib/sistemaViga";
import type { ConfigProyecto, ConfiguracionArmado, SistemaEstructural } from "../../types/beamDTO";
import { InfoTip, Seccion, VentanaModal } from "./VentanaModal";

const SISTEMAS: { valor: SistemaEstructural; texto: string }[] = [
  { valor: "porticos", texto: "Pórticos" },
  { valor: "muros", texto: "Muros o dual tipo I" },
  { valor: "albanileria", texto: "Albañilería (momentos × 1.25)" },
];

function Fila({ etiqueta, children, ancho = 70 }: { etiqueta: ReactNode; children: ReactNode; ancho?: number }) {
  return (
    <div className="mb-1.5 flex items-center gap-2">
      <span style={{ width: ancho }} className="shrink-0 text-[11px] text-[var(--sb-text)]">{etiqueta}</span>
      {children}
    </div>
  );
}

function Num({ valor, onCambio, ancho = 70, deshabilitado = false, paso = 1 }: { valor: number; onCambio: (v: number) => void; ancho?: number; deshabilitado?: boolean; paso?: number }) {
  return (
    <input type="number" step={paso} disabled={deshabilitado} className="sb-input sb-sin-flechas text-center" style={{ width: ancho }} value={valor}
           onChange={(e) => onCambio(parseFloat(e.target.value) || 0)} />
  );
}

function Checks({ opciones, valores, onCambio }: { opciones: string[]; valores: string[]; onCambio: (v: string[]) => void }) {
  return (
    <div className="flex items-center gap-4">
      {opciones.map((d) => (
        <label key={d} className="flex w-[44px] items-center gap-1.5 text-[11px]">
          <input type="checkbox" className="sb-check" checked={valores.includes(d)}
                 onChange={(e) => onCambio(e.target.checked ? [...valores, d] : valores.filter((x) => x !== d))} />
          {d}
        </label>
      ))}
    </div>
  );
}

/** Opción de norma con su cuadro flotante: dice qué se está eligiendo al pasar el cursor. */
function OpcionNorma({ etiqueta, marcada, onCambio, lineas }: { etiqueta: string; marcada: boolean; onCambio: (v: boolean) => void; lineas: string[] }) {
  return (
    <div className="group relative">
      <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
        <input type="checkbox" className="sb-check" checked={marcada} onChange={(e) => onCambio(e.target.checked)} />
        {etiqueta}
      </label>
      <div className="pointer-events-none absolute left-0 top-[18px] z-30 hidden w-[430px] rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] px-2 py-1 text-[10.5px] leading-[14px] shadow-lg group-hover:block">
        {lineas.map((l) => <div key={l} className="py-[1px]">{l}</div>)}
      </div>
    </div>
  );
}

export function ModalArmadoConfig() {
  const config = useBeamStore((s) => s.config);
  const aplicar = useBeamStore((s) => s.aplicarConfig);
  const cerrar = useBeamStore((s) => s.cerrarModal);
  const setColorArea = useBeamStore((s) => s.setColorArea);
  const [c, setC] = useState<ConfigProyecto>(structuredClone(config));
  const a = c.armado;
  const setA = (p: Partial<ConfiguracionArmado>) => setC({ ...c, armado: { ...a, ...p } });
  const usaCoef = a.criterio_corte !== "envolvente_exacta";
  const valido = a.diametros_corridas.length > 0 && a.diametros_bastones.length > 0 && a.diametros_estribos.length > 0;
  const [ayudaCorridas, setAyudaCorridas] = useState(false);
  const cerrarAyuda = useCallback(() => setAyudaCorridas(false), []);
  const edificio = useBeamStore((s) => s.edificio);
  const niveles = [...(edificio?.niveles ?? [])].sort((x, y) => y.z - x.z);
  const nGravedad = Object.keys(sistemasEspeciales(c, edificio)).length;

  return (
    <>
    <VentanaModal titulo="Parámetros de diseño" ancho={980} onCerrar={cerrar} maximizable={false} minimizable={false}
                  pie={<><span className="flex-1 text-[10px] text-[var(--sb-fail)]">{valido ? "" : "Seleccione al menos un diámetro por fila."}</span>
                    <button type="button" className="sb-btn w-[84px]" disabled={!valido} onClick={() => {
                      // Al cambiar el sistema, los muros toman su color (albañilería o concreto); en Ver > Colores se puede cambiar a mano
                      if (c.sistema_x !== config.sistema_x || c.sistema_y !== config.sistema_y) {
                        setColorArea(c.sistema_x === "albanileria" || c.sistema_y === "albanileria" ? "albanileria" : "concreto");
                      }
                      void aplicar(c);
                    }}>OK</button></>}>
      <div className="grid grid-cols-2 gap-8 px-3 pb-2 pt-3">
        <div>
          <Seccion titulo="Norma de diseño">
            <div className="flex items-center gap-5">
              {/* La E.060 se elige una sola: marcar una desmarca la otra y no se puede quedar sin ninguna */}
              <OpcionNorma etiqueta="E.060 (2009)" marcada={a.norma_e060 === "2009"} onCambio={() => setA({ norma_e060: "2009" })} lineas={[
                "Norma vigente. Separación de estribos en la zona de confinamiento de vigas:",
                "• Muros o dual I (21.4.4.4): d/4, sin necesidad de bajar de 15 cm; 10 db; 24 de; 30 cm.",
                "• Pórticos o dual II (21.5.3.2): d/4; 8 db; 24 de; 30 cm.",
              ]} />
              <OpcionNorma etiqueta="E.060 (2019)" marcada={a.norma_e060 === "2019"} onCambio={() => setA({ norma_e060: "2019" })} lineas={[
                "Separación de estribos en la zona de confinamiento de vigas:",
                "• Muros o dual I: d/4; 8 db; 24 de; 30 cm.",
                "• Pórticos o dual II: d/4; 6 db; 15 cm.",
              ]} />
              <OpcionNorma etiqueta="Criterios ACI 318" marcada={a.criterios_aci} onCambio={(v) => setA({ criterios_aci: v })} lineas={[
                "Se suman a la E.060 elegida. Solo estos criterios:",
                "• As mínimo: máx(0.7√f'c, 14.06)·b·d/fy. Si el análisis pide menos, basta el menor entre As mínimo y 4/3·As del análisis.",
                "• Sin marcar (E.060, 21.4.4.1 y 21.5.2.1): siempre máx(0.7√f'c·b·d/fy, As de 1.2·Mcr), sin 4/3.",
                "• Estribos con Vu ≤ ϕVc/2: s = mín(16 db, 48 de, b).",
                "• Mpr en pórticos o dual II: con fs = 1.25 fy y ϕ = 1, recalculando el bloque de compresión. Sin marcar: 1.25·Mn.",
                "• Vc = 0 en la zona de confinamiento: es una opción aparte, en «Resistencia a cortante del concreto».",
              ]} />
            </div>
          </Seccion>

          <Seccion titulo="Sistema estructural (también define el color de los muros)">
            <Fila etiqueta="Dirección X">
              <select className="sb-input flex-1" value={c.sistema_x} onChange={(e) => setC({ ...c, sistema_x: e.target.value as SistemaEstructural })}>
                {SISTEMAS.map((s) => <option key={s.valor} value={s.valor}>{s.texto}</option>)}
              </select>
            </Fila>
            <Fila etiqueta="Dirección Y">
              <select className="sb-input flex-1" value={c.sistema_y} onChange={(e) => setC({ ...c, sistema_y: e.target.value as SistemaEstructural })}>
                {SISTEMAS.map((s) => <option key={s.valor} value={s.valor}>{s.texto}</option>)}
              </select>
            </Fila>
          </Seccion>

          <Seccion titulo="Vigas solo por gravedad (sin requisitos sísmicos del cap. 21)">
            <Fila etiqueta="Hasta el nivel" ancho={86}>
              <select className="sb-input flex-1" value={c.nivel_gravedad ?? ""}
                      onChange={(e) => setC({ ...c, nivel_gravedad: e.target.value || null })}>
                <option value="">Ninguno (todas sísmicas)</option>
                {niveles.map((n) => <option key={n.nombre} value={n.nombre}>{n.nombre} y los de abajo</option>)}
              </select>
              <InfoTip texto={[
                "Sótanos bajo la base sísmica: sus vigas se diseñan con los caps. 10, 11 y 12, sin el cap. 21.",
                "• Cortante: el del análisis, sin cortante por capacidad (Mpr) ni zona de confinamiento 2h.",
                "• Flexión: ρmáx = 0.75ρb y sin M⁺ ≥ M⁻/2 (o /3) ni el cuarto del mayor momento en toda la viga.",
                "Las fuerzas siguen siendo las de todas las combinaciones (sismo incluido): solo cambia el detallado.",
                "Elige el nivel donde termina el sótano, no el de la base: el diafragma de la base sí transfiere sismo.",
              ].join("\n")} />
            </Fila>
            <label className="flex items-center gap-1.5 text-[11px]">
              <input type="checkbox" className="sb-check" checked={c.chatas_gravedad === true}
                     onChange={(e) => setC({ ...c, chatas_gravedad: e.target.checked })} />
              Vigas chatas (b &gt; h en todos sus tramos)
            </label>
            <p className="mt-1 text-[10px] text-[var(--sb-text-dim)]">
              {nGravedad} de {edificio?.vigas.length ?? 0} pórticos quedan solo por gravedad. En el detallado de cada pórtico se puede cambiar a mano.
            </p>
          </Seccion>

          <Seccion titulo="Diámetros">
            <Fila etiqueta="Corridas"><Checks opciones={['1/2"', '5/8"', '3/4"', '1"']} valores={a.diametros_corridas} onCambio={(v) => setA({ diametros_corridas: v })} /></Fila>
            <Fila etiqueta="Bastones"><Checks opciones={['1/2"', '5/8"', '3/4"', '1"']} valores={a.diametros_bastones} onCambio={(v) => setA({ diametros_bastones: v })} /></Fila>
            <Fila etiqueta="Estribos"><Checks opciones={["8mm", '3/8"', '1/2"']} valores={a.diametros_estribos} onCambio={(v) => setA({ diametros_estribos: v })} /></Fila>
            <div className="mt-2 flex">
              <span className="w-[70px] shrink-0 pt-[26px] text-[11px]">Nº de corridas</span>
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2"><Num valor={a.n_corridas_base} onCambio={(v) => setA({ n_corridas_base: v })} />
                  <span className="text-[11px]">por cara (vigas angostas)</span>
                  <button type="button" title="Barras corridas por cara" className="ml-8 inline-flex cursor-help text-[var(--sb-text-dim)] hover:text-[var(--sb-brand)]"
                          onClick={() => setAyudaCorridas(true)}><Info size={12} /></button></div>
                <div className="flex items-center gap-2"><Num valor={a.n_corridas_umbral_1} onCambio={(v) => setA({ n_corridas_umbral_1: v })} />
                  <span className="text-[11px]">por cara desde b ≥</span><Num valor={a.b_umbral_corridas_1} onCambio={(v) => setA({ b_umbral_corridas_1: v })} /><span className="text-[11px] text-[var(--sb-text-dim)]">cm</span></div>
                <div className="flex items-center gap-2"><Num valor={a.n_corridas_umbral_2} onCambio={(v) => setA({ n_corridas_umbral_2: v })} />
                  <span className="text-[11px]">por cara desde b ≥</span><Num valor={a.b_umbral_corridas_2} onCambio={(v) => setA({ b_umbral_corridas_2: v })} /><span className="text-[11px] text-[var(--sb-text-dim)]">cm</span></div>
              </div>
            </div>
          </Seccion>

          <Seccion titulo="Peralte efectivo d">
            <Fila etiqueta="Criterio" ancho={50}>
              <select className="sb-input flex-1" value={a.metodo_peralte_d} onChange={(e) => setA({ metodo_peralte_d: e.target.value as ConfiguracionArmado["metodo_peralte_d"] })}>
                <option value="practico">Práctico: h menos un valor fijo</option>
                <option value="automatico_exacto">Automático: al centroide del acero (d = h − rec − øe − øb/2)</option>
              </select>
            </Fila>
            <div className="ml-[58px] flex items-center gap-2 text-[11px]">
              <span>Una capa: d = h −</span><Num valor={a.d_practico_1capa} paso={0.5} deshabilitado={a.metodo_peralte_d !== "practico"} onCambio={(v) => setA({ d_practico_1capa: v })} />
              <span className="text-[var(--sb-text-dim)]">cm</span>
              <span className="ml-3">Dos capas: d = h −</span><Num valor={a.d_practico_2capas} paso={0.5} deshabilitado={a.metodo_peralte_d !== "practico"} onCambio={(v) => setA({ d_practico_2capas: v })} />
            </div>
          </Seccion>

          <Seccion titulo="Resistencia a cortante del concreto">
            <label className="flex items-center gap-1.5 text-[11px]">
              <input type="checkbox" className="sb-check" checked={a.formula_vc === "detallada"} onChange={(e) => setA({ formula_vc: e.target.checked ? "detallada" : "simplificada" })} />
              Vc por el método detallado (E.060 11.3.2.1)
            </label>
            <p className="ml-[20px] mt-1 text-[10px] leading-[14px] text-[var(--sb-text-dim)]">
              Sin marcar: Vc = 0.53·√f'c·bw·d (11.3.1.1). Marcado: Vc = (0.5·√f'c + 176·ρw·Vu·d/Mu)·bw·d ≤ 0.93·√f'c·bw·d, con Vu·d/Mu ≤ 1.
            </p>
            <label className="mt-1.5 flex items-center gap-1.5 text-[11px]">
              <input type="checkbox" className="sb-check" checked={a.vc_cero_confinamiento === true} onChange={(e) => setA({ vc_cero_confinamiento: e.target.checked })} />
              Sin aporte del concreto (Vc = 0) en la zona de confinamiento de pórticos
              <InfoTip texto="ACI 318 18.6.5.2 (la E.060 no lo exige). En pórticos y dual II, dentro de Lo = 2h desde cada cara se toma Vc = 0 si el cortante por capacidad sísmica es al menos el 50 % de Vu: los estribos resisten todo el cortante, porque la carga cíclica degrada el concreto en la rótula plástica. Así ϕVn resulta menor en los extremos que al centro. Sin marcar, Vc cuenta en toda la luz." />
            </label>
          </Seccion>
        </div>

        <div>
          <Seccion titulo="Corte de bastones">
            <Fila etiqueta="Criterio" ancho={70}>
              <select className="sb-input flex-1" value={a.criterio_corte} onChange={(e) => setA({ criterio_corte: e.target.value as ConfiguracionArmado["criterio_corte"] })}>
                <option value="envolvente_exacta">Exacto (E.060 12.10 - 12.12)</option>
                <option value="coeficientes">Coeficientes (Ln/3, Ln/5, Ln/7)</option>
                <option value="critico">Crítico (el mayor de ambos)</option>
              </select>
              <InfoTip texto="Exacto: corte teórico + max(d, 12db) y Ld (E.060 12.10.3). Coeficientes: fracciones de la luz libre. Crítico: el mayor de ambos." />
            </Fila>
            <div className={`flex ${usaCoef ? "" : "opacity-45"}`}>
              <span className="w-[78px] shrink-0 pt-[18px] text-[11px]">Coeficientes</span>
              <div className="flex flex-1 flex-col gap-1.5 text-[11px]">
                {([["Bastón superior, desde la cara del apoyo", "coef_baston_sup"],
                   ["Balancín inferior, desde un extremo continuo", "coef_baston_inf_continuo"],
                   ["Balancín inferior, desde el inicio o el final de la viga", "coef_baston_inf_apoyado"]] as const).map(([t, k]) => (
                  <div key={k} className="flex items-center gap-2">
                    <span className="flex-1 leading-[13px] text-[var(--sb-text-dim)]">{t}</span>
                    <span className="text-[var(--sb-text-dim)]">Ln /</span>
                    <Num valor={a[k]} deshabilitado={!usaCoef} ancho={88} onCambio={(v) => setA({ [k]: v } as Partial<ConfiguracionArmado>)} />
                  </div>
                ))}
              </div>
            </div>
            <div className="group relative mt-2 flex items-center gap-2 text-[11px]">
              <span className="w-[70px] shrink-0">Anclar</span>
              <span className="flex-1 leading-[13px]">Llevar el bastón al apoyo con gancho si queda a menos de</span>
              <Num valor={Math.round(a.distancia_minima_extender_gancho * 100)} ancho={88} onCambio={(v) => setA({ distancia_minima_extender_gancho: v / 100 })} />
              <span className="text-[var(--sb-text-dim)]">cm</span>
              <div className="pointer-events-none absolute left-[60px] top-[24px] z-20 hidden w-[340px] rounded-[3px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] px-2 py-1 text-[10.5px] leading-[14px] shadow-lg group-hover:block">
                Si el bastón termina más cerca que este valor de la cara de un apoyo, se lleva al apoyo y se ancla (gancho en columna extrema, Ld recto en placa si cabe, o pasa el apoyo interior). Un valor de 0: nunca.
              </div>
            </div>
          </Seccion>

          <Seccion titulo="Vigas chatas (b > h)">
            <div className="mb-1.5 flex items-center gap-2 text-[11px]">
              <span className="w-[110px] shrink-0">Recubrimiento</span>
              <Num valor={c.recubrimiento_chata} onCambio={(v) => setC({ ...c, recubrimiento_chata: v })} />
              <span className="text-[var(--sb-text-dim)]">cm, al centroide de las barras en tracción (d = h − rec)</span>
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <span className="w-[110px] shrink-0">Estribos de montaje</span>
              <Num valor={Math.round(a.s_estribo_montaje * 100)} onCambio={(v) => setA({ s_estribo_montaje: v / 100 })} />
              <span className="text-[var(--sb-text-dim)]">cm</span>
              <span className="leading-[13px] text-[var(--sb-text-dim)]">1@.05, resto a esta separación; no se considera su aporte (ϕVc ≥ Vu)</span>
            </div>
          </Seccion>

          <Seccion titulo="Placas interiores">
            <Fila etiqueta="Acero longitudinal" ancho={110}>
              <select className="sb-input flex-1" value={a.anclaje_placas} onChange={(e) => setA({ anclaje_placas: e.target.value as ConfiguracionArmado["anclaje_placas"] })}>
                <option value="anclado_ld">Anclado con Ld en la placa (si cabe)</option>
                <option value="corrido">Corrido a través de la placa</option>
              </select>
            </Fila>
          </Seccion>
        </div>
      </div>
    </VentanaModal>
    {ayudaCorridas && (
      <VentanaModal titulo="Barras corridas por cara" ancho={620} onCerrar={cerrarAyuda} maximizable={false} minimizable={false}
                    pie={<><div className="flex-1" /><button type="button" className="sb-btn w-[84px]" onClick={cerrarAyuda}>Aceptar</button></>}>
        <div className="flex gap-3 px-4 pb-1 pt-3 text-[11px] leading-[16px]">
          <Info size={22} strokeWidth={1.4} className="shrink-0 text-[var(--sb-text-dim)]" />
          <div className="flex flex-col gap-3">
            <p>Mínimo de la norma: al menos 2 barras corridas en la cara superior y 2 en la inferior, en toda la longitud de la viga (E.060 21.4.4.1 y 21.5.2.1). El programa nunca usa menos de 2.</p>
            <div>
              <p>Recomendación práctica:</p>
              <p>• b ≤ 35 cm: 2 corridas por cara.</p>
              <p>• b ≥ 40 cm: 3 corridas por cara, para que la separación entre barras corridas no sea excesiva y los bastones tengan dónde amarrarse.</p>
              <p>• b ≥ 60 cm: 4 corridas por cara.</p>
            </div>
            <p>Valores por defecto: 2, 3 desde 40 cm y 4 desde 60 cm (un ancho 0 desactiva ese caso).</p>
            <p>Más corridas aumentan el acero continuo y el ϕMn mínimo de todo el tramo; los bastones completan lo que falte en los apoyos y al centro. Los cambios se aplican con «OK».</p>
          </div>
        </div>
      </VentanaModal>
    )}
    </>
  );
}
