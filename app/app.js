const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const VIEW_META = {
  home: ["Inicio", "Tu punto de partida para crear con OpenCode."],
  projects: ["Proyectos", "Elige una carpeta y abre OpenCode en segundos."],
  workspace: ["Explorador", "Archivos y cambios Git de tus proyectos."],
  terminal: ["Terminal", "Sesiones de OpenCode y consola, en un solo lugar."],
  sessions: ["Sesiones", "Historial y consumo real de tus conversaciones."],
  usage: ["Consumo", "Tokens y costos estimados de OpenCode."],
  settings: ["Ajustes", "Personaliza Tero y administra OpenCode."],
};

const XTERM_THEME = {
  background: "#0b0b0f",
  foreground: "#e8e8ef",
  cursor: "#8ab4ff",
  cursorAccent: "#0b0b0f",
  selectionBackground: "#334155",
  black: "#1c1c22",
  red: "#ff6b6b",
  green: "#4ade80",
  yellow: "#fbbf24",
  blue: "#60a5fa",
  magenta: "#c084fc",
  cyan: "#22d3ee",
  white: "#e5e7eb",
  brightBlack: "#6b7280",
  brightRed: "#ff8a8a",
  brightGreen: "#86efac",
  brightYellow: "#fde68a",
  brightBlue: "#93c5fd",
  brightMagenta: "#d8b4fe",
  brightCyan: "#67e8f9",
  brightWhite: "#ffffff",
};

const COLORS = ["#0A84FF", "#2BB673", "#F59E0B", "#E5484D", "#8B5CF6", "#EC4899", "#14B8A6", "#6B7280"];

const state = {
  config: null,
  opencode: null,
  usage: null,
  appVersion: "0.3.0",
  paths: { configDir: "", dataDir: "", opencodeDb: null },
  github: {
    connected: false,
    login: null,
    name: null,
    avatarUrl: null,
    formOpen: false,
    busy: false,
    error: null,
  },
  sessions: [],
  sessionsLoaded: false,
  sessionsLoading: false,
  activeView: "home",
  projectSearch: "",
  sessionSearch: "",
  terminals: [],
  activeTerminal: null,
  terminalCounter: 0,
  onboarding: { open: false, step: 0, selectedPath: null, busy: false, error: null },
  download: { active: false, phase: "", percent: 0, error: null },
  projectModal: { open: false, id: null, color: COLORS[0] },
  confirm: { open: false, action: null },
  allowClose: false,
  workspace: {
    projectId: null,
    tab: "files",
    listings: {},
    expanded: new Set(),
    activeFile: null,
    preview: null,
    previewError: null,
    previewLoading: false,
    previewToken: 0,
    editing: false,
    editOriginal: "",
    editDraft: "",
    editDirty: false,
    editSaving: false,
    editError: null,
    pdfDoc: null,
    pdfPath: null,
    pdfLoading: false,
    pdfError: null,
    pdfPage: 1,
    pdfPages: 0,
    pdfZoom: 1,
    pdfToken: 0,
    pdfRenderTask: null,
    activeDiff: null,
    diff: null,
    diffError: null,
    diffLoading: false,
    diffToken: 0,
    git: null,
    gitError: null,
    gitLoading: false,
    gitToken: 0,
    lastGitAt: 0,
    epoch: 0,
  },
};

let toastTimer = null;
let workspaceEpoch = 0;
let downloadHideTimer = null;
let usageRefreshTimer = null;
let resizeTimer = null;
let pdfjsModulePromise = null;
const ptyOutputBuffer = new Map();
const ptyExitPending = new Set();

// ---------- Utilidades ----------

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function icon(name, cls = "") {
  return `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function nfmt(value) {
  return new Intl.NumberFormat("es-ES").format(Number(value) || 0);
}

function countLabel(value, one, many) {
  const n = Number(value) || 0;
  return `${nfmt(n)} ${n === 1 ? one : many}`;
}

function fmtTokens(value) {
  const n = Number(value) || 0;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1).replace(".", ",")}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(".", ",")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(".", ",")}k`;
  return nfmt(n);
}

function totalTokens(tokens) {
  if (!tokens) return 0;
  return (tokens.input || 0) + (tokens.output || 0) + (tokens.reasoning || 0) + (tokens.cacheRead || 0) + (tokens.cacheWrite || 0);
}

function fmtCost(value) {
  const n = Number(value) || 0;
  return `USD ${new Intl.NumberFormat("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`;
}

function timeAgo(ts) {
  if (!ts) return "Sin actividad";
  const diff = Math.max(0, Date.now() - Number(ts));
  const min = Math.floor(diff / 60000);
  if (min < 1) return "Hace un momento";
  if (min < 60) return `Hace ${min} min`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `Hace ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `Hace ${days} d`;
  return new Date(Number(ts)).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
}

function shortDate(ts) {
  if (!ts) return "";
  return new Date(Number(ts)).toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
}

function dateTime(ts) {
  if (!ts) return "";
  return new Date(Number(ts)).toLocaleString("es-ES", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtBytes(value) {
  const n = Number(value) || 0;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1).replace(".", ",")} KB`;
  return `${n} B`;
}

function baseName(path) {
  if (!path) return "";
  const normalized = String(path).replaceAll("\\", "/").replace(/\/+$/, "");
  return normalized.split("/").filter(Boolean).pop() || path;
}

