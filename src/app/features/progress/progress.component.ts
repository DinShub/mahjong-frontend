import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import type { OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';

import { LEITNER_DAYS } from '@coach/constants.js';
import { DRILL_TYPES } from '@coach/drill.js';
import type { DrillType } from '@coach/drill.js';
import { boxCounts, dueCards } from '@coach/srs.js';
import type { BoxCounts } from '@coach/srs.js';
import { percentOf, studyStats, whatNext } from '@coach/study.js';
import type { AccuracyWindow, FocusItem, Skill, StudyStats } from '@coach/study.js';

import { ClaudeCoachService } from '@core/claude/claude-coach.service';
import type { ClaudeFailure } from '@core/claude/claude-errors';
import { repairFocus } from '@core/claude/study-summary';
import type { StudySummary } from '@core/claude/study-summary';
import { StorageService } from '@core/storage/storage.service';

import { DRILL_TITLES, MAX_REVIEW, sessionQuery } from '@features/drills/session-spec';

import { BackLinkComponent } from '@shared/nav/back-link.component';

/** A focus item's session: ten problems, or up to ten of the cards due. */
const SESSION_LENGTH = 10;

type ClaudeState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'done'; summary: StudySummary; earlier: boolean }
  | { phase: 'failed'; failure: ClaudeFailure };

/**
 * Progress (`SPEC.md` §7.5). **[M5.7]** The *What next* panel. **[M6.1]** Per-skill accuracy over
 * the last 50 and 200 answers — each drill type, and graded game decisions — and the review boxes
 * (AC-P1: the numbers are `coach/study.ts → studyStats` and `coach/srs.ts → boxCounts`, the same
 * ones *What next* and Claude's study summary read).
 *
 * *What next* always ends in a button that starts a real drill session (AC-P2):
 * - **Without a key**, the rule-based suggestion: the weakest skill and a preset for it
 *   (`coach/study.ts → whatNext`).
 * - **With one**, the learner can ask Claude for a study summary (§8.4): a few sentences, and one
 *   to three presets from structured output, each a *Start drill* button. It is asked for, not sent
 *   on every visit — the learner pays for each request. The rule-based suggestion stays on screen
 *   until Claude's arrives, and stays if Claude's fails.
 */
