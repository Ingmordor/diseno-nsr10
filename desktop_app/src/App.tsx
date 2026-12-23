import { useEffect } from "react";
import { teclaParaVista } from "./components/modals/VentanaModal";
import { abrirProyecto, guardarProyecto } from "./lib/proyecto";
import { Escritorio } from "./components/layout/Escritorio";
import { deshacerActivo, MenuBar, rehacerActivo, Toolbar } from "./components/layout/MenuYToolbar";
import { StatusBar } from "./components/layout/StatusBar";
import { TitleBar } from "./components/layout/TitleBar";
import { Modales } from "./components/modals/Modales";
import { aplicarVariablesColor } from "./lib/colores";
import { useBeamStore } from "./store/useBeamStore";

export default function App() {
  // Solo lo que usa la ventana raíz: cambiar cualquier otro dato del diseño no la vuelve a dibujar
  const tema = useBeamStore((q) => q.tema);
  const paletaColores = useBeamStore((q) => q.paletaColores);
  const coloresPersonal = useBeamStore((q) => q.coloresPersonal);

  useEffect(() => { void useBeamStore.getState().inicializar(); }, []);
  useEffect(() => aplicarVariablesColor(paletaColores, coloresPersonal, tema), [paletaColores, coloresPersonal, tema]);

  // Cerrar la app (X, Archivo › Salir, Alt+F4) con cambios sin guardar: Electron pregunta (will-prevent-unload)
  useEffect(() => {
    const salir = (e: BeforeUnloadEvent) => { if (useBeamStore.getState().proyecto.cambios) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", salir);
    return () => window.removeEventListener("beforeunload", salir);
  }, []);

  // Atajos de teclado: un solo listener; el estado se lee al pulsar
  useEffect(() => {
    const teclas = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key.toLowerCase() === "s") { e.preventDefault(); void guardarProyecto(); return; }
      if (e.key.toLowerCase() === "o") { e.preventDefault(); void abrirProyecto(); return; }
      if (!teclaParaVista(e)) return;      // deshacer y rehacer: no con una ventana abierta ni en una lista
      const modo = useBeamStore.getState().modoDiseno;
      if (modo !== "vigas" && modo !== "columnas" && modo !== "placas") return;   // sin diseño que deshacer
      if (e.key.toLowerCase() === "z") { e.preventDefault(); deshacerActivo(); }
      if (e.key.toLowerCase() === "y") { e.preventDefault(); rehacerActivo(); }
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
