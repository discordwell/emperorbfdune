/** Line symbols for what units do and for messages, drawn for this project on a 24-unit grid. */
const PATHS = {
  deploy: '<path d="M12 4v9m-4-4 4 4 4-4M4 20h16M7 16h10"/>',
  power: '<path d="M13 3 6 13h5l-1 8 8-11h-6z"/>',
  coin: '<path d="M12 4l7 8-7 8-7-8z M12 9v6"/>',
  repeat: '<path d="M5 11a7 7 0 0 1 12-4l2 2m0-5v5h-5M19 13a7 7 0 0 1-12 4l-2-2m0 5v-5h5"/>',
  upgrade: '<path d="M6 12l6-6 6 6M6 18l6-6 6 6"/>',
  scatter: '<path d="M9 9 4 4m0 4V4h4m7 5 5-5m-4 0h4v4M9 15l-5 5m0-4v4h4m7-5 5 5m-4 0h4v-4"/>',
  stance: '<path d="M5 19 19 5m-4 0h4v4M5 5l5 5m4 4 5 5"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  up: '<path d="M5 15l7-7 7 7"/>',
  check: '<path d="M5 13l5 5L20 7"/>',
  gun: '<path d="M4 20h12M6 20l3-7h4l1 7M10 13l9-8m-3-1 4 4"/>',
  unload: '<path d="M3 7h10v8H3zM5 18h.1m6 0h.1M15 11h6m-3-3 3 3-3 3"/>',
  teleport: '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="7" r="3"/><path d="M9 14l1-1m2-2 1-1"/>',
  copy: '<path d="M4 8h10v12H4zM9 5h11v12"/>',
  flag: '<path d="M6 21V4l12 4-12 4"/>',
  route: '<circle cx="5" cy="18" r="2"/><circle cx="12" cy="8" r="2"/><circle cx="20" cy="15" r="2"/><path d="M6 16l5-6m3 0 4 4"/>',
  eye: '<path d="M2 12c3-5 6-7 10-7s7 2 10 7c-3 5-6 7-10 7s-7-2-10-7z"/><circle cx="12" cy="12" r="3"/>',
  worm: '<path d="M3 19c3-9 6-13 10-13 3 0 5 2 5 5s-2 4-4 4-3-2-2-4M2 21h20"/>',
  storm: '<path d="M4 5h16M6 9h11M9 13h8M10 17h4M12 21h1"/>',
  skull: '<path d="M7 20v-4l-2-2V9l4-5h6l4 5v5l-2 2v4zM9 11h1m4 0h1"/>',
  alert: '<path d="M12 4 2 20h20zM12 10v5m0 2v1"/>',
  talk: '<path d="M4 5h16v11h-8l-5 4v-4H4z"/>',
  line: '<path d="M5 20v-4M11 20v-8M17 20V7"/>',
  point: '<path d="M12 2v11m-4-4 4 4 4-4M7 13c-7 3-3 8 5 8s12-5 5-8"/>',
} as const;

