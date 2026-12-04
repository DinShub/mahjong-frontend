import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

// @ts-expect-error — a plain-JS CI script with no declarations; its exports are tested here.
import * as gate from '../../scripts/audit-gate.mjs';

/**
 * TASKS M6.9 (OPS-04, TEST-05; SPEC.md A29): the audit gate fails on what is new, and on an
 * allowlist that has outlived its reasons. Each rule is held by a case that breaks it.
 */
interface Advisory {
  name: string;
  severity: string;
  title: string;
  url: string;
}
interface Report {
  vulnerabilities: Record<string, { via: (Advisory | string)[] }>;
}
interface List {
  until: string;
  runtime: { package: string; ids: string[]; reason: string; guard: string }[];
  dev: { package: string; ids: string[]; reason: string }[];
}

const { blockingAdvisories, check } = gate as {
  blockingAdvisories: (report: Report) => Map<string, string>;
  check: (input: {
    all: Report;
    prod: Report;
    list: List;
    today: string;
    sources: [string, string][];
  }) => string[];
};

const advisory = (name: string, id: string, severity = 'high'): Advisory => ({
  name,
  severity,
  title: `${name} problem`,
  url: `https://github.com/advisories/${id}`,
});

function report(...advisories: Advisory[]): Report {
  const vulnerabilities: Report['vulnerabilities'] = {};
  for (const a of advisories) {
    vulnerabilities[a.name] ??= { via: [] };
    vulnerabilities[a.name]!.via.push(a);
  }
  return { vulnerabilities };
}

const LIST: List = {
  until: '2027-03-01',
  runtime: [
    {
      package: '@angular/common',
      ids: ['GHSA-date'],
      reason: 'no formatDate',
      guard: 'formatDate|DatePipe',
    },
  ],
  dev: [{ package: 'tar', ids: ['GHSA-tar'], reason: 'ng update only' }],
};

const ALL = report(
  advisory('@angular/common', 'GHSA-date'),
  advisory('tar', 'GHSA-tar', 'critical'),
);
const PROD = report(advisory('@angular/common', 'GHSA-date'));
const CLEAN_SOURCES: [string, string][] = [['src/app/x.ts', 'const when = Date.now();']];

const run = (overrides: Partial<Parameters<typeof check>[0]> = {}): string[] =>
  check({
    all: ALL,
    prod: PROD,
    list: LIST,
    today: '2026-12-04',
    sources: CLEAN_SOURCES,
    ...overrides,
  });

describe('audit gate', () => {
  it('passes when every blocking advisory is listed and every guard holds', () => {
    expect(run()).toEqual([]);
  });

  it('ignores moderate and low advisories, and the strings npm uses to point at another package', () => {
    const noisy: Report = {
      vulnerabilities: {
        x: { via: [advisory('x', 'GHSA-mod', 'moderate'), 'tar'] },
      },
    };
    expect([...blockingAdvisories(noisy).keys()]).toEqual([]);
  });

  it('fails on an advisory nobody has reviewed', () => {
    const all = report(
      ...Object.values(ALL.vulnerabilities).flatMap((v) => v.via as Advisory[]),
      advisory('ws', 'GHSA-new'),
    );
    expect(run({ all })).toEqual([
      expect.stringContaining('New advisory, not reviewed: ws GHSA-new'),
    ]);
  });

  it('fails when a dev-only entry turns up in shipped code', () => {
    const prod = report(
      advisory('@angular/common', 'GHSA-date'),
      advisory('tar', 'GHSA-tar', 'critical'),
    );
    expect(run({ prod })).toEqual([
      expect.stringContaining('tar GHSA-tar is listed as dev-only but ships'),
    ]);
  });

  it('fails on an entry the audit no longer reports, so the list shrinks as fixes land', () => {
    const all = report(advisory('@angular/common', 'GHSA-date'));
    expect(run({ all })).toEqual([
      expect.stringContaining('tar GHSA-tar is listed but no longer reported'),
    ]);
  });

  it('fails once the review date has passed', () => {
    expect(run({ today: '2027-03-02' })).toEqual([
      expect.stringContaining('due for review on 2027-03-01'),
    ]);
  });

  it("fails when the app starts using the API a runtime entry's reason says it never uses", () => {
    const sources: [string, string][] = [['src/app/when.ts', "formatDate(at, 'short', 'en')"]];
    expect(run({ sources })).toEqual([expect.stringContaining('but src/app/when.ts does')]);
  });

  it('fails on a runtime entry with no guard', () => {
    const list: List = { ...LIST, runtime: [{ ...LIST.runtime[0]!, guard: '' }] };
    expect(run({ list })).toEqual([expect.stringContaining('has no guard')]);
  });

  it('passes an empty list after its date: it excuses nothing, so nothing falls due', () => {
    const empty: List = { until: '2027-03-01', runtime: [], dev: [] };
    expect(run({ all: report(), prod: report(), list: empty, today: '2027-03-02' })).toEqual([]);
    // …but the first entry added to it meets the stale date at once.
    expect(
      run({
        all: report(advisory('ws', 'GHSA-new')),
        prod: report(),
        list: { ...empty, dev: [{ package: 'ws', ids: ['GHSA-new'], reason: 'dev server' }] },
        today: '2027-03-02',
      }),
    ).toEqual([expect.stringContaining('due for review on 2027-03-01')]);
  });

  it('still needs a well-formed date on an empty list', () => {
    const undated = { runtime: [], dev: [] } as unknown as List;
    expect(run({ all: report(), prod: report(), list: undated })).toEqual([
      expect.stringContaining('has no `until` date'),
    ]);
  });

  it('the shipped list is well-formed: a date, and a guard on every runtime entry (L.9: none)', () => {
    const list = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../audit-allowlist.json', import.meta.url)), 'utf8'),
    ) as List;
    expect(list.until).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Array.isArray(list.runtime) && Array.isArray(list.dev)).toBe(true);
    for (const entry of list.runtime) expect(entry.guard, entry.package).not.toBe('');
  });
});
