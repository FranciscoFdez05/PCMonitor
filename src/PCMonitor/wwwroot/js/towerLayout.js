// How this PC is physically built. Windows cannot detect any of it, so it is written by hand.
// Components (CPU, GPU, RAM, drives, liquid cooler) still appear only when they are detected.
// Units: 1 = 100 mm. x goes from the rear to the front, y upwards, z towards the side glass.
export const towerLayout = {
  // Lian Li PC-O11 Dynamic, white: 445 x 446 x 272 mm, with a second chamber behind the board.
  caseSize: { x: 4.45, y: 4.46, z: 2.72 },
  rearChamberDepth: 1.02,
  // Fans mounted on the case, counted from the rear. The bottom ones take the air in and the top ones push it out.
  topFans: 2,
  bottomFans: 2,
  // The radiator has fans on both faces, and all of them push the air out through the grille behind it.
  // "sensor" is the name of the reading: the rear ones hang from the controller of the liquid cooler.
  // The front ones have none. If they are plugged into a board header that reports RPM, write its
  // name here, for example { kind: "board", name: "Fan #2" }.
  radiatorFans: {
    front: { brand: "Corsair", count: 3, sensor: null },
    rear: { brand: "MSI", count: 3, sensor: { kind: "cooling", name: "Radiator Fan" } }
  },
  graphicsBadge: "GIGABYTE",
  graphicsSeries: "GEFORCE RTX",
  // Fans on the graphics card. Some cards report two of them as a single one, and those share a reading.
  graphicsFans: 3,
  // Stickers of the real case, drawn in towerStickers.js. They hide in "Calor". Use false to remove them.
  hasStickers: true,
  // Cables plugged in at the rear, down to the floor. Use false to remove them.
  hasRearCables: true
};
