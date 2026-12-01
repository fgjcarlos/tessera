// The dashboard settings dialog (#166): open or not, and its tab. The toolbar shows it; the Inspector's "Dashboard
// settings…" opens it too, so the state is shared. It keeps the last tab, so a reopened dialog is where you left it.
export const settings = $state({ open: false, tab: 'layout' });
export function openSettings(tab) {
  if (tab) settings.tab = tab;
  settings.open = true;
}