function softColor(hex) {
  const value = String(hex || "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(value)) return "var(--accent-soft)";
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, 0.13)`;
}

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function errMessage(error) {
  if (typeof error === "string") return error;
  if (error?.message) return error.message;
  return String(error || "Ocurrió un error inesperado.");
}

function applyGithubStatus(status) {
  if (!status) return;
  const connected = !!status.connected;
  state.github.connected = connected;
  state.github.login = status.login || null;
  state.github.name = status.name || null;
  state.github.avatarUrl = status.avatarUrl || null;
  if (connected) {
    state.github.formOpen = false;
    state.github.error = null;
  }
}

async function api(command, args = {}) {
  return invoke(command, args);
}

async function call(command, args = {}) {
  try {
    return await api(command, args);
  } catch (error) {
    toast(errMessage(error), "error");
    throw error;
  }
}

function toast(message, type = "") {
  const el = $("#toast");
  if (!el) return;
  el.textContent = message;
  el.className = `toast ${type}`.trim();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), type === "error" ? 5200 : 3200);
}

function copyText(text) {
  if (!text) return;
  const fallback = () => {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(fallback);
  } else {
    fallback();
  }
  toast("Copiado.", "success");
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Buenos días";
  if (hour < 19) return "Buenas tardes";
  return "Buenas noches";
}

// ---------- Tema ----------

function resolvedTheme() {
  const theme = state.config?.theme || "system";
  if (theme === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return theme;
}

let lastWindowTheme;

function applyTheme() {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  // Mantiene la barra de título de Windows a juego con el tema elegido.
  const target = (state.config?.theme || "system") === "system" ? null : theme;
  if (lastWindowTheme !== target) {
    lastWindowTheme = target;
    try {
      window.__TAURI__?.window?.getCurrentWindow?.().setTheme?.(target)?.catch?.(() => {});
    } catch {
      // El permiso de ventana puede no estar disponible en modo navegador.
    }
  }
}

window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if ((state.config?.theme || "system") === "system") applyTheme();
});

// ---------- Arranque ----------

async function init() {
  bindEvents();
  bindTauriEvents();
  applyTheme();

  try {
    const data = await api("bootstrap");
    state.config = data.config;
    state.opencode = data.opencode;
    applyGithubStatus(data.github);
    state.usage = data.usage;
    state.sessions = data.sessions || [];
    state.sessionsLoaded = false;
    state.appVersion = data.appVersion;
    state.paths = {
      configDir: data.configDir || "",
      dataDir: data.dataDir || "",
      opencodeDb: data.opencodeDb || null,
    };
    $("#app-version").textContent = data.appVersion;
    applyTheme();
    renderAll();
    if (!state.config.onboardingDone) {
      openOnboarding(0);
    }
  } catch (error) {
    const home = $("#view-home");
    if (home && !state.config) {
      home.innerHTML = `
        <div class="empty">
          <div class="empty-art">${icon("alert")}</div>
          <h3>No se pudo iniciar Tero</h3>
          <p>${esc(errMessage(error))}</p>
          <div class="empty-actions">
            <button class="btn btn-secondary" data-action="reload-app">${icon("refresh")} Reintentar</button>
          </div>
        </div>`;
    }
    toast(`No se pudo iniciar Tero: ${errMessage(error)}`, "error");
  }
}

// ---------- Render ----------

function renderAll() {
  if (!state.config) return;
  applyTheme();
  renderSidebar();
  renderHome();
  renderProjects();
  renderSessions();
  renderUsage();
  renderSettings();
  renderWorkspace();
  renderTerminalTabs();
  if (state.onboarding.open) renderOnboarding();
  updateDownloadUI();
}

function renderSidebar() {
  const status = state.opencode;
  const dot = $("#opencode-dot");
  const text = $("#opencode-chip-text");
  const chip = $("#opencode-chip");
  if (!status) {
    dot.className = "status-dot";
    text.textContent = "Comprobando OpenCode…";
    return;
  }
  if (status.downloading) {
    dot.className = "status-dot";
    text.textContent = "Descargando OpenCode…";
    chip.title = "Descargando OpenCode";
  } else if (status.installed) {
    dot.className = "status-dot ok";
    text.textContent = status.version ? `OpenCode ${status.version}` : "OpenCode instalado";
    chip.title = status.path || "OpenCode instalado";
  } else {
    dot.className = "status-dot bad";
    text.textContent = "OpenCode no instalado";
    chip.title = "Descargar OpenCode";
  }

  const count = state.terminals.length;
  const badge = $("#terminal-badge");
  badge.textContent = String(count);
  badge.classList.toggle("hidden", count === 0);

  $$(".nav-item[data-view]").forEach((item) => {
    item.classList.toggle("active", item.dataset.view === state.activeView);
  });

  const [title, subtitle] = VIEW_META[state.activeView] || VIEW_META.home;
  $("#view-title").textContent = title;
  $("#view-subtitle").textContent = subtitle;
  $("#app-version").textContent = state.appVersion || $("#app-version").textContent;
}

function projectCard(project) {
  return `
    <article class="project-card">
      <div class="project-top">
        <div class="project-icon" style="color:${esc(project.color || "#0A84FF")};background:${softColor(project.color)}">${icon("folder")}</div>
        <div style="min-width:0;flex:1">
          <div class="project-name" title="${esc(project.name)}">${esc(project.name)}</div>
          <div class="project-path" title="${esc(project.path)}">${esc(project.path)}</div>
        </div>
        <div class="project-tools">
          <button class="project-more" data-action="open-workspace" data-project="${esc(project.id)}" title="Ver archivos y cambios" aria-label="Ver archivos y cambios">${icon("tree")}</button>
          <button class="project-more" data-action="edit-project" data-project="${esc(project.id)}" title="Editar proyecto" aria-label="Editar proyecto">${icon("more")}</button>
        </div>
      </div>
      <div class="project-meta">
        ${project.pinned ? `${icon("pin", "project-pin")}<span>Fijado</span><span class="dot">·</span>` : ""}
        <span>${esc(timeAgo(project.lastOpenedAt))}</span>
      </div>
      <div class="project-actions">
        <button class="btn btn-primary" data-action="launch-opencode" data-project="${esc(project.id)}">${icon("sparkles")} OpenCode</button>
        <button class="btn btn-secondary" data-action="open-shell" data-project="${esc(project.id)}">${icon("terminal")} Terminal</button>
      </div>
    </article>`;
}

function sortedProjects() {
  return [...(state.config?.projects || [])].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0);
  });
}

function opencodeSetupCard() {
  const status = state.opencode;
  if (!status || status.installed) return "";
  const active = state.download.active;
  const error = state.download.error;
  return `
    <div class="card card-pad" style="border-color:var(--orange);margin-bottom:18px">
      <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
        <div class="empty-art" style="margin:0;background:var(--orange-soft);color:var(--orange)">${icon("download")}</div>
        <div style="flex:1;min-width:220px">
          <h3 style="font-size:14px">Instala OpenCode para empezar</h3>
          <p class="muted" style="font-size:12px;line-height:1.5;margin-top:3px">Tero puede descargar el binario oficial por ti. No necesitas Node.js ni instalar nada más.</p>
          ${active ? `<div style="margin-top:10px" class="progress"><div class="progress-fill" style="width:${state.download.percent}%"></div></div>` : ""}
          ${error ? `<p style="color:var(--red);font-size:11px;margin-top:7px">${esc(error)}</p>` : ""}
        </div>
        <button class="btn btn-primary" data-action="download-opencode" ${active ? "disabled" : ""}>${icon("download")} ${active ? "Descargando…" : "Descargar OpenCode"}</button>
      </div>
    </div>`;
}

function renderHome() {
  const projects = sortedProjects();
  const pinned = projects.filter((p) => p.pinned);
  const quick = [...pinned, ...projects.filter((p) => !p.pinned)].slice(0, 4);
  const usage = state.usage;
  const recent = state.sessions.slice(0, 5);
  const last = projects[0];

  const hero = `
    <div class="hero">
      <div class="hero-copy">
        <p class="eyebrow">${esc(greeting())}</p>
        <h2>${projects.length ? "Tu próximo proyecto empieza aquí." : "OpenCode, sin complicaciones."}</h2>
        <p>${projects.length
          ? "Abre una carpeta, lanza OpenCode y administra tus sesiones y tokens desde un solo lugar."
          : "Tero reúne lo necesario para que uses OpenCode en Windows sin instalar Node.js ni tocar la terminal a mano."}</p>
        <div class="hero-actions">
          ${last
            ? `<button class="btn btn-primary" data-action="launch-opencode" data-project="${esc(last.id)}">${icon("sparkles")} Abrir ${esc(last.name)}</button>`
            : `<button class="btn btn-primary" data-action="add-project">${icon("plus")} Elegir mi primer proyecto</button>`}
          <button class="btn btn-secondary" data-action="goto-projects">Ver proyectos ${icon("arrow-right")}</button>
        </div>
      </div>
      <div class="hero-visual">
        <div class="hero-terminal">
          <div class="hero-terminal-bar"><i></i><i></i><i></i></div>
          <div class="hero-terminal-body">
            <div><span class="dim">C:\proyecto&gt;</span> <span class="cmd">opencode</span></div>
            <div class="ok">✓ proyecto listo</div>
            <div><span class="dim">modelo:</span> opencode/gratis</div>
            <div><span class="dim">tokens:</span> 12,4k hoy</div>
            <div><span class="dim">estado:</span> <span class="ok">activo</span></div>
          </div>
        </div>
      </div>
    </div>`;

  const totalSessions = usage?.available ? nfmt(usage.allTime?.sessions || 0) : "—";
  const stats = `
    <div class="grid grid-4 section">
      <div class="stat">
        <div class="stat-label">${icon("chart")} Tokens hoy</div>
        <div class="stat-value">${usage?.available ? fmtTokens(totalTokens(usage.today?.tokens)) : "—"}</div>
        <div class="stat-foot">${usage?.available ? countLabel(usage.today?.sessions || 0, "sesión", "sesiones") : "Sin datos todavía"}</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon("sparkles")} Costo hoy</div>
        <div class="stat-value">${usage?.available ? fmtCost(usage.today?.cost) : "—"}</div>
        <div class="stat-foot">Estimado por OpenCode</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon("history")} Sesiones</div>
        <div class="stat-value">${totalSessions}</div>
        <div class="stat-foot">Historial total</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon("folder")} Proyectos</div>
        <div class="stat-value">${projects.length}</div>
        <div class="stat-foot">${projects.length ? "Listos para abrir" : "Agrega tu primera carpeta"}</div>
      </div>
    </div>`;

  const quickSection = quick.length
    ? `<section class="section">
        <div class="section-head">
          <div><h2>Acceso rápido</h2><p>Tus proyectos más recientes y fijados.</p></div>
          <button class="btn btn-quiet btn-sm" data-action="goto-projects">Ver todos ${icon("arrow-right")}</button>
        </div>
        <div class="project-grid">${quick.map(projectCard).join("")}</div>
      </section>`
    : `<section class="section">
        <div class="empty">
          <div class="empty-art">${icon("folder")}</div>
          <h3>Agrega tu primer proyecto</h3>
          <p>Elige una carpeta de tu PC. Tero recordará la ruta y abrirá OpenCode ahí cada vez que lo necesites.</p>
          <div class="empty-actions">
            <button class="btn btn-primary" data-action="add-project">${icon("plus")} Elegir carpeta</button>
            ${state.opencode?.installed ? "" : `<button class="btn btn-secondary" data-action="download-opencode">${icon("download")} Descargar OpenCode</button>`}
          </div>
        </div>
      </section>`;

  const recentSection = recent.length
    ? `<section class="section">
        <div class="section-head">
          <div><h2>Últimas sesiones</h2><p>Continúa donde lo dejaste.</p></div>
          <button class="btn btn-quiet btn-sm" data-action="goto-sessions">Ver historial ${icon("arrow-right")}</button>
        </div>
        <div class="card card-pad">
          <div class="list">
            ${recent.map((session) => `
              <div class="list-row">
                <div class="list-icon">${icon("sparkles")}</div>
                <div class="list-main">
                  <div class="list-title">${esc(session.title || "Sesión sin título")}</div>
                  <div class="list-sub">${esc(session.projectName)} · ${esc(session.model || "Modelo desconocido")} · ${esc(timeAgo(session.updatedAt))}</div>
                </div>
                <div class="list-side">
                  <div class="metric"><strong>${fmtTokens(totalTokens(session.tokens))}</strong><span>tokens</span></div>
                  <button class="btn btn-secondary btn-sm" data-action="resume-session" data-id="${esc(session.id)}" data-dir="${esc(session.directory)}" data-title="${esc(session.projectName)}">${icon("play")} Reanudar</button>
                </div>
              </div>`).join("")}
          </div>
        </div>
      </section>`
    : "";

  $("#view-home").innerHTML = `
    ${hero}
    ${opencodeSetupCard()}
    ${stats}
    ${quickSection}
    ${recentSection}`;
}

function renderProjects() {
  const all = sortedProjects();
  const query = state.projectSearch.trim().toLowerCase();
  const projects = query
    ? all.filter((p) => p.name.toLowerCase().includes(query) || p.path.toLowerCase().includes(query))
    : all;

  const content = projects.length
    ? `<div class="project-grid">${projects.map(projectCard).join("")}</div>`
    : `<div class="empty">
        <div class="empty-art">${icon("folder")}</div>
        <h3>${query ? "No hay proyectos que coincidan" : "Todavía no hay proyectos"}</h3>
        <p>${query ? "Prueba con otro nombre o ruta." : "Agrega una carpeta de trabajo y Tero la tendrá lista para abrir OpenCode."}</p>
        ${query ? "" : `<div class="empty-actions"><button class="btn btn-primary" data-action="add-project">${icon("plus")} Elegir carpeta</button></div>`}
      </div>`;

  const hadFocus = document.activeElement?.id === "project-search";
  $("#view-projects").innerHTML = `
    <div class="sessions-toolbar">
      <div class="search">
        ${icon("search")}
        <input class="input" id="project-search" placeholder="Buscar proyecto…" value="${esc(state.projectSearch)}" autocomplete="off" />
      </div>
      <span class="muted" style="font-size:11.5px">${projects.length} de ${all.length} proyectos</span>
    </div>
    ${content}`;

  const input = $("#project-search");
  if (input && hadFocus) {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

function renderSessions() {
  const all = state.sessions;
  const query = state.sessionSearch.trim().toLowerCase();
  const sessions = query
    ? all.filter((s) =>
        (s.title || "").toLowerCase().includes(query) ||
        (s.projectName || "").toLowerCase().includes(query) ||
        (s.directory || "").toLowerCase().includes(query) ||
        (s.model || "").toLowerCase().includes(query))
    : all;

  const body = !state.sessionsLoaded && state.sessionsLoading
    ? `<div class="empty"><div class="empty-art">${icon("history")}</div><h3>Cargando sesiones…</h3></div>`
    : sessions.length
      ? `<div class="session-card">${sessions.map((session) => `
          <div class="session-row">
            <div class="list-icon">${icon("sparkles")}</div>
            <div class="session-main">
              <div class="session-title">${esc(session.title || "Sesión sin título")}</div>
              <div class="session-sub">
                <span>${esc(session.projectName)}</span><span class="dot"></span>
                <span>${esc(session.model || "Modelo desconocido")}</span><span class="dot"></span>
                <span>${esc(timeAgo(session.updatedAt))}</span>
                <span class="dot"></span>
                <span class="path" title="${esc(session.directory)}">${esc(session.directory)}</span>
              </div>
            </div>
            <div class="session-metrics">
              <div class="metric"><strong>${fmtTokens(totalTokens(session.tokens))}</strong><span>tokens</span></div>
              <div class="metric"><strong>${fmtCost(session.cost)}</strong><span>costo</span></div>
              <div class="metric"><strong>${esc(shortDate(session.updatedAt))}</strong><span>fecha</span></div>
            </div>
            <div class="session-actions">
              <button class="btn btn-secondary btn-sm" data-action="resume-session" data-id="${esc(session.id)}" data-dir="${esc(session.directory)}" data-title="${esc(session.projectName)}">${icon("play")} Reanudar</button>
            </div>
          </div>`).join("")}</div>`
      : `<div class="empty">
          <div class="empty-art">${icon("history")}</div>
          <h3>${query ? "No hay sesiones que coincidan" : "Aún no hay sesiones"}</h3>
          <p>${query ? "Prueba con otro texto." : "Cuando uses OpenCode, sus sesiones y su consumo aparecerán aquí automáticamente."}</p>
          ${query ? "" : `<div class="empty-actions"><button class="btn btn-primary" data-action="goto-projects">${icon("folder")} Abrir un proyecto</button></div>`}
        </div>`;

  const hadFocus = document.activeElement?.id === "session-search";
  $("#view-sessions").innerHTML = `
    <div class="sessions-toolbar">
      <div class="search">
        ${icon("search")}
        <input class="input" id="session-search" placeholder="Buscar por título, proyecto o modelo…" value="${esc(state.sessionSearch)}" autocomplete="off" />
      </div>
      <button class="icon-button" data-action="reload-sessions" title="Recargar sesiones">${icon("refresh")}</button>
      <span class="muted" style="font-size:11.5px">${countLabel(sessions.length, "sesión", "sesiones")}</span>
    </div>
    ${body}`;

  const input = $("#session-search");
  if (input && hadFocus) {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
}

function usageCard(label, totals, hint) {
  return `
    <div class="stat">
      <div class="stat-label">${icon("chart")} ${label}</div>
      <div class="stat-value">${fmtTokens(totalTokens(totals?.tokens))}</div>
      <div class="stat-foot">${fmtCost(totals?.cost || 0)} · ${countLabel(totals?.sessions || 0, "sesión", "sesiones")}${hint ? ` · ${hint}` : ""}</div>
    </div>`;
}

function renderUsage() {
  const usage = state.usage;
  if (!usage || !usage.available) {
    $("#view-usage").innerHTML = `
      <div class="empty">
        <div class="empty-art">${icon("chart")}</div>
        <h3>El consumo aparecerá aquí</h3>
        <p>${esc(usage?.error || "Ejecuta una sesión de OpenCode para empezar a medir tokens y costos.")}</p>
        <div class="empty-actions">
          <button class="btn btn-secondary" data-action="refresh">${icon("refresh")} Actualizar</button>
          <button class="btn btn-primary" data-action="goto-projects">${icon("folder")} Abrir un proyecto</button>
        </div>
      </div>`;
    return;
  }

  const daily = (usage.daily || []).slice(-14);
  const max = Math.max(1, ...daily.map((d) => totalTokens(d.tokens)));
  const chart = daily.map((day, index) => {
    const total = totalTokens(day.tokens);
    const height = total > 0 ? Math.max(3, Math.round((total / max) * 100)) : 2;
    const label = index % 2 === 0 || index === daily.length - 1 ? day.date.slice(8) : "";
    return `<div class="chart-col" title="${esc(day.date)}: ${fmtTokens(total)} tokens · ${fmtCost(day.cost)}">
      <div class="chart-bar" style="height:${height}%"></div>
      <span class="chart-label">${esc(label)}</span>
    </div>`;
  }).join("");

  const allTotal = Math.max(1, totalTokens(usage.allTime?.tokens));
  const projectBars = (usage.byProject || []).map((project, index) => {
    const share = Math.round((totalTokens(project.tokens) / allTotal) * 100);
    return `<div class="breakdown-row">
      <div class="breakdown-top"><strong>${esc(project.name)}</strong><span>${fmtTokens(totalTokens(project.tokens))} · ${share}%</span></div>
      <div class="breakdown-bar"><div class="breakdown-fill ${index % 3 === 1 ? "green" : index % 3 === 2 ? "purple" : ""}" style="width:${Math.max(2, share)}%"></div></div>
    </div>`;
  }).join("") || `<p class="muted" style="font-size:12px">Sin proyectos con consumo.</p>`;

  const modelBars = (usage.byModel || []).map((model, index) => {
    const share = Math.round((totalTokens(model.tokens) / allTotal) * 100);
    return `<div class="breakdown-row">
      <div class="breakdown-top"><strong>${esc(model.model)}${model.provider ? ` <span class="muted" style="font-weight:500">· ${esc(model.provider)}</span>` : ""}</strong><span>${fmtTokens(totalTokens(model.tokens))}</span></div>
      <div class="breakdown-bar"><div class="breakdown-fill ${index % 3 === 1 ? "orange" : index % 3 === 2 ? "purple" : "green"}" style="width:${Math.max(2, share)}%"></div></div>
    </div>`;
  }).join("") || `<p class="muted" style="font-size:12px">Sin modelos con consumo.</p>`;

  $("#view-usage").innerHTML = `
    <div class="grid grid-4 section">
      ${usageCard("Hoy", usage.today)}
      ${usageCard("Últimos 7 días", usage.last7)}
      ${usageCard("Últimos 30 días", usage.last30)}
      ${usageCard("Total histórico", usage.allTime)}
    </div>
    <div class="grid grid-2 section">
      <div class="card card-pad">
        <div class="card-head"><div><h3>Consumo diario</h3><p>Últimos 14 días · tokens totales</p></div><span class="badge accent">${fmtTokens(totalTokens(usage.last30?.tokens))} en 30 días</span></div>
        <div class="chart-wrap">
          <div class="chart">${chart}</div>
          <div class="chart-legend"><span>${esc(daily[0]?.date || "")}</span><span>${esc(daily[daily.length - 1]?.date || "")}</span></div>
        </div>
      </div>
      <div class="card card-pad">
        <div class="card-head"><div><h3>Por proyecto</h3><p>Distribución del consumo total</p></div></div>
        <div class="breakdown">${projectBars}</div>
      </div>
    </div>
    <div class="grid grid-2 section">
      <div class="card card-pad">
        <div class="card-head"><div><h3>Por modelo</h3><p>Modelos usados en tus sesiones</p></div></div>
        <div class="breakdown">${modelBars}</div>
      </div>
      <div class="card card-pad">
        <div class="card-head"><div><h3>Resumen</h3><p>Datos leídos desde OpenCode</p></div></div>
        <div class="kv">
          <div class="kv-row"><span>Tokens de entrada</span><span>${nfmt(usage.allTime?.tokens?.input || 0)}</span></div>
          <div class="kv-row"><span>Tokens de salida</span><span>${nfmt(usage.allTime?.tokens?.output || 0)}</span></div>
          <div class="kv-row"><span>Razonamiento</span><span>${nfmt(usage.allTime?.tokens?.reasoning || 0)}</span></div>
          <div class="kv-row"><span>Caché leída</span><span>${nfmt(usage.allTime?.tokens?.cacheRead || 0)}</span></div>
          <div class="kv-row"><span>Caché escrita</span><span>${nfmt(usage.allTime?.tokens?.cacheWrite || 0)}</span></div>
          <div class="kv-row"><span>Costo total</span><span>${fmtCost(usage.allTime?.cost || 0)}</span></div>
        </div>
      </div>
    </div>`;
}

function opencodeStatusCard() {
  const status = state.opencode;
  if (!status) return "";
  const active = state.download.active;
  const error = state.download.error;
  const dot = status.downloading || active ? "" : status.installed ? "ok" : "bad";
  return `
    <div class="card card-pad settings-card">
      <div class="card-head">
        <div><h3>OpenCode</h3><p>El motor que usa Tero para programar contigo.</p></div>
        <span class="status-dot ${dot}"></span>
      </div>
      <div class="kv">
        <div class="kv-row"><span>Estado</span><span>${status.downloading || active ? "Descargando…" : status.installed ? "Instalado" : "No instalado"}</span></div>
        <div class="kv-row"><span>Versión</span><span>${esc(status.version || "—")}</span></div>
        <div class="kv-row"><span>Origen</span><span>${esc(status.source || "—")}</span></div>
        <div class="kv-row"><span>Ruta</span><span title="${esc(status.path || "")}">${esc(status.path || "—")}</span></div>
      </div>
      ${active ? `<div style="margin-top:14px"><div class="progress"><div class="progress-fill" style="width:${state.download.percent}%"></div></div><p class="field-hint" style="margin-top:6px">${esc(state.download.phase)} · ${state.download.percent}%</p></div>` : ""}
      ${error ? `<p style="color:var(--red);font-size:11px;margin-top:10px;line-height:1.45">${esc(error)}</p>` : ""}
      <div class="settings-actions">
        <button class="btn btn-primary btn-sm" data-action="download-opencode" ${active ? "disabled" : ""}>${icon("download")} ${status.installed ? "Actualizar OpenCode" : "Descargar OpenCode"}</button>
        <button class="btn btn-secondary btn-sm" data-action="open-opencode-folder">${icon("folder")} Abrir carpeta</button>
      </div>
    </div>`;
}

function githubCard() {
  const gh = state.github;
  const dot = gh.connected ? "ok" : "";
  return `
    <div class="card card-pad settings-card">
      <div class="card-head">
        <div><h3>Cuenta de GitHub</h3><p>Autentica Git y repositorios privados.</p></div>
        <span class="status-dot ${dot}"></span>
      </div>
      ${gh.connected ? `
        <div class="github-account">
          ${gh.avatarUrl
            ? `<img class="github-avatar" src="${esc(gh.avatarUrl)}" alt="" referrerpolicy="no-referrer" />`
            : `<div class="github-avatar placeholder">${icon("github")}</div>`}
          <div class="github-main">
            <strong>@${esc(gh.login || "conectado")}</strong>
            <span>${esc(gh.name || "Cuenta conectada")}</span>
          </div>
          <span class="badge badge-ok">${icon("check")} Conectado</span>
        </div>
        <p class="field-hint" style="margin-top:10px">El token se guarda cifrado con Windows en tu equipo. Tero no lo comparte con OpenCode.</p>
        ${gh.error ? `<p class="field-error">${esc(gh.error)}</p>` : ""}
        <div class="settings-actions">
          <button class="btn btn-secondary btn-sm" data-action="github-refresh" ${gh.busy ? "disabled" : ""}>${icon("refresh")} Comprobar conexión</button>
          <button class="btn btn-danger btn-sm" data-action="github-disconnect" ${gh.busy ? "disabled" : ""}>${icon("trash")} Desconectar</button>
        </div>
      ` : gh.formOpen ? `
        <div class="github-login">
          <div class="field">
            <label for="github-token">Token de acceso personal</label>
            <input class="input" id="github-token" type="password" placeholder="ghp_… o github_pat_…" autocomplete="off" spellcheck="false" ${gh.busy ? "disabled" : ""} />
            <p class="field-hint">Crea un token clásico con el permiso <code>repo</code>, o uno fine-grained con acceso a tus repositorios. Se guardará cifrado en este equipo.</p>
          </div>
          ${gh.error ? `<p class="field-error">${esc(gh.error)}</p>` : ""}
          <div class="settings-actions">
            <button class="btn btn-primary btn-sm" data-action="github-connect" ${gh.busy ? "disabled" : ""}>${gh.busy ? "Conectando…" : `${icon("github")} Conectar cuenta`}</button>
            <button class="btn btn-secondary btn-sm" data-action="github-token-help" ${gh.busy ? "disabled" : ""}>${icon("external")} Crear token</button>
            <button class="btn btn-quiet btn-sm" data-action="github-cancel" ${gh.busy ? "disabled" : ""}>Cancelar</button>
          </div>
        </div>
      ` : `
        <p class="field-hint" style="margin-top:2px">Conecta tu cuenta para autenticar operaciones Git y acceder a repositorios privados desde Tero.</p>
        ${gh.error ? `<p class="field-error">${esc(gh.error)}</p>` : ""}
        <div class="settings-actions">
          <button class="btn btn-primary btn-sm" data-action="github-login">${icon("github")} Conectar GitHub</button>
        </div>
      `}
    </div>`;
}

function renderSettings() {
  const config = state.config;
  const theme = config.theme || "system";
  const status = state.opencode || {};
  $("#view-settings").innerHTML = `
    <div class="settings-grid">
      <div>
        <div class="card card-pad settings-card">
          <div class="card-head"><div><h3>Apariencia</h3><p>Diseño limpio, sin distracciones.</p></div></div>
          <div class="setting-row">
            <div class="setting-info"><strong>Tema</strong><span>Se adapta al sistema o elige uno fijo.</span></div>
            <div class="segmented">
              <button data-action="set-theme" data-theme="system" class="${theme === "system" ? "active" : ""}">${icon("monitor")} Sistema</button>
              <button data-action="set-theme" data-theme="light" class="${theme === "light" ? "active" : ""}">${icon("sun")} Claro</button>
              <button data-action="set-theme" data-theme="dark" class="${theme === "dark" ? "active" : ""}">${icon("moon")} Oscuro</button>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-info"><strong>Idioma</strong><span>Interfaz en español.</span></div>
            <span class="badge">Español</span>
          </div>
        </div>

        <div class="card card-pad settings-card">
          <div class="card-head"><div><h3>Terminal</h3><p>Comportamiento de la consola integrada.</p></div></div>
          <div class="setting-row">
            <div class="setting-info"><strong>Shell por defecto</strong><span>Se usa para terminales nuevas.</span></div>
            <select class="select" id="setting-shell" style="width:160px">
              <option value="powershell" ${config.defaultShell !== "cmd" ? "selected" : ""}>PowerShell</option>
              <option value="cmd" ${config.defaultShell === "cmd" ? "selected" : ""}>CMD</option>
            </select>
          </div>
          <div class="setting-row">
            <div class="setting-info"><strong>Scrollback</strong><span>Líneas que conserva cada terminal.</span></div>
            <input class="input" id="setting-scrollback" type="number" min="500" max="20000" step="500" value="${config.scrollback}" style="width:110px" />
          </div>
        </div>

        <div class="card card-pad settings-card">
          <div class="card-head"><div><h3>Inicio</h3><p>Haz que Tero esté siempre a mano.</p></div></div>
          <div class="setting-row">
            <div class="setting-info"><strong>Iniciar con Windows</strong><span>Abre Tero al iniciar sesión.</span></div>
            <label class="switch">
              <input type="checkbox" id="setting-autostart" ${config.startWithWindows ? "checked" : ""} />
              <span></span>
            </label>
          </div>
          <div class="setting-row">
            <div class="setting-info"><strong>Asistente inicial</strong><span>Vuelve a ver la guía de bienvenida.</span></div>
            <button class="btn btn-secondary btn-sm" data-action="restart-onboarding">${icon("sparkles")} Ver guía</button>
          </div>
        </div>
      </div>

      <div>
        ${githubCard()}
        ${opencodeStatusCard()}
        <div class="card card-pad settings-card">
          <div class="card-head"><div><h3>Datos</h3><p>Todo se guarda en tu equipo.</p></div></div>
          <div class="kv">
            <div class="kv-row"><span>Configuración de Tero</span><span title="${esc(state.paths.configDir)}">${esc(state.paths.configDir || "—")}</span></div>
            <div class="kv-row"><span>Datos de Tero</span><span title="${esc(state.paths.dataDir)}">${esc(state.paths.dataDir || "—")}</span></div>
            <div class="kv-row"><span>Base de OpenCode</span><span title="${esc(state.paths.opencodeDb || "")}">${esc(state.paths.opencodeDb || "—")}</span></div>
          </div>
          <div class="settings-actions">
            <button class="btn btn-secondary btn-sm" data-action="open-config-dir" data-path="${esc(state.paths.configDir)}">${icon("folder")} Configuración</button>
            <button class="btn btn-secondary btn-sm" data-action="open-data-dir" data-path="${esc(state.paths.dataDir)}">${icon("folder")} Datos</button>
          </div>
        </div>
        <div class="card card-pad settings-card">
          <div class="card-head"><div><h3>Acerca de Tero</h3><p>Rápido, local y hecho para Windows.</p></div></div>
          <div class="kv">
            <div class="kv-row"><span>Versión</span><span>${esc(state.appVersion || "0.3.0")}</span></div>
            <div class="kv-row"><span>OpenCode</span><span>${status.installed ? esc(status.version || "Instalado") : "No instalado"}</span></div>
            <div class="kv-row"><span>Privacidad</span><span>Sin telemetría</span></div>
          </div>
          <p class="field-hint" style="margin-top:12px">Tero no modifica tu base de OpenCode: solo lee sesiones y consumo. Los datos del modelo se envían únicamente al proveedor que configures en OpenCode.</p>
        </div>
      </div>
    </div>`;
}

// ---------- Onboarding ----------

function openOnboarding(step = 0) {
  state.onboarding.open = true;
  state.onboarding.step = step;
  state.onboarding.error = null;
  $("#onboarding").classList.remove("hidden");
  renderOnboarding();
}

function closeOnboarding() {
  state.onboarding.open = false;
  $("#onboarding").classList.add("hidden");
}

function renderOnboarding() {
  if (!state.onboarding.open) return;
  const step = state.onboarding.step;
  const status = state.opencode || {};
  const steps = $("#onboarding-steps");
  const back = $("#onboarding-back");
  const next = $("#onboarding-next");
  const body = $("#onboarding-body");

  steps.innerHTML = [0, 1, 2, 3].map((i) => `<i class="${i === step ? "active" : ""}"></i>`).join("");
  back.style.visibility = step === 0 ? "hidden" : "visible";
  next.disabled = false;

  if (step === 0) {
    body.innerHTML = `
      <p class="onboarding-lead">Tero es el lanzador de OpenCode para Windows. Todo lo que necesitas, en una interfaz simple.</p>
      <div class="onboarding-feature">
        <div class="feature-icon">${icon("download")}</div>
        <div><strong>Sin instalar Node.js</strong><span>Tero descarga el binario oficial de OpenCode y lo mantiene listo.</span></div>
      </div>
      <div class="onboarding-feature">
        <div class="feature-icon">${icon("folder")}</div>
        <div><strong>Tus proyectos, ordenados</strong><span>Agrega carpetas una vez y abre OpenCode con un clic.</span></div>
      </div>
      <div class="onboarding-feature">
        <div class="feature-icon">${icon("chart")}</div>
        <div><strong>Tokens y costos claros</strong><span>Mira cuánto consumiste por sesión, proyecto y modelo.</span></div>
      </div>
      <div class="onboarding-feature">
        <div class="feature-icon">${icon("terminal")}</div>
        <div><strong>Terminal integrada</strong><span>ConPTY real, colores, atajos y pestañas. Como una consola nativa.</span></div>
      </div>`;
    next.textContent = "Comenzar";
  } else if (step === 1) {
    const active = state.download.active;
    const error = state.download.error;
    body.innerHTML = `
      <p class="onboarding-lead">OpenCode es el agente de programación. Tero puede descargar su binario oficial por ti. No necesitas Node.js, npm ni configurar rutas.</p>
      <div class="check-row">
        <div class="check-dot ${status.installed ? "ok" : "bad"}">${icon(status.installed ? "check" : "download")}</div>
        <div><strong>${status.installed ? "OpenCode detectado" : "OpenCode todavía no está instalado"}</strong><span>${status.installed ? `${esc(status.version || "Versión lista")} · ${esc(status.path || "")}` : "Se descargará el binario nativo para tu PC."}</span></div>
      </div>
      ${!status.installed ? `
        <div class="card card-pad" style="margin-top:6px;background:var(--surface-2);box-shadow:none">
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            <div class="empty-art" style="margin:0;background:var(--accent-soft);color:var(--accent);width:44px;height:44px;border-radius:12px">${icon("download")}</div>
            <div style="flex:1;min-width:180px"><strong style="font-size:12.5px">Descarga oficial</strong><p class="muted" style="font-size:11px;margin-top:2px">Desde opencode.ai. Se guarda dentro de Tero.</p></div>
            <button class="btn btn-primary btn-sm" data-action="onboarding-download" ${active ? "disabled" : ""}>${active ? "Descargando…" : "Descargar OpenCode"}</button>
          </div>
          ${active ? `<div style="margin-top:12px"><div class="progress"><div class="progress-fill" id="onboarding-download-bar" style="width:${state.download.percent}%"></div></div><p class="field-hint" id="onboarding-download-phase" style="margin-top:6px">${esc(state.download.phase)} · ${state.download.percent}%</p></div>` : ""}
          ${error ? `<p style="color:var(--red);font-size:11px;margin-top:9px;line-height:1.45">${esc(error)}</p>` : ""}
        </div>` : ""}
      <p class="field-hint" style="margin-top:14px">Si ya usas OpenCode, Tero detecta tu instalación existente. También puedes saltar este paso y descargarlo después desde Ajustes.</p>`;
    next.textContent = active ? "Descargando…" : status.installed ? "Continuar" : "Saltar por ahora";
    next.disabled = active;
  } else if (step === 2) {
    const selected = state.onboarding.selectedPath;
    body.innerHTML = `
      <p class="onboarding-lead">Elige la carpeta de un proyecto. Tero recordará la ruta y abrirá OpenCode exactamente ahí.</p>
      <div class="card card-pad" style="background:var(--surface-2);box-shadow:none">
        <div style="display:flex;align-items:center;gap:12px">
          <div class="empty-art" style="margin:0;width:44px;height:44px;border-radius:12px">${icon("folder")}</div>
          <div style="min-width:0;flex:1">
            <strong style="font-size:12.5px">${selected ? esc(baseName(selected)) : "Ninguna carpeta seleccionada"}</strong>
            <p class="muted" style="font-size:10.8px;margin-top:3px;word-break:break-all">${selected ? esc(selected) : "Puedes agregar más proyectos después."}</p>
          </div>
          <button class="btn btn-secondary btn-sm" data-action="onboarding-pick">${icon("folder")} ${selected ? "Cambiar" : "Elegir carpeta"}</button>
        </div>
      </div>
      <p class="field-hint" style="margin-top:14px">Consejo: elige la carpeta raíz de un proyecto o repositorio. OpenCode podrá leer y editar los archivos de esa carpeta.</p>`;
    next.textContent = "Continuar";
  } else {
    const projectCount = state.config?.projects?.length || 0;
    body.innerHTML = `
      <p class="onboarding-lead">Todo listo. Tero queda configurado para lanzar OpenCode sin pedirte nada más.</p>
      <div class="check-row">
        <div class="check-dot ${status.installed ? "ok" : "bad"}">${icon(status.installed ? "check" : "alert")}</div>
        <div><strong>${status.installed ? "OpenCode listo" : "OpenCode pendiente"}</strong><span>${status.installed ? esc(status.version || "Instalado") : "Puedes descargarlo desde Ajustes en cualquier momento."}</span></div>
      </div>
      <div class="check-row">
        <div class="check-dot ${projectCount ? "ok" : "bad"}">${icon(projectCount ? "check" : "alert")}</div>
        <div><strong>${projectCount ? `${projectCount} proyecto${projectCount === 1 ? "" : "s"} configurado${projectCount === 1 ? "" : "s"}` : "Sin proyectos todavía"}</strong><span>${projectCount ? "Ya puedes abrir OpenCode desde Inicio o Proyectos." : "Agrega una carpeta cuando quieras desde el botón Nuevo proyecto."}</span></div>
      </div>
      <div class="card card-pad" style="margin-top:16px;background:var(--surface-2);box-shadow:none">
        <strong style="font-size:12.5px">Primer consejo</strong>
        <p class="field-hint" style="margin-top:5px">Dentro de OpenCode, escribe <code style="font-family:var(--mono)">/connect</code> para conectar tu proveedor de IA y elegir un modelo. Tero detectará el consumo automáticamente.</p>
      </div>`;
    next.textContent = "Entrar a Tero";
  }
}

async function onboardingNext() {
  const step = state.onboarding.step;
  if (step === 0) {
    state.onboarding.step = 1;
    renderOnboarding();
    return;
  }
  if (step === 1) {
    if (state.download.active) return;
    if (!state.opencode?.installed) {
      state.onboarding.step = 2;
      renderOnboarding();
      return;
    }
    state.onboarding.step = 2;
    renderOnboarding();
    return;
  }
  if (step === 2) {
    state.onboarding.step = 3;
    renderOnboarding();
    return;
  }
  await finishOnboarding();
}

async function finishOnboarding() {
  try {
    const config = await api("settings_update", { patch: { onboardingDone: true } });
    state.config = config;
  } catch {
    state.config = { ...state.config, onboardingDone: true };
  }
  closeOnboarding();
  renderAll();
  toast("Bienvenido a Tero.", "success");
}

async function skipOnboarding() {
  try {
    const config = await api("settings_update", { patch: { onboardingDone: true } });
    state.config = config;
  } catch {
    state.config = { ...state.config, onboardingDone: true };
  }
  closeOnboarding();
  renderAll();
}

async function onboardingPickProject() {
  try {
    const path = await api("project_pick_folder");
    if (!path) return;
    const config = await api("project_add", { path });
    state.config = config;
    state.onboarding.selectedPath = path;
    renderOnboarding();
    renderAll();
    toast("Proyecto agregado.", "success");
  } catch (error) {
    state.onboarding.error = errMessage(error);
    renderOnboarding();
  }
}

// ---------- Proyectos ----------

async function addProject() {
  try {
    const path = await api("project_pick_folder");
    if (!path) return;
    const config = await api("project_add", { path });
    state.config = config;
    renderAll();
    if (state.activeView === "workspace") enterWorkspace();
    toast("Proyecto agregado.", "success");
  } catch (error) {
    toast(errMessage(error), "error");
  }
}

function openProjectModal(id) {
  const project = state.config?.projects?.find((p) => p.id === id);
  if (!project) return;
  state.projectModal = { open: true, id, color: project.color || COLORS[0] };
  const body = $("#project-modal-body");
  body.innerHTML = `
    <div class="field">
      <label for="pm-name">Nombre</label>
      <input class="input" id="pm-name" value="${esc(project.name)}" maxlength="80" />
    </div>
    <div class="field">
      <label>Ruta</label>
      <div class="code-line" title="${esc(project.path)}">${esc(project.path)}</div>
    </div>
    <div class="field">
      <label>Color</label>
      <div class="color-row">
        ${COLORS.map((color) => `<button class="color-dot ${color === state.projectModal.color ? "selected" : ""}" style="--c:${color}" data-action="pm-color" data-color="${color}" aria-label="Color ${color}"></button>`).join("")}
      </div>
    </div>
    <div class="field">
      <label for="pm-shell">Shell</label>
      <select class="select" id="pm-shell">
        <option value="" ${!project.shell ? "selected" : ""}>Usar el predeterminado</option>
        <option value="powershell" ${project.shell === "powershell" ? "selected" : ""}>PowerShell</option>
        <option value="cmd" ${project.shell === "cmd" ? "selected" : ""}>CMD</option>
      </select>
    </div>
    <div class="setting-row" style="padding-bottom:0;border:0">
      <div class="setting-info"><strong>Fijar en Inicio</strong><span>Aparece primero en el acceso rápido.</span></div>
      <label class="switch"><input type="checkbox" id="pm-pinned" ${project.pinned ? "checked" : ""} /><span></span></label>
    </div>
    <div class="settings-actions" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border)">
      <button class="btn btn-secondary btn-sm" data-action="pm-open-folder" data-path="${esc(project.path)}">${icon("external")} Abrir carpeta</button>
      <button class="btn btn-danger btn-sm" data-action="pm-remove">${icon("trash")} Eliminar proyecto</button>
    </div>`;
  $("#project-modal").classList.remove("hidden");
}

function closeProjectModal() {
  state.projectModal.open = false;
  $("#project-modal").classList.add("hidden");
}

async function saveProjectModal() {
  if (!state.projectModal.open) return;
  const id = state.projectModal.id;
  const name = $("#pm-name")?.value?.trim();
  const shell = $("#pm-shell")?.value || "";
  const pinned = !!$("#pm-pinned")?.checked;
  try {
    const config = await api("project_update", {
      id,
      patch: { name, color: state.projectModal.color, shell, pinned },
    });
    state.config = config;
    closeProjectModal();
    renderAll();
    toast("Proyecto actualizado.", "success");
  } catch (error) {
    toast(errMessage(error), "error");
  }
}

function askRemoveProject() {
  const id = state.projectModal.id;
  const project = state.config?.projects?.find((p) => p.id === id);
  closeProjectModal();
  if (!project) return;
  openConfirm(
    "Eliminar proyecto",
    `Se quitará “${project.name}” de Tero. La carpeta y sus archivos no se borrarán.`,
    async () => {
      try {
        const config = await api("project_remove", { id });
        state.config = config;
        renderAll();
        if (state.activeView === "workspace") enterWorkspace();
        toast("Proyecto eliminado.");
      } catch (error) {
        toast(errMessage(error), "error");
      }
    }
  );
}

// ---------- Confirmación ----------

function openConfirm(title, text, action) {
  state.confirm = { open: true, action };
  $("#confirm-title").textContent = title;
  $("#confirm-text").textContent = text;
  $("#confirm-modal").classList.remove("hidden");
}

function closeConfirm() {
  state.confirm.open = false;
  $("#confirm-modal").classList.add("hidden");
}

async function runConfirm() {
  const action = state.confirm.action;
  closeConfirm();
  if (action) await action();
}

// ---------- OpenCode ----------

async function startDownload() {
  if (state.download.active) return;
  clearTimeout(downloadHideTimer);
  state.download = { active: true, phase: "Preparando…", percent: 0, error: null };
  updateDownloadUI();
  renderAll();
  try {
    await api("opencode_install");
  } catch (error) {
    state.download.active = false;
    state.download.error = errMessage(error);
    updateDownloadUI();
    renderAll();
    toast(errMessage(error), "error");
  }
}

function updateDownloadUI() {
  const active = state.download.active;
  const error = state.download.error;
  const toastEl = $("#download-toast");
  const percent = Math.max(0, Math.min(100, state.download.percent || 0));

  if (active) {
    toastEl.classList.remove("hidden");
    $("#download-toast-phase").textContent = state.download.phase || "Descargando…";
    $("#download-toast-percent").textContent = `${percent}%`;
    $("#download-toast-bar").style.width = `${percent}%`;
  } else {
    toastEl.classList.add("hidden");
  }

  const onboardingBar = $("#onboarding-download-bar");
  if (onboardingBar) onboardingBar.style.width = `${percent}%`;
  const onboardingPhase = $("#onboarding-download-phase");
  if (onboardingPhase) onboardingPhase.textContent = `${state.download.phase || "Descargando…"} · ${percent}%`;

  const settingsBar = $("#settings-download-bar");
  if (settingsBar) settingsBar.style.width = `${percent}%`;
}

async function refreshOpenCodeStatus() {
  try {
    state.opencode = await api("opencode_status");
    renderAll();
  } catch (error) {
    toast(errMessage(error), "error");
  }
}

// ---------- Datos ----------

async function refreshAll(showToast = false) {
  try {
    const data = await api("bootstrap");
    state.config = data.config;
    state.opencode = data.opencode;
    applyGithubStatus(data.github);
    state.usage = data.usage;
    state.sessions = data.sessions || [];
    state.sessionsLoaded = false;
    state.appVersion = data.appVersion;
    state.paths = {
      configDir: data.configDir || "",
      dataDir: data.dataDir || "",
      opencodeDb: data.opencodeDb || null,
    };
    applyTheme();
    renderAll();
    if (showToast) toast("Datos actualizados.", "success");
  } catch (error) {
    toast(errMessage(error), "error");
  }
}

async function loadSessions(force = false) {
  if (state.sessionsLoading) return;
  if (state.sessionsLoaded && !force) return;
  state.sessionsLoading = true;
  renderSessions();
  try {
    const sessions = await api("sessions_list", { search: null, limit: 200 });
    state.sessions = sessions;
    state.sessionsLoaded = true;
  } catch (error) {
    toast(errMessage(error), "error");
  } finally {
    state.sessionsLoading = false;
    renderSessions();
    renderHome();
  }
}

async function refreshUsageSilent() {
  try {
    const [usage, sessions] = await Promise.all([
      api("usage_get"),
      api("sessions_list", { search: null, limit: 200 }),
    ]);
    state.usage = usage;
    state.sessions = sessions;
    state.sessionsLoaded = true;
    renderHome();
    renderSessions();
    renderUsage();
  } catch {
    // La base puede estar bloqueada un instante mientras OpenCode escribe.
  }
}

function scheduleUsageRefresh() {
  clearTimeout(usageRefreshTimer);
  usageRefreshTimer = setTimeout(refreshUsageSilent, 550);
}

// ---------- Explorador de archivos ----------

function workspaceProject() {
  return (state.config?.projects || []).find((p) => p.id === state.workspace.projectId) || null;
}

function resetWorkspace(projectId = null) {
  state.workspace = {
    projectId,
    tab: "files",
    listings: {},
    expanded: new Set(),
    activeFile: null,
    preview: null,
    previewError: null,
    previewLoading: false,
    previewToken: 0,
    editing: false,
    editOriginal: "",
    editDraft: "",
    editDirty: false,
    editSaving: false,
    editError: null,
    pdfDoc: null,
    pdfPath: null,
    pdfLoading: false,
    pdfError: null,
    pdfPage: 1,
    pdfPages: 0,
    pdfZoom: 1,
    pdfToken: 0,
    pdfRenderTask: null,
    activeDiff: null,
    diff: null,
    diffError: null,
    diffLoading: false,
    diffToken: 0,
    git: null,
    gitError: null,
    gitLoading: false,
    gitToken: 0,
    lastGitAt: 0,
    epoch: ++workspaceEpoch,
  };
}

function ensureWorkspaceProject() {
  const projects = state.config?.projects || [];
  let id = state.workspace.projectId;
  if (!id || !projects.some((p) => p.id === id)) {
    id = sortedProjects()[0]?.id || null;
    resetWorkspace(id);
  }
  return workspaceProject();
}

function workspaceChangedCount(git) {
  if (!git?.repo) return 0;
  return (git.staged?.length || 0) + (git.unstaged?.length || 0) + (git.untracked?.length || 0);
}

function normalizedComparePath(path) {
  return String(path || "").replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

function workspaceGitBadges() {
  const badges = new Map();
  const git = state.workspace.git;
  const project = workspaceProject();
  if (!git?.repo || !git.root || !project) return badges;
  const repoRoot = String(git.root).replaceAll("\\", "/").replace(/\/+$/, "");
  const projectPath = String(project.path).replaceAll("\\", "/").replace(/\/+$/, "");
  const repoKey = normalizedComparePath(repoRoot);
  const projectKey = normalizedComparePath(projectPath);
  let prefix = "";
  if (repoKey !== projectKey) {
    if (!projectKey.startsWith(repoKey + "/")) return badges;
    prefix = projectPath.slice(repoRoot.length + 1) + "/";
  }
  [...(git.staged || []), ...(git.unstaged || []), ...(git.untracked || [])].forEach((file) => {
    if (!file?.path) return;
    const path = String(file.path).replaceAll("\\", "/");
    if (prefix && !normalizedComparePath(path).startsWith(normalizedComparePath(prefix))) return;
    const key = prefix ? path.slice(prefix.length) : path;
    const previous = badges.get(key);
    if (!previous || previous === "?") badges.set(key, file.status);
  });
  return badges;
}

function gitStatusClass(status) {
  const value = String(status || "").toLowerCase();
  if (value === "a") return "add";
  if (value === "d") return "del";
  if (value === "r" || value === "c") return "ren";
  if (value === "u") return "conf";
  if (value === "?") return "new";
  return "mod";
}

function gitRowHtml(file, kind) {
  const ws = state.workspace;
  const untracked = kind === "untracked";
  const active = ws.activeDiff
    && ws.activeDiff.path === file.path
    && ws.activeDiff.staged === !!file.staged
    && ws.activeDiff.untracked === untracked;
  const title = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path;
  return `<button class="git-row ${active ? "active" : ""}" data-action="workspace-diff" data-path="${esc(file.path)}" data-staged="${file.staged ? 1 : 0}" data-untracked="${untracked ? 1 : 0}" data-status="${esc(file.status)}" title="${esc(title)}">
    <span class="git-status ${gitStatusClass(file.status)}">${esc(file.status)}</span>
    <span class="git-path">${esc(file.path)}</span>
  </button>`;
}

function gitGroupHtml(title, files, kind) {
  if (!files?.length) return "";
  return `<div class="git-group">
    <div class="git-group-head"><span>${title}</span><span>${files.length}</span></div>
    ${files.map((file) => gitRowHtml(file, kind)).join("")}
  </div>`;
}

function githubRepoBanner(git) {
  if (state.github.connected) return "";
  const remote = String(git?.remote || "");
  if (!remote.toLowerCase().includes("github.com")) return "";
  return `<div class="github-git-prompt">
    <span class="github-git-icon">${icon("github")}</span>
    <div><strong>Repositorio de GitHub</strong><span>Conecta tu cuenta para autenticar Git y acceder a repositorios privados.</span></div>
    <button class="btn btn-primary btn-sm" data-action="github-login">Conectar</button>
  </div>`;
}

function gitPanelHtml() {
  const ws = state.workspace;
  if (ws.gitLoading && !ws.git) {
    return `<div class="ws-note">Leyendo el estado de Git…</div>`;
  }
  if (ws.gitError) {
    return `<div class="ws-note error">${esc(ws.gitError)}<button class="link-button" data-action="workspace-refresh">Reintentar</button></div>`;
  }
  const git = ws.git;
  if (!git) return `<div class="ws-note">Cargando cambios…</div>`;
  if (!git.available) {
    return `<div class="ws-empty">
      ${icon("branch")}
      <strong>Git no está instalado</strong>
      <p>Instala Git para Windows para ver los cambios del repositorio desde Tero. La terminal y OpenCode siguen funcionando igual.</p>
    </div>`;
  }
  if (git.error) {
    return `<div class="ws-note error">${esc(git.error)}<button class="link-button" data-action="workspace-refresh">Reintentar</button></div>`;
  }
  if (!git.repo) {
    return `<div class="ws-empty">
      ${icon("branch")}
      <strong>Esta carpeta no es un repositorio Git</strong>
      <p>Abre un proyecto que ya use Git o inicializa un repositorio desde la terminal del proyecto.</p>
    </div>`;
  }
  const banner = githubRepoBanner(git);
  const total = workspaceChangedCount(git);
  if (!total) {
    return `${banner}<div class="ws-empty">
      ${icon("check")}
      <strong>Sin cambios pendientes</strong>
      <p>El árbol de trabajo está limpio en ${esc(git.branch || "la rama actual")}.</p>
    </div>`;
  }
  const note = git.truncated
    ? `<div class="ws-note">Se muestran solo los primeros cambios del repositorio.</div>`
    : "";
  return `${banner}${gitGroupHtml("Preparados", git.staged, "staged")}
    ${gitGroupHtml("Cambios", git.unstaged, "unstaged")}
    ${gitGroupHtml("Sin seguimiento", git.untracked, "untracked")}
    ${note}`;
}

function treeRowsHtml(rel, depth, badges) {
  const listing = state.workspace.listings[rel];
  if (!listing) return `<div class="ws-note" style="--depth:${depth}">Cargando…</div>`;
  if (listing.loading && !listing.entries?.length) {
    return `<div class="ws-note" style="--depth:${depth}">Cargando…</div>`;
  }
  if (listing.error) {
    return `<div class="ws-note error" style="--depth:${depth}">${esc(listing.error)}<button class="link-button" data-action="workspace-retry" data-path="${esc(rel)}">Reintentar</button></div>`;
  }
  const rows = (listing.entries || []).map((entry) => {
    const expanded = entry.isDir && state.workspace.expanded.has(entry.path);
    const active = !entry.isDir && entry.path === state.workspace.activeFile;
    const badge = !entry.isDir ? badges.get(entry.path) : null;
    const row = `<button class="tree-row ${active ? "active" : ""}" style="--depth:${depth}" data-action="workspace-entry" data-path="${esc(entry.path)}" data-dir="${entry.isDir ? 1 : 0}" title="${esc(entry.path)}">
      <span class="tree-chevron ${expanded ? "open" : ""}">${entry.isDir ? icon("chevron-right") : ""}</span>
      ${icon(entry.isDir ? "folder" : "file")}
      <span class="tree-name">${esc(entry.name)}</span>
      ${badge ? `<span class="tree-status ${gitStatusClass(badge)}">${esc(badge)}</span>` : ""}
    </button>`;
    let children = "";
    if (expanded) {
      const child = state.workspace.listings[entry.path];
      if (!child) {
        children = `<div class="ws-note" style="--depth:${depth + 1}">Cargando…</div>`;
      } else if (child.error) {
        children = `<div class="ws-note error" style="--depth:${depth + 1}">${esc(child.error)}<button class="link-button" data-action="workspace-retry" data-path="${esc(entry.path)}">Reintentar</button></div>`;
      } else {
        children = treeRowsHtml(entry.path, depth + 1, badges);
      }
    }
    return row + children;
  }).join("");
  const note = listing.truncated
    ? `<div class="ws-note" style="--depth:${depth}">Se muestran solo los primeros 2000 elementos.</div>`
    : "";
  return rows + note;
}

function treePanelHtml() {
  const root = state.workspace.listings[""];
  if (!root) return `<div class="ws-note">Cargando archivos…</div>`;
  if (root.error) {
    return `<div class="ws-note error">${esc(root.error)}<button class="link-button" data-action="workspace-retry" data-path="">Reintentar</button></div>`;
  }
  return `<div class="file-tree">${treeRowsHtml("", 0, workspaceGitBadges())}</div>`;
}

function editorNotice(message, reveal = false, path = null) {
  const target = path || state.workspace.activeFile;
  return `<div class="editor-empty">
    <div class="empty-art">${icon("file")}</div>
    <h3>Vista previa no disponible</h3>
    <p>${esc(message)}</p>
    ${target ? `<div class="empty-actions">
      <button class="btn btn-secondary btn-sm" data-action="workspace-open" data-path="${esc(target)}">${icon("external")} Abrir</button>
      <button class="btn btn-secondary btn-sm" data-action="workspace-open-with" data-path="${esc(target)}">${icon("more")} Abrir con…</button>
      ${reveal ? `<button class="btn btn-secondary btn-sm" data-action="workspace-reveal" data-path="${esc(target)}">${icon("folder")} Mostrar en el Explorador</button>` : ""}
    </div>` : ""}
  </div>`;
}

function codeHtml(text, truncated) {
  const lines = String(text ?? "").split(/\r?\n/);
  const shown = lines.slice(0, 6000);
  const rows = shown.map((line, index) => `<div class="code-line"><span class="code-ln">${index + 1}</span><span class="code-text">${esc(line) || " "}</span></div>`).join("");
  const note = truncated || lines.length > 6000
    ? `<div class="editor-notice">Vista parcial: el archivo es demasiado grande. Abre la carpeta para verlo completo.</div>`
    : "";
  return `<div class="code-scroll"><div class="code-view">${rows}</div></div>${note}`;
}

function tablePreviewHtml(table, truncated) {
  const headers = table?.headers || [];
  const rows = table?.rows || [];
  if (!headers.length && !rows.length) {
    return `<div class="editor-empty"><div class="empty-art">${icon("file")}</div><h3>Archivo vacío</h3><p>No hay filas para mostrar.</p></div>`;
  }
  const head = `<tr><th class="csv-index">#</th>${headers.map((value) => `<th title="${esc(value)}">${esc(value) || "—"}</th>`).join("")}</tr>`;
  const body = rows.map((row, index) => `<tr><td class="csv-index">${index + 1}</td>${headers.map((_, column) => {
    const value = row[column] || "";
    return `<td title="${esc(value)}">${esc(value) || "&nbsp;"}</td>`;
  }).join("")}</tr>`).join("");
  const note = truncated
    ? `<div class="editor-notice">Vista parcial: se muestran como máximo 500 filas y 40 columnas. Delimitador: ${esc(table?.delimiter || "coma")}.</div>`
    : `<div class="editor-notice compact">${rows.length} ${rows.length === 1 ? "fila" : "filas"} · delimitador: ${esc(table?.delimiter || "coma")}</div>`;
  return `<div class="table-preview"><div class="table-scroll"><table class="csv-table"><thead>${head}</thead><tbody>${body}</tbody></table></div>${note}</div>`;
}

