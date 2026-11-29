// Caja de sección de la vista 3D: recorta el modelo y se ajusta arrastrando las flechas de cada cara.

import * as THREE from "three";

const SEP_MINIMA = 0.2;     // m entre caras opuestas
const COLOR = 0x1e6fd9, COLOR_HOVER = 0x56a3ff;

/** Línea de la vista que pasa por `p` con dirección unitaria `a`: parámetro del punto más cercano a un rayo. */
function paramSobreEje(p: THREE.Vector3, a: THREE.Vector3, ray: THREE.Ray): number | null {
  const b = a.dot(ray.direction), den = 1 - b * b;
  if (den < 1e-4) return null;     // el eje apunta hacia la cámara: no se puede arrastrar
  const w = p.clone().sub(ray.origin);
  return (b * ray.direction.dot(w) - a.dot(w)) / den;
}

export class CajaSeccion {
  readonly escena = new THREE.Scene();
  readonly planos: THREE.Plane[] = [0, 1, 2, 3, 4, 5].map(() => new THREE.Plane());
  min = new THREE.Vector3();
  max = new THREE.Vector3();
  private marco: THREE.LineSegments;
  private flechas: THREE.Group[] = [];
  private ejes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
  private ray = new THREE.Raycaster();
  private enCurso: { eje: number; signo: 1 | -1 } | null = null;

  constructor() {
    this.marco = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: COLOR }));
    this.escena.add(this.marco);
    const cono = new THREE.ConeGeometry(0.42, 1, 18);
    [0, 1, 2].forEach((eje) => ([1, -1] as const).forEach((signo) => {
      const g = new THREE.Group();
      g.userData = { eje, signo };
      const dir = this.ejes[eje].clone().multiplyScalar(signo);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      // Doble flecha sobre la cara, hacia afuera y hacia adentro
      [0.75, -0.75].forEach((y) => {
        const m = new THREE.Mesh(cono, new THREE.MeshBasicMaterial({ color: COLOR, depthTest: false, transparent: true }));
        m.position.y = y;
        if (y < 0) m.rotation.z = Math.PI;
        m.renderOrder = 5;
        g.add(m);
      });
      this.flechas.push(g);
      this.escena.add(g);
    }));
  }

  fijar(min: THREE.Vector3, max: THREE.Vector3) {
    this.min.copy(min);
    this.max.copy(max);
    this.actualizar();
  }

  private actualizar() {
    const { min, max } = this;
    [0, 1, 2].forEach((i) => {
      this.planos[2 * i].set(this.ejes[i], -min.getComponent(i));
      this.planos[2 * i + 1].set(this.ejes[i].clone().negate(), max.getComponent(i));
    });
    const centro = min.clone().add(max).multiplyScalar(0.5);
    this.marco.position.copy(centro);
    this.marco.scale.copy(max.clone().sub(min));
    this.flechas.forEach((g) => {
      const { eje, signo } = g.userData as { eje: number; signo: 1 | -1 };
      g.position.copy(centro).setComponent(eje, signo > 0 ? max.getComponent(eje) : min.getComponent(eje));
    });
  }

  /** Las flechas conservan su tamaño en pantalla con cualquier zoom. */
  escalar(camara: THREE.PerspectiveCamera | THREE.OrthographicCamera) {
    // Alto visible a la distancia de la caja
    const alto = camara instanceof THREE.PerspectiveCamera
      ? 2 * Math.tan(THREE.MathUtils.degToRad(camara.fov) / 2) * camara.position.distanceTo(this.marco.position)
      : (camara.top - camara.bottom) / camara.zoom;
    const k = alto * 0.018;
    this.flechas.forEach((g) => g.scale.setScalar(k));
  }

  contiene(p: THREE.Vector3): boolean {
    return p.x >= this.min.x && p.x <= this.max.x && p.y >= this.min.y && p.y <= this.max.y && p.z >= this.min.z && p.z <= this.max.z;
  }

  private flechaBajo(ndc: THREE.Vector2, camara: THREE.Camera): THREE.Group | null {
    this.ray.setFromCamera(ndc, camara);
    const hit = this.ray.intersectObjects(this.flechas, true)[0];
    return hit ? (hit.object.parent as THREE.Group) : null;
  }

  /** Resalta la flecha bajo el puntero; devuelve si hay una. */
  sobre(ndc: THREE.Vector2, camara: THREE.Camera): boolean {
    const f = this.flechaBajo(ndc, camara);
    this.flechas.forEach((g) => g.children.forEach((m) => ((m as THREE.Mesh).material as THREE.MeshBasicMaterial).color.setHex(g === f ? COLOR_HOVER : COLOR)));
    return !!f;
  }

  empezar(ndc: THREE.Vector2, camara: THREE.Camera): boolean {
    const f = this.flechaBajo(ndc, camara);
    this.enCurso = f ? { eje: f.userData.eje as number, signo: f.userData.signo as 1 | -1 } : null;
    return !!f;
  }

  arrastrando(): boolean {
    return this.enCurso !== null;
  }

  arrastrar(ndc: THREE.Vector2, camara: THREE.Camera) {
    if (!this.enCurso) return;
    const { eje, signo } = this.enCurso;
    this.ray.setFromCamera(ndc, camara);
    const base = this.min.clone().add(this.max).multiplyScalar(0.5);
    base.setComponent(eje, 0);
    const t = paramSobreEje(base, this.ejes[eje], this.ray.ray);
    if (t === null) return;
    if (signo > 0) this.max.setComponent(eje, Math.max(t, this.min.getComponent(eje) + SEP_MINIMA));
    else this.min.setComponent(eje, Math.min(t, this.max.getComponent(eje) - SEP_MINIMA));
    this.actualizar();
  }

  terminar() {
    this.enCurso = null;
  }

  liberar() {
    this.escena.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
  }
}
