'use strict';

const nock = require('nock');
const zapier = require('zapier-platform-core');

const App = require('../index');
const { timing, CLIENT_ID } = require('../lib/common');

const appTester = zapier.createAppTester(App);
const BASE = 'https://pixelhook.dev';
const authData = { apiKey: 'pl_live_test_1234' };
const api = () =>
  nock(BASE, {
    reqheaders: {
      authorization: 'Bearer pl_live_test_1234',
      'x-pixelhook-client': CLIENT_ID,
    },
  });

// AppError messages are JSON: { message, code, status }.
const appError = (err) => JSON.parse(err.message);

beforeAll(() => {
  nock.disableNetConnect();
  Object.assign(timing, { budgetMs: 200, firstDelayMs: 5, maxDelayMs: 20 });
});
afterEach(() => {
  const pending = nock.pendingMocks();
  nock.cleanAll();
  expect(pending).toEqual([]);
});

describe('authentication', () => {
  test('passes with a valid key and sends the auth and client headers', async () => {
    api().get('/api/v1/flows').reply(200, { flows: [] });
    const result = await appTester(App.authentication.test, { authData });
    expect(result).toEqual({ flows: [] });
  });

  test('fails with an auth error for a rejected key', async () => {
    api()
      .get('/api/v1/flows')
      .reply(401, { error: { code: 'INVALID_API_KEY', message: 'Invalid API key.' } });
    const err = await appTester(App.authentication.test, { authData }).catch((e) => e);
    expect(appError(err)).toMatchObject({ code: 'AuthenticationError', status: 401 });
    expect(appError(err).message).toContain('Invalid API key.');
  });

  test('sends the key to pixelhook.dev only, also for a connection with an old Base URL', async () => {
    api().get('/api/v1/flows').reply(200, { flows: [] });
    await appTester(App.authentication.test, {
      authData: { ...authData, baseUrl: 'https://staging.pixelhook.dev' },
    });

    nock('https://other.example.com', { badheaders: ['authorization'] }).get('/').reply(200, {});
    await appTester((z) => z.request('https://other.example.com/'), { authData });
  });

  test('labels the connection without showing the key', () => {
    expect(App.authentication.connectionLabel({}, { authData })).toBe('pl_live_…1234');
  });
});

describe('error mapping', () => {
  test('turns an API error into its message and code', async () => {
    api()
      .get('/api/v1/captures/cap_bad')
      .reply(400, { error: { code: 'INVALID_REQUEST', message: 'Bad capture id.' } });
    const err = await appTester(App.searches.find_capture.operation.perform, {
      authData,
      inputData: { id: 'cap_bad' },
    }).catch((e) => e);
    expect(appError(err)).toEqual({
      message: 'Bad capture id. (INVALID_REQUEST)',
      code: 'INVALID_REQUEST',
      status: 400,
    });
  });

  test('turns 403 into an auth error', async () => {
    api()
      .post('/api/v1/comparisons')
      .reply(403, { error: { code: 'PLAN_REQUIRED', message: 'Needs the Starter plan.' } });
    const err = await appTester(App.creates.compare_viewports.operation.perform, {
      authData,
      inputData: { url: 'https://example.com' },
    }).catch((e) => e);
    expect(appError(err).code).toBe('AuthenticationError');
    expect(appError(err).message).toContain('Needs the Starter plan.');
  });

  test('turns 429 into a ThrottledError with the Retry-After delay', async () => {
    api()
      .post('/api/v1/captures')
      .reply(429, { error: { code: 'QUEUE_FULL', message: 'Queue is full.' } }, { 'Retry-After': '5' });
    const err = await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', formats: ['png'] },
    }).catch((e) => e);
    expect(err.name).toBe('ThrottledError');
    expect(JSON.parse(err.message)).toEqual({
      message: 'Pixelhook is busy (QUEUE_FULL): Queue is full.',
      delay: 5,
    });
  });

  test('explains FLOW_PAUSED', async () => {
    api()
      .post('/api/v1/flows/37/run')
      .reply(409, { error: { code: 'FLOW_PAUSED', message: 'Flow is paused.' } });
    const err = await appTester(App.creates.run_flow.operation.perform, {
      authData,
      inputData: { flowId: '37' },
    }).catch((e) => e);
    expect(appError(err).code).toBe('FLOW_PAUSED');
    expect(appError(err).message).toMatch(/paused.*Resume it in the Pixelhook dashboard/);
  });
});

