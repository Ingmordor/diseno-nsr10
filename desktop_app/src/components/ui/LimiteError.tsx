import { Component, type ErrorInfo, type ReactNode } from "react";

/** Un error al dibujar algo queda en su lugar, con su mensaje, sin dejar la ventana en blanco. `alCerrar`: es una
 *  ventana (memoria, parámetros…), el aviso va en un recuadro que se cierra; `enLinea`: una barra, el aviso en una línea. */
export class LimiteError extends Component<{ nombre: string; children: ReactNode; alCerrar?: () => void; enLinea?: boolean }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.nombre}]`, error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const texto = `No se pudo mostrar ${this.props.nombre}: ${error.message}`;
    if (this.props.enLinea) return <div className="truncate border-t border-[var(--sb-border)] px-2 py-[3px] text-[10.5px] text-[var(--sb-fail)]" title={error.stack}>{texto}</div>;
    if (this.props.alCerrar) {
      return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/20">
          <div className="flex max-w-[520px] flex-col gap-2 rounded-[4px] border border-[var(--sb-border-strong)] bg-[var(--sb-bg)] p-3 text-[11px] shadow-lg">
            <span>{texto}</span>
            <pre className="max-h-[160px] overflow-auto whitespace-pre-wrap text-[9.5px] text-[var(--sb-text-dim)]">{error.stack}</pre>
            <button type="button" className="sb-btn self-end" onClick={() => { this.setState({ error: null }); this.props.alCerrar?.(); }}>Cerrar</button>
          </div>
        </div>
      );
    }
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center text-[11px] text-[var(--sb-text-dim)]">
        <span>{texto}</span>
        <button type="button" className="sb-btn" onClick={() => this.setState({ error: null })}>Reintentar</button>
      </div>
    );
  }
}
