import { Component, type ErrorInfo, type ReactNode } from "react";

/** Aísla los fallos de una vista: el resto de la app sigue operativa y la vista se puede reintentar. */
export class LimiteError extends Component<{ nombre: string; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.nombre}]`, error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[11px] text-[var(--sb-text-dim)]">
        <span>No se pudo mostrar {this.props.nombre}: {this.state.error.message}</span>
        <button type="button" className="sb-btn" onClick={() => this.setState({ error: null })}>Reintentar</button>
      </div>
    );
  }
}
