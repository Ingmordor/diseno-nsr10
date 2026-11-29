/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" enciende las funciones en desarrollo (ver src/lib/funciones.ts). */
  readonly VITE_FUNCIONES_EN_DESARROLLO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
