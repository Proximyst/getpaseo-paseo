// Generates the Linux desktop and web icons from the canonical butterfly mark.
//
//   node assets/brand/build-app-icons.mjs
//
// The artwork is the white butterfly on a black tile. A desktop development build gets the same
// tile drawn as a blueprint, so it is never mistaken for an installed app.
//
// sharp is not a declared dependency. It resolves from the workspace root, the way opentype.js
// does for build.mjs.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const brandDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(brandDir, "../..");
const brandMarkPath = path.join(brandDir, "marks/paseo-white.svg");

const CANVAS = 1024;
const DEV_TILE_ON_CANVAS = 824 / CANVAS;
const DESKTOP_TILE_ON_CANVAS = 928 / CANVAS;

// Artwork is drawn in the brand mark's own 700-unit box, which the tile fills.
const TILE = 700;
const TILE_RADIUS = 185;
const MARK_INK = 527;
// Keep the desktop mark clear of the tile's corners.
const DESKTOP_MARK_SCALE = 0.9;

const WEB_MARK_SCALE = (0.78 * TILE) / MARK_INK;
// Artwork must fit inside the central 80% safe circle of a maskable PWA icon.
const PWA_MASKABLE_MARK_SCALE = (0.68 * TILE) / MARK_INK;

// Continuous corner geometry. Each pair is a distance back along the incoming edge and a distance
// along the outgoing edge, in units of the corner radius.
const CORNER_SEGMENTS = [
  ["C", [1.08849296, 0], [0.86840694, 0], [0.66993427, 0.065496]],
  ["L", [0.63149399, 0.074911]],
  ["C", [0.37282392, 0.16905899], [0.16905899, 0.37282392], [0.074911, 0.63149399]],
  ["L", [0.065496, 0.66993427]],
  ["C", [0, 0.86840694], [0, 1.08849296], [0, 1.52866483]],
];
const CORNER_START = [1.52866483, 0];

function continuousSquarePath(inset) {
  const near = inset;
  const far = TILE - inset;
  const radius = TILE_RADIUS - inset;
  const corners = [
    { at: [far, near], incoming: [1, 0], outgoing: [0, 1] },
    { at: [far, far], incoming: [0, 1], outgoing: [-1, 0] },
    { at: [near, far], incoming: [-1, 0], outgoing: [0, -1] },
    { at: [near, near], incoming: [0, -1], outgoing: [1, 0] },
  ];
  const commands = corners.map(({ at, incoming, outgoing }, cornerIndex) => {
    const point = ([back, along]) =>
      [0, 1]
        .map((axis) => at[axis] - incoming[axis] * back * radius + outgoing[axis] * along * radius)
        .map((value) => Number(value.toFixed(2)))
        .join(" ");
    const segments = CORNER_SEGMENTS.map(
      ([command, ...points]) => `${command}${points.map(point).join(" ")}`,
    );
    return `${cornerIndex === 0 ? "M" : "L"}${point(CORNER_START)}${segments.join("")}`;
  });
  return `${commands.join("")}Z`;
}

const TILE_SHAPE = `<path d="${continuousSquarePath(0)}" />`;
const FILL_TILE = `<rect width="${TILE}" height="${TILE}" fill="url(#surface)" />`;

const PRODUCTION = {
  defs: `<linearGradient id="surface"><stop stop-color="#000000" /></linearGradient>`,
  surface: FILL_TILE,
};

const GRID_DIVISIONS = 8;
const GRID_MAJOR_EVERY = 2;
const OUTLINE_INSET = 28;

function gridLines(isIncluded) {
  const step = TILE / GRID_DIVISIONS;
  const segments = [];
  for (let index = 1; index < GRID_DIVISIONS; index += 1) {
    if (!isIncluded(index)) continue;
    const at = index * step;
    segments.push(`M${at} 0V${TILE}`, `M0 ${at}H${TILE}`);
  }
  return segments.join("");
}

const isMajorLine = (index) => index % GRID_MAJOR_EVERY === 0;

const BLUEPRINT = {
  defs: `
    <linearGradient id="surface" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#05C2FE" />
      <stop offset="0.5" stop-color="#0191FD" />
      <stop offset="1" stop-color="#026CFA" />
    </linearGradient>`,
  surface: `
    ${FILL_TILE}
    <g fill="none" stroke="#FFFFFF">
      <path d="${gridLines((index) => !isMajorLine(index))}" stroke-opacity="0.16" stroke-width="1.5" />
      <path d="${gridLines(isMajorLine)}" stroke-opacity="0.34" stroke-width="2" />
      <circle cx="${TILE / 2}" cy="${TILE / 2}" r="${TILE / 2 - OUTLINE_INSET}" stroke-opacity="0.45" stroke-width="2" stroke-dasharray="10 8" />
      <path d="${continuousSquarePath(OUTLINE_INSET)}" stroke-opacity="0.34" stroke-width="2" />
    </g>`,
};

