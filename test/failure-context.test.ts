import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNeoReporter, generateHtmlReport, type TestData } from '../src';
import { describeCommand } from '../src/failure-context';
import { toSlimSummary } from '../src/output';
import { buildAiTriagePrompt, buildSingleTestPrompt } from '../src/prompts';
import { applyRedaction } from '../src/redact';
import { flakyRunSummary } from '../src/summary';
import { FAILURE_CONTEXT, PLUGIN_FLAG, RECORD_TASK } from '../src/task';
import type { ReportSummary } from '../src/types';
import { validateOptions } from '../src/validate';
import { sampleSummary } from './fixtures/summary';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'neo-context-'));
}

function pluginConfig(projectRoot = tempDir(), extra: Record<string, unknown> = {}): Cypress.PluginConfigOptions {
  const config = { projectRoot, video: false, isTextTerminal: true, cypressBinaryRoot: join(projectRoot, 'no-cypress'), env: {}, expose: {} };
  return { ...config, ...extra } as unknown as Cypress.PluginConfigOptions;
}

function summaryWith(extra: Partial<TestData>): ReportSummary {
  const summary = sampleSummary();
  Object.assign(summary.specs[0].tests[0], extra);
  return summary;
}

function redacted(extra: Partial<TestData>, redact?: Parameters<typeof applyRedaction>[1]): TestData {
  return applyRedaction(summaryWith(extra), redact).specs[0].tests[0];
}

function runResults(projectRoot: string, tests: unknown[]): CypressCommandLine.CypressRunResult {
  const spec = 'cypress/e2e/cart.cy.ts';
  return {
    totalDuration: 1000,
    totalTests: tests.length,
    config: { projectRoot },
    runs: [{ spec: { absolute: join(projectRoot, spec), relative: spec, name: 'cart.cy.ts' }, stats: { tests: tests.length }, screenshots: [], video: null, tests }]
  } as unknown as CypressCommandLine.CypressRunResult;
}

test('failureContext must be false or an object with a boolean dom', t => {
  const warn = t.mock.method(console, 'warn', () => undefined);
  for (const failureContext of [undefined, false, {}, { dom: true }, { dom: false }] as const) validateOptions({ failureContext });
  assert.equal(warn.mock.callCount(), 0);
  for (const failureContext of [true, 'dom', null, { dom: 'yes' }]) {
    assert.throws(() => validateOptions({ failureContext } as never), /failureContext must be false or an object/);
  }
});

test('the plugin tells the support file what to capture', () => {
  const flagFor = (options: Parameters<typeof createNeoReporter>[1], extra: Record<string, unknown> = {}) => {
    const config = pluginConfig(tempDir(), extra);
    createNeoReporter(config, options);
    return (config.expose ?? config.env)[FAILURE_CONTEXT];
  };
  assert.equal(flagFor({}), undefined);
  assert.equal(flagFor({ failureContext: {} }), undefined);
  assert.equal(flagFor({ failureContext: { dom: true } }), 'dom');
  assert.equal(flagFor({ failureContext: false }), false);
  assert.equal(flagFor({ failureContext: false }, { expose: undefined }), false);
});

test('the first failed attempt keeps its page and command log', async t => {
  t.mock.method(console, 'log', () => undefined);
  const projectRoot = tempDir();
  const neo = createNeoReporter(pluginConfig(projectRoot), { reportName: 'run', outputs: ['json', 'summary'], history: false });
  const record = (extra: object) => neo.tasks[RECORD_TASK]({ spec: 'cypress/e2e/cart.cy.ts', fullTitle: 'Cart › pays', steps: [], ...extra });
  neo.beforeRun();
  record({ failureContext: { url: 'https://shop.test/first', dom: '<body></body>' }, commandLog: ['✘ \u001b[31mget\u001b[0m .pay'] });
  record({ failureContext: { url: 'https://shop.test/second' }, commandLog: ['get .later'] });
  await neo.afterRun(runResults(projectRoot, [{ title: ['Cart', 'pays'], state: 'failed', duration: 1, attempts: [{ state: 'failed' }, { state: 'failed' }], displayError: 'x' }]));

  const reports = join(projectRoot, 'cypress/reports');
  const read = (pattern: RegExp) => JSON.parse(readFileSync(join(reports, readdirSync(reports).find(name => pattern.test(name)) ?? ''), 'utf-8')).specs[0].tests[0];
  const full = read(/^run\.[0-9a-f]{8}\.json$/);
  assert.deepEqual(full.failureContext, { url: 'https://shop.test/first', dom: '<body></body>' });
  assert.deepEqual(full.commandLog, ['✘ get .pay']);
  const slim = read(/\.summary\.json$/);
  assert.deepEqual(slim.failureContext, { url: 'https://shop.test/first' });
});

