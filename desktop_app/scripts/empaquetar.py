# -*- coding: utf-8 -*-
"""Instalador de STRUCTURAL DESIGN con un solo comando, y su publicación en GitHub.

    npm run empaquetar                                  instalador en la carpeta «instalador»
    npm run publicar -- --version 0.2.0 --notas "..."   además, Release en GitHub: los programas instalados la reciben

1. Compila la interfaz (npm run build).
2. Arma resources/backend: un Python portátil copiado del Python del entorno (.venv si existe), solo con las librerías
   que el motor usa (sin matplotlib), y la carpeta motor con los módulos encendidos en src/lib/funciones.ts.
   Todo precompilado.
3. electron-builder arma el instalador NSIS de un clic (por usuario, sin permisos de administrador) y el .yml de su canal de actualización.
4. Deja el instalador en la carpeta «instalador» del proyecto; con --publicar, crea la Release con gh.

Para quien lo instala: doble clic en el instalador y listo; no necesita Python, Node ni librerías.
"""
from __future__ import annotations

import argparse
import compileall
import importlib.metadata as md
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Dict, Iterable, List, Set

APP = Path(__file__).resolve().parents[1]           # desktop_app
RAIZ = APP.parent                                    # contiene motor/
STAGE = APP / "build_backend" / "backend"
PY = STAGE / "python"
SALIDA = APP / "release"

# Librerías que importa el motor (requirements.txt sin matplotlib: solo lo usa el CLI antiguo)
LIBRERIAS = ["numpy", "scipy", "shapely", "ezdxf", "comtypes", "pywin32"]

# Motor: fuera cimentación y albañilería. De cimentación quedan solo las piezas comunes que usan losas y escaleras:
# el armado de barras (cimentacion/armado.py) y el dibujante de hojas (cad/autocad_cimentacion_engine.py).
# Motor: los módulos apagados en src/lib/funciones.ts no van. De cimentación apagada quedan solo las piezas comunes:
# el armado de barras (losas, escaleras), el peso del concreto (albañilería) y el dibujante de hojas
# (cad/autocad_cimentacion_engine.py, que usan losas, escaleras y albañilería).
MOTOR_LEGADO = ["etabs/oapi/visualizador.py", "graficos", "diseno_viga.py", "main.py", "reportes"]   # no los usa la app
CIMENTACION_QUEDA = {"__init__.py", "armado.py", "suelo.py"}


def funciones() -> Dict[str, bool]:
    """Módulos encendidos según src/lib/funciones.ts (la misma fuente que la interfaz)."""
    txt = (APP / "src" / "lib" / "funciones.ts").read_text(encoding="utf-8")
    bloque = txt[txt.index("export const FUNCIONES"):]
    return {k: v == "true" for k, v in re.findall(r"^\s*(\w+):\s*(true|false)", bloque[:bloque.index("}")], re.M)}

# Biblioteca estándar que la app no usa
STDLIB_FUERA = {"test", "tkinter", "idlelib", "turtledemo", "ensurepip", "lib2to3", "venv", "pydoc_data", "site-packages",
                "distutils", "__pycache__"}
DLLS_FUERA = re.compile(r"^(tcl|tk|_tkinter|_test|_ctypes_test|xxlimited)", re.I)


def correr(cmd: List[str], cwd: Path) -> None:
    print(">", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True, shell=(os.name == "nt"))


def dependencias(nombres: Iterable[str]) -> Set[str]:
    """Distribuciones con sus dependencias (sin extras), por nombre normalizado."""
    vistos: Set[str] = set()
    pila = list(nombres)
    while pila:
        n = re.split(r"[\s;<>=!~\[(]", pila.pop(), maxsplit=1)[0].lower().replace("_", "-")
        if not n or n in vistos:
            continue
        try:
            dist = md.distribution(n)
        except md.PackageNotFoundError:
            continue
        vistos.add(n)
        for r in dist.requires or []:
            if "extra ==" not in r and "sys_platform" not in r or "win32" in r:
                pila.append(r)
    return vistos


