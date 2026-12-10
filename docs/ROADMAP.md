# Tero — Roadmap de producto (Windows)

> Documento de planificación y estado. La versión 0.3.0 (MVP ampliado) ya está
> implementada; consulta la sección 13 para ver lo entregado y lo pendiente.
> Objetivo: convertir Tero en el punto de entrada en Windows para usar OpenCode sin instalar Node.js, sin terminales manuales y sin conocimientos técnicos.

## 1. Resumen ejecutivo

Tero será una aplicación de escritorio para Windows que:

- Se instala con un único `.exe` (sin pedir Node.js, Python, Rust ni dependencias al usuario final).
- Detecta o trae incluido el binario oficial de OpenCode.
- Permite elegir un proyecto y lanzar OpenCode dentro de una terminal integrada en 1–3 clics.
- Administra proyectos, sesiones, modelos, perfiles y consumo de tokens desde una interfaz moderna, flat, inspirada en iOS.
- Funciona con fluidez en equipos de 4 GB de RAM y CPU de gama baja.

**Alcance inicial:** solo Windows. El cliente Android descrito en el documento original queda como fase posterior, no como parte del MVP.

## 2. Hallazgos técnicos relevantes

Verificado en este equipo y en la documentación oficial actual:

- OpenCode 2 publica binarios nativos para Windows (`opencode-windows-x64.zip`, `opencode-windows-arm64.zip` y `opencode-windows-x64-baseline.zip`).
- El binario puede ejecutarse sin Node.js. Node solo es necesario para la instalación vía npm, no para usar OpenCode.
- OpenCode 2 guarda sus datos en SQLite:
  `%USERPROFILE%\.local\share\opencode\opencode.db`
- La base contiene tablas como `project`, `session_v2`, `session_message` y `part`, con costo y tokens dentro del JSON de los mensajes.
- El esquema puede cambiar entre versiones. El lector de métricas debe ser tolerante a versiones y funcionar en modo solo lectura.
- OpenCode 2 expone un servidor local (puerto 28894 en Windows). Se puede evaluar como fuente de datos en una fase posterior, sin acoplar el MVP a él.

## 3. Stack recomendado

### Opción recomendada: Tauri 2 + Rust + frontend estático

| Capa | Tecnología | Motivo |
|---|---|---|
| Shell de escritorio | Tauri 2 | Instalador pequeño, inicio rápido, sin Electron |
| Backend | Rust | ConPTY, archivos, SQLite, procesos y seguridad |
| Terminal | ConPTY (`portable-pty`) + `xterm.js` | Terminal real con ANSI, colores, cursor y resize |
| UI | HTML/CSS/JS puro, sin framework pesado | Control total del diseño iOS flat y bajo consumo |
| Datos | SQLite en solo lectura (`rusqlite`) | Leer sesiones/tokens sin tocar la ejecución de OpenCode |
| Cambios en disco | `notify` con debounce de 200 ms | Actualizar métricas sin polling agresivo |
| Empaquetado | Tauri bundler + WebView2 bootstrapper | Un instalador, sin requisitos manuales |

**Para el usuario final no se instala Node.js.** Rust y Node solo se usan en desarrollo/compilación; el instalador final contiene la app y el binario de OpenCode.

### Alternativas evaluadas

- **Rust nativo (egui/Slint):** menor RAM y cero WebView2, pero mucho más trabajo para lograr una UI pulida y un emulador de terminal robusto.
- **C# WPF autosuficiente:** nativo y sin WebView2, pero mayor peso de runtime y menos alineado con el diseño multiplataforma futuro.
- **Electron:** descartado por consumo de RAM y tamaño en equipos de bajos recursos.

## 4. Decisiones pendientes de confirmar

1. ¿MVP solo Windows o se incluye Android desde el inicio?  
   Recomendación: solo Windows; Android en fase 6.
2. ¿OpenCode se incluye dentro del instalador?  
   Recomendación: sí, binario incluido + detección de una instalación existente + actualización desde Tero.
3. ¿Se usa Tauri 2?  
   Recomendación: sí.