describe('Capture Website', () => {
  const record = {
    id: 'cap_1',
    status: 'completed',
    pageTitle: 'Example Domain',
    targetUrl: 'https://example.com',
    finalUrl: 'https://example.com/',
    httpStatus: 200,
    creditsCharged: 2,
    hasArtifact: true,
    extractedJson: { markdown: '# Example Domain' },
  };

  test('submits, polls until completed and returns a flat record with a file', async () => {
    api()
      .post('/api/v1/captures', {
        url: 'https://example.com',
        formats: ['png', 'markdown'],
        deviceProfile: 'iphone_15_pro',
        fullPage: true,
        blockAdsAndBanners: false,
      })
      .matchHeader('idempotency-key', (value) => value === undefined)
      .reply(202, { id: 'cap_1', status: 'queued', statusUrl: '/api/v1/captures/cap_1' });
    api().get('/api/v1/captures/cap_1').reply(200, { capture: { id: 'cap_1', status: 'queued' } });
    api().get('/api/v1/captures/cap_1').reply(200, { capture: { id: 'cap_1', status: 'running' } });
    api().get('/api/v1/captures/cap_1').reply(200, { capture: record });

    const result = await appTester(App.creates.capture.operation.perform, {
      authData,
      meta: { zap: { id: 'zap_9' } },
      inputData: {
        url: 'https://example.com',
        formats: ['png', 'markdown'],
        deviceProfile: 'iphone_15_pro',
        fullPage: 'true',
        blockAdsAndBanners: 'false',
      },
    });

    expect(result).toMatchObject({
      id: 'cap_1',
      status: 'completed',
      pageTitle: 'Example Domain',
      finalUrl: 'https://example.com/',
      markdown: '# Example Domain',
      creditsCharged: 2,
      errorCode: null,
      note: null,
    });
    expect(result.file).toMatch(/^hydrate\|\|\|.*downloadArtifact.*cap_1\.png.*\|\|\|hydrate$/);
  });

  test('sends stealth and managed proxy options and returns the diagnostics summary', async () => {
    api()
      .post('/api/v1/captures', {
        url: 'https://example.com',
        formats: ['png'],
        stealth: 'auto',
        proxyMode: 'always',
        proxyCountry: 'de',
      })
      .reply(202, { id: 'cap_1', status: 'queued' });
    api()
      .get('/api/v1/captures/cap_1')
      .reply(200, {
        capture: {
          ...record,
          diagnostics: {
            summary: 'stealth (auto): used, challenge cleared; proxy (de): 1.2 MB',
            stealth: { mode: 'auto', used: true, challengeSeen: true, challengeCleared: true, attempts: 1 },
            network: { route: 'proxy', country: 'de', proxyBytes: 1258291, capped: false },
            warnings: [],
            challengeDetected: false,
          },
        },
      });
    const result = await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: {
        url: 'https://example.com',
        formats: ['png'],
        stealth: 'auto',
        proxyMode: 'always',
        proxyCountry: 'de',
      },
    });
    expect(result.diagnosticsSummary).toBe(
      'stealth (auto): used, challenge cleared; proxy (de): 1.2 MB',
    );
  });

  test('uses the PDF as the file when no image format was requested', async () => {
    api().post('/api/v1/captures').reply(202, { id: 'cap_1', status: 'completed' });
    api().get('/api/v1/captures/cap_1').reply(200, { capture: record });
    const result = await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', formats: ['pdf'] },
    });
    expect(result.file).toMatch(/"kind":"pdf".*cap_1\.pdf/);
  });

  test('fails the step when the capture fails', async () => {
    api().post('/api/v1/captures').reply(202, { id: 'cap_2', status: 'queued' });
    api()
      .get('/api/v1/captures/cap_2')
      .reply(200, {
        capture: {
          id: 'cap_2',
          status: 'failed',
          errorCode: 'TARGET_HTTP_ERROR',
          errorMessage: 'The page returned HTTP 503.',
        },
      });
    const err = await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', formats: ['png'] },
    }).catch((e) => e);
    expect(appError(err)).toEqual({
      message: 'Capture cap_2 failed: The page returned HTTP 503. (TARGET_HTTP_ERROR)',
      code: 'TARGET_HTTP_ERROR',
      status: 422,
    });
  });

  test('returns the pending record with a note when time runs out', async () => {
    api().post('/api/v1/captures').reply(202, { id: 'cap_3', status: 'queued' });
    api()
      .get('/api/v1/captures/cap_3')
      .times(100)
      .optionally()
      .reply(200, { capture: { id: 'cap_3', status: 'running' } });
    const result = await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', formats: ['png'] },
    });
    expect(result).toMatchObject({ id: 'cap_3', status: 'running', file: null });
    expect(result.note).toContain('still running');
  });

  test('rejects two image formats before calling the API', async () => {
    const err = await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', formats: ['png', 'jpeg'] },
    }).catch((e) => e);
    expect(appError(err).message).toContain('at most one image format');
  });

  test('rejects both URL and HTML', async () => {
    const err = await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', html: '<p>hi</p>' },
    }).catch((e) => e);
    expect(appError(err).code).toBe('InvalidInput');
  });

  test('uses the user-supplied idempotency key', async () => {
    api()
      .post('/api/v1/captures')
      .matchHeader('idempotency-key', 'capture-row-42')
      .reply(202, { id: 'cap_1', status: 'completed' });
    api().get('/api/v1/captures/cap_1').reply(200, { capture: record });
    await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', formats: ['png'], idempotencyKey: 'row-42' },
    });
  });
});