def copiar_python() -> None:
    base = Path(sys.base_prefix)
    PY.mkdir(parents=True)
    for f in base.iterdir():
        if f.is_file() and f.suffix.lower() in (".exe", ".dll"):
            shutil.copy2(f, PY / f.name)
    (PY / "DLLs").mkdir()
    for f in (base / "DLLs").iterdir():
        if f.is_file() and not DLLS_FUERA.match(f.name):
            shutil.copy2(f, PY / "DLLs" / f.name)
    shutil.copytree(base / "Lib", PY / "Lib", ignore=lambda d, n: [x for x in n if x in STDLIB_FUERA or x.endswith(".pyc")])
    # Solo las distribuciones que hacen falta, archivo por archivo según su registro de instalación
    sp_origen = Path(md.distribution("numpy").locate_file(""))
    sp = PY / "Lib" / "site-packages"
    sp.mkdir()
    dists = dependencias(LIBRERIAS)
    print("Librerías:", ", ".join(sorted(dists)))
    for n in dists:
        for rel in md.distribution(n).files or []:
            ruta = Path(str(rel))
            if ruta.suffix == ".pyc" or "__pycache__" in ruta.parts or ".." in ruta.parts:
                continue
            if "tests" in ruta.parts[1:] or ("testing" in ruta.parts[1:] and n != "numpy"):
                continue      # numpy.testing sí: lo importa scipy
            if ruta.parts[0] == "comtypes" and len(ruta.parts) > 2 and ruta.parts[1] == "gen" and ruta.name != "__init__.py":
                continue      # envolturas generadas en esta PC (ETABS, AutoCAD): se regeneran en la del compañero
            origen = sp_origen / ruta
            if origen.is_file():
                destino = sp / ruta
                destino.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(origen, destino)
    # Python aislado: no mira el Python ni las variables de la PC donde se instala; «..» es la carpeta de motor/
    (PY / f"python{sys.version_info.major}{sys.version_info.minor}._pth").write_text("Lib\nDLLs\n..\nimport site\n", encoding="utf-8")


def copiar_motor() -> None:
    destino = STAGE / "motor"
    shutil.copytree(RAIZ / "motor", destino, ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "tests"))
    f = funciones()
    fuera = list(MOTOR_LEGADO)
    if not f.get("albanileria", True):
        fuera += ["albanileria", "albanileria_engine.py"]
    if not f.get("cimentacion", True):
        fuera += ["cimentacion_engine.py"] + [f"cimentacion/{x.name}" for x in (destino / "cimentacion").iterdir()
                                              if x.name not in CIMENTACION_QUEDA]
    for rel in fuera:
        p = destino / rel
        shutil.rmtree(p) if p.is_dir() else p.unlink(missing_ok=True)
    print("Módulos fuera del motor:", ", ".join(n for n, v in f.items() if not v) or "ninguno")


def version_actual() -> str:
    return json.loads((APP / "package.json").read_text(encoding="utf-8"))["version"]


def paquete() -> Dict:
    """Bloque «build» de package.json: nombre del programa y canal de actualización."""
    return json.loads((APP / "package.json").read_text(encoding="utf-8"))["build"]


def canal() -> str:
    return f"{paquete()['publish'][0].get('channel', 'latest')}.yml"


def fijar_version(v: str) -> None:
    if not re.fullmatch(r"\d+\.\d+\.\d+", v):
        sys.exit(f"Versión inválida: {v} (use el formato 0.2.0).")
    for nombre in ("package.json", "package-lock.json"):
        ruta = APP / nombre
        d = json.loads(ruta.read_text(encoding="utf-8"))
        d["version"] = v
        if nombre == "package-lock.json" and "" in d.get("packages", {}):
            d["packages"][""]["version"] = v
        ruta.write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=RAIZ, capture_output=True, text=True).stdout.strip()


def repositorio() -> str:
    pub = json.loads((APP / "package.json").read_text(encoding="utf-8"))["build"]["publish"][0]
    return f"{pub['owner']}/{pub['repo']}"


def revisar_publicacion(v: str) -> None:
    """Antes de compilar: gh con sesión, sin cambios sin guardar y una versión que aún no está publicada."""
    if shutil.which("gh") is None:
        sys.exit("Falta GitHub CLI (gh): instálelo con «winget install GitHub.cli» y ejecute «gh auth login».")
    if subprocess.run(["gh", "auth", "status"], capture_output=True, shell=(os.name == "nt")).returncode:
        sys.exit("GitHub CLI no tiene sesión: ejecute «gh auth login».")
    if git("status", "--porcelain"):
        sys.exit("Hay cambios sin guardar en git: haga commit antes de publicar, para que la Release corresponda al código.")
    if subprocess.run(["gh", "release", "view", f"v{v}", "--repo", repositorio()], capture_output=True, shell=(os.name == "nt")).returncode == 0:
        sys.exit(f"La versión {v} ya está publicada: use --version con una mayor (la actual es {v}).")