4. ¿Idioma inicial?  
   Recomendación: español primero, con arquitectura preparada para inglés.
5. ¿OpenCode 1 y 2 o solo OpenCode 2?  
   Recomendación: soporte principal para OpenCode 2; detección de v1 como “versión no soportada” al inicio.

## 5. Módulos del producto

### 5.1 Inicio / Onboarding
- Bienvenida en 3 pasos: idioma, carpeta de proyectos y comprobación del entorno.
- Verificación de WebView2, arquitectura de CPU y binario de OpenCode.
- Atajo en el escritorio y opción “iniciar con Windows”.
- Guía para conectar un proveedor/modelo sin exponer al usuario a comandos raros.

### 5.2 Inicio / Dashboard
- Proyectos recientes en tarjetas.
- Botón principal “Abrir OpenCode”.
- Estado del sistema: versión de OpenCode, proveedor configurado, sesiones activas.
- Resumen de consumo del día: tokens, costo estimado, modelo más usado.
- Accesos rápidos a sesiones, ajustes y actualizaciones.

### 5.3 Proyectos
- Agregar carpeta, detectar si es repositorio Git.
- Nombre, icono/color, carpeta por defecto, shell preferido y variables de entorno.
- Fijar proyectos, ordenar y buscar.
- Lanzar OpenCode en el directorio correcto con argumentos opcionales.

### 5.4 Terminal integrada
- Pestañas de terminal, una por sesión.
- ConPTY real: `cmd.exe` o PowerShell, colores ANSI, cursor, Ctrl+C, resize.
- Copiar/pegar, búsqueda en el buffer, atajos de teclado.
- Scrollback acotado a 5.000 líneas para cuidar la RAM.
- Indicador de proceso activo y cierre con confirmación si OpenCode está trabajando.
- Reiniciar sesión y abrir una nueva pestaña en el mismo proyecto.

### 5.5 Lanzador de OpenCode
- Seleccionar proyecto, modelo, agente y modo de sesión.
- Nueva sesión, continuar la última o elegir una sesión existente.
- Detección de primera ejecución: si falta autenticación, mostrar una guía clara en lugar de un error de consola.
- Soporte para argumentos y perfiles avanzados sin obligar a usarlos.

### 5.6 Sesiones
- Lista de sesiones leída desde SQLite: proyecto, título, fecha, modelo, costo y estado.
- Filtros por proyecto, fecha y modelo; búsqueda por título.
- Vista de detalle con métricas y último mensaje.
- Reanudar una sesión cuando OpenCode lo permita; nunca modificar la base directamente.

### 5.7 Tokens y costos
- Tokens de entrada, salida, razonamiento y caché (lectura/escritura).
- Costo por sesión, día, proyecto y modelo.
- Gráficos livianos con SVG/CSS, sin librerías pesadas.
- Actualización pasiva al cambiar la base de OpenCode, con debounce.
- Modo “sin datos” claro si la versión de OpenCode cambia el esquema.

### 5.8 Modelos, proveedores y perfiles
- Estado de proveedores configurados.
- Selector de modelo por proyecto.
- Asistente para conectar claves sin mostrarlas en logs.
- Almacenamiento seguro de secretos: Windows Credential Manager o DPAPI; nunca texto plano en la configuración de Tero.
- Presets de configuración y restauración de respaldos.

### 5.9 Ajustes
- Tema claro/oscuro/sistema, acento, tamaño de fuente y densidad.
- Shell por defecto, scrollback, comportamiento al cerrar.
- Inicio con Windows, minimizar a la bandeja.
- Idioma.
- Actualizaciones de Tero y del binario de OpenCode.
- Diagnóstico: rutas, versiones, logs y exportación de reporte.

## 6. Diseño de interfaz

Principios:

