// The on-screen keyboard: how much of the page it covers, as --kb and --vt on <html> (class "kb" while it is open). Styles do the rest.
// Browsers either shrink the visual viewport, shrink the whole page, or do neither. Full screen on Android can be the third kind;
// there the VirtualKeyboard API is asked instead.

export interface KeyboardView {
  inner: number;                    // page height now
  rest: number;                     // page height with the keyboard closed
  top: number; height: number;      // what is visible of the page (visualViewport)
  scale: number;                    // pinch zoom
  key: number;                      // height the VirtualKeyboard API reports
}
/** Pixels at the bottom of the page under the keyboard. The sources describe the same keyboard, so the larger one counts, never the sum. */
export function covered(v: KeyboardView): number {
  const seen = v.scale > 1.01 ? 0 : v.inner - v.top - v.height;
  const reported = v.key - Math.max(0, v.rest - v.inner);     // the part the page has not already made room for
  const kb = Math.round(Math.max(seen, reported));
  return kb > 80 ? kb : 0;                                    // less is a browser bar, not a keyboard
}

const TYPED = 'textarea,input:not([type=range],[type=checkbox],[type=radio],[type=file],[type=date])';
const typingIn = () => { const a = document.activeElement; return a instanceof HTMLElement && a.matches(TYPED) ? a : null; };

export function watchKeyboard() {
  const root = document.documentElement, vv = window.visualViewport, vk = (navigator as any).virtualKeyboard;
  const full = matchMedia('(display-mode: fullscreen)');
  let rest = innerHeight, width = innerWidth, last = '';
  // a search field goes to the top, so its results show above the keyboard
  const reveal = () => { const a = typingIn(); a?.scrollIntoView({ block: a.matches('[type=search]') ? 'start' : 'nearest' }); };
  const update = () => {
    const key: number = vk?.boundingRect.height ?? 0;
    if (!typingIn() || innerWidth !== width || innerHeight > rest) { rest = innerHeight; width = innerWidth; }
    const kb = covered({ inner: innerHeight, rest, top: vv?.offsetTop ?? 0, height: vv?.height ?? innerHeight, scale: vv?.scale ?? 1, key });
    const open = kb > 0 || (!!typingIn() && rest - innerHeight > 80), top = kb ? Math.round(vv?.offsetTop ?? 0) : 0;
    const now = [kb, top, open].join();
    if (now === last) return;
    last = now;
    root.style.setProperty('--kb', `${kb}px`);
    root.style.setProperty('--vt', `${top}px`);
    root.classList.toggle('kb', open);
    if (open) reveal();
  };
  // Only in full screen: elsewhere the visual viewport is right, and the browser scrolls to the field by itself.
  const mode = () => { if (vk) vk.overlaysContent = full.matches; update(); };
  full.addEventListener('change', mode);
  vk?.addEventListener('geometrychange', update);
  vv?.addEventListener('resize', update);
  vv?.addEventListener('scroll', update);
  addEventListener('resize', update);
  document.addEventListener('focusin', () => requestAnimationFrame(() => { update(); if (root.classList.contains('kb')) reveal(); }));
  document.addEventListener('focusout', () => requestAnimationFrame(update));
  mode();
}
