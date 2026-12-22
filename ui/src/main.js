import '@fontsource-variable/inter';
import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { connect } from './lib/store.svelte.js';
import { setLang } from './lib/i18n.js';
import { registerShell } from './lib/sw-register.js';

connect(import.meta.env.PROD ? import.meta.url : null); // the entry chunk: a different one in `init` means an upgrade (#235)
if (import.meta.env.PROD) registerShell(navigator, window.isSecureContext); // not the Vite dev server
// after the browser's language is here, so nothing flashes in English. Not a top-level `await`: it splits the entry chunk (+3.5 KB)
setLang().then(() => mount(App, { target: document.getElementById('app') }));
