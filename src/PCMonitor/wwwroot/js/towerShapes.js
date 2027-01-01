import * as THREE from "/vendor/three-r188/three.module.js";

// Shapes and textures of the 3D tower. Nothing here knows about sensors or colours.

// Joins several geometries that share a material, so that they are drawn in one go.
export function combine(geometries) {
  const flat = geometries.map((geometry) => geometry.index ? geometry.toNonIndexed() : geometry);
  const result = new THREE.BufferGeometry();
  for (const [name, size] of [["position", 3], ["normal", 3], ["uv", 2]]) {
    const values = new Float32Array(flat.reduce((total, geometry) => total + geometry.getAttribute(name).count * size, 0));
    let offset = 0;
    for (const geometry of flat) {
      const { array } = geometry.getAttribute(name);
      values.set(array, offset);
      offset += array.length;
    }
    result.setAttribute(name, new THREE.BufferAttribute(values, size));
  }
  return result;
}

// Each box is [size, position].
export function boxes(list) {
  return combine(list.map(([size, position]) => new THREE.BoxGeometry(...size).translate(...position)));
}

function outline(shape, x, y, width, height, radius) {
  const left = x - width / 2;
  const bottom = y - height / 2;
  const right = left + width;
  const top = bottom + height;
  shape.moveTo(left + radius, bottom);
  shape.lineTo(right - radius, bottom);
  shape.absarc(right - radius, bottom + radius, radius, -Math.PI / 2, 0);
  shape.lineTo(right, top - radius);
  shape.absarc(right - radius, top - radius, radius, 0, Math.PI / 2);
  shape.lineTo(left + radius, top);
  shape.absarc(left + radius, top - radius, radius, Math.PI / 2, Math.PI);
  shape.lineTo(left, bottom + radius);
  shape.absarc(left + radius, bottom + radius, radius, Math.PI, Math.PI * 1.5);
  return shape;
}

// Box with rounded corners and a small bevel that catches the light. Centred on the origin.
export function roundedBox(width, height, depth, radius = 0.05, bevel = 0.015) {
  const shape = outline(new THREE.Shape(), 0, 0, width - bevel * 2, height - bevel * 2, radius);
  return new THREE.ExtrudeGeometry(shape, {
    depth: depth - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 5
  }).translate(0, 0, bevel - depth / 2);
}

// Long slots in lines, with every other line shifted half a slot, like the grilles of the real case.
// They run along the width, or along the height when "isUpright".
export function staggeredSlots({ x, y, width, height, lines, count, thickness = 0.035, gap = 0.07, isUpright = false }) {
  const [along, across] = isUpright ? [height, width] : [width, height];
  const pitch = along / count;
  const slots = [];
  for (let line = 0; line < lines; line++) {
    const offset = (line + 0.5) / lines * across - across / 2;
    const shift = line % 2 ? pitch / 2 : 0;
    for (let index = 0; index <= count; index++) {
      const start = Math.max(0, index * pitch - shift);
      const end = Math.min(along, (index + 1) * pitch - shift) - gap;
      if (end - start < thickness * 2) continue;
      const middle = (start + end) / 2 - along / 2;
      slots.push(isUpright
        ? { x: x + offset, y: y + middle, width: thickness, height: end - start }
        : { x: x + middle, y: y + offset, width: end - start, height: thickness });
    }
  }
  return slots;
}

// Round holes in rows, with every other row shifted half a hole, like a honeycomb.
export function honeycomb({ x, y, width, height, columns, rows, size }) {
  const pitch = width / (columns + 0.5);
  return Array.from({ length: columns * rows }, (_, index) => {
    const row = Math.floor(index / columns);
    return {
      x: x - width / 2 + (index % columns + 0.5 + (row % 2) / 2) * pitch,
      y: y - height / 2 + (row + 0.5) * height / rows,
      width: size,
      height: size
    };
  });
}

