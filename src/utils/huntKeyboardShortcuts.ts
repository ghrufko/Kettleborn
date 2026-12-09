/**
 * Active Hunt keyboard shortcuts (Desktop Support milestone) — pure
 * resolution logic, no DOM access, so the safety rules are unit-tested.
 *
 * Deliberately small and hard to trigger by accident:
 *   P            Pause / Resume (reversible, never ends or advances anything)
 *   Shift+Enter  The primary action shown on screen: Round Complete /
 *                Complete Chain while working, Continue while resting,
 *                Skip during the get-ready countdown
 *   F            Toggle fullscreen (only when the browser supports it)
 *
 * Never handled: Quit / Abandon and Finish Hunt (no shortcut at all),
 * plain Enter or Space (those keep their normal meaning for whatever has
 * keyboard focus), auto-repeat from a held key, anything combined with
 * Ctrl / Cmd / Alt (browser and OS shortcuts stay untouched), keys typed
 * into a text field, and every key while a dialog is open.
 */

export type HuntSessionPhase = 'countdown' | 'round' | 'resting' | 'transition' | 'complete';

export type HuntShortcutAction = 'togglePause' | 'primary' | 'toggleFullscreen';

export interface HuntShortcutKey {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  repeat: boolean;
}

export interface HuntShortcutContext {
  phase: HuntSessionPhase;
  isPaused: boolean;
  /** A confirm dialog (e.g. Abandon Hunt?) is showing. */
  dialogOpen: boolean;
  /** The key went to a text input / editable element. */
  targetIsEditable: boolean;
  fullscreenSupported: boolean;
}

export function resolveHuntShortcut(event: HuntShortcutKey, context: HuntShortcutContext): HuntShortcutAction | null {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return null;
  if (context.dialogOpen || context.targetIsEditable) return null;
  if (context.phase === 'complete') return null;

  const key = event.key.toLowerCase();

  if (key === 'enter' && event.shiftKey) {
    // The primary button is disabled while paused and during the
    // automatic between-round transition, so the shortcut is too.
    if (context.isPaused) return null;
    if (context.phase === 'round' || context.phase === 'resting' || context.phase === 'countdown') return 'primary';
    return null;
  }

  if (event.shiftKey) return null;

  if (key === 'p') return 'togglePause';
  if (key === 'f') return context.fullscreenSupported ? 'toggleFullscreen' : null;
  return null;
}

/** Shown under the controls on desktop, so the shortcuts are discoverable. */
export const HUNT_SHORTCUT_HINTS: ReadonlyArray<{ keys: string; label: string; requiresFullscreen?: boolean }> = [
  { keys: 'Shift + Enter', label: 'Complete / Continue' },
  { keys: 'P', label: 'Pause' },
  { keys: 'F', label: 'Fullscreen', requiresFullscreen: true },
];
