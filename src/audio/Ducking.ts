/** Whoever speaks is understood: everything else is lower meanwhile. Several may speak at once. */
export type Speaker = 'unit' | 'announcer' | 'story';
type Bus = 'effects' | 'music' | 'announcer';

const dB = (n: number): number => 10 ** (n / 20);
const UNDER: Record<Speaker, Record<Bus, number>> = {
  unit: { effects: dB(-8), music: dB(-6), announcer: dB(-6) },
  announcer: { effects: dB(-8), music: dB(-6), announcer: 1 },
  story: { effects: dB(-9), music: dB(-8), announcer: 1 },
};
const DOWN = 0.03;
const UP = 0.35;

export class Ducking {
  private speaking = new Set<{ speaker: Speaker; until: number }>();

  constructor(private readonly ctx: BaseAudioContext, private readonly buses: Record<Bus, AudioParam>) {}

  /** Returns what ends it before its time. */
  under(speaker: Speaker, seconds: number): () => void {
    const one = { speaker, until: this.ctx.currentTime + seconds };
    this.speaking.add(one);
    this.plan();
    return () => { if (this.speaking.delete(one)) this.plan(); };
  }

  private plan(): void {
    const now = this.ctx.currentTime;
    for (const one of this.speaking) if (one.until <= now) this.speaking.delete(one);
    const ends = [...this.speaking].map(({ until }) => until).sort((a, b) => a - b);
    for (const bus of Object.keys(this.buses) as Bus[]) {
      const param = this.buses[bus];
      const levelAt = (t: number): number => Math.min(1, ...[...this.speaking].filter(({ until }) => until > t).map(({ speaker }) => UNDER[speaker][bus]));
      let level = levelAt(now);
      param.cancelScheduledValues(now);
      param.setTargetAtTime(level, now, this.speaking.size > 0 ? DOWN : UP);
      for (const end of ends) {
        const next = levelAt(end);
        if (next !== level) param.setTargetAtTime(next, end, UP);
        level = next;
      }
    }
  }
}