// Flat sheet with real holes: the light and the parts behind show through them.
export function slottedPanel(width, height, thickness, slots) {
  const shape = outline(new THREE.Shape(), 0, 0, width, height, 0.001);
  for (const slot of slots) {
    shape.holes.push(outline(new THREE.Path(), slot.x, slot.y, slot.width, slot.height, slot.radius ?? Math.min(slot.width, slot.height) * 0.49));
  }
  return new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 3 }).translate(0, 0, -thickness / 2);
}

// Square fan frame with its four screw holes, and the struts that hold the motor at the back.
export function fanFrame(size, holeRadius) {
  const shape = outline(new THREE.Shape(), 0, 0, size - 0.02, size - 0.02, 0.09);
  shape.holes.push(new THREE.Path().absarc(0, 0, holeRadius, 0, Math.PI * 2, true));
  const corner = size / 2 - 0.085;
  for (const x of [-corner, corner]) {
    for (const y of [-corner, corner]) shape.holes.push(new THREE.Path().absarc(x, y, 0.028, 0, Math.PI * 2, true));
  }
  const frame = new THREE.ExtrudeGeometry(shape, {
    depth: 0.2, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 1, curveSegments: 14
  }).translate(0, 0, -0.1);
  return combine([frame, ...motorMount(holeRadius)]);
}

function motorMount(holeRadius) {
  const struts = [0, 1, 2, 3].map((index) => new THREE.BoxGeometry(holeRadius, 0.035, 0.02)
    .translate(holeRadius / 2, 0, -0.095)
    .rotateZ(index * Math.PI / 2 + 0.35));
  const motor = new THREE.CylinderGeometry(holeRadius * 0.28, holeRadius * 0.28, 0.02, 24).rotateX(Math.PI / 2).translate(0, 0, -0.095);
  return [...struts, motor];
}

const padScrew = 0.115;

// Round fan frame with a separate pad on each corner, and gaps between the pads.
export function paddedFanFrame(size, holeRadius) {
  const half = size / 2 - 0.012;
  const bevel = { bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.008, bevelSegments: 1 };
  const ring = new THREE.Shape().absarc(0, 0, half, 0, Math.PI * 2);
  ring.holes.push(new THREE.Path().absarc(0, 0, holeRadius, 0, Math.PI * 2, true));
  const pads = [0, 1, 2, 3].map((index) => {
    const pad = new THREE.Shape();
    pad.moveTo(half, 0.31);
    pad.lineTo(half, half - 0.09);
    pad.lineTo(half - 0.09, half);
    pad.lineTo(0.31, half);
    pad.absarc(0, 0, holeRadius + 0.012, Math.PI / 2 - 0.5, 0.5, true);
    pad.closePath();
    return new THREE.ExtrudeGeometry(pad, { depth: 0.2, ...bevel }).translate(0, 0, -0.1).rotateZ(index * Math.PI / 2);
  });
  return combine([
    new THREE.ExtrudeGeometry(ring, { depth: 0.21, curveSegments: 32, ...bevel }).translate(0, 0, -0.1),
    ...pads, ...motorMount(holeRadius)
  ]);
}

// Dark screws on the pads of the previous frame.
export function padScrews(size) {
  const place = size / 2 - padScrew;
  return combine([-place, place].flatMap((x) => [-place, place].map((y) =>
    new THREE.CylinderGeometry(0.036, 0.036, 0.02, 16).rotateX(Math.PI / 2).translate(x, y, 0.112))));
}

// Round cables that share a path, side by side. "spread" is the distance between neighbours.
export function cableBundle(points, count, radius, spread, segments = 40) {
  return combine(Array.from({ length: count }, (_, index) => {
    const angle = index * 2.4;
    const reach = spread * Math.sqrt(index);
    const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) =>
      new THREE.Vector3(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach * 0.6, z + Math.sin(angle) * reach)));
    return new THREE.TubeGeometry(curve, segments, radius, 7);
  }));
}

