// The place in the menu kept (threejs-ui README, Panels): the control lit gone as the menu's drawn again (a choice picked,
// its dropdown closing with it; a setting hidden) or disabled, the one lit is what it was in (the dropdown's button, the
// group's), else the nearest above it. Copied into src/ unchanged. Two ways, by how the app keeps what's lit:
//   - the page's own focus: useKeepPlace;
//   - an id, looked up in a list of the menu's controls: placeIn and trailOf.
import { useEffect, useLayoutEffect, useRef } from 'react';

/**
 * For an app stepping by the page's focus. `ref`: the panels' element; `open`: whether the menu is; `controls`: the
 * selector of what can be stepped to, each with a `data-id` (so that it's found again where the panels are drawn anew,
 * as for 3D: SBS). Call it where the panels are drawn, so it runs each time they are.
 */
export function useKeepPlace(ref, open, controls) {
  const place = useRef(null); // { el, trail: it, what it's in, then the controls above it; visible: lit, not just clicked }
  useEffect(() => {
    const onFocus = (e) => {
      const el = e.target;
      const stack = el.closest?.('.hud-stack');
      if (!stack) return void (place.current = null);
      const trail = [];
      for (let c = el; c; c = c.closest('.menu-group, .menu-options')?.previousElementSibling) {
        const control = c.matches(controls) ? c : c.querySelector('input, button'); // (a label's)
        if (control) trail.push(control);
      }
      const list = [...stack.querySelectorAll(controls)];
      place.current = { el, trail: [...trail, ...list.slice(0, Math.max(0, list.indexOf(el))).reverse()], visible: el.matches(':focus-visible') };
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, [controls]);
  useLayoutEffect(() => {
    const was = place.current;
    if (!open || !was || (was.el.isConnected && !was.el.disabled)) return;
    if (document.activeElement !== document.body && document.activeElement !== was.el) return; // (gone elsewhere since)
    const list = [...(ref.current?.querySelectorAll(controls) ?? [])].filter((c) => !c.disabled && !c.closest('.menu-sizer'));
    const now = (c) => (list.includes(c) ? c : c.dataset.id && list.find((x) => x.dataset.id === c.dataset.id));
    const next = was.trail.map(now).find(Boolean) ?? list[0];
    next?.focus({ focusVisible: was.visible });
    next?.scrollIntoView({ block: 'nearest' });
  });
}

/** Where `id` is in `list` ([{ id, … }]), or, gone from it, the first of its `trail` (trailOf, as it last was) still there; else 0, the panel's button. */
export function placeIn(list, id, trail = []) {
  if (id == null) return 0;
  for (const x of [id, ...trail]) {
    const i = list.findIndex((f) => f.id === x);
    if (i >= 0) return i;
  }
  return 0;
}

/** What to fall back to from `list[i]` ([{ id, parent }]): what it's in, then the controls above it, the nearest first. Keep it with the id, each time that's set. */
export function trailOf(list, i) {
  const above = list.slice(0, Math.max(0, i)).reverse().map((f) => f.id);
  return list[i]?.parent != null ? [list[i].parent, ...above] : above;
}
