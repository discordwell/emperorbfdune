import { Body, Combat, Position, Rotation, hasComponent, type World } from '../core/ECS';
import { TILE_SIZE } from '../utils/MathUtils';
import { INFANTRY, OPEN, type Mover, type Navigation } from './Navigation';

/** Free ground between two units that stand side by side */
const GAP_MEN = 0.5;
const GAP_VEHICLES = 2.8;
/** From this reach on (world units) a gun stands behind the infantry. */
const LONG_REACH = 21;

export interface Place { eid: number; x: number; z: number; /** -1 to 1, from one flank of the group to the other */ lane: number; /** 0 in front, 2 behind */ rank: number; }

interface Member { eid: number; mover: Mover; land: number; radius: number; room: number; rank: number; ahead: number; aside: number; lane: number; }

const marks = { stamp: new Int32Array(0), now: 0 };

/**
 * A place for each unit of a group around a point: a block that faces the way they come, tanks in front, then
 * infantry, then what shoots far or not at all. Only on ground that is connected with the point.
 */
export function placesAround(
  world: World, nav: Navigation, eids: readonly number[], moverOf: (eid: number) => Mover, x: number, z: number,
): Place[] {
  let cx = 0, cz = 0;
  for (const eid of eids) { cx += Position.x[eid]; cz += Position.z[eid]; }
  cx /= eids.length;
  cz /= eids.length;
  let faceX = x - cx, faceZ = z - cz;
  const way = Math.hypot(faceX, faceZ);
  if (way > 3) { faceX /= way; faceZ /= way; } else { faceX = Math.sin(Rotation.y[eids[0]]); faceZ = Math.cos(Rotation.y[eids[0]]); }
  const members: Member[] = eids.map(eid => {
    const mover = moverOf(eid), radius = Body.radius[eid] || 1;
    const reach = hasComponent(world, Combat, eid) ? Combat.attackRange[eid] : 0;
    return {
      eid, mover, radius,
      land: nav.landOf(mover, nav.nearestOpen(mover, Position.x[eid], Position.z[eid])),
      room: 2 * radius + (mover === INFANTRY ? GAP_MEN : GAP_VEHICLES),
      rank: reach === 0 || reach >= LONG_REACH ? 2 : mover === INFANTRY ? 1 : 0,
      ahead: Position.x[eid] * faceX + Position.z[eid] * faceZ,
      aside: (Position.x[eid] - cx) * faceZ - (Position.z[eid] - cz) * faceX,
      lane: 0,
    };
  });
  const flank = Math.max(1, ...members.map(m => Math.abs(m.aside)));
  for (const m of members) m.lane = m.aside / flank;

  const places: Place[] = [];
  const parties = new Map<string, { members: Member[]; anchor: number }>();
  for (const member of members) {
    const key = `${member.mover},${member.land}`;
    let party = parties.get(key);
    if (!party) {
      const anchor = member.land < 0 ? -1 : nav.nearestOpen(member.mover, x, z, member.land, cx, cz);
      parties.set(key, party = { members: [], anchor });
    }
    if (party.anchor < 0) places.push({ eid: member.eid, x: Position.x[member.eid], z: Position.z[member.eid], lane: 0, rank: -1 });
    else party.members.push(member);
  }
  // Those who end up at about the same spot form one block.
  const blocks: { x: number; z: number; members: Member[]; anchors: Map<Mover, number> }[] = [];
  for (const { members: party, anchor } of parties.values()) {
    if (party.length === 0) continue;
    const exact = nav.tileAt(x, z) === anchor;
    const ax = exact ? x : nav.xOf(anchor), az = exact ? z : nav.zOf(anchor);
    const block = blocks.find(b => Math.hypot(b.x - ax, b.z - az) < 8 && !b.anchors.has(party[0].mover));
    if (block) { block.members.push(...party); block.anchors.set(party[0].mover, anchor); }
    else blocks.push({ x: ax, z: az, members: party, anchors: new Map([[party[0].mover, anchor]]) });
  }
  for (const block of blocks) fillBlock(nav, block, faceX, faceZ, places);
  return places;
}

