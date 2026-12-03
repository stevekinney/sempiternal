import { mount } from 'svelte';
import App from './App.svelte';

// A clean consumer of the packed kit: it imports a page and builds. The packed-consumer check
// installs this from tarballs, outside the workspace.
mount(App, { target: document.getElementById('app')! });
