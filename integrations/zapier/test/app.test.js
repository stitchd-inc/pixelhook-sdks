'use strict';

const nock = require('nock');
const zapier = require('zapier-platform-core');

const App = require('../index');
const { timing, CLIENT_ID, idempotencyKey } = require('../lib/common');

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

  // Zapier marks the connection as broken on an auth error, so only a problem of the key itself is one.
  test.each([
    ['PLAN_UPGRADE_REQUIRED', 'Needs the Starter plan.'],
    ['TOOL_NOT_ALLOWED_FOR_KEY', 'This key may not create captures.'],
  ])('keeps the code of a 403 that is not about the key itself (%s)', async (code, message) => {
    api().post('/api/v1/captures').reply(403, { error: { code, message } });
    const err = await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: { url: 'https://example.com' },
    }).catch((e) => e);
    expect(appError(err)).toEqual({ message: `${message} (${code})`, code, status: 403 });
  });

  test.each(['API_KEY_REVOKED', 'API_KEY_EXPIRED', 'API_KEY_CREATOR_ACCESS_REVOKED'])(
    'turns a 403 for a key that no longer works into an auth error (%s)',
    async (code) => {
      api()
        .get('/api/v1/flows')
        .reply(403, { error: { code, message: 'This API key no longer works.' } });
      const err = await appTester(App.authentication.test, { authData }).catch((e) => e);
      expect(appError(err)).toMatchObject({ code: 'AuthenticationError', status: 403 });
      expect(appError(err).message).toContain('This API key no longer works.');
    },
  );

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

  test('returns the results of the data formats, also from Find Capture', async () => {
    const data = {
      metadata: { title: 'Example Domain', linkCount: 1, openGraph: { 'og:title': 'Example' } },
      elements: [{ id: 'el_1', tag: 'a', text: 'More', href: 'https://example.com/more', visible: true }],
      json: { price: ['$9', '$19'] },
      audit: {
        scores: { performance: 90, accessibility: 70, seo: 100, security: 80 },
        findings: [{ category: 'seo', severity: 'low', title: 'Short title', detail: 'x' }],
      },
      accessibility: {
        counts: { critical: 1, serious: 0, moderate: 0, minor: 0 },
        violations: [{ rule: 'image-alt', impact: 'critical', elements: 1 }],
        needsReview: [],
      },
    };
    const formats = Object.keys(data);
    const extractSelectors = { price: '.price' };
    api()
      .post('/api/v1/captures', { url: 'https://example.com', formats, extractSelectors })
      .reply(202, { id: 'cap_1', status: 'queued' });
    api()
      .get('/api/v1/captures/cap_1')
      .twice()
      .reply(200, { capture: { ...record, hasArtifact: false, extractedJson: data } });
    const result = await appTester(App.creates.capture.operation.perform, {
      authData,
      inputData: { url: 'https://example.com', formats, extractSelectors },
    });
    expect(result).toEqual(expect.objectContaining({ ...data, markdown: null, file: null }));
    const [found] = await appTester(App.searches.find_capture.operation.perform, {
      authData,
      inputData: { id: 'cap_1' },
    });
    expect(found).toEqual(expect.objectContaining(data));
  });

  test('returns null for formats that were not requested', async () => {
    api().get('/api/v1/captures/cap_1').reply(200, { capture: record });
    const [found] = await appTester(App.searches.find_capture.operation.perform, {
      authData,
      inputData: { id: 'cap_1' },
    });
    expect(found).toMatchObject({
      metadata: null, elements: null, json: null, audit: null, accessibility: null,
    });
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

describe('Capture Website with a preset', () => {
  // What Zapier saves for a step whose fields were not touched.
  const untouched = {
    url: 'https://example.com',
    formats: ['png'],
    deviceProfile: 'desktop',
    fullPage: 'false',
    blockAdsAndBanners: 'false',
  };
  const capture = async (inputData, body, record = {}) => {
    api().post('/api/v1/captures', body).reply(202, { id: 'cap_1', status: 'queued' });
    api()
      .get('/api/v1/captures/cap_1')
      .reply(200, { capture: { id: 'cap_1', status: 'completed', hasArtifact: true, ...record } });
    return appTester(App.creates.capture.operation.perform, { authData, inputData });
  };

  test('keeps the preset values that the step did not change, and returns its file', async () => {
    const result = await capture(
      { ...untouched, preset: 'mobile' },
      { url: 'https://example.com', preset: 'mobile' },
      { formats: ['markdown', 'jpeg'] },
    );
    expect(result.file).toMatch(/cap_1\.jpg/);
  });

  test('sends changed values and the fields listed in Override Preset', async () => {
    await capture(
      { ...untouched, preset: 'mobile', fullPage: 'true', formats: ['png', 'text'] },
      { url: 'https://example.com', preset: 'mobile', fullPage: true, formats: ['png', 'text'] },
    );
    await capture(
      { ...untouched, preset: 'mobile', overridePreset: ['formats', 'deviceProfile', 'fullPage'] },
      {
        url: 'https://example.com',
        preset: 'mobile',
        formats: ['png'],
        deviceProfile: 'desktop',
        fullPage: false,
      },
    );
  });

  test('sends the same body as before without a preset', async () => {
    await capture(untouched, {
      url: 'https://example.com',
      formats: ['png'],
      deviceProfile: 'desktop',
      fullPage: false,
      blockAdsAndBanners: false,
    });
  });
});

describe('status checks that fail after the job was accepted', () => {
  // [action, submit path, status path, input, key of the job in the body, a finished job]
  const url = 'https://example.com';
  const actions = [
    ['capture', '/api/v1/captures', '/api/v1/captures/j1', { url, formats: ['png'] }, 'capture'],
    ['extract_markdown', '/api/v1/captures', '/api/v1/captures/j1', { url }, 'capture'],
    ['run_flow', '/api/v1/flows/37/run', '/api/v1/flows/37/runs/j1', { flowId: '37' }, 'run'],
  ];
  const run = (action, inputData) =>
    appTester(App.creates[action].operation.perform, { authData, inputData });
  const limited = { error: { code: 'RATE_LIMITED', message: 'Too many requests.' } };

  // nock answers one POST only: a second submission would fail the test.
  test.each(actions)('%s keeps polling the job', async (action, submit, status, input, job) => {
    api().post(submit).reply(202, { id: 'j1', status: 'queued' });
    api().get(status).reply(429, limited);
    api().get(status).reply(502, '<html>Bad gateway</html>');
    api().get(status).replyWithError('socket hang up');
    api().get(status).reply(200, { [job]: { id: 'j1', flowId: 37, status: 'completed' } });
    expect(await run(action, input)).toMatchObject({ id: 'j1', status: 'completed', note: null });
  });

  test.each(actions)('%s returns the job when time runs out', async (action, submit, status, input) => {
    api().post(submit).reply(202, { id: 'j1', status: 'queued' });
    api().get(status).reply(429, limited, { 'Retry-After': '30' });
    const result = await run(action, input);
    expect(result).toMatchObject({ id: 'j1', status: 'queued' });
    expect(result.note).toMatch(/still .*The last status check failed: Too many requests\.$/);
  });

  test('stops polling, without failing the step, when the API refuses the status check', async () => {
    api().post('/api/v1/captures').reply(202, { id: 'j1', status: 'queued' });
    api()
      .get('/api/v1/captures/j1')
      .reply(403, { error: { code: 'TOOL_NOT_ALLOWED', message: 'The key cannot read captures.' } });
    const result = await run('capture', { url, formats: ['png'] });
    expect(result).toMatchObject({ id: 'j1', status: 'queued', file: null });
    expect(result.note).toContain('The key cannot read captures.');
  });
});

describe('idempotency keys', () => {
  const keyFor = (value) => idempotencyKey({ inputData: { idempotencyKey: value } }, 'capture');

  test('are unchanged for ASCII values without spaces', () => {
    expect(keyFor('row-42')).toBe('capture-row-42');
    expect(keyFor(' order42~! ')).toBe('capture-order42~!');
    expect(keyFor('a'.repeat(247))).toBe(`capture-${'a'.repeat(247)}`);
    expect(keyFor('  ')).toBeUndefined();
  });

  test('differ for values that differ only in other characters or after 255 characters', () => {
    const long = 'a'.repeat(260);
    const spaced = ['12 3', '1 23', '123', '1\t23', '1\n23', '1  23'];
    const values = ['東京', '日本', 'Zoé', 'Zo', `${long}1`, `${long}2`, ...spaced];
    const keys = values.map(keyFor);
    expect(new Set(keys).size).toBe(values.length);
    expect(values.map(keyFor)).toEqual(keys);
    for (const key of keys) expect(key).toMatch(/^capture-[\x21-\x7e]{1,247}$/);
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
      .query({ status: 'completed', limit: '100' })
      .reply(200, {
        captures: [
          { id: 'cap_b', status: 'completed', artifactMime: 'image/png', expired: false },
          { id: 'cap_a', status: 'completed', artifactMime: null, expired: false },
          { id: 'cap_9', status: 'completed', artifactMime: 'image/png', expired: true },
        ],
        nextCursor: null,
      });
    const items = await appTester(App.triggers.completed_capture.operation.perform, { authData });
    expect(items.map((i) => [i.id, i.hasArtifact])).toEqual([
      ['cap_b', true],
      ['cap_a', false],
      ['cap_9', false],
    ]);
    for (const item of items) expect(Object.keys(item).sort()).toEqual(sampleKeys('completed_capture'));
  });

  describe('New Completed Capture with more than one page', () => {
    const minutesAgo = (n) => new Date(Date.now() - n * 60000).toISOString();
    const page = (cursor, reply) =>
      api()
        .get('/api/v1/captures')
        .query({ status: 'completed', limit: '100', ...(cursor ? { cursor } : {}) })
        .reply(...reply);
    const captures = (prefix, age) =>
      [1, 2].map((n) => ({ id: `${prefix}${n}`, status: 'completed', createdAt: minutesAgo(age + n) }));
    const ids = async () =>
      (await appTester(App.triggers.completed_capture.operation.perform, { authData })).map((i) => i.id);

    test('reads on until the captures are older than any poll interval', async () => {
      page(null, [200, { captures: captures('a', 1), nextCursor: 'a2' }]);
      page('a2', [200, { captures: captures('b', 90), nextCursor: 'b2' }]);
      expect(await ids()).toEqual(['a1', 'a2', 'b1', 'b2']);
    });

    test('reads at most 5 pages', async () => {
      page(null, [200, { captures: captures('p0', 1), nextCursor: 'c1' }]);
      for (const n of [1, 2, 3, 4]) {
        page(`c${n}`, [200, { captures: captures(`p${n}`, 1), nextCursor: `c${n + 1}` }]);
      }
      expect(await ids()).toHaveLength(10);
    });

    test('returns what it has when the capture at the cursor was deleted', async () => {
      page(null, [200, { captures: captures('a', 1), nextCursor: 'a2' }]);
      page('a2', [400, { error: { code: 'INVALID_CURSOR', message: 'Start again.' } }]);
      expect(await ids()).toEqual(['a1', 'a2']);
    });
  });

  test('New Completed Capture does not offer fields that the capture list never fills', () => {
    const { sample, outputFields } = App.triggers.completed_capture.operation;
    const offered = outputFields.map((field) => field.key);
    for (const key of [
      'markdown', 'text', 'metadata', 'elements', 'json', 'audit', 'accessibility', 'diagnosticsSummary',
    ]) {
      expect(offered).not.toContain(key);
      expect(sample[key]).toBeNull();
    }
    expect(offered).toContain('hasArtifact');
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
