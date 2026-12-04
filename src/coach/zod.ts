import { z } from 'zod';

/**
 * zod, configured for the app's content security policy (`SPEC.md` §9; TASKS M5.8). Import `z`
 * from here, never from `'zod'` directly.
 *
 * Out of the box zod 4 probes for `new Function("")` the first time it parses, to decide whether
 * it may compile a faster validator. Under `script-src 'self'` that probe is blocked: zod copes,
 * but the browser reports a CSP violation every time. *Jitless* skips the probe and the compiled
 * path. The schemas here are a few fields each, so the speed is not missed.
 */
z.config({ jitless: true });

export { z };