function pdfPreviewHtml() {
  const ws = state.workspace;
  if (ws.pdfError) {
    return `<div class="editor-empty">
      <div class="empty-art">${icon("alert")}</div>
      <h3>No se pudo mostrar el PDF</h3>
      <p>${esc(ws.pdfError)}</p>
      <div class="empty-actions">
        <button class="btn btn-secondary btn-sm" data-action="workspace-open" data-path="${esc(ws.activeFile || "")}">${icon("external")} Abrir PDF</button>
        <button class="btn btn-secondary btn-sm" data-action="workspace-reload-file">${icon("refresh")} Reintentar</button>
      </div>
    </div>`;
  }
  const page = ws.pdfPage || 1;
  const pages = ws.pdfPages || 0;
  return `<div class="pdf-preview">
    <div class="pdf-toolbar">
      <button class="icon-button icon-button-sm" data-action="pdf-prev" ${page <= 1 ? "disabled" : ""} title="Página anterior">‹</button>
      <span class="pdf-page">Página ${page}${pages ? ` de ${pages}` : ""}</span>
      <button class="icon-button icon-button-sm" data-action="pdf-next" ${!pages || page >= pages ? "disabled" : ""} title="Página siguiente">›</button>
      <span class="pdf-sep"></span>
      <button class="icon-button icon-button-sm" data-action="pdf-zoom-out" title="Reducir">−</button>
      <span class="pdf-page">${Math.round((ws.pdfZoom || 1) * 100)}%</span>
      <button class="icon-button icon-button-sm" data-action="pdf-zoom-in" title="Ampliar">+</button>
      <button class="btn btn-quiet btn-sm" data-action="pdf-fit">Ajustar</button>
    </div>
    <div class="pdf-scroll">
      ${ws.pdfLoading ? `<div class="pdf-loading"><span class="boot-spinner"></span><p>Cargando PDF…</p></div>` : `<canvas id="pdf-canvas"></canvas>`}
    </div>
  </div>`;
}

