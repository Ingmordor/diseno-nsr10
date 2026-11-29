import { useEffect } from "react";
import { abrirProyecto, guardarProyecto } from "./lib/proyecto";
import { Escritorio } from "./components/layout/Escritorio";
import { MenuBar, Toolbar } from "./components/layout/MenuYToolbar";
import { StatusBar } from "./components/layout/StatusBar";
import { TitleBar } from "./components/layout/TitleBar";
import { Modales } from "./components/modals/Modales";
import { aplicarVariablesColor } from "./lib/colores";
import { useBeamStore } from "./store/useBeamStore";
import { useColumnStore } from "./store/useColumnStore";

export default function App() {
  // Solo lo que usa la ventana raíz: cambiar cualquier otro dato del diseño no la vuelve a dibujar
  const tema = useBeamStore((q) => q.tema);
  const paletaColores = useBeamStore((q) => q.paletaColores);
  const coloresPersonal = useBeamStore((q) => q.coloresPersonal);

  useEffect(() => { void useBeamStore.getState().inicializar(); }, []);
  useEffect(() => aplicarVariablesColor(paletaColores, coloresPersonal, tema), [paletaColores, coloresPersonal, tema]);

  // Atajos de teclado: un solo listener; el estado se lee al pulsar
  useEffect(() => {
    const teclas = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key.toLowerCase() === "s") { e.preventDefault(); void guardarProyecto(); return; }
      if (e.key.toLowerCase() === "o") { e.preventDefault(); void abrirProyecto(); return; }
      const s = useBeamStore.getState();
      if (s.modoDiseno !== "vigas" && s.modoDiseno !== "columnas") return;   // sin diseño que deshacer
      const col = s.modoDiseno === "columnas" ? useColumnStore.getState() : null;
      if (e.key.toLowerCase() === "z") { e.preventDefault(); if (col) void col.deshacer(); else s.deshacer(); }
      if (e.key.toLowerCase() === "y") { e.preventDefault(); if (col) void col.rehacer(); else s.rehacer(); }
    };
    window.addEventListener("keydown", teclas);
    return () => window.removeEventListener("keydown", teclas);
  }, []);

  return (
    <div className={`${tema === "oscuro" ? "dark" : ""} flex h-full flex-col`}>
      <div className="flex h-full flex-col bg-[var(--sb-app)] text-[var(--sb-text)]">
        <TitleBar />
        <MenuBar />
        <Toolbar />
        {/* Ventanas acoplables: se arrastran por la pestaña a otro lado, flotan, se maximizan y redimensionan */}
        <main className="min-h-0 flex-1"><Escritorio /></main>
        <StatusBar />
        <Modales />
      </div>
    </div>
  );
}
