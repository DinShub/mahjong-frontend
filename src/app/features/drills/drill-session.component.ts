import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { OnDestroy, ElementRef } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { DEFENSE_PICKS } from '@coach/drill-grade.js';
import type { DrillAnswer, DrillResult } from '@coach/drill-grade.js';
import type { DrillSource } from '@coach/drill.js';
import type { ScoringAnswer, WaitsAnswer } from '@coach/verdict.js';
import { voiceLine } from '@coach/voice.js';
import type { TileStr } from '@contracts/tiles';

import { drillChoiceText } from '@core/claude/prompt';
import type { CoachSubject } from '@core/claude/prompt';
import { SettingsService } from '@core/settings/settings.service';

import type { HandTile } from '@features/game/render/hand.component';

import { ClaudeCoachComponent } from '@shared/coach/claude-coach.component';
import { CoachBubbleComponent } from '@shared/coach/coach-bubble.component';
import { BackLinkComponent } from '@shared/nav/back-link.component';
import { PositionBoardComponent } from '@shared/position-board/position-board.component';
import { tileName } from '@shared/tiles/tile-names';

import { ScoringFormComponent } from './answer/scoring-form.component';
import { WaitsPickerComponent } from './answer/waits-picker.component';
import { DrillRunStore } from './drill-run';
import type { DrillRunSnapshot, KeptPhase } from './drill-run';
import { DrillService, itemFromCard, itemFromProblem } from './drill.service';
import type { SessionItem } from './drill.service';
import { DefenseMapComponent } from './feedback/defense-map.component';
import { EfficiencyTableComponent } from './feedback/efficiency-table.component';
import { ScoringBreakdownComponent } from './feedback/scoring-breakdown.component';
import { WaitsTableComponent } from './feedback/waits-table.component';
import { DRILL_PROMPTS, DRILL_TITLES, newSeed, parseSession, sessionQuery } from './session-spec';
import type { SessionSpec } from './session-spec';

type Phase = 'loading' | 'answering' | 'grading' | 'graded' | 'done' | 'empty' | 'error';

/** The source an answer is recorded under. A problem opened by its ID is a generated one. */
function sourceOf(spec: SessionSpec): DrillSource {
  return spec.source === 'problem' ? 'generated' : spec.source;
}

/** The session's own address, as one string: what a kept run must match to be resumed. */
function sessionKey(spec: SessionSpec): string {
  return new URLSearchParams(sessionQuery(spec)).toString();
}

function isKept(phase: Phase): phase is KeptPhase {
  return phase === 'answering' || phase === 'graded' || phase === 'done';
}

/**
 * A drill session (M3.5–M3.8, M3.12): one problem at a time on the position board, answered the
 * way its type asks, then graded by the coach worker and explained — the coach's bubble, and the
 * full table behind it.
 *
 * **The URL is the session.** A generated session without a seed gets one, written into the URL
 * (replacing it, so *back* does not stop at the seedless one), and the same URL then always makes
 * the same problems (AC-D3). The first problem is asked for on its own and shown as soon as it
 * comes; the rest are made while the learner works on it (AC-D4).
 *
 * **Keyboard and screen reader** (AC-D8): every answer is buttons and form fields; focus moves to
 * the result's heading when an answer is graded and back to the problem's heading on *Next*; and
 * the result is announced in a polite live region.
 *
 * **Back comes back** (L.8, A34, AC-D9): the session's place is kept for this history entry
 * (`drill-run.ts`), so leaving (for Settings from a Claude failure, or for any other page) and pressing
 * Back, or reloading, stands on the same problem with the same score; a graded answer shows its
 * result again. A fresh visit starts at the first problem, as before.
 */
