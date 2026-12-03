import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import type { OnInit } from '@angular/core';
import { Router } from '@angular/router';

import { DIFFICULTIES } from '@coach/drill.js';
import type { Difficulty } from '@coach/drill.js';

import { StorageService } from '@core/storage/storage.service';

import { BackLinkComponent } from '@shared/nav/back-link.component';

import { CURATED_SETS } from './curated-sets';
import { DrillService } from './drill.service';
import { DRILL_BLURBS, DRILL_TITLES, SESSION_LENGTHS, newSeed, sessionQuery } from './session-spec';
import type { DrillChoice, SessionSpec } from './session-spec';

type SourceChoice = 'generated' | 'mistakes' | 'curated';

const CHOICES: readonly DrillChoice[] = ['mixed', 'efficiency', 'waits', 'scoring', 'defense'];

const DIFFICULTY_NOTES: Readonly<Record<Difficulty, string>> = {
  easy: 'One answer stands out.',
  normal: 'The usual mix.',
  hard: 'Close calls and tricky shapes.',
};

/** How long the choice has to sit still before its first problem is started. */
const PREFETCH_DELAY_MS = 150;

/**
 * Drill setup (M3.4): type, source, difficulty and length, then *Start*.
 *
 * The choices are native radio groups — arrow keys move within a group, Tab between groups — so
 * the screen works the same by keyboard as by touch (AC-D8). *Start* is a link carrying the whole
 * session in its URL, seed included.
 *
 * **The first problem starts while the learner chooses** (AC-D4). The seed is picked here, and
 * whenever a generated choice settles, the worker starts making that choice's first problem; the
 * session page asks for the same run and finds it under way, or done.
 */
@Component({
  selector: 'mj-drill-setup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BackLinkComponent],
  host: { '[attr.data-testid]': '"drill-setup"' },
  template: `
    <main class="mj-page">
      <header class="top">
        <mj-back-link />
        <h1>Drills</h1>
        <p class="lede">
          Short problems with instant feedback: discard efficiency, waits, scoring and defense.
        </p>
      </header>

      <form class="mj-card setup" (submit)="$event.preventDefault()">
        <fieldset>
          <legend>Source</legend>
          <div class="chips">
            @for (option of sources(); track option.value) {
              <label class="chip">
                <input
                  type="radio"
                  name="source"
                  [value]="option.value"
                  [checked]="source() === option.value"
                  [attr.data-testid]="'source-' + option.value"
                  (change)="source.set(option.value)"
                />
                <span>{{ option.label }}</span>
              </label>
            }
          </div>
        </fieldset>

        @if (source() !== 'curated') {
          <fieldset>
            <legend>Drill</legend>
            <div class="chips">
              @for (choice of choices; track choice) {
                <label class="chip">
                  <input
                    type="radio"
                    name="type"
                    [value]="choice"
                    [checked]="type() === choice"
                    [attr.data-testid]="'type-' + choice"
                    (change)="type.set(choice)"
                  />
                  <span>{{ titles[choice] }}</span>
                </label>
              }
            </div>
            <p class="note" data-testid="type-blurb">{{ typeBlurb() }}</p>
          </fieldset>
        }

        @if (source() === 'generated') {
          <fieldset>
            <legend>Difficulty</legend>
            <div class="chips">
              @for (level of difficulties; track level) {
                <label class="chip">
                  <input
                    type="radio"
                    name="difficulty"
                    [value]="level"
                    [checked]="difficulty() === level"
                    [attr.data-testid]="'difficulty-' + level"
                    (change)="difficulty.set(level)"
                  />
                  <span>{{ difficultyLabels[level] }}</span>
                </label>
              }
            </div>
            <p class="note">{{ difficultyNotes[difficulty()] }}</p>
          </fieldset>
        }

        @if (source() !== 'curated') {
          <fieldset>
            <legend>{{ source() === 'mistakes' ? 'At most' : 'Length' }}</legend>
            <div class="chips">
              @for (n of lengths; track n) {
                <label class="chip">
                  <input
                    type="radio"
                    name="length"
                    [value]="n"
                    [checked]="length() === n"
                    [attr.data-testid]="'length-' + n"
                    (change)="length.set(n)"
                  />
                  <span>{{ n }}</span>
                </label>
              }
            </div>
          </fieldset>
        }

        @if (source() === 'curated') {
          <fieldset>
            <legend>Set</legend>
            <div class="sets">
              @for (set of sets; track set.id) {
                <label class="set">
                  <input
                    type="radio"
                    name="set"
                    [value]="set.id"
                    [checked]="setId() === set.id"
                    [attr.data-testid]="'set-' + set.id"
                    (change)="setId.set(set.id)"
                  />
                  <span class="set-text">
                    <b>{{ set.title }}</b>
                    <span>{{ set.description }}</span>
                    <span class="muted" [attr.data-testid]="'set-progress-' + set.id">
                      {{ set.size }} problems · {{ rightIn(set.id) }} answered right
                    </span>
                  </span>
                </label>
              }
            </div>
          </fieldset>
        }

        @if (source() === 'mistakes' && due() === 0) {
          <p class="note" data-testid="mistakes-empty">
            Nothing is due. A wrong answer becomes a card here, due the next day.
          </p>
        }

        <div class="row">
          <!-- A real link (it opens in a new tab), whose click reads the choices as they are now:
               the href follows them a frame later, and a choice made and started within one frame
               must still start what was chosen. -->
          <a
            class="mj-button primary"
            [href]="startHref()"
            data-testid="drill-start"
            (click)="start($event)"
            >Start</a
          >
        </div>
      </form>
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

    .setup {
      display: grid;
      gap: 1.25rem;
    }

    fieldset {
      margin: 0;
      padding: 0;
      border: 0;
      min-width: 0;
      display: grid;
      gap: 0.5rem;
    }

    legend {
      padding: 0;
      margin-block-end: 0.5rem;
      font-weight: 800;
    }

    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    /* A native radio, drawn as a Mochi chip: the input stays focusable and keeps the arrow keys. */
    .chip {
      position: relative;
      display: inline-flex;
      align-items: center;
      min-height: 44px;
      padding: 0 16px;
      border-radius: 999px;
      background: var(--well);
      font-weight: 700;
      cursor: pointer;
    }

    .chip input,
    .set input {
      position: absolute;
      opacity: 0;
      inset: 0;
      margin: 0;
      cursor: pointer;
    }

    .chip:has(input:checked),
    .set:has(input:checked) {
      background: var(--butter);
      color: var(--face-ink);
    }

    .chip:has(input:focus-visible),
    .set:has(input:focus-visible) {
      outline: 3px solid var(--plum);
      outline-offset: 3px;
    }

    .note,
    .muted {
      color: var(--muted);
      font-size: 14px;
    }

    .set:has(input:checked) .muted {
      color: var(--face-ink);
    }

    .sets {
      display: grid;
      gap: 8px;
    }

    .set {
      position: relative;
      display: block;
      padding: 12px 16px;
      border-radius: 20px;
      background: var(--well);
      cursor: pointer;
    }

    .set-text {
      display: grid;
      gap: 2px;
    }

    .row {
      display: flex;
      gap: 0.75rem;
      padding-block-end: 4px;
    }
  `,
})
export class DrillSetupComponent implements OnInit {
  private readonly drills = inject(DrillService);
  private readonly router = inject(Router);
  private readonly storage = inject(StorageService);