- Flat design inspirado en iOS: superficies limpias, bordes redondeados de 12–16 px, un solo color de acento, jerarquía tipográfica clara.
- Sin blur, sin sombras complejas y sin animaciones pesadas.
- Tipografía del sistema (`Segoe UI Variable`, fallback `Segoe UI`) y monoespaciada para la terminal.
- Grid de 8 px, tarjetas amplias, iconografía lineal.
- Tema claro y oscuro.
- Transiciones máximas de 150 ms; respetar “reducir movimiento”.
- Navegación lateral + contenido; tamaño mínimo de ventana 900 × 600.
- Estados vacíos útiles: “Agrega tu primer proyecto”, “Conecta un modelo”.

Pantallas iniciales:

1. Onboarding.
2. Inicio.
3. Proyecto / terminal.
4. Sesiones.
5. Consumo.
6. Ajustes.

## 7. Arquitectura propuesta

```text
tero/
├── app/                         # Frontend estático (HTML/CSS/JS + xterm.js)
│   ├── index.html
│   ├── assets/
│   └── js/
├── src-tauri/
│   ├── src/
│   │   ├── main.rs
│   │   ├── commands.rs          # Comandos expuestos al frontend
│   │   ├── pty/                 # ConPTY: spawn, write, read, resize, kill
│   │   ├── opencode/            # Detección, versión, lanzamiento, actualización
│   │   ├── storage/             # SQLite solo lectura + agregación de tokens
│   │   ├── settings/            # Configuración, DPAPI, rutas
│   │   └── watcher/             # notify + debounce
│   ├── resources/
│   │   └── opencode/
│   │       └── opencode.exe     # Binario incluido (x64 baseline por defecto)
│   ├── icons/
│   ├── tauri.conf.json
│   └── Cargo.toml
├── docs/
│   ├── ROADMAP.md
│   ├── ARCHITECTURE.md
│   └── protocol.md              # Reservado para la fase Android
├── scripts/
│   └── fetch-opencode.ps1       # Descarga y verificación del binario para el build
└── README.md
```

## 8. Fases de implementación

### Fase 0 — Preparación (0,5–1 día)
- Confirmar decisiones de alcance y stack.
- Crear estructura del proyecto y configuración de Tauri.
- Instalar toolchain de desarrollo (Rust, Tauri CLI, WebView2 ya presente).
- Definir tokens de diseño (colores, tipografía, radios, espaciado).
- Crear el script de descarga/verificación de OpenCode.

**Entregable:** proyecto compila en blanco y abre una ventana.

### Fase 1 — Shell de la aplicación y proyectos (3–5 días)
- Layout principal, navegación lateral y tema claro/oscuro.
- Onboarding inicial.
- CRUD de proyectos con persistencia local.
- Ajustes básicos y detección de OpenCode.
- Estados vacíos y manejo de errores.

**Entregable:** se pueden agregar proyectos y navegar la app sin terminal todavía.

### Fase 2 — Terminal y lanzamiento de OpenCode (4–6 días)
- Backend ConPTY: spawn, lectura, escritura, resize y cierre.
- Puente de eventos Rust ↔ xterm.js.
- Pestañas, scrollback acotado, copiar/pegar y atajos.
- Lanzamiento de OpenCode en el proyecto seleccionado.
- Manejo de procesos y cierre seguro.

**Entregable:** OpenCode se ejecuta dentro de Tero en una terminal funcional.

### Fase 3 — Sesiones, tokens y costos (3–4 días)
- Lector SQLite solo lectura con detección de versión.
- Agregación de tokens/costos por sesión, día, proyecto y modelo.
- Lista de sesiones y detalle.
- Watcher con debounce para actualización en vivo.
- Gráficos livianos y estados de error.

**Entregable:** dashboard de consumo en tiempo real sin afectar a OpenCode.

### Fase 4 — Distribución y rendimiento (2–3 días)
- Incluir OpenCode en el instalador y verificar checksum.
- Instalador Tauri + WebView2 bootstrapper.
- Actualización de Tero y del binario de OpenCode.
- Pruebas en 4 GB RAM / CPU antigua.
- Optimización: arranque, memoria, listas virtualizadas, consultas paginadas.

**Entregable:** instalador que funciona en una PC Windows limpia sin Node.js ni dependencias.