@Component({
  selector: 'mj-drill-session',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BackLinkComponent,
    ClaudeCoachComponent,
    CoachBubbleComponent,
    DefenseMapComponent,
    EfficiencyTableComponent,
    PositionBoardComponent,
    RouterLink,
    ScoringBreakdownComponent,
    ScoringFormComponent,
    WaitsPickerComponent,
    WaitsTableComponent,
  ],
  providers: [DrillRunStore],
  host: {
    '[attr.data-testid]': '"drill-session"',
    '[attr.data-phase]': 'phase()',
    '[attr.data-resumed]': 'resumed()',
  },
  template: `
    <main class="mj-page drill-page">
      <header class="top">
        <mj-back-link fallback="/drills" label="Drills" />
        <h1 data-testid="drill-title">{{ title() }}</h1>
        @if (progress(); as text) {
          <p class="lede" data-testid="drill-progress">{{ text }}</p>
        }
        @if (restNote(); as note) {
          <p class="warn" role="alert" data-testid="drill-rest-note">{{ note }}</p>
        }
      </header>

      <p
        role="status"
        aria-live="polite"
        class="mj-sr-only"
        data-testid="drill-live"
        [textContent]="announcement()"
      ></p>

      @switch (phase()) {
        @case ('loading') {
          <section class="mj-card state" data-testid="drill-loading">
            <p>{{ index() === 0 ? 'Dealing the first problem…' : 'Dealing the next problem…' }}</p>
          </section>
        }
        @case ('error') {
          <section class="mj-card state" data-testid="drill-error" role="alert">
            <h2>That did not work</h2>
            <p>{{ error() }}</p>
            <div class="row">
              <a class="mj-button primary" routerLink="/drills">Choose a drill</a>
              <a class="mj-button" routerLink="/">Home</a>
            </div>
          </section>
        }
        @case ('empty') {
          <section class="mj-card state" data-testid="drill-empty">
            <h2 #stateHeading tabindex="-1">{{ emptyTitle() }}</h2>
            <p>{{ emptyText() }}</p>
            <div class="row">
              <a class="mj-button primary" routerLink="/drills">Choose a drill</a>
              <a class="mj-button" routerLink="/">Home</a>
            </div>
          </section>
        }
        @case ('done') {
          <section class="mj-card state" data-testid="drill-summary">
            <h2 #stateHeading tabindex="-1">Session done</h2>
            <p data-testid="drill-score">
              {{ rightCount() }} of {{ answered().length }} right.
              @if (newCards() > 0) {
                {{
                  newCards() === 1
                    ? 'The one you missed is'
                    : 'The ' + newCards() + ' you missed are'
                }}
                in <b>My mistakes</b> now, due again tomorrow.
              }
            </p>
            <div class="row">
              @if (againQuery(); as query) {
                <!-- A new seed is a new URL, in place of this one: back still leads out. -->
                <a
                  class="mj-button primary"
                  routerLink="/drills/play"
                  [queryParams]="query"
                  [replaceUrl]="true"
                  data-testid="drill-again"
                  >Another session</a
                >
              } @else if (canRunAgain()) {
                <!-- The same URL again: the router would ignore it, so the page reloads itself. -->
                <button
                  type="button"
                  class="mj-button primary"
                  data-testid="drill-again"
                  (click)="runAgain()"
                >
                  Another session
                </button>
              }
              <a class="mj-button" routerLink="/drills" data-testid="drill-setup-link"
                >Choose a drill</a
              >
              <a class="mj-button" routerLink="/" data-testid="drill-home-link">Home</a>
            </div>
          </section>
        }
        @default {
          @if (current(); as item) {
            <section
              class="problem"
              aria-labelledby="mj-drill-prompt"
              data-testid="drill-problem"
              [attr.data-type]="item.question.type"
              [attr.data-problem-id]="item.problemId ?? item.ref"
            >
              <div class="prompt">
                <h2 id="mj-drill-prompt" #problemHeading tabindex="-1" data-testid="drill-prompt">
                  {{ prompt(item) }}
                </h2>
                @if (item.curated; as curated) {
                  <p class="lede" data-testid="curated-title">{{ curated.item.title }}</p>
                }
                @if (item.difficulty; as difficulty) {
                  <span class="chip">{{ difficulty }}</span>
                }
              </div>

              <mj-position-board
                [position]="item.question.position"
                [interactive]="handInteractive(item)"
                [picks]="picks()"
                [betterTile]="betterTile()"
                (pick)="onPick(item, $event)"
              />

              @if (phase() === 'answering' || phase() === 'grading') {
                <div class="answer" data-testid="drill-answer">
                  @switch (item.question.type) {
                    @case ('efficiency') {
                      <p class="hint">
                        Tap the tile you would discard. With a keyboard, Tab to it and press Enter.
                      </p>
                    }
                    @case ('waits') {
                      <mj-waits-picker
                        [disabled]="phase() === 'grading'"
                        (answer)="answerWaits($event)"
                      />
                    }
                    @case ('scoring') {
                      <mj-scoring-form
                        [position]="item.question.position"
                        [disabled]="phase() === 'grading'"
                        (answer)="answerScoring($event)"
                      />
                    }
                    @case ('defense') {
                      <div class="defense">
                        <p data-testid="defense-picked">
                          Tap your three safest tiles, safest first. Tap one again to take it back.
                          <b>{{ picksText() }}</b>
                        </p>
                        <div class="row">
                          <button
                            type="button"
                            class="mj-button"
                            data-testid="defense-clear"
                            [disabled]="picks().length === 0 || phase() === 'grading'"
                            (click)="picks.set([])"
                          >
                            Clear
                          </button>
                          <button
                            type="button"
                            class="mj-button primary"
                            data-testid="check-defense"
                            [disabled]="picks().length !== defensePicks || phase() === 'grading'"
                            (click)="answerDefense()"
                          >
                            Check
                          </button>
                        </div>
                      </div>
                    }
                  }
                </div>
              }
            </section>

            @if (phase() === 'graded') {
              @if (result(); as r) {
                <section
                  class="result"
                  aria-labelledby="mj-drill-result"
                  data-testid="drill-result"
                  [attr.data-correct]="r.correct"
                  [attr.data-saved]="saved()"
                >
                  <h2
                    id="mj-drill-result"
                    #resultHeading
                    tabindex="-1"
                    data-testid="drill-result-heading"
                  >
                    {{ r.correct ? 'Right' : 'Not quite' }}
                  </h2>
                  <mj-coach-bubble [verdict]="r.verdict" [showCuts]="false">
                    <div mjCoachActions>
                      <button
                        type="button"
                        class="mj-button primary"
                        data-testid="drill-next"
                        (click)="next()"
                      >
                        {{ isLast() ? 'See how you did' : 'Next problem' }}
                      </button>
                    </div>
                  </mj-coach-bubble>

                  <!-- M5.5–M5.6: Claude under the verdict, only with a key (A10). -->
                  @if (claudeSubject(); as subject) {
                    <mj-claude-coach [subject]="subject" />
                  }

                  @if (item.curated?.item?.note; as note) {
                    <p class="mj-card note" data-testid="curated-note"><b>Note:</b> {{ note }}</p>
                  }

                  @switch (r.verdict.kind) {
                    @case ('efficiency') {
                      <mj-efficiency-table [verdict]="$any(r.verdict)" />
                    }
                    @case ('waits') {
                      <mj-waits-table [verdict]="$any(r.verdict)" />
                    }
                    @case ('scoring') {
                      <mj-scoring-breakdown [verdict]="$any(r.verdict)" />
                    }
                    @case ('defense') {
                      <mj-defense-map
                        [verdicts]="r.picks ?? []"
                        [position]="item.question.position"
                      />
                    }
                  }

                  @if (saveError(); as message) {
                    <p class="warn" role="alert" data-testid="drill-save-error">{{ message }}</p>
                  }
                  @if (item.problemId; as id) {
                    <p class="pid" data-testid="problem-id">
                      Problem <code>{{ id }}</code> ·
                      <a
                        routerLink="/drills/play"
                        [queryParams]="{ problem: id }"
                        target="_blank"
                        rel="noopener"
                        data-testid="problem-link"
                        >open it on its own (new tab)</a
                      >
                    </p>
                  }
                </section>
              }
            }
          }
        }
      }
    </main>
  `,
  styles: `
    :host {
      display: block;
      min-height: 100dvh;
    }

    .drill-page {
      max-width: 60rem;
      padding-block-start: 1.5rem;
    }

    .top {
      display: grid;
      gap: 0.6rem;
      justify-items: start;
    }

    .state {
      display: grid;
      gap: 0.85rem;
    }

    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
      padding-block-end: 4px;
    }

    .problem,
    .result {
      display: grid;
      gap: 1rem;
    }

    .prompt {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0.4rem 0.85rem;
    }

    .prompt h2 {
      font-size: 1.35rem;
    }

    .chip {
      padding: 2px 10px;
      border-radius: 999px;
      background: var(--lilac);
      font-size: 13px;
      font-weight: 800;
    }

    .answer,
    .defense {
      display: grid;
      gap: 0.75rem;
    }

    .hint {
      color: var(--muted);
    }

    .note {
      margin: 0;
    }

    .warn {
      color: var(--berry);
      font-weight: 700;
    }

    .pid {
      color: var(--muted);
      font-size: 13px;
      overflow-wrap: anywhere;
    }

    h2:focus {
      outline: none;
    }

    h2:focus-visible {
      outline: 3px solid var(--plum);
      outline-offset: 4px;
      border-radius: 8px;
    }
  `,
})
export class DrillSessionComponent implements OnDestroy {
  private readonly drills = inject(DrillService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly settings = inject(SettingsService);
  private readonly injector = inject(Injector);
  private readonly runs = inject(DrillRunStore);

  // The query, bound by the router (`withComponentInputBinding`).
  readonly source = input<string>();
  readonly type = input<string>();
  readonly difficulty = input<string>();
  readonly length = input<string>();
  readonly seed = input<string>();
  readonly set = input<string>();
  readonly problem = input<string>();

  private readonly problemHeading = viewChild<ElementRef<HTMLElement>>('problemHeading');
  private readonly resultHeading = viewChild<ElementRef<HTMLElement>>('resultHeading');
  private readonly stateHeading = viewChild<ElementRef<HTMLElement>>('stateHeading');

  protected readonly defensePicks = DEFENSE_PICKS;

  protected readonly spec = computed(() =>
    parseSession({
      source: this.source() ?? null,
      type: this.type() ?? null,
      difficulty: this.difficulty() ?? null,
      length: this.length() ?? null,
      seed: this.seed() ?? null,
      set: this.set() ?? null,
      problem: this.problem() ?? null,
    }),
  );

  protected readonly phase = signal<Phase>('loading');
  protected readonly items = signal<SessionItem[]>([]);
  /** How many problems the session will have, once the rest are made. */
  protected readonly total = signal(0);
  protected readonly index = signal(0);
  protected readonly result = signal<DrillResult | null>(null);
  protected readonly answered = signal<{ correct: boolean; carded: boolean }[]>([]);
  protected readonly picks = signal<TileStr[]>([]);
  protected readonly announcement = signal('');
  protected readonly error = signal('');
  protected readonly saved = signal(false);
  protected readonly saveError = signal<string | null>(null);
  /** Why a generated session has fewer problems than it was asked for, if it does. */
  protected readonly restNote = signal<string | null>(null);
  private readonly setTitle = signal<string | null>(null);
  /** Whether this session came back from its kept place (Back, Forward or a reload). */
  protected readonly resumed = signal(false);
  /** Whether a generated session's rest has come back, or failed: a kept run says so. */
  private restSettled = true;
  /** Set when the page goes: a save that lands later goes to the kept run, not the screen. */
  private destroyed = false;

  /** Bumped by every load, so an answer from a session the page has left is dropped. */
  private token = 0;
  /** The rest of a generated session, while it is being made. */
  private rest: Promise<void> | null = null;

  protected readonly current = computed(() => this.items()[this.index()] ?? null);

  protected readonly title = computed(() => {
    const spec = this.spec();
    if ('error' in spec) return 'Drills';
    switch (spec.source) {
      case 'generated':
        return spec.type === 'mixed' ? 'Mixed drills' : `${DRILL_TITLES[spec.type]} drill`;
      case 'mistakes':
        return 'My mistakes';
      case 'curated':
        return this.setTitle() ?? 'Curated set';
      case 'problem':
        return 'One problem';
    }
  });

  protected readonly progress = computed(() => {
    const phase = this.phase();
    if (phase === 'error' || phase === 'empty' || phase === 'done' || this.total() <= 1)
      return null;
    return `Problem ${String(this.index() + 1)} of ${String(this.total())}`;
  });

  protected readonly isLast = computed(() => this.index() + 1 >= this.total());
  protected readonly rightCount = computed(() => this.answered().filter((a) => a.correct).length);
  protected readonly newCards = computed(() => {
    const spec = this.spec();
    if ('error' in spec || spec.source === 'mistakes') return 0;
    return this.answered().filter((a) => a.carded).length;
  });

  /** The answer the result is about, for Claude's prompt. */
  private readonly lastAnswer = signal<DrillAnswer | null>(null);

  /**
   * What Claude is asked about (M5.5): this problem's position, the learner's answer and every
   * verdict on it — for defense, one per pick. A new result is a new subject, so a new conversation.
   */
  protected readonly claudeSubject = computed<CoachSubject | null>(() => {
    const item = this.current();
    const result = this.result();
    const answer = this.lastAnswer();
    if (item === null || result === null || answer === null) return null;
    return {
      context: 'drill',
      drillType: item.question.type,
      position: item.question.position,
      choice: drillChoiceText(answer),
      verdicts: result.picks ?? [result.verdict],
    };
  });

  protected readonly betterTile = computed<TileStr | null>(() => {
    const r = this.result();
    if (r === null || r.verdict.kind !== 'efficiency' || r.verdict.grade === 'best') return null;
    return r.verdict.better?.[0] ?? null;
  });

  protected readonly picksText = computed(() => {
    const picks = this.picks();
    if (picks.length === 0) return `None picked yet (0 of ${String(DEFENSE_PICKS)}).`;
    const names = picks.map((t, i) => `${String(i + 1)}. ${this.name(t)}`).join(', ');
    return `${names} (${String(picks.length)} of ${String(DEFENSE_PICKS)}).`;
  });

  protected readonly emptyTitle = computed(() => {
    const spec = this.spec();
    return !('error' in spec) && spec.source === 'mistakes' ? 'Nothing is due' : 'No problems';
  });

  protected readonly emptyText = computed(() => {
    const spec = this.spec();
    if (!('error' in spec) && spec.source === 'mistakes') {
      return 'A wrong answer becomes a card here, due the next day. There is nothing to review right now.';
    }
    return 'The generator played its whole budget of hands without finding one at this difficulty. Try another seed or difficulty.';
  });

  /** *Another session* of a generated drill: the same choice with a fresh seed, a new URL. */
  protected readonly againQuery = computed<Record<string, string> | null>(() => {
    const spec = this.spec();
    if ('error' in spec || spec.source !== 'generated') return null;
    return sessionQuery({ ...spec, seed: newSeed() });
  });

  /**
   * *Another session* of a curated set or of *My mistakes*: the same URL, so it is run again in
   * place. (A link to the page already open would be a navigation the router ignores.)
   */
  protected readonly canRunAgain = computed(() => {
    const spec = this.spec();
    return !('error' in spec) && (spec.source === 'curated' || spec.source === 'mistakes');
  });

  constructor() {
    effect(() => {
      const spec = this.spec();
      untracked(() => {
        void this.load(spec);
      });
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.token++;
  }

  protected runAgain(): void {
    // The same URL, so the same history entry: its kept run has to go, or the load would stand
    // on the summary again.
    this.runs.discard();
    void this.load(this.spec());
  }

  protected name(tile: TileStr): string {
    return tileName(tile, this.settings.tileNaming());
  }

  protected prompt(item: SessionItem): string {
    return DRILL_PROMPTS[item.question.type];
  }

  protected handInteractive(item: SessionItem): boolean {
    const type = item.question.type;
    return this.phase() === 'answering' && (type === 'efficiency' || type === 'defense');
  }

  // ---------------------------------------------------------------------------
  // Loading
  // ---------------------------------------------------------------------------

  private async load(spec: SessionSpec | { error: string }): Promise<void> {
    const token = ++this.token;
    this.reset();
    if ('error' in spec) {
      this.fail(spec.error);
      return;
    }
    if (spec.source === 'generated' && spec.seed === null) {
      // The URL is the session: give it its seed, in place, and load from there.
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: sessionQuery({ ...spec, seed: newSeed() }),
        replaceUrl: true,
      });
      return;
    }
    // L.8: Back, Forward or a reload of this entry stands where the learner left it.
    const kept = this.runs.resume(sessionKey(spec));
    if (kept !== null) {
      this.restore(spec, kept, token);
      return;
    }
    try {
      switch (spec.source) {
        case 'generated': {
          const seed = spec.seed!;
          const first = await this.drills.generate(seed, spec.type, spec.difficulty, 1);
          if (token !== this.token) return;
          if (first.length === 0) {
            this.phase.set('empty');
            this.focusAfterRender(() => this.stateHeading());
            return;
          }
          this.restSettled = spec.length <= 1;
          this.begin(spec, first.map(itemFromProblem), spec.length);
          if (spec.length > 1) this.makeRest(spec, seed, token);
          return;
        }
        case 'mistakes': {
          const due = await this.drills.due(spec.type);
          if (token !== this.token) return;
          if (due.length === 0) {
            this.phase.set('empty');
            this.focusAfterRender(() => this.stateHeading());
            return;
          }
          // The cards as dealt are what is kept: once one is answered it is no longer due, so
          // asking again would deal a different session.
          const items = due.slice(0, spec.length).map(itemFromCard);
          this.begin(spec, items, items.length);
          return;
        }
        case 'curated': {
          const set = await this.drills.curatedItems(spec.set);
          if (token !== this.token) return;
          if (set === null) {
            this.fail(`There is no curated set called “${spec.set}”.`);
            return;
          }
          this.setTitle.set(set.title);
          this.begin(spec, set.items, set.items.length);
          return;
        }
        case 'problem': {
          const problem = await this.drills.problem(spec.problem);
          if (token !== this.token) return;
          this.begin(spec, [itemFromProblem(problem, 0)], 1);
          return;
        }
      }
    } catch (error) {
      if (token !== this.token) return;
      const text = error instanceof Error ? error.message : String(error);
      this.fail(
        spec.source === 'problem'
          ? `“${spec.problem}” is not a problem this app can rebuild. (${text})`
          : text,
      );
    }
  }

  private reset(): void {
    this.phase.set('loading');
    this.items.set([]);
    this.total.set(0);
    this.index.set(0);
    this.result.set(null);
    this.answered.set([]);
    this.picks.set([]);
    this.announcement.set('');
    this.error.set('');
    this.saved.set(false);
    this.saveError.set(null);
    this.restNote.set(null);
    this.setTitle.set(null);
    this.lastAnswer.set(null);
    this.resumed.set(false);
    this.restSettled = true;
    this.rest = null;
  }

  private fail(message: string): void {
    this.error.set(message);
    this.phase.set('error');
  }

  private begin(spec: SessionSpec, items: SessionItem[], total: number): void {
    this.items.set(items);
    this.total.set(total);
    this.index.set(0);
    this.phase.set('answering');
    this.runs.start(sessionKey(spec), this.snapshot('answering'));
  }

  /**
   * The rest of a generated session, made while the learner works (AC-D4). The generator may
   * come back short when its hand budget runs out, or fail; either way the session says so.
   */
  private makeRest(
    spec: Extract<SessionSpec, { source: 'generated' }>,
    seed: string,
    token: number,
  ): void {
    this.restSettled = false;
    this.rest = this.drills
      .generate(seed, spec.type, spec.difficulty, spec.length)
      .then((all) => {
        if (token !== this.token) return;
        this.items.update((have) => [
          ...have,
          ...all.slice(have.length).map((p, i) => itemFromProblem(p, have.length + i)),
        ]);
        this.total.set(Math.max(this.items().length, Math.min(all.length, spec.length)));
        if (all.length < spec.length) {
          this.restNote.set(
            `The generator found ${String(all.length)} of ${String(spec.length)} problems at this difficulty before its budget of hands ran out, so this session is shorter.`,
          );
        }
        this.restSettled = true;
        this.persist();
      })
      .catch((error: unknown) => {
        if (token !== this.token) return;
        this.total.set(this.items().length);
        const text = error instanceof Error ? error.message : String(error);
        this.restNote.set(`The rest of the session could not be made, so it ends here. (${text})`);
        this.restSettled = true;
        this.persist();
      });
  }

  /**
   * Stand where a kept run stood (L.8). A graded answer shows its result again, with no
   * announcement and no focus move: nothing new happened. Claude's panel starts empty (A10).
   */
  private restore(spec: SessionSpec, kept: DrillRunSnapshot, token: number): void {
    const graded = kept.phase === 'graded';
    this.items.set(kept.items);
    this.total.set(kept.total);
    this.index.set(kept.index);
    this.answered.set(kept.answered);
    this.result.set(graded ? kept.result : null);
    this.lastAnswer.set(graded ? kept.answer : null);
    this.saved.set(kept.saved);
    this.saveError.set(kept.saveError);
    this.restNote.set(kept.restNote);
    this.setTitle.set(kept.setTitle);
    this.restSettled = kept.restSettled;
    this.resumed.set(true);
    this.phase.set(kept.phase);
    if (!kept.restSettled && spec.source === 'generated' && spec.seed !== null) {
      this.makeRest(spec, spec.seed, token);
    }
  }

  private snapshot(phase: KeptPhase): DrillRunSnapshot {
    const graded = phase === 'graded';
    return {
      items: this.items(),
      total: this.total(),
      index: this.index(),
      phase,
      answered: this.answered(),
      result: graded ? this.result() : null,
      answer: graded ? this.lastAnswer() : null,
      saved: this.saved(),
      saveError: this.saveError(),
      restNote: this.restNote(),
      restSettled: this.restSettled,
      setTitle: this.setTitle(),
    };
  }

  /** Keep the session's place, when it stands somewhere it can come back to. */
  private persist(): void {
    const phase = this.phase();
    if (isKept(phase)) this.runs.save(this.snapshot(phase));
  }

  // ---------------------------------------------------------------------------
  // Answering
  // ---------------------------------------------------------------------------

  protected onPick(item: SessionItem, entry: HandTile): void {
    if (this.phase() !== 'answering' || entry.tile === null) return;
    if (item.question.type === 'efficiency') {
      void this.submit({ type: 'efficiency', tile: entry.tile });
      return;
    }
    if (item.question.type === 'defense') {
      const tile = entry.tile;
      this.picks.update((picks) => {
        if (picks.includes(tile)) return picks.filter((t) => t !== tile);
        return picks.length >= DEFENSE_PICKS ? picks : [...picks, tile];
      });
    }
  }

  protected answerWaits(answer: WaitsAnswer): void {
    void this.submit({ type: 'waits', answer });
  }

  protected answerScoring(answer: ScoringAnswer): void {
    void this.submit({ type: 'scoring', answer });
  }

  protected answerDefense(): void {
    if (this.picks().length !== DEFENSE_PICKS) return;
    void this.submit({ type: 'defense', picks: [...this.picks()] });
  }

  private async submit(answer: DrillAnswer): Promise<void> {
    const item = this.current();
    const spec = this.spec();
    if (item === null || 'error' in spec || this.phase() !== 'answering') return;
    const token = this.token;
    this.phase.set('grading');
    let result: DrillResult;
    try {
      result = await this.drills.grade(item.question, answer);
    } catch (error) {
      if (token !== this.token) return;
      this.fail(`The coach could not grade that answer: ${String(error)}`);
      return;
    }
    if (token !== this.token) return;
    this.lastAnswer.set(answer);
    this.result.set(result);
    this.saved.set(false);
    this.saveError.set(null);
    // Counted now, so the score and its announcement never wait on the save; whether it made a
    // card is filled in once the save lands.
    const slot = this.answered().length;
    this.answered.update((a) => [...a, { correct: result.correct, carded: false }]);
    this.phase.set('graded');
    this.announcement.set(
      `${result.correct ? 'Right.' : 'Not quite.'} ${voiceLine(result.verdict)}`,
    );
    this.focusAfterRender(() => this.resultHeading());
    this.persist();
    const runId = this.runs.runId;
    const index = this.index();

    let outcome: { carded: boolean; saveError: string | null };
    try {
      const recorded = await this.drills.record(item, sourceOf(spec), answer, result);
      outcome = { carded: recorded.card !== null && item.card === null, saveError: null };
    } catch (error) {
      outcome = {
        carded: false,
        saveError: `This answer could not be saved in this browser: ${String(error)}`,
      };
    }
    if (token !== this.token) {
      // L.8: the learner left while the answer was being saved. The kept place was written before
      // the save; it gets the save's outcome now, so Back shows what really happened.
      if (this.destroyed && runId !== null) this.runs.settleLate(runId, slot, index, outcome);
      return;
    }
    this.answered.update((a) =>
      a.map((entry, i) => (i === slot ? { ...entry, carded: outcome.carded } : entry)),
    );
    if (outcome.saveError === null) this.saved.set(true);
    else this.saveError.set(outcome.saveError);
    this.persist();
  }

  protected async next(): Promise<void> {
    const token = this.token;
    if (this.isLast()) {
      this.finish();
      return;
    }
    const nextIndex = this.index() + 1;
    this.result.set(null);
    this.picks.set([]);
    this.announcement.set('');
    if (nextIndex >= this.items().length && this.rest !== null) {
      this.index.set(nextIndex);
      this.phase.set('loading');
      await this.rest;
      if (token !== this.token) return;
      if (nextIndex >= this.items().length) {
        // The rest came back short, or not at all: the session ends with what was answered.
        this.index.set(nextIndex - 1);
        this.finish();
        return;
      }
    }
    this.index.set(nextIndex);
    this.phase.set('answering');
    this.focusAfterRender(() => this.problemHeading());
    this.persist();
  }

  /** The summary, announced, with focus on its heading. */
  private finish(): void {
    this.phase.set('done');
    this.persist();
    const note = this.restNote();
    this.announcement.set(
      `Session done: ${String(this.rightCount())} of ${String(this.answered().length)} right.${note === null ? '' : ` ${note}`}`,
    );
    this.focusAfterRender(() => this.stateHeading());
  }

  private focusAfterRender(target: () => ElementRef<HTMLElement> | undefined): void {
    afterNextRender(
      () => {
        target()?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }
}