describe('blank input fields (cleanInputData is off)', () => {
  test('Capture Website sends only the fields that have a value', async () => {
    api()
      .post('/api/v1/captures', { url: 'https://example.com', formats: ['png'] })
      .reply(202, { id: 'cap_1', status: 'queued' });
    api()
      .get('/api/v1/captures/cap_1')
      .reply(200, { capture: { id: 'cap_1', status: 'completed' } });
    const result = await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: {
        url: 'https://example.com',
        html: '',
        formats: [],
        deviceProfile: '',
        fullPage: null,
        waitForSelector: null,
        blockAdsAndBanners: '',
        colorScheme: '',
        stealth: null,
        proxyMode: '',
        proxyCountry: '',
        preset: '',
        extractSelectors: { price: '' },
        idempotencyKey: '',
      },
    });
    expect(result.id).toBe('cap_1');
  });

  test('Compare Viewports leaves out blank devices', async () => {
    api()
      .post('/api/v1/comparisons', { url: 'https://example.com' })
      .reply(202, { id: 'cmp_1', status: 'queued' });
    api()
      .get('/api/v1/comparisons/cmp_1')
      .reply(200, { comparison: { id: 'cmp_1', status: 'completed' } });
    const result = await appTester(App.creates.compare_viewports.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', profiles: ['', null], idempotencyKey: null },
    });
    expect(result.id).toBe('cmp_1');
  });

  test.each([
    ['Run Flow', () => App.creates.run_flow],
    ['New Flow Run', () => App.triggers.flow_run],
    ['New Flow Alert', () => App.triggers.flow_alert],
  ])('%s refuses a blank flow without calling the API', async (_name, get) => {
    for (const flowId of ['', null, undefined]) {
      const err = await appTester(get().operation.perform, {
        authData,
        inputData: { flowId },
      }).catch((e) => e);
      expect(appError(err)).toMatchObject({ code: 'InvalidInput', message: 'Choose a Capture Flow.' });
    }
  });

  test('Find Capture finds nothing for a blank ID, without calling the API', async () => {
    const result = await appTester(App.searches.find_capture.operation.perform, {
      authData,
      inputData: { id: '' },
    });
    expect(result).toEqual([]);
  });
});