### Fase 5 — Pulido y calidad (2–4 días)
- Modelos/proveedores y perfiles.
- Accesibilidad, teclado y textos en español.
- Manejo de errores, logs y diagnóstico.
- Pruebas de instalación/desinstalación y actualización.
- Documentación para el usuario.

**Entregable:** versión 1.0 candidata.

### Fase 6 — Opcional: control remoto Android
- Servidor WebSocket + REST autenticado.
- Cliente Android con terminal y dashboard.
- Protocolo documentado y pruebas de reconexión.
- Se aborda solo después de estabilizar Windows.

## 9. Requisitos no funcionales y metas

- **Instalación:** sin Node.js, Python, Rust ni administrador.
- **Arranque en frío:** < 2 s en SSD SATA y CPU de gama baja.
- **RAM en reposo:** < 150 MB con una terminal abierta (objetivo; medir y ajustar).
- **Scrollback:** máximo 5.000 líneas por terminal.
- **Actualización de métricas:** < 2 s desde que OpenCode escribe en la base.
- **Sin polling:** watcher con debounce; refresco manual opcional.
- **Tamaño del instalador:** definir tras incluir OpenCode; priorizar compresión.
- **Seguridad:** secretos con DPAPI/Credential Manager; base de OpenCode solo lectura; sin telemetría por defecto.
- **Compatibilidad:** Windows 10 1809+ y Windows 11, x64; ARM64 y x64 baseline como variantes.
- **Accesibilidad:** navegación por teclado, contraste AA, textos escalables.

## 10. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| El esquema SQLite de OpenCode cambia | Adaptador versionado, consultas tolerantes y modo “datos no disponibles” |
| El binario de OpenCode crece o cambia de formato | Script de build con URL oficial, checksum y versión fijada; actualización controlada |
| WebView2 no está presente | Incluir bootstrapper offline/online en el instalador |
| Antivirus marca el instalador o el binario incluido | Firmar el instalador cuando haya certificado; documentar el origen y checksum |
| Consumo de RAM en PCs de 4 GB | Frontend sin framework, listas virtuales, scrollback acotado, sin blur ni animaciones |
| Bloqueo de la base por WAL | Abrir en solo lectura, no escribir, reintentar con backoff |
| Claves de API expuestas | DPAPI/Credential Manager, nunca logs ni archivos planos |
| OpenCode 1 vs 2 | Detectar versión; soportar 2 y avisar claramente si es 1 |
| TUI compleja (ANSI, resize) | xterm.js + ConPTY desde la Fase 2, con pruebas de teclas y redimensionado |

## 11. Criterios de aceptación del MVP

1. En una PC Windows 10/11 limpia, sin Node.js ni herramientas de desarrollo, el instalador deja Tero funcionando.
2. El usuario puede agregar un proyecto y abrir OpenCode dentro de Tero en menos de 3 clics.
3. La terminal responde a teclado, colores, Ctrl+C, copiar/pegar y resize.
4. El dashboard muestra sesiones y tokens reales leídos de OpenCode sin modificarlo.
5. La app arranca en menos de 2 s y no supera 150 MB de RAM en reposo con una terminal.
6. Cerrar Tero no deja procesos huérfanos de OpenCode.
7. La app funciona sin conexión después de instalada (el modelo de IA puede requerir internet, pero Tero no).
8. No se pide al usuario instalar librerías, runtimes ni ejecutar comandos de terminal para instalar.

## 12. Próximo paso

Confirmar las decisiones de la sección 4 y comenzar por la Fase 0: estructura Tauri, tema visual y script de OpenCode. Después de la Fase 2 ya habrá una versión usable para probar con OpenCode real.

## 13. Estado de implementación (v0.3.0)

**Implementado:**

- Shell Tauri 2 + Rust + frontend estático, con tema sistema/claro/oscuro y toda
  la interfaz en español.
- Onboarding guiado con descarga de OpenCode, progreso, extracción y verificación.
- Detección de OpenCode administrado, instalación existente o `PATH`; descarga de
  las variantes `x64`, `x64-baseline` (sin AVX2) y `arm64`.
