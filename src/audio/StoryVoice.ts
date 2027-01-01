/**
 * The people of the story: briefings, debriefings and what is said during a mission, in the recordings of the player's
 * own discs. One line speaks at a time and the next waits for it; music and effects are lower meanwhile.
 */
import type { StorySection } from '../campaign/StoryTexts';
import type { Mixer } from './Mixer';
import type { Recordings } from './SoundTables';

/** Some lines are only heard and have no text. */
export type SpokenSection = StorySection | 'CampaignMap';

const FOLDER = '/assets/audio/dialog/';
const VOLUME = 0.95;

interface Line {
  files: readonly string[];
  /** Those of its recordings that the player has, by their length in seconds */
  parts: Promise<{ path: string; seconds: number }[]>;
}

const sum = (parts: { seconds: number }[]): number => parts.reduce((total, { seconds }) => total + seconds, 0);

export class StoryVoice {
  private recordings: Recordings = new Map();
  /** The first one is speaking, the others wait. */
  private lines: Line[] = [];
  private stopPart: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private until = 0;

  constructor(private readonly mixer: () => Mixer) {}

  setRecordings(recordings: Recordings): void {
    this.recordings = recordings;
  }

  /** 0 when nobody speaks. */
  get secondsLeft(): number {
    return Math.max(0, this.until - performance.now() / 1000);
  }

  /**
   * Speaks the text with this key, after the lines that are waiting already. The promise is its length in seconds,
   * known before it is heard: 0 when the player does not have the recording. Null when it was never recorded.
   */
  speak(section: SpokenSection, key: string): Promise<number> | null {
    const files = this.recordings.get(section.toLowerCase())?.get(key.toLowerCase());
    if (!files?.length) return null;
    const known = this.lines.find(line => line.files.join() === files.join());
    if (known) return known.parts.then(sum);

    const mixer = this.mixer();
    const parts = Promise.all(files.map(async file => {
      const path = `${FOLDER}${file}.ogg`;
      return { path, seconds: (await mixer.load(path))?.duration ?? 0 };
    })).then(all => all.filter(({ seconds }) => seconds > 0));
    this.lines.push({ files, parts });
    if (this.lines.length === 1) void this.begin();
    return parts.then(sum);
  }

  /** Silence now; what was waiting is not said. */
  stop(): void {
    if (this.lines.length === 0) return;
    this.lines = [];
    clearTimeout(this.timer);
    this.stopPart?.();
    this.stopPart = null;
    this.until = 0;
    this.mixer().duck(0);
  }

  private async begin(): Promise<void> {
    const line = this.lines[0];
    if (!line) return;
    const parts = await line.parts;
    if (this.lines[0] === line) void this.say(line, parts);
  }

  private async say(line: Line, parts: { path: string; seconds: number }[]): Promise<void> {
    if (parts.length === 0) {
      this.stopPart = null;
      this.lines.shift();
      return this.begin();
    }
    const left = sum(parts);
    this.until = performance.now() / 1000 + left;
    // Before the first click a browser may allow no sound: then the line passes unheard, and the text on the screen keeps its time
    const spoken = await this.mixer().speak(parts[0].path, VOLUME);
    if (this.lines[0] !== line) return spoken?.stop();
    this.stopPart = spoken?.stop ?? null;
    this.mixer().duck(left);
    this.timer = setTimeout(() => void this.say(line, parts.slice(1)), parts[0].seconds * 1000);
  }
}