function diffHtml(text, truncated) {
  const lines = String(text ?? "").split(/\r?\n/);
  const shown = lines.slice(0, 6000);
  const rows = shown.map((line, index) => {
    let cls = "ctx";
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ")
      || line.startsWith("index ") || line.startsWith("new file ") || line.startsWith("deleted file ")
      || line.startsWith("similarity ") || line.startsWith("rename ")) {
      cls = "meta";
    } else if (line.startsWith("@@")) {
      cls = "hunk";
    } else if (line.startsWith("+")) {
      cls = "add";
    } else if (line.startsWith("-")) {
      cls = "del";
    }
    return `<div class="diff-line ${cls}"><span class="diff-ln">${index + 1}</span><span class="diff-text">${esc(line) || " "}</span></div>`;
  }).join("");
  const note = truncated || lines.length > 6000
    ? `<div class="editor-notice">Diff truncado por tamaño.</div>`
    : "";
  return `<div class="code-scroll"><div class="diff-view">${rows}</div></div>${note}`;
}

function previewBodyHtml() {
  const ws = state.workspace;
  if (ws.previewLoading || (!ws.preview && !ws.previewError)) {
    return `<div class="editor-loading"><span class="boot-spinner"></span><p>Abriendo archivo…</p></div>`;
  }
  if (ws.previewError) {
    return `<div class="editor-empty">
      <div class="empty-art">${icon("alert")}</div>
      <h3>No se pudo abrir el archivo</h3>
      <p>${esc(ws.previewError)}</p>
      <div class="empty-actions">
        <button class="btn btn-secondary btn-sm" data-action="workspace-reload-file">${icon("refresh")} Reintentar</button>
        <button class="btn btn-secondary btn-sm" data-action="workspace-open" data-path="${esc(ws.activeFile || "")}">${icon("external")} Abrir con otra aplicación</button>
      </div>
    </div>`;
  }
  const preview = ws.preview;
  if (!preview) return "";
  if (ws.editing) {
    return `<div class="editor-edit">
      <textarea id="workspace-textarea" class="editor-textarea" spellcheck="false" autocomplete="off" autocapitalize="off">${esc(ws.editDraft)}</textarea>
      ${ws.editError ? `<div class="editor-notice error">${esc(ws.editError)}</div>` : ""}
    </div>`;
  }
  if (preview.kind === "image") {
    return `<div class="image-preview"><img src="${esc(preview.dataUrl)}" alt="${esc(preview.name)}" /></div>`;
  }
  if (preview.kind === "pdf") {
    return pdfPreviewHtml();
  }
  if (preview.kind === "docx") {
    return `<div class="docx-preview">${preview.html || ""}</div>`;
  }
  if (preview.kind === "table") {
    return tablePreviewHtml(preview.table, preview.truncated);
  }
  if (preview.kind === "binary") {
    return editorNotice("Este archivo es binario y no se puede mostrar como texto.", true);
  }
  if (preview.kind === "too_large") {
    return editorNotice(`El archivo pesa ${fmtBytes(preview.size)} y supera el límite de vista previa.`, true);
  }
  if (!preview.content) {
    const edit = preview.readOnly
      ? ""
      : `<div class="empty-actions"><button class="btn btn-secondary btn-sm" data-action="workspace-edit">${icon("edit")} Editar archivo</button></div>`;
    return `<div class="editor-empty"><div class="empty-art">${icon("file")}</div><h3>Archivo vacío</h3><p>No hay contenido para mostrar.</p>${edit}</div>`;
  }
  const readOnly = preview.readOnly
    ? `<div class="editor-notice compact">Este archivo no está en UTF-8. Se muestra con codificación de Windows y no se puede editar desde Tero. Ábrelo con otra aplicación para modificarlo.</div>`
    : "";
  return `${codeHtml(preview.content, preview.truncated)}${readOnly}`;
}

