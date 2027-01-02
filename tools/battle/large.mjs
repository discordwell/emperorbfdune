/**
 * A long battle between computer players, minute by minute: units, money, time of a step, memory.
 *   node --expose-gc tools/battle/large.mjs "skirmish=,M29,AT:hard,HK:hard,OR:hard,AT:hard&size=large&seed=1" [minutes] [--notes]
 * The first argument is the address of a battle, as the page takes it (src/config/skirmish.ts). A step is measured by the
 * processor time of its thread: "middle / 95 of 100 / longest". "home": fighters that stand about near their base.
 * SCALE='{"spice":3,"unitTime":0.5}' tries other numbers than those in src/config/LargeBattle.ts.
 */
import { loadBattleCode, root } from './bundle.mjs';
import { resolve } from 'node:path';

const args = process.argv.slice(2).filter(arg => !arg.startsWith('--')), notes = process.argv.includes('--notes');
const [address = 'skirmish=,M29,AT:hard,HK:hard,OR:hard,AT:hard&seed=1', minutes = '20'] = args;
const print = console.log.bind(console);
const { playLarge } = await loadBattleCode(resolve(root, 'tools/battle/large.ts'));
const ms = value => value.toFixed(1);
print(address);
await playLarge(root, address, {
  minutes: +minutes,
  begin: heap => print(`  0 min  ${Math.round(heap)} MB`),
  note: notes ? (player, minute, { text }) => print(`     ${minute.toFixed(1)}  ${player} ${text}`) : undefined,
  tell: ({ minute, sides, units, middle, p95, most, heap, thoughts, systems, worst, fallen, check }) => {
    print(`${String(minute).padStart(3)} min  ${units} units  step ${ms(middle)} / ${ms(p95)} / ${ms(most)} ms  ${Math.round(heap)} MB  check ${check}`);
    for (const s of sides) print(`     ${s.player}: ${s.fighters} fighters (${s.out} out, ${s.idleHome} idle home, ${s.stuck} stuck), ${s.harvesters} harvesters, ${s.helpers} others, $${s.money}, ${s.makers}, queues ${s.queue}`);
    print(`     longest thoughts: ${[...thoughts].sort((a, b) => b[1] - a[1]).slice(0, 7).map(([name, t]) => `${name} ${ms(t)}`).join(', ')}`);
    print(`     in the middle ${systems}; longest ${worst}`);
    if (fallen) print(`     ${fallen}`);
  },
});
process.exit();
