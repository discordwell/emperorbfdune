/**
 * The game's one door to sound. The original's tables decide what a name
 * sounds like; the mixer decides what is heard. Before the first click the
 * browser allows no sound: requests are noted, only music is remembered.
 */
import { EventBus } from '../core/EventBus';
import { onArrived } from '../import/ownCopy';
import { Announcer } from './Announcer';
import { Mixer, SFX_PATH, type LogRow, type PlayOptions } from './Mixer';
import { MusicPlayer, type MusicScene } from './MusicPlayer';
import { StoryVoice } from './StoryVoice';
import { readAnnouncements, readMusic, readRecordings, readSoundEvents, type SoundEvent } from './SoundTables';

const TABLES_PATH = '/assets/audio/tables/';
const SETTINGS_KEY = 'ebfd_settings';

type VoiceAction = 'select' | 'move' | 'attack' | 'special0' | 'special1';

/** Names used in the program -> events of the original. Null: heard elsewhere. */
const CUES: Record<string, string | null> = {
  click: 'interfaceclick', select: 'interfaceclick', move: 'interfaceclick',
  menuClick: 'navbuttonclick', hover: 'navbuttonrollover', tab: 'expandshrinkwindow',
  error: 'navbuttonclick', denied: 'navbuttonclick', cannotPlace: 'navbuttonclick',
  place: 'buildingthud', build: null, buildingReady: 'newunitdraw',
  sell: 'mcvundeploy', powerlow: 'powerdown', powerup: 'powerup',
  radarOn: 'radaronline', radarOff: 'greentvscreenoff',
  creditUp: 'moneyticking', creditDown: 'moneytickingnegative', slider: 'slidertick',
  stealth: 'stealth', unstealth: 'unstealth', sonicDeploy: 'atstdeploy', leechAttack: 'tlleechgun',
  repairSparks: 'atrepairbuzz', fleshBorn: 'fleshvat', veterancyUp: 'veteranupgrade',
  thumperDeploy: 'thumperdeploy', thumperRhythm: 'thumper',
  popupTurretRise: 'orpopturretsup', popupTurretDrop: 'orpopturretsdown',
  // These come from the event with its place, or from the announcer.
  attack: null, explosion: null, deathBuilding: null, deathInfantry: null, deathVehicle: null, harvest: null, shot: null,
  worm: null, underattack: null, victory: null, defeat: null, superweaponReady: null, superweaponLaunch: null,
};

const SUFFIX: Record<VoiceAction, string> = { select: 'selection', move: 'move', attack: 'attack', special0: 'special0', special1: 'special1' };

/** Clicking on without waiting: the unit stays silent, as in the original. */
const VOICE_PAUSE = 0.25;

