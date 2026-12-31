import { towerLayout } from "./towerLayout.js";

const metrics = ["load", "power", "temperature", "rpm"];

// Joins the names sent once in the layout with the numbers of each tick, and keeps the short history.
export function createState() {
  const state = { layout: null, components: [], fans: [], alerts: [], status: "waiting", driver: null, uptimeSeconds: 0 };

  state.applyLayout = (layout, history) => {
    const previous = new Map(state.components.map((component) => [component.id, component.history]));
    state.layout = layout;
    state.components = layout.components.map((component) => {
      const saved = history[component.id] ?? {};
      const kept = previous.get(component.id);
      return {
        ...component,
        history: Object.fromEntries(metrics.map((metric) => [metric, [...(saved[metric] ?? kept?.[metric] ?? [])]])),
        values: [],
        ranges: []
      };
    });
  };

  state.applyTick = (tick) => {
    state.fans = tick.fans;
    state.alerts = tick.alerts;
    state.status = tick.status;
    state.driver = tick.driver;
    state.uptimeSeconds = tick.uptimeSeconds;
    tick.components.forEach((numbers, index) => {
      const component = state.components[index];
      if (!component) return;
      Object.assign(component, numbers);
      // Lowest and highest reading of each sensor since the page was opened.
      numbers.values.forEach((value, sensorIndex) => {
        if (value === null || value === undefined) return;
        const range = component.ranges[sensorIndex] ??= { low: value, high: value };
        range.low = Math.min(range.low, value);
        range.high = Math.max(range.high, value);
      });
      for (const metric of metrics) {
        const series = component.history[metric];
        series.push(numbers[metric]);
        if (series.length > state.layout.historySize) series.shift();
      }
    });
  };

  state.ofKind = (kind) => state.components.filter((component) => component.kind === kind);
  return state;
}

// Reading shared by the fans on one face of the radiator, or null when nothing measures them.
export function findRadiatorFan(state, face) {
  const { sensor } = towerLayout.radiatorFans[face];
  return sensor ? state?.fans.find((fan) => fan.sourceKind === sensor.kind && fan.name === sensor.name) ?? null : null;
}

export function temperatureStatus(component) {
  if (component.temperature === null || component.temperature === undefined) return "ok";
  if (component.temperature >= component.criticalTemperature) return "critical";
  return component.temperature >= component.warningTemperature ? "warning" : "ok";
}
