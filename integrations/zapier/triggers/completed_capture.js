'use strict';

const { apiUrl, flattenCapture, captureOutputFields, captureSample } = require('../lib/common');

/**
 * The capture list has no Markdown, text or diagnostics, and reading every capture would not fit in
 * Zapier's time limit. The keys stay in the output (always null) for Zaps that already map them.
 */
const DETAIL_KEYS = ['markdown', 'text', 'diagnosticsSummary'];

/** List rows have no `hasArtifact`: `artifactMime` is the type of the stored file, if any. */
const hasArtifact = (row) => Boolean(row.artifactMime) && !row.zeroRetention && !row.expired;

const perform = async (z) => {
  const response = await z.request({
    url: apiUrl('/api/v1/captures'),
    params: { status: 'completed', limit: 50 },
  });
  return (response.data.captures || []).map((row) =>
    flattenCapture({ ...row, hasArtifact: hasArtifact(row) }),
  );
};

module.exports = {
  key: 'completed_capture',
  noun: 'Capture',
  display: {
    label: 'New Completed Capture',
    description: 'Triggers when a capture in your Pixelhook project completes.',
  },
  operation: {
    perform,
    sample: { ...captureSample, ...Object.fromEntries(DETAIL_KEYS.map((key) => [key, null])) },
    outputFields: captureOutputFields.filter((field) => !DETAIL_KEYS.includes(field.key)),
  },
};