export class AudioManager {
  /** The people of the story. */
  readonly story = new StoryVoice(() => this.getMixer());
  private mixer: Mixer | null = null;
  private events = new Map<string, SoundEvent>();
  private unknown = new Set<string>();
  private announcer: Announcer | null = null;
  private player: MusicPlayer | null = null;
  private tables: Promise<void> | null = null;
  private wanted: { scene: MusicScene; phase: number | null } | null = null;
  private house = '';
  private muted = false;
  private musicVolume = 0.3;
  private sfxVolume = 0.5;
  private voiceVolume = 0.6;
  private combat = 0;
  private unitName: (eid: number) => string = () => '';
  private voice: { name: string; since: number; until: number; stop: () => void } | null = null;
  private voicePending = false;
  private films = 0;

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as { musicVol?: number; sfxVol?: number; voiceVol?: number };
      if (saved.musicVol !== undefined) this.musicVolume = saved.musicVol;
      if (saved.sfxVol !== undefined) this.sfxVolume = saved.sfxVol;
      if (saved.voiceVol !== undefined) this.voiceVolume = saved.voiceVol;
    } catch { /* no saved settings */ }
    const unlock = (): void => {
      if (this.films > 0) return; // the click was for the film
      const { ctx } = this.getMixer();
      void ctx.resume().then(() => {
        if (ctx.state !== 'running') return;
        for (const type of ['pointerdown', 'keydown', 'touchend'] as const) document.removeEventListener(type, unlock, true);
        this.startWanted();
      });
    };
    for (const type of ['pointerdown', 'keydown', 'touchend'] as const) document.addEventListener(type, unlock, true);
    document.addEventListener('keydown', e => {
      const typing = document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA';
      if (e.key === 'm' && !e.ctrlKey && !e.altKey && !e.metaKey && !typing) this.toggleMute();
    });
    EventBus.on('ui:sound', ({ cue }) => this.playSfx(cue));
    void this.loadTables();
    // The player may begin while the sound is still on its way from his disc
    onArrived(() => {
      this.mixer?.forgetMissing();
      this.player?.forgetMissing();
      if (this.events.size > 0) return;
      this.tables = null;
      void this.loadFirst(this.house);
    });
  }

  /** Everything asked for, played or dropped, newest last. */
  get log(): LogRow[] { return this.mixer?.log ?? []; }

  getMixer(): Mixer {
    if (!this.mixer) {
      this.mixer = new Mixer(new AudioContext());
      this.applyVolumes();
    }
    return this.mixer;
  }

  /** The game's lists of what is heard when: without them everything is silent. */
  loadTables(): Promise<void> {
    return this.tables ??= (async () => {
      const read = async (name: string): Promise<string> => {
        const r = await fetch(TABLES_PATH + name);
        if (!r.ok) throw new Error(`${name}: ${r.status}`);
        return new TextDecoder('windows-1252').decode(await r.arrayBuffer());
      };
      try {
        const [events, messages, music, recordings] = await Promise.all([readSoundEvents(read), readAnnouncements(read), readMusic(read), readRecordings(read)]);
        this.events = events;
        const mixer = this.getMixer();
        this.announcer = new Announcer(mixer, messages, () => this.muted, silence => this.unitTalks(silence));
        this.announcer.setPlayerFaction(this.house);
        this.player = new MusicPlayer(mixer, music);
        this.story.setRecordings(recordings);
        this.startWanted();
      } catch (e) {
        console.warn('No sound:', e);
      }
    })();
  }

  // --- Loading ---

  /** What a battle needs soon is loaded while it runs, in the order asked for; everything else when it is first heard. */
  async loadFirst(house: string): Promise<void> {
    await this.loadTables();
    this.announcer?.setPlayerFaction(house);
    this.preloadEvents(['interfaceclick', 'moneyticking', 'moneytickingnegative']);
    this.announcer?.preload();
    this.preloadEvents(['buildingthud', 'small', 'medium', 'large', 'largebuildingbang', 'shelldetonation']);
  }

  preloadEvents(names: string[]): void {
    const files = names.flatMap(n => this.events.get(n.toLowerCase())?.files ?? []);
    this.getMixer().preload([...new Set(files)].map(f => `${SFX_PATH}${f}.ogg`));
  }

  setPlayerFaction(house: string): void {
    this.house = house;
    this.announcer?.setPlayerFaction(house);
  }

  setUnitTypeResolver(fn: (eid: number) => string): void { this.unitName = fn; }
  getDialogManager(): Announcer | null { return this.announcer; }

  // --- Effects ---

  has(name: string): boolean { return this.events.has(name.toLowerCase()); }

  /**
   * An event of the original by its own name, at a place in the world. This is
   * what the timelines in the models call; names without an entry are silent.
   */
  playSoundAt(name: string, x: number, z: number, scale = 1): void {
    this.playEvent(name, { x, z, scale });
  }

  playEvent(name: string, at: PlayOptions = {}): void {
    const mixer = this.getMixer();
    const event = this.events.get(name.toLowerCase());
    if (!event && this.events.size === 0 && at.x === undefined) {
      // A click in the first moment, before the tables are there.
      const asked = performance.now();
      void this.loadTables().then(() => { if (this.events.size > 0 && performance.now() - asked < 500) this.playEvent(name, at); });
      return;
    }
    if (!event) {
      // The models name many sounds that the original has no entry for: silent there too, noted once.
      if (!this.unknown.has(name)) { this.unknown.add(name); mixer.note(name, 'unknown', '', 0, 0, at); }
      return;
    }
    if (this.muted) { mixer.note(event.name, 'muted'); return; }
    mixer.play(event, at);
  }

  /** A sound without end whose source moves; told its place again and again. */
  loopAt(name: string, x: number, z: number): void {
    if (!this.getMixer().moveLoop(name, x, z)) this.playSoundAt(name, x, z);
  }

  playSfx(cue: string): void {
    if (cue === 'defeat') this.playMusic('score');
    const name = cue in CUES ? CUES[cue] : cue;
    if (name) this.playEvent(name);
  }

  playAbilitySfxAt(cue: string, x: number, z: number): void {
    const name = cue in CUES ? CUES[cue] : cue;
    if (name) this.playEvent(name, { x, z });
  }

  /** One file by its name, for mission scripts. */
  playFile(file: string): void {
    this.playEvent('interfaceclick', { file: file.toLowerCase(), scale: 2.5 });
  }

  updateListener(x: number, z: number, rotation: number, zoom: number): void {
    this.mixer?.setView(x, z, rotation, zoom);
  }

  // --- Answers of units ---

  /** Several kinds selected together answer as a group of their house. */
  playUnitVoice(action: VoiceAction, eids: number[]): boolean {
    const names = [...new Set(eids.map(e => this.unitName(e)).filter(Boolean))];
    if (names.length === 0) return false;
    const name = names[0];
    const candidates = names.length > 1 ? [this.house + 'Group', name] : [name, this.house + name, name.slice(0, 2) + 'Group'];
    const event = candidates.map(c => this.events.get((c + SUFFIX[action]).toLowerCase())).find(e => e);
    const mixer = this.getMixer();
    if (!event) { mixer.note(name + SUFFIX[action], 'unknown'); return false; }
    if (this.muted) { mixer.note(event.name, 'muted'); return true; }
    const now = performance.now() / 1000;
    // An order or another unit may cut off an old answer, a second click on the same unit may not.
    const talking = this.voice !== null && now < this.voice.until;
    if (this.voicePending || (talking && action === 'select' && (this.voice?.name === event.name || now - (this.voice?.since ?? 0) < 0.6))) { mixer.note(event.name, 'busy'); return true; }
    if (this.announcer?.busy || this.story.secondsLeft > 0) { mixer.note(event.name, 'busy'); return true; }
    this.voice?.stop();
    this.voice = null;
    this.voicePending = true;
    const file = mixer.pick(event);
    void mixer.speak(`${SFX_PATH}${file}.ogg`, event.volume).then(spoken => {
      this.voicePending = false;
      mixer.note(event.name, spoken ? 'played' : mixer.ctx.state === 'running' ? 'missing' : 'locked', file, event.volume);
      const since = performance.now() / 1000;
      if (spoken) this.voice = { name: event.name, since, until: since + spoken.seconds + VOICE_PAUSE, stop: spoken.stop };
    });
    return true;
  }

  /** Seconds until whoever speaks has finished; 0 when it is quiet. A unit can be silenced, the people of the story cannot. */
  private unitTalks(silence: boolean): number {
    if (this.story.secondsLeft > 0) return this.story.secondsLeft;
    if (this.voicePending) return 0.1;
    if (!this.voice) return 0;
    if (silence) { this.voice.stop(); this.voice = null; return 0; }
    return Math.max(0, this.voice.until - VOICE_PAUSE + 0.05 - performance.now() / 1000);
  }

  // --- Music ---

  private startWanted(): void {
    if (!this.wanted || !this.player || this.films > 0 || this.mixer?.ctx.state !== 'running') return;
    this.player.play(this.wanted.scene, this.house, this.wanted.phase);
    this.wanted = null;
  }

  /** `phase` of the campaign, for its battles: more pieces the further the story goes. */
  playMusic(scene: MusicScene, phase: number | null = null): void { this.wanted = { scene, phase }; this.startWanted(); }
  playVictoryMusic(): void { this.playMusic('score'); }
  getCurrentTrackName(): string | null { return this.player?.title ?? null; }

  /** Shots and explosions: the music rises a little in a fight. */
  bumpCombat(amount: number): void { this.combat = Math.min(1, this.combat + amount); }
  updateIntensity(): void {
    this.combat = Math.max(0, this.combat - 0.004);
    if (this.mixer && !this.muted) this.mixer.music.gain.setTargetAtTime(this.musicLevel(), this.mixer.ctx.currentTime, 0.8);
  }
  private musicLevel(): number { return this.musicVolume * (0.85 + this.combat * 0.25); }

  // --- Controls ---

  private applyVolumes(): void {
    const m = this.mixer;
    if (!m) return;
    const now = m.ctx.currentTime;
    m.effects.gain.setTargetAtTime(this.muted ? 0 : this.sfxVolume, now, 0.02);
    m.speech.gain.setTargetAtTime(this.muted ? 0 : this.voiceVolume, now, 0.02);
    m.music.gain.setTargetAtTime(this.muted ? 0 : this.musicLevel(), now, 0.02);
  }

  toggleMute(): void { this.muted = !this.muted; this.applyVolumes(); }
  isMuted(): boolean { return this.muted; }
  setMusicVolume(v: number): void { this.musicVolume = Math.max(0, Math.min(1, v)); this.applyVolumes(); }
  setSfxVolume(v: number): void { this.sfxVolume = Math.max(0, Math.min(1, v)); this.applyVolumes(); }
  setVoiceVolume(v: number): void { this.voiceVolume = Math.max(0, Math.min(1, v)); this.applyVolumes(); }

  /** Volume for the sound of a film. */
  filmVolume(): number { return this.muted ? 0 : this.sfxVolume; }

  /** Holds music and all other sound while a film plays. Call the result to go on. */
  holdForFilm(): () => void {
    this.films++;
    this.player?.pause();
    void this.mixer?.ctx.suspend();
    return () => {
      if (--this.films > 0) return;
      // Refused by the browser if nobody has clicked yet: then the first click starts it.
      void this.mixer?.ctx.resume().then(() => { this.player?.resume(); this.startWanted(); });
    };
  }

  stopAll(): void {
    this.wanted = null;
    this.player?.stop();
    this.mixer?.stopEffects();
    this.announcer?.reset();
    this.story.stop();
    this.voice?.stop();
    this.voice = null;
  }
}
