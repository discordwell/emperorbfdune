/** Pointer shapes, drawn for this project: each shows what a click would do. An SVG with a dark rim, readable on sand and on rock. */

const BONE = '#f7eedb', GREEN = '#b4e494', RED = '#ff6a4a', AMBER = '#ffc65a', BLUE = '#8fd0ff', VIOLET = '#d3a6ff';

interface Shape { color: string; path: string; /** The point that counts, the middle if left out */ x?: number; y?: number; turn?: number; fallback?: string }

const DOWN_INTO = '<path d="M16 4v15m-6-6 6 6 6-6M6 21v6h20v-6"/>';
const TARGET = '<circle cx="16" cy="16" r="11"/><circle cx="16" cy="16" r="4"/><path d="M16 1v7M16 24v7M1 16h7M24 16h7"/>';
const scroll = (turn: number, x: number, y: number): Shape => ({ color: BONE, path: '<path d="M16 2l9 10h-6v10h-6V12H7z"/>', x, y, turn });

const SHAPES = {
  normal: { color: BONE, path: '<path d="M4 3v21l6-6 4 9 4-2-4-8h8z" fill="#f7eedb"/>', x: 4, y: 3, fallback: 'default' },
  select: { color: BONE, path: '<path d="M5 11V5h6M21 5h6v6M27 21v6h-6M11 27H5v-6"/>' },
  move: { color: GREEN, path: '<path d="M8 7l8 8 8-8M8 16l8 8 8-8"/>' },
  cantMove: { color: RED, path: '<circle cx="16" cy="16" r="10"/><path d="M9 9l14 14"/>', fallback: 'not-allowed' },
  attack: { color: RED, path: '<circle cx="16" cy="16" r="9"/><path d="M16 3v8M16 21v8M3 16h8M21 16h8"/>' },
  attackMove: { color: AMBER, path: '<circle cx="16" cy="16" r="10"/><path d="M11 13l5 5 5-5M11 19l5 5 5-5"/>' },
  cantAttack: { color: BONE, path: '<circle cx="16" cy="16" r="9"/><path d="M16 3v6M16 23v6M3 16h6M23 16h6M10 22l12-12"/>', fallback: 'not-allowed' },
  forceFire: { color: RED, path: '<circle cx="16" cy="16" r="4"/><path d="M16 2v7M16 23v7M2 16h7M23 16h7M6 6l4 4M26 6l-4 4M6 26l4-4M26 26l-4-4"/>' },
  repair: { color: GREEN, path: '<path d="M21 5a7 7 0 0 0-7 8L5 22l5 5 9-9a7 7 0 0 0 8-7l-4 4-4-2-2-4z"/>', x: 8, y: 24 },
  sell: { color: AMBER, path: DOWN_INTO },
  capture: { color: AMBER, path: '<path d="M8 29V4h15l-4 5 4 5H8"/>', x: 8, y: 28 },
  enter: { color: GREEN, path: DOWN_INTO, y: 19 },
  deploy: { color: GREEN, path: '<path d="M16 3v10m-4-4 4 4 4-4M16 29V19m-4 4 4-4 4 4M3 16h7M22 16h7"/>' },
  guard: { color: BLUE, path: '<path d="M16 3l11 4v8c0 7-5 11-11 14C10 26 5 22 5 15V7z"/>' },
  harvest: { color: AMBER, path: '<path d="M16 3v13m-6-5 6 6 6-6M4 27c4-8 8-8 12-3 4-5 8-5 12 3z"/>' },
  rally: { color: AMBER, path: '<path d="M9 29V4l14 6-14 6"/>', x: 9, y: 28 },
  patrol: { color: BLUE, path: '<path d="M6 13a10 10 0 0 1 19-1M26 5v8h-8M26 19a10 10 0 0 1-19 1M6 27v-8h8"/>' },
  aim: { color: RED, path: TARGET },
  teleport: { color: VIOLET, path: '<circle cx="16" cy="16" r="11"/><path d="M11 9l5 5 5-5M11 23l5-5 5 5"/>' },
  place: { color: BONE, path: '<path d="M16 6v20M6 16h20"/>' },
  scrollN: scroll(0, 16, 2), scrollNE: scroll(45, 26, 6), scrollE: scroll(90, 30, 16), scrollSE: scroll(135, 26, 26),
  scrollS: scroll(180, 16, 30), scrollSW: scroll(225, 6, 26), scrollW: scroll(270, 2, 16), scrollNW: scroll(315, 6, 6),
} satisfies Record<string, Shape>;

export type Cursor = keyof typeof SHAPES;

export const CURSORS = Object.fromEntries(Object.entries(SHAPES).map(([name, shape]) => [name, css(shape)])) as Record<Cursor, string>;

function css({ color, path, x = 16, y = 16, turn = 0, fallback = 'crosshair' }: Shape): string {
  const isFilled = path.includes('fill=');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" fill="none" stroke-linejoin="round" stroke-linecap="round"><g transform="rotate(${turn} 16 16)">`
    + `<g stroke="#15110e" stroke-width="5.5">${path}</g><g stroke="${isFilled ? '#15110e' : color}" stroke-width="${isFilled ? 1.6 : 2.4}">${path}</g></g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${x} ${y}, ${fallback}`;
}
