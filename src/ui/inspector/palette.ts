// Curated 3D paint palette: tactile clay and designer colours (sRGB hex).

export interface PaletteSwatch {
  readonly id: string;
  readonly label: string;
  readonly hex: string;
}

export const PAINT_PALETTE: readonly PaletteSwatch[] = [
  { id: 'terracotta', label: 'Terracotta', hex: '#C86738' },
  { id: 'sand', label: 'Warm Sand', hex: '#D9B382' },
  { id: 'sage', label: 'Sage', hex: '#8FA98A' },
  { id: 'sky-clay', label: 'Sky Clay', hex: '#3D6B82' },
  { id: 'ochre', label: 'Ochre', hex: '#C9922E' },
  { id: 'coral', label: 'Coral', hex: '#E4705F' },
  { id: 'charcoal', label: 'Charcoal', hex: '#3A3A3F' },
  { id: 'chalk', label: 'Chalk', hex: '#F2EDE3' },
  { id: 'plum', label: 'Plum', hex: '#7A3F66' },
  { id: 'mint', label: 'Mint', hex: '#9FD4B8' },
];