// Cable that fades out at its far end.
export function fadingCable(points, radius) {
  const geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point))), 48, radius, 8);
  const uvs = geometry.getAttribute("uv");
  const tones = new Float32Array(uvs.count * 4).fill(1);
  for (let index = 0; index < uvs.count; index++) tones[index * 4 + 3] = Math.min(1, (1 - uvs.getX(index)) / 0.25);
  geometry.setAttribute("color", new THREE.BufferAttribute(tones, 4));
  return geometry;
}

// Cover over the edge of a screen: thick on the left and thin on the right, with a soft step between.
export function screenLip(width, thick, thin, depth) {
  const half = width / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-half, 0);
  shape.lineTo(half, 0);
  shape.lineTo(half, -thin);
  shape.lineTo(half * 0.5, -thin);
  shape.bezierCurveTo(half * 0.1, -thin, half * 0.05, -thick, -half * 0.3, -thick);
  shape.lineTo(-half, -thick);
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 2, curveSegments: 14
  });
}

// Swept and twisted blades, wider at the tip like those of a real fan.
export function fanBlades(radius, count, depth) {
  const along = 7;
  const across = 4;
  const inner = radius * 0.24;
  const outer = radius * 0.93;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let blade = 0; blade < count; blade++) {
    const first = positions.length / 3;
    for (let row = 0; row <= along; row++) {
      const reach = row / along;
      const distance = inner + (outer - inner) * reach;
      const chord = Math.PI * 2 / count * (0.74 + 0.16 * reach);
      for (let column = 0; column <= across; column++) {
        const side = column / across - 0.5;
        const angle = blade * Math.PI * 2 / count + 0.5 * reach ** 1.4 + side * chord;
        const camber = (0.25 - side * side) * depth * 0.35;
        positions.push(Math.cos(angle) * distance, Math.sin(angle) * distance, side * depth * (1 - 0.35 * reach) + camber);
        uvs.push(reach, side + 0.5);
      }
    }
    for (let row = 0; row < along; row++) {
      for (let column = 0; column < across; column++) {
        const corner = first + row * (across + 1) + column;
        const next = corner + across + 1;
        indices.push(corner, next, corner + 1, corner + 1, next, next + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function canvasTexture(width, height, paint) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d"), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Copper traces and silkscreen under the parts of the board.
export function boardTexture() {
  return canvasTexture(1024, 1024, (context, width, height) => {
    context.fillStyle = "#141a24";
    context.fillRect(0, 0, width, height);
    // Always the same numbers, so the board does not change when it is built again.
    let seed = 7;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    context.lineWidth = 2;
    for (let bundle = 0; bundle < 46; bundle++) {
      const x = random() * width;
      const y = random() * height;
      const lengths = [60 + random() * 180, 30 + random() * 90, 60 + random() * 160];
      const turn = random() < 0.5 ? -1 : 1;
      const isUpright = random() < 0.5;
      context.strokeStyle = bundle % 3 ? "#1f2938" : "#273449";
      for (let trace = 0; trace < 5; trace++) {
        const points = [[0, trace * 7], [lengths[0], trace * 7], [lengths[0] + lengths[1], trace * 7 + lengths[1] * turn], [lengths[0] + lengths[1] + lengths[2], trace * 7 + lengths[1] * turn]];
        context.beginPath();
        for (const [along, across] of points) context.lineTo(x + (isUpright ? across : along), y + (isUpright ? along : across));
        context.stroke();
      }
    }
    context.fillStyle = "#3b4a60";
    for (let via = 0; via < 260; via++) context.fillRect(random() * width, random() * height, 4, 4);
  });
}

// Fine vertical lines of brushed aluminium.
export function brushedTexture() {
  return canvasTexture(256, 64, (context, width, height) => {
    let seed = 11;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let x = 0; x < width; x++) {
      const tone = 196 + Math.floor(random() * 44);
      context.fillStyle = `rgb(${tone},${tone},${tone})`;
      context.fillRect(x, 0, 1, height);
    }
  });
}

// Light inside the translucent blades: strong beside the hub, with one edge of each blade darker.
export function bladeLightTexture() {
  return canvasTexture(64, 64, (context) => {
    const reach = context.createLinearGradient(0, 0, 64, 0);
    reach.addColorStop(0, "#ffffff");
    reach.addColorStop(0.5, "#b0b0b0");
    reach.addColorStop(1, "#8a8a8a");
    context.fillStyle = reach;
    context.fillRect(0, 0, 64, 64);
    const edge = context.createLinearGradient(0, 0, 0, 64);
    edge.addColorStop(0, "rgba(0,0,0,.42)");
    edge.addColorStop(0.35, "rgba(0,0,0,0)");
    context.fillStyle = edge;
    context.fillRect(0, 0, 64, 64);
  });
}

// Braided sleeve of the coolant tubes, used as relief.
export function braidTexture() {
  const texture = canvasTexture(32, 32, (context) => {
    context.fillStyle = "#555";
    context.fillRect(0, 0, 32, 32);
    context.fillStyle = "#fff";
    context.fillRect(1, 1, 14, 14);
    context.fillRect(17, 17, 14, 14);
  });
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(70, 10);
  return texture;
}

// Threads of moving air: thin tubes along each path. The texture draws dashes with a tail that move
// when it is shifted. The colour goes from the first to the last one, and both ends fade out.
export function airThreads(paths, colors, radius, dashes = 2.5) {
  const geometry = combine(paths.map((points) => new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point))), 36, radius, 5)));
  const uvs = geometry.getAttribute("uv");
  const tones = new Float32Array(uvs.count * 4);
  const [first, last] = colors.map((color) => new THREE.Color(color));
  const tone = new THREE.Color();
  for (let index = 0; index < uvs.count; index++) {
    const along = uvs.getX(index);
    tone.lerpColors(first, last, THREE.MathUtils.smoothstep(along, 0.35, 0.65)).toArray(tones, index * 4);
    tones[index * 4 + 3] = Math.min(1, along / 0.15, (1 - along) / 0.35);
    // Each thread starts at a different point, so the dashes do not advance in a line.
    const thread = Math.floor(index / (uvs.count / paths.length));
    uvs.setX(index, along * dashes + thread * 0.382);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(tones, 4));
  return geometry;
}

