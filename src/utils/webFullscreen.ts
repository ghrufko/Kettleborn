import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';

/**
 * Browser Fullscreen API, guarded (Desktop Support milestone). Native
 * builds and browsers without the API report `supported: false`, and the
 * fullscreen control simply isn't rendered. Fullscreen is only ever
 * entered from an explicit click or the F shortcut — never automatically.
 */

type FullscreenDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type FullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

function getDocument(): FullscreenDocument | null {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return null;
  return document as FullscreenDocument;
}

export function isFullscreenSupported(): boolean {
  const doc = getDocument();
  if (!doc) return false;
  return !!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
}

function isFullscreenActive(): boolean {
  const doc = getDocument();
  if (!doc) return false;
  return !!(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export async function toggleFullscreen(): Promise<void> {
  const doc = getDocument();
  if (!doc || !isFullscreenSupported()) return;
  try {
    if (isFullscreenActive()) {
      if (doc.exitFullscreen) await doc.exitFullscreen();
      else await doc.webkitExitFullscreen?.();
    } else {
      const root = doc.documentElement as FullscreenElement;
      if (root.requestFullscreen) await root.requestFullscreen();
      else await root.webkitRequestFullscreen?.();
    }
  } catch {
    // Refused by the browser (e.g. not triggered by a user gesture, or a
    // permissions policy) — the page simply stays as it is.
  }
}

/** Tracks fullscreen state, including exits via Esc or the browser's own UI. */
export function useWebFullscreen(): { supported: boolean; active: boolean; toggle: () => void } {
  const [supported] = useState(isFullscreenSupported);
  const [active, setActive] = useState(isFullscreenActive);
  useEffect(() => {
    const doc = getDocument();
    if (!doc || !supported) return undefined;
    const onChange = () => setActive(isFullscreenActive());
    doc.addEventListener('fullscreenchange', onChange);
    doc.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      doc.removeEventListener('fullscreenchange', onChange);
      doc.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, [supported]);
  const toggle = useCallback(() => {
    toggleFullscreen().catch(() => undefined);
  }, []);
  return { supported, active, toggle };
}

/**
 * After a mouse click, the browser leaves keyboard focus on the clicked
 * button, so a later Space or Enter press would click it again — on Round
 * Complete that would silently advance a round. Workout controls call
 * this after acting so stray key presses can't repeat the action.
 */
export function releaseWebFocus(): void {
  const doc = getDocument();
  const active = doc?.activeElement as HTMLElement | null | undefined;
  if (active && active !== doc?.body && typeof active.blur === 'function') {
    active.blur();
  }
}

export function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.tagName !== 'string') return false;
  const tag = element.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || element.isContentEditable === true;
}
