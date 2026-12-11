export interface ColorPalette {
  id: string;
  name: string;
  bgTop: string;
  bgBottom: string;
  grid: string;
  surface: string;
  border: string;
  text: string;
  mutedText: string;
  accent: string;
  colors: readonly string[];
}

export const PALETTES: Record<string, ColorPalette> = {
  neonCyber: {
    id: 'neonCyber',
    name: 'Neon Cyber',
    bgTop: '#060714',
    bgBottom: '#100c28',
    grid: 'rgba(110, 140, 255, 0.08)',
    surface: 'rgba(255, 255, 255, 0.06)',
    border: 'rgba(255, 255, 255, 0.16)',
    text: '#f8fafc',
    mutedText: '#94a3b8',
    accent: '#00f5d4',
    colors: ['#00f5d4', '#ff2a85', '#fee440', '#00bbf9', '#9b5de5', '#fb5607', '#72efdd', '#ffbe0b'],
  },
  sunsetPop: {
    id: 'sunsetPop',
    name: 'Sunset Pop',
    bgTop: '#16091b',
    bgBottom: '#291026',
    grid: 'rgba(255, 160, 120, 0.08)',
    surface: 'rgba(255, 255, 255, 0.06)',
    border: 'rgba(255, 200, 170, 0.18)',
    text: '#fff7ed',
    mutedText: '#d6b4c8',
    accent: '#ffca3a',
    colors: ['#ff595e', '#ffca3a', '#8ac926', '#1982c4', '#ff924c', '#c77dff', '#ff4d6d', '#4cc9f0'],
  },
  auroraMint: {
    id: 'auroraMint',
    name: 'Aurora Mint',
    bgTop: '#041016',
    bgBottom: '#0a2229',
    grid: 'rgba(80, 230, 200, 0.08)',
    surface: 'rgba(200, 255, 245, 0.06)',
    border: 'rgba(130, 245, 220, 0.18)',
    text: '#ecfeff',
    mutedText: '#99c2c7',
    accent: '#2ec4b6',
    colors: ['#2ec4b6', '#ffbf69', '#3a86ff', '#ff9f1c', '#80ffdb', '#f72585', '#48bfe3', '#caffbf'],
  },
  candyland: {
    id: 'candyland',
    name: 'Candy Arcade',
    bgTop: '#150a1f',
    bgBottom: '#251238',
    grid: 'rgba(255, 150, 220, 0.08)',
    surface: 'rgba(255, 255, 255, 0.07)',
    border: 'rgba(255, 190, 235, 0.18)',
    text: '#fdf4ff',
    mutedText: '#d8b4fe',
    accent: '#ff70a6',
    colors: ['#ff70a6', '#70d6ff', '#ffd670', '#ff9770', '#e9ff70', '#c77dff', '#72efdd', '#ff5d8f'],
  },
  obsidianGold: {
    id: 'obsidianGold',
    name: 'Obsidian Gold',
    bgTop: '#09090b',
    bgBottom: '#181410',
    grid: 'rgba(243, 210, 122, 0.07)',
    surface: 'rgba(255, 248, 220, 0.05)',
    border: 'rgba(243, 210, 122, 0.22)',
    text: '#fafaf9',
    mutedText: '#a8a29e',
    accent: '#f3d27a',
    colors: ['#f3d27a', '#f8fafc', '#fbbf24', '#e5e7eb', '#d97706', '#fde68a', '#cbd5e1', '#f59e0b'],
  },
};

export function getPalette(id: string | undefined): ColorPalette {
  if (id && PALETTES[id]) {
    return PALETTES[id];
  }
  return PALETTES.neonCyber;
}

export const PALETTE_LIST: ColorPalette[] = Object.values(PALETTES);
