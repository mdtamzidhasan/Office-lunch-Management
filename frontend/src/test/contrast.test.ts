import { describe, expect, it } from 'vitest';

/** WCAG 2.x relative luminance / contrast ratio. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Colour of `fg` painted at `alpha` over `bg` (what the frosted-glass panel really looks like). */
function over(fg: string, bg: string, alpha: number): string {
  const mix = (i: number) =>
    Math.round(parseInt(fg.slice(i, i + 2), 16) * alpha + parseInt(bg.slice(i, i + 2), 16) * (1 - alpha))
      .toString(16)
      .padStart(2, '0');
  return `#${mix(1)}${mix(3)}${mix(5)}`;
}

// Midnight Fern (owner palette) + status colours, as defined in src/index.css.
const c = {
  f950: '#0a1412', f900: '#17322e', f700: '#27524b', f500: '#4d7b73', f300: '#8fb8ae', f100: '#dcebe6',
  white: '#ffffff', page: '#f6faf8',
  sun100: '#fdecc8', sun500: '#d9962b', sun800: '#6b4300',
  danger: '#b42318', danger50: '#fef3f2', warn: '#7a4a00', warn50: '#fff6db', neutral: '#374151', neutral100: '#f3f4f6',
};

describe('WCAG 2.2 AA contrast of every colour pair the UI uses', () => {
  // [description, foreground, background, minimum ratio]. 4.5 = normal text, 3 = large text / UI components.
  const pairs: [string, string, string, number][] = [
    ['body text on page background', c.f950, c.page, 4.5],
    ['body text on white card', c.f950, c.white, 4.5],
    ['body text on fern-100', c.f950, c.f100, 4.5],
    ['primary button label', c.white, c.f700, 4.5],
    ['primary button hover label', c.white, c.f900, 4.5],
    ['disabled/busy button label', c.white, c.neutral, 4.5],
    ['danger button label', c.white, c.danger, 4.5],
    ['header text on fern-900', c.f100, c.f900, 4.5],
    ['brand (white) on fern-900', c.white, c.f900, 4.5],
    ['active navigation label', c.f100, c.f700, 4.5],
    ['pending-count pill', c.f950, c.f100, 4.5],
    ['links and hints (fern-700) on white', c.f700, c.white, 4.5],
    ['links and hints (fern-700) on page background', c.f700, c.page, 4.5],
    ['secondary button label (fern-900 on white)', c.f900, c.white, 4.5],
    ['secondary button hover (fern-900 on fern-100)', c.f900, c.f100, 4.5],
    ['success alert / active badge', c.f900, c.f100, 4.5],
    ['error text and alert', c.danger, c.danger50, 4.5],
    ['error text on white', c.danger, c.white, 4.5],
    ['warning alert / pending badge', c.warn, c.warn50, 4.5],
    ['deactivated badge', c.neutral, c.neutral100, 4.5],
    // non-text: borders, icons and the focus ring must reach 3:1 against what they sit on
    ['input border (fern-500) on white', c.f500, c.white, 3],
    ['focus ring (fern-700) on page', c.f700, c.page, 3],
    ['focus ring (fern-700) on white', c.f700, c.white, 3],
    ['focus ring (fern-700) on fern-100', c.f700, c.f100, 3],
    ['focus ring on dark header (fern-300 on fern-900)', c.f300, c.f900, 3],
    ['invalid-field border (danger) on white', c.danger, c.white, 3],
    // sidebar: green column (fern-700) with a white "current page" tab
    ['sidebar: link text (fern-100 on fern-700)', c.f100, c.f700, 4.5],
    ['sidebar: current tab text (fern-900 on white)', c.f900, c.white, 4.5],
    ['sidebar: brand and white text on the green', c.white, c.f700, 4.5],
    ['sidebar: count badge (fern-950 on fern-100)', c.f950, c.f100, 4.5],
    ['sidebar: avatar initials (fern-900 on fern-100)', c.f900, c.f100, 4.5],
    ['sidebar: focus ring on the green (white on fern-700)', c.white, c.f700, 3],
    ['sidebar: focus ring inside the white tab (fern-900 on white)', c.f900, c.white, 3],
    ['sidebar: divider line (fern-500 on fern-700) is decoration only', c.f500, c.f700, 1],
    // lunch calendar and sheet cells
    ['calendar: selected day label (white on fern-700)', c.white, c.f700, 4.5],
    ['calendar: locked day label (fern-900 on fern-100)', c.f900, c.f100, 4.5],
    ['calendar: past/weekend day label (neutral-700 on neutral-100)', c.neutral, c.neutral100, 4.5],
    ['calendar: closed-ahead day label (neutral-700 on white)', c.neutral, c.white, 4.5],
    ['calendar: picked-day ring (fern-950 on white)', c.f950, c.white, 3],
    ['calendar: today badge (white on fern-950)', c.white, c.f950, 4.5],
    ['sheet: selected tick (fern-900 on white)', c.f900, c.white, 4.5],
    ['sheet: weekend header (neutral-700 on neutral-100)', c.neutral, c.neutral100, 4.5],
    ['sheet: day header (fern-950 on fern-100)', c.f950, c.f100, 4.5],

    // sidebar gradient: lightest spot (top-left glow over the lighter top colour) and darkest end
    ['sidebar gradient: menu text on the lightest spot (fern-100 on top colour + 6% white glow)', c.f100, over(c.white, '#2c5c54', 0.06), 4.5],
    ['sidebar gradient: menu text on the top colour', c.f100, '#2c5c54', 4.5],
    ['sidebar gradient: menu text on the bottom colour', c.f100, '#1f4540', 4.5],
    ['sidebar gradient: white text on the lightest spot', c.white, over(c.white, '#2c5c54', 0.06), 4.5],
    ['sidebar gradient: focus ring (white) on the lightest spot', c.white, over(c.white, '#2c5c54', 0.06), 3],

    // sidebar: hover tint (white 6%) stacked on the lightest spot, and the line-art (white 10%) over the bottom colour
    ['sidebar hover: menu text on the lightest spot plus the hover tint', c.f100, over(c.white, over(c.white, '#2c5c54', 0.06), 0.06), 4.5],
    ['sidebar hover: focus ring (white) on the lightest spot plus the hover tint', c.white, over(c.white, over(c.white, '#2c5c54', 0.06), 0.06), 3],
    ['sidebar art: menu text over a line-art stroke at the bottom', c.f100, over(c.white, '#1f4540', 0.1), 4.5],
    ['sidebar art: menu text over a stroke plus hover tint', c.f100, over(c.white, over(c.white, '#1f4540', 0.1), 0.06), 4.5],

    // cards: the warm accent (sun) and the info panels
    ['card-sun: body text on the amber end of the gradient', c.f950, c.sun100, 4.5],
    ['card-sun: links and small text (fern-700) on amber', c.f700, c.sun100, 4.5],
    ['card-sun: icon chip (sun-800 on sun-100)', c.sun800, c.sun100, 4.5],
    ['card-fern: links and small text (fern-700) on fern-100 (the gradient is never darker)', c.f700, c.f100, 4.5],
    ['info panel: text on fern-100', c.f950, c.f100, 4.5],
    ['info button open: white on fern-900', c.white, c.f900, 4.5],
    ['info button closed: fern-900 on white', c.f900, c.white, 4.5],
    ['info button border (fern-500) on white', c.f500, c.white, 3],
    ['card top edge (sun-500) is decoration only, the card has a title and icon', c.sun500, c.white, 1],
  ];

  it.each(pairs)('%s', (_name, fg, bg, min) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(min);
  });

  // Mobile: the form sits on a white panel at 90% opacity over the leaves. Worst case = the darkest leaf colour.
  describe('frosted-glass panel on mobile (white at 90% over the darkest foliage)', () => {
    const glass = over(c.white, c.f950, 0.9);
    it.each([
      ['body text', c.f950, 4.5],
      ['links and brand label (fern-700)', c.f700, 4.5],
      ['field hints (fern-700)', c.f700, 4.5],
      ['error text', c.danger, 4.5],
      ['password eye icon', c.f700, 3],
    ] as const)('%s', (_n, fg, min) => {
      expect(ratio(fg, glass)).toBeGreaterThanOrEqual(min);
    });
    it('is still readable if backdrop blur is unsupported (panel stays 90% white)', () => {
      expect(glass).not.toBe(c.white);
      expect(ratio(c.f950, glass)).toBeGreaterThan(10);
    });
  });

  it('documents why fern-500 is never used for small text on light surfaces', () => {
    expect(ratio(c.f500, c.f100)).toBeLessThan(4.5);
  });
});
