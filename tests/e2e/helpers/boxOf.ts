import type { Locator } from '@playwright/test';

/** Where a part of the side bar or the panel lies. Both are drawn anew twice a second, and what is just being exchanged has no place. */
export async function boxOf(part: Locator) {
  let box = await part.boundingBox();
  while (!box) box = await part.boundingBox();
  return box;
}
