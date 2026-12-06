import '@fontsource-variable/inter';
import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { connect } from './lib/store.svelte.js';
import { registerShell } from './lib/sw-register.js';

connect(import.meta.env.PROD ? import.meta.url : null); // the entry chunk: a different one in `init` means an upgrade (#235)
if (import.meta.env.PROD) registerShell(navigator, window.isSecureContext); // not the Vite dev server
mount(App, { target: document.getElementById('app') });
