/**
 * The scoring feedback for a yakuman: the engine keeps yakuman apart from ordinary yaku, and the
 * breakdown has to show them (S05 review, `docs/review/S05/regression.md` R3).
 */

import { TestBed } from '@angular/core/testing';

import { analyzeScoring, gradeScoring } from '@coach/scoring.js';
import { viewOf } from '@coach/testkit.js';
import type { PositionSpec } from '@coach/testkit.js';

import { SettingsService } from '@core/settings/settings.service';

import { yakuName } from '@shared/yaku/yaku-names';

import { ScoringBreakdownComponent } from './scoring-breakdown.component';

describe('ScoringBreakdownComponent', () => {
  it('names a yakuman as the answer, and lists it in the count', () => {
    // Daisangen: haku, hatsu and chun triplets, 123m, waiting on 4p alone; won by ron.
    const spec: PositionSpec = {
      hand: '123m4p555666777z',
      seat: 1,
      dora: ['1z'],
      win: { tile: '4p', tsumo: false, riichi: 'none', uraIndicators: [] },
    };
    const table = analyzeScoring(viewOf(spec), spec.win!);
    expect(table.yakuman).toEqual(['daisangen']);
    expect(table.yaku).toEqual([]);
    const verdict = gradeScoring(table, { yaku: ['daisangen'], payments: { ron: 32000 } });
    expect(verdict.grade).toBe('correct');

    TestBed.resetTestingModule();
    const fixture = TestBed.createComponent(ScoringBreakdownComponent);
    fixture.componentRef.setInput('verdict', verdict);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const name = yakuName('daisangen', TestBed.inject(SettingsService).yakuNaming());

    // You: Daisangen · Answer: Daisangen · right
    const yakuRow = root.querySelector('[data-testid="part-yaku"]')!;
    const cells = [...yakuRow.querySelectorAll('td')].map((td) => td.textContent!.trim());
    expect(cells.slice(0, 3)).toEqual([name, name, 'right']);
    const listed = root.querySelector('[data-testid="score-yakuman"]')!;
    expect(listed.textContent).toContain(name);
    expect(listed.textContent).toContain('yakuman');
  });
});
