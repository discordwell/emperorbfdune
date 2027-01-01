/**
 * How a person who builds steadily fares against the computer players.
 *   node tools/battle/steady.mjs [--maps M25,M1,T10] [--house AT] [--against HK:easy,HK:normal] [--orders 20] [--army 8000] [--turrets 2] [--minutes 30] [--seed 1]
 * `--army 0` never attacks: does the base hold? With 20 orders a minute it has an army before a newcomer knows where the
 * barracks are; 8 are about what the newcomers of the play test did.
 */
import { loadBattleCode, root } from './bundle.mjs';
import { resolve } from 'node:path';

const args = process.argv.slice(2), options = { maps: 'M25,M1,T10', house: 'AT', against: 'HK:easy,HK:normal,HK:hard', orders: '20', army: '8000', turrets: '2', minutes: '30', seed: '1' };
for (let i = 0; i < args.length; i += 2) options[args[i].replace('--', '')] = args[i + 1];
const print = console.log.bind(console);
const { createBattle, step, EventBus, SteadyPlayer } = await loadBattleCode(resolve(root, 'tools/battle/steady.ts'));
for (const enemy of options.against.split(',')) {
  for (const map of options.maps.split(',')) {
    const [prefix, difficulty] = enemy.split(':');
    const ctx = await createBattle(root, { map, seed: +options.seed, person: options.house, players: [{ prefix, difficulty }] });
    const person = new SteadyPlayer(ctx, options.house, +options.orders, +options.army || Infinity, +options.turrets);
    const minute = () => (ctx.game.getTickCount() / 1500).toFixed(1), waves = [], lost = [], taken = [];
    ctx.aiPlayers[0].onNote = note => { if (note.kind === 'attack') waves.push(`${minute()}:${note.units}`); };
    EventBus.on('building:destroyed', ({ owner }) => { (owner === 0 ? lost : taken).push(minute()); });
    ctx.victorySystem.update = () => {};
    const stands = player => (ctx.productionSystem.getPlayerBuildings(player)?.size ?? 0) > 0;
    while (+minute() < +options.minutes && stands(0) && stands(1)) { person.act(); step(ctx); }
    const end = !stands(0) ? 'LOST' : !stands(1) ? 'WON ' : 'open';
    print(`${options.house} against ${enemy} on ${map}: ${end} at ${minute()} min, ${person.ordersGiven} orders; buildings lost ${lost.length}${lost.length ? ` (first ${lost[0]})` : ''}, destroyed ${taken.length}; attacks (minute:units) ${waves.slice(0, 9).join(' ')}`);
  }
}
process.exit();
