// The Temporal bearer for the gateway call in progress, when the app signs people in through OIDC.
// The gateway runs each call inside `callBearer.run(token, …)`, and the operator factory reads it
// there, so a token reaches exactly the Temporal calls made for the session it belongs to.

import { AsyncLocalStorage } from 'node:async_hooks';

export const callBearer = new AsyncLocalStorage<string>();
