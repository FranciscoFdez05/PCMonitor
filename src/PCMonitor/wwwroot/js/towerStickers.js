import { canvasTexture } from "./towerShapes.js";

// Stickers of the real case, redrawn by hand. Each one paints on a canvas of its own proportions.
const red = "#c8322b";
const ink = "#0c0d10";
const paper = "#f1efe8";
const lettering = "Bahnschrift, 'Arial Narrow', system-ui, sans-serif";

function text(context, content, x, y, size, color, { align = "center", maxWidth, weight = 800 } = {}) {
  context.font = `${weight} ${size}px ${lettering}`;
  context.textAlign = align;
  context.textBaseline = "middle";
  context.fillStyle = color;
  context.fillText(content, x, y, maxWidth);
}

function fillBox(context, x, y, width, height, radius, color) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  context.fillStyle = color;
  context.fill();
}

function disc(context, x, y, radius, color) {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
}

// Slanted eye, inside a square of the given size.
function eye(context, x, y, size, color) {
  context.save();
  context.translate(x, y);
  context.scale(size, size);
  context.fillStyle = color;
  context.fill(new Path2D("M0 .4L.27 .52C.45 .24 .72 .08 1 .02C.78 .16 .56 .34 .45 .62L.33 .72C.25 .58 .12 .5 0 .4Z"));
  context.fill(new Path2D("M.42 .78C.52 .48 .76 .26 .98 .16C.96 .52 .8 .82 .52 .92ZM.56 .74C.62 .58 .74 .46 .85 .4C.82 .58 .73 .72 .6 .79Z"), "evenodd");
  context.restore();
}

function coin(context, x, y, radius, color) {
  disc(context, x, y, radius, "#7a4312");
  disc(context, x, y, radius * 0.86, color);
}

