import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';

import { ClaudeCoachService } from '@core/claude/claude-coach.service';
import type { ClaudeFailure } from '@core/claude/claude-errors';
import { explainTurn, questionTurn } from '@core/claude/prompt';
import type { CoachSubject } from '@core/claude/prompt';

/** One exchange: *Explain* (no question) or the learner's own question, and Claude's answer. */
interface Turn {
  id: number;
  question: string | null;
  answer: string;
  status: 'streaming' | 'done' | 'failed';
  failure?: ClaudeFailure;
  truncated?: boolean;
}

/** The longest question a learner can send: a bound on what one request carries. */
export const MAX_QUESTION = 500;

let nextId = 0;

/**
 * Claude, under a verdict (`SPEC.md` §8, A10; TASKS M5.5, M5.6).
 *
 * - **Explain** streams Claude's account of the verdict above it. The verdict card, Mochi's line
 *   and the *In numbers* template stay where they are: Claude sits under all three and replaces
 *   none (A10, §10.6).
 * - **Ask the coach** is a chat about this one position. The conversation lives in this component
 *   and nowhere else — not in storage, not in the URL — so it is gone when the learner moves to
 *   another problem or leaves the screen (§8.3). The screen itself comes back on Back (L.8, A34);
 *   this panel comes back empty, with *Explain* offered again.
 * - **With no key, nothing renders** (§8.1: no nagging).
 *
 * A failure (§8.5) shows its sentence where the answer would have been, with a link to Settings
 * for a bad key, and leaves everything else on screen.
 */
