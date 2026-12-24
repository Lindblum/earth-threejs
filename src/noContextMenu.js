/**
 * Keeps the browser's context menu from coming up at the end of a right-drag begun on `canvas`, wherever the button's let
 * go: over a panel, or outside the window (Windows opens it on release, over what's there then). A right click begun
 * elsewhere (to paste into Search) still has it. Returns a function that undoes it.
 */
export function noContextMenu(canvas) {
  let ours = false; // (the last press was the right button's, on the canvas)
  const onDown = (e) => (ours = e.button === 2 && e.target === canvas);
  const onMenu = (e) => {
    if (ours || e.target === canvas) e.preventDefault();
  };
  window.addEventListener('mousedown', onDown, true);
  window.addEventListener('contextmenu', onMenu, true);
  return () => {
    window.removeEventListener('mousedown', onDown, true);
    window.removeEventListener('contextmenu', onMenu, true);
  };
}
