import * as THREE from "/vendor/three-r188/three.module.js";
import { create, createSvg, setText } from "./dom.js";
import { fanReading, formatDegrees, formatNumber, hasChipset, hasOnlyPower, kindName } from "./format.js";
import { findRadiatorFan } from "./state.js";
import { createHeatMap, hasReading, heatColor } from "./heatMap.js";
import { towerLayout } from "./towerLayout.js";
import { createStickers } from "./towerStickers.js";
import {
  airTexture, airThreads, bladeLightTexture, boardTexture, boxes, braidTexture, brushedTexture, cableBundle, canvasTexture, combine, createReflections, fadingCable, fanBlades, fanFrame, haloTexture,
  honeycomb, paddedFanFrame, padScrews, roundedBox, screenLip, slottedPanel, staggeredSlots
} from "./towerShapes.js";

// Seen from the side glass: rear on the left, front on the right.
const { caseSize, rearChamberDepth } = towerLayout;
const homeView = { yaw: 0.42, pitch: 0.08, zoom: 1 };
const fanSize = 1.2;
const trayZ = -caseSize.z / 2 + rearChamberDepth;
const chamberDepth = caseSize.z - rearChamberDepth;
const chamberZ = trayZ + chamberDepth / 2;
const casePaint = "#cdd3dd";
const coolAir = "#58b4ff";
const warmAir = "#ff9a5a";
// Radiator beside the board, with its fans one above another on both faces.
const radiatorX = 1.32;
const radiatorFanY = [0, 1, 2].map((index) => (1 - index) * (fanSize + 0.01) - 0.14);
// Micro ATX board, 244 x 244 mm, against the rear of the tray.
const boardSize = 2.44;
const boardCenter = [-0.9, 0.03];
const boardZ = trayZ + 0.09;
const cpuPosition = [-1.0, 0.6];
const memoryX = -0.2;
const memoryY = 0.57;
const memoryPitch = 0.1;
const graphicsY = -0.3;
const slotPitch = 0.203;
// Rear wall, measured on a photo of the real one. Left and right are z, as seen from behind.
const portOpening = { left: -0.3, right: 0.16, top: 1.3, bottom: -0.02 };
const slotOpening = { left: -0.3, right: 0.85, top: -0.08, bottom: -1.76 };
const slotPlateX = -caseSize.x / 2 + 0.085;
const ventZ = -0.92;
const supplyY = -1.02;
const supplyPlug = { y: supplyY + 0.54, z: ventZ - 0.06 };
// Connectors in use, as [y, z], and the video outputs in use, as z.
const rearPlugs = { usb: [0.78, 0], fastUsb: [0.61, 0], network: [0.43, -0.06] };
const graphicsPorts = [-0.02, 0.24, 0.5, 0.76];
const graphicsPlugs = [0.5, 0.76];
const graphicsPortY = 0.1;
// Where the tray ends and the dark column of the radiator begins.
const trayEnd = 0.47;
// Metal front, beside the glass. The black border of the glass covers the rest up to the tray.
const stripDepth = rearChamberDepth - 0.2;
const hueSpeed = 0.06;
// Low enough to see the fans under the graphics card.
const pitchLimits = [-0.6, 1.1];
const zoomLimits = [0.7, 1.9];
const frameMs = 1000 / 30;
const lightsFrameMs = 1000 / 15;
// Below this width the labels of fans without a reading would only cover the tower.
const narrowWidth = 560;
const tapDistance = 6;
const minimumHeight = 200;
const accentColor = "#4fa3ff";
const highlight = new THREE.Color("#5aa2ff");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// Turns per second on screen. Real speeds would only look like flicker, so they are scaled down
// keeping the order: more RPM, faster. Without a speed signal the turn is only illustrative.
function turnSpeed(fan) {
  if (!fan || fan.state === "noSignal") return 0.4;
  return fan.rpm > 0 ? 0.3 + Math.min(1, fan.rpm / 3000) : 0;
}

