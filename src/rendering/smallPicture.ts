import type { SceneManager } from './SceneManager';

const WIDTH = 240, HEIGHT = 135;
/** Milliseconds between two questions whether the graphics card is done, how long a save waits for that, and how long it has at most */
const ASK_EVERY = 15, PATIENCE = 3000, LONGEST = 60000;

/** The last one that was made in this page: for a save that cannot wait */
let last: string | undefined;
export const lastPicture = (): string | undefined => last;
/** A battle that goes on begins with the picture of its save. */
export function beginWithPicture(picture: string | undefined): void { last ??= picture; }

/**
 * The battle as it is seen now, small, for the list of saved games. Call it right after a picture was drawn. The
 * graphics card makes it small and hands it over when it gets round to it: to wait for that would stop the game, on a
 * slow machine for ten seconds and more. Then a save has the last one that is ready, and this one is there for the next.
 */
export function smallPicture(scene: SceneManager): Promise<string | undefined> {
  return Promise.race([takePicture(scene), new Promise<string | undefined>(done => setTimeout(() => done(last), PATIENCE))]);
}

async function takePicture({ renderer }: SceneManager): Promise<string | undefined> {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
  // The middle of it, filled from edge to edge
  const scale = Math.min(width / WIDTH, height / HEIGHT), w = Math.floor(WIDTH * scale), h = Math.floor(HEIGHT * scale);
  const x = (width - w) >> 1, y = (height - h) >> 1;

  const whole = makeRoom(gl, width, height), half = makeRoom(gl, WIDTH * 2, HEIGHT * 2), small = makeRoom(gl, WIDTH, HEIGHT);
  const copy = (from: WebGLFramebuffer | null, to: WebGLFramebuffer, [x0, y0, x1, y1]: number[], toWidth: number, toHeight: number, filter: number): void => {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
    gl.blitFramebuffer(x0, y0, x1, y1, 0, 0, toWidth, toHeight, gl.COLOR_BUFFER_BIT, filter);
  };
  // A picture with smoothed edges can only be copied in its own size
  copy(null, whole.frame, [0, 0, width, height], width, height, gl.NEAREST);
  copy(whole.frame, half.frame, [x, y, x + w, y + h], WIDTH * 2, HEIGHT * 2, gl.LINEAR);
  copy(half.frame, small.frame, [0, 0, WIDTH * 2, HEIGHT * 2], WIDTH, HEIGHT, gl.LINEAR);

  const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4), buffer = gl.createBuffer();
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, small.frame);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, pixels.byteLength, gl.STREAM_READ);
  gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  for (const { frame, room } of [whole, half, small]) { gl.deleteFramebuffer(frame); gl.deleteRenderbuffer(room); }

  const isDone = await whenDone(gl);
  if (isDone) {
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, pixels);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }
  gl.deleteBuffer(buffer);
  return isDone ? last = asFile(pixels) : last;
}

function makeRoom(gl: WebGL2RenderingContext, width: number, height: number): { frame: WebGLFramebuffer; room: WebGLRenderbuffer } {
  const frame = gl.createFramebuffer(), room = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, room);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
  gl.bindRenderbuffer(gl.RENDERBUFFER, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, room);
  return { frame, room };
}

async function whenDone(gl: WebGL2RenderingContext): Promise<boolean> {
  const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  if (!mark) return false;
  for (let waited = 0; waited < LONGEST; waited += ASK_EVERY) {
    await new Promise(done => setTimeout(done, ASK_EVERY));
    const answer = gl.clientWaitSync(mark, 0, 0);
    if (answer === gl.TIMEOUT_EXPIRED) continue;
    gl.deleteSync(mark);
    return answer !== gl.WAIT_FAILED;
  }
  return false;
}

/** The graphics card counts its lines from below. */
function asFile(pixels: Uint8ClampedArray): string {
  const canvas = document.createElement('canvas'), line = WIDTH * 4;
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const pen = canvas.getContext('2d', { willReadFrequently: true })!, picture = pen.createImageData(WIDTH, HEIGHT);
  for (let row = 0; row < HEIGHT; row++) picture.data.set(pixels.subarray((HEIGHT - 1 - row) * line, (HEIGHT - row) * line), row * line);
  pen.putImageData(picture, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.7);
}
