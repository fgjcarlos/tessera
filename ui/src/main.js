import '@fontsource-variable/inter';
import 'uplot/dist/uPlot.min.css';
import './app.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { connect } from './lib/store.svelte.js';

connect();
mount(App, { target: document.getElementById('app') });
