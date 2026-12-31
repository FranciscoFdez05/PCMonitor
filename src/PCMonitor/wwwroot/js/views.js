import { create, icon, setText } from "./dom.js";
import { createChart, createSparkline } from "./charts.js";
import { fanReading, fanText, formatDegrees, formatDuration, formatNumber, formatPercent, formatRpm, formatSensor, formatWatts, hasChipset, kindName, sensorName, shortName } from "./format.js";
import { createSettings } from "./settings.js";
import { findRadiatorFan, temperatureStatus } from "./state.js";
import { towerLayout } from "./towerLayout.js";

const typeOrder = ["Temperature", "Load", "Power", "Clock", "Fan", "Control", "Voltage", "Current", "Data", "SmallData", "Throughput", "Level", "Factor"];
const typeNames = {
  Temperature: "Temperaturas", Load: "Uso", Power: "Consumo", Clock: "Frecuencias", Fan: "Ventiladores", Control: "Control de ventiladores",
  Voltage: "Voltajes", Current: "Corriente", Data: "Datos", SmallData: "Memoria", Throughput: "Transferencia", Level: "Nivel", Factor: "Contadores"
};

const componentTitle = (component) => component.kind === "memory"
  ? [component.moduleCount > 0 ? `${component.moduleCount} módulos` : "", component.name].filter(Boolean).join(" · ")
  : shortName(component.name);

function capacity(gigabytes) {
  return gigabytes >= 1000 ? `${formatNumber(gigabytes / 1000, 1)} TB` : `${formatNumber(gigabytes)} GB`;
}

function rowFacts(component) {
  if (component.kind === "cooling") return component.rpm === null ? "Sin lectura de la bomba" : `Bomba ${formatNumber(component.rpm)} RPM`;
  if (component.kind === "memory") return `${formatNumber(component.used, 1)} de ${formatNumber(component.total, 1)} GB`;
  if (component.kind === "disk") return component.total ? `${capacity(component.used)} de ${capacity(component.total)}` : "";
  if (component.kind === "board") return hasChipset(component) ? "Chipset" : "";
  return [formatPercent(component.load), component.power === null ? null : formatWatts(component.power)].filter(Boolean).join(" · ");
}

function rowRatio(component) {
  if (component.kind === "disk") return component.total ? component.used / component.total : null;
  return component.load === null ? null : component.load / 100;
}

function createComponentRow(component, onOpen) {
  const hasTemperature = component.kind !== "memory";
  const metric = hasTemperature ? "temperature" : "load";
  const facts = create("span", { className: "rowFacts" });
  const fill = create("i");
  const bar = create("span", { className: "rowBar" }, fill);
  const spark = createSparkline(metric);
  const value = create("span", { className: "rowValue" });
  const node = create("button", { type: "button", className: "componentRow", onClick: onOpen },
    icon(component.kind),
    create("span", {},
      create("span", { className: "rowName" }, create("b", {}, kindName(component.kind)), create("span", {}, componentTitle(component))),
      facts, bar),
    spark.node, value);
  return {
    node,
    update() {
      setText(facts, rowFacts(component));
      const ratio = rowRatio(component);
      bar.hidden = ratio === null;
      fill.style.transform = `scaleX(${Math.min(1, ratio ?? 0)})`;
      spark.update(component.history[metric]);
      setText(value, hasTemperature ? formatDegrees(component.temperature) : formatPercent(component.load));
      value.dataset.status = temperatureStatus(component);
    }
  };
}

const statusNames = { ok: "Normal", warning: "Alta", critical: "Crítica" };
const isPump = (fan) => fan.sourceKind === "cooling" && fan.name === "Pump";

function createFansRow(state, onOpen) {
  const facts = create("span", { className: "rowFacts" });
  const value = create("span", { className: "rowValue" });
  const node = create("button", { type: "button", className: "componentRow isFans", onClick: onOpen },
    icon("fans"),
    create("span", {}, create("span", { className: "rowName" }, create("b", {}, "Ventiladores")), facts),
    value);
  return {
    node,
    update() {
      const fans = state.fans.filter((fan) => !isPump(fan));
      const count = (name) => fans.filter((fan) => fan.state === name).length;
      const parts = [`${count("spinning")} girando`];
      if (count("stopped") > 0) parts.push(`${count("stopped")} parados`);
      if (count("noSignal") > 0) parts.push(`${count("noSignal")} sin señal`);
      setText(facts, parts.join(" · "));
      const fastest = Math.max(0, ...fans.map((fan) => fan.rpm));
      if (fastest > 0) value.replaceChildren(formatNumber(fastest), create("small", {}, "RPM máx."));
      else value.replaceChildren("–");
    }
  };
}

