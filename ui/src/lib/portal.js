// Svelte action: move an element to <body>. For popovers, toasts and dialogs
// that must escape clipping (overflow) and stacking contexts (transforms,
// z-index islands in host pages like the docs).
export function portal(node) {
  document.body.appendChild(node);
  return { destroy: () => node.remove() };
}
