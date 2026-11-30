import '@analogjs/vitest-angular/setup-zone';
// `i18n` attributes compile to `$localize` calls, so the polyfill the build lists in angular.json
// has to be installed here too — otherwise every component carrying translatable text fails to
// instantiate, which is a worse failure than an untranslated one.
import '@angular/localize/init';

import { webcrypto } from 'node:crypto';

import {
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting,
} from '@angular/platform-browser-dynamic/testing';
import { getTestBed } from '@angular/core/testing';

/**
 * jsdom ships no Web Crypto, and a new game's id comes from `crypto.randomUUID()`. Node's
 * implementation is the same WebCrypto standard a browser exposes, so this restores the platform
 * rather than stubbing it.
 */
if (globalThis.crypto?.randomUUID === undefined) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());
