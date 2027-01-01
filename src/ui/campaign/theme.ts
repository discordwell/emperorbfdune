/** Colours and pictures of the campaign's screens. Their stylesheet is campaign.css. */
import type { House } from '../../campaign/Arrakis';
import { el } from '../dom';
import { menuTextureUrl } from '../FrontEndScene';

/** The ground of a territory: dark, and lit when something can be done with it */
export const HOUSE_GROUND: Record<House, { dark: string; lit: string }> = {
  AT: { dark: '#173f9e', lit: '#2f78ff' },
  HK: { dark: '#8e1712', lit: '#ff3420' },
  OR: { dark: '#0f6229', lit: '#1fc552' },
};
export const HOUSE_LINE: Record<House, string> = { AT: '#c4dcff', HK: '#ffb184', OR: '#b8ff9a' };

export const texture = menuTextureUrl;
export const crest = (house: House): string => texture(`${house}logo`);
export const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function picture(src: string, className = '', alt = ''): HTMLImageElement {
  const image = el('img', className);
  image.alt = alt;
  image.draggable = false;
  if (src) image.src = src;
  return image;
}

const SVG = 'http://www.w3.org/2000/svg';
export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number> = {}, ...children: Node[]): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  element.append(...children);
  return element;
}

export function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

export const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));
