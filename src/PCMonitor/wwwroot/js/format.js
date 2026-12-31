const formatters = new Map();

export function formatNumber(value, digits = 0) {
  if (value === null || value === undefined) return "–";
  if (!formatters.has(digits)) {
    formatters.set(digits, new Intl.NumberFormat("es-ES", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  }
  return formatters.get(digits).format(value);
}

const units = {
  Voltage: ["V", 2], Current: ["A", 2], Power: ["W", 1], Clock: ["MHz", 0], Temperature: ["°C", 0], Load: ["%", 0],
  Frequency: ["Hz", 0], Fan: ["RPM", 0], Flow: ["L/h", 0], Control: ["%", 0], Level: ["%", 0], Factor: ["", 0],
  Data: ["GB", 1], SmallData: ["MB", 0], Energy: ["mWh", 0], Noise: ["dBA", 0], Humidity: ["%", 0]
};

export function formatSensor(type, value) {
  if (value === null || value === undefined) return "–";
  if (type === "Throughput") return formatRate(value);
  const [unit, digits] = units[type] ?? ["", 1];
  return unit ? `${formatNumber(value, digits)} ${unit}` : formatNumber(value, digits);
}

export function formatRate(bytesPerSecond) {
  const megabytes = bytesPerSecond / 1e6;
  return megabytes >= 1 ? `${formatNumber(megabytes, 1)} MB/s` : `${formatNumber(bytesPerSecond / 1e3)} kB/s`;
}

export const formatPercent = (value) => value === null || value === undefined ? "–" : `${formatNumber(value)} %`;
export const formatWatts = (value) => value === null || value === undefined ? "–" : `${formatNumber(value)} W`;
export const formatDegrees = (value) => value === null || value === undefined ? "–" : `${formatNumber(value)}°`;

export const formatRpm = (value) => value === null || value === undefined ? "–" : `${formatNumber(value)} RPM`;
export const fanText = (fan) => fan.state === "spinning" ? formatRpm(fan.rpm) : fan.state === "stopped" ? "Parado" : "Sin señal";

// Some fans send no speed, but their controller does say how much power it gives them.
export const hasOnlyPower = (fan) => fan.state === "noSignal" && fan.control > 0;
export const fanReading = (fan) => !fan ? "Sin sensor" : hasOnlyPower(fan) ? `${formatPercent(fan.control)} · sin RPM` : fanText(fan);

export function formatDuration(totalSeconds) {
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (days > 0) return `${days} d ${hours} h`;
  return hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`;
}

export function shortName(name) {
  return name
    .replace(/\((R|TM)\)/gi, "")
    .replace(/^\d+th Gen /, "")
    .replace(/^(Intel|AMD|NVIDIA) (Core|GeForce|Radeon)? ?/, "")
    .replace(/ with Heatsink/, "")
    .replace(/\s+/g, " ")
    .trim();
}

const kindNames = { cpu: "CPU", gpu: "GPU", cooling: "Líquida", memory: "RAM", disk: "Disco", board: "Placa base", other: "Otro" };
export const kindName = (kind) => kindNames[kind] ?? kind;

const sensorNames = [
  [/^(Chipset|PCH)$/, "Chipset (PCH)"],
  [/^Motherboard$/, "Placa base"],
  [/^CPU Socket$/, "Zócalo de la CPU"],
  [/^Temperature #(\d+)$/, "Sonda $1"],
  [/^Pump$/, "Bomba"],
  [/^Pump Fan$/, "Ventilador de la bomba"],
  [/^Radiator Fan$/, "Ventiladores del radiador"],
  [/^GPU Fan (\d+)$/, "Ventilador $1"],
  [/^Fan #(\d+)$/, "Conector $1"],
  [/^Liquid Temperature$/, "Temperatura del líquido"]
];

// The headline of the board is its chipset, or the board itself when the chipset has no reading.
export const hasChipset = (component) => component.sensors.some((sensor) => sensor.type === "Temperature" && /^(Chipset|PCH)$/.test(sensor.name));

export function sensorName(name) {
  for (const [pattern, replacement] of sensorNames) {
    if (pattern.test(name)) return name.replace(pattern, replacement);
  }
  return name;
}
