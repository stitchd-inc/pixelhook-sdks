'use strict';

const { createHash } = require('node:crypto');

const { version } = require('../package.json');

const CLIENT_ID = `pixelhook-zapier/${version}`;
const BASE_URL = 'https://pixelhook.dev';
const TERMINAL = new Set(['completed', 'failed', 'blocked']);
const IMAGE_FORMATS = ['png', 'jpeg', 'avif', 'webp', 'tiff', 'gif'];

// Zapier stops an action after 30 seconds, so polling gets about 25 of them.
// Tests shorten these values.
const timing = { budgetMs: 25000, firstDelayMs: 1000, maxDelayMs: 5000 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const apiUrl = (path) => `${BASE_URL}${path}`;

/** beforeRequest: add the API key and client headers to requests for the Pixelhook API. */
const addHeaders = (request, z, bundle) => {
  request.headers = request.headers || {};
  request.headers['X-Pixelhook-Client'] = CLIENT_ID;
  const key = bundle.authData && bundle.authData.apiKey;
  // Never send the key to a host other than the Pixelhook API.
  if (key && String(request.url).startsWith(`${BASE_URL}/`)) {
    request.headers.Authorization = `Bearer ${key}`;
  }
  // Let handleErrors turn 429 into a ThrottledError that keeps the API's message.
  request.throwForThrottlingEarly = false;
  return request;
};

/** afterResponse: turn `{ error: { code, message } }` responses into clear Zapier errors. */
const handleErrors = async (response, z) => {
  if (response.status < 400 || response.skipThrowForStatus) return response;

  let body = null;
  if (response.request && response.request.raw) {
    try {
      body = JSON.parse(await response.text());
    } catch (_e) {
      body = null;
    }
  } else {
    body = response.data;
  }
  const error = (body && body.error) || {};
  const status = response.status;
  const code = error.code || `HTTP_${status}`;
  const message = error.message || `Pixelhook returned HTTP ${status}.`;

  // Zapier marks the connection as broken on an AuthenticationError, so other 403s (a plan limit, a
  // workspace policy, a key without this permission) keep their own code.
  if (status === 401 || (status === 403 && code.startsWith('API_KEY_'))) {
    throw new z.errors.Error(
      `Pixelhook rejected the API key: ${message} Check the key in the Pixelhook dashboard and reconnect the account.`,
      'AuthenticationError',
      status,
    );
  }
  if (status === 429) {
    const retryAfter = parseInt(response.headers.get('retry-after'), 10);
    throw new z.errors.ThrottledError(
      `Pixelhook is busy (${code}): ${message}`,
      Number.isNaN(retryAfter) ? undefined : retryAfter,
    );
  }
  if (code === 'FLOW_PAUSED') {
    throw new z.errors.Error(
      'This Capture Flow is paused, so it cannot run. Resume it in the Pixelhook dashboard, then try again.',
      code,
      status,
    );
  }
  throw new z.errors.Error(`${message} (${code})`, code, status);
};

/**
 * Read a submitted job's status at `path` until `isDone(body)` or the time budget (from
 * `startedAt`) runs out. Delays grow 1 s, 2 s, 4 s, then 5 s.
 *
 * Never throws: an error here would make Zapier run the whole step again, which starts (and
 * charges for) a second job. Returns the last body read (`{}` if none) and `problem`, the reason
 * why the last status check failed (null when it did not).
 */
const pollJob = async (z, path, isDone, startedAt) => {
  const deadline = startedAt + timing.budgetMs;
  let delay = timing.firstDelayMs;
  let body = {};
  for (;;) {
    let problem = null;
    let wait = delay;
    let final = false;
    try {
      const response = await z.request({
        url: apiUrl(path),
        skipThrowForStatus: true,
        // A request that hangs must not outlive the step.
        timeout: Math.max(1000, deadline - Date.now()),
      });
      if (response.status < 400) {
        body = response.data || {};
        if (isDone(body)) return { body, problem };
      } else {
        const error = (response.data && response.data.error) || {};
        problem = error.message || `Pixelhook returned HTTP ${response.status}.`;
        // Only a rate limit or a server error can pass by itself.
        final = response.status < 500 && response.status !== 429;
        const retryAfter = parseInt(response.headers.get('retry-after'), 10);
        if (retryAfter > 0) wait = Math.max(wait, retryAfter * 1000);
      }
    } catch (error) {
      problem = error.message;
    }
    if (final || Date.now() + wait > deadline) return { body, problem };
    await sleep(wait);
    delay = Math.min(delay * 2, timing.maxDelayMs);
  }
};

/** The `note` of a job that has not ended: `note`, and why its status is not known. */
const pendingNote = (note, problem) =>
  problem ? `${note} The last status check failed: ${problem}` : note;

const isTerminal = (status) => TERMINAL.has(status);

/**
 * The Idempotency-Key for a job submission: only the user's own key, mapped from their trigger.
 * Zapier gives a step no id of its own, and a key derived from the inputs would return an earlier
 * job to a Zap that legitimately runs the same capture or flow again, so none is invented.
 */
const idempotencyKey = (bundle, kind) => {
  const own = String(bundle.inputData.idempotencyKey || '').trim();
  if (!own) return undefined;
  const key = `${kind}-${own}`;
  // The API takes 1-255 printable ASCII characters without spaces. Removing or cutting off the rest
  // could give two values the same key (and so the same job): send a hash of the value instead.
  if (/[^\x21-\x7e]/.test(own) || key.length > 255) {
    return `${kind}-${createHash('sha256').update(own).digest('hex')}`;
  }
  return key;
};

const idempotencyField = {
  key: 'idempotencyKey',
  label: 'Idempotency Key',
  required: false,
  helpText:
    'Optional. Pixelhook returns the first job for a repeated key (for 24 hours) instead of starting a new one. Map a unique value from your trigger, such as a row ID, to make sure each item is processed only once. Any text works.',
};

/** A capture record as flat Zapier output. */
const flattenCapture = (capture) => {
  const extracted = capture.extractedJson || {};
  return {
    id: capture.id,
    status: capture.status,
    pageTitle: capture.pageTitle || null,
    targetUrl: capture.targetUrl || null,
    finalUrl: capture.finalUrl || null,
    httpStatus: capture.httpStatus === undefined ? null : capture.httpStatus,
    markdown: extracted.markdown || null,
    text: extracted.text || null,
    // The results of the formats with the same names, as the API returns them.
    metadata: extracted.metadata || null,
    elements: extracted.elements || null,
    json: extracted.json || null,
    audit: extracted.audit || null,
    accessibility: extracted.accessibility || null,
    creditsCharged: capture.creditsCharged === undefined ? null : capture.creditsCharged,
    durationMs: capture.durationMs === undefined ? null : capture.durationMs,
    hasArtifact: Boolean(capture.hasArtifact),
    errorCode: capture.errorCode || null,
    errorMessage: capture.errorMessage || null,
    diagnosticsSummary: (capture.diagnostics && capture.diagnostics.summary) || null,
    createdAt: capture.createdAt || null,
    completedAt: capture.completedAt || null,
    expiresAt: capture.expiresAt || null,
  };
};

const captureOutputFields = [
  { key: 'id', label: 'Capture ID' },
  { key: 'status', label: 'Status' },
  { key: 'pageTitle', label: 'Page Title' },
  { key: 'targetUrl', label: 'Target URL' },
  { key: 'finalUrl', label: 'Final URL' },
  { key: 'httpStatus', label: 'HTTP Status', type: 'integer' },
  { key: 'markdown', label: 'Markdown' },
  { key: 'text', label: 'Text' },
  { key: 'creditsCharged', label: 'Credits Charged', type: 'number' },
  { key: 'durationMs', label: 'Duration (ms)', type: 'integer' },
  { key: 'hasArtifact', label: 'Has File', type: 'boolean' },
  { key: 'errorCode', label: 'Error Code' },
  { key: 'errorMessage', label: 'Error Message' },
  { key: 'diagnosticsSummary', label: 'Diagnostics Summary' },
  { key: 'createdAt', label: 'Created At', type: 'datetime' },
  { key: 'completedAt', label: 'Completed At', type: 'datetime' },
  { key: 'expiresAt', label: 'Expires At', type: 'datetime' },
];

/**
 * The main values of the formats that return data. Only a single capture has them, not a list row.
 * `json` has the names that the user chose, so Zapier takes its fields from the step's test result.
 */
const formatOutputFields = [
  { key: 'metadata__title', label: 'Metadata Title' },
  { key: 'metadata__description', label: 'Metadata Description' },
  { key: 'metadata__canonical', label: 'Metadata Canonical URL' },
  { key: 'metadata__lang', label: 'Metadata Language' },
  { key: 'metadata__ogTitle', label: 'Metadata Open Graph Title' },
  { key: 'metadata__ogDescription', label: 'Metadata Open Graph Description' },
  { key: 'metadata__ogImage', label: 'Metadata Open Graph Image' },
  { key: 'metadata__linkCount', label: 'Metadata Link Count', type: 'integer' },
  { key: 'metadata__imageCount', label: 'Metadata Image Count', type: 'integer' },
  { key: 'elements[]id', label: 'Element ID' },
  { key: 'elements[]tag', label: 'Element Tag' },
  { key: 'elements[]role', label: 'Element Role' },
  { key: 'elements[]text', label: 'Element Text' },
  { key: 'elements[]href', label: 'Element Link' },
  { key: 'elements[]visible', label: 'Element Visible', type: 'boolean' },
  { key: 'audit__scores__performance', label: 'Audit Performance Score', type: 'integer' },
  { key: 'audit__scores__accessibility', label: 'Audit Accessibility Score', type: 'integer' },
  { key: 'audit__scores__seo', label: 'Audit SEO Score', type: 'integer' },
  { key: 'audit__scores__security', label: 'Audit Security Score', type: 'integer' },
  { key: 'audit__findings[]category', label: 'Audit Finding Category' },
  { key: 'audit__findings[]severity', label: 'Audit Finding Severity' },
  { key: 'audit__findings[]title', label: 'Audit Finding Title' },
  { key: 'audit__findings[]detail', label: 'Audit Finding Detail' },
  { key: 'accessibility__counts__critical', label: 'Accessibility Critical Count', type: 'integer' },
  { key: 'accessibility__counts__serious', label: 'Accessibility Serious Count', type: 'integer' },
  { key: 'accessibility__counts__moderate', label: 'Accessibility Moderate Count', type: 'integer' },
  { key: 'accessibility__counts__minor', label: 'Accessibility Minor Count', type: 'integer' },
  { key: 'accessibility__violations[]rule', label: 'Accessibility Problem Rule' },
  { key: 'accessibility__violations[]impact', label: 'Accessibility Problem Impact' },
  { key: 'accessibility__violations[]help', label: 'Accessibility Problem Description' },
  { key: 'accessibility__violations[]helpUrl', label: 'Accessibility Problem Help URL' },
  { key: 'accessibility__violations[]elements', label: 'Accessibility Problem Elements', type: 'integer' },
];

const captureSample = {
  id: 'cap_01JFX3K9Q2M7ZP4T8V6N5R2W1A',
  status: 'completed',
  pageTitle: 'Example Domain',
  targetUrl: 'https://example.com',
  finalUrl: 'https://example.com/',
  httpStatus: 200,
  markdown: '# Example Domain\n\nThis domain is for use in illustrative examples in documents.',
  text: null,
  metadata: {
    title: 'Example Domain',
    description: null,
    canonical: null,
    lang: 'en',
    ogTitle: null,
    ogDescription: null,
    ogImage: null,
    linkCount: 1,
    imageCount: 0,
  },
  elements: [
    { id: 'el_1', tag: 'h1', role: null, text: 'Example Domain', href: null, visible: true },
    { id: 'el_2', tag: 'a', role: null, text: 'Learn more', href: 'https://example.com/more', visible: true },
  ],
  json: { heading: ['Example Domain'] },
  audit: {
    scores: { performance: 92, accessibility: 88, seo: 75, security: 80 },
    findings: [
      {
        category: 'seo',
        severity: 'medium',
        title: 'Missing meta description',
        detail: 'The page has no meta description.',
      },
    ],
  },
  accessibility: {
    counts: { critical: 0, serious: 1, moderate: 0, minor: 0 },
    violations: [
      {
        rule: 'color-contrast',
        impact: 'serious',
        help: 'Elements must meet minimum color contrast ratio thresholds',
        helpUrl: 'https://dequeuniversity.com/rules/axe/4.14/color-contrast',
        elements: 1,
      },
    ],
  },
  creditsCharged: 3,
  durationMs: 2140,
  hasArtifact: true,
  errorCode: null,
  errorMessage: null,
  diagnosticsSummary: null,
  createdAt: '2026-12-20T14:03:11.000Z',
  completedAt: '2026-12-20T14:03:13.140Z',
  expiresAt: '2027-01-19T14:03:13.140Z',
};

const flowIdField = {
  key: 'flowId',
  label: 'Capture Flow',
  required: true,
  dynamic: 'list_flows.id.name',
  helpText: 'The Capture Flow, from your Pixelhook project.',
};

/** The chosen flow's ID. A mapped field can be blank at run time, which would change the API path. */
const requireFlowId = (z, bundle) => {
  const id = String(bundle.inputData.flowId || '').trim();
  if (!id) throw new z.errors.Error('Choose a Capture Flow.', 'InvalidInput', 400);
  return id;
};

const PENDING_NOTE =
  'The capture is still running. Zapier gives a step about 30 seconds, so this step returns now. ' +
  'Use the "Find Capture" search with this ID in a later step (for example after a Delay) to get the result.';

/**
 * Submit a capture and poll until it ends or the time budget runs out. Returns the flat record as
 * `result` and the capture's formats (chosen by the preset when `body` has none); throws when the
 * capture failed or was blocked.
 */
const submitAndWait = async (z, bundle, body) => {
  const startedAt = Date.now();
  const key = idempotencyKey(bundle, 'capture');
  const accepted = await z.request({
    url: apiUrl('/api/v1/captures'),
    method: 'POST',
    headers: key ? { 'Idempotency-Key': key } : {},
    body,
  });
  const id = accepted.data.id;

  const polled = await pollJob(
    z,
    `/api/v1/captures/${encodeURIComponent(id)}`,
    (b) => isTerminal(b.capture && b.capture.status),
    startedAt,
  );
  const capture = polled.body.capture || { status: accepted.data.status || 'queued' };

  if (capture.status === 'failed' || capture.status === 'blocked') {
    const code = capture.errorCode || (capture.error && capture.error.code) || 'CAPTURE_FAILED';
    const message =
      capture.errorMessage || (capture.error && capture.error.message) || 'No reason given.';
    throw new z.errors.Error(`Capture ${id} ${capture.status}: ${message} (${code})`, code, 422);
  }

  const result = flattenCapture({ ...capture, id: capture.id || id });
  result.note = isTerminal(capture.status) ? null : pendingNote(PENDING_NOTE, polled.problem);
  return { result, formats: body.formats || capture.formats || [] };
};

const flattenRun = (run) => ({
  id: String(run.id),
  flowId: String(run.flowId),
  status: run.status,
  pagesCaptured: run.pagesCaptured === undefined ? null : run.pagesCaptured,
  creditsCharged: run.creditsCharged === undefined ? null : run.creditsCharged,
  errorMessage: run.errorMessage || null,
  startedAt: run.startedAt || null,
  completedAt: run.completedAt || null,
});

const runOutputFields = [
  { key: 'id', label: 'Run ID' },
  { key: 'flowId', label: 'Flow ID' },
  { key: 'status', label: 'Status' },
  { key: 'pagesCaptured', label: 'Pages Captured', type: 'integer' },
  { key: 'creditsCharged', label: 'Credits Charged', type: 'number' },
  { key: 'errorMessage', label: 'Error Message' },
  { key: 'startedAt', label: 'Started At', type: 'datetime' },
  { key: 'completedAt', label: 'Completed At', type: 'datetime' },
];

const runSample = {
  id: '4812',
  flowId: '37',
  status: 'completed',
  pagesCaptured: 3,
  creditsCharged: 3,
  errorMessage: null,
  startedAt: '2026-12-20T09:00:02.000Z',
  completedAt: '2026-12-20T09:00:19.000Z',
};

module.exports = {
  CLIENT_ID,
  IMAGE_FORMATS,
  timing,
  sleep,
  apiUrl,
  addHeaders,
  handleErrors,
  pollJob,
  pendingNote,
  isTerminal,
  idempotencyKey,
  idempotencyField,
  flattenCapture,
  captureOutputFields,
  formatOutputFields,
  captureSample,
  flowIdField,
  requireFlowId,
  submitAndWait,
  flattenRun,
  runOutputFields,
  runSample,
};
