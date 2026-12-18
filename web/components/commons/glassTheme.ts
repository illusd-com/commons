export type GlassMode = 'ultra' | 'balanced' | 'save';
export type SpaceMode = 'daily' | 'community';

const TONES = ['#8C7B6A', '#6F7F86', '#7E8770', '#8A7686', '#9A8068', '#6C7A8C', '#8B7A70'];

export function toneOf(name: string) {
  let n = 0;
  for (const ch of name) n = (n + ch.charCodeAt(0)) % TONES.length;
  return TONES[n] || TONES[0];
}

export function readGlass(): GlassMode {
  try {
    const value = localStorage.getItem('commons-glass');
    if (value === 'ultra' || value === 'save') return value;
  } catch { /* private mode */ }
  return 'balanced';
}

export function applyGlass(mode: GlassMode) {
  localStorage.setItem('commons-glass', mode);
  document.documentElement.dataset.glass = mode;
}

export function readSpace(): SpaceMode {
  try {
    if (localStorage.getItem('commons-space') === 'community') return 'community';
  } catch { /* private mode */ }
  return 'daily';
}

export function applySpace(mode: SpaceMode) {
  localStorage.setItem('commons-space', mode);
  document.documentElement.dataset.space = mode;
}

export function setAmbient(name: string) {
  document.documentElement.style.setProperty('--ambient', toneOf(name || 'Commons'));
}
