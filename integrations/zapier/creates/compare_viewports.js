'use strict';

const {
  apiUrl,
  pollUntil,
  isTerminal,
  idempotencyKey,
  idempotencyField,
} = require('../lib/common');

const DEVICE_PROFILES = [
  'desktop', 'desktop_1440p', 'desktop_4k', 'laptop', 'ipad_pro', 'iphone_15_pro', 'pixel_8',
];
const PENDING_NOTE =
  'The comparison is still running. Zapier gives a step about 30 seconds, so this step returns now. ' +
  'Open it in the Pixelhook dashboard with this ID.';

const perform = async (z, bundle) => {
  const startedAt = Date.now();
  const profiles = [].concat(bundle.inputData.profiles || []).filter(Boolean);
  if (profiles.length && (profiles.length < 2 || profiles.length > 4)) {
    throw new z.errors.Error('Choose 2 to 4 devices, or leave Devices empty.', 'InvalidInput', 400);
  }
  const body = { url: String(bundle.inputData.url || '').trim() };
  if (profiles.length) body.profiles = profiles;

  const key = idempotencyKey(bundle, 'comparison');
  const accepted = await z.request({
    url: apiUrl(z, bundle, '/api/v1/comparisons'),
    method: 'POST',
    headers: key ? { 'Idempotency-Key': key } : {},
    body,
  });
  const id = accepted.data.id;

  const data = await pollUntil(
    async () => {
      const response = await z.request({
        url: apiUrl(z, bundle, `/api/v1/comparisons/${encodeURIComponent(id)}`),
      });
      return response.data;
    },
    (d) => isTerminal(d.comparison && d.comparison.status),
    startedAt,
  );

  // `comparison` is the job status while running, then the stored result; zero-retention
  // comparisons return the result once in `result`.
  const comparison = data.result || data.comparison || {};
  const status = (data.comparison && data.comparison.status) || comparison.status || 'queued';
  if (status === 'failed' || status === 'blocked') {
    const error = (data.comparison && data.comparison.error) || {};
    throw new z.errors.Error(
      `Comparison ${id} ${status}: ${error.message || 'No reason given.'} (${error.code || 'COMPARISON_FAILED'})`,
      error.code || 'COMPARISON_FAILED',
      422,
    );
  }

  const summary = comparison.summary || {};
  return {
    id: comparison.id || id,
    status,
    url: comparison.url || body.url,
    creditsCharged: comparison.creditsCharged === undefined ? null : comparison.creditsCharged,
    profilesCompared: summary.profilesCompared === undefined ? null : summary.profilesCompared,
    succeeded: summary.succeeded === undefined ? null : summary.succeeded,
    textLengthDeltaMax: summary.textLengthDeltaMax === undefined ? null : summary.textLengthDeltaMax,
    // Screenshots are left out: base64 images are too large for Zapier fields.
    results: (comparison.results || []).map((r) => ({
      profile: r.profile,
      status: r.status,
      pageTitle: r.pageTitle,
      viewportWidth: r.viewport && r.viewport.width,
      viewportHeight: r.viewport && r.viewport.height,
      durationMs: r.durationMs,
      textLength: r.textLength,
      contentParityPct: r.contentParityPct,
      latencyDeltaMs: r.latencyDeltaMs,
    })),
    note: isTerminal(status) ? null : PENDING_NOTE,
  };
};

module.exports = {
  key: 'compare_viewports',
  noun: 'Comparison',
  display: {
    label: 'Compare Viewports',
    description:
      'Captures one URL on 2 to 4 devices and compares the results (Pixelhook Starter plan and above).',
  },
  operation: {
    perform,
    inputFields: [
      { key: 'url', label: 'URL', required: true, helpText: 'The page to compare.' },
      {
        key: 'profiles',
        label: 'Devices',
        list: true,
        required: false,
        choices: DEVICE_PROFILES,
        helpText: '2 to 4 devices. Leave empty for desktop and iphone_15_pro. Each device costs 1 credit.',
      },
      idempotencyField,
    ],
    sample: {
      id: 'cmp_01JFX6C7D8E9F0G1H2J3K4L5M6',
      status: 'completed',
      url: 'https://example.com',
      creditsCharged: 2,
      profilesCompared: 2,
      succeeded: 2,
      textLengthDeltaMax: 4.2,
      results: [
        {
          profile: 'desktop',
          status: 'completed',
          pageTitle: 'Example Domain',
          viewportWidth: 1920,
          viewportHeight: 1080,
          durationMs: 1830,
          textLength: 1256,
          contentParityPct: 100,
          latencyDeltaMs: 0,
        },
        {
          profile: 'iphone_15_pro',
          status: 'completed',
          pageTitle: 'Example Domain',
          viewportWidth: 393,
          viewportHeight: 852,
          durationMs: 2010,
          textLength: 1203,
          contentParityPct: 95.8,
          latencyDeltaMs: 180,
        },
      ],
      note: null,
    },
    outputFields: [
      { key: 'id', label: 'Comparison ID' },
      { key: 'status', label: 'Status' },
      { key: 'url', label: 'URL' },
      { key: 'creditsCharged', label: 'Credits Charged', type: 'number' },
      { key: 'profilesCompared', label: 'Devices Compared', type: 'integer' },
      { key: 'succeeded', label: 'Devices Succeeded', type: 'integer' },
      { key: 'textLengthDeltaMax', label: 'Largest Text Length Difference (%)', type: 'number' },
      { key: 'results[]profile', label: 'Result Device' },
      { key: 'results[]status', label: 'Result Status' },
      { key: 'results[]pageTitle', label: 'Result Page Title' },
      { key: 'results[]viewportWidth', label: 'Result Viewport Width', type: 'integer' },
      { key: 'results[]viewportHeight', label: 'Result Viewport Height', type: 'integer' },
      { key: 'results[]durationMs', label: 'Result Duration (ms)', type: 'integer' },
      { key: 'results[]textLength', label: 'Result Text Length', type: 'integer' },
      { key: 'results[]contentParityPct', label: 'Result Content Parity (%)', type: 'number' },
      { key: 'results[]latencyDeltaMs', label: 'Result Latency Difference (ms)', type: 'integer' },
      { key: 'note', label: 'Note' },
    ],
  },
};
