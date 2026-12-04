import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import type { OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

import type { ClientAction } from '@contracts/actions';
import { compareTileStr } from '@contracts/tiles';
import type { TileStr } from '@contracts/tiles';

import { ViewportService } from '@core/layout/viewport.service';
import { SettingsService } from '@core/settings/settings.service';
import { SoundService } from '@core/sound/sound.service';

import { TileSpriteService } from '@shared/tiles/tile-sprite.service';

import { CoachDockComponent } from './coach/coach-dock.component';
import { playGameSounds } from './game-sound';
import { PlayService } from './play.service';
import { setupFromQuery } from './setup/setup-options';
import { ActionBarComponent } from './input/action-bar.component';
import type { ActionKind } from './input/action-slots';
import { discardTiles, riichiTiles } from './input/action-slots';
import { PreSelectionComponent } from './input/pre-selection.component';
import { AgariOverlayComponent } from './overlays/agari-overlay.component';
import { GameEndOverlayComponent } from './overlays/game-end-overlay.component';
import { HandTransitionComponent } from './overlays/hand-transition.component';
import { LeaveGameComponent } from './overlays/leave-game.component';
import { LiveRegionComponent } from './overlays/live-region.component';
import { RyuukyokuOverlayComponent } from './overlays/ryuukyoku-overlay.component';
import { ACTION_BOX, COACH_BOX, PORTRAIT_COACH_BOX, boxStyle } from './render/board-layout';
import { BoardPortraitComponent } from './render/board-portrait.component';
import { BoardComponent } from './render/board.component';
import type { HandTile } from './render/hand.component';
import { StageComponent } from './render/stage.component';
import { GameStore } from './state/game.store';
import type { PreSelection } from './state/game.store';

/**
 * The game screen: store in, board and buttons out.
 *
 * **[S02]** The game is a `LocalTable` in this tab (`PlayService`). `/play` resumes the unfinished
 * game, or with none goes to the setup screen (`/play/new`, M4.1); `/play?seed=…` deals that seed,
 * and `/play?new=1` a fresh one. Either
 * query is dropped from the address once the game exists, so a reload resumes it instead of
 * dealing it again. There is no turn clock (`SPEC.md` §5.3).
 *
 * All the *policy* of input lives here rather than in the render components — one click or two,
 * what riichi mode allows, what a key does — because it is the part that has to agree with itself
 * across four different ways of doing the same thing (click, drag, keyboard, auto-button), and
 * because every one of them funnels into the same `submit()` with the same `promptId`.
 */
@Component({
  selector: 'mj-game',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ActionBarComponent,
    AgariOverlayComponent,
    BoardComponent,
    CoachDockComponent,
    BoardPortraitComponent,
    GameEndOverlayComponent,
    HandTransitionComponent,
    LeaveGameComponent,
    LiveRegionComponent,
    PreSelectionComponent,
    RyuukyokuOverlayComponent,
    StageComponent,
  ],
  host: {
    class: 'mj-game',
    '(window:keydown)': 'onKey($event)',
    '[attr.data-testid]': '"game"',
    // Which question is open, if any. A test that answers one waits for this to change before it
    // looks for the next, instead of clicking the tiles of a turn that has already been played.
    '[attr.data-prompt]': 'store.prompt()?.promptId ?? null',
  },
  template: `
    <!-- A11Y-08: one main landmark and one level-one heading, the same for both boards. -->
    <main class="game-main" aria-labelledby="game-title">
      <h1 id="game-title" class="mj-sr-only" data-testid="game-title">{{ heading() }}</h1>
      <mj-stage [class.portrait]="viewport.isPortrait()">
        @if (view(); as current) {
          @if (viewport.isPortrait()) {
            <mj-board-portrait
              [view]="current"
              [interactive]="store.canAct()"
              [selectableTiles]="selectableTiles()"
              [selectedSlot]="selectedSlot()"
              [deadlineProgress]="null"
              [uraIndicators]="store.uraIndicators()"
              [scoreDeltas]="store.scoreDeltas()"
              [flaggedDiscard]="flaggedDiscard()"
              [betterTile]="betterTile()"
              (pick)="onPick($event)"
              (dragDiscard)="onDragDiscard($event)"
            />
          } @else {
            <mj-board
              [view]="current"
              [interactive]="store.canAct()"
              [selectableTiles]="selectableTiles()"
              [selectedSlot]="selectedSlot()"
              [deadlineProgress]="null"
              [uraIndicators]="store.uraIndicators()"
              [scoreDeltas]="store.scoreDeltas()"
              [flaggedDiscard]="flaggedDiscard()"
              [betterTile]="betterTile()"
              (pick)="onPick($event)"
              (dragDiscard)="onDragDiscard($event)"
            />
          }

          <mj-coach-dock
            [style]="viewport.isPortrait() ? portraitCoachStyle : coachStyle"
            [flag]="play.flag()"
            [hint]="shownHint()"
            (takeBack)="takeBack()"
            (keepPlaying)="play.keepPlaying()"
            (closeHint)="hintClosed.set(shownHint()?.promptId ?? null)"
          />

          <!--
          The action bar comes before the auto-buttons in the DOM and is put back below them with
          CSS order. docs/07-frontend.md §7 fixes the focus order as hand left-to-right, then the
          action buttons — the toggles are a setting, not a move, and tabbing through three of them
          to reach Ron inside a five-second window is not a keyboard-playable game.
        -->
          <div
            class="controls"
            [class.portrait]="viewport.isPortrait()"
            [style]="viewport.isPortrait() ? portraitActionStyle : actionStyle"
          >
            <mj-action-bar
              [prompt]="store.prompt()"
              [riichiMode]="riichiMode()"
              [(expanded)]="chooser"
              (choose)="onAction($event)"
              (toggleRiichiMode)="riichiMode.set($event)"
            />
            <div class="clock-row">
              @if (play.practice()) {
                <span class="practice" data-testid="practice-badge">practice</span>
              }
              @if (play.coachMode() === 'hint-on-request' && store.canAct()) {
                <!-- M4.3: on your turn only, and once per question. -->
                <button
                  type="button"
                  class="hint-button"
                  data-testid="hint"
                  [disabled]="shownHint() !== null"
                  (click)="askHint()"
                >
                  Hint
                </button>
              }
              <mj-pre-selection [state]="store.preSelection()" (armToggled)="onToggle($event)" />
            </div>
          </div>

          @if (store.handTransition()) {
            <mj-hand-transition
              [round]="current.round"
              [kyoku]="current.kyoku"
              [honba]="current.honba"
            />
          }

          @if (store.lastAgari(); as agari) {
            <mj-agari-overlay
              [event]="agari"
              [players]="store.players()"
              (dismiss)="store.dismissOverlay()"
            />
          } @else {
            @if (store.lastRyuukyoku(); as draw) {
              <mj-ryuukyoku-overlay
                [event]="draw"
                [players]="store.players()"
                (dismiss)="store.dismissOverlay()"
              />
            }
          }

          @if (store.finalStandings(); as ended) {
            <mj-game-end-overlay
              [placements]="ended.placements"
              [players]="store.players()"
              [config]="current.config"
              [seed]="ended.seed"
              [reviewable]="true"
              (leave)="toHome()"
              (review)="toReview()"
            />
          }
        } @else if (play.status() === 'failed') {
          <div class="waiting" role="alert" data-testid="game-failed">
            <p>This game could not continue: {{ play.error() }}</p>
            <button type="button" class="primary" data-testid="game-new" (click)="newGame()">
              Start a new game
            </button>
          </div>
        } @else {
          <div class="waiting" data-testid="game-waiting">
            <span class="spinner" aria-hidden="true"></span>
            <p>Dealing…</p>
          </div>
        }

        <mj-leave-game
          [seated]="!store.isSpectator()"
          [confirming]="leaving()"
          (open)="leaving.set(true)"
          (dismiss)="leaving.set(false)"
          (confirm)="leaveGame()"
        />

        <mj-live-region
          [event]="store.lastEvent()"
          [players]="store.players()"
          [mySeat]="store.mySeat()"
        />
      </mj-stage>

      @if (store.actionError(); as error) {
        <p class="error" role="alert" data-testid="action-error">{{ error }}</p>
      } @else {
        @if (play.coachError(); as coachError) {
          <p class="error" role="status" data-testid="coach-error">{{ coachError }}</p>
        }
      }
    </main>
  `,
  styles: `
    :host {
      display: block;
    }

    /* The landmark wraps the stage and adds nothing to the layout. */
    .game-main {
      display: contents;
    }

    .practice {
      padding: 6px 12px;
      border-radius: 999px;
      background: var(--butter);
      color: var(--face-ink);
      font: 800 13px/1 var(--font);
    }

    .hint-button {
      min-width: 88px;
      min-height: 44px;
      padding: 0 18px;
      border: 0;
      border-radius: 999px;
      background: var(--lilac);
      color: var(--plum);
      font: 800 15px/1 var(--font);
      box-shadow: 0 4px 0 var(--btn-edge);
      cursor: pointer;
    }

    .hint-button:disabled {
      opacity: 0.55;
      cursor: default;
    }

    .controls {
      position: absolute;
      display: flex;
      flex-direction: column;
      gap: 12px;
      align-items: flex-end;
      justify-content: flex-end;
    }

    /* Visual order: auto-buttons above the action bar. Focus order: the other way. */
    .controls .clock-row {
      order: -1;
    }

    .clock-row {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .waiting {
      position: absolute;
      inset: 0;
      display: grid;
      place-content: center;
      justify-items: center;
      gap: 10px;
      color: var(--muted);
      font-size: 18px;
    }

    .waiting .primary {
      min-height: 46px;
      padding: 0 20px;
      border: 0;
      border-radius: 999px;
      background: var(--go);
      color: var(--go-ink);
      font: 800 15px/1 var(--font);
      box-shadow: 0 4px 0 var(--go-edge);
      cursor: pointer;
    }

    .spinner {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 2px solid currentcolor;
      border-block-start-color: transparent;
      animation: spin 0.9s linear infinite;
    }

    @keyframes spin {
      to {
        rotate: 360deg;
      }
    }

    .error {
      position: fixed;
      inset-block-end: 12px;
      inset-inline-start: 50%;
      translate: -50% 0;
      margin: 0;
      padding: 8px 18px;
      border-radius: 999px;
      background: var(--berry);
      color: var(--face-ink);
      font-weight: 800;
      box-shadow: 0 4px 0 var(--berry-soft);
    }

    /* Reduced motion — the system's or the app's own setting — is styles.scss's one global rule. */
  `,
})
export class GameComponent implements OnInit, OnDestroy {
  protected readonly store = inject(GameStore);
  protected readonly play = inject(PlayService);
  protected readonly viewport = inject(ViewportService);
  private readonly settings = inject(SettingsService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly sprite = inject(TileSpriteService);
  private readonly sound = inject(SoundService);

  protected readonly actionStyle = boxStyle(ACTION_BOX);
  /** Under your hand on the portrait stage (900 × 1600), the full width of the tray. */
  protected readonly portraitActionStyle = boxStyle({
    cx: 450,
    cy: 1360,
    width: 860,
    height: 240,
    rotate: 0,
  });
  protected readonly coachStyle = boxStyle(COACH_BOX);
  protected readonly portraitCoachStyle = boxStyle(PORTRAIT_COACH_BOX);
  protected readonly riichiMode = signal(false);
  protected readonly selectedSlot = signal<number | null>(null);
  /**
   * The call whose variants are being chosen (UX-02, UX-03). Here rather than in the action bar:
   * Escape closes it before it passes, and a new prompt closes it.
   */
  protected readonly chooser = signal<ActionKind | null>(null);
  /** Held here, not in the dialog: while it is open the board's keys have to stand down. */
  protected readonly leaving = signal(false);
  /** The prompt whose hint was put away with *Got it*. */
  protected readonly hintClosed = signal<string | null>(null);

  protected readonly view = this.store.view;

  protected readonly heading = computed(() => {
    const view = this.view();
    if (view === null) return 'Game';
    const round = ['East', 'South', 'West', 'North'][view.round] ?? 'East';
    return `Game: ${round} ${String(view.kyoku)}`;
  });

  /** The hint for the question being asked now, unless it was put away. */
  protected readonly shownHint = computed(() => {
    const hint = this.play.hint();
    const prompt = this.store.prompt();
    if (hint === null || prompt === null || hint.promptId !== prompt.promptId) return null;
    return this.hintClosed() === hint.promptId ? null : hint;
  });

  /** A flagged discard is the last tile in your pond while the table waits on the flag. */
  protected readonly flaggedDiscard = computed<number | null>(() => {
    const flag = this.play.flag();
    if (flag?.chosen.type !== 'discard') return null;
    const count = this.store.me()?.discards.length ?? 0;
    return count > 0 ? count - 1 : null;
  });

  /** The jade ring: the flag's better cut, or the hint's pick. */
  protected readonly betterTile = computed<TileStr | null>(() => {
    const verdict = this.play.flag()?.verdict;
    if (verdict !== undefined) {
      const better = 'better' in verdict ? verdict.better : undefined;
      const first = Array.isArray(better) ? better[0] : undefined;
      return typeof first === 'string' ? (first as TileStr) : null;
    }
    const hint = this.shownHint();
    if (hint?.status === 'ready' && hint.hint.best?.type === 'discard') return hint.hint.best.tile;
    return null;
  });

  /** The tiles the hand may offer, straight from the prompt — never computed here. */
  protected readonly selectableTiles = computed<readonly TileStr[] | null>(() => {
    const prompt = this.store.prompt();
    if (prompt === null || !this.store.canAct()) return [];
    return this.riichiMode() ? riichiTiles(prompt) : discardTiles(prompt);
  });

  constructor() {
    this.sprite.install();
    this.viewport.measure();
    playGameSounds();

    // A new prompt is a new decision: anything half-chosen for the previous one is stale.
    effect(() => {
      this.store.prompt();
      this.selectedSlot.set(null);
      this.riichiMode.set(false);
      this.chooser.set(null);
    });
  }

  ngOnInit(): void {
    const query = this.route.snapshot.queryParamMap;
    const seed = query.get('seed');
    const fresh = query.get('new') !== null;
    const setup = setupFromQuery(query);
    if ((seed === null || seed.length === 0) && !fresh) {
      // `/play` resumes. With nothing to resume — Back from a review, a stale bookmark — it is the
      // setup screen, not a game dealt with defaults nobody chose (C1).
      void this.play.hasUnfinished().then((resumable) => {
        if (resumable) void this.play.open({});
        else void this.router.navigate(['/play/new'], { replaceUrl: true });
      });
      return;
    }
    const options = seed !== null && seed.length > 0 ? { seed, setup } : { fresh, setup };
    void this.play.open(options).then(() => {
      // The game exists now; the address must not deal it again on a reload.
      if (seed !== null || fresh) {
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: {},
          replaceUrl: true,
        });
      }
    });
  }

  ngOnDestroy(): void {
    this.play.close();
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  /**
   * Click a tile.
   *
   * Two clicks by default — select, then confirm — because the number of misclicked discards with
   * one is unacceptable (`docs/07-frontend.md` §3). Experienced players turn on `one-click` and
   * the first click discards.
   */
  /**
   * Create the `AudioContext` on the first interaction of the session.
   *
   * Browsers refuse to start one outside a user gesture, so this cannot happen at boot. Every
   * input path funnels through here, and `unlock()` is idempotent and cheap after the first call.
   */
  private unlockAudio(): void {
    this.sound.unlock();
  }

  protected onPick(entry: HandTile): void {
    this.unlockAudio();
    if (!this.store.canAct() || entry.tile === null || !entry.selectable) return;
    if (this.settings.discardMode() === 'one-click' || this.selectedSlot() === entry.slot) {
      this.discard(entry.tile);
      return;
    }
    this.selectedSlot.set(entry.slot);
  }

  /** Drag up: a discard in one gesture, whatever the click setting says. */
  protected onDragDiscard(entry: HandTile): void {
    if (!this.store.canAct() || entry.tile === null || !entry.selectable) return;
    this.discard(entry.tile);
  }

  protected onAction(action: ClientAction): void {
    this.selectedSlot.set(null);
    void this.store.submit(action);
  }

  protected onToggle(key: keyof PreSelection): void {
    this.store.togglePreSelection(key);
  }

  private discard(tile: TileStr): void {
    const riichi = this.riichiMode();
    this.selectedSlot.set(null);
    this.riichiMode.set(false);
    void this.store.submit(
      riichi ? { type: 'discard', tile, riichi: true } : { type: 'discard', tile },
    );
  }

  /**
   * Keyboard: `1`–`9` pick a tile, `0` the drawn one, `space` confirms, `Esc` cancels — and passes
   * if there is nothing to cancel, since `Esc` is also the Pass binding (`docs/07-frontend.md` §3).
   */
  protected onKey(event: KeyboardEvent): void {
    this.unlockAudio();
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target !== null && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    // UX-01: Space and Enter belong to whatever control has focus — a button, a link, a tile —
    // which the browser activates from them. Taking them here discarded the selected tile instead.
    const onControl =
      typeof target?.closest === 'function' &&
      target.closest('button, a, [role="button"], [role="radio"]') !== null;

    // A modal is asking a question. `1`–`9` must not discard behind it, and `Esc` answers *it*.
    if (this.leaving()) {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.leaving.set(false);
      }
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      // UX-02: an open chooser is a call half made; Escape backs out of it, never passes.
      if (this.chooser() !== null) {
        this.chooser.set(null);
        return;
      }
      if (this.riichiMode()) {
        this.riichiMode.set(false);
        return;
      }
      if (this.selectedSlot() !== null) {
        this.selectedSlot.set(null);
        return;
      }
      const pass = this.store.prompt()?.options.find((option) => option.type === 'pass');
      if (pass !== undefined) this.onAction({ type: 'pass' });
      return;
    }

    if (event.key === ' ' || event.key === 'Enter') {
      if (onControl) return;
      const slot = this.selectedSlot();
      if (slot === null) return;
      event.preventDefault();
      const tile = this.tileAtSlot(slot);
      if (tile !== null) this.discard(tile);
      return;
    }

    if (/^[0-9]$/.test(event.key)) {
      const slot = Number(event.key);
      const tile = this.tileAtSlot(slot);
      if (tile === null) return;
      event.preventDefault();
      this.onPick({
        tile,
        slot,
        drawn: slot === 0,
        selectable: true,
        dora: false,
        key: `key:${String(slot)}`,
      });
      // The picked tile takes focus, so the Space that confirms it presses *the tile* — not the
      // Riichi button still focused from arming riichi, which would disarm it (S06 review, C3).
      if (this.selectedSlot() === slot) this.focusSlot(slot);
    }
  }

  private focusSlot(slot: number): void {
    this.host.nativeElement
      .querySelector<HTMLElement>(`mj-hand [role="button"][data-testid$="-${String(slot)}"]`)
      ?.focus({ preventScroll: true });
  }

  /** Slot 0 is the drawn tile; 1…n index the sorted hand, matching what is on screen. */
  private tileAtSlot(slot: number): TileStr | null {
    const me = this.store.me();
    if (me === null) return null;
    if (slot === 0) return (me.drawn as TileStr | null) ?? null;
    // The same ordering the hand renders with, or the keys pick a different tile than the eye.
    const sorted = this.settings.autoSortHand()
      ? [...(me.hand ?? [])].sort(compareTileStr)
      : [...(me.hand ?? [])];
    const tile = sorted[slot - 1] ?? null;
    if (tile === null) return null;
    const allowed = this.selectableTiles();
    return allowed === null || allowed.includes(tile as TileStr) ? (tile as TileStr) : null;
  }

  // -------------------------------------------------------------------------
  // Leaving
  // -------------------------------------------------------------------------

  protected toHome(): void {
    void this.router.navigate(['/']);
  }

  /**
   * **[M4.7]** From the end-of-game screen to the game's review. The review *replaces* `/play` in
   * the history: Back from it goes to where the game was started from, not to a finished game.
   */
  protected toReview(): void {
    const id = this.play.gameId();
    void this.router.navigate(id === null ? ['/games'] : ['/review', id], { replaceUrl: true });
  }

  // -------------------------------------------------------------------------
  // The coach
  // -------------------------------------------------------------------------

  protected askHint(): void {
    this.hintClosed.set(null);
    void this.play.requestHint();
  }

  protected takeBack(): void {
    this.selectedSlot.set(null);
    this.riichiMode.set(false);
    void this.play.takeBack();
  }

  /** After a failure: a new game is chosen on the setup screen, like any other (C1). */
  protected newGame(): void {
    void this.router.navigate(['/play/new']);
  }

  /** The game is saved after every action, so leaving is just going: *Play* picks it up again. */
  protected leaveGame(): void {
    this.leaving.set(false);
    this.toHome();
  }
}