@Component({
  selector: 'mj-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLinkComponent, RouterLink],
  host: { '[attr.data-testid]': '"progress"' },
  template: `
    <main class="mj-page">
      <header class="top">
        <mj-back-link />
        <h1>Progress</h1>
      </header>

      <section class="mj-card next" aria-labelledby="mj-what-next" data-testid="what-next">
        <h2 id="mj-what-next">What next</h2>

        @switch (claudeState().phase) {
          @case ('done') {
            @if (claudeSummary(); as summary) {
              <p class="by" data-testid="study-by">
                {{
                  claudeEarlier()
                    ? 'From Claude, asked earlier in this session. Ask again for one with your latest answers.'
                    : 'From Claude, from your drill and game record.'
                }}
              </p>
              <p data-testid="study-summary">{{ summary.summary }}</p>
              <ul class="focus">
                @for (item of summary.focus; track $index) {
                  <li data-testid="study-focus">
                    <p>
                      <b>{{ title(item) }}</b> · {{ item.difficulty }} ·
                      {{ item.source === 'mistakes' ? 'from My mistakes' : 'new problems' }}
                    </p>
                    <p class="reason">{{ item.reason }}</p>
                    <a
                      class="mj-button primary"
                      routerLink="/drills/play"
                      [queryParams]="query(item)"
                      data-testid="study-start"
                      >Start drill</a
                    >
                  </li>
                }
              </ul>
            }
          }
          @default {
            @if (rule(); as item) {
              <div class="focus-one" data-testid="rule-next">
                <p>
                  <b data-testid="rule-skill">{{ title(item) }}</b> · {{ item.difficulty }} ·
                  {{ item.source === 'mistakes' ? 'from My mistakes' : 'new problems' }}
                </p>
                <p class="reason" data-testid="rule-reason">{{ item.reason }}</p>
                <a
                  class="mj-button primary"
                  routerLink="/drills/play"
                  [queryParams]="query(item)"
                  data-testid="rule-start"
                  >Start drill</a
                >
              </div>
            } @else {
              <p class="muted" data-testid="what-next-loading">Counting your answers…</p>
            }
            @if (loadError(); as message) {
              <p role="alert" class="error" data-testid="progress-load-error">{{ message }}</p>
            }
          }
        }

        @if (claude.available() && stats() !== null) {
          <div class="claude" data-testid="study-claude">
            @switch (claudeState().phase) {
              @case ('loading') {
                <p class="muted" role="status" data-testid="study-loading">
                  Claude is reading your numbers…
                </p>
              }
              @case ('failed') {
                @if (claudeFailure(); as failure) {
                  <p class="error" role="alert" data-testid="study-error">
                    {{ failure.message }}
                    @if (failure.settingsLink) {
                      <a routerLink="/settings">Open Settings</a>
                    }
                  </p>
                }
              }
            }
            @if (claudeState().phase !== 'loading') {
              <button type="button" class="mj-button" data-testid="study-ask" (click)="askClaude()">
                {{
                  claudeState().phase === 'done'
                    ? 'Ask Claude again'
                    : 'Ask Claude for a study plan'
                }}
              </button>
            }
          </div>
        }
      </section>

      <!-- M6.1, AC-P1: per-skill accuracy over the last 50 and 200 answers. -->
      <section class="mj-card" aria-labelledby="mj-accuracy" data-testid="accuracy">
        <h2 id="mj-accuracy">Accuracy</h2>
        <p class="muted">
          Your most recent answers in each skill. A game decision counts when the coach graded it.
        </p>
        @if (stats(); as s) {
          <table class="accuracy">
            <caption class="mj-sr-only">
              Accuracy per skill, over your last 50 and last 200 answers
            </caption>
            <thead>
              <tr>
                <th scope="col">Skill</th>
                <th scope="col">Last 50</th>
                <th scope="col">Last 200</th>
              </tr>
            </thead>
            <tbody>
              @for (row of s.skills; track row.skill) {
                <tr [attr.data-testid]="'accuracy-' + row.skill">
                  <th scope="row">{{ skillName(row.skill) }}</th>
                  @for (window of [row.last50, row.last200]; track $index) {
                    <td [attr.data-testid]="$index === 0 ? 'last50' : 'last200'">
                      @if (window.answered === 0) {
                        <span class="none">none yet</span>
                      } @else {
                        <!-- &ngsp; keeps a space a screen reader reads between the two. -->
                        <b>{{ percent(window) }}</b
                        >&ngsp;<span class="of">{{ window.correct }} of {{ window.answered }}</span>
                      }
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        } @else {
          <p class="muted">Counting your answers…</p>
        }
      </section>

      <!-- M6.1: the Leitner boxes (SPEC.md §7.2). -->
      <section class="mj-card" aria-labelledby="mj-boxes" data-testid="boxes">
        <h2 id="mj-boxes">Review boxes</h2>
        @if (boxes(); as b) {
          @if (b.total === 0) {
            <p data-testid="boxes-empty">
              No cards yet. A wrong drill answer, or a discard the coach marks as a slip in a game,
              becomes a card in box 1, and comes back the next day.
            </p>
          } @else {
            <p class="muted">
              A right answer moves a card up a box and puts it away for longer; a wrong one sends it
              back to box 1. From box 5, a right answer retires it as mastered.
            </p>
            <ul class="boxes">
              @for (count of b.boxes; track $index) {
                <li [attr.data-testid]="'box-' + ($index + 1)">
                  <span class="name">Box {{ $index + 1 }}</span>
                  <b>{{ count }}</b>
                  <span class="every">{{ every($index) }}</span>
                </li>
              }
              <li class="mastered" data-testid="box-mastered">
                <span class="name">Mastered</span>
                <b>{{ b.mastered }}</b>
                <span class="every">done</span>
              </li>
            </ul>
            <div class="due-row">
              <p data-testid="boxes-due">
                <b>{{ b.due }}</b> {{ b.due === 1 ? 'card is' : 'cards are' }} due now, of
                {{ b.total }} in all.
              </p>
              @if (b.due > 0) {
                <a
                  class="mj-button"
                  routerLink="/drills/play"
                  [queryParams]="dueQuery(b.due)"
                  data-testid="boxes-review"
                  >Review them</a
                >
              }
            </div>
          }
        } @else {
          <p class="muted">Counting your cards…</p>
        }
      </section>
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

    .next {
      display: grid;
      gap: 0.85rem;
    }

    h2 {
      margin: 0;
    }

    p {
      margin: 0;
    }

    .by,
    .muted,
    .reason {
      color: var(--muted);
    }

    .by {
      font-size: 13px;
    }

    .focus {
      display: grid;
      gap: 0.85rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .focus li,
    .focus-one {
      display: grid;
      gap: 0.4rem;
      justify-items: start;
      padding: 0.85rem 1rem;
      border-radius: 20px;
      background: var(--well);
    }

    .claude {
      display: grid;
      gap: 0.6rem;
      justify-items: start;
      padding-block-start: 0.6rem;
      border-block-start: 2px dotted var(--dots);
    }

    .error {
      color: var(--berry);
      font-weight: 700;
    }

    .error a {
      color: var(--plum);
      margin-inline-start: 6px;
    }

    .mj-card:not(.next) {
      display: grid;
      gap: 0.75rem;
    }

    .accuracy {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0 6px;
      font-variant-numeric: tabular-nums;
    }

    .accuracy th,
    .accuracy td {
      padding: 0.55rem 0.75rem;
      text-align: start;
      vertical-align: baseline;
    }

    .accuracy thead th {
      padding-block: 0 0.1rem;
      font-size: 13px;
      font-weight: 700;
      color: var(--muted);
    }

    .accuracy tbody th,
    .accuracy tbody td {
      background: var(--well);
    }

    .accuracy tbody th {
      border-radius: 16px 0 0 16px;
      font-weight: 800;
    }

    .accuracy tbody td:last-child {
      border-radius: 0 16px 16px 0;
    }

    .accuracy b {
      font-size: 17px;
      font-weight: 800;
    }

    .of,
    .none {
      display: block;
      font-size: 13px;
      color: var(--muted);
    }

    .boxes {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(5.5rem, 1fr));
      gap: 8px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .boxes li {
      display: grid;
      justify-items: center;
      gap: 2px;
      padding: 0.6rem 0.4rem;
      border-radius: 18px;
      background: var(--well);
      text-align: center;
      line-height: 1.25;
    }

    .boxes .mastered {
      background: var(--jade-soft);
    }

    .boxes .name {
      font-size: 13px;
      font-weight: 700;
    }

    .boxes b {
      font-size: 24px;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
    }

    .boxes .every {
      font-size: 13px;
      color: var(--muted);
    }

    .due-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
    }

    /* 360 px: the skill column takes what the two counts leave. */
    @media (max-width: 420px) {
      .accuracy th,
      .accuracy td {
        padding-inline: 0.55rem;
      }
    }
  `,
})
export class ProgressComponent implements OnInit {
  private readonly storage = inject(StorageService);
  protected readonly claude = inject(ClaudeCoachService);

