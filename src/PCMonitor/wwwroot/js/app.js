import { ApiError, logIn, logOut, openSession, requestShutdown, requestSignOut, requestSleep } from "./api.js";
import { create, icon, setText } from "./dom.js";
import { createSecureGuide } from "./settings.js";
import { createSheet } from "./sheet.js";
import { createState } from "./state.js";
import { createStream } from "./stream.js";
import { buildFocus, buildSection, describeAlert, listSections, sectionOf } from "./views.js";

const find = (selector) => document.querySelector(selector);
const dashboard = find("#dashboard");
const login = find("#login");
const sheetBody = find("#sheetBody");
const navBar = find("#navBar");
const refreshButton = find("#refreshButton");
const settingsButton = find("#settingsButton");
const confirmDialog = find("#confirmDialog");
const offlineText = "Puede estar apagado, suspendido o sin conexión. Desde aquí no se puede encender.";

const powerOptions = {
  sleep: {
    title: "¿Suspender el PC?",
    text: "Se cortará la conexión. Para volver a verlo tendrás que despertarlo desde el propio PC.",
    accept: "Suspender",
    progress: "Suspendiendo el PC",
    request: requestSleep
  },
  shutdown: {
    title: "¿Apagar el PC?",
    text: "No podrás encenderlo desde aquí. Si un programa tiene cambios sin guardar, Windows puede detener el apagado.",
    accept: "Apagar",
    progress: "Apagando el PC",
    request: requestShutdown
  },
  signout: {
    title: "¿Cerrar la sesión de Windows?",
    text: "Se cerrarán los programas abiertos en el PC y puedes perder los cambios sin guardar. PCMonitor seguirá funcionando.",
    accept: "Cerrar sesión",
    progress: "Cerrando la sesión de Windows",
    detail: "El PC seguirá encendido.",
    request: requestSignOut
  }
};

const state = createState();
let sections = new Map();
let activeSection = "summary";
let sectionBeforeSettings = "summary";
let focus = null;
let liveState = "connecting";
let tower = null;
let isTowerRequested = false;
const motionKey = "pcmonitor.motion";
let motion = null;
let powerNotice = null;
let noticeTimer = 0;

const sheet = createSheet({
  sheet: find("#sheet"),
  header: find("#sheetHeader"),
  handle: find("#sheetHandle"),
  onResize: () => tower?.resize()
});

function showNotice(title, detail, durationMs) {
  powerNotice = { title, detail };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    powerNotice = null;
    renderStatus();
  }, durationMs);
  renderStatus();
}

function renderStatus() {
  const badge = find("#statusBadge");
  const live = find("#liveBadge");
  const texts = { live: "En directo", connecting: "Conectando", offline: "Sin conexión" };
  live.dataset.live = liveState;
  setText(live, texts[liveState]);
  dashboard.classList.toggle("isStale", liveState !== "live");
  sheetBody.querySelectorAll("[data-power]").forEach((button) => { button.disabled = liveState !== "live"; });

  let status = "waiting";
  let title = "Conectando";
  let detail = "Esperando la primera lectura";
  let iconName = "other";
  if (powerNotice) {
    ({ title, detail } = powerNotice);
  } else if (liveState === "offline") {
    title = "El PC no responde";
    detail = offlineText;
    iconName = "alert";
  } else if (liveState === "live") {
    ({ status } = state);
    iconName = status === "ok" ? "check" : "alert";
    title = status === "ok" ? "Todo en orden" : status === "critical" ? "Alerta" : "Atención";
    detail = status === "ok" ? "Temperaturas dentro de lo normal" : state.alerts.map(describeAlert).join(". ");
    if (status === "ok" && !state.components.some((component) => component.kind === "cpu" && component.temperature !== null)) {
      detail = "Sin lectura de temperatura de la CPU";
    }
  }
  badge.dataset.status = status;
  find("#statusIcon").setAttribute("href", `#icon-${iconName}`);
  setText(find("#statusTitle"), title);
  setText(find("#statusDetail"), detail);
}

function closeFocus() {
  focus?.root.remove();
  focus = null;
}

// With a component, the panel shows only that one in full detail until "Volver".
function openSection(id, componentId) {
  const component = componentId && state.components.find((candidate) => candidate.id === componentId);
  const origin = focus?.origin ?? activeSection;
  if (id === "settings" && origin !== "settings") sectionBeforeSettings = origin;
  closeFocus();
  activeSection = sections.has(id) ? id : "summary";
  if (component) {
    const view = buildFocus(component, state, () => openSection(origin));
    focus = { componentId, origin, update: view.update, root: create("div", {}, view.nodes) };
    sheetBody.append(focus.root);
  }
  for (const [sectionId, section] of sections) {
    section.root.hidden = focus !== null || sectionId !== activeSection;
    section.button.toggleAttribute("aria-current", false);
  }
  sections.get(activeSection).button.setAttribute("aria-current", "page");
  if (state.driver) updateSection();
  sheetBody.scrollTop = 0;
  tower?.setSelected(focus?.componentId ?? null);
  if ((focus || activeSection !== "summary") && sheet.position === "peek") sheet.moveTo("half");
}

const closeSettings = () => openSection(sectionBeforeSettings);

const updateSection = () => (focus ?? sections.get(activeSection))?.update();