function diffBodyHtml() {
  const ws = state.workspace;
  if (ws.diffLoading || (!ws.diff && !ws.diffError)) {
    return `<div class="editor-loading"><span class="boot-spinner"></span><p>Calculando diferencias…</p></div>`;
  }
  if (ws.diffError) {
    return `<div class="editor-empty">
      <div class="empty-art">${icon("alert")}</div>
      <h3>No se pudo leer el diff</h3>
      <p>${esc(ws.diffError)}</p>
      <div class="empty-actions"><button class="btn btn-secondary btn-sm" data-action="workspace-diff" data-path="${esc(ws.activeDiff?.path || "")}" data-staged="${ws.activeDiff?.staged ? 1 : 0}" data-untracked="${ws.activeDiff?.untracked ? 1 : 0}" data-status="${esc(ws.activeDiff?.status || "")}">${icon("refresh")} Reintentar</button></div>
    </div>`;
  }
  if (!ws.diff?.text) {
    return `<div class="editor-empty"><div class="empty-art">${icon("check")}</div><h3>Sin diferencias</h3><p>Git no encontró cambios de texto para este archivo.</p></div>`;
  }
  return diffHtml(ws.diff.text, ws.diff.truncated);
}

function editorPanelHtml() {
  const ws = state.workspace;
  if (ws.activeDiff) {
    const file = ws.activeDiff;
    const kindLabel = file.staged ? "Preparado" : file.untracked ? "Sin seguimiento" : "Cambio";
    const kindClass = file.staged ? "green" : file.untracked ? "accent" : "orange";
    return `<div class="editor-head">
      <div class="editor-path" title="${esc(file.path)}">${icon(file.untracked ? "file" : "branch", "editor-kind")}<strong>${esc(baseName(file.path))}</strong><span class="editor-sub">${esc(file.path)}</span></div>
      <div class="editor-actions">
        <span class="badge ${kindClass}">${kindLabel}</span>
        <button class="icon-button icon-button-sm" data-action="workspace-open" data-path="${esc(file.path)}" title="Abrir archivo">${icon("external")}</button>
        <button class="icon-button icon-button-sm" data-action="workspace-reveal" data-path="${esc(file.path)}" title="Mostrar en el Explorador">${icon("folder")}</button>
        <button class="icon-button icon-button-sm" data-action="workspace-copy-diff" title="Copiar diff">${icon("copy")}</button>
      </div>
    </div>
    <div class="editor-body">${diffBodyHtml()}</div>`;
  }
  if (!ws.activeFile) {
    return `<div class="editor-body">
      <div class="editor-empty">
        <div class="empty-art">${icon("code")}</div>
        <h3>Selecciona un archivo</h3>
        <p>Explora las carpetas del proyecto para leer el código sin salir de Tero.</p>
        <div class="empty-actions"><button class="btn btn-secondary btn-sm" data-action="workspace-tab" data-tab="git">${icon("branch")} Ver cambios Git</button></div>
      </div>
    </div>`;
  }
  const preview = ws.preview;
  const canEdit = preview?.kind === "text" && !preview.truncated && !preview.readOnly;
  const segments = ws.activeFile.split("/");
  const breadcrumb = segments.map((segment, index) => {
    const last = index === segments.length - 1;
    return `${index ? '<span class="sep">/</span>' : ""}<span class="seg ${last ? "last" : ""}">${esc(segment)}</span>`;
  }).join("");
  const meta = preview
    ? `<span class="editor-meta">${esc(preview.language)} · ${fmtBytes(preview.size)}${preview.modified ? ` · ${esc(dateTime(preview.modified))}` : ""}</span>`
    : "";
  const actions = ws.editing
    ? `<span class="editor-dirty ${ws.editDirty ? "" : "hidden"}" id="editor-dirty">Sin guardar</span>
      <button class="btn btn-primary btn-sm" data-action="workspace-save" ${ws.editDirty && !ws.editSaving ? "" : "disabled"}>${ws.editSaving ? "Guardando…" : `${icon("check")} Guardar`}</button>
      <button class="icon-button icon-button-sm" data-action="workspace-cancel-edit" title="Cancelar edición" ${ws.editSaving ? "disabled" : ""}>${icon("x")}</button>`
    : `${meta}
      ${canEdit ? `<button class="icon-button icon-button-sm" data-action="workspace-edit" title="Editar archivo">${icon("edit")}</button>` : ""}
      <button class="icon-button icon-button-sm" data-action="workspace-open" data-path="${esc(ws.activeFile)}" title="Abrir con la aplicación predeterminada">${icon("external")}</button>
      <button class="icon-button icon-button-sm" data-action="workspace-open-with" data-path="${esc(ws.activeFile)}" title="Abrir con otra aplicación o IDE">${icon("more")}</button>
      <button class="icon-button icon-button-sm" data-action="workspace-copy-path" title="Copiar ruta">${icon("copy")}</button>
      <button class="icon-button icon-button-sm" data-action="workspace-reveal" data-path="${esc(ws.activeFile)}" title="Mostrar en el Explorador">${icon("folder")}</button>
      <button class="icon-button icon-button-sm" data-action="workspace-reload-file" title="Recargar archivo">${icon("refresh")}</button>`;
  return `<div class="editor-head">
    <div class="editor-path" title="${esc(ws.activeFile)}">${icon("file", "editor-kind")}${breadcrumb}</div>
    <div class="editor-actions">${actions}</div>
  </div>
  <div class="editor-body">${previewBodyHtml()}</div>`;
}

