import type { MyChoices } from './roomRules';

const KEPT = 'ebfd_room';

/** What this browser chose the last time, for the next room. */
export function myChoices(): MyChoices {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT) ?? '{}');
    return typeof kept === 'object' && kept !== null ? kept : {};
  } catch { return {}; }
}

export function keepMyChoices(more: MyChoices): void {
  localStorage.setItem(KEPT, JSON.stringify({ ...myChoices(), ...more }));
}
