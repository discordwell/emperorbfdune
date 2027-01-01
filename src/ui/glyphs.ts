/** Line symbols of the interface, drawn for this project on a 24-unit grid. */
const PATHS = {
  sell: '<path d="M17 7.5C16 5.5 14 5 12 5c-3 0-5 1.300-5 3.500S9 12 12 12s5 1.300 5 3.500S15 19 12 19c-2 0-4-.5-5-2.500M12 2v20"/>',
  repair: '<path d="M15 4a5 5 0 0 0-5 6l-6 6 4 4 6-6a5 5 0 0 0 6-6l-3 3-3-1-1-3z"/>',
  attackMove: '<path d="M4 20 14 10m0 0H8m6 0v6M18 3v6m-3-3h6"/>',
  guard: '<path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6z"/>',
  stop: '<path d="M7 7h10v10H7z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  box: '<path d="M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4"/>',
  deploy: '<path d="M12 4v9m-4-4 4 4 4-4M4 20h16M7 16h10"/>',
  buildings: '<path d="M4 20V11l5-4v13M9 20V4h6v16m0-11 5 4v7M2 20h20"/>',
  infantry: '<circle cx="12" cy="6" r="3"/><path d="M8 21v-6l-1-4 3-2h4l3 2-1 4v6m-4-6v6"/>',
  units: '<path d="M4 14l2-4h8l2 4zM8 10V7h4v3m0-1h9M3 14h16v2a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z"/>',
  starport: '<path d="M12 3l4 7v4H8v-4zM8 13l-4 4v2h4m8-6 4 4v2h-4M9 21h6"/>',
  lock: '<path d="M8 11V8a4 4 0 0 1 8 0v3M5 11h14v9H5z"/>',
  power: '<path d="M13 3 6 13h5l-1 8 8-11h-6z"/>',
  coin: '<path d="M12 4l7 8-7 8-7-8z M12 9v6"/>',
  repeat: '<path d="M5 11a7 7 0 0 1 12-4l2 2m0-5v5h-5M19 13a7 7 0 0 1-12 4l-2-2m0 5v-5h5"/>',
  upgrade: '<path d="M6 12l6-6 6 6M6 18l6-6 6 6"/>',
  scatter: '<path d="M9 9 4 4m0 4V4h4m7 5 5-5m-4 0h4v4M9 15l-5 5m0-4v4h4m7-5 5 5m-4 0h4v-4"/>',
  army: '<path d="M4 19 15 8m-2-3 6 6M20 19 9 8m2-3L5 11M4 16l4 4m12-4-4 4"/>',
  stance: '<path d="M5 19 19 5m-4 0h4v4M5 5l5 5m4 4 5 5"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  up: '<path d="M5 15l7-7 7 7"/>',
  north: '<path d="M12 3l6 17-6-4-6 4z"/>',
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
} as const;

export type GlyphName = keyof typeof PATHS;

export function glyph(name: GlyphName, size = 22): string {
  return `<svg class="glyph" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${PATHS[name]}</svg>`;
}
