import { Home, RotateCcw, RotateCw } from "lucide-react";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import * as THREE from "three";

/** Cámara y órdenes de la vista 3D que controla el cubo. */
export interface MandoCamara {
  camera: THREE.Camera;
  /** Lleva la cámara a mirar desde `dir`; sin `ms`, al instante. */
  ir: (dir: THREE.Vector3, ms?: number) => void;
  casa: () => void;
}

const TAM = 118;
const CARAS: { texto: string; n: [number, number, number]; arriba: [number, number, number]; tono: number }[] = [
  { texto: "TOP", n: [0, 0, 1], arriba: [0, 1, 0], tono: 0xf2f4f7 },
  { texto: "BOTTOM", n: [0, 0, -1], arriba: [0, -1, 0], tono: 0xb9bfc8 },
  { texto: "FRONT", n: [0, -1, 0], arriba: [0, 0, 1], tono: 0xdde0e5 },
  { texto: "BACK", n: [0, 1, 0], arriba: [0, 0, 1], tono: 0xd0d4da },
  { texto: "RIGHT", n: [1, 0, 0], arriba: [0, 0, 1], tono: 0xd5d9df },
  { texto: "LEFT", n: [-1, 0, 0], arriba: [0, 0, 1], tono: 0xe4e7eb },
];
/** Vista inclinada igual en TOP para que el norte quede arriba: OrbitControls no admite mirar justo por el eje Z. */
const haciaZ = (d: THREE.Vector3) => (d.x === 0 && d.y === 0 ? new THREE.Vector3(0, -0.002, d.z).normalize() : d.clone().normalize());