@Component({
  selector: 'mj-claude-coach',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  host: { class: 'mj-claude-coach' },
  template: `
    @if (claude.available()) {
      <section class="claude" [attr.aria-labelledby]="headingId" data-testid="claude-coach">
        <header>
          <h3 [id]="headingId">Ask Claude</h3>
          <p class="by">Claude explains the verdict above. The rules engine's grade stands.</p>
        </header>

        @if (!explained()) {
          <button
            type="button"
            class="mj-button primary"
            data-testid="claude-explain"
            [disabled]="busy()"
            (click)="explain()"
          >
            Explain
          </button>
        }

        @if (turns().length > 0) {
          <ol class="turns" [attr.aria-busy]="busy()">
            @for (turn of turns(); track turn.id) {
              <li class="turn" data-testid="claude-turn" [attr.data-status]="turn.status">
                @if (turn.question !== null) {
                  <p class="question" data-testid="claude-asked"><b>You:</b> {{ turn.question }}</p>
                }
                @if (turn.status === 'failed' && turn.failure; as failure) {
                  <div
                    class="error"
                    role="alert"
                    data-testid="claude-error"
                    [attr.data-kind]="failure.kind"
                  >
                    <p>
                      {{ failure.message }}
                      @if (failure.settingsLink) {
                        <!-- L.8 (A34): the drill session and the review both come back on Back,
                             to the same problem or decision; this panel starts empty (A10). -->
                        <a routerLink="/settings" data-testid="claude-settings-link"
                          >Open Settings</a
                        >
                        <span class="back-note" data-testid="claude-settings-back"
                          >(Back returns here)</span
                        >
                      }
                    </p>
                    @if (failure.detail; as detail) {
                      <p class="detail">
                        <code data-testid="claude-error-detail">{{ detail }}</code>
                        <button type="button" class="mj-button small" (click)="copy(detail)">
                          Copy
                        </button>
                      </p>
                    }
                  </div>
                } @else {
                  <p class="answer" data-testid="claude-answer">{{ turn.answer }}</p>
                  @if (turn.status === 'streaming') {
                    <p class="muted" data-testid="claude-streaming">Claude is writing…</p>
                  }
                  @if (turn.truncated) {
                    <p class="muted">(Claude ran out of room; this answer is cut short.)</p>
                  }
                }
              </li>
            }
          </ol>
        }

        <form class="ask" (submit)="$event.preventDefault(); ask()">
          <label [for]="inputId">Ask the coach about this position</label>
          <div class="row">
            <input
              [id]="inputId"
              type="text"
              autocomplete="off"
              [maxLength]="maxQuestion"
              data-testid="claude-question"
              [value]="draft()"
              (input)="draft.set($any($event.target).value)"
              [disabled]="busy()"
              placeholder="Why not cut the 9?"
            />
            @if (busy()) {
              <button type="button" class="mj-button" data-testid="claude-stop" (click)="stop()">
                Stop
              </button>
            } @else {
              <button
                type="submit"
                class="mj-button"
                data-testid="claude-ask"
                [disabled]="draft().trim() === ''"
              >
                Ask
              </button>
            }
          </div>
        </form>

        <p class="mj-sr-only" role="status" aria-live="polite" data-testid="claude-live">
          {{ announcement() }}
        </p>
      </section>
    }
  `,
  styles: `
    /*
     * No box of its own: the section inside is the card. With no key the element is empty, and a
     * block here would still take a grid gap in the drill result and the review card, moving
     * everything under it for a learner who never asked for Claude.
     */
    :host {
      display: contents;
    }

    .claude {
      display: grid;
      gap: 12px;
      /* A grid item in the drill result and the review card: let it shrink to the column. */
      min-width: 0;
      padding: 16px 18px;
      border-radius: 26px;
      background: var(--card);
      box-shadow: 0 5px 0 var(--lift);
      color: var(--plum);
    }

    header {
      display: grid;
      gap: 2px;
    }

    h3 {
      margin: 0;
      font-size: 17px;
      font-weight: 800;
    }

    .by,
    .muted {
      margin: 0;
      font-size: 13px;
      color: var(--muted);
    }

    .turns {
      display: grid;
      gap: 12px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .turn {
      display: grid;
      gap: 6px;
      padding-block-start: 10px;
      border-block-start: 2px dotted var(--dots);
    }

    .question,
    .answer {
      margin: 0;
    }

    /* Claude's text is shown as text: line breaks kept, nothing parsed as markup. */
    .answer {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      line-height: 1.5;
    }

    .error p {
      margin: 0 0 6px;
      color: var(--berry);
      font-weight: 700;
    }

    .error a {
      color: var(--plum);
      margin-inline-start: 6px;
    }

    .error .back-note {
      margin-inline-start: 4px;
      font-weight: 400;
      color: var(--muted);
    }

    .detail {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }

    .detail code {
      font-size: 12px;
      color: var(--muted);
      font-weight: 500;
      overflow-wrap: anywhere;
    }

    .ask {
      display: grid;
      gap: 6px;
    }

    .ask label {
      font-size: 13px;
      font-weight: 700;
      color: var(--muted);
    }

    .row {
      display: flex;
      gap: 8px;
    }

    /*
     * width: 0 drops the field's intrinsic width (its default 20 characters, in its font), which
     * was the panel's min-content: at 360 px it was the whole card, and Linux's wider metrics pushed
     * the page into a sideways scroll in CI. It still fills the row through flex.
     */
    input {
      flex: 1;
      width: 0;
      min-width: 0;
      min-height: 44px;
      padding: 0 14px;
      border: 2px solid var(--dots);
      border-radius: 999px;
      background: var(--well);
      color: var(--plum);
      font: 500 15px/1.2 var(--font);
    }

    input:focus-visible {
      outline: 3px solid var(--plum);
      outline-offset: 2px;
    }

    .small {
      min-height: 32px;
      padding: 0 12px;
      font-size: 13px;
    }
  `,
})
export class ClaudeCoachComponent {
  protected readonly claude = inject(ClaudeCoachService);

  /** The decision to talk about. A new subject is a new conversation. */
  readonly subject = input.required<CoachSubject>();

