/** What a computer player decides, told to whoever listens: the diary and the tournament in tools/battle. */
export interface AINote {
  kind: 'opening' | 'build' | 'scout' | 'spotted' | 'attack' | 'raid' | 'retreat' | 'defend' | 'expand' | 'special' | 'venture';
  /** A plain sentence without its subject: "sends 8 units ...". */
  text: string;
  opening?: string;
  /** Which venture it is */
  act?: string;
  units?: number;
  /** From which side: front, left, right, rear. */
  front?: string;
}
