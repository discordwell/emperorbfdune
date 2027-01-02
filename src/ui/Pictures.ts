import type { ArtEntry } from '../config/ArtIniParser';
import { isOriginal, onLook } from '../rendering/Look';
import { later } from '../utils/Later';
import { largerUrl } from './largerIcon';

/** Files whose name on the disc is spelled with other capitals than in ArtIni; web servers care. */
const SPELLED = new Map([
  'AT_Minotaurus', 'AT_Mongoose', 'AT_Trike', 'HK_AirGun', 'HK_HeliPad', 'HK_Inkvine', 'IM_AdvSardaukar',
  'Ico2_acy', 'Ico2_hcy', 'OR_Mortar', 'Or_ADD', 'Or_APC', 'Or_Barracks', 'Or_Deviator',
  'Or_DustScout', 'Or_EITS', 'Or_GasTurret', 'Or_Hanger', 'Or_Kobra', 'Or_LaserTank', 'Or_Outpost',
  'Or_Palace', 'Or_PopupTurret', 'Or_Refinery', 'Or_StarPort', 'Or_Windtrap', 'Worm',
].map((name) => [name.toLowerCase(), name]));

/**
 * Pictures of units and buildings. The player's own game files hold a finished picture for almost
 * every type (ArtIni "Icon"); where one is missing, the button shows the name alone.
 */
export class Pictures {
  private urls = new Map<string, string | null>();
  private waiting = new Map<string, Array<(url: string | null) => void>>();
  /** The same pictures twice as large, as far as they are there. */
  private readonly larger = new Map<string, string>();
  /** What wears a picture now, for the day when a larger one comes or the look changes. */
  private worn: { node: WeakRef<HTMLElement>; type: string }[] = [];

  constructor(private artMap: Map<string, ArtEntry>) { onLook(() => { this.dress(); for (const [type, picture] of [...this.small]) later(() => void this.enlarge(type, picture)); }); }

  /** The tab the original shows a type in. */
  tabOf(type: string): string {
    return this.artMap.get(type)?.sideBarType ?? '';
  }

  /** Put the picture of a type on an element, now or as soon as it is known; `no-picture` if there is none. */
  apply(type: string, node: HTMLElement): void {
    this.find(type, (url) => {
      node.style.backgroundImage = url ? `url("${this.shown(type, url)}")` : '';
      node.classList.toggle('no-picture', !url);
      this.worn = this.worn.filter(({ node: each }) => { const at = each.deref(); return at?.isConnected && at !== node; });
      if (url) this.worn.push({ node: new WeakRef(node), type });
    });
  }

  /** Only for the better looks: who changes to one gets them then. */
  private async enlarge(type: string, picture: HTMLImageElement): Promise<void> {
    if (isOriginal()) { this.small.set(type, picture); return; }
    this.small.delete(type);
    const larger = await largerUrl(picture);
    if (!larger) return;
    this.larger.set(type, larger);
    this.dress(type);
  }
  /** Of which nobody has asked for a larger one yet */
  private readonly small = new Map<string, HTMLImageElement>();

  private shown(type: string, url: string): string { return isOriginal() ? url : this.larger.get(type) ?? url; }

  /** Everything that wears one of these types, or any, takes the picture that is right now. */
  private dress(only?: string): void {
    for (const { node, type } of this.worn) {
      const at = node.deref(), url = this.urls.get(type);
      if (at && url && (!only || only === type)) at.style.backgroundImage = `url("${this.shown(type, url)}")`;
    }
  }

  private find(type: string, done: (url: string | null) => void): void {
    const known = this.urls.get(type);
    if (known !== undefined) { done(known); return; }
    const queue = this.waiting.get(type);
    if (queue) { queue.push(done); return; }
    this.waiting.set(type, [done]);

    // The Fremen of some missions, the Ghola and the smugglers' Quad are types of their own, without a picture
    const art = [type, type.replace(/^Story/, '').replace('IMGeneral', 'IMADVSardaukar').replace('SMQuad', 'ATTrike')].map(name => this.artMap.get(name)).find(entry => entry?.icon);
    const file = art?.icon.split(/[\\/]+/).pop()?.replace(/\.tga$/i, '');
    const settle = (url: string | null): void => {
      this.urls.set(type, url);
      const listeners = this.waiting.get(type) ?? [];
      this.waiting.delete(type);
      for (const listener of listeners) listener(url);
    };
    if (!file) { settle(null); return; }
    const url = `/assets/textures/${encodeURIComponent(SPELLED.get(file.toLowerCase()) ?? file)}.png`;
    const probe = new Image();
    probe.onload = () => {
      settle(url);
      // Not to be waited for: it may take long, and the list has few places
      later(() => void this.enlarge(type, probe));
    };
    probe.onerror = () => settle(null);
    probe.src = url;
  }
}