  protected readonly maxQuestion = MAX_QUESTION;
  protected readonly headingId = `mj-claude-${String(++nextId)}`;
  protected readonly inputId = `mj-claude-q-${String(nextId)}`;

  protected readonly turns = signal<Turn[]>([]);
  protected readonly draft = signal('');
  protected readonly announcement = signal('');
  protected readonly busy = computed(() =>
    this.turns().some((turn) => turn.status === 'streaming'),
  );
  /** An explanation came back: the button goes, the conversation continues below it. */
  protected readonly explained = computed(() =>
    this.turns().some((turn) => turn.question === null && turn.status === 'done'),
  );

  /** The conversation so far, as the API takes it: successful exchanges only. In memory only. */
  private history: BetaMessageParam[] = [];
  private controller: AbortController | null = null;
  private turnIds = 0;

  constructor() {
    effect(() => {
      this.subject();
      untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => this.controller?.abort());
  }

  protected explain(): void {
    void this.send(null);
  }

  protected ask(): void {
    const question = this.draft().trim().slice(0, MAX_QUESTION);
    if (question === '' || this.busy()) return;
    this.draft.set('');
    void this.send(question);
  }

  protected stop(): void {
    this.controller?.abort();
  }

  protected copy(text: string): void {
    void globalThis.navigator?.clipboard?.writeText(text).catch(() => undefined);
  }

  private reset(): void {
    this.controller?.abort();
    this.controller = null;
    this.history = [];
    this.turns.set([]);
    this.draft.set('');
    this.announcement.set('');
  }

  private async send(question: string | null): Promise<void> {
    if (this.busy()) return;
    const subject = this.subject();
    const opening = this.history.length === 0;
    const content =
      question === null
        ? explainTurn(opening ? subject : null)
        : questionTurn(opening ? subject : null, question);
    const userTurn: BetaMessageParam = { role: 'user', content };
    const id = ++this.turnIds;
    // An earlier failure was about an earlier try; a new one supersedes it (S07 review R6).
    this.turns.update((turns) => [
      ...turns.filter((turn) => turn.status !== 'failed'),
      { id, question, answer: '', status: 'streaming' },
    ]);
    this.announcement.set(question === null ? 'Claude is explaining…' : 'Claude is answering…');

    const controller = new AbortController();
    this.controller = controller;
    const outcome = await this.claude.converse(
      [...this.history, userTurn],
      (soFar) => this.patch(id, { answer: soFar }),
      controller.signal,
    );
    // A new subject (or leaving the page) while this was in flight: it belongs to nothing now.
    if (this.controller !== controller) return;
    this.controller = null;

    if (outcome.ok && outcome.text.trim() === '') {
      // Nothing to show, and nothing to echo: the API refuses an empty assistant turn, so keeping
      // it would break every later question in this conversation (S07 review C6).
      this.patch(id, {
        status: 'failed',
        answer: '',
        failure: {
          kind: 'unknown',
          message: "Claude's answer came back empty. Try again.",
          settingsLink: false,
        },
      });
      this.announcement.set('');
    } else if (outcome.ok) {
      this.history = [...this.history, userTurn, { role: 'assistant', content: outcome.text }];
      this.patch(id, { answer: outcome.text, status: 'done', truncated: outcome.truncated });
      this.announcement.set(
        question === null ? "Claude's explanation is ready." : "Claude's answer is ready.",
      );
    } else if (outcome.failure.kind === 'aborted') {
      // Stopped by the learner: the partial answer goes, and nothing joins the conversation.
      this.turns.update((turns) => turns.filter((turn) => turn.id !== id));
      this.announcement.set('Stopped.');
    } else {
      this.patch(id, { status: 'failed', failure: outcome.failure, answer: '' });
      this.announcement.set('');
    }
  }

  private patch(id: number, change: Partial<Turn>): void {
    this.turns.update((turns) =>
      turns.map((turn) => (turn.id === id ? { ...turn, ...change } : turn)),
    );
  }
}
