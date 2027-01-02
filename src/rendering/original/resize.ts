/** Smoothly from one size to another. isTiled: the picture goes on at its other side. */
export function resize(from: Uint8Array, width: number, height: number, to: Uint8Array, size: number, isTiled: boolean): void {
  if (width === size && height === size) { to.set(from); return; }
  // Between which two of the old points each new one lies, and how far
  const steps = (old: number, step: number): { first: Int32Array; second: Int32Array; share: Float64Array } => {
    const first = new Int32Array(size), second = new Int32Array(size), share = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      const place = (i + 0.5) * old / size - 0.5, before = Math.floor(place);
      first[i] = (isTiled ? (before % old + old) % old : Math.max(0, before)) * step;
      second[i] = (isTiled ? ((before + 1) % old + old) % old : Math.min(old - 1, before + 1)) * step;
      share[i] = place - before;
    }
    return { first, second, share };
  };
  const across = steps(width, 4), down = steps(height, width * 4);
  for (let y = 0, at = 0; y < size; y++) {
    const upper = down.first[y], lower = down.second[y], fy = down.share[y];
    for (let x = 0; x < size; x++) {
      const left = across.first[x], right = across.second[x], fx = across.share[x];
      for (let k = 0; k < 4; k++, at++) {
        to[at] = (from[upper + left + k] * (1 - fx) + from[upper + right + k] * fx) * (1 - fy) + (from[lower + left + k] * (1 - fx) + from[lower + right + k] * fx) * fy;
      }
    }
  }
}