def publicar(v: str, notas: str) -> None:
    """Release v<versión> en GitHub con el instalador, su blockmap y el .yml de su canal: lo que lee la actualización automática."""
    archivos = [str(f) for f in SALIDA.glob("*.exe")] + [str(f) for f in SALIDA.glob("*.exe.blockmap")] + [str(SALIDA / canal())]
    rama = git("rev-parse", "--abbrev-ref", "HEAD")
    destino = ["--target", rama] if rama and git("ls-remote", "--heads", "origin", rama) else []
    correr(["gh", "release", "create", f"v{v}", *archivos, "--repo", repositorio(), "--title", f"STRUCTURAL DESIGN {v}",
            "--notes", notas or f"STRUCTURAL DESIGN {v}", *destino], APP)
    print(f"Publicada: https://github.com/{repositorio()}/releases/tag/v{v}")


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    op = argparse.ArgumentParser(description="Instalador de STRUCTURAL DESIGN (y su Release en GitHub con --publicar).")
    op.add_argument("--version", help="nueva versión, p. ej. 0.2.0 (se escribe en package.json)")
    op.add_argument("--publicar", action="store_true", help="publica la Release en GitHub: la reciben los programas instalados")
    op.add_argument("--notas", default="", help="qué cambió, para la página de la Release")
    a = op.parse_args()
    if a.version:
        fijar_version(a.version)
    v = version_actual()
    if a.publicar:
        revisar_publicacion(v)
    correr(["npm", "run", "build"], APP)
    shutil.rmtree(APP / "build_backend", ignore_errors=True)
    shutil.rmtree(SALIDA, ignore_errors=True)
    copiar_python()
    copiar_motor()
    compileall.compile_dir(str(STAGE), quiet=1, workers=0, legacy=False)
    # Prueba: el Python portátil arranca el motor sin el Python del sistema
    f = funciones()
    motores = "".join(f", motor.{m}_engine" for m in ("losas", "escaleras", "albanileria", "cimentacion") if f.get(m, True))
    r = subprocess.run([str(PY / "python.exe"), "-c", f"import motor.ipc_server, motor.muros_engine{motores}, numpy, scipy, shapely, ezdxf, comtypes, win32com.client; print('motor ok')"],
                       cwd=STAGE, capture_output=True, text=True,
                       env={k: v for k, v in os.environ.items() if not k.upper().startswith("PYTHON")})
    print(r.stdout.strip(), r.stderr.strip()[-2000:])
    if r.returncode:
        sys.exit("El Python portátil no pudo cargar el motor.")
    correr(["npx", "electron-builder", "--win", "nsis", "--x64", "--publish", "never"], APP)
    # Copia para compartir a mano (Drive, WhatsApp), con el nombre del programa; en GitHub va sin espacios porque GitHub
    # los cambia por puntos y el .yml dejaría de encontrar el archivo. Va en la carpeta principal del proyecto
    # (también si esto corre en la copia de la rama version-compartida)
    comun = git("rev-parse", "--git-common-dir")
    destino = ((RAIZ / comun).resolve().parent if comun else RAIZ) / "instalador"
    destino.mkdir(exist_ok=True)
    producto = paquete()["productName"]
    for viejo in destino.glob(f"{producto} * - instalador.exe"):
        viejo.unlink()
    for f in SALIDA.glob("*.exe"):
        copia = destino / f"{producto} {v} - instalador.exe"
        shutil.copy2(f, copia)
        print(f"Instalador: {copia}  ({f.stat().st_size / 2**20:.0f} MB)")
    if a.publicar:
        publicar(v, a.notas)


if __name__ == "__main__":
    # Con el entorno del proyecto (.venv de Preparar-entorno.bat), se usa ese Python: es el que se copia al instalador
    venv = RAIZ / ".venv" / "Scripts" / "python.exe"
    if venv.is_file() and Path(sys.executable).resolve() != venv.resolve():
        sys.exit(subprocess.run([str(venv), __file__, *sys.argv[1:]]).returncode)
    main()
