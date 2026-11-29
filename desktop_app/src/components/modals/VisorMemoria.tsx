import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

const ZOOM_MIN = 0.5, ZOOM_MAX = 3;
const BTN_ZOOM = "flex h-[20px] w-[22px] items-center justify-center rounded-[3px] hover:bg-[var(--sb-hover-ui)] disabled:opacity-40";
const acotar = (z: number) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 100) / 100;

/** Zoom de un documento dentro de su visor, igual que la memoria de vigas: Ctrl + rueda, Ctrl + «+», «−», «0», de 50 % a 300 %. */
export function useZoomMemoria(anchoHoja: number) {
  const [zoom, setZoom] = useState(1.18);
  const visor = useRef<HTMLDivElement>(null);
  const ajustarAncho = useCallback(() => {
    if (visor.current) setZoom(acotar((visor.current.clientWidth - 40) / anchoHoja));
  }, [anchoHoja]);

  useEffect(() => {
    const el = visor.current;
    if (!el) return;
    const rueda = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom((z) => acotar(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    };
    const tecla = (e: KeyboardEvent) => {
      if (!e.ctrlKey) return;
      if (e.key === "+" || e.key === "=") { e.preventDefault(); setZoom((z) => acotar(z + 0.1)); }
      else if (e.key === "-") { e.preventDefault(); setZoom((z) => acotar(z - 0.1)); }
      else if (e.key === "0") { e.preventDefault(); setZoom(1); }
    };
    el.addEventListener("wheel", rueda, { passive: false });
    window.addEventListener("keydown", tecla);
    return () => { el.removeEventListener("wheel", rueda); window.removeEventListener("keydown", tecla); };
  });
  return { zoom, setZoom, visor, ajustarAncho };
}

/** Botones de zoom de la barra de la memoria. */
export function ControlesZoom({ zoom, setZoom, ajustarAncho }: { zoom: number; setZoom: (z: number) => void; ajustarAncho: () => void }) {
  return (
    <>
      <button type="button" className={BTN_ZOOM} title="Alejar (Ctrl + rueda o Ctrl + −)" disabled={zoom <= ZOOM_MIN} onClick={() => setZoom(acotar(zoom - 0.1))}><ZoomOut size={13} /></button>
      <button type="button" className="h-[20px] w-[42px] rounded-[3px] text-center hover:bg-[var(--sb-hover-ui)]" title="Tamaño real (Ctrl + 0)" onClick={() => setZoom(1)}>{Math.round(zoom * 100)} %</button>
      <button type="button" className={BTN_ZOOM} title="Acercar (Ctrl + rueda o Ctrl + +)" disabled={zoom >= ZOOM_MAX} onClick={() => setZoom(acotar(zoom + 0.1))}><ZoomIn size={13} /></button>
      <button type="button" className={BTN_ZOOM} title="Ajustar al ancho de la ventana" onClick={ajustarAncho}><Maximize size={12} /></button>
    </>
  );
}