function fillBlock(
  nav: Navigation, block: { x: number; z: number; members: Member[]; anchors: Map<Mover, number> },
  faceX: number, faceZ: number, places: Place[],
): void {
  const { members, x, z } = block;
  if (members.length === 1) { places.push({ eid: members[0].eid, x, z, lane: 0, rank: -1 }); return; }
  let area = 0;
  for (const m of members) area += m.room * m.room;
  const width = Math.sqrt(area) * 1.3;
  const near = new Map<Mover, Int32Array>();
  for (const [mover, anchor] of block.anchors) near.set(mover, connected(nav, mover, anchor, Math.ceil(width * 1.2 / TILE_SIZE) + 6));
  const fits = (m: Member, px: number, pz: number) => {
    const tile = nav.tileAt(px, pz);
    if (tile < 0 || near.get(m.mover)!.indexOf(tile) < 0) return false;
    return m.radius < 1.5 || nav.cellAt(m.mover, px, pz) > OPEN;
  };

  members.sort((a, b) => a.rank - b.rank || b.radius - a.radius || b.ahead - a.ahead || a.eid - b.eid);
  const rows: Member[][] = [];
  for (let i = 0; i < members.length;) {
    const row: Member[] = [];
    let used = 0;
    while (i < members.length && (row.length === 0 || used + members[i].room <= width) && (row.length === 0 || members[i].rank === row[0].rank)) {
      used += members[i].room;
      row.push(members[i++]);
    }
    rows.push(row);
  }
  // Barrels and tails stick out, so vehicles need a little more room before and behind them.
  const depths = rows.map(row => Math.max(...row.map(m => m.room + (m.mover === INFANTRY ? 0 : 0.6))));
  const taken: { x: number; z: number; radius: number }[] = [];
  const left: Member[] = [];
  let ahead = depths.reduce((a, b) => a + b, 0) / 2;
  rows.forEach((row, r) => {
    ahead -= depths[r] / 2;
    row.sort((a, b) => a.aside - b.aside || a.eid - b.eid);
    let aside = -row.reduce((sum, m) => sum + m.room, 0) / 2;
    for (const m of row) {
      aside += m.room / 2;
      const px = x + faceX * ahead + faceZ * aside, pz = z + faceZ * ahead - faceX * aside;
      if (fits(m, px, pz)) { places.push({ eid: m.eid, x: px, z: pz, lane: m.lane, rank: m.rank }); taken.push({ x: px, z: pz, radius: m.radius }); }
      else left.push(m);
      aside += m.room / 2;
    }
    ahead -= depths[r] / 2;
  });

  // The others take the free ground nearest to the point.
  left.sort((a, b) => b.radius - a.radius || a.eid - b.eid);
  let at = 0, radius = 0, mover = -1;
  for (const m of left) {
    const tiles = near.get(m.mover)!;
    if (m.radius !== radius || m.mover !== mover) { at = 0; radius = m.radius; mover = m.mover; }
    let found = false;
    for (; at < tiles.length && !found; at++) {
      const px = nav.xOf(tiles[at]), pz = nav.zOf(tiles[at]);
      if (m.radius >= 1.5 && nav.cellAt(m.mover, px, pz) <= OPEN) continue;
      if (taken.some(t => Math.hypot(t.x - px, t.z - pz) < t.radius + m.radius + 0.4)) continue;
      places.push({ eid: m.eid, x: px, z: pz, lane: m.lane, rank: m.rank });
      taken.push({ x: px, z: pz, radius: m.radius });
      found = true;
    }
    if (!found) places.push({ eid: m.eid, x, z, lane: m.lane, rank: m.rank });
  }
}

/** Tiles that can be reached from an anchor without leaving its surroundings, nearest first */
function connected(nav: Navigation, mover: Mover, anchor: number, reach: number): Int32Array {
  const w = nav.width, cells = nav.cells[mover];
  if (marks.stamp.length !== cells.length) { marks.stamp = new Int32Array(cells.length); marks.now = 0; }
  const now = ++marks.now, x0 = anchor % w, z0 = Math.floor(anchor / w), found: number[] = [anchor];
  marks.stamp[anchor] = now;
  for (let head = 0; head < found.length; head++) {
    const i = found[head], tx = i % w, tz = (i - tx) / w;
    for (let k = 0; k < 4; k++) {
      const nx = tx + (k === 0 ? 1 : k === 1 ? -1 : 0), nz = tz + (k === 2 ? 1 : k === 3 ? -1 : 0);
      if (nx < 0 || nz < 0 || nx >= w || nz >= nav.height || Math.abs(nx - x0) > reach || Math.abs(nz - z0) > reach) continue;
      const j = nz * w + nx;
      if (marks.stamp[j] === now || cells[j] < OPEN) continue;
      marks.stamp[j] = now;
      found.push(j);
    }
  }
  return Int32Array.from(found);
}
