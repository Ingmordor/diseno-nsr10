// Texturas procedurales de la vista 3D a escala real: las mallas que las usan llevan UV en metros del mundo (uvMundo), así
// que cada textura fija su repetición una sola vez. Se crean una vez y las comparten todas las mallas
// (`userData.compartida`: no se liberan con el modelo). Con mipmaps y filtrado anisótropo el aparejo se funde en su color
// medio a la distancia, sin moiré.
import * as THREE from "three";
import { REALISTA_3D } from "./colores";

/** «app»: unidad blanca y junta gris, el color lo pone la paleta; «realista»: arcilla con variación de tono y mortero. */
export type EstiloTextura = "app" | "realista";

const UNIDADES = 4, HILADAS = 8;            // celda de la textura: 4 unidades × 8 hiladas, sin costuras al repetirse
const PX_UNIDAD = 128, PX_HILADA = 64;
const hechas = new Map<string, THREE.CanvasTexture>();

/** Azar con semilla: la misma textura en cada carga. */
function azar(semilla: number): () => number {
  let s = semilla >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const css = (c: number[]): string => `rgb(${c.map((v) => Math.round(Math.min(255, Math.max(0, v)))).join(",")})`;

function compartida(clave: string, w: number, h: number, anisotropia: number, dibujar: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  let t = hechas.get(clave);
  if (!t) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    dibujar(c.getContext("2d")!);
    t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = anisotropia;
    t.userData.compartida = true;
    hechas.set(clave, t);
  }
  return t;
}

/** Granos sueltos, claros y oscuros, repetidos en los bordes para que la textura no tenga costuras. */
function granos(ctx: CanvasRenderingContext2D, w: number, h: number, n: number, alfa: number, r: () => number) {
  for (let i = 0; i < n; i++) {
    const x = r() * w, y = r() * h, rad = 0.6 + r() * 1.4, v = r() < 0.5 ? 0 : 255;
    ctx.fillStyle = `rgba(${v},${v},${v},${alfa * (0.4 + r() * 0.6)})`;
    [-w, 0, w].forEach((dx) => [-h, 0, h].forEach((dy) => { ctx.beginPath(); ctx.arc(x + dx, y + dy, rad, 0, 2 * Math.PI); ctx.fill(); }));
  }
}

/** Aparejo trabado de ladrillo (juntas verticales a media unidad entre hiladas): `modulo`, largo de la unidad con su
 *  junta (m, soga o cabeza), y `hilada`, su alto (m). La junta mide ≈ 1 cm. */
export function texturaLadrillo(estilo: EstiloTextura, modulo: number, hilada: number, anisotropia = 1): THREE.CanvasTexture {
  const t = compartida(`ladrillo|${estilo}|${modulo.toFixed(3)}`, UNIDADES * PX_UNIDAD, HILADAS * PX_HILADA, anisotropia, (ctx) => {
    const W = UNIDADES * PX_UNIDAD, H = HILADAS * PX_HILADA, real = estilo === "realista", r = azar(11);
    const junta = Math.max(4, Math.round(PX_HILADA * 0.1));
    ctx.fillStyle = real ? REALISTA_3D.mortero : "#a3a3a3";
    ctx.fillRect(0, 0, W, H);
    const base = rgb(REALISTA_3D.ladrillo);
    // Un tono por unidad, el mismo a los dos lados del borde de la celda
    const tonos = Array.from({ length: HILADAS }, () => Array.from({ length: UNIDADES }, () => {
      const k = 0.82 + r() * 0.3, rojo = 1 + (r() - 0.5) * 0.12;
      return real ? css([base[0] * k * rojo, base[1] * k, base[2] * k]) : "#ffffff";
    }));
    for (let i = 0; i < HILADAS; i++) {
      const y = i * PX_HILADA, desfase = i % 2 ? PX_UNIDAD / 2 : 0;
      for (let j = -1; j <= UNIDADES; j++) {
        ctx.fillStyle = tonos[i][(j + UNIDADES) % UNIDADES];
        ctx.fillRect(j * PX_UNIDAD + desfase + junta / 2, y + junta / 2, PX_UNIDAD - junta, PX_HILADA - junta);
      }
    }
    if (real) granos(ctx, W, H, 2600, 0.16, r);
  });
  t.repeat.set(1 / (UNIDADES * modulo), 1 / (HILADAS * hilada));
  return t;
}

/** Concreto: leve textura de granos y manchas sobre blanco (el color lo pone el material); la celda mide 1 m. */
export function texturaConcreto(anisotropia = 1): THREE.CanvasTexture {
  return compartida("concreto", 256, 256, anisotropia, (ctx) => {
    const r = azar(5);
    ctx.fillStyle = "#f4f4f4";
    ctx.fillRect(0, 0, 256, 256);
    // Manchas suaves, repetidas en los bordes
    for (let i = 0; i < 26; i++) {
      const x = r() * 256, y = r() * 256, rad = 18 + r() * 40, v = r() < 0.5 ? 205 : 255;
      [-256, 0, 256].forEach((dx) => [-256, 0, 256].forEach((dy) => {
        const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
        g.addColorStop(0, `rgba(${v},${v},${v},0.16)`);
        g.addColorStop(1, `rgba(${v},${v},${v},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(x + dx - rad, y + dy - rad, 2 * rad, 2 * rad);
      }));
    }
    granos(ctx, 256, 256, 1800, 0.22, r);
  });
}

/** UV en metros del mundo: en las caras verticales, u a lo largo de la cara y v la altura sobre `z0`; en las horizontales,
 *  la planta. `matriz`: la de la malla en el mundo. Así una sola textura vale para cualquier malla, con el aparejo a
 *  escala real y sus hiladas desde el arranque del muro. */
export function uvMundo(geo: THREE.BufferGeometry, matriz: THREE.Matrix4, z0 = 0): void {
  const pos = geo.getAttribute("position"), nor = geo.getAttribute("normal");
  if (!pos || !nor) return;
  const nm = new THREE.Matrix3().getNormalMatrix(matriz), p = new THREE.Vector3(), n = new THREE.Vector3();
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(matriz);
    n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
    const horizontal = Math.abs(n.z) > 0.7;
    uv[2 * i] = horizontal ? p.x : p.y * n.x - p.x * n.y;
    uv[2 * i + 1] = horizontal ? p.y : p.z - z0;
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}
