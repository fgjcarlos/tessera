// "Add widget…" (context menu): asks the Components palette to open and focus its search.
export const paletteRequest = $state({ n: 0 });
export const requestPalette = () => paletteRequest.n++;
