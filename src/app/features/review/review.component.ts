import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import type { OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';

import { positionFromView } from '@coach/position.js';
import { GRADE_WORDS, gradeTone } from '@coach/voice.js';
import type { Grade } from '@coach/verdict.js';
import type { TileStr } from '@contracts/tiles';

import type { CoachSubject } from '@core/claude/prompt';
import type { DecisionRecord, GameRecord } from '@core/storage/schema';
import { StorageService } from '@core/storage/storage.service';

import { GameCoachService } from '@features/game/game-coach.service';
import { replayGame } from '@features/game/table/game-log';
import type { GameLog } from '@features/game/table/game-log';
import { LENGTH_WORDS } from '@features/game/setup/setup-options';
import { ReplayComponent } from '@features/replay/replay.component';
import { ReplayStore } from '@features/replay/replay.store';

import { ClaudeCoachComponent } from '@shared/coach/claude-coach.component';
import { CoachBubbleComponent } from '@shared/coach/coach-bubble.component';
import { BackLinkComponent } from '@shared/nav/back-link.component';
import { readHistoryState, writeHistoryState } from '@shared/nav/history-state';

import { GRADE_ORDER, cursorBefore, moveLabel, summarize, timeline } from './review-summary';
import type { TimelineEntry } from './review-summary';

type Phase = 'loading' | 'missing' | 'unfinished' | 'failed' | 'ready';

/** **[L.8, A34]** The history-state key holding where this entry's review stood. */
export const REVIEW_STATE_KEY = 'mjReview';

/** Where a review stood: the decision on the board and the two toggles. */
export interface ReviewPlace {
  game: string;
  decision: number | null;
  mistakesOnly: boolean;
  showAll: boolean;
}

/** A kept place for `game`, or `null`: another game's, or nothing that reads as one. */
export function reviewPlaceFor(value: unknown, game: string): ReviewPlace | null {
  if (value === null || typeof value !== 'object') return null;
  const place = value as Partial<ReviewPlace>;
  if (place.game !== game) return null;
  const decision = place.decision;
  if (decision != null && !Number.isInteger(decision)) return null;
  return {
    game,
    decision: decision ?? null,
    mistakesOnly: place.mistakesOnly === true,
    showAll: place.showAll === true,
  };
}

/**
 * Review (M4.7, `SPEC.md` §7.4, A8): a finished game, every decision graded.
 *
 * - **Summary**: decisions graded, each grade's count, efficiency accuracy, deal-ins (and how many
 *   were avoidable), missed wins.
 * - **Timeline**: every decision with its grade, and *Mistakes only* (AC-R2).
 * - **The board at the decision**, from your seat, on the replay viewer; *Show all hands* reveals
 *   the others (AC-R3) and changes no verdict — verdicts are stored, and were computed from your
 *   view alone (A15).
 * - **The verdict card**: Mochi's bubble, with the better cut ringed on the board (AC-R1).
 *
 * The game is replayed from its stored action list (`replayGame`); a decision the game did not get
 * round to grading is graded now and stored (AC-G3). Only a game that is over is reviewed: one still
 * being played is resumed instead, so *Show all hands* can never show a live opponent's hand.
 *
 * **Back comes back** (L.8, A34, AC-R6): the selected decision, *Mistakes only* and *Show all
 * hands* are kept in the history entry's state, so leaving (for Settings from a Claude failure, or
 * for any other page) and pressing Back, or reloading, opens on them again. A fresh visit opens on the
 * first slip, as before.
 */
@Component({
  selector: 'mj-review',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BackLinkComponent,
    ClaudeCoachComponent,
    CoachBubbleComponent,
    ReplayComponent,
    RouterLink,
  ],
  providers: [ReplayStore],
  host: { class: 'mj-review', '[attr.data-testid]': '"review"' },
  template: `
    @switch (phase()) {
      @case ('ready') {
        <main class="layout" aria-labelledby="review-title">
          <mj-replay
            class="board"
            [showSeats]="false"
            [showBack]="false"
            [betterTile]="betterTile()"
          />

          <aside class="panel" aria-label="Review">
            <header class="top">
              <mj-back-link />
              <h1 id="review-title">Review</h1>
              <p class="muted" data-testid="review-meta">
                {{ date() }} · {{ lengthWord() }}
                @if (practice()) {
                  · <span class="tag practice" data-testid="review-practice">practice</span>
                }
              </p>
            </header>

            <section
              class="mj-card summary"
              aria-labelledby="review-summary"
              data-testid="review-summary"
            >
              <h2 id="review-summary">Summary</h2>
              <p data-testid="summary-graded">
                <b>{{ summary().graded }}</b> of {{ summary().decisions }} decisions graded
              </p>
              <ul class="counts">
                @for (count of gradeCounts(); track count.grade) {
                  <li [attr.data-testid]="'count-' + count.grade" [attr.data-tone]="count.tone">
                    <b>{{ count.n }}</b> {{ count.word }}
                  </li>
                }
              </ul>
              <dl class="facts">
                <div>
                  <dt>Efficiency</dt>
                  <dd data-testid="summary-efficiency">
                    @if (summary().efficiencyAccuracy; as accuracy) {
                      {{ percent(accuracy) }} best or good
                    } @else if (summary().efficiencyCount > 0) {
                      0% best or good
                    } @else {
                      no efficiency decisions
                    }
                  </dd>
                </div>
                <div>
                  <dt>Deal-ins</dt>
                  <dd data-testid="summary-deal-ins">
                    {{ summary().dealIns }}
                    @if (summary().dealIns > 0) {
                      ({{ summary().avoidableDealIns }} avoidable)
                    }
                  </dd>
                </div>
                <div>
                  <dt>Missed wins</dt>
                  <dd data-testid="summary-missed-wins">{{ summary().missedWins }}</dd>
                </div>
              </dl>
            </section>

            <div class="toggles">
              <label class="toggle">
                <input
                  type="checkbox"
                  data-testid="mistakes-only"
                  [checked]="mistakesOnly()"
                  (change)="setMistakesOnly($any($event.target).checked)"
                />
                <span>Mistakes only</span>
              </label>
              <label class="toggle">
                <input
                  type="checkbox"
                  data-testid="show-all-hands"
                  [checked]="showAll()"
                  (change)="setShowAll($any($event.target).checked)"
                />
                <span>Show all hands</span>
              </label>
            </div>

            <section class="timeline" aria-labelledby="review-timeline">
              <h2 id="review-timeline">Your decisions</h2>
              @if (shown().length === 0) {
                <p class="muted" data-testid="timeline-empty">
                  {{ mistakesOnly() ? 'No mistakes in this game.' : 'No decisions in this game.' }}
                </p>
              } @else {
                <ol class="items">
                  @for (entry of shown(); track entry.record.id) {
                    <li>
                      <button
                        type="button"
                        class="item"
                        data-testid="timeline-item"
                        [attr.data-action-index]="entry.record.actionIndex"
                        [attr.data-grade]="entry.grade ?? 'none'"
                        [attr.aria-pressed]="selected() === entry.record.actionIndex"
                        (click)="select(entry)"
                      >
                        <span class="hand">{{ entry.hand }}</span>
                        <span class="move">{{ entry.move }}</span>
                        <span class="badge" [attr.data-tone]="tone(entry.grade)">
                          {{ entry.grade === null ? 'not graded' : gradeWord(entry.grade) }}
                        </span>
                      </button>
                    </li>
                  }
                </ol>
              }
            </section>

            <section class="card" aria-label="Verdict" data-testid="review-card">
              @if (selectedRecord(); as record) {
                @if (record.verdicts.length > 0) {
                  <!-- Every verdict, worst first: a dama discard's riichi note sits under its
                       efficiency grade (§6.5), and would never show if only the first did. -->
                  @for (verdict of record.verdicts; track $index) {
                    <mj-coach-bubble [verdict]="verdict" />
                  }
                  <!-- M5.5–M5.6: Claude under the verdicts, only with a key (A10). -->
                  @if (claudeSubject(); as subject) {
                    <mj-claude-coach [subject]="subject" />
                  }
                } @else {
                  <p class="mj-card muted" data-testid="review-ungraded">
                    {{ movePhrase(record) }}: not graded. The coach grades discards, calls and wins
                    on offer; a pass with nothing to win, a kan and a forced move have no better
                    choice to point to.
                  </p>
                }
                @if (record.hint !== undefined) {
                  <p class="muted" data-testid="review-hint">
                    You asked for a hint here.
                    {{
                      record.hint === null
                        ? 'The coach had no preference.'
                        : 'It said: ' + movePhrase({ choice: record.hint }) + '.'
                    }}
                  </p>
                }
              }
            </section>
          </aside>
        </main>
      }
      @case ('loading') {
        <main class="mj-page" aria-labelledby="review-title">
          <h1 id="review-title">Review</h1>
          <p class="muted" data-testid="review-loading">Replaying the game…</p>
        </main>
      }
      @case ('unfinished') {
        <main class="mj-page" aria-labelledby="review-title">
          <mj-back-link />
          <h1 id="review-title">Review</h1>
          <p data-testid="review-unfinished">
            This game is still being played. Finish it, and its review is here.
          </p>
          <a class="mj-button primary" routerLink="/play">Resume it</a>
        </main>
      }
      @case ('missing') {
        <main class="mj-page" aria-labelledby="review-title">
          <mj-back-link />
          <h1 id="review-title">Review</h1>
          <p data-testid="review-missing">
            There is no game with this address in this browser. It may have been deleted.
          </p>
          <a class="mj-button" routerLink="/games">All games</a>
        </main>
      }
      @case ('failed') {
        <main class="mj-page" aria-labelledby="review-title">
          <mj-back-link />
          <h1 id="review-title">Review</h1>
          <p role="alert" data-testid="review-failed">
            This game could not be reviewed: {{ error() }}
          </p>
        </main>
      }
    }
  `,
  styles: `
    :host {
      display: block;
    }

    .layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(320px, 400px);
      height: 100dvh;
      overflow: hidden;
    }

    .board {
      height: 100dvh;
      min-width: 0;
    }

    .panel {
      display: grid;
      align-content: start;
      gap: 14px;
      min-width: 0;
      padding: 16px;
      overflow-y: auto;
      background: var(--bg);
    }

    @media (max-width: 899px), (orientation: portrait) {
      .layout {
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: auto auto;
        height: auto;
        overflow: visible;
      }

      .board {
        height: 68dvh;
      }

      .panel {
        overflow: visible;
      }
    }

    .top {
      display: grid;
      gap: 6px;
      justify-items: start;
    }

    h1 {
      margin: 0;
      font-size: 26px;
    }

    h2 {
      margin: 0 0 8px;
      font-size: 17px;
    }

    .muted {
      margin: 0;
      color: var(--muted);
      font-size: 14px;
    }

    .summary p {
      margin: 0 0 8px;
    }

    .counts {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 0 0 10px;
      padding: 0;
      list-style: none;
    }

    .counts li,
    .badge,
    .tag {
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--well);
      font-size: 13px;
      font-weight: 700;
    }

    [data-tone='slip'] {
      background: var(--berry-soft);
      color: var(--berry);
    }

    [data-tone='good'] {
      background: var(--jade-soft);
      color: var(--jade);
    }

    .tag.practice {
      background: var(--butter);
      color: var(--face-ink);
    }

    .facts {
      display: grid;
      gap: 4px;
      margin: 0;
    }

    .facts div {
      display: flex;
      justify-content: space-between;
      gap: 10px;
    }

    .facts dt {
      color: var(--muted);
    }

    .facts dd {
      margin: 0;
      font-weight: 700;
    }

    .toggles {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .toggle {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: 44px;
      padding: 0 14px;
      border-radius: 999px;
      background: var(--well);
      font-weight: 700;
      cursor: pointer;
    }

    .toggle input {
      width: 24px;
      height: 24px;
      margin: 0;
      accent-color: var(--go);
    }

    .toggle:has(input:checked) {
      background: var(--butter);
      color: var(--face-ink);
    }

    .toggle:has(input:focus-visible) {
      outline: 3px solid var(--plum);
      outline-offset: 3px;
    }

    .items {
      display: grid;
      gap: 6px;
      max-height: 40dvh;
      margin: 0;
      padding: 0;
      overflow-y: auto;
      list-style: none;
    }

    .item {
      display: grid;
      grid-template-columns: 5.5rem minmax(0, 1fr) auto;
      align-items: center;
      gap: 8px;
      width: 100%;
      min-height: 44px;
      padding: 6px 12px;
      border: 0;
      border-radius: 16px;
      background: var(--card);
      color: var(--plum);
      font: 600 14px/1.2 var(--font);
      text-align: start;
      cursor: pointer;
    }

    .item[aria-pressed='true'] {
      outline: 3px solid var(--butter);
      outline-offset: -3px;
    }

    .hand {
      color: var(--muted);
    }

    .card {
      display: grid;
      gap: 8px;
    }
  `,
})
export class ReviewComponent implements OnInit {
  private readonly storage = inject(StorageService);
  private readonly coach = inject(GameCoachService);
  private readonly replay = inject(ReplayStore);
  private readonly location = inject(Location);
  private destroyed = false;

