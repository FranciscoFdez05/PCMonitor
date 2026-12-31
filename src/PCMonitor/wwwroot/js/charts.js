import { create, createSvg, setText } from "./dom.js";

const viewWidth = 300;
const viewHeight = 100;

function buildPath(values, size, low, high) {
  const offset = size - values.length;
  const step = viewWidth / (size - 1);
  let path = "";
  let isDrawing = false;
  values.forEach((value, index) => {
    if (value === null || value === undefined) {
      isDrawing = false;
      return;
    }
    const x = (offset + index) * step;
    const ratio = Math.min(1, Math.max(0, (value - low) / (high - low)));
    path += `${isDrawing ? "L" : "M"}${x.toFixed(1)} ${(viewHeight - ratio * viewHeight).toFixed(1)}`;
    isDrawing = true;
  });
  return path;
}

function measure(values) {
  const known = values.filter((value) => value !== null && value !== undefined);
  if (known.length === 0) return null;
  return {
    low: Math.min(...known),
    high: Math.max(...known),
    mean: known.reduce((sum, value) => sum + value, 0) / known.length
  };
}

export function createSparkline(metric) {
  const sampleCount = 60;
  const path = createSvg("path");
  const node = createSvg("svg", { class: "sparkline", viewBox: `0 -4 ${viewWidth} ${viewHeight + 8}`, preserveAspectRatio: "none", "data-metric": metric, "aria-hidden": "true" }, path);
  return {
    node,
    update(values) {
      const recent = values.slice(-sampleCount);
      const range = measure(recent);
      if (!range) {
        path.setAttribute("d", "");
        return;
      }
      // A minimum span keeps one degree of noise from looking like a spike.
      const margin = Math.max(0, 10 - (range.high - range.low)) / 2;
      path.setAttribute("d", buildPath(recent, sampleCount, range.low - margin, range.high + margin));
    }
  };
}

function niceCeiling(value) {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
  return [1, 2, 3, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= value);
}

export function createChart({ title, metric, format, size, intervalMs, domain }) {
  const current = create("strong", {}, "–");
  const line = createSvg("path", { class: "chartLine" });
  const area = createSvg("path", { class: "chartArea" });
  const grid = [0, 50, 100].map((y) => createSvg("line", { class: "chartGrid", x1: 0, x2: viewWidth, y1: y, y2: y }));
  const topLabel = create("span", { className: "chartScale isTop" });
  const bottomLabel = create("span", { className: "chartScale isBottom" });
  const cursor = create("div", { className: "chartCursor", hidden: "" });
  const tip = create("div", { className: "chartTip", hidden: "" });
  const plot = create("div", { className: "chartPlot" },
    createSvg("svg", { viewBox: `0 -2 ${viewWidth} ${viewHeight + 4}`, preserveAspectRatio: "none", "aria-hidden": "true" }, ...grid, area, line),
    topLabel, bottomLabel, cursor, tip);
  const stats = create("span");
  const minutes = Math.round(size * intervalMs / 60000);
  const node = create("div", { className: "chart", "data-metric": metric },
    create("div", { className: "chartHead" }, create("span", {}, title), current),
    plot,
    create("div", { className: "chartFoot" }, create("span", {}, `Últimos ${minutes} min`), stats));
  let latest = [];
  let pointerX = null;

  function showCursor() {
    const width = plot.clientWidth;
    const slot = pointerX === null ? -1 : Math.round(pointerX / width * (size - 1)) - (size - latest.length);
    const value = latest[slot];
    const isHidden = value === null || value === undefined;
    cursor.hidden = isHidden;
    tip.hidden = isHidden;
    if (isHidden) return;
    const seconds = Math.round((latest.length - 1 - slot) * intervalMs / 1000);
    setText(tip, `${format(value)} · ${seconds === 0 ? "ahora" : `hace ${seconds} s`}`);
    const x = (slot + size - latest.length) / (size - 1) * width;
    cursor.style.left = `${x}px`;
    tip.style.left = `${Math.min(width - tip.offsetWidth, Math.max(0, x - tip.offsetWidth / 2))}px`;
  }

  const track = (event) => {
    pointerX = event.clientX - plot.getBoundingClientRect().left;
    showCursor();
  };
  const release = () => {
    pointerX = null;
    showCursor();
  };
  plot.addEventListener("pointerdown", track);
  plot.addEventListener("pointermove", track);
  for (const name of ["pointerleave", "pointercancel", "pointerup"]) plot.addEventListener(name, release);

  return {
    node,
    update(values) {
      latest = values;
      setText(current, format(values.at(-1)));
      const range = measure(values);
      if (!range) return;
      const low = domain ? Math.min(domain[0], range.low) : 0;
      const high = domain ? Math.max(domain[1], range.high) : niceCeiling(range.high);
      const path = buildPath(values, size, low, high);
      line.setAttribute("d", path);
      // The fill only makes sense under one unbroken line.
      const isUnbroken = path.indexOf("M", 1) === -1;
      const startX = ((size - values.length) * viewWidth / (size - 1)).toFixed(1);
      area.setAttribute("d", isUnbroken && values.length > 1 ? `${path}L${viewWidth} ${viewHeight}L${startX} ${viewHeight}Z` : "");
      setText(topLabel, format(high));
      setText(bottomLabel, format(low));
      setText(stats, `mín. ${format(range.low)} · media ${format(range.mean)} · máx. ${format(range.high)}`);
      showCursor();
    }
  };
}