export function airTexture() {
  const texture = canvasTexture(128, 4, (context) => {
    const gradient = context.createLinearGradient(0, 0, 128, 0);
    gradient.addColorStop(0, "rgba(255,255,255,0)");
    gradient.addColorStop(0.35, "rgba(255,255,255,.08)");
    gradient.addColorStop(0.9, "rgba(255,255,255,1)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 4);
  });
  texture.wrapS = THREE.RepeatWrapping;
  return texture;
}

// Light that fades towards the rim of the fan.
export function haloTexture() {
  return canvasTexture(128, 128, (context) => {
    const gradient = context.createRadialGradient(64, 64, 14, 64, 64, 64);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.45, "rgba(255,255,255,.5)");
    gradient.addColorStop(1, "rgba(255,255,255,.12)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  });
}

// Studio of soft lamps that the metal and the paint reflect.
export function createReflections(renderer) {
  const studio = new THREE.Scene();
  studio.background = new THREE.Color("#141a26");
  const lamp = (size, position, color, strength) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(...size),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(strength), side: THREE.DoubleSide }));
    mesh.position.set(...position);
    mesh.lookAt(0, 0, 0);
    studio.add(mesh);
  };
  lamp([7, 3], [0, 8, 2], "#ffffff", 5);
  lamp([2, 7], [-8, 2, 4], "#bcd2ff", 4);
  lamp([2, 7], [8, 1, 3], "#ffffff", 3);
  lamp([6, 2], [2, 4, -8], "#c9d8ff", 4);
  const generator = new THREE.PMREMGenerator(renderer);
  const target = generator.fromScene(studio, 0.05);
  generator.dispose();
  studio.traverse((node) => {
    node.geometry?.dispose();
    node.material?.dispose();
  });
  return target;
}
