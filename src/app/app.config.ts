import { inject, provideAppInitializer, provideZoneChangeDetection } from '@angular/core';
import type { ApplicationConfig } from '@angular/core';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling } from '@angular/router';

import { CoachService, exposeCoachForTests } from '@core/coach/coach.service';
import { SettingsService } from '@core/settings/settings.service';
import { reloadWhenDataReplaced } from '@core/storage/data-replaced';

import { TileSpriteService } from '@shared/tiles/tile-sprite.service';

import { routes } from './app.routes';

/**
 * **[S02]** No HTTP client, no auth interceptor, no session bootstrap: there is no server
 * (`SPEC.md` A3). Everything the app keeps is in this browser.
 */
export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withInMemoryScrolling({ scrollPositionRestoration: 'top' }),
    ),
    provideAppInitializer(() => {
      // Constructing the settings service here is what puts the stored motion preference on the
      // page before first paint (and upgrades stored settings from an older schema, once).
      inject(SettingsService);
      // [S08, A30] An import or reset in another tab replaced everything this one holds in memory.
      reloadWhenDataReplaced(globalThis, () => globalThis.location.reload());
      // Start the tile sheet on its way at boot rather than when the board mounts: it is a separate
      // request, and the home screen is a head start. Not awaited — a board that renders before its
      // art is a board with tiles a moment later, and blocking the app on an image is worse.
      inject(TileSpriteService).install();
      // The e2e suite's way to the coach worker, in development builds only. It starts nothing:
      // the worker is created on the first call. `ngDevMode` rather than `isDevMode()`: an optimised
      // build defines it as `false`, so the hook is dropped from the bundle, not just switched off.
      if (typeof ngDevMode === 'undefined' || ngDevMode) exposeCoachForTests(inject(CoachService));
    }),
  ],
};
