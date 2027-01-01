/** Game time of 25 steps a second as 12:05. */
export function playedTime(ticks: number): string {
  const seconds = Math.floor(ticks / 25);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
