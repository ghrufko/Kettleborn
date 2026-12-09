import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Desktop Support milestone — breakpoints, Active Hunt desktop sizing and
 * the keyboard-shortcut safety rules. Pure modules only.
 */
const { getLayoutClass, getContentMaxWidth, getActiveHuntDesktopMetrics, CONTENT_MAX_WIDTH } = await import(
  new URL('../responsiveLayout.ts', import.meta.url).href
);
const { resolveHuntShortcut } = await import(new URL('../huntKeyboardShortcuts.ts', import.meta.url).href);

const PHONES: Array<[number, number]> = [[320, 568], [360, 740], [390, 844], [430, 932]];
const LAPTOPS: Array<[number, number]> = [[1280, 720], [1366, 768], [1440, 900], [1920, 1080]];

test('phone widths stay phone layouts, with no width cap', () => {
  for (const [w, h] of PHONES) {
    assert.equal(getLayoutClass(w, h), 'phone', `${w}×${h}`);
    assert.equal(getContentMaxWidth('phone', 'wide'), null);
  }
});

test('the target laptop viewports are desktop layouts', () => {
  for (const [w, h] of LAPTOPS) {
    assert.equal(getLayoutClass(w, h), 'desktop', `${w}×${h}`);
  }
});

test('a maximised browser on a 1280×720 screen (about 580 px tall) is still desktop', () => {
  assert.equal(getLayoutClass(1280, 585), 'desktop');
});

test('wide portrait windows and small landscape windows get the capped column, not the desktop layout', () => {
  assert.equal(getLayoutClass(1024, 1366), 'tablet');
  assert.equal(getLayoutClass(900, 600), 'tablet');
  assert.equal(getLayoutClass(1280, 480), 'tablet');
});

test('content caps: tablets never exceed the reading width, desktop uses the kind requested', () => {
  assert.equal(getContentMaxWidth('tablet', 'hud'), CONTENT_MAX_WIDTH.reading);
  assert.equal(getContentMaxWidth('desktop', 'wide'), CONTENT_MAX_WIDTH.wide);
  assert.equal(getContentMaxWidth('desktop', 'reading'), CONTENT_MAX_WIDTH.reading);
});

test('Active Hunt desktop sizes grow with the window and stay within their bounds', () => {
  const small = getActiveHuntDesktopMetrics(1280, 585);
  const mid = getActiveHuntDesktopMetrics(1440, 900);
  const large = getActiveHuntDesktopMetrics(1920, 1080);
  assert.ok(small.timerDigitSize >= 72 && small.timerDigitSize <= mid.timerDigitSize);
  assert.ok(mid.timerDigitSize <= large.timerDigitSize && large.timerDigitSize <= 168);
  for (const metrics of [small, mid, large]) {
    // Controls stay comfortably clickable / touchable at every size.
    assert.ok(metrics.primaryButtonHeight >= 56);
    assert.ok(metrics.secondaryButtonHeight >= 48);
    assert.ok(metrics.movementNameSize >= 22);
  }
});

const key = (k: string, extra: Partial<{ shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; repeat: boolean }> = {}) => ({
  key: k,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  repeat: false,
  ...extra,
});
const ctx = (extra: Partial<{ phase: string; isPaused: boolean; dialogOpen: boolean; targetIsEditable: boolean; fullscreenSupported: boolean }> = {}) => ({
  phase: 'round',
  isPaused: false,
  dialogOpen: false,
  targetIsEditable: false,
  fullscreenSupported: true,
  ...extra,
});

test('Shift+Enter runs the on-screen primary action while working, resting or counting down', () => {
  for (const phase of ['round', 'resting', 'countdown']) {
    assert.equal(resolveHuntShortcut(key('Enter', { shiftKey: true }), ctx({ phase })), 'primary', phase);
  }
});

test('plain Enter and Space never trigger a workout action', () => {
  assert.equal(resolveHuntShortcut(key('Enter'), ctx()), null);
  assert.equal(resolveHuntShortcut(key(' '), ctx()), null);
  assert.equal(resolveHuntShortcut(key(' ', { shiftKey: true }), ctx()), null);
});

test('no shortcut while paused (primary), during the transition, or once the hunt is complete', () => {
  assert.equal(resolveHuntShortcut(key('Enter', { shiftKey: true }), ctx({ isPaused: true })), null);
  assert.equal(resolveHuntShortcut(key('Enter', { shiftKey: true }), ctx({ phase: 'transition' })), null);
  assert.equal(resolveHuntShortcut(key('Enter', { shiftKey: true }), ctx({ phase: 'complete' })), null);
  assert.equal(resolveHuntShortcut(key('p'), ctx({ phase: 'complete' })), null);
});

test('held keys, browser/OS chords, text fields and open dialogs are ignored', () => {
  assert.equal(resolveHuntShortcut(key('Enter', { shiftKey: true, repeat: true }), ctx()), null);
  assert.equal(resolveHuntShortcut(key('p', { ctrlKey: true }), ctx()), null);
  assert.equal(resolveHuntShortcut(key('p', { metaKey: true }), ctx()), null);
  assert.equal(resolveHuntShortcut(key('f', { altKey: true }), ctx()), null);
  assert.equal(resolveHuntShortcut(key('Enter', { shiftKey: true, ctrlKey: true }), ctx()), null);
  assert.equal(resolveHuntShortcut(key('p'), ctx({ targetIsEditable: true })), null);
  assert.equal(resolveHuntShortcut(key('Enter', { shiftKey: true }), ctx({ dialogOpen: true })), null);
});

test('P toggles pause (also to resume), F toggles fullscreen only where supported', () => {
  assert.equal(resolveHuntShortcut(key('p'), ctx()), 'togglePause');
  assert.equal(resolveHuntShortcut(key('P'), ctx({ isPaused: true })), 'togglePause');
  assert.equal(resolveHuntShortcut(key('P', { shiftKey: true }), ctx()), null);
  assert.equal(resolveHuntShortcut(key('f'), ctx()), 'toggleFullscreen');
  assert.equal(resolveHuntShortcut(key('f'), ctx({ fullscreenSupported: false })), null);
});

test('Quit, Finish and Escape have no shortcut', () => {
  for (const k of ['Escape', 'q', 'Q', 'Backspace', 'Delete']) {
    assert.equal(resolveHuntShortcut(key(k), ctx()), null, k);
  }
});
