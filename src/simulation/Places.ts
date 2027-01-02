import { Body, Combat, Position, Rotation, hasComponent, type World } from '../core/ECS';
import { TILE_SIZE } from '../utils/MathUtils';
import { INFANTRY, OPEN, type Mover, type Navigation } from './Navigation';

/** Free ground between two units that stand side by side */
const GAP_MEN = 0.5;
const GAP_VEHICLES = 2.8;
/** From this reach on (world units) a gun stands behind the infantry. */
const LONG_REACH = 21;

/** So many times the room that a group needs must be on the rock, or it stands on the sand beside it, too. */
const ROOMY = 2;

export interface Place { eid: number; x: number; z: number; /** -1 to 1, from one flank of the group to the other */ lane: number; /** 0 in front, 2 behind */ rank: number; }

interface Member { eid: number; mover: Mover; land: number; radius: number; room: number; rank: number; ahead: number; aside: number; lane: number; }

/** For each kind of mover the tiles that `connected` has found last: those with the number `now` */
const marks = { stamps: [new Int32Array(0), new Int32Array(0), new Int32Array(0)], now: 0 };

/** Who stands where already, in squares, so that only the neighbours are asked */
class Taken {
  private static readonly SIDE = 8;
  private squares = new Map<number, { x: number; z: number; radius: number }[]>();
  private widest = 0;

  add(x: number, z: number, radius: number): void {
    const key = this.key(Math.floor(x / Taken.SIDE), Math.floor(z / Taken.SIDE)), square = this.squares.get(key);
    if (square) square.push({ x, z, radius }); else this.squares.set(key, [{ x, z, radius }]);
    this.widest = Math.max(this.widest, radius);
  }

  isNear(x: number, z: number, radius: number): boolean {
    const reach = this.widest + radius + 0.4, { SIDE } = Taken;
    for (let j = Math.floor((z - reach) / SIDE); j <= Math.floor((z + reach) / SIDE); j++) {
      for (let i = Math.floor((x - reach) / SIDE); i <= Math.floor((x + reach) / SIDE); i++) {
        for (const t of this.squares.get(this.key(i, j)) ?? []) if (Math.hypot(t.x - x, t.z - z) < t.radius + radius + 0.4) return true;
      }
    }
    return false;
  }

  private key(i: number, j: number): number { return j * 4096 + i; }
}

/**
 * A place for each unit of a group around a point: a block that faces the way they come, tanks in front, then
 * infantry, then what shoots far or not at all. Only on ground that is connected with the point, and on rock when the point is on rock
 * and there is room: whoever is sent there is out of a worm's way.
 */
export function placesAround(
  world: World, nav: Navigation, eids: readonly number[], moverOf: (eid: number) => Mover, x: number, z: number,
  isSand: (tx: number, tz: number) => boolean = () => false,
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
  for (const block of blocks) fillBlock(nav, block, faceX, faceZ, isSand, places);
  return places;
}

function fillBlock(
  nav: Navigation, block: { x: number; z: number; members: Member[]; anchors: Map<Mover, number> },
  faceX: number, faceZ: number, isSand: (tx: number, tz: number) => boolean, places: Place[],
): void {
  const { members, x, z } = block;
  if (members.length === 1) { places.push({ eid: members[0].eid, x, z, lane: 0, rank: -1 }); return; }
  let area = 0;
  for (const m of members) area += m.room * m.room;
  const width = Math.sqrt(area) * 1.3;
  const onSand = (tile: number): boolean => isSand(tile % nav.width, Math.floor(tile / nav.width));
  const near = new Map<Mover, { tiles: Int32Array; mark: number; onRock: boolean }>();
  for (const [mover, anchor] of block.anchors) {
    const { tiles, mark } = connected(nav, mover, anchor, Math.ceil(width * 1.2 / TILE_SIZE) + 6);
    const rock = onSand(anchor) ? null : tiles.filter(tile => !onSand(tile)), onRock = rock !== null && rock.length * TILE_SIZE * TILE_SIZE > ROOMY * area;
    near.set(mover, { tiles: onRock ? rock : tiles, mark, onRock });
  }
  const fits = (m: Member, px: number, pz: number) => {
    const tile = nav.tileAt(px, pz);
    const { mark, onRock } = near.get(m.mover)!;
    if (tile < 0 || marks.stamps[m.mover][tile] !== mark || (onRock && onSand(tile))) return false;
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
  const taken = new Taken();
  const left: Member[] = [];
  let ahead = depths.reduce((a, b) => a + b, 0) / 2;
  rows.forEach((row, r) => {
    ahead -= depths[r] / 2;
    row.sort((a, b) => a.aside - b.aside || a.eid - b.eid);
    let aside = -row.reduce((sum, m) => sum + m.room, 0) / 2;
    for (const m of row) {
      aside += m.room / 2;
      const px = x + faceX * ahead + faceZ * aside, pz = z + faceZ * ahead - faceX * aside;
      if (fits(m, px, pz)) { places.push({ eid: m.eid, x: px, z: pz, lane: m.lane, rank: m.rank }); taken.add(px, pz, m.radius); }
      else left.push(m);
      aside += m.room / 2;
    }
    ahead -= depths[r] / 2;
  });

  // The others take the free ground nearest to the point.
  left.sort((a, b) => b.radius - a.radius || a.eid - b.eid);
  let at = 0, radius = 0, mover = -1;
  for (const m of left) {
    const { tiles } = near.get(m.mover)!;
    if (m.radius !== radius || m.mover !== mover) { at = 0; radius = m.radius; mover = m.mover; }
    let found = false;
    for (; at < tiles.length && !found; at++) {
      const px = nav.xOf(tiles[at]), pz = nav.zOf(tiles[at]);
      if (m.radius >= 1.5 && nav.cellAt(m.mover, px, pz) <= OPEN) continue;
      if (taken.isNear(px, pz, m.radius)) continue;
      places.push({ eid: m.eid, x: px, z: pz, lane: m.lane, rank: m.rank });
      taken.add(px, pz, m.radius);
      found = true;
    }
    if (!found) places.push({ eid: m.eid, x, z, lane: m.lane, rank: m.rank });
  }
}

/** Tiles that can be reached from an anchor without leaving its surroundings, nearest first */
function connected(nav: Navigation, mover: Mover, anchor: number, reach: number): { tiles: Int32Array; mark: number } {
  const w = nav.width, cells = nav.cells[mover], side = 2 * reach + 1, found = new Int32Array(Math.min(cells.length, side * side));
  if (marks.stamps[mover].length !== cells.length) marks.stamps[mover] = new Int32Array(cells.length);
  const stamp = marks.stamps[mover], now = ++marks.now, x0 = anchor % w, z0 = Math.floor(anchor / w);
  const left = Math.max(0, x0 - reach), right = Math.min(w - 1, x0 + reach), top = Math.max(0, z0 - reach), bottom = Math.min(nav.height - 1, z0 + reach);
  let count = 0;
  const visit = (tile: number): void => {
    if (stamp[tile] === now || cells[tile] < OPEN) return;
    stamp[tile] = now;
    found[count++] = tile;
  };
  stamp[anchor] = now;
  found[count++] = anchor;
  for (let head = 0; head < count; head++) {
    const i = found[head], tx = i % w, tz = (i - tx) / w;
    if (tx < right) visit(i + 1);
    if (tx > left) visit(i - 1);
    if (tz < bottom) visit(i + w);
    if (tz > top) visit(i - w);
  }
  return { tiles: found.subarray(0, count), mark: now };
}
