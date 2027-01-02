/** The units each tech level and each ally brings, with the painted pictures the player knows from the side bar. */
import type { House } from '../../campaign/Arrakis';
import type { SideHouse } from '../../campaign/Battle';
import { storyText } from '../../campaign/StoryTexts';
import type { Sounds } from './CampaignStage';
import { el } from '../dom';
import { menuButton } from '../menuScreen';
import { picture, texture } from './theme';

export interface NewUnit {
  /** Name in the texts, also of its spoken description; buildings have none */
  key: string | null;
  icon: string;
  name: string;
}

const unit = (key: string | null, icon: string, name: string): NewUnit => ({ key, icon, name });
/** NEWUNITS.INI: by level, the units of the house and those that everybody has */
const UNITS: Record<number, Record<House | 'all', NewUnit[]>> = {
  1: {
    AT: [unit('ATScout', 'AT_Scout', 'Scout'), unit('ATInfantry', 'AT_Inf', 'Infantry')],
    HK: [unit('HKScout', 'HK_Scout', 'Scout'), unit('HKLightInf', 'HK_LightInf', 'Light infantry')],
    OR: [unit('ORScout', 'OR_Scout', 'Scout'), unit('ORChemical', 'OR_Chemical', 'Chemical trooper')],
    all: [],
  },
  2: {
    AT: [unit('ATSniper', 'AT_Sniper', 'Sniper'), unit('ATTrike', 'AT_Trike', 'Sand Bike')],
    HK: [unit('HKBuzzsaw', 'HK_BuzzSaw', 'Buzzsaw'), unit('HKTrooper', 'HK_Trooper', 'Trooper')],
    OR: [unit('ORDustScout', 'Or_DustScout', 'Dust scout'), unit('ORAATrooper', 'OR_AATrooper', 'AA trooper')],
    all: [unit('MCV', 'G_MCV', 'MCV'), unit('Harvester', 'G_Harvester', 'Harvester')],
  },
  3: {
    AT: [unit('ATEngineer', 'AT_Engineer', 'Engineer'), unit('ATMongoose', 'AT_Mongoose', 'Mongoose')],
    HK: [unit('HKEngineer', 'HK_Engineer', 'Engineer'), unit('HKAssault', 'HK_AsTank', 'Assault tank')],
    OR: [unit('OREngineer', 'OR_Engineer', 'Engineer'), unit('ORLaserTank', 'Or_LaserTank', 'Laser tank')],
    all: [],
  },
  4: {
    AT: [unit('ATKindjal', 'AT_DeployInf', 'Kindjal infantry'), unit('ATAPC', 'AT_APC', 'APC')],
    HK: [unit('HKFlamer', 'HK_Flamer', 'Flamer'), unit('HKFlame', 'HK_FlameTank', 'Flame tank')],
    OR: [unit('ORMortar', 'OR_Mortar', 'Mortar'), unit('ORAPC', 'Or_APC', 'APC')],
    all: [],
  },
  5: {
    AT: [unit('ATRepairUnit', 'AT_Repair', 'Repair vehicle'), unit('ATMinotaurus', 'AT_Minotaurus', 'Minotaurus'), unit('ATOrni', 'AT_Ornithopter', 'Ornithopter')],
    HK: [unit('HKMissile', 'HK_MissileTank', 'Missile tank'), unit('HKInkVine', 'HK_Inkvine', 'Inkvine catapult'), unit('HKGunship', 'HK_Gunship', 'Gunship')],
    OR: [unit('ORSaboteur', 'OR_Saboteur', 'Saboteur'), unit('ORKobra', 'Or_Kobra', 'Kobra'), unit('OREITS', 'Or_EITS', 'Eye in the sky')],
    all: [unit('Carryall', 'G_Carryall', 'Carryall')],
  },
  6: {
    AT: [unit('ATADVCarryall', 'AT_ADVCarryall', 'Advanced carryall')],
    HK: [unit('HKADVCarryall', 'HK_ADVCarryall', 'Advanced carryall')],
    OR: [unit('ORADVCarryall', 'OR_ADVCarryall', 'Advanced carryall')],
    all: [],
  },
  7: {
    AT: [unit('ATSonicTank', 'AT_SonicTank', 'Sonic tank')],
    HK: [unit('HKDevastator', 'HK_Devestator', 'Devastator')],
    OR: [unit('ORDeviator', 'Or_Deviator', 'Deviator')],
    all: [],
  },
};