/** Solid signs that glow in the black wells of the side bar, on the same grid. */
const SIGNS = {
  infantry: '<path d="M12 1.4a2.7 2.7 0 1 1 0 5.4 2.7 2.7 0 0 1 0-5.4zM7.6 7.6h8.8l1.8 2.2h3.3v1.9h-3.9v2.9h-1.9L15.2 23h-2.6l-.6-7-.6 7H8.8l-.5-8.4H6.4V11.7H2.5V9.8h3.3z"/>',
  units: '<path d="M1.5 14.5h20.5v1.7l-2.7 4.3H4.3l-2.8-4.3zM4 13l1.7-3.7h3.7L10.3 7h5.4l1.1 1.7 6.2-1.5v2l-5.8 1.7L18 13z"/>',
  buildings: '<path d="M2 21.5V12l5-3.5v13zM8 21.5v-18h8v18zm2-14.5v2h4V7zm0 4v2h4v-2zm7 10.5V9l5 3.5v9z"/>',
  upgrades: '<path d="M1 21.5v-9h3V5h2.5v7.5H8V5h2.5v5h6l3 2.5H23v9zM17 7.5h2.3V5.8H21L18.1 2l-2.8 3.8H17z"/>',
  starport: '<path d="M14 2.5l2 5.4 5.8.3-4.5 3.6 1.5 5.6-4.8-3.2-4.8 3.2 1.5-5.6-4.5-3.6 5.8-.3zM2 9c-1.5 6.5 3 12 9.5 12.3 2.7.1 5-.7 7-2.2-6.5 1.7-13.5-1.8-13.8-9z"/>',
  repair: '<path d="M21.8 6.2a5.6 5.6 0 0 1-7.5 5.7L7 20.4a2.7 2.7 0 0 1-3.9-3.8l8.1-7.7A5.6 5.6 0 0 1 17.6 2L14.5 5.3l.8 3.3 3.3.8z"/>',
  guard: '<path d="M12 1.5l8.5 2.8V11c0 5.5-3.7 9-8.5 11.5C7.2 20 3.5 16.5 3.5 11V4.3zM10.6 6.5v3.3H7.3v2.8h3.3v3.8h2.8v-3.8h3.3V9.8h-3.3V6.5z"/>',
  sell: '<path d="M10.8 1.5h2.4v2.2c2.8.4 4.6 2 5 4.5l-3.3.6c-.3-1.4-1.2-2.1-2.9-2.1-1.5 0-2.4.6-2.4 1.6 0 1.2 1.1 1.5 3.4 2 3.4.8 5.7 1.9 5.7 5 0 2.7-2 4.6-5.5 5v2.2h-2.4v-2.2c-3.3-.4-5.3-2-5.8-4.9l3.4-.7c.4 1.8 1.6 2.6 3.6 2.6 1.7 0 2.7-.6 2.7-1.7s-.9-1.6-3.4-2.1c-3.4-.8-5.6-2-5.6-4.9 0-2.6 1.9-4.5 5.1-4.9z"/>',
  attack: '<path d="M10.8 1h2.4v3.5a7.6 7.6 0 0 1 6.3 6.3H23v2.4h-3.5a7.6 7.6 0 0 1-6.3 6.3V23h-2.4v-3.5a7.6 7.6 0 0 1-6.3-6.3H1v-2.4h3.5a7.6 7.6 0 0 1 6.3-6.3zM12 6.9a5.1 5.1 0 1 0 0 10.2 5.1 5.1 0 0 0 0-10.2zM12 9.7a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 0 1 0-4.6z"/>',
  stop: '<path d="M7.5 2h9L22 7.5v9L16.5 22h-9L2 16.5v-9zM7 10.5v3h10v-3z"/>',
  menu: '<path d="M3 4h18v3.2H3zM3 10.4h18v3.2H3zM3 16.8h18V20H3z"/>',
  army: '<path d="M12 2a2.2 2.2 0 1 1 0 4.4A2.2 2.2 0 0 1 12 2zM8.9 7.2h6.2v7h-1.3V22h-3.6v-7.8H8.9zM4.7 5a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8zM2 9.7h5.4v5.7H6.2V22h-3v-6.6H2zM19.3 5a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8zM16.6 9.7H22v5.7h-1.2V22h-3v-6.6h-1.2z"/>',
  more: '<path d="M3 10h4v4H3zM10 10h4v4h-4zM17 10h4v4h-4z"/>',
  close: '<path d="M5.5 3.2 12 9.7l6.5-6.5 2.3 2.3-6.5 6.5 6.5 6.5-2.3 2.3-6.5-6.5-6.5 6.5-2.3-2.3L9.7 12 3.2 5.5z"/>',
} as const;

export type GlyphName = keyof typeof PATHS | keyof typeof SIGNS;

export function glyph(name: GlyphName, size = 22): string {
  const isSolid = name in SIGNS, shapes = isSolid ? SIGNS[name as keyof typeof SIGNS] : PATHS[name as keyof typeof PATHS];
  return `<svg class="${isSolid ? 'glyph solid' : 'glyph'}" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${shapes}</svg>`;
}
