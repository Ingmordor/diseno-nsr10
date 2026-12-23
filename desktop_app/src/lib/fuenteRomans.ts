// Ancho real de un texto en ROMANS (romans.shx, la Roman Simplex de Hershey) en AutoCAD: cada carácter con su avance,
// en unidades de la fuente, cuya altura de mayúsculas es 21 («1» = 20, «m» = 30, «.» = 10). La misma tabla que el
// motor (motor/cad/fuente.py): la vista de la app dibuja cada texto con este ancho y los planos acomodan rótulos, cotas
// y cuadros con él, así lo que no choca en la app no choca en AutoCAD.

/** Avance de los caracteres ASCII 32 («espacio») a 126 («~»). */
const AVANCE = [
  16, 10, 16, 21, 20, 24, 26, 10, 14, 14, 16, 26, 10, 26, 10, 22, 20, 20, 20, 20, 20, 20, 20, 20, 20, 20, 10, 10, 24, 26, 24, 18,
  27, 18, 21, 21, 21, 19, 18, 21, 22, 8, 16, 21, 17, 24, 22, 22, 21, 22, 21, 20, 16, 22, 18, 24, 20, 18, 20, 14, 14, 14, 16, 16,
  10, 19, 19, 18, 19, 18, 12, 19, 19, 8, 10, 17, 8, 30, 19, 19, 19, 19, 13, 17, 12, 19, 16, 22, 17, 16, 17, 14, 8, 14, 24,
];
const ALTO = 21;
/** Fuera de la tabla: Ø (%%c) como una O, ° y ² como un dígito chico, el resto como una minúscula media. */
const OTROS: Record<string, number> = { "Ø": 22, "ø": 22, "°": 14, "²": 14, "³": 14, "Δ": 20, "φ": 20, "□": 22, "⊐": 22, "Ñ": 22, "ñ": 19 };

/** Ancho (en las unidades de `h`) del texto de altura `h` en ROMANS, con su factor de ancho. «%%C» cuenta como Ø. */
export function anchoRomans(texto: string, h: number, factor = 1): number {
  let u = 0;
  for (const c of texto.replace(/%%[cC]/g, "Ø")) {
    const k = c.charCodeAt(0);
    u += k >= 32 && k <= 126 ? AVANCE[k - 32] : OTROS[c] ?? 19;
  }
  return (u / ALTO) * h * factor;
}
