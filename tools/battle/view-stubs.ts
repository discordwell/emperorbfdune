/**
 * Stand-ins for what only draws, sounds or listens, so that battles run in Node without a picture. bundle.mjs puts them in
 * the place of the modules with these names.
 */

/** A save takes nothing of it along. */
class Silence { static readonly state = []; }

/** Every method exists, does nothing and returns undefined; `own` gives the few answers the rules need. */
function silent(own: Record<string, unknown> = {}): any {
  return new Proxy(Object.assign(new Silence(), own), {
    get(target, key) {
      if (key in target) return (target as any)[key];
      if (key === 'then' || typeof key === 'symbol') return undefined;
      return () => undefined;
    },
    set(target, key, value) { (target as any)[key] = value; return true; },
  });
}

const view = (make: () => any = silent) => class { constructor() { return make(); } } as any;

/** Looks at the corner of the map and stays there. */
const camera = () => silent({ getCameraTarget: () => ({ x: 0, z: 0 }), getZoom: () => 1, getCameraRotation: () => 0 });

export const SceneManager = view(camera);
/** The mesh of the ground (rendering/Ground.ts); its heights come from TerrainRenderer. */
export const Ground = view(() => silent({ load: async () => undefined, lay: async () => undefined }));
export const AudioManager = view(() => silent({ getDialogManager: () => null, story: silent({ speak: () => null }) }));

export const createView = () => ({
  effects: silent(), effectsManager: silent(), unitRenderer: silent(), minimapRenderer: silent(), remembered: silent(), pipRenderer: camera(), pictures: silent(),
  fogOfWar: silent({ isEnabled: () => false, isTileVisible: () => true, isTileExplored: () => true }),
});
export const createControls = () => ({
  input: silent(), selectionManager: silent({ getSelectedEntities: () => [], getControlGroups: () => new Map(), isEnabled: () => true }),
  commandManager: silent(), picker: silent(), buildingPlacement: silent(), selectionPanel: silent(), sidebar: silent(), report: silent(), campaign: null,
  askWhere: () => {}, pushGameEvent: () => {},
});
export const showBattle = () => {};
export const showSaved = () => {};
export const tellBattle = () => {};
