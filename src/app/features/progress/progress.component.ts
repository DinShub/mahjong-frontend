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

import { DRILL_TYPES } from '@coach/drill.js';
import type { DrillType } from '@coach/drill.js';
import { dueCards } from '@coach/srs.js';
import { studyStats, whatNext } from '@coach/study.js';
import type { FocusItem, StudyStats } from '@coach/study.js';

import { ClaudeCoachService } from '@core/claude/claude-coach.service';
import type { ClaudeFailure } from '@core/claude/claude-errors';
import { repairFocus } from '@core/claude/study-summary';
import type { StudySummary } from '@core/claude/study-summary';
import { StorageService } from '@core/storage/storage.service';

import { DRILL_TITLES, sessionQuery } from '@features/drills/session-spec';

import { BackLinkComponent } from '@shared/nav/back-link.component';

/** A focus item's session: ten problems, or up to ten of the cards due. */
const SESSION_LENGTH = 10;

type ClaudeState =
  | { phase: 'idle' }
  | { phase: 'loading' }
  | { phase: 'done'; summary: StudySummary; earlier: boolean }
  | { phase: 'failed'; failure: ClaudeFailure };

/**
 * Progress (`SPEC.md` §7.5). **[M5.7]** The *What next* panel; M6.1 adds per-skill accuracy over
 * 50 and 200 answers and the SRS boxes.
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

      <p class="muted" data-testid="progress-later">
        Coming next on this page: your accuracy per skill over your last 50 and 200 answers, and
        your review boxes.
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
  `,
})
export class ProgressComponent implements OnInit {
  private readonly storage = inject(StorageService);
  protected readonly claude = inject(ClaudeCoachService);

  protected readonly stats = signal<StudyStats | null>(null);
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
      const due = Object.fromEntries(DRILL_TYPES.map((type) => [type, 0])) as Record<
        DrillType,
        number
      >;
      for (const card of dueCards(cards, Date.now())) due[card.drillType]++;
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
