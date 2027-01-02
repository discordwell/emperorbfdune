/** The Sardaukar: few, proud, hard to kill, and none of them goes home. */
import type { Sighting } from '../Sight';
import { afford, aimAt, bestHouse, has, pushOn, some } from './harkonnen';
import type { Staff, VentureKind } from './Venture';

/** Where his men come from, and his yard when it is allowed (`bestHouse`): the heart, not the edge */
const heart = ({ kind: { building, name, armed } }: Sighting): number => !building || armed ? 0 : /ConYard/.test(name) ? 6 : /Barracks|Camp|FleshVat|Palace/.test(name) ? 4 : /Factory|Starport|Hanger/.test(name) ? 2.5 : 0.1;

/** A handful of Sardaukar goes round his army for the heart of his base and fights there to the last man. */
export const blade: VentureKind = {
  name: 'blade', text: 'to the heart, to', from: 5.5, razes: true, size: [3, 8],
  wants: staff => bestHouse(staff, heart) ? staff.army.isStriking() ? 3 : 1.6 : 0,
  crew: (staff: Staff, times) => afford(staff, some([[has(staff, 'IMADVSardaukar') ? 'IMADVSardaukar' : 'IMSardaukar', 4.4 * times]]), 3),
  aim(staff) {
    const house = bestHouse(staff, heart);
    if (!house) return null;
    const [side] = staff.army.sidesOf(house).filter(({ front }) => front !== 'front');
    return { ...aimAt(house), ...(side && { way: [...staff.ways.to(side), { x: house.x, z: house.z }] }) };
  },
  lead: (staff, venture, step) => pushOn(staff, venture, step, { likes: heart, takes: 3, stays: 3.5, done: 'has had its blood' }),
};