const drawings = {
  doNotDisturb(context, width, height) {
    fillBox(context, 60, 14, width - 64, height - 28, 4, ink);
    eye(context, 4, 6, height - 12, red);
    text(context, "DO NOT DISTURB", 136, height / 2 + 4, 92, red, { align: "left", maxWidth: width - 152 });
  },
  joinTheRepublic(context, width, height) {
    fillBox(context, 0, 0, width, height, 6, ink);
    context.strokeStyle = red;
    context.lineWidth = 5;
    context.strokeRect(14, 14, width - 28, height - 28);
    text(context, "JOIN", 34, 72, 92, red, { align: "left" });
    text(context, "THE", 236, 58, 56, red, { align: "left" });
    text(context, "REPUBLIC", 34, 152, 100, red, { align: "left", maxWidth: width - 68 });
  },
  gameOn(context, width, height) {
    fillBox(context, 0, 0, width, height, 0, "#10131b");
    text(context, "GAME", width / 2, 62, 108, "#dfe4f4", { maxWidth: width - 28 });
    text(context, "ON", width / 2, 172, 176, "#dfe4f4", { maxWidth: width - 28 });
  },
  eyeDisc(context, width, height) {
    disc(context, width / 2, height / 2, width / 2, "#b52b27");
    eye(context, width * 0.14, height * 0.16, width * 0.7, ink);
  },
  razer(context, width, height) {
    text(context, "R A Z E R", width / 2, height / 2, 46, "#a9afba", { maxWidth: width - 12, weight: 500 });
  },
  // Three snakes, each one a third of a turn from the previous one.
  snakes(context, width, height) {
    for (const [color, thickness] of [["#5b7a63", 19], ["#10201a", 13]]) {
      context.strokeStyle = color;
      context.lineWidth = thickness;
      context.lineCap = "round";
      for (let turn = 0; turn < 3; turn++) {
        context.save();
        context.translate(width / 2, height * 0.42);
        context.rotate(turn * Math.PI * 2 / 3 + Math.PI);
        context.stroke(new Path2D("M-26 22C-44 -14 -6 -40 14 -26C36 -10 14 18 -4 4C-30 -18 6 -52 30 -62C52 -72 44 -100 18 -96C0 -92 -10 -104 -4 -122"));
        context.restore();
      }
    }
  },
  shield(context) {
    const outline = new Path2D("M62 74L118 58L150 70L176 20L184 62L232 28L212 74L252 78L220 104L214 128L250 150L232 214L196 226L176 268L138 290L100 266L84 190L58 160L16 132L30 60L62 26L92 36L96 58Z");
    context.lineJoin = "round";
    context.strokeStyle = context.fillStyle = paper;
    context.lineWidth = 16;
    context.stroke(outline);
    context.fill(outline);
    const body = new Path2D("M92 104L142 88L194 104L190 212L142 276L98 222Z");
    context.fillStyle = "#83b58b";
    context.strokeStyle = "#25382b";
    context.lineWidth = 5;
    context.fill(body);
    context.stroke(body);
    const crown = new Path2D("M146 86L154 60L172 72L180 34L190 72L220 46L206 84L236 88L204 104Z");
    context.fill(crown);
    context.stroke(crown);
    disc(context, 62, 62, 29, "#25382b");
    disc(context, 62, 62, 23, "#83b58b");
    context.lineWidth = 11;
    context.stroke(new Path2D("M64 92L56 128L92 158"));
    const scroll = new Path2D("M196 150L242 160L226 208L182 200Z");
    context.lineWidth = 4;
    context.fillStyle = "#b9d8b6";
    context.fill(scroll);
    context.stroke(scroll);
    fillBox(context, 124, 168, 36, 32, 4, "#25382b");
    context.lineWidth = 7;
    context.stroke(new Path2D("M131 170V156A11 11 0 0 1 153 156V170"));
  },
  jar(context, width, height) {
    const outline = new Path2D("M52 34H188Q200 34 200 48V74Q226 92 226 126V290Q226 328 188 328H52Q14 328 14 290V126Q14 92 40 74V48Q40 34 52 34Z");
    disc(context, 112, 28, 26, paper);
    context.lineJoin = "round";
    context.strokeStyle = context.fillStyle = paper;
    context.lineWidth = 18;
    context.stroke(outline);
    context.fill(outline);
    context.save();
    context.clip(outline);
    for (let row = 0; row < 7; row++) {
      for (let column = 0; column < 7; column++) {
        coin(context, 22 + column * 34 + row % 2 * 17, 318 - row * 26, 18, (row + column) % 3 ? "#d98222" : "#b86418");
      }
    }
    fillBox(context, 128, 142, 100, 132, 0, ink);
    context.restore();
    context.save();
    context.translate(168, 208);
    context.rotate(-Math.PI / 2);
    text(context, "STACK SATS", 0, 0, 30, paper, { maxWidth: 122 });
    context.restore();
    coin(context, 112, 28, 15, "#d98222");
    coin(context, 128, 104, 16, "#d98222");
    context.strokeStyle = "#55585f";
    context.lineWidth = 4;
    context.stroke(outline);
    context.stroke(new Path2D("M42 56H198M42 72H198"));
  },
  hodl(context, width, height) {
    context.lineJoin = "round";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.font = `900 132px ${lettering}`;
    for (const [color, thickness, depth] of [[paper, 54, 20], [ink, 30, 20], [ink, 18, 0]]) {
      context.strokeStyle = color;
      context.lineWidth = thickness;
      context.strokeText("HODL", width / 2, height / 2 - 6 + depth, width - 64);
    }
    context.fillStyle = paper;
    context.fillText("HODL", width / 2, height / 2 - 6, width - 64);
    disc(context, width * 0.31, 46, 18, "#2f5a41");
    coin(context, width * 0.73, height * 0.62, 20, "#d98222");
  },
  rogTag(context, width, height) {
    fillBox(context, 0, 0, width, height, 0, "#cf332c");
    eye(context, 14, 18, width - 28, ink);
    context.translate(width / 2, height * 0.66);
    ["R", "O", "G"].forEach((letter, index) => text(context, letter, 0, (index - 1) * 62, 74, ink));
  },
  tufGaming(context, width, height) {
    fillBox(context, 0, 0, width, height, 0, ink);
    context.fillStyle = "#d9962c";
    context.fill(new Path2D("M28 40H58V84L28 72ZM64 40H94V98L64 86ZM100 40H140L132 58H122L112 92L100 98Z"));
    text(context, "TUF GAMING", 158, height / 2 + 4, 66, "#d9962c", { align: "left", maxWidth: width - 180 });
  },
  republic(context, width, height) {
    eye(context, 14, 0, width - 28, "#07080a");
    eye(context, 34, 14, width - 62, "#8d2a28");
    fillBox(context, 12, height - 84, width - 24, 80, 2, "#07080a");
    text(context, "REPUBLIC OF", width / 2, height - 60, 34, "#777e8a", { maxWidth: width - 40 });
    text(context, "GAMERS", width / 2, height - 26, 34, "#777e8a", { maxWidth: width - 40 });
  },
  spiral(context, width) {
    fillBox(context, 0, 0, width, width, 10, paper);
    fillBox(context, 12, 12, width - 24, width - 24, 4, ink);
    context.strokeStyle = paper;
    context.lineWidth = 19;
    context.stroke(new Path2D("M46 44V150Q46 210 106 210H122M84 46H150Q210 46 210 106V212M84 78V130Q84 172 128 172Q172 172 172 128Q172 84 128 84H112"));
    disc(context, 128, 128, 26, paper);
    disc(context, 138, 122, 18, ink);
  }
};

