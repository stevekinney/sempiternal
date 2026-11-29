import { mount } from 'svelte';
import { guardThemeTransitions, trackInputModality } from '@lostgradient/cinder';
import App from './app.svelte';

guardThemeTransitions();
trackInputModality();
mount(App, { target: document.getElementById('app')! });
