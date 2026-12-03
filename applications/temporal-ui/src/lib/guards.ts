import {
  guardThemeTransitions,
  trackInputModality,
} from '@lostgradient/cinder';

/** Cinder's two browser guards, called once from the root layout's `onMount`. */
export function installCinderGuards(): void {
  guardThemeTransitions();
  trackInputModality();
}