// "side" is the glass in front of the board, "front" the other glass, "strip" the metal front and
// "tray" the wall behind the board. "across" goes from left to right as each face is seen.
const stickers = [
  { draw: "doNotDisturb", face: "side", across: -1.02, y: 2.03, width: 2.1, height: 0.27, pixels: 940 },
  { draw: "joinTheRepublic", face: "side", across: -1.62, y: -1.94, width: 1.08, height: 0.44, pixels: 500, turn: -0.03 },
  { draw: "shield", face: "side", across: 0.22, y: -1.82, width: 0.46, height: 0.52, pixels: 268 },
  { draw: "snakes", face: "side", across: 0.92, y: -1.84, width: 0.48, height: 0.48, pixels: 300 },
  { draw: "eyeDisc", face: "side", across: 1.62, y: -1.68, width: 0.62, height: 0.62, pixels: 256 },
  { draw: "razer", face: "side", across: 1.62, y: -2.1, width: 0.6, height: 0.13, pixels: 256 },
  { draw: "jar", face: "side", across: 1.7, y: 1.72, width: 0.42, height: 0.6, pixels: 240 },
  { draw: "hodl", face: "side", across: 1.74, y: 1.2, width: 0.68, height: 0.34, pixels: 400, turn: 0.3 },
  { draw: "gameOn", face: "tray", across: 0.05, y: 1.6, width: 0.62, height: 0.5, pixels: 330 },
  { draw: "rogTag", face: "front", across: 0.95, y: 1.82, width: 0.2, height: 0.58, pixels: 110 },
  { draw: "tufGaming", face: "front", across: -0.3, y: -1.94, width: 0.86, height: 0.24, pixels: 500 },
  { draw: "republic", face: "front", across: 0.72, y: -1.84, width: 0.4, height: 0.52, pixels: 240 },
  { draw: "spiral", face: "strip", across: 0, y: -1.85, width: 0.5, height: 0.5, pixels: 256 }
];

export function createStickers() {
  return stickers.map(({ draw, pixels, ...place }) => ({
    ...place,
    texture: canvasTexture(pixels, Math.round(pixels * place.height / place.width), drawings[draw])
  }));
}
