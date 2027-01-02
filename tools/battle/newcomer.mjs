/**
 * Does the line for beginners lead to a victory? A newcomer does what it says and nothing else.
 *   node tools/battle/newcomer.mjs [--maps M18,M25,M44] [--house AT] [--against HK:easy] [--pace 6] [--minutes 30] [--units 50] [--seed 1] [--say 1]
 *     [--plays impatient] [--side IM] [--place 1] [--every 5] [--skill '{"maxWorth":6000}']
 * `--pace`: seconds between two presses. `--say 1` prints each new line and the state of both sides with it, `--every N` the state every N minutes.
 * `--plays impatient`: somebody who always trains and sends every dozen off. `--skill`: other numbers than those in src/ai/Skill.ts for his enemies.
 */
import { loadBattleCode, root } from './bundle.mjs';
import { resolve } from 'node:path';

const args = process.argv.slice(2), options = { maps: 'M18,M25,M44', house: 'AT', against: 'HK:easy', pace: '6', minutes: '30', units: '50', money: '5000', seed: '1', say: '0', plays: 'newcomer', every: '0', skill: '{}' };
for (let i = 0; i < args.length; i += 2) options[args[i].replace('--', '')] = args[i + 1];
const print = console.log.bind(console);
const { createBattle, step, EventBus, Newcomer, Impatient, SKILLS } = await loadBattleCode(resolve(root, 'tools/battle/newcomer.ts'));
const players = options.against.split(',').map(one => { const [prefix, difficulty] = one.split(':'); return { prefix, difficulty }; });
for (const { difficulty } of players) Object.assign(SKILLS[difficulty], JSON.parse(options.skill));
for (const map of options.maps.split(',')) for (const seed of options.seed.split(',')) {
  const ctx = await createBattle(root, { map, seed: +seed, person: options.house, players, unitCap: +options.units, credits: +options.money, subhouse: options.side, shared: options.place && { startPlace: +options.place } });
  const person = new (options.plays === 'impatient' ? Impatient : Newcomer)(ctx), lines = new Map(), tick = () => ctx.game.getTickCount(), pace = Math.round(+options.pace * 25);
  let won = null, last = '', early = null;
  const ruins = [];
  const attacks = [], money = [];
  EventBus.on('game:decided', event => { won ??= event.winners.includes(0); });
  EventBus.on('building:destroyed', ({ owner, entityId, taken }) => { if (owner === 0 && !taken) ruins.push(`${clock()} ${ctx.commands.buildingDef(entityId)?.name}`); });
  const clock = () => `${Math.floor(tick() / 1500)}:${String(Math.floor(tick() / 25) % 60).padStart(2, '0')}`;
  const state = () => {
    const { commands } = ctx, sides = [0, ...players.keys().map(i => i + 1)].map(player => ({ units: 0, worth: 0, guns: 0, buildings: 0 }));
    for (const eid of ctx.game.getWorld() ? person.alive() : []) {
      const unit = commands.unitDef(eid.eid), building = commands.buildingDef(eid.eid), side = sides[eid.owner];
      if (!side) continue;
      if (building) { side.buildings++; if (commands.isArmed(eid.eid)) side.guns += building.cost; } else if (unit && commands.isArmed(eid.eid)) { side.units++; side.worth += unit.cost; }
    }
    return sides.map((side, i) => `${i === 0 ? 'me' : 'he'} $${Math.round(ctx.harvestSystem.getSolaris(i))} ${side.units} worth ${side.worth}, guns ${side.guns}, ${side.buildings} buildings`).join(' | ');
  };
  while (won === null && tick() < +options.minutes * 1500) {
    if (tick() % 5 === 0) person.look();
    if (tick() >= 30 && tick() % pace === 0) {
      person.act();
      const text = person.text.replace(/\d+%?/g, '#');
      lines.set(text, (lines.get(text) ?? 0) + +options.pace);
      if (options.say === '1' && text !== last) print(`  ${clock()} ${person.text || '(nothing)'}   [${state()}]`);
      if (/on its way/.test(text) && !/on its way/.test(last)) attacks.push(clock());
      last = text;
    }
    if (+options.every && tick() % (+options.every * 1500) === 0) print(`  ${clock()} ${state()}; lost ${ctx.gameStats.unitsLost.join(' ')}`);
    if (tick() === 10 * 1500) early = ctx.gameStats.unitsLost[0];
    if (tick() % 1500 === 0) money.push(Math.round(ctx.harvestSystem.getSolaris(0) / 100) / 10);
    step(ctx);
  }
  const kinds = {};
  for (const { eid, owner } of person.alive()) if (owner === 0 && ctx.commands.unitDef(eid)) kinds[ctx.commands.unitDef(eid).name] = (kinds[ctx.commands.unitDef(eid).name] ?? 0) + 1;
  print(`${map} ${options.house} against ${options.against}, seed ${seed}: ${won === null ? 'OPEN' : won ? 'WON ' : 'LOST'} at ${clock()}; marches ${attacks.join(' ') || 'none'}; money in thousands each minute ${money.join(' ')}; at the end ${state()}; lost ${ctx.gameStats.unitsLost[0]} units, ${ctx.gameStats.buildingsLost[0]} buildings (${ruins.join(', ') || 'none'}), ${early ?? ctx.gameStats.unitsLost[0]} units before minute 10; ${Object.entries(kinds).map(([name, n]) => `${n} ${name}`).join(', ')}`);
}
process.exit(0);