function renderWorkspace(resetScroll = false) {
  const host = $("#view-workspace");
  if (!host || !state.config) return;
  const project = ensureWorkspaceProject();
  if (!project) {
    host.innerHTML = `<div class="empty">
      <div class="empty-art">${icon("tree")}</div>
      <h3>Sin proyectos para explorar</h3>
      <p>Agrega una carpeta para ver sus archivos y el estado de Git desde Tero.</p>
      <div class="empty-actions"><button class="btn btn-primary" data-action="add-project">${icon("plus")} Elegir carpeta</button></div>
    </div>`;
    return;
  }

  const panel = $(".ws-panel");
  const previousScroll = !resetScroll && panel ? panel.scrollTop : 0;
  const ws = state.workspace;
  const git = ws.git;
  const changed = workspaceChangedCount(git);
  const branch = git?.repo && !git.error
    ? `<span class="ws-branch" title="${esc(git.root || project.path)}">${icon("branch")}<span class="ws-branch-name">${esc(git.branch === "(detached)" ? "HEAD desacoplado" : git.branch || "sin rama")}</span>${(git.ahead || git.behind) ? `<span class="ws-ab">↑${git.ahead} ↓${git.behind}</span>` : ""}</span>`
    : "";
  const projectOptions = sortedProjects().map((item) => `<option value="${esc(item.id)}" ${item.id === project.id ? "selected" : ""}>${esc(item.name)}</option>`).join("");

  host.innerHTML = `<div class="workspace-shell">
    <div class="workspace-toolbar">
      <div class="workspace-project">
        <div class="workspace-project-icon" style="color:${esc(project.color || "#0A84FF")};background:${softColor(project.color)}">${icon("folder")}</div>
        <select class="select workspace-select" id="workspace-project" title="Cambiar proyecto">${projectOptions}</select>
        <span class="workspace-project-path" title="${esc(project.path)}">${esc(project.path)}</span>
      </div>
      <div class="workspace-tools">
        ${branch}
        <button class="icon-button" data-action="workspace-refresh" title="Actualizar archivos y cambios">${icon("refresh")}</button>
        <button class="btn btn-secondary btn-sm" data-action="workspace-reveal-root">${icon("external")} Abrir carpeta</button>
      </div>
    </div>
    <div class="workspace-body">
      <aside class="workspace-side">
        <div class="ws-tabs">
          <button class="ws-tab ${ws.tab === "files" ? "active" : ""}" data-action="workspace-tab" data-tab="files">${icon("tree")} Archivos</button>
          <button class="ws-tab ${ws.tab === "git" ? "active" : ""}" data-action="workspace-tab" data-tab="git">${icon("branch")} Cambios ${changed ? `<span class="ws-count">${changed}</span>` : ""}</button>
        </div>
        <div class="ws-panel">${ws.tab === "git" ? gitPanelHtml() : treePanelHtml()}</div>
      </aside>
      <section class="workspace-editor">${editorPanelHtml()}</section>
    </div>
  </div>`;

  requestAnimationFrame(() => {
    const next = $(".ws-panel");
    if (next && previousScroll) next.scrollTop = previousScroll;
    if (state.workspace.pdfDoc && !state.workspace.pdfError) renderPdfPage();
  });
}

async function loadWorkspaceDir(rel, force = false) {
  const project = workspaceProject();
  if (!project) return;
  const ws = state.workspace;
  const existing = ws.listings[rel];
  if (existing?.loading) return;
  if (existing && !existing.error && !force) return;
  const epoch = ws.epoch;
  ws.listings[rel] = { ...(existing || {}), loading: true, error: null };
  renderWorkspace();
  try {
    const listing = await api("workspace_list", { projectId: project.id, path: rel });
    if (epoch !== state.workspace.epoch) return;
    state.workspace.listings[rel] = {
      entries: listing.entries || [],
      truncated: !!listing.truncated,
      loading: false,
      error: null,
    };
  } catch (error) {
    if (epoch !== state.workspace.epoch) return;
    state.workspace.listings[rel] = {
      entries: existing?.entries || [],
      truncated: false,
      loading: false,
      error: errMessage(error),
    };
  }
  renderWorkspace();
}

async function loadWorkspaceGit(force = false) {
  const project = workspaceProject();
  if (!project) return;
  const ws = state.workspace;
  if (ws.gitLoading) return;
  if (ws.git && !force && Date.now() - ws.lastGitAt < 4000) return;
  const epoch = ws.epoch;
  const token = ++ws.gitToken;
  ws.gitLoading = true;
  ws.gitError = null;
  renderWorkspace();
  try {
    const git = await api("workspace_git_status", { projectId: project.id });
    if (epoch !== state.workspace.epoch || token !== state.workspace.gitToken) return;
    state.workspace.git = git;
    state.workspace.lastGitAt = Date.now();
  } catch (error) {
    if (epoch !== state.workspace.epoch || token !== state.workspace.gitToken) return;
    state.workspace.gitError = errMessage(error);
  } finally {
    if (epoch === state.workspace.epoch && token === state.workspace.gitToken) {
      state.workspace.gitLoading = false;
      renderWorkspace();
    }
  }
}

function enterWorkspace() {
  const project = ensureWorkspaceProject();
  if (!project) {
    renderWorkspace(true);
    return;
  }
  if (!state.workspace.listings[""]) loadWorkspaceDir("");
  if (!state.workspace.git && !state.workspace.gitLoading) loadWorkspaceGit();
  else if (Date.now() - state.workspace.lastGitAt > 8000) loadWorkspaceGit();
  renderWorkspace();
}

function workspaceProjectChanged(id) {
  if (!id || id === state.workspace.projectId) return;
  const proceed = () => {
    resetWorkspace(id);
    renderWorkspace(true);
    loadWorkspaceDir("");
    loadWorkspaceGit(true);
  };
  if (!confirmDiscardWorkspace(proceed)) {
    renderWorkspace(true);
  }
}

function openWorkspaceForProject(projectId) {
  if (!state.config?.projects?.some((p) => p.id === projectId)) return;
  const proceed = () => {
    if (state.workspace.projectId !== projectId) resetWorkspace(projectId);
    switchView("workspace");
  };
  confirmDiscardWorkspace(proceed);
}

function clearWorkspaceEdit() {
  const ws = state.workspace;
  ws.editing = false;
  ws.editOriginal = "";
  ws.editDraft = "";
  ws.editDirty = false;
  ws.editSaving = false;
  ws.editError = null;
}

function discardWorkspaceEdit() {
  clearWorkspaceEdit();
  renderWorkspace();
}

function confirmDiscardWorkspace(action) {
  const ws = state.workspace;
  if (!ws.editing || !ws.editDirty || ws.editSaving) {
    action();
    return true;
  }
  openConfirm(
    "Descartar cambios",
    "El archivo actual tiene cambios sin guardar. Si continúas, se perderán.",
    () => {
      clearWorkspaceEdit();
      action();
    }
  );
  return false;
}

function startWorkspaceEdit() {
  const ws = state.workspace;
  const preview = ws.preview;
  if (!preview || preview.kind !== "text" || preview.truncated || preview.readOnly || ws.editing) return;
  ws.editing = true;
  ws.editDraft = String(preview.content || "").replaceAll("\r\n", "\n");
  ws.editOriginal = ws.editDraft;
  ws.editDirty = false;
  ws.editError = null;
  renderWorkspace();
  requestAnimationFrame(() => {
    const area = $("#workspace-textarea");
    if (!area) return;
    area.focus();
    area.setSelectionRange(0, 0);
  });
}

function cancelWorkspaceEdit() {
  const ws = state.workspace;
  if (!ws.editing || ws.editSaving) return;
  if (!ws.editDirty) {
    clearWorkspaceEdit();
    renderWorkspace();
    return;
  }
  openConfirm(
    "Descartar cambios",
    "Se perderán los cambios que no has guardado.",
    () => {
      clearWorkspaceEdit();
      renderWorkspace();
    }
  );
}

function updateEditUi() {
  const ws = state.workspace;
  const save = document.querySelector('[data-action="workspace-save"]');
  if (save) {
    save.disabled = !ws.editDirty || ws.editSaving;
    if (!ws.editSaving) save.innerHTML = `${icon("check")} Guardar`;
  }
  const dirty = $("#editor-dirty");
  if (dirty) dirty.classList.toggle("hidden", !ws.editDirty);
}

async function saveWorkspaceFile() {
  const ws = state.workspace;
  const project = workspaceProject();
  if (!ws.editing || !project || !ws.activeFile || ws.editSaving) return;
  if (!ws.editDirty) {
    cancelWorkspaceEdit();
    return;
  }
  ws.editSaving = true;
  ws.editError = null;
  updateEditUi();
  const save = document.querySelector('[data-action="workspace-save"]');
  if (save) {
    save.disabled = true;
    save.textContent = "Guardando…";
  }
  try {
    await api("workspace_save", {
      projectId: project.id,
      path: ws.activeFile,
      content: ws.editDraft,
    });
    const path = ws.activeFile;
    clearWorkspaceEdit();
    await openWorkspaceFile(path);
    await loadWorkspaceGit(true);
    toast("Archivo guardado.", "success");
  } catch (error) {
    ws.editSaving = false;
    ws.editError = errMessage(error);
    renderWorkspace();
  }
}

function closePdfPreview() {
  const ws = state.workspace;
  ws.pdfToken += 1;
  if (ws.pdfRenderTask) {
    try { ws.pdfRenderTask.cancel(); } catch { /* noop */ }
    ws.pdfRenderTask = null;
  }
  if (ws.pdfDoc) {
    try { ws.pdfDoc.destroy(); } catch { /* noop */ }
  }
  ws.pdfDoc = null;
  ws.pdfPath = null;
  ws.pdfLoading = false;
  ws.pdfError = null;
  ws.pdfPage = 1;
  ws.pdfPages = 0;
  ws.pdfZoom = 1;
}

function loadPdfJs() {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import("./vendor/pdfjs/pdf.min.mjs").then((module) => {
      module.GlobalWorkerOptions.workerSrc = "./vendor/pdfjs/pdf.worker.min.mjs";
      return module;
    });
  }
  return pdfjsModulePromise;
}

async function loadPdfPreview() {
  const ws = state.workspace;
  const preview = ws.preview;
  if (!preview || preview.kind !== "pdf" || ws.pdfDoc || ws.pdfLoading) return;
  const token = ++ws.pdfToken;
  ws.pdfLoading = true;
  ws.pdfError = null;
  renderWorkspace();
  try {
    const pdfjs = await loadPdfJs();
    if (token !== state.workspace.pdfToken) return;
    const base64 = String(preview.dataUrl || "").split(",")[1] || "";
    const bytes = decodeBase64(base64);
    const documentTask = pdfjs.getDocument({
      data: bytes,
      standardFontDataUrl: "./vendor/pdfjs/standard_fonts/",
      cMapUrl: "./vendor/pdfjs/cmaps/",
      cMapPacked: true,
      wasmUrl: "./vendor/pdfjs/wasm/",
      iccUrl: "./vendor/pdfjs/iccs/",
    });
    const doc = await documentTask.promise;
    if (token !== state.workspace.pdfToken) {
      try { doc.destroy(); } catch { /* noop */ }
      return;
    }
    ws.pdfDoc = doc;
    ws.pdfPath = preview.path;
    ws.pdfPages = doc.numPages;
    ws.pdfPage = 1;
    ws.pdfLoading = false;
    renderWorkspace();
  } catch (error) {
    if (token !== state.workspace.pdfToken) return;
    ws.pdfLoading = false;
    ws.pdfError = errMessage(error);
    renderWorkspace();
  }
}

async function renderPdfPage() {
  const ws = state.workspace;
  if (!ws.pdfDoc || ws.pdfError) return;
  const canvas = $("#pdf-canvas");
  if (!canvas) return;
  if (ws.pdfRenderTask) {
    try { ws.pdfRenderTask.cancel(); } catch { /* noop */ }
    ws.pdfRenderTask = null;
  }
  const token = ws.pdfToken;
  try {
    const page = await ws.pdfDoc.getPage(ws.pdfPage);
    if (token !== state.workspace.pdfToken) return;
    const base = page.getViewport({ scale: 1 });
    const scroll = canvas.parentElement;
    const available = Math.max(320, (scroll?.clientWidth || 760) - 36);
    const fit = available / base.width;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const renderScale = fit * ws.pdfZoom * dpr;
    let viewport = page.getViewport({ scale: renderScale });
    const maxPixels = 12_000_000;
    if (viewport.width * viewport.height > maxPixels) {
      const shrink = Math.sqrt(maxPixels / (viewport.width * viewport.height));
      viewport = page.getViewport({ scale: renderScale * shrink });
    }
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
    canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
    const context = canvas.getContext("2d");
    const task = page.render({ canvasContext: context, viewport });
    ws.pdfRenderTask = task;
    await task.promise;
    if (token === state.workspace.pdfToken) ws.pdfRenderTask = null;
  } catch (error) {
    if (error?.name === "RenderingCancelledException") return;
    if (token !== state.workspace.pdfToken) return;
    ws.pdfRenderTask = null;
    ws.pdfError = errMessage(error);
    renderWorkspace();
  }
}

async function openWorkspaceExternally(path, withDialog) {
  const project = workspaceProject();
  const target = path || state.workspace.activeFile;
  if (!project || !target) return;
  try {
    await api("workspace_open", {
      projectId: project.id,
      path: target,
      withDialog: !!withDialog,
    });
  } catch (error) {
    toast(errMessage(error), "error");
  }
}

async function openWorkspaceFile(path) {
  const project = workspaceProject();
  if (!project || !path) return;
  const ws = state.workspace;
  if (ws.editing && ws.editDirty && !ws.editSaving) {
    confirmDiscardWorkspace(() => openWorkspaceFile(path));
    return;
  }
  clearWorkspaceEdit();
  closePdfPreview();
  const epoch = ws.epoch;
  const token = ++ws.previewToken;
  ws.activeFile = path;
  ws.activeDiff = null;
  ws.diff = null;
  ws.diffError = null;
  ws.preview = null;
  ws.previewError = null;
  ws.previewLoading = true;
  renderWorkspace();
  try {
    const preview = await api("workspace_read_file", { projectId: project.id, path });
    if (epoch !== state.workspace.epoch || token !== state.workspace.previewToken) return;
    state.workspace.preview = preview;
  } catch (error) {
    if (epoch !== state.workspace.epoch || token !== state.workspace.previewToken) return;
    state.workspace.previewError = errMessage(error);
  } finally {
    if (epoch === state.workspace.epoch && token === state.workspace.previewToken) {
      state.workspace.previewLoading = false;
      renderWorkspace();
      if (state.workspace.preview?.kind === "pdf") loadPdfPreview();
    }
  }
}