export function createTower(container, { onSelect }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const lines = createSvg("svg", { "aria-hidden": "true" });
  const labelLayer = create("div");
  container.replaceChildren(renderer.domElement, lines, labelLayer);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  const ambient = new THREE.HemisphereLight("#cfe0ff", "#1a1f2b", 1.5);
  const keyLight = new THREE.DirectionalLight("#ffffff", 2.2);
  keyLight.position.set(3, 4, 8);
  // The case does not move, so its shadows are worked out once per build and cost nothing afterwards.
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  Object.assign(keyLight.shadow.camera, { left: -3.6, right: 3.6, top: 3.6, bottom: -3.6, near: 2, far: 18 });
  keyLight.shadow.normalBias = 0.02;
  keyLight.shadow.radius = 3;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  let reflections = createReflections(renderer);
  scene.environment = reflections.texture;
  // Keeps the rear and the panel opposite the glass readable when the tower is turned.
  const backLight = new THREE.DirectionalLight("#eef2ff", 0.6);
  backLight.position.set(-5, 4, -6);
  // Coloured light that the fans throw on the white inside of the case.
  const rearLight = new THREE.PointLight(accentColor, 7, 5, 1.5);
  rearLight.position.set(-1.3, 1.2, chamberZ + 0.2);
  const frontLight = new THREE.PointLight(accentColor, 7, 5, 1.5);
  frontLight.position.set(1.3, -0.6, chamberZ + 0.2);
  scene.add(ambient, keyLight, backLight, rearLight, frontLight);

  const view = { ...homeView };
  const pointers = new Map();
  let model = new THREE.Group();
  let parts = [];
  let spinners = [];
  let rainbowRings = [];
  let hueGlows = [];
  let airStreams = [];
  let coolerScreen = null;
  let stickers = null;
  let hueTime = 0;
  let mode = "lights";
  let state = null;
  let glide = 0;
  let isReturning = false;
  let frameRequest = 0;
  let lastFrame = 0;
  // null follows the system setting; "on" and "off" are the choice made with the button.
  let motion = null;
  let selectedId = null;
  let hoveredPart = null;
  let hoverPoint = null;
  const raycaster = new THREE.Raycaster();

  function material(color, options = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.15, ...options });
  }

  function addBox(parent, size, position, boxMaterial) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), boxMaterial);
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  // Glowing parts are light strips in "Luces" and take the component temperature in "Calor".
  function createPart(component, anchor, isLabelled = true, name = kindName(component?.kind)) {
    const part = {
      component,
      anchor: new THREE.Vector3(...anchor),
      bodies: [],
      glows: [],
      label: null
    };
    if (isLabelled) part.label = createLabel(name, () => onSelect(component));
    parts.push(part);
    return part;
  }

  function createLabel(name, onClick) {
    const value = create("b");
    const node = create("button", { type: "button", className: "towerLabel", onClick }, create("i"), name, value);
    const line = createSvg("line");
    labelLayer.append(node);
    lines.append(line);
    return { node, value, line };
  }

  // Places the sensors of a component on its model, before its bodies are made. Only the ones that
  // exist count, and with a single one the whole component has one colour. Positions are approximate.
  function addProbes(part, places) {
    const { component } = part;
    const probes = places
      .map((place) => ({ ...place, index: component.sensors.findIndex((sensor) => sensor.type === "Temperature" && sensor.name === place.sensor) }))
      .filter(({ index }) => index >= 0)
      .map((probe) => ({ ...probe, read: () => component.values[probe.index] }));
    if (probes.length < 2) return;
    part.probes = probes;
    part.heatMap = createHeatMap();
    for (const probe of probes) {
      if (probe.isBuried) continue;
      const marker = new THREE.Group();
      marker.position.set(...probe.position);
      const dot = new THREE.MeshBasicMaterial();
      const rim = new THREE.MeshBasicMaterial({ color: "#ffffff" });
      dot.userData.part = rim.userData.part = part;
      addMesh(marker, new THREE.CircleGeometry(0.036, 24), dot, [0, 0, 0.002]);
      addMesh(marker, new THREE.RingGeometry(0.036, 0.05, 24), rim, [0, 0, 0.002]);
      model.add(marker);
      probe.marker = marker;
      probe.dot = dot;
      if (probe.label) {
        parts.push({ component, anchor: new THREE.Vector3(...probe.position), bodies: [], glows: [], label: createLabel(probe.label, () => onSelect(component)), readTemperature: probe.read });
      }
    }
  }

  // Label with the speed of a group of fans. It has no body of its own to paint.
  function addFanLabel(name, anchor, readFans, onClick) {
    parts.push({ component: null, anchor: new THREE.Vector3(...anchor), bodies: [], glows: [], label: createLabel(name, onClick), readFans });
  }

  // A lower heat level darkens the heat colour, so large surfaces stay behind what is mounted on them.
  function body(part, color, options, heatLevel = 1) {
    const result = material(color, options);
    result.userData.part = part;
    part.heatMap?.apply(result, heatLevel);
    part.bodies.push({ material: result, color: new THREE.Color(color), heatLevel });
    return result;
  }

  function glow(part, color = accentColor) {
    const result = new THREE.MeshBasicMaterial({ color });
    result.userData.part = part;
    part.glows.push({ material: result, color: new THREE.Color(color) });
    return result;
  }

  // The colour goes once around the wheel along the ring, and turning the ring moves it.
  function createRainbowRing(part, radius, tube) {
    const geometry = new THREE.TorusGeometry(radius, tube, 8, 60);
    const positions = geometry.getAttribute("position");
    const colors = new Float32Array(positions.count * 3);
    const color = new THREE.Color();
    for (let index = 0; index < positions.count; index++) {
      const turn = Math.atan2(positions.getY(index), positions.getX(index)) / (Math.PI * 2) + 0.5;
      color.setHSL(turn, 1, 0.55).toArray(colors, index * 3);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const ringMaterial = new THREE.MeshBasicMaterial({ color: "#ffffff", vertexColors: true });
    part.glows.push({ material: ringMaterial, color: new THREE.Color("#ffffff"), hasVertexColors: true });
    const ring = new THREE.Mesh(geometry, ringMaterial);
    rainbowRings.push(ring);
    return ring;
  }

  function createHueGlow(part, offset, lightness = 0.55) {
    const hueMaterial = glow(part);
    hueGlows.push({ entry: part.glows.at(-1), offset, lightness });
    return hueMaterial;
  }

  function addMesh(parent, geometry, meshMaterial, position = [0, 0, 0], rotation = [0, 0, 0]) {
    const mesh = new THREE.Mesh(geometry, meshMaterial);
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    parent.add(mesh);
    return mesh;
  }

  // "rim" lights two thin rings and the sides of the frame; "hub" lights the centre and, through it,
  // the translucent blades, like the radiator fans.
  function addFan(parent, part, { radius, position, rotation, light, hueOffset = 0, frameColor = null, bladeColor = "#4b566a", readFan = () => null }) {
    const fan = new THREE.Group();
    fan.position.set(...position);
    fan.rotation.set(...rotation);
    const isLit = light === "hub";
    if (frameColor) {
      const holeRadius = fanSize / 2 * 0.935;
      addMesh(fan, isLit ? paddedFanFrame(fanSize, holeRadius) : fanFrame(fanSize, holeRadius), body(part, frameColor));
    }
    const rotor = new THREE.Group();
    const blades = fanBlades(radius, frameColor ? 9 : 11, frameColor ? 0.15 : 0.1);
    if (isLit) {
      const light = createHueGlow(part, hueOffset, 0.5);
      Object.assign(light, { map: bladeLightTexture(), side: THREE.DoubleSide });
      addMesh(rotor, blades, light);
      // The hub is a bright cylinder with a dark cap that leaves its edge in sight.
      addMesh(rotor, new THREE.CylinderGeometry(radius * 0.33, radius * 0.35, 0.2, 40).rotateX(Math.PI / 2), createHueGlow(part, hueOffset, 0.86), [0, 0, 0.02]);
      addMesh(rotor, new THREE.CylinderGeometry(radius * 0.25, radius * 0.25, 0.01, 40).rotateX(Math.PI / 2), body(part, "#231d24", { roughness: 0.35 }), [0, 0, 0.122]);
    } else {
      addMesh(rotor, blades, body(part, bladeColor, { side: THREE.DoubleSide, roughness: 0.45 }));
      addMesh(rotor, new THREE.CylinderGeometry(radius * 0.25, radius * 0.27, 0.15, 32).rotateX(Math.PI / 2), body(part, "#1d232e", { roughness: 0.4 }));
      addMesh(rotor, new THREE.CylinderGeometry(radius * 0.17, radius * 0.17, 0.156, 32).rotateX(Math.PI / 2), body(part, "#596579", { metalness: 0.7, roughness: 0.3 }));
    }
    fan.add(rotor);
    if (light === "rim") {
      for (const side of [-0.115, 0.115]) {
        for (const reach of [1.01, 0.93]) {
          const ring = createRainbowRing(part, radius * reach, 0.011);
          ring.position.z = side;
          fan.add(ring);
        }
      }
      // Three short lines beside each corner, on the two sides that face the glass and the tray.
      for (const end of [-1, 1]) {
        const lines = [-1, 1].flatMap((face) => [-0.055, 0, 0.055].map((z) => [[0.25, 0.012, 0.017], [end * 0.42, face * fanSize / 2, z]]));
        addMesh(fan, boxes(lines), createHueGlow(part, end > 0 ? 0.4 : 0.5));
      }
    } else if (isLit) {
      addMesh(fan, padScrews(fanSize), body(part, "#20242c"));
      addMesh(fan, new THREE.TorusGeometry(fanSize / 2 * 0.95, 0.014, 8, 64), createHueGlow(part, hueOffset, 0.62), [0, 0, 0.112]);
      const halo = createHueGlow(part, hueOffset);
      Object.assign(halo, { map: haloTexture(), transparent: true, opacity: 0.55, depthWrite: false });
      addMesh(fan, new THREE.RingGeometry(radius * 0.34, radius * 0.99, 48), halo, [0, 0, 0.114]);
    }
    parent.add(fan);
    spinners.push({ rotor, readFan });
  }

  // Air pushed by a fan: a ring of threads around its axis. "path" gives the points of the thread
  // that crosses the fan at a given distance from the centre, on each axis of its face.
  function addAir(centers, path, colors, { thickness = 0.012, readFan = () => null } = {}) {
    const threads = centers.flatMap((center) => Array.from({ length: 6 }, (_, index) => {
      const angle = index / 6 * Math.PI * 2 + 0.4;
      const reach = index % 2 ? 0.44 : 0.27;
      return path(center, Math.cos(angle) * reach, Math.sin(angle) * reach);
    }));
    const map = airTexture();
    const mesh = addMesh(model, airThreads(threads, colors, thickness), new THREE.MeshBasicMaterial({ map, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false }));
    airStreams.push({ map, mesh, readFan });
  }

  function addCase(hasRadiator, graphicsCount) {
    const { x, y, z } = caseSize;
    const white = material(casePaint, { roughness: 0.5 });
    const inside = material("#0a0d13", { roughness: 0.9 });
    const dark = material("#161b25", { roughness: 0.45, metalness: 0.4 });
    const steel = material("#8d97a8", { roughness: 0.35, metalness: 0.75 });
    const glassEdge = material("#0d1016", { roughness: 0.3 });
    const wall = 0.05;
    const backZ = -z / 2;

    // Floor and roof, slotted all along the main chamber. Their white edge shows around the glass.
    const flat = [Math.PI / 2, 0, 0];
    const airflow = staggeredSlots({ x: 0, y: chamberZ, width: x - 0.4, height: chamberDepth - 0.4, lines: 15, count: 9 });
    for (const side of [-1, 1]) addMesh(model, slottedPanel(x, z + 0.06, wall, airflow), white, [0, side * (y - wall) / 2, 0], flat);

    addRear(graphicsCount);

    // Second chamber: power supply and cables. The tray is open between both rows of radiator fans,
    // and beside the board it gives way to the dark column where the radiator hangs.
    const openings = hasRadiator ? radiatorFanY.map((fanY) => ({ x: radiatorX, y: fanY, width: 1.12, height: 1.12 })) : [];
    const trayHeight = y - wall * 2;
    const trayRight = hasRadiator ? trayEnd : x / 2 - wall;
    const trayWidth = trayRight + x / 2 - wall;
    addBox(model, [trayWidth, trayHeight, wall], [trayRight - trayWidth / 2, 0, trayZ - wall / 2], white);
    if (hasRadiator) {
      const columnWidth = x / 2 - wall - trayEnd;
      const columnX = trayEnd + columnWidth / 2;
      addMesh(model, slottedPanel(columnWidth, trayHeight, wall, openings.map((opening) => ({ ...opening, x: opening.x - columnX }))), dark, [columnX, 0, trayZ - wall / 2 - 0.03]);
    }

    // Brushed aluminium front, and the black border of the glass between it and the tray.
    const aluminium = material("#d5d9df", { map: brushedTexture(), roughness: 0.42, metalness: 0.55 });
    const stripZ = backZ + stripDepth / 2;
    addBox(model, [wall, trayHeight, stripDepth], [x / 2 - wall / 2, 0, stripZ], aluminium);
    addBox(model, [wall, trayHeight, rearChamberDepth - stripDepth], [x / 2 - wall / 2, 0, (backZ + stripDepth + trayZ) / 2], glassEdge);

    // Panel opposite the glass, with one tall grille for the radiator and another for the power supply.
    const backGrilles = [-1, 1].flatMap((side) => staggeredSlots({ x: side * 1.2, y: 0.05, width: 1.3, height: 3.7, lines: 13, count: 8, isUpright: true }));
    addMesh(model, slottedPanel(x, y, wall, backGrilles), white, [0, 0, backZ + wall / 2]);
    // Dark sheet that hides the empty chamber. It leaves free the grille where the radiator blows.
    const sheetEnd = hasRadiator ? 0.3 : x / 2 - wall;
    const sheetWidth = sheetEnd + x / 2 - wall;
    addBox(model, [sheetWidth, y - wall * 2, 0.02], [sheetEnd - sheetWidth / 2, 0, backZ + 0.16], inside);
    if (hasRadiator) {
      // Dark lining, so that the fans stand out behind the grille instead of the white walls.
      const width = x / 2 - wall - sheetEnd;
      const centerX = sheetEnd + width / 2;
      const depth = rearChamberDepth - wall * 2;
      const centerZ = backZ + rearChamberDepth / 2;
      const height = y - wall * 2;
      addMesh(model, slottedPanel(width, height, 0.02, openings.map((opening) => ({ ...opening, x: opening.x - centerX }))), inside, [centerX, 0, trayZ - wall - 0.012]);
      addMesh(model, boxes([
        [[0.02, height, depth], [sheetEnd, 0, centerZ]],
        [[0.02, height, depth], [x / 2 - wall - 0.012, 0, centerZ]],
        [[width, 0.02, depth], [centerX, height / 2 - 0.012, centerZ]],
        [[width, 0.02, depth], [centerX, 0.012 - height / 2, centerZ]]
      ]), inside);
    }

    // Lit power button and ports on the front, from top to bottom.
    const portsX = x / 2 + 0.004;
    addBox(model, [0.03, 0.2, 0.13], [portsX, 1.86, stripZ], new THREE.MeshBasicMaterial({ color: "#3aa0ff" }));
    addMesh(model, boxes([
      [[0.012, 0.17, 0.08], [portsX, 1.48, stripZ]],
      [[0.012, 0.17, 0.08], [portsX, 1.24, stripZ]],
      [[0.012, 0.1, 0.045], [portsX, 0.66, stripZ]]
    ]), inside);
    addMesh(model, boxes([1.48, 1.24].map((portY) => [[0.016, 0.13, 0.025], [portsX, portY, stripZ + 0.012]])), material("#2b4fa8"));
    for (const [radius, tone, reach] of [[0.045, steel, 0.02], [0.024, inside, 0.028]]) {
      addMesh(model, combine([1.02, 0.86].map((jackY) => new THREE.CylinderGeometry(radius, radius, reach, 20).rotateZ(Math.PI / 2).translate(portsX, jackY, stripZ))), tone);
    }

    // Cable passes on the tray: a wide one and a small one above the board, and two below.
    const pass = (points) => new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([px, py]) => new THREE.Vector2(px, py))),
      { depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.03, bevelSegments: 3 }).translate(0, 0, trayZ + 0.002);
    addMesh(model, combine([
      pass([[-1.52, 1.8], [-0.52, 1.8], [-0.62, 1.44], [-1.42, 1.44]]),
      pass([[-1.86, 1.6], [-1.64, 1.6], [-1.64, 1.42], [-1.86, 1.42]]),
      ...[-1.05, -0.02].map((px) => pass([[px - 0.24, -1.62], [px + 0.24, -1.62], [px + 0.18, -1.45], [px - 0.18, -1.45]]))
    ]), dark);

    // Side and front glass, with the black printed border of the original: wider where both meet.
    const sheet = 0.04;
    const glassHeight = y - 0.1;
    const [rearBand, cornerBand, topBand, bottomBand, trayBand] = [0.17, 0.3, 0.2, 0.17, 0.1];
    const middleY = (bottomBand - topBand) / 2;
    const middleHeight = glassHeight - topBand - bottomBand;
    const edges = [
      [[x, topBand, sheet], [0, (glassHeight - topBand) / 2, z / 2]],
      [[x, bottomBand, sheet], [0, (bottomBand - glassHeight) / 2, z / 2]],
      [[rearBand, middleHeight, sheet], [(rearBand - x) / 2, middleY, z / 2]],
      [[cornerBand, middleHeight, sheet], [(x - cornerBand) / 2, middleY, z / 2]],
      [[sheet, topBand, chamberDepth], [x / 2, (glassHeight - topBand) / 2, chamberZ]],
      [[sheet, bottomBand, chamberDepth], [x / 2, (bottomBand - glassHeight) / 2, chamberZ]],
      [[sheet, middleHeight, cornerBand], [x / 2, middleY, (z - cornerBand) / 2]],
      [[sheet, middleHeight, trayBand], [x / 2, middleY, trayZ + trayBand / 2]]
    ];
    addMesh(model, boxes(edges), glassEdge);
    const glassMaterial = new THREE.MeshBasicMaterial({ color: "#a9c8f0", transparent: true, opacity: 0.035, depthWrite: false, side: THREE.DoubleSide });
    addMesh(model, new THREE.PlaneGeometry(x, y), glassMaterial, [0, 0, z / 2 + 0.022]);
    addMesh(model, new THREE.PlaneGeometry(chamberDepth, y), glassMaterial, [x / 2 + 0.022, 0, chamberZ], [0, Math.PI / 2, 0]);

    // White base at the front and at the rear, as deep as the case, with a dark logo towards the glass.
    for (const side of [-1, 1]) {
      const profile = new THREE.Shape([[x / 2, 0], [x / 2 - 0.5, 0], [x / 2 - 0.5, -0.05], [x / 2 - 0.27, -0.25], [x / 2, -0.25]].map(([px, py]) => new THREE.Vector2(side * px, py)));
      addMesh(model, new THREE.ExtrudeGeometry(profile, { depth: z + 0.06, bevelEnabled: false }), white, [0, -y / 2, -z / 2 - 0.03]);
      addMesh(model, new THREE.CylinderGeometry(0.06, 0.06, 0.01, 28).rotateX(Math.PI / 2), dark, [side * (x / 2 - 0.15), -y / 2 - 0.12, z / 2 + 0.032]);
    }

    if (towerLayout.hasStickers) addStickers();
  }

  function addStickers() {
    const { x, z } = caseSize;
    const faces = {
      side: (across, y) => [[across, y, z / 2 + 0.027], [0, 0, 0]],
      tray: (across, y) => [[across, y, trayZ + 0.006], [0, 0, 0]],
      front: (across, y) => [[x / 2 + 0.027, y, chamberZ - across], [0, Math.PI / 2, 0]],
      strip: (across, y) => [[x / 2 + 0.006, y, -z / 2 + stripDepth / 2 - across], [0, Math.PI / 2, 0]]
    };
    stickers = new THREE.Group();
    for (const { face, across, y, width, height, turn = 0, texture } of createStickers()) {
      const [position, rotation] = faces[face](across, y);
      // Without depth they do not get in the way when a part behind them is pressed.
      const mesh = addMesh(stickers, new THREE.PlaneGeometry(width, height).rotateZ(turn),
        new THREE.MeshBasicMaterial({ map: texture, color: "#b9bec9", transparent: true, depthWrite: false }), position, rotation);
      // After the threads of air, which are also transparent.
      mesh.renderOrder = face === "tray" ? 0 : 1;
    }
    model.add(stickers);
  }

  // Rear wall, seen from outside: the grille and the connectors beside the glass, the expansion slots
  // below them, and the column of the second chamber with its vent and the power supply.
  function addRear(graphicsCount) {
    const { x, y, z } = caseSize;
    const rearX = -x / 2;
    const wall = 0.05;
    const white = material(casePaint, { roughness: 0.5 });
    const inside = material("#0a0d13", { roughness: 0.9 });
    const dark = material("#161b25", { roughness: 0.45, metalness: 0.4 });
    const steel = material("#8d97a8", { roughness: 0.35, metalness: 0.75 });
    // Everything here is drawn facing the rear: its width runs along z.
    const facing = [0, -Math.PI / 2, 0];
    const screws = (places, radius, reach) => combine(places.map(([screwY, screwZ]) =>
      new THREE.CylinderGeometry(radius, radius, reach, 18).rotateZ(Math.PI / 2).translate(rearX - reach / 2, screwY, screwZ)));

    const wallZ = -0.015;
    const grille = staggeredSlots({ x: 0.74, y: 1.13, width: 0.78, height: 1.6, lines: 9, count: 3.5, thickness: 0.036, gap: 0.07, isUpright: true });
    const vent = staggeredSlots({ x: ventZ, y: 0.86, width: 0.56, height: 1.12, lines: 6, count: 4, thickness: 0.036, gap: 0.06, isUpright: true });
    const openings = [portOpening, slotOpening].map(({ left, right, top, bottom }) =>
      ({ x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: top - bottom, radius: 0.012 }));
    const shifted = (slots, centerZ, centerY = 0) => slots.map((slot) => ({ ...slot, x: slot.x - centerZ, y: slot.y - centerY }));
    addMesh(model, slottedPanel(z - 0.03, y - wall * 2, wall, shifted([...grille, ...vent, ...openings], wallZ)), white, [rearX + wall / 2, 0, wallZ], facing);

    // Edge of the roof folded over the wall, with a notch for each screw, and the rail at the bottom.
    const lip = new THREE.Shape([
      [-z / 2, 0], [-z / 2, -0.17], [-1.02, -0.17], [-0.98, -0.09], [-0.88, -0.09], [-0.84, -0.13], [-0.6, -0.13], [-0.54, -0.2], [0.2, -0.2],
      [0.28, -0.12], [0.64, -0.12], [0.68, -0.08], [0.78, -0.08], [0.82, -0.17], [z / 2, -0.17], [z / 2, 0]
    ].map(([px, py]) => new THREE.Vector2(px, py)));
    addMesh(model, new THREE.ExtrudeGeometry(lip, { depth: 0.022, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 }), white, [rearX, y / 2 - 0.006, 0], facing);
    addBox(model, [0.035, 0.17, z], [rearX - 0.0175, 0.085 - y / 2, 0], white);
    addMesh(model, screws([[y / 2 - 0.12, -0.93], [y / 2 - 0.11, 0.73]], 0.026, 0.012), inside);
    addMesh(model, screws([[0.1 - y / 2, 0.72], [0.1 - y / 2, -1.2]], 0.026, 0.042), steel);
    addMesh(model, screws([[1.87, -0.55], [1.5, -0.42], [1.46, -0.2], [1.42, 0.24], [-0.04, 0.24]], 0.024, 0.014), steel);

    addRearPorts(rearX, steel, inside, facing);
    addSlotCovers(rearX, graphicsCount, { white, dark, inside, facing });

    // Plate with the name of the case under the inner grille.
    const plateY = 0.14;
    addMesh(model, roundedBox(0.9, 0.42, 0.02, 0.03, 0.005), dark, [rearX + 0.06, plateY, 0.8], [0, Math.PI / 2, 0]);
    const plateText = canvasTexture(256, 96, (context) => {
      context.fillStyle = "#5d6675";
      context.font = "800 58px system-ui, sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText("LIAN LI", 128, 50, 240);
    });
    addMesh(model, new THREE.PlaneGeometry(0.6, 0.22), new THREE.MeshBasicMaterial({ map: plateText, transparent: true, depthWrite: false }), [rearX + 0.073, plateY, 0.8], [0, Math.PI / 2, 0]);

    // Removable cover with the vent, and the two pressed outlines under it.
    const cover = { width: 0.76, height: 1.66, y: 0.67 };
    addMesh(model, slottedPanel(cover.width, cover.height, 0.016, shifted(vent, ventZ, cover.y)), white, [rearX - 0.008, cover.y, ventZ], facing);
    const outlines = [[0.56, 0.24], [0.46, 0.15]].map(([width, height]) =>
      slottedPanel(width, height, 0.01, [{ x: 0, y: 0, width: width - 0.03, height: height - 0.03, radius: 0.02 }]));
    addMesh(model, combine(outlines), white, [rearX - 0.02, 0.06, ventZ], facing);
    addMesh(model, screws([[1.62, -1.12]], 0.06, 0.13), dark);

    // Power supply: the cable goes in at the top and the rest is a fine mesh.
    addMesh(model, roundedBox(0.84, 1.6, 0.03, 0.03, 0.008), white, [rearX - 0.012, supplyY, ventZ], facing);
    addMesh(model, roundedBox(0.72, 1.48, 0.03, 0.02, 0.008), inside, [rearX - 0.018, supplyY, ventZ], facing);
    addMesh(model, slottedPanel(0.7, 1.06, 0.012, honeycomb({ x: 0, y: 0, width: 0.64, height: 1.0, columns: 13, rows: 23, size: 0.034 })), dark, [rearX - 0.04, supplyY - 0.19, ventZ], facing);
    addMesh(model, roundedBox(0.34, 0.26, 0.02, 0.03, 0.005), dark, [rearX - 0.04, supplyPlug.y, supplyPlug.z], facing);
    addMesh(model, boxes([-0.08, 0, 0.08].map((pinZ) => [[0.02, 0.07, 0.02], [rearX - 0.045, supplyPlug.y + (pinZ === 0 ? 0.04 : -0.03), supplyPlug.z + pinZ]])), steel);
    addBox(model, [0.03, 0.14, 0.1], [rearX - 0.045, supplyPlug.y, ventZ + 0.22], dark);
    addMesh(model, screws([[supplyY + 0.7, -1.27], [supplyY - 0.55, -1.27], [supplyY - 0.76, -0.62]], 0.042, 0.06), dark);

    if (towerLayout.hasRearCables) addRearCables(rearX, graphicsCount > 0);
  }

  // Connectors of the board, on a light plate sunk in the wall.
  function addRearPorts(rearX, steel, inside, facing) {
    const { left, right, top, bottom } = portOpening;
    const plateX = rearX + 0.07;
    addMesh(model, roundedBox(right - left + 0.06, top - bottom + 0.05, 0.02, 0.01, 0.003), material("#aeb5c4", { metalness: 0.35, roughness: 0.45 }), [plateX, (top + bottom) / 2, (left + right) / 2], facing);
    // Each one is [y, z, height, depth].
    const pairs = (rows) => rows.flatMap((portY) => [[portY, -0.15, 0.13, 0.06], [portY, 0, 0.13, 0.06]]);
    const plain = [[1.15, -0.08, 0.15, 0.15], ...pairs([0.25])];
    const fast = pairs([0.94, rearPlugs.usb[0], rearPlugs.fastUsb[0]]);
    const ports = [...plain, ...fast, [rearPlugs.network[0], rearPlugs.network[1], 0.14, 0.16]];
    addMesh(model, boxes(ports.map(([portY, portZ, height, depth]) => [[0.03, height, depth], [plateX - 0.016, portY, portZ]])), steel);
    addMesh(model, boxes(ports.map(([portY, portZ, height, depth]) => [[0.03, height - 0.025, depth - 0.025], [plateX - 0.018, portY, portZ]])), inside);
    addMesh(model, boxes(fast.map(([portY, portZ, height]) => [[0.03, height - 0.05, 0.014], [plateX - 0.02, portY, portZ - 0.006]])), material("#2b4fa8"));
    const jacks = [-0.17, -0.07, 0.03].flatMap((jackZ) => [0.12, 0.04].map((jackY) => [jackY, jackZ]));
    for (const [radius, tone, reach] of [[0.032, steel, 0.03], [0.018, inside, 0.034]]) {
      addMesh(model, combine(jacks.map(([jackY, jackZ]) => new THREE.CylinderGeometry(radius, radius, reach, 18).rotateZ(Math.PI / 2).translate(plateX - 0.014, jackY, jackZ))), tone);
    }
  }

  // Covers of the free slots, seen from inside as well: a white one and a dark one in turns, full of holes.
  function addSlotCovers(rearX, graphicsCount, { white, dark, inside, facing }) {
    const slotY = (index) => graphicsY + 0.1 - index * slotPitch;
    const indexes = Array.from({ length: 7 }, (_, index) => index);
    // Each graphics card takes two slots.
    const taken = new Set(Array.from({ length: graphicsCount }, (_, index) => [index * 3, index * 3 + 1]).flat());
    for (const isWhite of [true, false]) {
      const covers = indexes.filter((index) => !taken.has(index) && index % 2 === (isWhite ? 0 : 1))
        .map((index) => slottedPanel(1.12, 0.185, 0.025, honeycomb({ x: 0.03, y: 0, width: 0.92, height: 0.125, columns: 18, rows: 3, size: 0.034 }))
          .rotateY(facing[1]).translate(slotPlateX, slotY(index), 0.38));
      if (covers.length > 0) addMesh(model, combine(covers), isWhite ? white : dark);
    }
    // White frame on the side of the tray with the notch of each slot, and the shelf under the last one.
    const { left, right, bottom } = slotOpening;
    addBox(model, [0.03, slotOpening.top - bottom, 0.16], [slotPlateX, (slotOpening.top + bottom) / 2, left + 0.06], white);
    addMesh(model, boxes(indexes.map((index) => [[0.012, 0.09, 0.03], [slotPlateX - 0.018, slotY(index), left + 0.11]])), inside);
    const shelfTop = slotY(6) - 0.1;
    addBox(model, [0.03, shelfTop - bottom + 0.04, right - left + 0.06], [slotPlateX, (shelfTop + bottom - 0.04) / 2, (left + right) / 2], white);

    addBox(model, [0.06, slotPitch * 7 + 0.1, 0.1], [rearX + 0.08, slotY(3), 1.0], white);
    addMesh(model, combine(indexes.map((index) => new THREE.CylinderGeometry(0.05, 0.05, 0.06, 16)
      .rotateZ(Math.PI / 2).translate(rearX + 0.13, slotY(index), 1.0))), dark);
  }

  // Cables that are plugged in on the real PC: USB, network, screens and power. They drop together to
  // the floor and fade out there.
  function addRearCables(rearX, hasGraphics) {
    const rubber = material("#0e1117", { roughness: 0.75 });
    // Plug size is [height, depth, length].
    const plugs = [
      { place: rearPlugs.usb, size: [0.15, 0.09, 0.3] },
      { place: rearPlugs.fastUsb, size: [0.12, 0.08, 0.2], radius: 0.02 },
      { place: rearPlugs.network, size: [0.13, 0.14, 0.24] },
      { place: [supplyPlug.y, supplyPlug.z], size: [0.2, 0.28, 0.26], radius: 0.042, from: -0.03 },
      ...(hasGraphics ? graphicsPlugs.map((plugZ) => ({ place: [graphicsY + graphicsPortY, plugZ], size: [0.11, 0.22, 0.3], radius: 0.036 })) : [])
    ];
    addMesh(model, combine(plugs.map(({ place: [y, z], size: [height, depth, length], from = 0.05 }) =>
      roundedBox(length, height, depth, 0.025, 0.012).translate(rearX + from - length / 2, y, z))), rubber);
    addMesh(model, new THREE.BoxGeometry(0.012, 0.02, 0.02), new THREE.MeshBasicMaterial({ color: "#ff7a2a" }), [rearX - 0.03, rearPlugs.network[0] + 0.075, rearPlugs.network[1] - 0.04]);

    const floor = -caseSize.y / 2 - 0.25;
    const faded = material("#0e1117", { roughness: 0.75, vertexColors: true, transparent: true });
    plugs.forEach(({ place: [y, z], size: [, , length], from = 0.05, radius = 0.028 }, index) => {
      const start = rearX + from - length;
      const lane = (index - (plugs.length - 1) / 2) * 0.09;
      const bundleZ = -0.5 + lane;
      const drop = y - floor;
      addMesh(model, fadingCable([
        [start + 0.03, y, z], [start - 0.12, y - 0.02, z], [start - 0.27, y - drop * 0.14, z + (bundleZ - z) * 0.25],
        [rearX - 0.5 - index % 2 * 0.09, y - drop * 0.5, z + (bundleZ - z) * 0.75], [rearX - 0.46 - index % 3 * 0.06, floor + 0.3, bundleZ],
        [rearX - 0.56 - lane * 0.5, floor + radius, bundleZ - 0.35], [rearX - 0.62 - lane, floor + radius, bundleZ - 1.0], [rearX - 0.5 - lane * 1.6, floor + radius, bundleZ - 1.7]
      ], radius), faded);
    });
  }

  function addCaseFans() {
    const part = createPart(null, [0, 0, 0], false);
    addFanLabel("Vent. caja", [-0.16 + 0.3, -caseSize.y / 2 + 0.3, chamberZ + 0.5], () => [], () => onSelect(null));
    const row = [[towerLayout.topFans, 1], [towerLayout.bottomFans, -1]];
    for (const [count, side] of row) {
      for (let index = 0; index < count; index++) {
        addFan(model, part, {
          radius: 0.55,
          position: [-1.4 + index * (fanSize + 0.04), side * (caseSize.y / 2 - 0.19), chamberZ + 0.05],
          rotation: [Math.PI / 2, 0, 0],
          light: "rim",
          frameColor: "#171b23"
        });
      }
    }
    // In from under the case, through the floor; out through the roof.
    const fanX = (count) => Array.from({ length: count }, (_, index) => -1.4 + index * (fanSize + 0.04));
    const fanZ = chamberZ + 0.05;
    const floor = -caseSize.y / 2;
    if (towerLayout.bottomFans > 0) {
      addAir(fanX(towerLayout.bottomFans), (x, across, deep) => [
        [x + across * 1.3, floor - 0.09, fanZ + deep + 1.7], [x + across * 1.1, floor - 0.08, fanZ + deep + 0.45], [x + across, floor + 0.12, fanZ + deep],
        [x + across, floor + 0.7, fanZ + deep], [x + across * 1.1, floor + 1.6, fanZ + deep * 1.1]
      ], [coolAir, coolAir]);
    }
    if (towerLayout.topFans > 0) {
      addAir(fanX(towerLayout.topFans), (x, across, deep) => [
        [x + across * 1.2, 1.1, fanZ + deep * 1.2], [x + across, 1.8, fanZ + deep], [x + across, 2.3, fanZ + deep], [x + across * 1.5, 3.05, fanZ + deep * 1.5]
      ], [warmAir, warmAir]);
    }
  }

  function addShadow() {
    const map = canvasTexture(128, 128, (context) => {
      const gradient = context.createRadialGradient(64, 64, 8, 64, 64, 64);
      gradient.addColorStop(0, "rgba(0,0,0,.75)");
      gradient.addColorStop(0.5, "rgba(0,0,0,.4)");
      gradient.addColorStop(1, "rgba(0,0,0,0)");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 128, 128);
    });
    addMesh(model, new THREE.PlaneGeometry(8, 6), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
      [0, -caseSize.y / 2 - 0.26, 0], [-Math.PI / 2, 0, 0]);
  }

  // Generic parts of a micro ATX board. Its heat goes from one sensor to the next.
  function addBoard(component) {
    const chipsetPosition = [0.02, -0.86];
    // On the lower edge of the heatsink, which the graphics card does not cover.
    const chipsetProbe = [0.12, -0.92, boardZ + 0.13];
    const boardPart = component
      ? createPart(component, chipsetProbe, true, hasChipset(component) ? "Chipset" : undefined)
      : null;
    if (boardPart) {
      addProbes(boardPart, [
        { sensor: component.sensors.find((sensor) => sensor.type === "Temperature" && /^(Chipset|PCH)$/.test(sensor.name))?.name, position: chipsetProbe },
        { sensor: "Motherboard", position: [0.2, 0.06, boardZ + 0.04], label: hasChipset(component) ? "Placa base" : null },
        { sensor: "CPU Socket", position: [-1.6, 0.06, boardZ + 0.04], label: "Zócalo" }
      ]);
    }
    const partMaterial = (...options) => {
      const result = material(...options);
      if (boardPart) result.userData.part = boardPart;
      return result;
    };
    const heatMaterial = (color, options, heatLevel) => boardPart ? body(boardPart, color, options, heatLevel) : material(color, options);
    const [centerX, centerY] = boardCenter;
    const face = boardZ + 0.03;
    const left = centerX - boardSize / 2;
    const top = centerY + boardSize / 2;
    addBox(model, [boardSize, boardSize, 0.06], [centerX, centerY, boardZ], heatMaterial("#141a24", {}, 0.7));
    addMesh(model, new THREE.PlaneGeometry(boardSize, boardSize), heatMaterial("#ffffff", { map: boardTexture(), roughness: 0.5 }, 0.7), [centerX, centerY, face + 0.002]);

    const metal = heatMaterial("#2a303b", { metalness: 0.6, roughness: 0.38 }, 0.85);
    const plastic = partMaterial("#0c0f15", { roughness: 0.5 });
    const silver = partMaterial("#a7b1c0", { metalness: 0.85, roughness: 0.3 });

    // Connector cover and the two power stage heatsinks around the processor.
    addMesh(model, roundedBox(0.3, 1.5, 0.34, 0.03, 0.03), metal, [left + 0.17, 0.48, face + 0.17]);
    // Grey stripes and the yellow line of the TUF boards on that cover.
    const stripe = (y, length, width) => new THREE.BoxGeometry(width, length, 0.006).rotateZ(0.7).translate(left + 0.17, y, face + 0.342);
    addMesh(model, combine([1.08, 0.98].map((y) => stripe(y, 0.3, 0.035))), partMaterial("#8d95a3"));
    addMesh(model, stripe(0.12, 0.28, 0.018), partMaterial("#d9a62c"));
    addMesh(model, boxes(Array.from({ length: 6 }, (_, index) => [[0.05, 0.18, 0.2], [cpuPosition[0] - 0.36 + index * 0.145, top - 0.11, face + 0.13]])), metal);
    addBox(model, [0.86, 0.18, 0.06], [cpuPosition[0], top - 0.11, face + 0.03], metal);

    // Socket surroundings: coils and capacitors.
    addMesh(model, boxes(Array.from({ length: 7 }, (_, index) => [[0.08, 0.08, 0.06], [left + 0.4, 0.2 + index * 0.13, face + 0.03]])), plastic);
    const capacitors = [];
    for (let index = 0; index < 5; index++) capacitors.push([-0.33, 0.2 + index * 0.11]);
    for (let index = 0; index < 6; index++) capacitors.push([-1.95 + index * 0.11, -1.1]);
    addMesh(model, combine(capacitors.map(([x, y]) => new THREE.CylinderGeometry(0.036, 0.036, 0.09, 14).rotateX(Math.PI / 2).translate(x, y, face + 0.045))), silver);

    // Memory slots, expansion slots, chipset, battery and drive connectors.
    addMesh(model, boxes(Array.from({ length: 4 }, (_, index) => [[0.055, 1.3, 0.07], [memoryX + index * memoryPitch, memoryY, face + 0.035]])), plastic);
    addMesh(model, boxes([
      [[0.9, 0.07, 0.1], [-1.2, graphicsY, face + 0.05]],
      [[0.3, 0.07, 0.1], [-1.45, graphicsY - slotPitch * 2, face + 0.05]],
      [[0.9, 0.07, 0.1], [-1.2, graphicsY - slotPitch * 3, face + 0.05]]
    ]), plastic);
    addMesh(model, roundedBox(0.5, 0.5, 0.09, 0.05, 0.02),
      heatMaterial("#4a566a", { metalness: 0.65, roughness: 0.38 }), [...chipsetPosition, face + 0.05]);
    addMesh(model, new THREE.CylinderGeometry(0.1, 0.1, 0.03, 28).rotateX(Math.PI / 2), silver, [-0.45, -1.0, face + 0.02]);
    addMesh(model, boxes([[[0.1, 0.52, 0.12], [centerX + boardSize / 2 - 0.05, 0.62, face + 0.06]]]), plastic);

    const cable = partMaterial("#14171e", { roughness: 0.8 });
    // Main power cable, from the board edge to the dark column beside the tray.
    const cables = Array.from({ length: 10 }, (_, index) => {
      const y = 0.42 + index * 0.045;
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.28, y, face + 0.12),
        new THREE.Vector3(0.42, y + 0.02, face + 0.24),
        new THREE.Vector3(0.56, y - 0.1, face + 0.2),
        new THREE.Vector3(0.62, y - 0.3, trayZ)
      ]), 16, 0.022, 6);
    });
    addMesh(model, combine(cables), cable);
    // Processor power, from the small pass above the board, and the leads that lie over the lower fans.
    addMesh(model, combine([
      cableBundle([[-1.5, 1.72, trayZ], [-1.58, 1.66, face + 0.12], [-1.5, 1.4, face + 0.16], [-1.42, 1.2, face + 0.08]], 6, 0.022, 0.026, 20),
      cableBundle([[-1.05, -1.5, trayZ], [-1.0, -1.62, face + 0.15], [-1.35, -1.84, face + 0.3], [-1.85, -1.88, face + 0.45]], 3, 0.024, 0.035),
      cableBundle([[-1.6, -1.86, face + 0.5], [-0.9, -1.84, face + 0.32], [-0.3, -1.86, face + 0.45], [0.3, -1.8, face + 0.3], [0.56, -1.5, trayZ]], 4, 0.026, 0.04),
      cableBundle([[-0.02, -1.5, trayZ], [0.0, -1.62, face + 0.14], [0.22, -1.84, face + 0.3], [0.5, -2.0, face + 0.5]], 3, 0.022, 0.03),
      cableBundle([[-0.6, -1.12, face + 0.05], [-0.62, -1.2, face + 0.16], [-0.8, -1.42, face + 0.12], [-1.0, -1.52, trayZ]], 2, 0.02, 0.03, 20)
    ]), cable);
    addBox(model, [0.24, 0.14, 0.16], [-1.42, 1.16, face + 0.08], plastic);
  }

  function addProcessor(component, hasLiquidCooler) {
    const part = createPart(component, [cpuPosition[0] - 0.5, cpuPosition[1] - 0.45, boardZ + 0.15]);
    // The cores are under the cooler, so only their colour shows, around its edge.
    const cores = component.sensors.filter((sensor) => sensor.type === "Temperature" && /^CPU Core #\d+$/.test(sensor.name));
    const rows = Math.ceil(cores.length / 2);
    addProbes(part, cores.map(({ name }, index) => ({
      sensor: name,
      position: [cpuPosition[0] + (index % 2 ? 0.35 : -0.35), cpuPosition[1] + 0.4 - Math.floor(index / 2) * 0.8 / Math.max(1, rows - 1), boardZ + 0.1],
      isBuried: true
    })));
    const metal = body(part, "#8794a9", { metalness: 0.7, roughness: 0.35 });
    addMesh(model, roundedBox(1.08, 1.08, 0.1, 0.12, 0.015), metal, [...cpuPosition, boardZ + 0.08]);
    if (hasLiquidCooler) return;
    // Simple finned tower when no liquid cooler has been detected.
    const [x, y] = cpuPosition;
    addMesh(model, boxes(Array.from({ length: 16 }, (_, index) => [[0.95, 0.8, 0.018], [x, y, boardZ + 0.36 + index * 0.05]])), metal);
    const pipes = [-0.3, -0.1, 0.1, 0.3].map((offset) => new THREE.CylinderGeometry(0.035, 0.035, 1.05, 14).rotateX(Math.PI / 2).translate(x + offset, y, boardZ + 0.63));
    addMesh(model, combine(pipes), body(part, "#b98a6a", { metalness: 0.85, roughness: 0.3 }));
    addMesh(model, roundedBox(0.97, 0.82, 0.04, 0.04, 0.012), body(part, "#262d39"), [x, y, boardZ + 1.15]);
  }

  function addCooler(component) {
    const sideX = radiatorX;
    const fanZ = trayZ + 0.44;
    const part = createPart(component, [sideX + 0.3, 1.86, fanZ - 0.12]);
    const [blockX, blockY] = cpuPosition;

    // MSI MEG block: a deep box with a screen between two curved covers, which shows the coolant reading.
    const blockFront = boardZ + 0.86;
    const coverPaint = body(part, "#1c212b", { roughness: 0.32, metalness: 0.45 });
    addMesh(model, roundedBox(0.95, 0.92, 0.74, 0.05, 0.02), coverPaint, [blockX, blockY, boardZ + 0.49]);
    addMesh(model, roundedBox(0.91, 0.86, 0.02, 0.03, 0.006), body(part, "#07090e", { roughness: 0.15 }), [blockX, blockY, blockFront + 0.005]);
    addMesh(model, screenLip(0.94, 0.13, 0.035, 0.05), coverPaint, [blockX, blockY + 0.455, blockFront - 0.01]);
    addMesh(model, screenLip(0.94, 0.13, 0.035, 0.05).scale(1, -1, -1).translate(0, 0, 0.05), coverPaint, [blockX, blockY - 0.455, blockFront - 0.01]);
    // Slanted ribs on the side that faces the memory.
    addMesh(model, combine(Array.from({ length: 9 }, (_, index) => new THREE.BoxGeometry(0.014, 0.03, 0.5).rotateX(0.5).translate(blockX + 0.478, blockY - 0.28 + index * 0.07, boardZ + 0.52))),
      body(part, "#343c4a", { roughness: 0.4, metalness: 0.5 }));
    const screen = glow(part, "#ffffff");
    screen.map = canvasTexture(256, 256, () => {});
    addMesh(model, new THREE.PlaneGeometry(0.62, 0.62), screen, [blockX, blockY, blockFront + 0.018]);
    coolerScreen = { component, texture: screen.map, shown: null };
    addBox(model, [0.45, 0.026, 0.01], [blockX, blockY - 0.062, blockFront + 0.021], createHueGlow(part, 0.6));

    // Radiator (394 x 120 x 27 mm) upright beside the board. Corsair fans towards the glass, and the
    // MSI ones that came with it behind, in the second chamber.
    const radiatorZ = trayZ + 0.16;
    const radiatorPaint = body(part, "#323b4a", { roughness: 0.45, metalness: 0.4 });
    addMesh(model, roundedBox(1.2, 0.3, 0.29, 0.05, 0.02), radiatorPaint, [sideX, 1.83, radiatorZ]);
    addMesh(model, roundedBox(1.2, 0.17, 0.29, 0.05, 0.02), radiatorPaint, [sideX, -1.9, radiatorZ]);
    addMesh(model, boxes([
      [[0.05, 3.55, 0.27], [sideX - 0.575, -0.07, radiatorZ]],
      [[0.05, 3.55, 0.27], [sideX + 0.575, -0.07, radiatorZ]],
      ...Array.from({ length: 12 }, (_, index) => [[0.02, 3.55, 0.23], [sideX - 0.5 + index * 0.091, -0.07, radiatorZ]])
    ]), radiatorPaint);
    addMesh(model, boxes(Array.from({ length: 70 }, (_, index) => [[1.1, 0.012, 0.2], [sideX, -1.8 + index * 0.05, radiatorZ]])), body(part, "#1c222d", { metalness: 0.5 }));
    const { front, rear } = towerLayout.radiatorFans;
    const readFront = () => findRadiatorFan(state, "front");
    const readRear = () => findRadiatorFan(state, "rear");
    const rearFanZ = trayZ - 0.17;
    addFanLabel(`${front.count} ${front.brand}`, [sideX + 0.5, radiatorFanY[1], fanZ + 0.12], () => [readFront()], () => onSelect(component));
    addFanLabel(`${rear.count} ${rear.brand}`, [sideX + 0.5, radiatorFanY[2], rearFanZ - 0.12], () => [readRear()], () => onSelect(component));
    radiatorFanY.forEach((y, index) => {
      const fan = { radius: 0.55, rotation: [0, 0, 0] };
      addFan(model, part, { ...fan, position: [sideX, y, fanZ], light: "hub", hueOffset: index * 0.004, frameColor: "#dfe4ec", readFan: readFront });
      addFan(model, part, { ...fan, position: [sideX, y, rearFanZ], light: "none", frameColor: "#6b778c", readFan: readRear });
    });
    // From the main chamber, through the radiator and out of the grille behind it.
    const backZ = -caseSize.z / 2;
    addAir(radiatorFanY, (y, across, up) => [
      [sideX + across * 1.2, y + up * 1.2, fanZ + 0.85], [sideX + across, y + up, fanZ + 0.2], [sideX + across, y + up, rearFanZ],
      [sideX + across, y + up, backZ - 0.1], [sideX + across * 1.4 + 0.08, y + up * 1.3 + 0.15, backZ - 1.1]
    ], [coolAir, warmAir], { thickness: 0.019, readFan: () => readRear() ?? readFront() });

    // Braided tubes with metal fittings at both ends.
    const tubeMaterial = body(part, "#1f2632", { roughness: 0.8, bumpMap: braidTexture(), bumpScale: 1.5 });
    const fittings = [];
    for (const offset of [0, 0.24]) {
      const blockEnd = [blockX + 0.47, blockY - 0.14 + offset, boardZ + 0.48];
      const radiatorEnd = [1.08 + offset, 1.84, radiatorZ + 0.14];
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(...blockEnd),
        new THREE.Vector3(blockEnd[0] + 0.22, blockEnd[1], blockEnd[2] + 0.02),
        new THREE.Vector3(0.05, 0.74 + offset, boardZ + 0.74),
        new THREE.Vector3(0.62, 1.26 + offset * 0.8, boardZ + 0.9),
        new THREE.Vector3(1.0 + offset, 1.72 + offset * 0.3, boardZ + 0.78),
        new THREE.Vector3(1.08 + offset, 1.84, radiatorEnd[2] + 0.26),
        new THREE.Vector3(...radiatorEnd)
      ]);
      addMesh(model, new THREE.TubeGeometry(curve, 72, 0.068, 14), tubeMaterial);
      fittings.push(
        new THREE.CylinderGeometry(0.088, 0.088, 0.14, 24).rotateZ(Math.PI / 2).translate(blockEnd[0] + 0.05, blockEnd[1], blockEnd[2]),
        new THREE.CylinderGeometry(0.088, 0.088, 0.14, 24).rotateX(Math.PI / 2).translate(radiatorEnd[0], radiatorEnd[1], radiatorEnd[2] + 0.06));
    }
    addMesh(model, combine(fittings), body(part, "#7d899c", { metalness: 0.85, roughness: 0.28 }));
  }

  function drawCoolerScreen() {
    if (!coolerScreen) return;
    const text = formatDegrees(coolerScreen.component.temperature);
    const blockFan = state?.fans.find((fan) => fan.sourceKind === "cooling" && fan.name === "Pump Fan" && fan.rpm > 0);
    const speeds = [["BOMBA", coolerScreen.component.rpm], ["VENT.", blockFan?.rpm]].filter(([, rpm]) => rpm !== null && rpm !== undefined);
    const content = `${text} ${speeds}`;
    if (content === coolerScreen.shown) return;
    coolerScreen.shown = content;
    const context = coolerScreen.texture.image.getContext("2d");
    const gradient = context.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, "#0d1c38");
    gradient.addColorStop(1, "#17305a");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 256);
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#9fc4ff";
    context.font = "600 26px system-ui, sans-serif";
    context.fillText("LÍQUIDA", 128, 34);
    context.fillStyle = "#ffffff";
    context.font = "700 92px system-ui, sans-serif";
    context.fillText(text, 134, 98, 230);
    context.font = "600 25px system-ui, sans-serif";
    speeds.forEach(([name, rpm], index) => {
      const y = 190 + index * 36;
      context.textAlign = "left";
      context.fillStyle = "#9fc4ff";
      context.fillText(name, 18, y);
      context.textAlign = "right";
      context.fillStyle = "#ffffff";
      context.fillText(`${formatNumber(rpm)} RPM`, 238, y, 130);
    });
    coolerScreen.texture.needsUpdate = true;
  }

  function createBadge(text) {
    return canvasTexture(512, 96, (context) => {
      context.fillStyle = "#ffffff";
      context.font = "800 74px system-ui, sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(text, 256, 50, 500);
    });
  }

  function addGraphics(component, index) {
    const y = graphicsY - index * 0.62;
    const length = 2.8;
    const centerX = -caseSize.x / 2 + 0.12 + length / 2;
    const depth = 1.15;
    const centerZ = boardZ + 0.1 + depth / 2;
    const frontZ = centerZ + depth / 2;
    const part = createPart(component, [centerX - 0.7, y - 0.03, frontZ]);
    const flat = [Math.PI / 2, 0, 0];
    addProbes(part, [
      { sensor: "GPU Core", position: [centerX - 0.25, y - 0.05, frontZ + 0.02] },
      { sensor: "GPU Hot Spot", position: [centerX - 0.7, y - 0.05, frontZ + 0.02], label: "Punto caliente" },
      { sensor: "GPU Memory Junction", position: [centerX - 1.1, y - 0.05, frontZ + 0.02] }
    ]);

    // From top to bottom: metal backplate, circuit board, fins and the shroud that holds the fans.
    addMesh(model, slottedPanel(length, depth, 0.03, [{ x: length / 2 - 0.45, y: 0, width: 0.58, height: 0.72, radius: 0.05 }]),
      body(part, "#3b4350", { metalness: 0.6, roughness: 0.5 }), [centerX, y + 0.2, centerZ], flat);
    // Lighter raised plate of the backplate, with the brand on it.
    const plate = new THREE.Shape([[-1.32, 0.3], [-1.12, 0.52], [-0.05, 0.52], [0.18, 0.36], [0.18, -0.5], [-1.32, -0.5]].map(([px, pz]) => new THREE.Vector2(px, pz)));
    addMesh(model, new THREE.ExtrudeGeometry(plate, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.008, bevelSegments: 1 }),
      body(part, "#77818f", { metalness: 0.55, roughness: 0.5 }), [centerX, y + 0.232, centerZ], flat);
    addBox(model, [length - 0.8, 0.025, depth - 0.06], [centerX - 0.4, y + 0.165, centerZ], body(part, "#10151d"));
    addMesh(model, boxes(Array.from({ length: 52 }, (_, fin) => [[0.014, 0.2, depth - 0.12], [centerX - length / 2 + 0.1 + fin * (length - 0.2) / 51, y + 0.05, centerZ]])),
      body(part, "#8792a4", { metalness: 0.8, roughness: 0.35 }));
    const shroud = body(part, "#1f252f", { roughness: 0.42, metalness: 0.3 });
    const profile = new THREE.Shape([[-1.3, -0.2], [1.22, -0.2], [1.3, -0.1], [1.3, 0.12], [1.12, 0.12], [1.0, 0.07], [-0.32, 0.07], [-0.44, 0.0], [-1.12, 0.0], [-1.22, 0.07], [-1.3, 0.07]]
      .map(([px, py]) => new THREE.Vector2(px * length / 2.6, py)));
    for (const side of [-1, 1]) {
      const face = new THREE.ExtrudeGeometry(profile, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.012, bevelSegments: 2 });
      addMesh(model, face, shroud, [centerX, y, centerZ + side * (depth / 2 - 0.05) - 0.025]);
    }
    addBox(model, [0.05, 0.3, depth - 0.1], [centerX + length / 2 - 0.03, y - 0.04, centerZ], shroud);
    addBox(model, [length - 0.05, 0.03, depth - 0.1], [centerX, y - 0.12, centerZ], body(part, "#0d1118", { roughness: 0.8 }));

    // Lit brand with its line and the light it throws on the shroud, and the series printed in grey.
    const badgeX = centerX + 0.62;
    const badgeColor = "#3f97ff";
    const badgeHalo = glow(part, badgeColor);
    Object.assign(badgeHalo, { map: haloTexture(), transparent: true, opacity: 0.3, depthWrite: false });
    addMesh(model, new THREE.CircleGeometry(0.42, 40).scale(1, 0.32, 1), badgeHalo, [badgeX, y - 0.075, frontZ + 0.007]);
    const badgeMaterial = glow(part, badgeColor);
    Object.assign(badgeMaterial, { map: createBadge(towerLayout.graphicsBadge), transparent: true });
    addMesh(model, new THREE.PlaneGeometry(0.76, 0.143), badgeMaterial, [badgeX, y - 0.055, frontZ + 0.01]);
    addBox(model, [0.76, 0.014, 0.006], [badgeX, y - 0.145, frontZ + 0.008], glow(part, badgeColor));
    addMesh(model, new THREE.PlaneGeometry(0.76, 0.143), body(part, "#8a93a2", { map: createBadge(towerLayout.graphicsSeries), transparent: true }, 0.3), [centerX - 0.9, y - 0.09, frontZ + 0.008]);

    // Power cable: out of the edge that faces the glass, down in front of the card and to the tray.
    if (index === 0) {
      const cable = material("#12151b", { roughness: 0.8 });
      cable.userData.part = part;
      const plugX = centerX + 0.08;
      addBox(model, [0.36, 0.09, 0.14], [plugX, y + 0.12, frontZ + 0.02], cable);
      addMesh(model, cableBundle([
        [plugX, y + 0.13, frontZ + 0.06], [plugX - 0.02, y + 0.06, frontZ + 0.17], [plugX - 0.06, y - 0.35, frontZ + 0.14], [plugX - 0.02, y - 0.95, frontZ - 0.08],
        [plugX + 0.3, y - 1.35, frontZ - 0.4], [plugX + 0.8, y - 1.45, boardZ + 0.35], [plugX + 1.16, y - 1.2, trayZ]
      ], 8, 0.026, 0.028, 60), cable);
    }

    // Dark bracket with the video outputs, sunk in the rear wall like the slot covers.
    const bracketHoles = honeycomb({ x: 0.03, y: -0.09, width: 0.96, height: 0.14, columns: 18, rows: 3, size: 0.034 });
    addMesh(model, slottedPanel(1.12, 0.385, 0.025, bracketHoles), material("#1b202a", { metalness: 0.5, roughness: 0.45 }), [slotPlateX, y, 0.38], [0, -Math.PI / 2, 0]);
    for (const [size, color, metalness] of [[0, "#8d97a8", 0.75], [0.022, "#0a0d13", 0]]) {
      addMesh(model, boxes(graphicsPorts.map((z) => [[0.02 + size / 4, 0.085 - size, 0.19 - size], [slotPlateX - 0.018, y + graphicsPortY, z]])), material(color, { metalness, roughness: 0.35 }));
    }

    const fans = state.fans.filter((fan) => fan.sourceKind === "gpu" && fan.source === component.name);
    const readFan = (id) => state?.fans.find((candidate) => candidate.id === id) ?? null;
    // The card may report fewer fans than it has: the last reading is the one that several share.
    const drawnFans = fans.length === 0 ? [] : Array.from({ length: index === 0 ? Math.max(towerLayout.graphicsFans, fans.length) : fans.length }, (_, fanIndex) => fans[Math.min(fanIndex, fans.length - 1)]);
    if (fans.length > 0) {
      addFanLabel("Vent. GPU", [centerX + 0.2, y - 0.22, frontZ - 0.1], () => fans.map((fan) => readFan(fan.id)), () => onSelect(component));
    }
    drawnFans.forEach((fan, fanIndex) => {
      const x = centerX + (fanIndex - (drawnFans.length - 1) / 2) * (length / drawnFans.length);
      const radius = Math.min(0.5, length / drawnFans.length / 2 - 0.05);
      addMesh(model, new THREE.TorusGeometry(radius + 0.02, 0.022, 8, 48), shroud, [x, y - 0.2, centerZ], flat);
      addFan(model, part, {
        radius,
        position: [x, y - 0.24, centerZ],
        rotation: flat,
        light: "none",
        bladeColor: "#c3ccda",
        readFan: () => readFan(fan.id)
      });
      // Up through the fan and the fins, and out over the edge that faces the glass.
      addAir([x], (fanX, across, deep) => {
        const spread = radius / 0.5;
        const lane = fanX + across * spread;
        const z = centerZ + deep * spread;
        return [
          [lane + across * 0.4, y - 1.0, z + 0.15], [lane, y - 0.5, z], [lane, y - 0.2, z], [lane, y + 0.12, centerZ + depth * 0.3],
          [lane, y + 0.15, frontZ + 0.06], [lane + across * 0.2, y + 0.42, frontZ + 0.17], [lane + across * 0.4, y + 0.95, frontZ + 0.2]
        ];
      }, [coolAir, warmAir], { readFan: () => readFan(fan.id) });
    });
  }

  function addMemory(component) {
    const part = createPart(component, [0, 1, 0], false);
    // Two modules go in alternate slots, like in a real dual channel setup.
    const spacing = component.moduleCount > 2 ? memoryPitch : memoryPitch * 2;
    const spreader = body(part, "#2b3443", { metalness: 0.6, roughness: 0.35 });
    const edge = body(part, "#3d4655", { metalness: 0.8, roughness: 0.3 });
    for (let index = 0; index < component.moduleCount; index++) {
      const x = memoryX + index * spacing;
      const z = boardZ + 0.22;
      addMesh(model, roundedBox(0.34, 1.27, 0.07, 0.03, 0.012), spreader, [x, memoryY, z], [0, Math.PI / 2, 0]);
      addMesh(model, boxes([
        [[0.03, 1.12, 0.03], [x, memoryY, z + 0.17]],
        ...Array.from({ length: 5 }, (_, rib) => [[0.082, 0.02, 0.2], [x, memoryY - 0.4 + rib * 0.2, z + 0.04]])
      ]), edge);
    }
  }

  // Heatsink over an M.2 drive.
  function addDisk(component, index) {
    const position = index % 2 === 0 ? [-1.0, 0.03] : [-0.75, -0.76];
    const y = position[1] - Math.floor(index / 2) * 0.24;
    const part = createPart(component, [position[0] + 0.3, y, boardZ + 0.14]);
    addProbes(part, [
      { sensor: "Temperature #1", position: [position[0] - 0.24, y, boardZ + 0.132] },
      { sensor: "Temperature #2", position: [position[0] + 0.16, y, boardZ + 0.132] }
    ]);
    addMesh(model, roundedBox(0.84, 0.21, 0.05, 0.03, 0.01), body(part, "#6c7a91", { metalness: 0.65, roughness: 0.4 }), [position[0], y, boardZ + 0.07]);
    addMesh(model, boxes(Array.from({ length: 5 }, (_, fin) => [[0.62, 0.02, 0.035], [position[0] - 0.03, y - 0.076 + fin * 0.038, boardZ + 0.11]])),
      body(part, "#94a1b6", { metalness: 0.7, roughness: 0.35 }));
    addMesh(model, new THREE.CylinderGeometry(0.03, 0.03, 0.02, 16).rotateX(Math.PI / 2), body(part, "#c3cbd8", { metalness: 0.9, roughness: 0.25 }), [position[0] + 0.36, y, boardZ + 0.1]);
  }

  function clearModel() {
    model.traverse((node) => {
      node.geometry?.dispose();
      node.material?.map?.dispose();
      node.material?.bumpMap?.dispose();
      node.material?.dispose();
    });
    scene.remove(model);
    labelLayer.replaceChildren();
    lines.replaceChildren();
    model = new THREE.Group();
    parts = [];
    spinners = [];
    rainbowRings = [];
    hueGlows = [];
    airStreams = [];
    coolerScreen = null;
    stickers = null;
    hoveredPart = null;
  }

  function setComponents(nextState) {
    state = nextState;
    clearModel();
    const ofKind = (kind) => state.components.filter((component) => component.kind === kind);
    addCase(ofKind("cooling").length > 0, Math.min(2, ofKind("gpu").length));
    addShadow();
    addCaseFans();
    addBoard(ofKind("board")[0]);
    ofKind("cpu").slice(0, 1).forEach((component) => addProcessor(component, ofKind("cooling").length > 0));
    ofKind("cooling").slice(0, 1).forEach(addCooler);
    ofKind("gpu").slice(0, 2).forEach(addGraphics);
    ofKind("memory").forEach(addMemory);
    ofKind("disk").slice(0, 4).forEach(addDisk);
    model.traverse((node) => {
      if (node.material?.isMeshStandardMaterial) node.castShadow = node.receiveShadow = true;
    });
    // The rotors turn, so a fixed shadow of their blades would look wrong.
    for (const { rotor } of spinners) rotor.traverse((node) => { node.castShadow = false; });
    scene.add(model);
    renderer.shadowMap.needsUpdate = true;
    advanceLights(0);
    paint();
    requestRender();
  }

  function paint() {
    const isHeat = mode === "heat";
    drawCoolerScreen();
    // Stopped fans move no air.
    for (const { mesh, readFan } of airStreams) mesh.visible = turnSpeed(readFan()) > 0;
    rearLight.visible = !isHeat;
    frontLight.visible = !isHeat;
    if (stickers) stickers.visible = !isHeat;
    // The white case is dimmed so that the lit parts stand out.
    ambient.intensity = isHeat ? 0.5 : 0.3;
    keyLight.intensity = isHeat ? 0.9 : 0.85;
    scene.environmentIntensity = isHeat ? 0.4 : 0.34;
    for (const part of parts) {
      const limit = part.component?.warningTemperature;
      const temperature = part.readTemperature ? part.readTemperature() : part.component?.temperature;
      const color = heatColor(temperature, limit);
      part.heatMap?.setReadings(isHeat ? part.probes.map(({ position, read }) => ({ position, temperature: read() })) : [], limit);
      for (const { marker, dot, read } of part.probes ?? []) {
        if (!marker) continue;
        marker.visible = isHeat && hasReading(read());
        if (marker.visible) dot.color.copy(heatColor(read(), limit));
      }
      // The heat map already has the colour: here only its strength is needed.
      const glowColor = part.heatMap?.isActive() ? new THREE.Color("#ffffff") : color;
      const isMarked = part === hoveredPart || (selectedId !== null && part.component?.id === selectedId);
      for (const { material: target, color: base, heatLevel } of part.bodies) {
        target.color.copy(isHeat ? color ?? new THREE.Color("#3a4353") : base);
        target.emissive.copy(isHeat && color ? glowColor : new THREE.Color(0));
        if (isHeat && color) target.color.multiplyScalar(heatLevel);
        target.emissiveIntensity = isHeat ? 0.4 * heatLevel : 0;
        if (isMarked) {
          target.emissive.lerp(highlight, isHeat ? 0.35 : 1);
          target.emissiveIntensity = isHeat ? 0.6 * heatLevel : 0.13;
        }
      }
      for (const { material: target, color: base, hasVertexColors } of part.glows) {
        target.color.copy(isHeat ? color ?? new THREE.Color("#4b566a") : base);
        if (hasVertexColors && target.vertexColors === isHeat) {
          target.vertexColors = !isHeat;
          target.needsUpdate = true;
        }
      }
      if (part.readFans) {
        const fans = part.readFans().filter(Boolean);
        part.isHidden = false;
        part.hasReading = fans.some((fan) => fan.state !== "noSignal" || hasOnlyPower(fan));
        setText(part.label.value, [...new Set((fans.length > 0 ? fans : [null]).map(fanReading))].join(" / "));
        part.label.node.style.setProperty("--labelColor", fans.some((fan) => fan.rpm > 0 || hasOnlyPower(fan)) ? "#2fc48d" : "#8593aa");
      } else if (part.label) {
        part.label.node.classList.toggle("isSelected", isMarked);
        const { node, value } = part.label;
        // The extra sensors are only labelled in "Calor", to keep "Luces" clear.
        part.isHidden = !hasReading(temperature) || (part.readTemperature !== undefined && !isHeat);
        setText(value, formatDegrees(temperature));
        node.style.setProperty("--labelColor", `#${(color ?? new THREE.Color("#8593aa")).getHexString()}`);
      }
    }
  }

  // Labels sit in two columns beside the tower, so they never cover each other or the parts.
  function placeLabels(width, height) {
    const topLimit = 78;
    const gap = 6;
    const columns = { left: [], right: [] };
    for (const part of parts.filter((candidate) => candidate.label)) {
      const { node, line } = part.label;
      node.hidden = part.isHidden || (part.readFans && !part.hasReading && width < narrowWidth);
      line.style.display = node.hidden ? "none" : "";
      if (node.hidden) continue;
      const point = part.anchor.clone().project(camera);
      const x = (point.x + 1) / 2 * width;
      const y = (1 - point.y) / 2 * height;
      columns[x < width / 2 ? "left" : "right"].push({ part, x, y, width: node.offsetWidth, height: node.offsetHeight });
    }
    // Sharing evenly keeps one side from overflowing on a phone.
    const [longest, shortest] = columns.left.length > columns.right.length ? [columns.left, columns.right] : [columns.right, columns.left];
    longest.sort((left, right) => Math.abs(left.x - width / 2) - Math.abs(right.x - width / 2));
    while (longest.length - shortest.length > 1) shortest.push(longest.shift());

    for (const [side, items] of Object.entries(columns)) {
      items.sort((left, right) => left.y - right.y);
      let nextTop = topLimit;
      for (const item of items) {
        item.top = Math.max(nextTop, item.y - item.height / 2);
        nextTop = item.top + item.height + gap;
      }
      let limit = height - 32;
      for (const item of [...items].reverse()) {
        item.top = Math.min(item.top, limit - item.height);
        limit = item.top - gap;
        const left = side === "left" ? 10 : width - item.width - 10;
        const { node, line } = item.part.label;
        node.style.transform = `translate(${left.toFixed(1)}px, ${item.top.toFixed(1)}px)`;
        line.setAttribute("x1", side === "left" ? left + item.width : left);
        line.setAttribute("y1", item.top + item.height / 2);
        line.setAttribute("x2", item.x);
        line.setAttribute("y2", item.y);
      }
    }
  }

  // The turning fans are information, so they only stop with the button. The light show is
  // decoration and also respects the system setting, unless the button has asked for it.
  function isSpinning() {
    return container.clientHeight >= minimumHeight && motion !== "off" && spinners.some((spinner) => turnSpeed(spinner.readFan()) > 0);
  }

  const areLightsMoving = () => motion === "on" || (motion === null && !reducedMotion.matches);
  const isLightShow = () => mode === "lights" && container.clientHeight >= minimumHeight && areLightsMoving();

  function advanceLights(elapsedSeconds) {
    hueTime = (hueTime + elapsedSeconds * hueSpeed) % 1;
    for (const ring of rainbowRings) ring.rotation.z = hueTime * Math.PI * 2;
    for (const { entry, offset, lightness } of hueGlows) {
      entry.color.setHSL((hueTime + offset) % 1, 1, lightness);
      entry.material.color.copy(entry.color);
    }
    frontLight.color.setHSL(hueTime, 1, 0.55);
    rearLight.color.setHSL((hueTime + 0.78) % 1, 1, 0.6);
  }

  function step(elapsedSeconds) {
    if (pointers.size === 0 && Math.abs(glide) > 0.02) {
      view.yaw += glide * elapsedSeconds;
      glide *= Math.exp(-4 * elapsedSeconds);
    }
    if (isReturning) {
      const amount = 1 - Math.exp(-9 * elapsedSeconds);
      for (const axis of Object.keys(homeView)) view[axis] += (homeView[axis] - view[axis]) * amount;
      isReturning = Object.keys(homeView).some((axis) => Math.abs(view[axis] - homeView[axis]) > 0.002);
    }
    if (isLightShow()) advanceLights(elapsedSeconds);
    if (motion === "off") return;
    for (const { rotor, readFan } of spinners) rotor.rotation.z -= turnSpeed(readFan()) * Math.PI * 2 * elapsedSeconds;
    for (const { map, readFan } of airStreams) map.offset.x = (map.offset.x - turnSpeed(readFan()) * 1.6 * elapsedSeconds) % 1;
  }

  function draw() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    // With the panel fully open there is no room for the tower, so nothing is drawn.
    const isTooSmall = width === 0 || height < minimumHeight;
    container.classList.toggle("isTooSmall", isTooSmall);
    if (isTooSmall) return;
    const halfAngle = THREE.MathUtils.degToRad(camera.fov / 2);
    // Far enough to fit the tower in the free area, whichever side is tighter.
    const distance = Math.max(3.15 / Math.tan(halfAngle) * height / Math.max(120, height - 90), 3.0 / (Math.tan(halfAngle) * camera.aspect)) / view.zoom;
    camera.position.set(
      Math.sin(view.yaw) * Math.cos(view.pitch) * distance,
      Math.sin(view.pitch) * distance,
      Math.cos(view.yaw) * Math.cos(view.pitch) * distance);
    camera.lookAt(0, 0, 0);
    // Lower the picture to leave room for the buttons on top.
    camera.setViewOffset(width, height, 0, -12, width, height);
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
    placeLabels(width, height);
    // Seen from behind, the lines point at parts that the case hides.
    lines.style.opacity = Math.cos(view.yaw) < 0 ? 0.35 : 1;
  }

  function onFrame(time) {
    frameRequest = 0;
    const isMoving = isSpinning() || isReturning || Math.abs(glide) > 0.02;
    const isAnimated = isMoving || isLightShow();
    // The lights change slowly, so on their own they need half the frames.
    if (time - lastFrame < (isMoving ? frameMs : lightsFrameMs) - 2 && pointers.size === 0) {
      requestRender();
      return;
    }
    step(Math.min(0.1, (time - lastFrame) / 1000));
    lastFrame = time;
    updateHover();
    draw();
    if (isAnimated) requestRender();
  }

  function requestRender() {
    if (frameRequest === 0 && !document.hidden) frameRequest = requestAnimationFrame(onFrame);
  }

  function resize() {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    requestRender();
  }

  // First part under a point. The case hides what is behind it; the glass and the glow do not.
  function partAt({ clientX, clientY }) {
    const bounds = surface.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return null;
    raycaster.setFromCamera(new THREE.Vector2((clientX - bounds.left) / bounds.width * 2 - 1, 1 - (clientY - bounds.top) / bounds.height * 2), camera);
    const hit = raycaster.intersectObject(model, true).find(({ object }) => object.material.depthWrite);
    return hit?.object.material.userData.part ?? null;
  }

  function updateHover() {
    if (!hoverPoint) return;
    const part = pointers.size > 0 ? hoveredPart : partAt(hoverPoint);
    hoverPoint = null;
    if (part === hoveredPart) return;
    hoveredPart = part;
    surface.style.cursor = part ? "pointer" : "";
    surface.title = part ? part.component ? kindName(part.component.kind) : "Ventiladores de la caja" : "";
    paint();
  }

  const pinchDistance = () => {
    const [first, second] = [...pointers.values()];
    return Math.hypot(first.x - second.x, first.y - second.y);
  };
  const clamp = (value, [low, high]) => Math.min(high, Math.max(low, value));
  const surface = renderer.domElement;
  let tap = null;

  surface.addEventListener("pointerdown", (event) => {
    surface.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, time: event.timeStamp });
    tap = pointers.size === 1 && event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    glide = 0;
    isReturning = false;
  });
  surface.addEventListener("pointermove", (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) {
      if (event.pointerType === "mouse") {
        hoverPoint = { clientX: event.clientX, clientY: event.clientY };
        requestRender();
      }
      return;
    }
    if (tap && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > tapDistance) tap = null;
    // A finger never stays perfectly still, so the tower waits until it is clearly a drag.
    if (tap) return;
    const before = pointers.size === 2 ? pinchDistance() : 0;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, time: event.timeStamp });
    if (pointers.size === 2) {
      view.zoom = clamp(view.zoom * pinchDistance() / Math.max(1, before), zoomLimits);
    } else if (pointers.size === 1) {
      const turn = -(event.clientX - previous.x) * 0.009;
      view.yaw += turn;
      view.pitch = clamp(view.pitch + (event.clientY - previous.y) * 0.007, pitchLimits);
      glide = turn / Math.max(0.008, (event.timeStamp - previous.time) / 1000);
    }
    requestRender();
  });
  for (const name of ["pointerup", "pointercancel"]) {
    surface.addEventListener(name, (event) => {
      const last = pointers.get(event.pointerId);
      if (last && event.timeStamp - last.time > 80) glide = 0;
      glide = clamp(glide, [-6, 6]);
      if (reducedMotion.matches || pointers.size > 1) glide = 0;
      pointers.delete(event.pointerId);
      if (tap && name === "pointerup") {
        glide = 0;
        const part = partAt(event);
        if (part) onSelect(part.component);
      }
      tap = null;
      requestRender();
    });
  }
  surface.addEventListener("pointerleave", () => {
    hoverPoint = null;
    if (!hoveredPart) return;
    hoveredPart = null;
    paint();
    requestRender();
  });
  surface.addEventListener("wheel", (event) => {
    event.preventDefault();
    view.zoom = clamp(view.zoom * Math.exp(-event.deltaY * 0.001), zoomLimits);
    requestRender();
  }, { passive: false });
  document.addEventListener("visibilitychange", requestRender);
  // Phones drop the graphics memory of pages in the background, and these two are drawn only once.
  surface.addEventListener("webglcontextrestored", () => {
    reflections.dispose();
    reflections = createReflections(renderer);
    scene.environment = reflections.texture;
    renderer.shadowMap.needsUpdate = true;
    requestRender();
  });
  new ResizeObserver(resize).observe(container);
  resize();

  return {
    setComponents,
    resize,
    update(nextState) {
      state = nextState;
      paint();
      requestRender();
    },
    setMode(nextMode) {
      mode = nextMode;
      paint();
      requestRender();
    },
    setMotion(nextMotion) {
      motion = nextMotion;
      requestRender();
    },
    setSelected(componentId) {
      selectedId = componentId;
      if (!state) return;
      paint();
      requestRender();
    },
    recenter() {
      // Take the short way round after several turns.
      view.yaw = homeView.yaw + Math.atan2(Math.sin(view.yaw - homeView.yaw), Math.cos(view.yaw - homeView.yaw));
      glide = 0;
      isReturning = !reducedMotion.matches;
      if (reducedMotion.matches) Object.assign(view, homeView);
      requestRender();
    }
  };
}