  protected readonly choices = CHOICES;
  protected readonly titles = DRILL_TITLES;
  protected readonly difficulties = DIFFICULTIES;
  protected readonly difficultyNotes = DIFFICULTY_NOTES;
  protected readonly difficultyLabels: Readonly<Record<Difficulty, string>> = {
    easy: 'Easy',
    normal: 'Normal',
    hard: 'Hard',
  };
  protected readonly lengths = SESSION_LENGTHS;
  protected readonly sets = CURATED_SETS;

  protected readonly source = signal<SourceChoice>('generated');
  protected readonly type = signal<DrillChoice>('mixed');
  protected readonly difficulty = signal<Difficulty>('normal');
  protected readonly length = signal<number>(10);
  protected readonly setId = signal(CURATED_SETS[0]!.id);
  protected readonly due = signal(0);
  private readonly progress = signal<ReadonlyMap<string, number>>(new Map());

  /** Picked once per visit: the seed *Start* carries, and the one the first problem is made from. */
  private readonly seed = newSeed();

  protected readonly sources = computed(() => [
    { value: 'generated' as const, label: 'Generated' },
    {
      value: 'mistakes' as const,
      label: this.due() > 0 ? `My mistakes (${String(this.due())} due)` : 'My mistakes',
    },
    { value: 'curated' as const, label: 'Curated set' },
  ]);

  protected readonly typeBlurb = computed(() => {
    const type = this.type();
    return type === 'mixed' ? 'All four, in turn.' : DRILL_BLURBS[type];
  });

  protected readonly spec = computed<SessionSpec>(() => {
    switch (this.source()) {
      case 'generated':
        return {
          source: 'generated',
          type: this.type(),
          difficulty: this.difficulty(),
          length: this.length(),
          seed: this.seed,
        };
      case 'mistakes':
        return { source: 'mistakes', type: this.type(), length: this.length() };
      case 'curated':
        return { source: 'curated', set: this.setId() };
    }
  });

  protected readonly query = computed(() => sessionQuery(this.spec()));

  protected readonly startHref = computed(() =>
    this.router.serializeUrl(
      this.router.createUrlTree(['/drills/play'], { queryParams: this.query() }),
    ),
  );

  /** Start what is chosen now. A modified click is left to the browser: a new tab or window. */
  protected start(event: MouseEvent): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    void this.router.navigate(['/drills/play'], { queryParams: this.query() });
  }

  constructor() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
    });
    effect(() => {
      const spec = this.spec();
      clearTimeout(timer);
      if (spec.source !== 'generated') return;
      timer = setTimeout(() => {
        this.drills.prefetch(this.seed, spec.type, spec.difficulty);
      }, PREFETCH_DELAY_MS);
    });
  }

  ngOnInit(): void {
    // A browser without IndexedDB still gets a working setup: nothing due, no progress.
    this.drills
      .due()
      .then((cards) => {
        this.due.set(cards.length);
      })
      .catch(() => undefined);
    this.storage
      .allCuratedProgress()
      .then((records) => {
        const right = new Map<string, number>();
        for (const record of records) {
          if (record.best.correct) right.set(record.setId, (right.get(record.setId) ?? 0) + 1);
        }
        this.progress.set(right);
      })
      .catch(() => undefined);
  }

  protected rightIn(setId: string): number {
    return this.progress().get(setId) ?? 0;
  }
}