  /** The game's id, from the route (`withComponentInputBinding`) or set directly in a test. */
  readonly id = input.required<string>();

  protected readonly phase = signal<Phase>('loading');
  protected readonly error = signal<string | null>(null);
  private readonly record = signal<GameRecord | null>(null);
  private readonly log = signal<GameLog | null>(null);
  private readonly decisions = signal<DecisionRecord[]>([]);

  protected readonly mistakesOnly = signal(false);
  protected readonly showAll = signal(false);
  protected readonly selected = signal<number | null>(null);

  protected readonly summary = computed(() => {
    const log = this.log();
    return log === null ? summarize(EMPTY_LOG, []) : summarize(log, this.decisions());
  });

  protected readonly entries = computed<TimelineEntry[]>(() => {
    const log = this.log();
    return log === null ? [] : timeline(log, this.decisions());
  });

  protected readonly shown = computed(() =>
    this.mistakesOnly() ? this.entries().filter((entry) => entry.fault) : this.entries(),
  );

  protected readonly selectedRecord = computed<DecisionRecord | null>(() => {
    const index = this.selected();
    return this.decisions().find((record) => record.actionIndex === index) ?? null;
  });

  /**
   * What Claude is asked about (M5.5): the position from the learner's own view at the decision —
   * the one the verdicts were computed from, never *Show all hands*' (A15) — the move, and every
   * verdict on it.
   */
  protected readonly claudeSubject = computed<CoachSubject | null>(() => {
    const record = this.selectedRecord();
    const decision = this.log()?.decisions.find((d) => d.actionIndex === record?.actionIndex);
    if (record === null || decision === undefined || record.verdicts.length === 0) return null;
    try {
      return {
        context: 'game',
        position: positionFromView(decision.view),
        choice: `chose: ${moveLabel(record.choice)}`,
        verdicts: record.verdicts,
      };
    } catch {
      // A view with no seat or hand has no position to talk about; the verdict card still shows.
      return null;
    }
  });