describe('Extract Markdown', () => {
  test('returns markdown, title and final URL', async () => {
    api()
      .post('/api/v1/captures', { url: 'https://example.com', formats: ['markdown'] })
      .reply(202, { id: 'cap_4', status: 'queued' });
    api()
      .get('/api/v1/captures/cap_4')
      .reply(200, {
        capture: {
          id: 'cap_4',
          status: 'completed',
          pageTitle: 'Example',
          finalUrl: 'https://example.com/',
          creditsCharged: 1,
          extractedJson: { markdown: '# Hello' },
        },
      });
    const result = await appTester(App.creates.extract_markdown.operation.perform, {
      authData,
      inputData: { url: 'https://example.com' },
    });
    expect(result).toEqual({
      id: 'cap_4',
      status: 'completed',
      markdown: '# Hello',
      title: 'Example',
      finalUrl: 'https://example.com/',
      creditsCharged: 1,
      note: null,
    });
  });
});

describe('Run Flow', () => {
  test('starts the run, polls and returns run fields', async () => {
    api().post('/api/v1/flows/37/run').reply(202, { id: 4812, status: 'queued' });
    api()
      .get('/api/v1/flows/37/runs/4812')
      .reply(200, { run: { id: 4812, flowId: 37, status: 'running' }, captures: [] });
    api()
      .get('/api/v1/flows/37/runs/4812')
      .reply(200, {
        run: {
          id: 4812,
          flowId: 37,
          status: 'completed',
          pagesCaptured: 2,
          creditsCharged: 2,
          errorMessage: null,
          startedAt: '2026-12-20T09:00:02.000Z',
          completedAt: '2026-12-20T09:00:19.000Z',
        },
        captures: [{ id: 'cap_a' }, { id: 'cap_b' }],
      });
    const result = await appTester(App.creates.run_flow.operation.perform, {
      authData,
      inputData: { flowId: '37' },
    });
    expect(result).toEqual({
      id: '4812',
      flowId: '37',
      status: 'completed',
      pagesCaptured: 2,
      creditsCharged: 2,
      errorMessage: null,
      startedAt: '2026-12-20T09:00:02.000Z',
      completedAt: '2026-12-20T09:00:19.000Z',
      captureIds: ['cap_a', 'cap_b'],
      note: null,
    });
  });
});

describe('Compare Viewports', () => {
  test('returns the summary and per-device results without images', async () => {
    api()
      .post('/api/v1/comparisons', { url: 'https://example.com', profiles: ['desktop', 'pixel_8'] })
      .reply(202, { id: 'cmp_1', status: 'queued' });
    api()
      .get('/api/v1/comparisons/cmp_1')
      .reply(200, {
        comparison: {
          id: 'cmp_1',
          status: 'completed',
          url: 'https://example.com',
          creditsCharged: 2,
          summary: { profilesCompared: 2, succeeded: 2, textLengthDeltaMax: 3 },
          results: [
            {
              profile: 'desktop',
              status: 'completed',
              viewport: { width: 1920, height: 1080 },
              imageBase64: 'AAAA',
              textLength: 100,
            },
          ],
        },
      });
    const result = await appTester(App.creates.compare_viewports.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', profiles: ['desktop', 'pixel_8'] },
    });
    expect(result).toMatchObject({ id: 'cmp_1', status: 'completed', profilesCompared: 2 });
    expect(result.results[0]).toMatchObject({ profile: 'desktop', viewportWidth: 1920 });
    expect(result.results[0]).not.toHaveProperty('imageBase64');
  });
});

describe('Find Capture', () => {
  test('returns an empty list for an unknown id', async () => {
    api().get('/api/v1/captures/cap_none').reply(404, { error: { code: 'NOT_FOUND', message: 'x' } });
    const result = await appTester(App.searches.find_capture.operation.perform, {
      authData,
      inputData: { id: 'cap_none' },
    });
    expect(result).toEqual([]);
  });
});