  protected readonly stats = signal<StudyStats | null>(null);
  protected readonly boxes = signal<BoxCounts | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly claudeState = signal<ClaudeState>({ phase: 'idle' });

  protected readonly rule = computed<FocusItem | null>(() => {
    const stats = this.stats();
    return stats === null ? null : whatNext(stats);
  });

  protected readonly claudeSummary = computed(() => {
    const state = this.claudeState();
    return state.phase === 'done' ? state.summary : null;
  });

  protected readonly claudeEarlier = computed(() => {
    const state = this.claudeState();
    return state.phase === 'done' && state.earlier;
  });

  protected readonly claudeFailure = computed(() => {
    const state = this.claudeState();
    return state.phase === 'failed' ? state.failure : null;
  });

  private controller: AbortController | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.controller?.abort());
  }

  ngOnInit(): void {
    void this.load();
  }

  protected title(item: FocusItem): string {
    return `${DRILL_TITLES[item.drillType]} drill`;
  }

  protected skillName(skill: Skill): string {
    return skill === 'game' ? 'Game decisions' : DRILL_TITLES[skill];
  }

  /** Whole percent, as the rule's reason writes it (`coach/study.ts`). */
  protected percent(window: AccuracyWindow): string {
    return percentOf(window.correct, window.answered);
  }

  /** How long a right answer puts a card in box `index + 1` away for. */
  protected every(index: number): string {
    const days = LEITNER_DAYS[index] ?? 0;
    return days === 1 ? 'every day' : `${String(days)} days`;
  }

  /** The cards due, in one review: the session Home's *Due for review* starts (AC-H2). */
  protected dueQuery(due: number): Record<string, string> {
    return sessionQuery({
      source: 'mistakes',
      type: 'mixed',
      length: Math.min(MAX_REVIEW, Math.max(1, due)),
    });
  }

  /** The preset as a drill session's URL query. */
  protected query(item: FocusItem): Record<string, string> {
    return item.source === 'mistakes'
      ? sessionQuery({ source: 'mistakes', type: item.drillType, length: SESSION_LENGTH })
      : sessionQuery({
          source: 'generated',
          type: item.drillType,
          difficulty: item.difficulty,
          length: SESSION_LENGTH,
          seed: null,
        });
  }

  protected async askClaude(): Promise<void> {
    const stats = this.stats();
    if (stats === null || this.claudeState().phase === 'loading') return;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.claudeState.set({ phase: 'loading' });
    const outcome = await this.claude.studySummary(stats, controller.signal);
    if (this.controller !== controller) return;
    this.controller = null;
    this.claudeState.set(
      outcome.ok
        ? { phase: 'done', summary: outcome.summary, earlier: false }
        : { phase: 'failed', failure: outcome.failure },
    );
  }

  private async load(): Promise<void> {
    try {
      const [attempts, decisions, cards] = await Promise.all([
        this.storage.listAttempts(),
        this.storage.allDecisions(),
        this.storage.allCards(),
      ]);
      const positions = new Map(cards.map((card) => [card.id, card.position]));
      const now = Date.now();
      const due = Object.fromEntries(DRILL_TYPES.map((type) => [type, 0])) as Record<
        DrillType,
        number
      >;
      for (const card of dueCards(cards, now)) due[card.drillType]++;
      this.boxes.set(boxCounts(cards, now));
      this.stats.set(
        studyStats({
          attempts,
          decisions: decisions.map((d) => ({
            at: d.at,
            verdicts: d.verdicts,
            position: d.cardId === undefined ? null : (positions.get(d.cardId) ?? null),
          })),
          due,
        }),
      );
    } catch (error) {
      // Still a suggestion with a button (AC-P2): the one for a learner with no answers yet.
      this.loadError.set(
        `Your answers could not be read in this browser, so this suggestion starts from zero. (${error instanceof Error ? error.message : String(error)})`,
      );
      const none = Object.fromEntries(DRILL_TYPES.map((type) => [type, 0])) as Record<
        DrillType,
        number
      >;
      this.stats.set(studyStats({ attempts: [], decisions: [], due: none }));
      this.boxes.set(boxCounts([], Date.now()));
    }
    this.restoreSummary();
  }

  /**
   * A summary Claude gave earlier in this session, shown again with its presets checked against
   * today's due cards. Only while the learner has a key, and only if they have not asked anew.
   */
  private restoreSummary(): void {
    const kept = this.claude.lastSummary();
    const stats = this.stats();
    if (kept === null || stats === null || !this.claude.available()) return;
    if (this.claudeState().phase !== 'idle') return;
    this.claudeState.set({
      phase: 'done',
      summary: { ...kept, focus: repairFocus(kept.focus, stats) },
      earlier: true,
    });
  }
}
