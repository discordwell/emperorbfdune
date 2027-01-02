import type { Guest } from './Manner';

/** The smaller houses, by the prefix of their units: each brings something that only it can do. */
export const GUESTS: Record<string, Guest> = {
  FR: { ventures: { ambush: 1.2, worm: 1.5 }, likes: { FRFremen: 1.3, FRADVFremen: 1.3 } },
  IM: { ventures: { blade: 1.5 }, likes: { IMSardaukar: 1.5, IMADVSardaukar: 1.5 } },
  IX: { ventures: { phantoms: 1.5, infiltrate: 1 }, likes: {} },
  TL: { ventures: { leeches: 1.3, contaminators: 1.3 }, likes: {}, apart: ['TLLeech', 'TLContaminator'] },
  GU: { ventures: { rift: 1.5 }, likes: {}, apart: ['GUNIABTank'] },
};
