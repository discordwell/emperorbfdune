/** Runs in the page: a plain person. Builds troops all the time, a windtrap when power is short, and sends everybody at the enemy now and then. */
window.playPlainly = ({ gather = 12, every = 1500 } = {}) => {
  const { Health, Owner, Position, unitQuery, buildingQuery } = window._ecsRefs, me = window.room.battle.mySide;
  const world = () => ctx.game.getWorld(), own = eid => Owner.playerId[eid] === me && Health.current[eid] > 0;
  const all = query => [...query(world())].filter(eid => Health.current[eid] > 0);
  const house = ctx.sides[me].prefix, give = order => ctx.orders.give(order), p = ctx.productionSystem;
  let wentAt = 0, orders = 0;
  const can = (name, isBuilding) => !p.getBuildBlockReason(me, name, isBuilding) && p.getAdjustedCost(me, name, isBuilding) <= ctx.harvestSystem.getSolaris(me);
  const think = () => {
    if (ctx.victorySystem.getOutcome(me) !== 'playing' || ctx.victorySystem.isBeaten(me)) return clearInterval(timer);
    const step = ctx.game.getTickCount(), { produced, consumed } = p.getPowerInfo(me);
    if (consumed + 20 > produced && !p.getQueue(me, true).length && !(ctx.finishedBuildings[me] ?? []).length && can(`${house}SmWindtrap`, true)) { give({ type: 'build', name: `${house}SmWindtrap` }); orders++; }
    for (const name of new Set(ctx.finishedBuildings[me] ?? [])) {
      const yard = all(buildingQuery).find(eid => own(eid) && ctx.commands.isYard(eid)), def = ctx.gameRules.buildings.get(name);
      const at = yard !== undefined && ctx.buildingGrid.findSite(def, Position.x[yard], Position.z[yard] + 10, me);
      if (at) { give({ type: 'place', name, x: at.x, z: at.z }); orders++; }
    }
    const units = [...ctx.gameRules.units.values()].filter(def => def.name.startsWith(house) && def.offered && !def.canFly && def.cost > 0 && def.name !== 'MCV');
    for (const isInfantry of [true, false]) {
      if (p.getQueue(me, false, isInfantry ? 'infantry' : 'vehicle').length > 1) continue;
      const open = units.filter(def => def.infantry === isInfantry && can(def.name, false)).sort((a, b) => b.cost - a.cost);
      if (open[0]) { give({ type: 'build', name: open[0].name }); orders++; }
    }
    const army = all(unitQuery).filter(eid => own(eid) && ctx.commands.isArmed(eid) && ctx.commands.goesWithArmy(eid));
    if (army.length < gather || step - wentAt < every) return;
    const from = army[0], foes = all(buildingQuery).concat(all(unitQuery)).filter(eid => ctx.diplomacy.isEnemy(me, Owner.playerId[eid]) && Owner.playerId[eid] < ctx.totalPlayers && Position.x[eid] >= 0);
    const [target] = foes.sort((a, b) => Math.hypot(Position.x[a] - Position.x[from], Position.z[a] - Position.z[from]) - Math.hypot(Position.x[b] - Position.x[from], Position.z[b] - Position.z[from]));
    if (target === undefined) return;
    wentAt = step;
    orders++;
    give({ type: 'attackMove', eids: army, x: Position.x[target], z: Position.z[target] });
  };
  const timer = setInterval(think, 700);
  window.ordersGiven = () => orders;
};
