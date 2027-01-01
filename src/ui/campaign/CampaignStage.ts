/**
 * The one place on which all screens of the campaign play: space and the map
 * stay, only the panels in front of them change. So the map can fly from the
 * planning to the briefing and back.
 */
import type { SpokenSection } from '../../audio/StoryVoice';
import { loadArrakisShapes } from './ArrakisShapes';
import { ArrakisMap } from './ArrakisMap';
import { Space, type Planet } from './Space';
import './campaign.css';
import { el } from '../dom';
import { openPage, tellMore, type MenuPage } from '../menuScreen';

export interface Sounds {
  /** Speaks the recording of a text; null when there is none */
  speak(section: SpokenSection, key: string): Promise<number> | null;
  silence(): void;
  /** The music of a screen */
  music(screen: 'menu' | 'map' | 'score'): void;
}

export interface Look {
  /** The map lies in the panel's `.map-slot`; null hides it */
  map: { focus?: readonly number[]; lens?: boolean } | null;
  /** The planet stands in the panel's `.planet-slot` */
  planet: Planet;
  escape?: () => void;
}

export class CampaignStage {
  private root = el('div', 'cg');
  private panels = el('div', 'panels');
  private space = new Space();
  private look: Look | null = null;
  private closed = new AbortController();
  private readonly page: MenuPage;

  static async open(sounds: Sounds): Promise<CampaignStage> {
    return new CampaignStage(new ArrakisMap(await loadArrakisShapes()), sounds);
  }

  private constructor(readonly map: ArrakisMap, readonly sounds: Sounds) {
    this.root.append(this.space.element, map.element, this.panels);
    this.page = openPage(this.root, () => this.look?.escape?.());
    this.root.dataset.page = 'campaign';
    void this.space.resize(innerWidth, innerHeight);
    const { signal } = this.closed;
    window.addEventListener('resize', () => {
      void this.space.resize(innerWidth, innerHeight);
      this.arrange('once');
    }, { signal });
  }

  /** Puts another panel in front. The map and the planet move to their slots in it. */
  show(panel: HTMLElement, look: Look): Promise<void> {
    this.look = look;
    this.panels.replaceChildren(panel);
    tellMore(panel);
    panel.querySelector<HTMLElement>('.go')?.focus({ preventScroll: true });
    return this.arrange();
  }

  /** The same panel, the map turns its eye elsewhere. */
  turn(change: Partial<Look>): Promise<void> {
    this.look = { ...this.look!, ...change };
    return this.arrange();
  }

  private arrange(at?: 'once'): Promise<void> {
    if (!this.look) return Promise.resolve();
    const planet = this.panels.querySelector('.planet-slot')?.getBoundingClientRect();
    if (planet) void this.space.show({ planet: this.look.planet, x: planet.x + planet.width / 2, y: planet.y + planet.height / 2, radius: Math.min(planet.width, planet.height) / 2 });
    const slot = this.look.map && this.panels.querySelector('.map-slot')?.getBoundingClientRect();
    this.map.element.style.display = slot ? '' : 'none';
    return slot ? this.map.place(slot, { ...this.look.map, at }) : Promise.resolve();
  }

  /** Behind a film. */
  hide(hidden: boolean): void {
    this.root.style.visibility = hidden ? 'hidden' : '';
  }

  close(): void {
    this.closed.abort();
    this.sounds.silence();
    this.space.dispose();
    this.page.close();
  }
}