function renderLayout() {
  const handlers = { onOpen: openSection, onPower: confirmPower, onSignOut: signOut, onSignedOut: showLogin, onCloseSettings: closeSettings };
  sections = new Map(listSections(state).map((definition) => {
    const view = buildSection(definition.id, state, handlers);
    const root = create("div", { hidden: "" }, view.nodes);
    const button = create("button", { type: "button", "aria-label": definition.label ?? definition.name, onClick: () => openSection(definition.id) }, icon(definition.icon), definition.name);
    return [definition.id, { root, button, update: view.update }];
  }));
  navBar.replaceChildren(...[...sections.values()].map((section) => section.button));
  // The settings open from the top bar, so they have no place in the bottom one.
  const settings = buildSection("settings", state, handlers);
  sections.set("settings", { root: create("div", { hidden: "" }, settings.nodes), button: settingsButton, update: settings.update });
  settingsButton.disabled = false;
  sheetBody.replaceChildren(...[...sections.values()].map((section) => section.root));
  setText(find("#hostName"), state.layout.hostName);
  setText(find("#appVersion"), `v${state.layout.version}`);
  const { componentId, origin } = focus ?? {};
  closeFocus();
  openSection(activeSection, componentId);
  if (focus) focus.origin = origin;
  tower?.setComponents(state);
}

// The 3D library is the heaviest file: the numbers appear first and the tower joins later.
async function loadTower() {
  if (isTowerRequested) return;
  isTowerRequested = true;
  const container = find("#tower");
  try {
    const { createTower } = await import("./tower.js");
    tower = createTower(container, { onSelect: (component) => component ? openSection(sectionOf(component.kind), component.id) : openSection("fans") });
    tower.setMotion(motion);
    tower.setMode(find("#heatMode").getAttribute("aria-pressed") === "true" ? "heat" : "lights");
    tower.setComponents(state);
    tower.update(state);
  } catch (error) {
    console.error(error);
    container.replaceChildren(create("p", { className: "towerNotice" }, "La vista 3D no está disponible en este navegador."));
  }
}

const stream = createStream({
  onLayout(layout, history) {
    state.applyLayout(layout, history);
    renderLayout();
  },
  onTick(tick) {
    state.applyTick(tick);
    refreshButton.classList.remove("isBusy");
    updateSection();
    renderStatus();
    tower?.update(state);
    loadTower();
  },
  onState(nextState) {
    if (nextState === liveState) return;
    liveState = nextState;
    if (nextState === "offline") refreshButton.classList.remove("isBusy");
    renderStatus();
  },
  onSignedOut: showLogin
});

function showDashboard() {
  login.hidden = true;
  dashboard.hidden = false;
  sheet.moveTo("half");
  renderStatus();
  stream.start();
}

function showLogin() {
  stream.stop();
  dashboard.hidden = true;
  login.hidden = false;
}

async function signOut() {
  try {
    await logOut();
    showLogin();
  } catch {
    showNotice("No se pudo cerrar la sesión", "Comprueba la conexión e inténtalo de nuevo.", 5000);
  }
}

function confirmPower(action) {
  const option = powerOptions[action];
  setText(find("#confirmTitle"), option.title);
  setText(find("#confirmText"), option.text);
  setText(find("#confirmAccept"), option.accept);
  confirmDialog.dataset.action = action;
  confirmDialog.showModal();
}

find("#confirmCancel").addEventListener("click", () => confirmDialog.close());
find("#confirmAccept").addEventListener("click", async () => {
  const option = powerOptions[confirmDialog.dataset.action];
  confirmDialog.close();
  try {
    await option.request();
    showNotice(option.progress, option.detail ?? "La conexión se cortará en unos segundos.", 15000);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) showLogin();
    else showNotice("No se pudo completar", error.status === 409 ? "Ya hay una acción en marcha." : "El PC no aceptó la petición.", 6000);
  }
});

find("#loginForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = find("#tokenInput");
  const message = find("#loginError");
  const button = find("#loginForm button");
  setText(message, "");
  button.disabled = true;
  try {
    await logIn(input.value);
    input.value = "";
    input.blur();
    showDashboard();
  } catch (error) {
    const texts = { 401: "El token no es correcto.", 429: "Demasiados intentos. Espera un minuto." };
    setText(message, texts[error.status] ?? "No se pudo conectar con el PC.");
  } finally {
    button.disabled = false;
  }
});
find("#showToken").addEventListener("change", (event) => { find("#tokenInput").type = event.target.checked ? "text" : "password"; });

function setTowerMode(mode) {
  find("#lightsMode").setAttribute("aria-pressed", String(mode === "lights"));
  find("#heatMode").setAttribute("aria-pressed", String(mode === "heat"));
  find("#heatLegend").hidden = mode !== "heat";
  tower?.setMode(mode);
}

function setMotion(nextMotion) {
  motion = nextMotion;
  const isPaused = motion === "off";
  document.documentElement.classList.toggle("isMotionPaused", isPaused);
  find("#motionIcon").setAttribute("href", isPaused ? "#icon-play" : "#icon-pause");
  find("#motionButton").setAttribute("aria-label", isPaused ? "Reanudar la animación" : "Pausar la animación");
  tower?.setMotion(motion);
}

find("#motionButton").addEventListener("click", () => {
  setMotion(motion === "off" ? "on" : "off");
  localStorage.setItem(motionKey, motion);
});
setMotion(localStorage.getItem(motionKey));
find("#lightsMode").addEventListener("click", () => setTowerMode("lights"));
find("#heatMode").addEventListener("click", () => setTowerMode("heat"));
find("#recenterButton").addEventListener("click", () => tower?.recenter());
// The same button opens the settings and closes them.
settingsButton.addEventListener("click", () => activeSection === "settings" ? closeSettings() : openSection("settings"));
refreshButton.addEventListener("click", () => {
  refreshButton.classList.add("isBusy");
  stream.start();
});

async function begin() {
  try {
    await openSession();
    showDashboard();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      showLogin();
      return;
    }
    // Without an answer the live view keeps retrying on its own.
    showDashboard();
  }
}

find("#loginForm").append(createSecureGuide());
begin();