- Proyectos: alta con selector nativo de carpetas, edición de nombre/color/ícono,
  fijar, eliminar, búsqueda y persistencia local.
- Terminal ConPTY con xterm.js, pestañas, PowerShell o `cmd.exe`, resize,
  scrollback configurable y cierre del árbol de procesos.
- Explorador de archivos por proyecto: árbol con carga bajo demanda, vista
  previa de texto con números de línea, imágenes, detección de binarios y
  apertura en el Explorador de Windows.
- Edición de texto desde el explorador con guardado (`Ctrl+S`), conservación de
  CRLF/LF, protección frente a cambios sin guardar y apertura externa con la
  aplicación predeterminada o **Abrir con**.
- Vista previa de PDF con PDF.js (páginas y zoom), DOCX con títulos, listas y
  tablas, y CSV/TSV como tabla con detección de delimitador y codificación
  Windows-1252 de respaldo.
- Integración Git de solo lectura: rama, estado adelante/atrás, archivos
  preparados, modificados y sin seguimiento, además de diff unificado por
  archivo. Usa el Git instalado en el sistema, sin incluirlo en el instalador.
- Cuenta de GitHub con token de acceso personal, validación contra la API,
  almacenamiento cifrado con DPAPI y aviso en el panel Git cuando el repositorio
  usa GitHub y aún no hay cuenta conectada.
- Confirmación al cerrar Tero si hay terminales con procesos activos o cambios
  sin guardar.
- Lanzamiento de OpenCode con `--standalone` y reanudación de sesiones con
  `--session <id>`.
- Sesiones y consumo leídos de SQLite en solo lectura, con watcher y debounce.
- Ajustes: tema, shell, scrollback, inicio con Windows, actualización de OpenCode
  y acceso a las rutas de configuración y datos.
- Instalador NSIS por usuario, sin permisos de administrador.

**Decisiones ajustadas durante la implementación:**

- OpenCode no se incluye dentro del instalador: se descarga en el primer inicio.
  Así el instalador es pequeño y se elige la variante de CPU correcta.
- Las métricas se leen del esquema de OpenCode 2 de forma tolerante. Si el
  esquema cambia, la app muestra estados vacíos en lugar de fallar.
- El consumo en reposo observado con WebView2 en Windows 11 ronda los 300 MB
  (Tero + procesos de WebView2), por encima del objetivo inicial de 150 MB. Se
  mantiene Tauri por su arranque rápido y su instalador pequeño; reducir ese
  consumo requeriría una interfaz nativa y queda como evaluación futura.
- La copia administrada de OpenCode vive en `%LOCALAPPDATA%\TeroData`, separada
  de la carpeta de instalación. La primera versión la guardaba en
  `%LOCALAPPDATA%\Tero`; ahora se migra automáticamente.
- PDF.js se distribuye con la aplicación para que la vista previa de PDF funcione
  sin conexión. DOCX y CSV/TSV se procesan en Rust sin añadir un motor de
  ofimática.
- La conexión de GitHub usa un token de acceso personal porque el flujo OAuth de
  dispositivo requiere un client ID registrado. El token se guarda con DPAPI y
  no se expone al frontend.

**Pendiente para siguientes versiones:**

- Integrar el token de GitHub con el credential helper de Git para operaciones
  remotas desde la terminal, si se decide ampliar el alcance de autenticación.
- Operaciones Git de escritura (stage, commit, ramas) si se decide asumir el
  riesgo de modificar repositorios del usuario.
- Cachear la comprobación de versión de OpenCode para acelerar el primer arranque
  tras una instalación.
- Gestión de modelos, proveedores y claves con DPAPI/Credential Manager
  (la cuenta de GitHub ya usa DPAPI).
- Bandeja del sistema, atajos globales y perfiles avanzados.
- Firma del instalador y actualizaciones automáticas de Tero.
- Pruebas en hardware de 4 GB y virtualización de listas para miles de sesiones.
- Cliente Android.
