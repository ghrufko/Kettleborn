/**
 * Responsive layout rules (Desktop Support milestone).
 *
 * Pure functions only — no React, no react-native — so the breakpoints
 * can be unit-tested and reasoned about without rendering anything.
 * `useResponsiveLayout` (useResponsiveLayout.ts, alongside) is the thin React wrapper screens use.
 *
 * Phones (320–430 px wide) are always 'phone': every rule below is
 * opt-in for wider windows, so the mobile layouts stay exactly as they
 * were. 'desktop' is a landscape window at least 1024 × 500 — the laptop
 * sizes this milestone targets are 1280×720, 1366×768, 1440×900 and
 * 1920×1080, and a maximised browser on a 1280×720 screen leaves only
 * about 580 px of page height once tabs, address bar and taskbar are
 * taken, which must still get the laptop layout. 'tablet' is the in-between (wide but not a landscape
 * desktop window): it only gets a centred, width-capped column.
 */

export type LayoutClass = 'phone' | 'tablet' | 'desktop';

export const WIDE_MIN_WIDTH = 768;
export const DESKTOP_MIN_WIDTH = 1024;
export const DESKTOP_MIN_HEIGHT = 500;

/**
 * Maximum content widths. A screen picks the one that suits its purpose:
 * reading (prose and settings lists), standard (single-column cards that
 * benefit from a little more room), wide (two-column screens), and hud
 * (the Active Hunt training display, which uses the most of a laptop).
 */
export const CONTENT_MAX_WIDTH = {
  reading: 760,
  standard: 960,
  wide: 1200,
  hud: 1600,
} as const;

export type ContentWidthKind = keyof typeof CONTENT_MAX_WIDTH;

export function getLayoutClass(width: number, height: number): LayoutClass {
  if (width >= DESKTOP_MIN_WIDTH && height >= DESKTOP_MIN_HEIGHT && width >= height) {
    return 'desktop';
  }
  if (width >= WIDE_MIN_WIDTH) {
    return 'tablet';
  }
  return 'phone';
}

/**
 * The width the content column should be capped at, or null for "no cap"
 * (phones keep their full-width layouts untouched).
 */
export function getContentMaxWidth(layout: LayoutClass, kind: ContentWidthKind): number | null {
  if (layout === 'phone') return null;
  if (layout === 'tablet') return Math.min(CONTENT_MAX_WIDTH[kind], CONTENT_MAX_WIDTH.reading);
  return CONTENT_MAX_WIDTH[kind];
}

/**
 * Active Hunt desktop sizing, derived from the window height (the scarce
 * dimension on a laptop: 720–1080 px, minus browser chrome). The timer is
 * the element read from across the room, so it gets the largest share;
 * everything is clamped so 1280×720 still fits without scrolling and
 * 1920×1080 doesn't turn into a poster.
 */
export interface ActiveHuntDesktopMetrics {
  /** Font size of the main timer digits. */
  timerDigitSize: number;
  /** Font size of a movement name in the current sequence. */
  movementNameSize: number;
  /** Font size of a movement's prescribed reps. */
  movementTargetSize: number;
  /** Minimum height of the primary action button (Round Complete / Continue). */
  primaryButtonHeight: number;
  /** Minimum height of the secondary buttons (Pause / Quit). */
  secondaryButtonHeight: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function getActiveHuntDesktopMetrics(width: number, height: number): ActiveHuntDesktopMetrics {
  const byHeight = height / 900;
  const byWidth = width / 1440;
  const scale = Math.min(byHeight, byWidth);
  return {
    timerDigitSize: Math.round(clamp(132 * scale, 72, 168)),
    movementNameSize: Math.round(clamp(30 * scale, 22, 36)),
    movementTargetSize: Math.round(clamp(28 * scale, 20, 34)),
    primaryButtonHeight: Math.round(clamp(84 * scale, 56, 96)),
    secondaryButtonHeight: Math.round(clamp(60 * scale, 48, 68)),
  };
}
