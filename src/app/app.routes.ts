import type { Routes } from '@angular/router';

/**
 * The trainer's routes (`SPEC.md` §5.2, `TASKS.md` M0.17).
 *
 * Route-level lazy loading throughout. Every screen the spec names has its route from S02; the ones
 * built in later milestones are placeholders that say so. Nothing is guarded: there are no
 * accounts (`SPEC.md` A3), so every screen is open to whoever has the tab.
 *
 * Unknown paths render a not-found page (AC-N1) instead of redirecting home — a silent redirect
 * turned a mistyped link into a different page with no explanation (audit card UX-10).
 */
const placeholder = () =>
  import('@features/placeholder/placeholder.component').then((m) => m.PlaceholderComponent);

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Mahjong Trainer',
    loadComponent: () => import('@features/home/home.component').then((m) => m.HomeComponent),
  },
  {
    path: 'play',
    title: 'Play · Mahjong Trainer',
    loadComponent: () => import('@features/game/game.component').then((m) => m.GameComponent),
  },
  {
    // M4.1: length, bots, coach mode and Fast bots, then `/play?new=1&…`.
    path: 'play/new',
    title: 'New game · Mahjong Trainer',
    loadComponent: () =>
      import('@features/game/setup/game-setup.component').then((m) => m.GameSetupComponent),
  },
  {
    path: 'drills',
    title: 'Drills · Mahjong Trainer',
    loadComponent: () =>
      import('@features/drills/drill-setup.component').then((m) => m.DrillSetupComponent),
  },
  {
    // The session's whole definition is its query (`drills/session-spec.ts`), so a reload, a back
    // navigation or a shared link lands on the same problems (AC-D3).
    path: 'drills/play',
    title: 'Drill · Mahjong Trainer',
    loadComponent: () =>
      import('@features/drills/drill-session.component').then((m) => m.DrillSessionComponent),
  },
  {
    // M4.7: the id is the component's input (`withComponentInputBinding`).
    path: 'review/:id',
    title: 'Review · Mahjong Trainer',
    loadComponent: () => import('@features/review/review.component').then((m) => m.ReviewComponent),
  },
  {
    path: 'games',
    title: 'Games · Mahjong Trainer',
    loadComponent: () => import('@features/games/games.component').then((m) => m.GamesComponent),
  },
  {
    // M5.7: What next (rule-based, or Claude's study summary). M6.1 adds the rest of the screen.
    path: 'progress',
    title: 'Progress · Mahjong Trainer',
    loadComponent: () =>
      import('@features/progress/progress.component').then((m) => m.ProgressComponent),
  },
  {
    path: 'settings',
    title: 'Settings · Mahjong Trainer',
    loadComponent: () =>
      import('@features/settings/settings.component').then((m) => m.SettingsComponent),
  },
  {
    path: 'privacy',
    title: 'Privacy · Mahjong Trainer',
    loadComponent: placeholder,
    data: {
      title: 'Privacy',
      blurb:
        'Everything you do here is stored in this browser. There are no accounts, no analytics and no cookies. Only if you add your own Claude key does anything leave it: what you ask Claude about (the position, your choice, the verdict, your question, or your practice numbers for a study plan) goes to Anthropic with that key.',
      milestone: 'M6',
    },
  },
  // Development builds only: dark Mochi's coach pieces before any screen uses them (TASKS D.7,
  // D.10, D.11). `ngDevMode` is `false` in an optimised build, so the route and its chunk are
  // dropped, the same way the coach worker's test hook is (`app.config.ts`).
  ...(typeof ngDevMode === 'undefined' || ngDevMode
    ? [
        {
          path: 'dev/mochi',
          title: 'Mochi (dev) · Mahjong Trainer',
          loadComponent: () =>
            import('@features/dev/mochi-showcase.component').then((m) => m.MochiShowcaseComponent),
        },
      ]
    : []),
  {
    path: '**',
    title: 'Not found · Mahjong Trainer',
    loadComponent: () =>
      import('@features/not-found/not-found.component').then((m) => m.NotFoundComponent),
  },
];
