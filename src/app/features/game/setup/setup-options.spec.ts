import { convertToParamMap } from '@angular/router';

import type { GameSetup } from '../play.service';

import {
  COACH_MODES,
  LENGTHS,
  LENGTH_WORDS,
  LEVELS,
  setupFromQuery,
  setupQuery,
} from './setup-options';

/**
 * The new-game address (M4.1): the setup screen writes it, the game reads it. Every combination
 * survives the round trip, and anything the game does not recognise is left to Settings.
 */
describe('setup options (M4.1)', () => {
  it('round-trips every setup through the address', () => {
    for (const length of LENGTHS) {
      for (const level of LEVELS) {
        for (const coach of COACH_MODES) {
          for (const fastBots of [true, false]) {
            const setup: GameSetup = {
              length: length.value,
              botLevel: level.value,
              coachMode: coach.value,
              fastBots,
            };
            const query = setupQuery(setup);
            expect(query['new']).toBe('1');
            expect(setupFromQuery(convertToParamMap(query))).toEqual(setup);
          }
        }
      }
    }
  });

  it('leaves anything missing or unknown to Settings', () => {
    expect(setupFromQuery(convertToParamMap({}))).toEqual({});
    expect(
      setupFromQuery(
        convertToParamMap({ length: 'marathon', level: 'godlike', coach: 'loud', fast: 'yes' }),
      ),
    ).toEqual({});
    expect(setupFromQuery(convertToParamMap({ length: 'hanchan' }))).toEqual({ length: 'hanchan' });
  });

  it('calls each length the same thing on every screen', () => {
    for (const length of LENGTHS) expect(LENGTH_WORDS[length.value]).toBe(length.label);
  });
});
