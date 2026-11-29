# STRUCTURAL DESIGN

Programa para diseñar elementos de **concreto armado** según la norma peruana **E.060**, con criterios del ACI 318. Lee tu modelo de **ETABS**, calcula el acero y dibuja los planos en **AutoCAD**.

El diseño sigue los mismos procesos de nuestras plantillas Excel: [structural-tech.pe/plantillas](https://structural-tech.pe/plantillas).

## Estado

| Elemento | Estado |
|---|---|
| Vigas | ✅ Listo |
| Columnas | ✅ Listo |
| Muros de concreto armado | 🚧 En desarrollo (desactivado) |
| Muros de albañilería y cimentación | 🚧 En desarrollo (desactivado) |

## Lo que necesitas

1. **Windows 10 u 11**.
2. **Python 3.12**: descárgalo de [python.org](https://www.python.org/downloads/). Al instalarlo, marca la casilla **"Add Python to PATH"**.
3. **Node.js** (versión LTS): descárgalo de [nodejs.org](https://nodejs.org/).
4. Opcional: **ETABS**, **SAP2000** y **AutoCAD**, si quieres conectar el programa con ellos.

## Instalación (solo la primera vez)

1. En esta página, pulsa el botón verde **Code → Download ZIP** y descomprime la carpeta.
2. Abre la carpeta descomprimida, escribe `cmd` en la barra de direcciones y pulsa Enter. Se abre una ventana negra.
3. Copia y pega estas líneas en esa ventana, una a la vez, y espera a que termine cada una:

```
pip install -r requirements.txt
cd desktop_app
npm install
npm run build
```

## Abrir el programa

Abre la ventana negra dentro de la carpeta `desktop_app`, como en el paso 2, y escribe:

```
npm run electron
```

## Unidades

Luces en **m** · secciones en **cm** · f'c y fy en **kgf/cm²** · fuerzas en **tonf** · momentos en **tonf·m**.