async function openWorkspaceDiff(file) {
  const project = workspaceProject();
  if (!project || !file?.path) return;
  const ws = state.workspace;
  if (ws.editing && ws.editDirty && !ws.editSaving) {
    confirmDiscardWorkspace(() => openWorkspaceDiff(file));
    return;
  }
  clearWorkspaceEdit();
  closePdfPreview();
  const epoch = ws.epoch;
  const token = ++ws.diffToken;
  ws.tab = "git";
  ws.activeDiff = {
    path: file.path,
    staged: !!file.staged,
    untracked: !!file.untracked,
    status: file.status || "",
  };
  ws.activeFile = null;
  ws.preview = null;
  ws.previewError = null;
  ws.diff = null;
  ws.diffError = null;
  ws.diffLoading = true;
  renderWorkspace();
  try {
    const diff = await api("workspace_git_diff", {
      projectId: project.id,
      path: file.path,
      staged: !!file.staged,
      untracked: !!file.untracked,
    });
    if (epoch !== state.workspace.epoch || token !== state.workspace.diffToken) return;
    state.workspace.diff = diff;
  } catch (error) {
    if (epoch !== state.workspace.epoch || token !== state.workspace.diffToken) return;
    state.workspace.diffError = errMessage(error);
  } finally {
    if (epoch === state.workspace.epoch && token === state.workspace.diffToken) {
      state.workspace.diffLoading = false;
      renderWorkspace();
    }
  }
}

async function toggleWorkspaceEntry(path, isDir) {
  if (isDir) {
    if (state.workspace.expanded.has(path)) {
      state.workspace.expanded.delete(path);
      renderWorkspace();
    } else {
      state.workspace.expanded.add(path);
      renderWorkspace();
      if (!state.workspace.listings[path]) loadWorkspaceDir(path);
    }
    return;
  }
  await openWorkspaceFile(path);
}

async function refreshWorkspaceView() {
  const project = workspaceProject();
  if (!project) return;
  const ws = state.workspace;
  if (ws.editing && ws.editDirty && !ws.editSaving) {
    confirmDiscardWorkspace(() => refreshWorkspaceView());
    return;
  }
  const directories = ["", ...Array.from(state.workspace.expanded)];
  await Promise.all(directories.map((directory) => loadWorkspaceDir(directory, true)));
  await loadWorkspaceGit(true);
  if (ws.activeDiff) {
    await openWorkspaceDiff(ws.activeDiff);
  } else if (ws.activeFile) {
    await openWorkspaceFile(ws.activeFile);
  }
}

function workspaceAbsolutePath(relative) {
  const project = workspaceProject();
  if (!project || !relative) return "";
  const base = project.path.replaceAll("\\", "/").replace(/\/+$/, "");
  return `${base}/${relative}`;
}

async function revealWorkspacePath(relative) {
  const project = workspaceProject();
  if (!project) return;
  try {
    await api("workspace_reveal", { projectId: project.id, path: relative || "" });
  } catch (error) {
    toast(errMessage(error), "error");
  }
}

// ---------- Terminal ----------

function renderTerminalTabs() {
  const tabs = $("#terminal-tabs");
  if (!tabs) return;
  if (!state.terminals.length) {
    tabs.innerHTML = "";
    $("#terminal-empty")?.classList.remove("hidden");
    return;
  }
  $("#terminal-empty")?.classList.add("hidden");
  tabs.innerHTML = state.terminals.map((tab) => `
    <button class="terminal-tab ${tab.localId === state.activeTerminal ? "active" : ""} ${tab.exited ? "exited" : ""}" data-action="terminal-tab" data-local="${tab.localId}" title="${esc(tab.title)}">
      <span class="tab-dot"></span>
      <span class="tab-name">${esc(tab.title)}</span>
      <span class="tab-close" data-action="close-terminal" data-local="${tab.localId}" title="Cerrar terminal" role="button">${icon("x")}</span>
    </button>`).join("");
  renderSidebar();
}

function activeTab() {
  return state.terminals.find((t) => t.localId === state.activeTerminal) || null;
}

function fitActiveTerminal() {
  const tab = activeTab();
  if (!tab || !tab.fit || tab.exited) return;
  try {
    tab.fit.fit();
    tab.term.focus();
  } catch {
    // La vista puede estar en transición.
  }
}

function switchTerminal(localId) {
  const tab = state.terminals.find((t) => t.localId === localId);
  if (!tab) return;
  state.activeTerminal = localId;
  state.terminals.forEach((t) => t.pane.classList.toggle("active", t.localId === localId));
  renderTerminalTabs();
  requestAnimationFrame(() => {
    fitActiveTerminal();
    tab.term.focus();
  });
}

function decodeBase64(data) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function handlePtyOutput(id, data) {
  const tab = state.terminals.find((t) => t.ptyId === id);
  if (!tab) {
    const chunks = ptyOutputBuffer.get(id) || [];
    chunks.push(data);
    if (chunks.length > 400) chunks.shift();
    ptyOutputBuffer.set(id, chunks);
    return;
  }
  try {
    tab.term.write(decodeBase64(data));
  } catch {
    // Ignoramos un chunk inválido para no romper la terminal.
  }
}

function markPtyExited(id) {
  const tab = state.terminals.find((t) => t.ptyId === id);
  if (!tab) {
    ptyExitPending.add(id);
    return;
  }
  tab.exited = true;
  tab.term.write("\r\n\x1b[38;5;244m[proceso finalizado]\x1b[0m\r\n");
  renderTerminalTabs();
  if (!tab.pane.querySelector(".terminal-exit-banner")) {
    const banner = document.createElement("div");
    banner.className = "terminal-exit-banner";
    banner.innerHTML = `<span>Proceso finalizado</span><button class="btn btn-secondary" data-action="restart-terminal" data-local="${tab.localId}">Reiniciar</button>`;
    tab.pane.appendChild(banner);
  }
}

async function createTerminal({ projectId = null, cwd = null, kind = "shell", args = [], title = null }) {
  if (!window.Terminal || !window.FitAddon?.FitAddon) {
    toast("No se pudo cargar el componente de terminal.", "error");
    return;
  }
  if (kind === "opencode" && !state.opencode?.installed) {
    toast("Primero descarga OpenCode.", "error");
    openOnboarding(1);
    return;
  }

  const project = projectId ? state.config?.projects?.find((p) => p.id === projectId) : null;
  const workdir = project?.path || cwd;
  if (!workdir) {
    toast("No se encontró la carpeta del proyecto.", "error");
    return;
  }

  switchView("terminal");
  await nextFrame();

  const localId = `t_${Date.now()}_${++state.terminalCounter}`;
  const stage = $("#terminal-stage");
  const pane = document.createElement("div");
  pane.className = "terminal-pane";
  pane.dataset.local = localId;
  stage.appendChild(pane);

  const term = new window.Terminal({
    fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, "Courier New", monospace',
    fontSize: 13,
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: Math.max(500, Number(state.config?.scrollback) || 5000),
    theme: XTERM_THEME,
    allowTransparency: false,
    convertEol: false,
  });
  const fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(pane);
  await nextFrame();
  fit.fit();

  const tab = {
    localId,
    ptyId: null,
    term,
    fit,
    pane,
    projectId,
    cwd: workdir,
    kind,
    args,
    title: title || (kind === "opencode" ? `OpenCode · ${project?.name || baseName(workdir)}` : `Terminal · ${project?.name || baseName(workdir)}`),
    exited: false,
  };
  state.terminals.push(tab);
  state.activeTerminal = localId;
  pane.classList.add("active");
  state.terminals.forEach((t) => {
    if (t.localId !== localId) t.pane.classList.remove("active");
  });
  renderTerminalTabs();

  term.onData((data) => {
    if (!tab.ptyId || tab.exited) return;
    api("pty_write", { id: tab.ptyId, data }).catch(() => {});
  });
  term.onResize(({ cols, rows }) => {
    if (!tab.ptyId || tab.exited) return;
    api("pty_resize", { id: tab.ptyId, cols, rows }).catch(() => {});
  });
  term.attachCustomKeyEventHandler((event) => {
    if (event.type !== "keydown") return true;
    if (event.ctrlKey && event.shiftKey && event.code === "KeyC") {
      const selection = term.getSelection();
      if (selection) copyText(selection);
      return false;
    }
    if (event.ctrlKey && event.shiftKey && event.code === "KeyV") {
      navigator.clipboard?.readText?.().then((text) => term.paste(text)).catch(() => {});
      return false;
    }
    if (event.ctrlKey && event.shiftKey && event.code === "KeyT") {
      newShellTab();
      return false;
    }
    if (event.ctrlKey && event.shiftKey && event.code === "KeyW") {
      closeTerminal(localId);
      return false;
    }
    return true;
  });
  pane.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    navigator.clipboard?.readText?.().then((text) => term.paste(text)).catch(() => {});
  });

  try {
    const cols = term.cols || 120;
    const rows = term.rows || 30;
    const ptyId = await api("pty_spawn", {
      kind,
      projectId: projectId || null,
      cwd: projectId ? null : workdir,
      args,
      cols,
      rows,
    });
    tab.ptyId = ptyId;
    const buffered = ptyOutputBuffer.get(ptyId);
    if (buffered?.length) {
      buffered.forEach((chunk) => handlePtyOutput(ptyId, chunk));
      ptyOutputBuffer.delete(ptyId);
    }
    if (ptyExitPending.has(ptyId)) {
      ptyExitPending.delete(ptyId);
      markPtyExited(ptyId);
    }
  } catch (error) {
    tab.exited = true;
    tab.term.write(`\r\n\x1b[31m${errMessage(error)}\x1b[0m\r\n`);
    toast(errMessage(error), "error");
  }

  requestAnimationFrame(() => {
    fit.fit();
    term.focus();
  });
  renderAll();
}

function newShellTab() {
  const current = activeTab();
  const projectId = current?.projectId || state.config?.projects?.[0]?.id || null;
  if (!projectId) {
    toast("Agrega un proyecto primero.", "error");
    switchView("projects");
    return;
  }
  createTerminal({ projectId, kind: "shell" });
}

function newOpenCodeTab() {
  const current = activeTab();
  const projectId = current?.projectId || state.config?.projects?.[0]?.id || null;
  if (!projectId) {
    toast("Agrega un proyecto primero.", "error");
    switchView("projects");
    return;
  }
  launchProject(projectId, "opencode");
}

async function launchProject(projectId, kind = "opencode") {
  if (kind === "opencode" && !state.opencode?.installed) {
    toast("Primero descarga OpenCode.", "error");
    openOnboarding(1);
    return;
  }
  const project = state.config?.projects?.find((p) => p.id === projectId);
  if (!project) {
    toast("El proyecto ya no existe.", "error");
    return;
  }
  await createTerminal({ projectId, kind, title: kind === "opencode" ? `OpenCode · ${project.name}` : `Terminal · ${project.name}` });
  api("project_touch", { id: projectId }).then((config) => {
    state.config = config;
    renderProjects();
    renderHome();
  }).catch(() => {});
}

async function resumeSession(sessionId, directory, title) {
  if (!state.opencode?.installed) {
    toast("Primero descarga OpenCode.", "error");
    openOnboarding(1);
    return;
  }
  await createTerminal({
    cwd: directory,
    kind: "opencode",
    args: ["--session", sessionId],
    title: `Reanudar · ${title || baseName(directory)}`,
  });
}

async function closeTerminal(localId) {
  const tab = state.terminals.find((t) => t.localId === localId);
  if (!tab) return;
  const doClose = async () => {
    if (tab.ptyId && !tab.exited) {
      try { await api("pty_kill", { id: tab.ptyId }); } catch { /* ya terminó */ }
    }
    try { tab.term.dispose(); } catch { /* noop */ }
    tab.pane.remove();
    state.terminals = state.terminals.filter((t) => t.localId !== localId);
    ptyOutputBuffer.clear();
    if (state.activeTerminal === localId) {
      state.activeTerminal = state.terminals[state.terminals.length - 1]?.localId || null;
    }
    const next = activeTab();
    if (next) {
      next.pane.classList.add("active");
      switchTerminal(next.localId);
    } else {
      $("#terminal-empty")?.classList.remove("hidden");
    }
    renderTerminalTabs();
    renderAll();
  };
  if (!tab.exited) {
    openConfirm("Cerrar terminal", "Se cerrará esta terminal y el proceso que esté ejecutándose.", doClose);
  } else {
    await doClose();
  }
}

async function restartTerminal(localId) {
  const tab = state.terminals.find((t) => t.localId === localId);
  if (!tab) return;
  const options = { projectId: tab.projectId, cwd: tab.cwd, kind: tab.kind, args: tab.args, title: tab.title };
  await closeTerminalImmediate(localId);
  await createTerminal(options);
}

async function closeTerminalImmediate(localId) {
  const tab = state.terminals.find((t) => t.localId === localId);
  if (!tab) return;
  if (tab.ptyId && !tab.exited) {
    try { await api("pty_kill", { id: tab.ptyId }); } catch { /* noop */ }
  }
  try { tab.term.dispose(); } catch { /* noop */ }
  tab.pane.remove();
  state.terminals = state.terminals.filter((t) => t.localId !== localId);
  if (state.activeTerminal === localId) {
    state.activeTerminal = state.terminals[state.terminals.length - 1]?.localId || null;
  }
  renderTerminalTabs();
}

function updateActivePaneVisibility() {
  state.terminals.forEach((t) => t.pane.classList.toggle("active", t.localId === state.activeTerminal));
}

// ---------- Navegación ----------

function switchView(view) {
  if (!VIEW_META[view]) return;
  state.activeView = view;
  $$(".view").forEach((section) => section.classList.toggle("active", section.id === `view-${view}`));
  renderSidebar();
  if (view === "sessions") loadSessions();
  if (view === "workspace") enterWorkspace();
  if (view === "terminal") {
    requestAnimationFrame(() => {
      updateActivePaneVisibility();
      fitActiveTerminal();
    });
  }
}

// ---------- GitHub ----------

function startGithubLogin() {
  state.github.formOpen = true;
  state.github.error = null;
  if (state.activeView !== "settings") switchView("settings");
  renderSettings();
  requestAnimationFrame(() => $("#github-token")?.focus());
}

function cancelGithubLogin() {
  if (state.github.busy) return;
  state.github.formOpen = false;
  state.github.error = null;
  renderSettings();
}

