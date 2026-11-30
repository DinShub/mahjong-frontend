import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

/**
 * Not found (`SPEC.md` §7.7, AC-N1, audit card UX-10).
 *
 * The router used to send every unknown URL to the landing page without a word, which turned a
 * mistyped or stale link into a mystery: the page you asked for silently became a different one.
 * Now the address stays what was typed, and the page says it does not exist.
 */
@Component({
  selector: 'mj-not-found',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  host: { '[attr.data-testid]': '"not-found"' },
  template: `
    <main class="mj-page">
      <h1>Page not found</h1>
      <p class="lede">
        There is nothing at <code data-testid="not-found-path">{{ path }}</code
        >. The link may be mistyped, or from an older version of the app.
      </p>
      <p>
        <a class="mj-button primary" routerLink="/" data-testid="not-found-home">Go to home</a>
      </p>
    </main>
  `,
  styles: `
    :host {
      display: block;
      min-height: 100dvh;
    }

    code {
      overflow-wrap: anywhere;
    }
  `,
})
export class NotFoundComponent {
  /** The segments the wildcard route caught: what was typed, read before any redirect could move it. */
  protected readonly path =
    '/' +
    inject(ActivatedRoute)
      .snapshot.url.map((segment) => segment.path)
      .join('/');
}
