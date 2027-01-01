/** The ground as weapons see it. */
export interface SpatialTerrain {
  height(x: number, z: number): number;
  isInfantryRock(x: number, z: number): boolean;
}