function createDriverBanner(state) {
  const title = create("strong");
  const text = create("span");
  const node = create("div", { className: "banner", hidden: "" }, title, text);
  return {
    node,
    update() {
      const { isAdministrator, isPawnIoInstalled } = state.driver;
      node.hidden = isAdministrator && isPawnIoInstalled;
      if (!isPawnIoInstalled) {
        setText(title, "Falta el driver PawnIO");
        setText(text, "Sin él no se leen la temperatura ni el consumo de la CPU, ni los sensores de la placa. Ejecuta de nuevo el instalador en el PC.");
      } else if (!isAdministrator) {
        setText(title, "Faltan permisos de administrador");
        setText(text, "El programa no se ejecuta como administrador y algunos sensores no están disponibles. Usa el servicio instalado.");
      }
    }
  };
}

function createSensorLists(component, { skipTypes = [], isCollapsed = true, hasRanges = false } = {}) {
  const entries = component.sensors.map((sensor, index) => ({ ...sensor, index }));
  const types = [...new Set(entries.map((entry) => entry.type))]
    .filter((type) => !skipTypes.includes(type))
    .sort((left, right) => typeOrder.indexOf(left) - typeOrder.indexOf(right));
  const updaters = [];
  const nodes = types.map((type) => {
    const list = create("dl", { className: "factList" });
    for (const entry of entries.filter((candidate) => candidate.type === type)) {
      const value = create("span");
      const range = hasRanges ? create("small") : null;
      list.append(create("div", {}, create("dt", {}, sensorName(entry.name)), create("dd", {}, value, range)));
      updaters.push(() => {
        setText(value, formatSensor(type, component.values[entry.index]));
        const seen = component.ranges[entry.index];
        if (range) setText(range, seen ? `mín. ${formatSensor(type, seen.low)} · máx. ${formatSensor(type, seen.high)}` : "");
      });
    }
    return create("div", {}, create("h3", {}, typeNames[type] ?? type), list);
  });
  const node = isCollapsed
    ? create("details", {}, create("summary", {}, "Todos los sensores"), nodes)
    : create("div", {}, nodes);
  return {
    node,
    hasContent: nodes.length > 0,
    update() {
      if (!isCollapsed || node.open) updaters.forEach((update) => update());
    }
  };
}

function createFactList(facts) {
  const rows = facts.map(([name, read]) => {
    const value = create("dd");
    const row = create("div", {}, create("dt", {}, name), value);
    return { row, update: () => {
      const text = read();
      row.hidden = text === null;
      if (text !== null) setText(value, text);
    } };
  });
  return {
    node: create("dl", { className: "factList" }, rows.map(({ row }) => row)),
    update: () => rows.forEach(({ update }) => update())
  };
}

