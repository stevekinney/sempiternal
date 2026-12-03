// After a Playwright run, nothing may be left listening: the live Temporal server's dedicated port
// and the two preview server ports must all refuse connections.
//
// Usage: node tooling/check-ui-ports-released.ts

import {
  liveApplicationPort,
  liveTemporalPort,
  portAccepts,
  stubApplicationPort,
} from './temporal-ui-live-state.ts';

const ports = {
  'Temporal (live profile)': liveTemporalPort(),
  'stub preview': stubApplicationPort,
  'live preview': liveApplicationPort,
};
let open = 0;
for (const [name, port] of Object.entries(ports)) {
  if (await portAccepts(port)) {
    console.error(`Port ${port} (${name}) still accepts connections.`);
    open += 1;
  }
}
if (open === 0)
  console.log(`Ports ${Object.values(ports).join(', ')} are released.`);
process.exit(open === 0 ? 0 : 1);