const all = (...names: string[]): Record<House, string[]> => ({ AT: names, HK: names, OR: names });
const UPGRADES = ['Factory upgrade', 'Construction yard upgrade'];
/** rules.txt: the buildings each level brings, and those that can be upgraded from it on */
const BUILDINGS: Record<number, Record<House, string[]>> = {
  2: { AT: ['Factory', 'Machinegun post'], HK: ['Factory', 'Flame turret'], OR: ['Factory', 'Gas turret'] },
  3: all('Barracks upgrade', 'Refinery pad'),
  4: { AT: ['Rocket turret', ...UPGRADES], HK: ['Gun turret', ...UPGRADES], OR: ['Pop-up turret', ...UPGRADES] },
  5: all('Hangar'),
  7: all('Starport'),
  8: all('Palace'),
};

/** Everything that can be built at one level and could not at the one before, by name. */
export function newNames(house: House, above: number, upTo: number): string[] {
  const buildings = Object.entries(BUILDINGS).filter(([level]) => Number(level) > above && Number(level) <= upTo).flatMap(([, names]) => names[house]);
  return [...newUnits(house, above, upTo).map(({ name }) => name), ...buildings];
}

/** What a friend lets the player build: first the building, then its units */
const ALLY_UNITS: Record<SideHouse, NewUnit[]> = {
  FR: [unit(null, 'FR_Camp', 'Fremen camp'), unit('FRFremen', 'FR_Fremen', 'Fremen warrior'), unit('FRADVFremen', 'FR_ADVFremen', 'Fedaykin')],
  SA: [unit(null, 'IM_Barracks', 'Sardaukar barracks'), unit('IMSardaukar', 'IM_Sardaukar', 'Sardaukar'), unit('IMADVSardaukar', 'IM_AdvSardaukar', 'Sardaukar elite')],
  IX: [unit(null, 'IX_ResCentre', 'Research centre'), unit('IXInfiltrator', 'IX_Infiltrator', 'Infiltrator'), unit('IXProjector', 'IX_Radar', 'Projector')],
  TL: [unit(null, 'TL_FleshVat', 'Flesh vat'), unit('TLContaminator', 'TL_Contaminator', 'Contaminator'), unit('TLLeech', 'TL_Leech', 'Leech')],
  GU: [unit(null, 'GU_Palace', 'Guild palace'), unit('GUMaker', 'GU_Maker', 'Maker'), unit('GUNIABTank', 'GU_NIABTank', 'NIAB tank')],
};

export function newUnits(house: House, above: number, upTo: number, friends: readonly SideHouse[] = []): NewUnit[] {
  const levels = Object.entries(UNITS).filter(([level]) => Number(level) > above && Number(level) <= upTo).flatMap(([, units]) => [...units[house], ...units.all]);
  return [...friends.flatMap(friend => ALLY_UNITS[friend]), ...levels];
}

/**
 * "New to build": pictures; a click tells what the unit does. What the player has commanded needs no picture. `names`: everything that is
 * new, as the map has promised it, buildings too. Null when there is nothing.
 */
export function newToBuild(found: readonly NewUnit[], commanded: readonly string[], names: readonly string[], sounds: Sounds): HTMLElement | null {
  const units = found.filter(({ key }) => key === null || !commanded.includes(key)), others = names.filter(name => !units.some(one => one.name === name));
  if (!units.length && !others.length) return null;
  const text = el('p', 'story');
  const cards = units.map(({ key, icon, name }) => {
    const card = menuButton('', [picture(texture(icon)), name], () => {
      cards.forEach(other => other.classList.toggle('on', other === card));
      sounds.silence();
      text.textContent = key ? storyText('UnitBriefing', key).text : '';
      if (key) void sounds.speak('UnitBriefing', key);
      text.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    return card;
  });
  return el('div', 'new', [el('h2', '', 'New to build'), el('div', 'units', [...cards]), others.length ? el('p', '', [`${units.length ? 'Also: ' : ''}${others.join(', ')}`]) : null, text]);
}