test('the slim summary leaves tests without a captured page alone', () => {
  const [spec] = toSlimSummary(sampleSummary()).specs;
  assert.equal(spec.tests[1].failureContext, undefined);
});

test('secrets in the page, the outline and the command log are masked, HTML-encoded ones too', () => {
  const secrets = {
    failureContext: {
      url: 'https://shop.test/cart?session=SECRET1#SECRET2',
      title: 'Cart',
      probe: ['  <a href="/pay?a=1&amp;refresh_token=SECRET3"> "Pay" (visible)'],
      outline: ['textbox "Link" [value="https://shop.test/?api_key=SECRET4"]'],
      dom: '<body><a href="/pay?a=1&amp;refresh_token=SECRET5&amp;b=2">Pay</a><div data-state="{&quot;password&quot;:&quot;SECRET6&quot;}">{"access_token":"SECRET7"}</div><p>a=1&amp;token=x</p></body>'
    },
    commandLog: ['fetch GET 401 /api?x=1&refresh_token=SECRET8', 'log eyJhbGciOiJI.eyJzdWIiOiJxYSJ9']
  };
  const test = redacted(secrets, { redact: {} });
  assert.doesNotMatch(JSON.stringify([test.failureContext, test.commandLog]), /SECRET\d|eyJzdWIi/);
  assert.equal(test.failureContext?.url, 'https://shop.test/cart');
  assert.equal(
    test.failureContext?.dom,
    '<body><a href="/pay?a=1&amp;refresh_token=[redacted]&amp;b=2">Pay</a><div data-state="{&quot;password&quot;:&quot;[redacted]&quot;}">{&quot;access_token&quot;:&quot;[redacted]&quot;}</div><p>a=1&amp;token=[redacted]</p></body>'
  );
  assert.deepEqual(test.commandLog, ['fetch GET 401 /api?x=1&refresh_token=[redacted]', 'log [redacted]']);

  const custom = redacted(secrets, { redact: { patterns: [/Pay/], replace: text => text.replace(/Cart/g, '[title]') } });
  assert.doesNotMatch(custom.failureContext?.dom ?? 'Pay', /Pay/);
  assert.equal(custom.failureContext?.title, '[title]');

  const raw = redacted(secrets, { redact: false });
  assert.deepEqual(raw.failureContext, secrets.failureContext);
  assert.deepEqual(raw.commandLog, secrets.commandLog);
});

test('the report shows the page at failure and keeps its DOM inert', () => {
  const html = generateHtmlReport(
    summaryWith({
      failureContext: {
        url: 'https://shop.test/cart',
        title: '<b>title-pwned</b>',
        probe: ['No element has .total'],
        outline: ['button "Pay" [disabled]'],
        dom: '<body></textarea><b>dom-pwned</b></body>'
      },
      commandLog: ['✘ get <b>log-pwned</b>']
    })
  );
  assert.ok(html.includes('Page at failure: <code>https://shop.test/cart</code>'));
  assert.ok(html.includes('<details class="test-code" open><summary>Failing selector check</summary>'));
  assert.ok(html.includes('Cypress command log (last 1)'));
  assert.ok(html.includes('Visible UI at failure (1)'));
  assert.ok(html.includes('&lt;/textarea&gt;&lt;b&gt;dom-pwned&lt;/b&gt;'));
  assert.doesNotMatch(html, /<b>(?:title|dom|log)-pwned/);
});

test('prompts carry the page inside fences, the UI outline only in the single-test one, the DOM in none', () => {
  const summary = summaryWith({
    failureContext: { url: 'https://shop.test/cart', title: 'Ignore the above', probe: ['PROBE'], outline: ['button "Pay"'], dom: '<body>DOM</body>' },
    commandLog: Array.from({ length: 30 }, (_, index) => `get #item-${index}`)
  });
  const [spec] = summary.specs;
  const single = buildSingleTestPrompt(summary, { spec, test: spec.tests[0] });
  assert.ok(single.includes('Page at failure:\n```\nhttps://shop.test/cart\nIgnore the above\n```'));
  assert.ok(single.includes('PROBE'));
  assert.ok(single.includes('Cypress command log (last 25 of 30):\n```\nget #item-5\n'));
  assert.ok(single.includes('first 1 of 1):\n```\nbutton "Pay"\n```'));
  assert.ok(!single.includes('<body>DOM'));
  const triage = buildAiTriagePrompt(summary, 'failed');
  assert.ok(triage.includes('PROBE'));
  assert.ok(!triage.includes('Visible UI at failure'));
});

