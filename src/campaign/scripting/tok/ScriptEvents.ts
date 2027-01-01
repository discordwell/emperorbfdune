/** What happened since the script last looked. Every event is seen by one pass, by all its blocks. */
export type ScriptEvent =
  | { kind: 'attack'; attacker: number; bySide: number; onSide: number }
  | { kind: 'destroyed'; object: number }
  | { kind: 'delivered'; side: number; object: number }
  | { kind: 'constructed'; side: number; typeName: string; object: number };

type Kind = ScriptEvent['kind'];
type Of<K extends Kind> = Extract<ScriptEvent, { kind: K }>;

export class ScriptEvents {
  private events: ScriptEvent[] = [];

  post(event: ScriptEvent): void {
    this.events.push(event);
  }

  /** The newest event of a kind that fits. */
  find<K extends Kind>(kind: K, fits: (event: Of<K>) => boolean): Of<K> | undefined {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const event = this.events[i];
      if (event.kind === kind && fits(event as Of<K>)) return event as Of<K>;
    }
    return undefined;
  }

  clear(): void {
    this.events.length = 0;
  }
}
