// @ts-check
import eslint from '@eslint/js';
import angular from 'angular-eslint';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

/** The pure code: shared by the page, the coach worker and Node (`SPEC.md` §5.2). */
const PURE_DIRS = [
  'src/contracts/**/*.ts',
  'src/engine/**/*.ts',
  'src/bots/**/*.ts',
  'src/coach/**/*.ts',
];

/**
 * What the pure code may not import: Angular, anything in the app (by alias or by relative path),
 * and Node's built-ins. Type-only imports count too — a type from `src/app/` drags the app's
 * module graph into the worker's type-check, and is the first step to a value import.
 */
const pureImportGuard = {
  patterns: [
    {
      group: ['@angular/*', 'zone.js', 'rxjs', 'rxjs/*'],
      message: 'The pure code (contracts, engine, bots, coach) may not depend on Angular or RxJS.',
      allowTypeImports: false,
    },
    {
      group: ['@core', '@core/*', '@features', '@features/*', '@shared', '@shared/*'],
      message: 'The pure code may not import from src/app.',
      allowTypeImports: false,
    },
    {
      regex: '(^|/)app(/|$)',
      message: 'The pure code may not import from src/app.',
      allowTypeImports: false,
    },
    {
      regex: '^node:',
      message: 'The pure code also runs in the browser, which has no Node built-ins.',
      allowTypeImports: false,
    },
  ],
};

/**
 * **[S07]** zod comes from `src/coach/zod.ts`, which turns its `new Function` probe off: under the
 * page's `script-src 'self'` that probe is a CSP violation (`SPEC.md` §4.8, TASKS M5.8).
 */
const zodPattern = {
  group: ['zod', 'zod/*'],
  message: "Import z from '@coach/zod.js' (jitless, for the CSP), not from 'zod' itself.",
  allowTypeImports: true,
};
const pureAndZodGuard = { patterns: [...pureImportGuard.patterns, zodPattern] };

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      'test/corpus/cache/**',
    ],
  },
  {
    files: ['**/*.ts'],
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.recommended,
      ...tseslint.configs.stylistic,
      ...angular.configs.tsRecommended,
    ],
    processor: angular.processInlineTemplates,
    rules: {
      '@angular-eslint/directive-selector': [
        'error',
        { type: 'attribute', prefix: 'mj', style: 'camelCase' },
      ],
      '@angular-eslint/component-selector': [
        'error',
        { type: 'element', prefix: 'mj', style: 'kebab-case' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'separate-type-imports' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // The pure code and its tooling were written in the backend under its lint rules, and are
    // ported without behaviour changes (`SPEC.md` §4 E1). Two of this repo's stylistic rules
    // disagree with lines in them; the backend's convention wins here so the port stays verbatim.
    files: [...PURE_DIRS, 'test/**/*.ts', 'scripts/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-confusing-non-null-assertion': 'off',
    },
  },
  {
    // The pure boundary (`SPEC.md` §5.2, `TASKS.md` M0.10). This code runs in the page, the coach
    // worker and Node, so it may not reach into Angular or the app. `tsconfig.pure.json` already
    // makes DOM and Node globals a type error here; this makes the imports a lint error.
    // `test/boundary/pure-boundary.test.ts` proves both fire.
    files: PURE_DIRS,
    ignores: ['src/**/*.spec.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', pureAndZodGuard],
    },
  },
  {
    // The one file that imports zod itself.
    files: ['src/coach/zod.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', pureImportGuard],
    },
  },
  {
    // The coach worker hosts the pure code and nothing else: no Angular, no app (`SPEC.md` §5.1).
    files: ['src/workers/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', pureAndZodGuard],
    },
  },
  {
    files: ['src/app/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { patterns: [zodPattern] }],
    },
  },
  {
    // Command-line tools: their output is the point.
    files: ['scripts/**/*.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
    rules: {},
  },
  {
    files: ['e2e/**/*.ts', '**/*.spec.ts', 'test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  prettier,
);