function brandMark() {
  const svg = readFileSync(brandMarkPath, "utf8");
  const outline = svg.match(/\bd="([^"]+)"/);
  const strokeWidth = svg.match(/\bstroke-width="([^"]+)"/);
  if (!outline || !strokeWidth) {
    throw new Error(`No stroked mark path in ${brandMarkPath}`);
  }
  return `<path d="${outline[1]}" fill="none" stroke="#FFFFFF" stroke-width="${strokeWidth[1]}" stroke-linecap="round" stroke-linejoin="round" />`;
}

function scaledAboutCentre(scale, content) {
  const centre = TILE / 2;
  return `<g transform="translate(${centre} ${centre}) scale(${scale}) translate(${-centre} ${-centre})">${content}</g>`;
}

// A square canvas with the 700-unit artwork box centred on it and covering `boxOnCanvas` of its
// width.
function canvasSvg(boxOnCanvas, content) {
  const canvasUnits = TILE / boxOnCanvas;
  const origin = (TILE - canvasUnits) / 2;
  return [
    `<svg width="${CANVAS}" height="${CANVAS}" viewBox="${origin} ${origin} ${canvasUnits} ${canvasUnits}" fill="none" xmlns="http://www.w3.org/2000/svg">`,
    content,
    "</svg>",
  ].join("\n");
}

function tileIconSvg({ artwork, tileOnCanvas, rounded = true, markScale = DESKTOP_MARK_SCALE }) {
  const tile = rounded ? `<g clip-path="url(#tile)">${artwork.surface}</g>` : artwork.surface;
  const mark = scaledAboutCentre(markScale, brandMark());
  return canvasSvg(
    tileOnCanvas,
    [`<defs><clipPath id="tile">${TILE_SHAPE}</clipPath>${artwork.defs}</defs>`, tile, mark].join(
      "\n",
    ),
  );
}

function renderIcon(svg, size, { opaque = false } = {}) {
  const image = sharp(Buffer.from(svg)).resize(size, size);
  return (opaque ? image.removeAlpha() : image).png({ compressionLevel: 9 }).toBuffer();
}

function write(file, data) {
  const target = path.join(repoRoot, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, data);
}

async function buildDesktopIcons() {
  const production = tileIconSvg({ artwork: PRODUCTION, tileOnCanvas: DESKTOP_TILE_ON_CANVAS });
  const assets = "packages/desktop/assets";

  const pngFiles = [
    ["icon.png", 512],
    ["32x32.png", 32],
    ["64x64.png", 64],
    ["128x128.png", 128],
    ["128x128@2x.png", 256],
  ];
  for (const [file, size] of pngFiles) {
    write(`${assets}/${file}`, await renderIcon(production, size));
  }

  write(
    `${assets}/icon-dev.png`,
    await renderIcon(tileIconSvg({ artwork: BLUEPRINT, tileOnCanvas: DEV_TILE_ON_CANVAS }), CANVAS),
  );
}

async function buildWebIcons() {
  const webTile = { artwork: PRODUCTION, tileOnCanvas: 1, markScale: WEB_MARK_SCALE };
  const square = tileIconSvg({ ...webTile, rounded: false });
  const rounded = tileIconSvg(webTile);
  const maskable = tileIconSvg({ ...webTile, rounded: false, markScale: PWA_MASKABLE_MARK_SCALE });

  write("packages/app/assets/images/icon.png", await renderIcon(square, 1024, { opaque: true }));
  write(
    "packages/app/public/apple-touch-icon.png",
    await renderIcon(square, 180, { opaque: true }),
  );
  write("packages/app/public/pwa-icon-192.png", await renderIcon(rounded, 192));
  write("packages/app/public/pwa-icon-512.png", await renderIcon(rounded, 512));
  write(
    "packages/app/public/pwa-icon-maskable-192.png",
    await renderIcon(maskable, 192, { opaque: true }),
  );
  write(
    "packages/app/public/pwa-icon-maskable-512.png",
    await renderIcon(maskable, 512, { opaque: true }),
  );
}

await buildDesktopIcons();
await buildWebIcons();
