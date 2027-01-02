import type { AudioManager } from '../audio/AudioManager';
import { FIRST_VOLUMES } from '../audio/Loudness';
import type { PlaceOfMusic } from '../audio/MusicPlaces';
import { EventBus } from '../core/EventBus';
import { LOOKS, readLook, setLook, type Look } from '../rendering/Look';
import { keepGraphics, readGraphics, type Graphics } from '../rendering/Quality';
import { helpText } from '../input/Keys';
import { el, setText } from './dom';
import { hasHints, setHints } from './FirstSteps';
import { byFinger } from './hand';
import { choice, menuButton, openPage } from './menuScreen';

/** What the player has set, for all battles. */
export interface Settings {
  music: number;
  effects: number;
  voices: number;
  scrollSpeed: number;
  fogEnabled: boolean;
  rangeCircles: boolean;
  /** Orders with the left button and the right one lets go, as in 2001. */
  leftClickOrders: boolean;
}

/** What a battle that is running takes over at once. */
export interface BattleSettings {
  setScrollSpeed(factor: number): void;
  setSpeed(factor: number): void;
  speed(): number;
  /** Others fight in it too, and have the same speed. */
  isForAll: boolean;
  mayLiftFog: boolean;
  setFogEnabled(on: boolean): void;
  setRangeCircles(on: boolean): void;
  setLeftClickOrders(on: boolean): void;
  setGraphics(mode: Graphics): void;
}

const KEY = 'ebfd_settings';
const FIRST: Settings = { ...FIRST_VOLUMES, scrollSpeed: 1, fogEnabled: true, rangeCircles: true, leftClickOrders: false };

export function readSettings(): Settings {
  try { return { ...FIRST, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...FIRST }; }
}

export function applySettings(battle: BattleSettings): void {
  const settings = readSettings();
  battle.setScrollSpeed(settings.scrollSpeed);
  battle.setFogEnabled(settings.fogEnabled);
  battle.setRangeCircles(settings.rangeCircles);
  battle.setLeftClickOrders(settings.leftClickOrders);
}

const PLACES: Record<PlaceOfMusic, string> = { own: 'Game files', server: 'This server' };

export function showOptions(audio: AudioManager, battle?: BattleSettings): Promise<void> {
  return new Promise(resolve => {
    const settings = readSettings();
    const keep = (): void => localStorage.setItem(KEY, JSON.stringify(settings));

    const slider = (label: string, value: number, max: number, onChange: (value: number) => void): HTMLElement => {
      const input = el('input');
      input.type = 'range';
      input.min = max > 1 ? '0.25' : '0';
      input.max = String(max);
      input.step = '0.05';
      input.value = String(value);
      const shown = el('output', '', `${Math.round(value * 100)}%`);
      input.setAttribute('aria-label', label);
      const take = (): void => { shown.textContent = `${Math.round(Number(input.value) * 100)}%`; onChange(Number(input.value)); keep(); };
      input.oninput = take;
      // A swipe that begins here and rolls the page is no wish for another number
      let before = input.value;
      input.addEventListener('pointerdown', () => { before = input.value; }, true);
      input.addEventListener('pointercancel', () => { input.value = before; take(); });
      return el('label', 'setting', [el('span', '', label), el('span', 'row', [input, shown])]);
    };
    const toggle = (label: string, value: boolean, onChange: (value: boolean) => void): HTMLElement => {
      const input = el('input');
      input.type = 'checkbox';
      input.checked = value;
      input.onchange = () => { onChange(input.checked); keep(); };
      return el('label', 'setting', [el('span', '', label), input]);
    };

    const fullscreen = document.documentElement.requestFullscreen
      ? toggle('Full screen', document.fullscreenElement !== null, on => { void (on ? document.documentElement.requestFullscreen() : document.exitFullscreen()); })
      : null;
    const from = el('span'), piece = el('small');
    const tellMusic = (): void => {
      const heard = audio.heardMusic();
      setText(from, heard ? PLACES[heard.from] : 'Nowhere');
      setText(piece, heard?.title ?? '');
    };
    tellMusic();
    EventBus.on('music:changed', tellMusic);
    const close = (): void => { EventBus.off('music:changed', tellMusic); page.close(); resolve(); };
    const page = openPage(el('div', 'screen over', [el('div', 'glass sheet options', [
      el('h2', 'title', 'Options'),
      el('div', 'options-columns', [
        el('div', '', [
          toggle('Sound', !audio.isMuted(), on => { if (on === audio.isMuted()) audio.toggleMute(); }),
          slider('Music', settings.music, 1, value => { settings.music = value; audio.setVolume('music', value); }),
          el('div', 'setting', [el('span', '', 'Music from'), el('span', 'music-from', [from, piece])]),
          slider('Effects', settings.effects, 1, value => { settings.effects = value; audio.setVolume('effects', value); }),
          slider('Voices', settings.voices, 1, value => { settings.voices = value; audio.setVolume('voices', value); }),
          byFinger() ? null : slider('Scroll speed', settings.scrollSpeed, 2, value => { settings.scrollSpeed = value; battle?.setScrollSpeed(value); }),
          byFinger() ? null : el('div', 'setting', [el('span', '', 'Orders'), choice<boolean>([{ value: false, label: 'Right button' }, { value: true, label: 'Left, as in 2001' }], settings.leftClickOrders, on => { settings.leftClickOrders = on; battle?.setLeftClickOrders(on); keep(); })]),
          battle ? el('div', 'setting', [el('span', '', battle.isForAll ? 'Game speed, for all' : 'Game speed'), choice([{ value: 0.5, label: 'Slow' }, { value: 1, label: 'Normal' }, { value: 2, label: 'Fast' }], battle.speed(), value => battle.setSpeed(value))]) : null,
        ]),
        el('div', '', [
          battle?.mayLiftFog === false ? null : toggle('Fog of war', settings.fogEnabled, on => { settings.fogEnabled = on; battle?.setFogEnabled(on); }),
          el('div', 'setting', [el('span', '', 'Graphics'), choice<Graphics>([{ value: 'auto', label: 'Automatic' }, { value: 'best', label: 'Fine' }, { value: 'fast', label: 'Fast' }], readGraphics(), mode => { keepGraphics(mode); battle?.setGraphics(mode); })]),
          // The owner's words, 2027-01-01: "Look: sharp / original"; 2027-01-02: three strengths, "Original", "Sharp", "Rich"
          el('div', 'setting', [el('span', '', 'Look'), choice<Look>([...LOOKS], readLook(), setLook)]),
          toggle('Range circles', settings.rangeCircles, on => { settings.rangeCircles = on; battle?.setRangeCircles(on); }),
          toggle('Hints for beginners', hasHints(), setHints),
          fullscreen,
        ]),
      ]),
      el('div', 'row', [menuButton('btn go', 'Done', close), controlsButton()]),
    ])]), close);
    page.element.dataset.page = 'options';
  });
}

/** To the keys, which "?" shows in the battle too; on a phone to what the fingers do. */
export const controlsButton = (): HTMLElement => menuButton('btn', byFinger() ? 'Gestures' : 'Keys', showControls);

function showControls(): void {
  const page = openPage(el('div', 'screen over', [el('div', 'glass sheet', [
    el('div', 'keys', [el('div', 'help', helpText(readSettings().leftClickOrders))]), el('div', 'row', [menuButton('btn go', 'Back', () => page.close())]),
  ])]), () => page.close());
}
