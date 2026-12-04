/**
 * Colour that is data rather than decoration: the avatar tones of the concept, and the
 * tenant's brand roles written onto the page as CSS variables.
 */

export type Tone = 'blush' | 'butter' | 'lav' | 'mint' | 'lilac' | 'peach' | 'sky';

/** [background, ink] for each tone, exactly as the concept draws avatars and client badges. */
export const TONES: Record<Tone, readonly [string, string]> = {
  blush: ['#FCDDE4', '#A80F35'],
  butter: ['#FFF09A', '#5C4700'],
  lav: ['#E1E1FF', '#3636A0'],
  mint: ['#CFF3DD', '#0C6341'],
  lilac: ['#EADCF4', '#471E60'],
  peach: ['#FFDFC9', '#8C4010'],
  sky: ['#D5ECFA', '#0D5880'],
};

export const TONE_NAMES = Object.keys(TONES) as Tone[];

/** A steady tone for a name that has none of its own. */
export function toneFor(name: string): Tone {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return TONE_NAMES[h % TONE_NAMES.length]!;
}

export interface BrandColors {
  /** The one primary action on a screen, and anything late. */
  action: string;
  /** Text and strong buttons. */
  ink: string;
  /** Where you are: active navigation. */
  here: string;
  /** Today's focus and chart ink. */
  focus: string;
  /** Soft accent. */
  soft: string;
}

export const DEFAULT_BRAND: BrandColors = { action: '#E71C49', ink: '#261723', here: '#FAE100', focus: '#471E60', soft: '#A2A2FC' };

function rgbOf(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const rgb = rgbOf(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** White or the ink, whichever reads better on the colour. */
export function readableOn(color: string, ink: string = DEFAULT_BRAND.ink): string {
  return contrast(color, '#ffffff') >= contrast(color, ink) ? '#ffffff' : ink;
}

export function isHexColor(s: string): boolean {
  return rgbOf(s) != null;
}

/**
 * Writes a tenant's brand onto an element (the page by default). Every component reads
 * these variables, so the whole tool re-brands at once; passing an element re-brands only
 * that subtree, which is how a settings preview works. Colours that are not hex are ignored.
 */
export function applyBrand(brand: Partial<BrandColors> | null | undefined, el?: HTMLElement | null): void {
  const target = el ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!target) return;
  const b = { ...DEFAULT_BRAND, ...(brand ?? {}) };
  for (const k of Object.keys(DEFAULT_BRAND) as Array<keyof BrandColors>) if (!isHexColor(b[k])) b[k] = DEFAULT_BRAND[k];
  const set = (name: string, value: string) => target.style.setProperty(name, value);
  set('--brand-action', b.action);
  set('--brand-on-action', readableOn(b.action, b.ink));
  set('--brand-ink', b.ink);
  set('--brand-here', b.here);
  set('--brand-on-here', readableOn(b.here, b.ink));
  set('--brand-focus', b.focus);
  set('--brand-on-focus', readableOn(b.focus, b.ink));
  set('--brand-soft', b.soft);
}
