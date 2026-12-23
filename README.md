# STRUCTURAL DESIGN

Programa para diseñar **vigas y escaleras** de concreto armado según la norma peruana **E.060**, con criterios del ACI 318. Lee tu modelo de **ETABS**, calcula el acero, genera la memoria de cálculo y dibuja los planos en **AutoCAD**.

Funciona en **Windows 10 u 11**. Hay dos formas de tenerlo: **con el instalador** o **desde el código**. Las dos hacen lo mismo.

---

## 1. Con el instalador

1. Descárgalo de **[Releases → la última versión](https://github.com/LuisMaldonado-py/structural-design/releases/latest)**: el archivo `STRUCTURAL-DESIGN-Vigas-y-escaleras-…-instalador.exe`.
2. Dale doble clic. Si Windows muestra «Windows protegió su PC», haz clic en **Más información → Ejecutar de todas formas** (sale porque el programa no tiene firma digital).
3. Se instala en segundos y deja un acceso directo en el escritorio. No necesitas Python, Node.js ni nada más.

**Actualizaciones:** al abrir, el programa revisa si hay una versión nueva y te pregunta si quieres descargarla. También puedes buscarla en **Ayuda → Buscar actualizaciones…**

## 2. Desde el código, sin instalador

1. Descarga el código: botón verde **Code → Download ZIP** (y descomprímelo), o mejor un **Fork** si usas GitHub, para recibir después las mejoras con **Sync fork**.
2. Doble clic en **`Preparar-entorno.bat`**, solo la primera vez. Revisa lo que ya tienes y solo instala lo que falta:
   - **Python 3.12**: si ya lo tienes, lo usa; si no, lo instala solo para tu usuario. Tus otros Python no se tocan.
   - **Librerías del motor**: van dentro de la carpeta del proyecto (`.venv`), con las versiones probadas, así no chocan con las de otros programas.
   - **Node.js** (si falta), las librerías de la interfaz, la compilación y una prueba de que el programa calcula.
3. Desde entonces, abre el programa con doble clic en **`Abrir-STRUCTURAL-DESIGN.vbs`**.

Después de cambiar el código de la interfaz (`desktop_app/src`), vuelve a ejecutar `Preparar-entorno.bat` para compilarla; los cambios del motor (`motor/`) se ven al volver a abrir el programa.

## Módulos

El código incluye también columnas, placas, albañilería, cimentación y losas, pero esos módulos vienen **apagados**: no aparecen en la app. Para encender uno:

1. Abre `desktop_app/src/lib/funciones.ts` y cambia su `false` por `true`:

   ```ts
   export const FUNCIONES = {
     columnas: false,   // true para encenderlo
     ...
   ```

2. Vuelve a ejecutar `Preparar-entorno.bat` para compilar y abre el programa.

## Otras opciones

**Tu propio instalador:** en la carpeta `desktop_app`, `npm run empaquetar` lo deja en la carpeta `instalador`.

**Una forma sencilla de hacer cambios:** abre la carpeta del proyecto con [Claude Code](https://claude.com/claude-code) y pide el cambio en español («que la memoria de vigas muestre…»).

## Conectar con ETABS

1. Abre tu modelo en ETABS, con el análisis corrido. Ten **un solo** ETABS abierto.
2. **Archivo → Importar de ETABS…**: asigna a cada caso de carga su uso y dale **Importar**.
3. **Diseño → Parámetros de diseño…**: elige el sistema estructural en X y en Y.
4. En **Diseño:** (barra superior) eliges vigas o escaleras. Las escaleras no necesitan un modelo de ETABS.

Guarda tu avance con **Archivo → Guardar proyecto** (Ctrl+S).

## Unidades

Luces en **m** · secciones en **cm** · f'c y fy en **kgf/cm²** · fuerzas en **tonf** · momentos en **tonf·m**.

---

Desarrollado por Luis Maldonado de la Torre · [structural-tech.pe](https://structural-tech.pe/) · Software libre y de código abierto.
