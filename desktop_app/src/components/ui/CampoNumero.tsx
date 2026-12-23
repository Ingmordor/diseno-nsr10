// Campo numérico común a las ventanas de parámetros: acepta coma o punto decimal; al salir (o con Enter) lee el valor con
// leerNumero y, si no es un número o está fuera de rango, vuelve al anterior. Siempre muestra el valor que se usa.
import type { InputHTMLAttributes } from "react";
import { leerNumero } from "../../lib/geometria";

export function CampoNumero({ valor, alCambiar, min, max, ...resto }: { valor: number; alCambiar: (v: number) => void; min?: number; max?: number } &
  Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "onBlur" | "min" | "max">) {
  return (
    <input {...resto} key={String(valor)} defaultValue={valor}
           onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
           onBlur={(e) => {
             const v = leerNumero(e.target.value, valor, { min, max });
             e.target.value = String(v);
             if (v !== valor) alCambiar(v);
           }} />
  );
}
