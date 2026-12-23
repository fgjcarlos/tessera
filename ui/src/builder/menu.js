// What the builder's two menus share (the context menu and the toolbar's More menu), next to menu.css: the keys of
// role=menu, and where a submenu opens.

export const EDGE = 8; // px kept free around a menu
const ENTRY = ':scope > [role="menuitem"], :scope > [role="menuitemradio"]';
const entriesOf = (list) => [...list.querySelectorAll(ENTRY)];
export const focusAt = (list, i) => entriesOf(list).at(i)?.focus({ preventScroll: true });
/** A shortcut (aria-keyshortcuts) as it is written on screen. */
export const shown = (keys) => keys.replace('Control', 'Ctrl').replace('Delete', 'Del');

/** An action: a submenu opens beside its entry, on the other side when there is no room, inside the viewport. */
export function placeSub(node) {
  const { clientWidth: w, clientHeight: h } = document.documentElement;
  const a = node.previousElementSibling.getBoundingClientRect();
  const r = node.getBoundingClientRect();
  const left = a.right + r.width + EDGE > w ? a.left - r.width + 4 : a.right - 4;
  node.style.left = `${Math.max(EDGE, left)}px`;
  node.style.top = `${Math.max(EDGE, Math.min(a.top - 6, h - r.height - EDGE))}px`;
}

/**
 * A key pressed while the menu `root` is open: arrows, Home and End move, Enter and Space choose, Escape and ← go back.
 * `openSub(entry)`: open its submenu and focus it; `closeSub()`; `close()`: the whole menu, the focus back to its opener.
 */
export function menuKey(e, { root, openSub, closeSub, close }) {
  const k = e.key;
  const el = document.activeElement?.closest?.('[role="menuitem"], [role="menuitemradio"]');
  const list = (el ?? document.activeElement)?.closest?.('[role="menu"]') ?? root;
  if (!list) return;
  const inSub = list !== root;
  const n = entriesOf(list).length;
  const at = el ? entriesOf(list).indexOf(el) : -1;
  const sub = el?.hasAttribute('aria-haspopup') && el.getAttribute('aria-disabled') !== 'true';
  const back = () => {
    const parent = list.previousElementSibling; // the entry that opened this submenu
    closeSub();
    parent?.focus?.({ preventScroll: true });
  };
  if (k === 'ArrowDown') focusAt(list, (at + 1) % n);
  else if (k === 'ArrowUp') focusAt(list, at < 0 ? -1 : (at - 1 + n) % n);
  else if (k === 'Home') focusAt(list, 0);
  else if (k === 'End') focusAt(list, -1);
  else if (k === 'ArrowRight' && sub) openSub(el);
  else if (k === 'ArrowLeft' && inSub) back();
  else if ((k === 'Enter' || k === ' ') && el) sub ? openSub(el) : el.click();
  else if (k === 'Escape') inSub ? back() : close();
  else return;
  e.preventDefault();
}