describe('triggers', () => {
  const sampleKeys = (key) => Object.keys(App.triggers[key].operation.sample).sort();

  test('New Completed Capture lists completed captures in the sample shape', async () => {
    api()
      .get('/api/v1/captures')
      .query({ status: 'completed', limit: '50' })
      .reply(200, {
        captures: [
          { id: 'cap_b', status: 'completed', pageTitle: 'Example', creditsCharged: 1, artifactMime: 'image/png' },
          { id: 'cap_a', status: 'completed' },
        ],
        nextCursor: null,
      });
    const items = await appTester(App.triggers.completed_capture.operation.perform, { authData });
    expect(items.map((i) => i.id)).toEqual(['cap_b', 'cap_a']);
    expect(items[0]).toMatchObject({ pageTitle: 'Example', creditsCharged: 1 });
    // The list does not return these, so the trigger must not report them as empty.
    for (const key of ['markdown', 'text', 'hasArtifact', 'diagnosticsSummary']) {
      expect(items[0]).not.toHaveProperty(key);
    }
    for (const item of items) expect(Object.keys(item).sort()).toEqual(sampleKeys('completed_capture'));
  });

  test('New Flow Run returns finished runs only, newest first, with string ids', async () => {
    api()
      .get('/api/v1/flows/37/runs')
      .reply(200, {
        runs: [
          { id: 3, flowId: 37, status: 'running', startedAt: '2026-12-20T10:00:00Z' },
          { id: 1, flowId: 37, status: 'failed', startedAt: '2026-12-20T08:00:00Z', errorMessage: 'Timeout' },
          { id: 2, flowId: 37, status: 'completed', startedAt: '2026-12-20T09:00:00Z', pagesCaptured: 1 },
        ],
        captures: [],
        metrics: {},
      });
    const items = await appTester(App.triggers.flow_run.operation.perform, {
      authData,
      inputData: { flowId: '37' },
    });
    expect(items.map((i) => i.id)).toEqual(['2', '1']);
    expect(items[1]).toMatchObject({ flowId: '37', status: 'failed', errorMessage: 'Timeout' });
    for (const item of items) expect(Object.keys(item).sort()).toEqual(sampleKeys('flow_run'));
  });

  test('New Flow Alert filters by status', async () => {
    api()
      .get('/api/v1/flows/37/alerts')
      .query({ limit: '50' })
      .reply(200, {
        alerts: [
          { id: 9, flowId: 37, runId: 4812, ruleId: 'r1', ruleType: 'visual_change', status: 'recovered', summary: 'ok', details: {}, createdAt: '2026-12-20T10:00:00Z' },
          { id: 8, flowId: 37, runId: 4811, ruleId: 'r1', ruleType: 'visual_change', status: 'triggered', summary: 'changed', details: { diffPct: 6 }, createdAt: '2026-12-20T09:00:00Z' },
        ],
      });
    const items = await appTester(App.triggers.flow_alert.operation.perform, {
      authData,
      inputData: { flowId: '37', status: 'triggered' },
    });
    expect(items).toEqual([
      {
        id: '8',
        flowId: '37',
        runId: '4811',
        ruleId: 'r1',
        ruleType: 'visual_change',
        status: 'triggered',
        summary: 'changed',
        details: { diffPct: 6 },
        createdAt: '2026-12-20T09:00:00Z',
      },
    ]);
    expect(Object.keys(items[0]).sort()).toEqual(sampleKeys('flow_alert'));
  });

  test('List Captures labels captures of any status and leaves out expired ones', async () => {
    api()
      .get('/api/v1/captures')
      .query({ limit: '100' })
      .reply(200, {
        captures: [
          { id: 'cap_c', status: 'running', pageTitle: null, targetUrl: 'https://example.com', expired: false },
          { id: 'cap_b', status: 'completed', pageTitle: 'Example Domain', expired: false },
          { id: 'cap_a', status: 'completed', pageTitle: 'Old', expired: true },
        ],
        nextCursor: null,
      });
    const items = await appTester(App.triggers.list_captures.operation.perform, { authData });
    expect(items.map((i) => [i.id, i.name])).toEqual([
      ['cap_c', 'https://example.com (running)'],
      ['cap_b', 'Example Domain (completed)'],
    ]);
    for (const item of items) expect(Object.keys(item).sort()).toEqual(sampleKeys('list_captures'));
  });

  test('List Flows returns string ids for the dropdown', async () => {
    api()
      .get('/api/v1/flows')
      .reply(200, { flows: [{ id: 37, name: 'Pricing page monitor', enabled: false }] });
    const items = await appTester(App.triggers.list_flows.operation.perform, { authData });
    expect(items).toEqual([{ id: '37', name: 'Pricing page monitor', enabled: false }]);
  });
});