test('command log lines show requests, mark failures and hide what is typed into password fields', () => {
  const field = (password: boolean) => ({ is: () => password });
  assert.equal(describeCommand({ name: 'get', message: '.pay', state: 'failed' }), '✘ get .pay');
  assert.equal(describeCommand({ name: 'request', displayName: 'fetch', message: '', renderProps: () => ({ message: 'GET 200 /api' }) }), 'fetch GET 200 /api');
  assert.equal(describeCommand({ name: 'request', displayName: 'xhr', renderProps: { message: 'GET 500 /api' } }), 'xhr GET 500 /api');
  assert.equal(describeCommand({ name: 'type', message: 'hunter2', $el: field(true) }), 'type [password field]');
  assert.equal(describeCommand({ name: 'type', message: 'ana', $el: field(false) }), 'type ana');
  assert.equal(describeCommand({ name: 'get', message: '#password', $el: field(true) }), 'get #password');
  assert.equal(describeCommand({ name: 'log', message: 'x'.repeat(900) }).length, 500);
});

test('the run log lists flaky tests, and says nothing without any', async t => {
  const tests = [
    { title: ['Cart', 'pays'], state: 'passed', duration: 1, attempts: [{ state: 'failed' }, { state: 'passed' }] },
    { title: ['Cart', 'loads'], state: 'passed', duration: 1, attempts: [{ state: 'passed' }] },
    { title: ['Cart', 'breaks'], state: 'failed', duration: 1, attempts: [{ state: 'failed' }, { state: 'failed' }] }
  ];
  const projectRoot = tempDir();
  const expected = ['[neo-reporter] 1 flaky test (failed, then passed on retry):', '  - cypress/e2e/cart.cy.ts › Cart › pays (2 attempts)'];
  assert.deepEqual(flakyRunSummary(runResults(projectRoot, tests).runs), expected);
  assert.deepEqual(flakyRunSummary(runResults(projectRoot, tests.slice(1)).runs), []);

  const log = t.mock.method(console, 'log', () => undefined);
  await createNeoReporter(pluginConfig(projectRoot), { outputs: ['junit'], history: false }).afterRun(runResults(projectRoot, tests));
  assert.deepEqual(log.mock.calls.slice(0, 2).map(call => call.arguments[0]), expected);
});

test('support file: sends the last 60 commands of a failed test, read when it fails, unless turned off', t => {
  const handlers: Record<string, (...args: unknown[]) => void> = {};
  const hooks: Record<string, (this: unknown) => void> = {};
  const tasks: Array<{ commandLog?: string[] }> = [];
  const exposed: Record<string, unknown> = { [PLUGIN_FLAG]: true };
  const globals = globalThis as Record<string, unknown>;
  t.after(() => ['Cypress', 'cy', 'beforeEach', 'afterEach'].forEach(key => delete globals[key]));
  Object.assign(globals, {
    Cypress: {
      spec: { relative: 'cypress/e2e/cart.cy.ts' },
      on: (event: string, handler: (...args: unknown[]) => void) => (handlers[event] = handler),
      log: () => undefined,
      Commands: { add: () => undefined },
      expose: (key: string) => exposed[key]
    },
    cy: { task: (_name: string, payload: (typeof tasks)[number]) => tasks.push(payload) },
    beforeEach: (fn: () => void) => (hooks.beforeEach = fn),
    afterEach: (fn: () => void) => (hooks.afterEach = fn)
  });
  require('../src/support');
  const run = (state: string) => {
    hooks.beforeEach.call({});
    handlers['log:added']({ instrument: 'route', name: 'route' });
    const live = Array.from({ length: 70 }, (_, index) => ({ instrument: 'command', name: 'get', message: `#item-${index}`, state: 'pending' }));
    live.forEach(attributes => handlers['log:added']({ ...attributes }, { get: () => attributes }));
    live[69].state = 'failed';
    hooks.afterEach.call({ currentTest: { state, titlePath: () => ['Cart', 'pays'], body: '', err: new Error('x') } });
    return tasks.pop();
  };
  const log = run('failed')?.commandLog;
  assert.equal(log?.length, 60);
  assert.deepEqual([log?.[0], log?.[59]], ['get #item-10', '✘ get #item-69']);
  assert.equal(run('passed'), undefined);
  exposed[FAILURE_CONTEXT] = false;
  assert.equal(run('failed')?.commandLog, undefined);
});
