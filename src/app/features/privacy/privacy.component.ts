import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

import { BackLinkComponent } from '@shared/nav/back-link.component';

/**
 * Privacy (`SPEC.md` §10.5, A9; TASKS M6.3; audit card OPS-13).
 *
 * One page, linked from Settings and from Home's footer: what is stored and where, what leaves the
 * browser and when, and how to export, reset and forget the key. Every sentence here is a claim the
 * app is tested for — the network (`e2e/network.spec.ts`, AC-C6), the key (`e2e/claude.spec.ts`,
 * AC-C5), the CSP (`e2e/csp.spec.ts`), the tab's kept places (`e2e/resume.spec.ts`: session
 * storage only, cleared by Reset everything; `core/storage/data-replaced.spec.ts`: in every open
 * tab) — so the page and the tests change together.
 *
 * No ToS and no cookie banner: there are no accounts, no cookies and no analytics (A9).
 */
@Component({
  selector: 'mj-privacy',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLinkComponent, RouterLink],
  host: { '[attr.data-testid]': '"privacy"' },
  template: `
    <main class="mj-page">
      <header class="top">
        <mj-back-link />
        <h1>Privacy</h1>
        <p class="lede">
          Short version: everything stays in this browser. Nothing is sent anywhere unless you add
          your own Claude key, and then only what you ask Claude about goes to Anthropic.
        </p>
      </header>

      <section class="mj-card" aria-labelledby="mj-privacy-stored" data-testid="privacy-stored">
        <h2 id="mj-privacy-stored">What is kept, and where</h2>
        <p>
          Your games, every decision in them and what the coach made of it, your drill answers, your
          review cards and your curated-set results are kept in this browser's own storage
          (IndexedDB). Your settings are kept in this browser too, in its local storage. There is no
          account and no server holding a copy: another browser or device starts empty.
        </p>
        <p data-testid="privacy-tab-place">
          So that Back returns you to where you were, the tab keeps your place. In a drill session
          that is its problems and your answers so far, in the tab's own session storage; in a
          review, only which decision you had open, with the tab's history. Closing the tab forgets
          both, though a browser that reopens or duplicates a tab brings them back with it.
          <i>Reset everything</i> and <i>Import</i> clear the drill places, in every open tab, and
          local storage notes when you last did either, so that no place from before comes back.
        </p>
        <p>
          The first time there is something to keep — a game, a drill answer, an imported file — the
          app asks the browser to keep this data rather than clear it to free space; some browsers
          ask you first. Clearing this site's data in your browser deletes it all.
        </p>
      </section>

      <section class="mj-card" aria-labelledby="mj-privacy-sent" data-testid="privacy-sent">
        <h2 id="mj-privacy-sent">What leaves this browser</h2>
        <p>
          <b>Without a Claude key, nothing.</b> The app, its font and its tile pictures come from
          this site; it loads nothing from anywhere else, and the engine, the bots and the coach all
          run here, in your browser.
        </p>
        <p>
          <b>With your own Claude key</b>, a request goes to Anthropic (api.anthropic.com) only when
          you ask for one: <i>Explain</i> and <i>Ask the coach</i> send the position, your choice,
          the coach's verdict and your question; a study plan sends your accuracy numbers, your
          mistake counts, how many cards are due, and up to 20 recent mistakes with their positions
          and dates. Your key goes with each request, to Anthropic and nowhere else, and Anthropic
          bills it. What Anthropic does with a request is up to Anthropic's own terms for the key's
          account.
        </p>
        <p>
          No analytics, no cookies, no tracking, no advertising, and no error reports sent anywhere.
        </p>
        <p>
          The site is served by GitHub Pages. Like any web host, GitHub may log the requests your
          browser makes for the site's files, including your IP address; this app adds nothing to
          them.
        </p>
      </section>

      <section class="mj-card" aria-labelledby="mj-privacy-key" data-testid="privacy-key">
        <h2 id="mj-privacy-key">Your Claude key</h2>
        <p>
          The key is kept for this tab's session only, unless you switch on
          <i>Remember on this device</i>; then it stays in this browser until you forget it. Closing
          the tab forgets it, though a browser that reopens a closed tab, or duplicates one, brings
          the session back with it: use <i>Forget key</i> on a shared computer. The key is never in
          an export, never in a web address, and never written to the console.
        </p>
      </section>

      <section class="mj-card" aria-labelledby="mj-privacy-control" data-testid="privacy-control">
        <h2 id="mj-privacy-control">Taking it with you, or away</h2>
        <ul>
          <li>
            <b>Export</b>: <a routerLink="/settings">Settings</a> → <i>Your data</i> →
            <i>Export</i> saves everything to one file (your key is not in it). <i>Import a file</i>
            puts an export back, here or in another browser, after asking first.
          </li>
          <li>
            <b>Reset</b>: <i>Your data</i> → <i>Reset everything</i> deletes every game, answer,
            card and setting in this browser, and forgets the key.
          </li>
          <li>
            <b>Forget the key</b>: <i>Claude coach</i> → <i>Forget key</i>, in this tab and in every
            other open tab of this site.
          </li>
        </ul>
      </section>

      <p class="muted" data-testid="privacy-updated">
        This site is run by the person who shared its link with you. Last changed 4 December 2026.
      </p>
    </main>
  `,
  styles: `
    :host {
      display: block;
      min-height: 100dvh;
    }

    .top {
      display: grid;
      gap: 0.6rem;
      justify-items: start;
    }

    .mj-card {
      display: grid;
      gap: 0.7rem;
    }

    ul {
      display: grid;
      gap: 0.6rem;
      margin: 0;
      padding-inline-start: 1.2rem;
    }

    .muted {
      color: var(--muted);
      font-size: 13px;
    }
  `,
})
export class PrivacyComponent {}