function createCoreGrid(component) {
  const cores = new Map();
  component.sensors.forEach((sensor, index) => {
    const match = /^CPU Core #(\d+)( Thread #\d+)?$/.exec(sensor.name);
    if (!match || !["Load", "Temperature", "Clock"].includes(sensor.type)) return;
    const core = cores.get(match[1]) ?? { Load: [], Temperature: [], Clock: [] };
    core[sensor.type].push(index);
    cores.set(match[1], core);
  });
  if (cores.size === 0) return null;
  const mean = (indexes) => {
    const values = indexes.map((index) => component.values[index]).filter((value) => value !== null && value !== undefined);
    return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  const cells = [...cores].map(([number, core]) => {
    const load = create("b");
    const facts = create("span");
    return {
      node: create("div", { className: "coreCell" }, `Núcleo ${number}`, load, facts),
      update() {
        setText(load, formatPercent(mean(core.Load)));
        const clock = mean(core.Clock);
        const temperature = mean(core.Temperature);
        setText(facts, [temperature === null ? null : formatDegrees(temperature), clock === null ? null : `${formatNumber(clock / 1000, 1)} GHz`].filter(Boolean).join(" · "));
      }
    };
  });
  return {
    node: create("div", {}, create("h3", {}, "Núcleos"), create("div", { className: "coreGrid" }, cells.map((cell) => cell.node))),
    update: () => cells.forEach((cell) => cell.update())
  };
}

function sensorReader(component, type, name) {
  const index = component.sensors.findIndex((sensor) => sensor.type === type && sensor.name === name);
  return () => {
    const value = component.values[index];
    return index < 0 || value === null || value === undefined ? null : formatSensor(type, value);
  };
}

// The six fans of the radiator, by face. Each face shares one reading.
const radiatorFacts = (state) => [["Delanteros", "front"], ["Traseros", "rear"]].map(([name, face]) => {
  const { brand, count } = towerLayout.radiatorFans[face];
  return [`${name} · ${count} ${brand}`, () => fanReading(findRadiatorFan(state, face))];
});

function componentFacts(component, state) {
  if (component.kind === "gpu") {
    return [
      ["Memoria de vídeo", () => component.total ? `${formatNumber(component.used / 1024, 1)} de ${formatNumber(component.total / 1024)} GB` : null],
      ["Punto más caliente", sensorReader(component, "Temperature", "GPU Hot Spot")],
      ["Frecuencia del núcleo", sensorReader(component, "Clock", "GPU Core")],
      ["Frecuencia de la memoria", sensorReader(component, "Clock", "GPU Memory")]
    ];
  }
  if (component.kind === "cooling") {
    return [["Bomba", () => component.rpm === null ? null : `${formatNumber(component.rpm)} RPM`], ...radiatorFacts(state)];
  }
  if (component.kind === "memory") {
    return [["En uso", () => `${formatNumber(component.used, 1)} de ${formatNumber(component.total, 1)} GB`]];
  }
  if (component.kind === "board") {
    return [
      ["Chipset (PCH)", sensorReader(component, "Temperature", "Chipset")],
      ["Placa base", sensorReader(component, "Temperature", "Motherboard")],
      ["Zócalo de la CPU", sensorReader(component, "Temperature", "CPU Socket")]
    ];
  }
  if (component.kind === "disk") {
    return [
      ["Espacio usado", () => component.total ? `${capacity(component.used)} de ${capacity(component.total)}` : null],
      ["Actividad", sensorReader(component, "Load", "Total Activity")],
      ["Lectura", sensorReader(component, "Throughput", "Read Rate")],
      ["Escritura", sensorReader(component, "Throughput", "Write Rate")],
      ["Vida útil restante", sensorReader(component, "Level", "Life")]
    ];
  }
  return [];
}

// Headline numbers of a component, at a glance.
function createTiles(component) {
  const tiles = [
    ["Temperatura", () => component.temperature === null || component.temperature === undefined ? null : formatDegrees(component.temperature),
      () => component.warningTemperature ? `${statusNames[temperatureStatus(component)]} · aviso a ${formatDegrees(component.warningTemperature)}` : "", true],
    [component.kind === "disk" ? "Actividad" : "Uso", () => component.load === null || component.load === undefined ? null : formatPercent(component.load), () => ""],
    ["Consumo", () => component.power === null || component.power === undefined ? null : formatWatts(component.power), () => ""],
    ["Bomba", () => component.rpm === null || component.rpm === undefined ? null : formatRpm(component.rpm), () => component.rpm > 0 ? "Girando" : "Parada"],
    ["Ocupado", () => component.kind !== "cpu" && component.total ? formatPercent(component.used / component.total * 100) : null,
      () => component.kind === "gpu" ? "Memoria de vídeo" : component.kind === "memory" ? `${formatNumber(component.total - component.used, 1)} GB libres` : `${capacity(component.total - component.used)} libres`]
  ].map(([name, read, describe, hasStatus]) => {
    const value = create("b");
    const note = create("small");
    const node = create("div", { className: "tile" }, create("span", {}, name), value, note);
    return { node, update() {
      const text = read();
      node.hidden = text === null;
      if (text === null) return;
      setText(value, text);
      setText(note, describe());
      if (hasStatus) value.dataset.status = temperatureStatus(component);
    } };
  });
  return { node: create("div", { className: "tileGrid" }, tiles.map((tile) => tile.node)), update: () => tiles.forEach((tile) => tile.update()) };
}

// Each fan with its speed. The icon turns faster with more RPM and stays still without a signal.
function createFanList(state, readFans, nameOf = (fan) => sensorName(fan.name)) {
  const node = create("div", { className: "fanList" });
  let signature = "";
  let updaters = [];
  return {
    node,
    update() {
      const fans = readFans();
      const nextSignature = fans.map((fan) => fan.id).join();
      if (nextSignature !== signature) {
        signature = nextSignature;
        const rows = fans.map(({ id, name }) => {
          const wheel = icon("fans");
          const value = create("b");
          const facts = create("small");
          const fill = create("i");
          let period = "";
          return {
            node: create("div", { className: "fanRow" }, wheel, create("span", {}, nameOf({ id, name }), facts, create("span", { className: "rowBar" }, fill)), value),
            update() {
              const fan = state.fans.find((candidate) => candidate.id === id);
              if (!fan) return;
              // Rounded, because changing the duration on every reading makes the wheel jump.
              const nextPeriod = fan.rpm > 0 ? `${(1 / (0.3 + Math.min(1, Math.round(fan.rpm / 250) * 250 / 3000))).toFixed(2)}s` : "";
              if (nextPeriod !== period) {
                period = nextPeriod;
                wheel.classList.toggle("isTurning", period !== "");
                wheel.style.animationDuration = period;
              }
              setText(value, fanText(fan));
              value.dataset.state = fan.state;
              setText(facts, fan.control === null || fan.control === undefined ? "" : `Potencia ${formatPercent(fan.control)}`);
              fill.style.transform = `scaleX(${Math.min(1, fan.rpm / 3000)})`;
            }
          };
        });
        updaters = rows.map((row) => row.update);
        node.replaceChildren(...rows.map((row) => row.node));
      }
      updaters.forEach((update) => update());
    }
  };
}

function createDetail(component, state, { isFocused = false } = {}) {
  const { historySize: size, intervalMs } = state.layout;
  const charts = [];
  const addChart = (metric, title, format, domain) => charts.push({ metric, chart: createChart({ title, metric, format, size, intervalMs, domain }) });
  if (component.kind !== "memory" && component.kind !== "other") {
    const title = component.kind === "cooling" ? "Temperatura del líquido" : hasChipset(component) ? "Temperatura del chipset" : "Temperatura";
    addChart("temperature", title, (value) => value === null || value === undefined ? "–" : `${formatNumber(value)} °C`, [20, component.kind === "cooling" ? 60 : 100]);
  }
  if (["cpu", "gpu", "memory"].includes(component.kind)) addChart("load", "Uso", formatPercent, [0, 100]);
  if (["cpu", "gpu"].includes(component.kind)) addChart("power", "Consumo", formatWatts);

  if (component.kind === "cooling") addChart("rpm", "Velocidad de la bomba", formatRpm);

  const tiles = isFocused ? createTiles(component) : null;
  const ownFans = () => state.fans.filter((fan) => component.kind === "board" ? fan.sourceKind === "board" && fan.state !== "noSignal"
    : fan.sourceKind === component.kind && fan.source === component.name);
  const fans = createFanList(state, ownFans);
  const fanBlock = create("div", { hidden: "" }, create("h3", {}, "Ventiladores"), fans.node);
  const facts = createFactList(componentFacts(component, state));
  const cores = component.kind === "cpu" ? createCoreGrid(component) : null;
  const sensors = createSensorLists(component, { isCollapsed: !isFocused, hasRanges: isFocused });
  const node = create("section", { className: "detailBlock", "data-component": component.id },
    create("h2", { className: "sectionTitle" }, kindName(component.kind)),
    create("p", { className: "sectionModel" }, component.kind === "memory" ? componentTitle(component) : component.name),
    tiles?.node,
    fanBlock,
    charts.map(({ chart }) => chart.node),
    facts.node,
    cores?.node,
    isFocused && sensors.hasContent ? create("p", { className: "note" }, "Mínimos y máximos desde que abriste esta página.") : null,
    sensors.hasContent ? sensors.node : null);
  return {
    node,
    update() {
      tiles?.update();
      fanBlock.hidden = ownFans().length === 0;
      if (!fanBlock.hidden) fans.update();
      for (const { metric, chart } of charts) {
        const values = component.history[metric];
        chart.node.hidden = values.every((value) => value === null || value === undefined);
        if (!chart.node.hidden) chart.update(values);
      }
      facts.update();
      cores?.update();
      sensors.update();
    }
  };
}

function createFansView(state) {
  const list = create("div");
  const radiator = createFactList(radiatorFacts(state));
  const radiatorBlock = create("div", {}, create("h3", {}, "Radiador"), radiator.node);
  let signature = "";
  let updaters = [];

  function rebuild() {
    const groups = Map.groupBy(state.fans, (fan) => fan.source);
    updaters = [];
    list.replaceChildren(...[...groups].map(([source, fans]) => {
      const visible = fans.filter((fan) => fan.state !== "noSignal" || fan.sourceKind !== "board");
      const silentCount = fans.length - visible.length;
      const ids = new Set(visible.map((fan) => fan.id));
      const rows = createFanList(state, () => state.fans.filter((fan) => ids.has(fan.id)));
      updaters.push(rows.update);
      return create("div", {},
        create("h3", {}, fans[0].sourceKind === "board" ? "Placa base" : shortName(source)),
        rows.node,
        silentCount > 0 ? create("p", { className: "note" }, `${silentCount} conectores sin señal de giro. Pueden estar vacíos o tener un ventilador que no informa de su velocidad.`) : null);
    }));
  }

  return {
    node: create("section", { className: "detailBlock" }, create("h2", { className: "sectionTitle" }, "Ventiladores"), radiatorBlock, list,
      create("p", { className: "note" }, "En la torre, los ventiladores sin señal o sin sensor giran a una velocidad fija solo ilustrativa. Los demás giran según sus RPM.")),
    update() {
      const nextSignature = state.fans.map((fan) => fan.id + (fan.state === "noSignal")).join();
      if (nextSignature !== signature) {
        signature = nextSignature;
        rebuild();
      }
      radiatorBlock.hidden = state.ofKind("cooling").length === 0;
      if (!radiatorBlock.hidden) radiator.update();
      updaters.forEach((update) => update());
    }
  };
}

function createSystemBlock(state, onSignOut) {
  const facts = createFactList([
    ["Equipo", () => state.layout.hostName],
    ["Encendido desde hace", () => formatDuration(state.uptimeSeconds)],
    ["Driver PawnIO", () => state.driver.pawnIoVersion ?? "No instalado"],
    ["Versión de PCMonitor", () => state.layout.version]
  ]);
  return {
    node: create("section", { className: "detailBlock" },
      create("h2", { className: "sectionTitle" }, "Sistema"),
      facts.node,
      create("button", { type: "button", className: "plainButton", onClick: onSignOut }, "Cerrar sesión en este dispositivo")),
    update: facts.update
  };
}

const combine = (parts) => ({ nodes: parts.map((part) => part.node), update: () => parts.forEach((part) => part.update()) });

const createBackButton = (onBack) => create("button", { type: "button", className: "backButton", onClick: onBack }, "‹ Volver");

export function listSections(state) {
  const sections = [{ id: "summary", name: "Resumen", icon: "summary" }];
  if (state.ofKind("cpu").length > 0) sections.push({ id: "cpu", name: "CPU", icon: "cpu" });
  if (state.ofKind("gpu").length > 0) sections.push({ id: "gpu", name: "GPU", icon: "gpu" });
  sections.push({ id: "fans", name: "Ventil.", label: "Ventiladores", icon: "fans" }, { id: "more", name: "Más", icon: "more" });
  return sections;
}

export const sectionOf = (kind) => kind === "cpu" || kind === "gpu" ? kind : "more";

export function buildSection(id, state, { onOpen, onPower, onSignOut, onSignedOut, onCloseSettings }) {
  if (id === "cpu" || id === "gpu") return combine(state.ofKind(id).map((component) => createDetail(component, state)));
  if (id === "fans") return combine([createFansView(state)]);
  if (id === "settings") return combine([{ node: createBackButton(onCloseSettings), update() {} }, createSettings({ onSignedOut })]);
  if (id === "more") {
    const components = state.components.filter((component) => sectionOf(component.kind) === "more");
    return combine([...components.map((component) => createDetail(component, state)), createSystemBlock(state, onSignOut)]);
  }

  const powerActions = {
    node: create("div", { className: "powerActions" },
      create("button", { type: "button", "data-power": "sleep", onClick: () => onPower("sleep") }, icon("sleep"), "Suspender"),
      create("button", { type: "button", "data-power": "shutdown", onClick: () => onPower("shutdown") }, icon("power"), "Apagar"),
      create("button", { type: "button", "data-power": "signout", onClick: () => onPower("signout") }, icon("signout"), "Cerrar sesión de Windows")),
    update() {}
  };
  const rows = state.components
    .filter((component) => component.kind !== "other" && (component.kind !== "board" || component.temperature !== null))
    .map((component) => createComponentRow(component, () => onOpen(sectionOf(component.kind), component.id)));
  return combine([createDriverBanner(state), powerActions, ...rows, createFansRow(state, () => onOpen("fans"))]);
}

// Everything known about one component, opened from the tower or from the summary.
export function buildFocus(component, state, onBack) {
  const detail = createDetail(component, state, { isFocused: true });
  return {
    nodes: [createBackButton(onBack), detail.node],
    update: detail.update
  };
}

export function describeAlert(alert) {
  const name = shortName(alert.name);
  switch (alert.code) {
    case "temperature": return `${name}: ${formatDegrees(alert.value)}, demasiado caliente`;
    case "pumpStopped": return `${name}: la bomba no gira`;
    case "memoryFull": return `Memoria casi llena: ${formatPercent(alert.value)}`;
    case "diskFull": return `${name}: ocupado al ${formatPercent(alert.value)}`;
    case "diskLife": return `${name}: queda un ${formatPercent(alert.value)} de vida útil`;
    default: return name;
  }
}