  protected readonly gradeCounts = computed(() =>
    GRADE_ORDER.flatMap((grade) => {
      const n = this.summary().counts[grade] ?? 0;
      return n === 0 ? [] : [{ grade, n, word: GRADE_WORDS[grade], tone: this.tone(grade) }];
    }),
  );

  protected readonly betterTile = computed<TileStr | null>(() => {
    const verdict = this.selectedRecord()?.verdict;
    if (verdict == null) return null;
    switch (verdict.kind) {
      case 'efficiency':
      case 'defense':
      case 'dominated-discard':
        return verdict.better?.[0] ?? null;
      default:
        return null;
    }
  });

  protected readonly practice = computed(() => (this.record()?.takebacks ?? 0) > 0);
  protected readonly lengthWord = computed(() => {
    const record = this.record();
    return record === null ? '' : LENGTH_WORDS[record.config.length];
  });
  protected readonly date = computed(() => {
    const record = this.record();
    return record === null
      ? ''
      : new Date(record.createdAt).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        });
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
    });
  }

  ngOnInit(): void {
    void this.load();
  }

  protected select(entry: TimelineEntry): void {
    const log = this.log();
    if (log === null) return;
    this.selected.set(entry.record.actionIndex);
    this.replay.pause();
    this.replay.seek(cursorBefore(log, entry.record.actionIndex));
    this.remember();
  }

  protected setShowAll(on: boolean): void {
    this.showAll.set(on);
    const seat = this.log()?.humanSeat ?? 0;
    this.replay.setViewer(on ? 'all' : seat);
    this.remember();
  }

  protected setMistakesOnly(on: boolean): void {
    this.mistakesOnly.set(on);
    this.remember();
  }

  /** Keep where the review stands in this history entry (L.8), for Back and a reload. */
  private remember(): void {
    if (this.phase() !== 'ready') return;
    const place: ReviewPlace = {
      game: this.id(),
      decision: this.selected(),
      mistakesOnly: this.mistakesOnly(),
      showAll: this.showAll(),
    };
    try {
      writeHistoryState(this.location, REVIEW_STATE_KEY, place);
    } catch {
      // No history to write to: Back has nothing to come back to, and the review still works.
    }
  }

  protected gradeWord(grade: Grade): string {
    return GRADE_WORDS[grade];
  }

  protected tone(grade: Grade | null): string {
    return grade === null ? 'none' : gradeTone(grade);
  }

  protected percent(value: number): string {
    return `${String(Math.round(value * 100))}%`;
  }

  protected movePhrase(record: Pick<DecisionRecord, 'choice'>): string {
    const move = moveLabel(record.choice);
    return move.charAt(0).toUpperCase() + move.slice(1);
  }

  private async load(): Promise<void> {
    // Read now, while this entry is the current one: the loading below can outlast the page.
    const placed = readHistoryState(this.location, REVIEW_STATE_KEY);
    try {
      const record = await this.storage.getGame(this.id());
      if (this.destroyed) return;
      if (record === undefined) {
        this.phase.set('missing');
        return;
      }
      this.record.set(record);
      if (record.status === 'in_progress') {
        this.phase.set('unfinished');
        return;
      }
      const log = replayGame({
        gameId: record.id,
        seed: record.seed,
        length: record.config.length,
        humanSeat: record.humanSeat,
        botLevel: record.config.botLevel,
        actions: record.actions,
      });
      const decisions = await this.coach.decisionsOf(log);
      // Left while loading: the current history entry is another page's, so write nothing.
      if (this.destroyed) return;
      this.log.set(log);
      this.decisions.set(decisions);
      this.replay.open(log);
      this.replay.setViewer(record.humanSeat);
      this.phase.set('ready');
      const entries = timeline(log, decisions);
      // L.8: Back, Forward or a reload of this entry opens where the review stood.
      const place = reviewPlaceFor(placed, record.id);
      if (place !== null) {
        this.mistakesOnly.set(place.mistakesOnly);
        if (place.showAll) this.setShowAll(true);
      }
      const kept = entries.find((entry) => entry.record.actionIndex === place?.decision);
      // Otherwise open on the first slip, the reason to be here; or on the first decision.
      const first = kept ?? entries.find((entry) => entry.fault) ?? entries[0];
      if (first !== undefined) this.select(first);
      else this.remember();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : String(error));
      this.phase.set('failed');
    }
  }
}

const EMPTY_LOG: GameLog = {
  gameId: '',
  seed: '',
  config: {} as GameLog['config'],
  players: [],
  humanSeat: null,
  events: [],
  hands: [],
  eventsBefore: [],
  decisions: [],
  placements: null,
};
