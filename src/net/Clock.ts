/** A clock that goes on while nobody looks at the page: the browser stops pictures and slows timers there, but not in a worker. */
export class Clock {
  private readonly worker: Worker;

  constructor(every: number, beat: () => void) {
    const address = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${every})`], { type: 'text/javascript' }));
    this.worker = new Worker(address);
    this.worker.onmessage = beat;
    URL.revokeObjectURL(address);
  }

  stop(): void { this.worker.terminate(); }
}