async function connectGithub() {
  if (state.github.busy) return;
  const input = $("#github-token");
  const token = input?.value?.trim() || "";
  if (!token) {
    state.github.error = "Escribe un token de acceso personal de GitHub.";
    renderSettings();
    requestAnimationFrame(() => $("#github-token")?.focus());
    return;
  }
  state.github.busy = true;
  state.github.error = null;
  const button = document.querySelector('[data-action="github-connect"]');
  if (button) {
    button.disabled = true;
    button.textContent = "Conectando…";
  }
  try {
    const status = await api("github_connect", { token });
    state.github.busy = false;
    applyGithubStatus(status);
    renderSettings();
    toast(`GitHub conectado como @${status.login}.`, "success");
  } catch (error) {
    state.github.busy = false;
    state.github.error = errMessage(error);
    renderSettings();
    const field = $("#github-token");
    if (field) {
      field.value = token;
      field.focus();
    }
  }
}

async function refreshGithub() {
  if (state.github.busy) return;
  state.github.busy = true;
  state.github.error = null;
  renderSettings();
  try {
    const status = await api("github_refresh");
    state.github.busy = false;
    applyGithubStatus(status);
    renderSettings();
    toast("Cuenta de GitHub verificada.", "success");
  } catch (error) {
    state.github.busy = false;
    state.github.error = errMessage(error);
    renderSettings();
  }
}

function askDisconnectGithub() {
  if (state.github.busy) return;
  openConfirm(
    "Desconectar GitHub",
    "Se borrará el token guardado en este equipo. Podrás volver a conectarlo cuando quieras.",
    async () => {
      try {
        const status = await api("github_disconnect");
        applyGithubStatus(status);
        state.github.formOpen = false;
        state.github.error = null;
        renderSettings();
        toast("Cuenta de GitHub desconectada.");
      } catch (error) {
        toast(errMessage(error), "error");
      }
    }
  );
}

async function openGithubTokenHelp() {
  try {
    await api("open_url", { url: "https://github.com/settings/tokens/new?scopes=repo&description=Tero" });
  } catch (error) {
    toast(errMessage(error), "error");
  }
}

// ---------- Ajustes ----------

async function updateSettings(patch, silent = true) {
  try {
    const config = await api("settings_update", { patch });
    state.config = config;
    applyTheme();
    renderAll();
    if (!silent) toast("Ajustes guardados.", "success");
  } catch (error) {
    toast(errMessage(error), "error");
  }
}

async function toggleAutostart(enabled) {
  const previous = !!state.config.startWithWindows;
  try {
    const config = await api("settings_update", { patch: { startWithWindows: enabled } });
    state.config = config;
    await api("set_autostart", { enabled });
    renderAll();
    toast(enabled ? "Tero se abrirá con Windows." : "Inicio automático desactivado.", "success");
  } catch (error) {
    state.config = { ...state.config, startWithWindows: previous };
    try {
      await api("settings_update", { patch: { startWithWindows: previous } });
    } catch {
      // Si tampoco se puede guardar, al menos restauramos la interfaz.
    }
    const checkbox = $("#setting-autostart");
    if (checkbox) checkbox.checked = previous;
    toast(errMessage(error), "error");
    renderAll();
  }
}

async function openStoredPath(path) {
  if (!path) return;
  try {
    await api("open_path", { path });
  } catch (error) {
    toast(errMessage(error), "error");
  }
}

// ---------- Eventos ----------

function bindEvents() {
  document.addEventListener("click", async (event) => {
    const actionEl = event.target.closest("[data-action]");
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    if (!action) return;

    // El botón de cerrar pestaña está dentro de la pestaña: evitamos que también la active.
    if (action === "close-terminal") {
      event.stopPropagation();
      await closeTerminal(actionEl.dataset.local);
      return;
    }

    switch (action) {
      case "nav":
        switchView(actionEl.dataset.view);
        break;
      case "goto-projects":
        switchView("projects");
        break;
      case "goto-sessions":
        switchView("sessions");
        break;
      case "add-project":
        await addProject();
        break;
      case "refresh":
        await refreshAll(true);
        break;
      case "reload-app":
        location.reload();
        break;
      case "reload-sessions":
        state.sessionsLoaded = false;
        await loadSessions(true);
        break;
      case "download-opencode":
      case "onboarding-download":
        await startDownload();
        break;
      case "launch-opencode":
        await launchProject(actionEl.dataset.project, "opencode");
        break;
      case "open-shell":
        await launchProject(actionEl.dataset.project, "shell");
        break;
      case "resume-session":
        await resumeSession(actionEl.dataset.id, actionEl.dataset.dir, actionEl.dataset.title);
        break;
      case "edit-project":
        openProjectModal(actionEl.dataset.project);
        break;
      case "open-workspace":
        openWorkspaceForProject(actionEl.dataset.project);
        break;
      case "workspace-tab":
        state.workspace.tab = actionEl.dataset.tab === "git" ? "git" : "files";
        if (state.workspace.tab === "git" && !state.workspace.git && !state.workspace.gitLoading) {
          loadWorkspaceGit();
        }
        renderWorkspace(true);
        break;
      case "workspace-entry":
        await toggleWorkspaceEntry(actionEl.dataset.path, actionEl.dataset.dir === "1");
        break;
      case "workspace-retry":
        await loadWorkspaceDir(actionEl.dataset.path || "", true);
        break;
      case "workspace-diff":
        await openWorkspaceDiff({
          path: actionEl.dataset.path,
          staged: actionEl.dataset.staged === "1",
          untracked: actionEl.dataset.untracked === "1",
          status: actionEl.dataset.status,
        });
        break;
      case "workspace-refresh":
        await refreshWorkspaceView();
        break;
      case "workspace-reveal-root":
        await openStoredPath(workspaceProject()?.path);
        break;
      case "workspace-reveal":
        await revealWorkspacePath(actionEl.dataset.path || state.workspace.activeFile || state.workspace.activeDiff?.path || "");
        break;
      case "workspace-copy-path": {
        const path = actionEl.dataset.path || state.workspace.activeFile || state.workspace.activeDiff?.path || "";
        copyText(workspaceAbsolutePath(path) || path);
        break;
      }
      case "workspace-copy-diff":
        copyText(state.workspace.diff?.text || "");
        break;
      case "workspace-reload-file":
        if (state.workspace.activeFile) await openWorkspaceFile(state.workspace.activeFile);
        break;
      case "workspace-open":
        await openWorkspaceExternally(actionEl.dataset.path || state.workspace.activeFile, false);
        break;
      case "workspace-open-with":
        await openWorkspaceExternally(actionEl.dataset.path || state.workspace.activeFile, true);
        break;
      case "workspace-edit":
        startWorkspaceEdit();
        break;
      case "workspace-save":
        await saveWorkspaceFile();
        break;
      case "workspace-cancel-edit":
        cancelWorkspaceEdit();
        break;
      case "pdf-prev":
        if (state.workspace.pdfPage > 1) {
          state.workspace.pdfPage -= 1;
          renderWorkspace();
        }
        break;
      case "pdf-next":
        if (state.workspace.pdfPages && state.workspace.pdfPage < state.workspace.pdfPages) {
          state.workspace.pdfPage += 1;
          renderWorkspace();
        }
        break;
      case "pdf-zoom-in":
        state.workspace.pdfZoom = Math.min(3, (state.workspace.pdfZoom || 1) + 0.15);
        renderWorkspace();
        break;
      case "pdf-zoom-out":
        state.workspace.pdfZoom = Math.max(0.5, (state.workspace.pdfZoom || 1) - 0.15);
        renderWorkspace();
        break;
      case "pdf-fit":
        state.workspace.pdfZoom = 1;
        renderWorkspace();
        break;
      case "save-project-modal":
        await saveProjectModal();
        break;
      case "close-project-modal":
        closeProjectModal();
        break;
      case "pm-color":
        state.projectModal.color = actionEl.dataset.color;
        $$("#project-modal-body .color-dot").forEach((dot) => dot.classList.toggle("selected", dot.dataset.color === state.projectModal.color));
        break;
      case "pm-open-folder":
        await openStoredPath(actionEl.dataset.path);
        break;
      case "pm-remove":
        askRemoveProject();
        break;
      case "open-opencode-folder":
        try { await api("opencode_open_folder"); } catch (error) { toast(errMessage(error), "error"); }
        break;
      case "open-config-dir":
      case "open-data-dir":
        await openStoredPath(actionEl.dataset.path);
        break;
      case "github-login":
        startGithubLogin();
        break;
      case "github-cancel":
        cancelGithubLogin();
        break;
      case "github-connect":
        await connectGithub();
        break;
      case "github-refresh":
        await refreshGithub();
        break;
      case "github-disconnect":
        askDisconnectGithub();
        break;
      case "github-token-help":
        await openGithubTokenHelp();
        break;
      case "set-theme":
        await updateSettings({ theme: actionEl.dataset.theme });
        break;
      case "restart-onboarding":
        openOnboarding(0);
        break;
      case "onboarding-next":
        await onboardingNext();
        break;
      case "onboarding-back":
        if (state.onboarding.step > 0) {
          state.onboarding.step -= 1;
          renderOnboarding();
        }
        break;
      case "onboarding-skip":
        await skipOnboarding();
        break;
      case "onboarding-pick":
        await onboardingPickProject();
        break;
      case "new-shell-tab":
        newShellTab();
        break;
      case "new-opencode-tab":
        newOpenCodeTab();
        break;
      case "terminal-tab":
        switchTerminal(actionEl.dataset.local);
        break;
      case "restart-terminal":
        await restartTerminal(actionEl.dataset.local);
        break;
      case "close-confirm":
        closeConfirm();
        break;
      default:
        break;
    }
  });

  document.addEventListener("change", async (event) => {
    const target = event.target;
    if (target.id === "setting-shell") {
      await updateSettings({ defaultShell: target.value });
    } else if (target.id === "setting-scrollback") {
      await updateSettings({ scrollback: Number(target.value) || 5000 });
    } else if (target.id === "setting-autostart") {
      await toggleAutostart(target.checked);
    } else if (target.id === "workspace-project") {
      workspaceProjectChanged(target.value);
    }
  });

  document.addEventListener("input", (event) => {
    if (event.target.id === "project-search") {
      state.projectSearch = event.target.value;
      renderProjects();
    } else if (event.target.id === "session-search") {
      state.sessionSearch = event.target.value;
      renderSessions();
    } else if (event.target.id === "workspace-textarea") {
      const ws = state.workspace;
      ws.editDraft = event.target.value;
      ws.editDirty = ws.editDraft !== ws.editOriginal;
      updateEditUi();
    }
  });

  $("#confirm-action").addEventListener("click", runConfirm);

  $("#project-modal").addEventListener("click", (event) => {
    if (event.target === $("#project-modal")) closeProjectModal();
  });
  $("#confirm-modal").addEventListener("click", (event) => {
    if (event.target === $("#confirm-modal")) closeConfirm();
  });

  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey && event.shiftKey && event.code === "KeyE") {
      event.preventDefault();
      switchView("workspace");
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "s"
      && state.activeView === "workspace" && state.workspace.editing) {
      event.preventDefault();
      saveWorkspaceFile();
      return;
    }
    if (event.target.id === "workspace-textarea" && event.key === "Tab") {
      event.preventDefault();
      const area = event.target;
      const start = area.selectionStart;
      const end = area.selectionEnd;
      area.value = `${area.value.slice(0, start)}  ${area.value.slice(end)}`;
      area.selectionStart = start + 2;
      area.selectionEnd = start + 2;
      const ws = state.workspace;
      ws.editDraft = area.value;
      ws.editDirty = ws.editDraft !== ws.editOriginal;
      updateEditUi();
      return;
    }
    if (event.target.id === "github-token" && event.key === "Enter") {
      event.preventDefault();
      connectGithub();
      return;
    }
    if (event.key !== "Escape") return;
    if (!$("#confirm-modal").classList.contains("hidden")) {
      closeConfirm();
    } else if (!$("#project-modal").classList.contains("hidden")) {
      closeProjectModal();
    } else if (state.onboarding.open) {
      skipOnboarding();
    } else if (state.activeView === "workspace" && state.workspace.editing) {
      cancelWorkspaceEdit();
    }
  });

  const stage = $("#terminal-stage");
  if (stage) {
    new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.activeView === "terminal") fitActiveTerminal();
      }, 90);
    }).observe(stage);
  }
  window.addEventListener("resize", () => {
    if (state.activeView === "terminal") {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(fitActiveTerminal, 90);
    }
  });
  window.addEventListener("focus", () => {
    if (state.activeView === "workspace" && Date.now() - state.workspace.lastGitAt > 4000) {
      loadWorkspaceGit();
    }
  });
}

function bindTauriEvents() {
  const appWindow = window.__TAURI__?.window?.getCurrentWindow?.();
  if (appWindow?.onCloseRequested) {
    appWindow.onCloseRequested((event) => {
      if (state.allowClose) return;
      const active = state.terminals.filter((tab) => !tab.exited).length;
      const dirty = state.workspace.editing && state.workspace.editDirty;
      if (!active && !dirty) {
        state.allowClose = true;
        return;
      }
      event.preventDefault();
      const parts = [];
      if (active) {
        parts.push(`Hay ${active} terminal${active === 1 ? "" : "es"} con un proceso activo. Al cerrar Tero también se cerrarán.`);
      }
      if (dirty) {
        parts.push(`Hay cambios sin guardar en ${baseName(state.workspace.activeFile || "el archivo actual")}. Se perderán al cerrar.`);
      }
      openConfirm(
        "Cerrar Tero",
        parts.join(" "),
        async () => {
          state.allowClose = true;
          try {
            await appWindow.close();
          } catch {
            state.allowClose = false;
          }
        }
      );
    });
  }

  listen("pty-output", (event) => {
    const { id, data } = event.payload || {};
    if (id && data) handlePtyOutput(id, data);
  });

  listen("pty-exit", (event) => {
    const { id } = event.payload || {};
    if (id) markPtyExited(id);
  });

  listen("opencode-progress", (event) => {
    const payload = event.payload || {};
    state.download.active = true;
    state.download.error = null;
    state.download.phase = payload.phase === "extract" ? "Extrayendo…" : payload.phase === "verify" ? "Verificando…" : "Descargando…";
    state.download.percent = Number(payload.percent) || 0;
    updateDownloadUI();
    if (state.onboarding.open) {
      const phase = $("#onboarding-download-phase");
      if (phase) phase.textContent = `${state.download.phase} · ${state.download.percent}%`;
    }
  });

  listen("opencode-installed", (event) => {
    const payload = event.payload || {};
    toast(`OpenCode ${payload.version || ""} instalado.`.replace(" .", "."), "success");
    state.download.active = false;
    state.download.error = null;
    state.download.percent = 100;
    updateDownloadUI();
    setTimeout(() => {
      state.download.percent = 0;
      state.download.phase = "";
      updateDownloadUI();
    }, 2500);
    refreshOpenCodeStatus();
  });

  listen("opencode-install-error", (event) => {
    state.download.active = false;
    state.download.error = String(event.payload || "No se pudo descargar OpenCode.");
    updateDownloadUI();
    renderAll();
    toast(state.download.error, "error");
  });

  listen("opencode-changed", (event) => {
    if (event.payload) state.opencode = event.payload;
    state.download.active = false;
    if (state.opencode?.installed) state.download.error = null;
    updateDownloadUI();
    renderAll();
  });

  listen("usage-changed", () => scheduleUsageRefresh());
}

window.addEventListener("DOMContentLoaded", init);
