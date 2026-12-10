# Tero

**Tero** es una aplicación de escritorio para Windows que permite usar
[OpenCode](https://opencode.ai) sin instalar Node.js, sin abrir una consola a mano
y sin configurar dependencias. Descarga OpenCode en el primer inicio, administra
tus proyectos, abre terminales reales y muestra el consumo de tokens y costos
leyendo la base local de OpenCode en modo solo lectura.

Interfaz en español, diseño flat inspirado en iOS y pensada para equipos de
bajos recursos.

## Funciones

- **Primer inicio guiado:** descarga el binario oficial de OpenCode, detecta la
  arquitectura del equipo y verifica que funcione.
- **Proyectos:** agrega carpetas con el selector de Windows, ponles nombre, color,
  ícono y fíjalos. Se guardan localmente.
- **Terminal integrada:** ConPTY real con xterm.js, pestañas, PowerShell o
  `cmd.exe`, scrollback configurable y limpieza del árbol de procesos al cerrar.
- **OpenCode en un clic:** abre OpenCode en la carpeta del proyecto con
  `--standalone` para usar un servidor privado por terminal.
- **Cierre seguro:** si hay terminales con procesos activos, Tero pide
  confirmación antes de cerrar y termina todo el árbol de procesos.
- **Explorador de archivos:** árbol de carpetas con carga bajo demanda, vista
  previa de código con números de línea, imágenes y detección de archivos
  binarios. Abre el archivo o su carpeta en el Explorador de Windows.
- **Edición rápida:** edita archivos de texto dentro de Tero, guarda con
  `Ctrl+S`, conserva los finales de línea y protege los cambios sin guardar.
  También puedes abrir el archivo con su aplicación predeterminada o elegir un
  IDE con **Abrir con**.
- **Vista previa de documentos:** PDF con navegación y zoom, documentos Word
  (`.docx`) con títulos, listas y tablas, y CSV/TSV como tablas legibles.
- **Cambios Git:** rama actual, archivos preparados, modificados y sin
  seguimiento, y diff unificado por archivo. Solo lectura: Tero no hace commit,
  stage ni modifica el repositorio. Requiere Git instalado para mostrar los
  cambios.
- **Cuenta de GitHub:** si un repositorio usa GitHub y no hay una cuenta
  conectada, Tero muestra un acceso directo para guardar un token de acceso
  personal. El token se cifra con DPAPI y nunca se escribe en texto plano.
- **Sesiones:** lista las sesiones de OpenCode con proyecto, modelo, costo y
  fecha; permite buscarlas y reanudarlas.
- **Consumo:** tokens de hoy, 7 días, 30 días e histórico; gráfico diario y
  desglose por proyecto y por modelo.
- **Ajustes:** tema sistema/claro/oscuro, shell por defecto, scrollback, inicio
  con Windows, actualización de OpenCode y rutas de datos.
- **Privacidad:** sin telemetría. La base de OpenCode se abre en modo solo
  lectura y nunca se modifica.

## Requisitos

### Para usar Tero

- Windows 10 (1809 o superior) o Windows 11, x64.
- WebView2 Runtime (incluido en Windows 11 y en la mayoría de Windows 10
  actualizados; el instalador puede descargarlo si falta).
- Conexión a internet la primera vez, para descargar OpenCode.
- No se necesita Node.js, Rust, Python ni permisos de administrador.

### Para desarrollar

- Windows 10/11 x64.
- [Node.js](https://nodejs.org) 20 o superior.
- [Rust](https://rustup.rs) 1.85 o superior con toolchain MSVC.
- Visual Studio Build Tools 2022 con la carga de trabajo **Desarrollo para el
  escritorio con C++**.
- WebView2 Runtime.

## Instalación para el usuario final

1. Ejecuta el instalador `Tero_0.3.0_x64-setup.exe` generado en
   `src-tauri/target/release/bundle/nsis/`.
2. Abre Tero desde el menú Inicio.
3. Sigue el asistente: descarga OpenCode y elige tu primera carpeta.
4. Pulsa **OpenCode** en el proyecto para empezar.

El instalador es por usuario (`currentUser`), así que no requiere permisos de
administrador.

## Desarrollo

```powershell
npm install
npm run vendor      # copia xterm.js, addon-fit y PDF.js a app/vendor
npm run dev         # inicia Tauri en modo desarrollo
```

Si el entorno de Visual Studio no está en el `PATH`, usa el envoltorio incluido:

```powershell
cmd /c scripts\msvc.cmd npx tauri dev
```

Para compilar la versión de producción y el instalador:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\build.ps1
```

Si prefieres hacerlo manualmente, `scripts\msvc.cmd` carga el entorno de Visual
Studio Build Tools y luego ejecuta el comando indicado:

```powershell
cmd /c scripts\msvc.cmd npx tauri build
```

El resultado queda en:

- Ejecutable: `src-tauri/target/release/tero.exe`
- Instalador NSIS: `src-tauri/target/release/bundle/nsis/Tero_<versión>_x64-setup.exe`

### Verificación rápida del backend

```powershell
cmd /c scripts\msvc.cmd cargo check --manifest-path src-tauri\Cargo.toml
```

## Estructura del proyecto

```text
tero/
├── app/                        # Frontend estático
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   ├── vendor/xterm/           # xterm.js + addon-fit (generado)
│   └── vendor/pdfjs/           # PDF.js, fuentes y recursos (generado)
├── docs/
│   └── ROADMAP.md              # Planificación y estado
├── scripts/
│   ├── build.ps1               # Compila release + instalador
│   ├── msvc.cmd                # Carga MSVC y ejecuta un comando
│   ├── vendor.mjs              # Copia dependencias del frontend
│   └── ...
├── src-tauri/
│   ├── src/
│   │   ├── main.rs             # Arranque, estado global y limpieza al salir
│   │   ├── commands.rs         # Comandos expuestos al frontend
│   │   ├── workspace.rs        # Explorador, vistas previas y Git
│   │   ├── document.rs         # Lectura de DOCX y tablas CSV/TSV
│   │   ├── github.rs           # Token de GitHub cifrado con DPAPI
│   │   ├── shell.rs            # Abrir archivos y enlaces en Windows
│   │   ├── opencode.rs         # Detección, descarga y verificación
│   │   ├── pty.rs              # ConPTY y cierre del árbol de procesos
│   │   ├── telemetry.rs        # Lectura de SQLite y watcher
│   │   ├── store.rs            # Configuración y proyectos
│   │   ├── state.rs
│   │   └── models.rs
│   ├── capabilities/
│   ├── icons/
│   ├── Cargo.toml
│   └── tauri.conf.json
├── package.json
└── README.md
```

## Cómo funciona OpenCode

Al iniciar, Tero busca OpenCode en este orden:

1. La copia administrada por Tero:
   `%LOCALAPPDATA%\TeroData\opencode\opencode.exe`.
2. Una instalación existente en `%USERPROFILE%\.opencode\bin\` o
   `%LOCALAPPDATA%\Programs\opencode\`.
3. El `PATH` del usuario.

Si no lo encuentra, descarga el paquete oficial desde
`https://opencode.ai/update/api/latest/cli/opencode/`. En equipos x64 sin AVX2
usa la variante `x64-baseline`; en ARM64 usa `arm64`.

Cada terminal de OpenCode se lanza con `--standalone`. Esto crea un servidor
privado para esa terminal, evita conflictos con un servicio de OpenCode que el
usuario ya tenga abierto y permite cerrar todo el árbol de procesos al cerrar la
pestaña o Tero.

## Datos y privacidad

| Dato | Ubicación |
|---|---|
| Configuración de Tero | `%APPDATA%\Tero\config.json` |
| Datos de Tero (OpenCode administrado) | `%LOCALAPPDATA%\TeroData\` |
| Token de GitHub (cifrado con DPAPI) | `%LOCALAPPDATA%\TeroData\github-token.bin` |
| Cuenta de GitHub (sin token) | `%LOCALAPPDATA%\TeroData\github-account.json` |
| Base de OpenCode (solo lectura) | `%USERPROFILE%\.local\share\opencode\opencode.db` |

Si vienes de la primera versión de desarrollo, Tero mueve automáticamente la
copia de OpenCode desde `%LOCALAPPDATA%\Tero\opencode` a la nueva carpeta de
datos la primera vez que arranca.

Tero no envía información a ningún servidor propio, no incluye analítica y no
escribe en la base de OpenCode. Las métricas se actualizan con un watcher sobre
el archivo, con un pequeño debounce, sin polling agresivo. El token de GitHub se
cifra con la API de protección de datos de Windows y solo se descifra cuando
Tero comprueba la cuenta; nunca se muestra en la interfaz.

## Estado

Versión **0.3.0** — explorador con edición, vistas previas de documentos y
cuenta de GitHub. Consulta
[`docs/ROADMAP.md`](docs/ROADMAP.md) para el alcance, las fases y las ideas
posteriores (por ejemplo, cliente Android).