function texturaTexto(texto: string, color: string, px: number, fondo?: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  if (fondo) { g.fillStyle = fondo; g.fillRect(0, 0, 128, 128); }
  g.fillStyle = color;
  g.font = `bold ${px}px Arial, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(texto, 64, 66);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

/** Cubo de navegación: caras, aristas y esquinas se pulsan, se arrastra para girar y lleva brújula y casa. */
export function ViewCube({ mando }: { mando: MutableRefObject<MandoCamara | null> }) {
  const lienzo = useRef<HTMLCanvasElement>(null);
  /** Vista alineada a una cara: flechas hacia las caras vecinas, y giro en TOP y BOTTOM. */
  const [alineada, setAlineada] = useState<{ arriba: number[]; derecha: number[]; plano: boolean; dir: number[] } | null>(null);
  const [encima, setEncima] = useState(false);

  useEffect(() => {
    const canvas = lienzo.current;
    if (!canvas) return;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(TAM, TAM, false);
    const scene = new THREE.Scene();
    const camara = new THREE.OrthographicCamera(-1.32, 1.32, 1.32, -1.32, 0.1, 10);
    const cubo = new THREE.Group();
    const caras: THREE.Mesh[] = [];
    CARAS.forEach((c) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: c.tono, map: texturaTexto(c.texto, "#4b5563", c.texto.length > 5 ? 25 : 30, "#ffffff") }));
      const n = new THREE.Vector3(...c.n);
      m.position.copy(n).multiplyScalar(0.5);
      m.up.set(...c.arriba);
      m.lookAt(n);
      caras.push(m);
      cubo.add(m);
    });
    cubo.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)), new THREE.LineBasicMaterial({ color: 0x8a919c })));
    scene.add(cubo);
    // Brújula bajo el cubo
    const anillo = new THREE.Mesh(new THREE.RingGeometry(0.92, 1.1, 64), new THREE.MeshBasicMaterial({ color: 0xb4bac3, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    anillo.position.z = -0.5;
    scene.add(anillo);
    const letras: THREE.Sprite[] = ([["N", 0, 1], ["S", 0, -1], ["E", 1, 0], ["W", -1, 0]] as const).map(([t, x, y]) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: texturaTexto(t, "#4b5563", 86), transparent: true }));
      s.position.set(x * 1.01, y * 1.01, -0.5);
      s.scale.setScalar(0.34);
      s.userData.dir = new THREE.Vector3(x, y, 0);
      scene.add(s);
      return s;
    });
    const zona = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0x4a90e2, transparent: true, opacity: 0.55, depthWrite: false }));
    zona.visible = false;
    scene.add(zona);

    const ray = new THREE.Raycaster();
    const puntero = new THREE.Vector2();
    const lanzar = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      puntero.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(puntero, camara);
    };
    /** Cara, arista o esquina bajo el puntero, como dirección de componentes −1, 0 o 1. */
    const zonaBajo = (e: PointerEvent): THREE.Vector3 | null => {
      lanzar(e);
      const hit = ray.intersectObjects(caras, false)[0];
      if (!hit) return null;
      const p = hit.point, d = new THREE.Vector3();
      (["x", "y", "z"] as const).forEach((k) => { d[k] = Math.abs(p[k]) >= 0.3 ? Math.sign(p[k]) : 0; });
      return d;
    };
    const resaltar = (d: THREE.Vector3 | null) => {
      zona.visible = !!d;
      if (!d) return;
      const tam = (v: number) => (v === 0 ? 0.6 : 0.2), medio = (v: number) => v * 0.4;
      // Una cara se resalta en su centro; aristas y esquinas, en su banda del borde
      const unaCara = Math.abs(d.x) + Math.abs(d.y) + Math.abs(d.z) === 1;
      zona.scale.set(unaCara && d.x ? 0.02 : tam(d.x), unaCara && d.y ? 0.02 : tam(d.y), unaCara && d.z ? 0.02 : tam(d.z));
      zona.position.set(unaCara ? d.x * 0.51 : medio(d.x) * 1.03, unaCara ? d.y * 0.51 : medio(d.y) * 1.03, unaCara ? d.z * 0.51 : medio(d.z) * 1.03);
    };

    let inicio: { x: number; y: number; movio: boolean } | null = null;
    const abajo = (e: PointerEvent) => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      inicio = { x: e.clientX, y: e.clientY, movio: false };
    };
    const mover = (e: PointerEvent) => {
      const m = mando.current;
      if (inicio && m) {
        const dx = e.clientX - inicio.x, dy = e.clientY - inicio.y;
        if (inicio.movio || Math.hypot(dx, dy) > 3) {
          inicio = { x: e.clientX, y: e.clientY, movio: true };
          resaltar(null);
          // Arrastrar gira la vista
          const a = new THREE.Vector3(0, 0, 1).applyQuaternion(m.camera.quaternion);
          // Spherical mide desde el eje Y; aquí lo vertical es Z
          const s = new THREE.Spherical().setFromCartesianCoords(a.x, a.z, a.y);
          s.theta -= dx * 0.012;
          s.phi = Math.max(0.01, Math.min(Math.PI - 0.01, s.phi - dy * 0.012));
          const v = new THREE.Vector3().setFromSpherical(s);
          m.ir(new THREE.Vector3(v.x, v.z, v.y));
        }
        return;
      }
      resaltar(zonaBajo(e));
    };
    const arriba = (e: PointerEvent) => {
      const m = mando.current, fue = inicio;
      inicio = null;
      if (!m || !fue || fue.movio) return;
      lanzar(e);
      const letra = ray.intersectObjects(letras, false)[0]?.object;
      if (letra) {
        // Letra de la brújula: gira hacia ese lado y conserva la inclinación
        const actual = new THREE.Vector3(0, 0, 1).applyQuaternion(m.camera.quaternion);
        const d = (letra.userData.dir as THREE.Vector3).clone().multiplyScalar(Math.hypot(actual.x, actual.y) || 0.7);
        m.ir(new THREE.Vector3(d.x, d.y, actual.z).normalize(), 350);
        return;
      }
      const d = zonaBajo(e);
      if (d) m.ir(haciaZ(d), 350);
    };
    const fuera = () => { if (!inicio) resaltar(null); };
    canvas.addEventListener("pointerdown", abajo);
    canvas.addEventListener("pointermove", mover);
    canvas.addEventListener("pointerup", arriba);
    canvas.addEventListener("pointerleave", fuera);

    let id = 0, previo = "";
    const adelante = new THREE.Vector3(), up = new THREE.Vector3(), derecha = new THREE.Vector3();
    const bucle = () => {
      id = requestAnimationFrame(bucle);
      const m = mando.current;
      if (!m) return;
      camara.quaternion.copy(m.camera.quaternion);
      camara.position.set(0, 0, 4).applyQuaternion(camara.quaternion);
      renderer.render(scene, camara);
      // Alineada a una cara: el eje de la vista coincide con uno del modelo
      adelante.set(0, 0, 1).applyQuaternion(m.camera.quaternion);
      const al = Math.max(Math.abs(adelante.x), Math.abs(adelante.y), Math.abs(adelante.z)) > 0.9985;
      let clave = "";
      if (al) {
        up.set(0, 1, 0).applyQuaternion(m.camera.quaternion);
        derecha.set(1, 0, 0).applyQuaternion(m.camera.quaternion);
        clave = [adelante, up, derecha].map((v) => v.toArray().map(Math.round).join()).join("|");
      }
      if (clave !== previo) {
        previo = clave;
        setAlineada(al ? {
          arriba: up.toArray().map(Math.round), derecha: derecha.toArray().map(Math.round),
          plano: Math.abs(adelante.z) > 0.99, dir: adelante.toArray().map(Math.round),
        } : null);
      }
    };
    bucle();
    return () => {
      cancelAnimationFrame(id);
      canvas.removeEventListener("pointerdown", abajo);
      canvas.removeEventListener("pointermove", mover);
      canvas.removeEventListener("pointerup", arriba);
      canvas.removeEventListener("pointerleave", fuera);
      scene.traverse((o) => {
        const q = o as THREE.Mesh;
        q.geometry?.dispose();
        const mt = q.material as THREE.MeshBasicMaterial | undefined;
        mt?.map?.dispose();
        mt?.dispose();
      });
      renderer.dispose();
    };
  }, [mando]);

  const irA = (v: number[]) => mando.current?.ir(haciaZ(new THREE.Vector3(v[0], v[1], v[2])), 350);
  /** Giro de 90° en planta (TOP o BOTTOM): cambia el lado que queda arriba. */
  const girar = (sentido: 1 | -1) => {
    const m = mando.current;
    if (!m || !alineada) return;
    // La inclinación mínima hacia el lado contrario deja arriba la cara elegida
    const lado = sentido > 0 ? alineada.derecha.map((v) => -v) : alineada.derecha;
    m.ir(new THREE.Vector3(-lado[0] * 0.002, -lado[1] * 0.002, alineada.dir[2]).normalize(), 350);
  };
  const flecha = "absolute flex h-[14px] w-[14px] items-center justify-center text-[#7b8390] hover:text-[#2f7bd6]";
  const triangulo = (p: string) => <svg width={11} height={11} viewBox="0 0 10 10"><polygon points={p} fill="currentColor" /></svg>;
  return (
    <div className="absolute right-1 top-1 z-10 select-none" style={{ width: TAM, height: TAM }}
         onMouseEnter={() => setEncima(true)} onMouseLeave={() => setEncima(false)}>
      <canvas ref={lienzo} width={TAM} height={TAM} style={{ width: TAM, height: TAM, opacity: encima ? 1 : 0.75 }} className="cursor-pointer" />
      <button type="button" title="Vista inicial" className="absolute left-0 top-0 rounded-sm p-[1px] text-[#7b8390] hover:bg-[var(--sb-hover-ui)] hover:text-[#2f7bd6]"
              onClick={() => mando.current?.casa()}><Home size={13} /></button>
      {alineada && (
        <>
          <button type="button" aria-label="Cara superior" className={`${flecha} left-1/2 top-[5px] -translate-x-1/2`} onClick={() => irA(alineada.arriba)}>{triangulo("5,1 9,9 1,9")}</button>
          <button type="button" aria-label="Cara inferior" className={`${flecha} bottom-[5px] left-1/2 -translate-x-1/2`} onClick={() => irA(alineada.arriba.map((v) => -v))}>{triangulo("1,1 9,1 5,9")}</button>
          <button type="button" aria-label="Cara derecha" className={`${flecha} right-[5px] top-1/2 -translate-y-1/2`} onClick={() => irA(alineada.derecha)}>{triangulo("1,1 9,5 1,9")}</button>
          <button type="button" aria-label="Cara izquierda" className={`${flecha} left-[5px] top-1/2 -translate-y-1/2`} onClick={() => irA(alineada.derecha.map((v) => -v))}>{triangulo("9,1 9,9 1,5")}</button>
          {alineada.plano && (
            <>
              <button type="button" title="Girar 90° a la derecha" className={`${flecha} right-[10px] top-[14px]`} onClick={() => girar(1)}><RotateCw size={12} /></button>
              <button type="button" title="Girar 90° a la izquierda" className={`${flecha} left-[10px] top-[14px]`} onClick={() => girar(-1)}><RotateCcw size={12} /></button>
            </>
          )}
        </>
      )}
    </div>
  );
}
