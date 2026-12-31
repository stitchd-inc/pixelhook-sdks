'use strict';

const { apiUrl, flattenCapture, captureOutputFields, captureSample } = require('../lib/common');

/**
 * The capture list has no format results (Markdown, metadata, audit, ...) or diagnostics, and reading
 * every capture would not fit in Zapier's time limit. The keys stay in the output (always null) for
 * Zaps that already map them.
 */
const DETAIL_KEYS = [
  'markdown', 'text', 'metadata', 'elements', 'json', 'audit', 'accessibility', 'diagnosticsSummary',
];

/** List rows have no `hasArtifact`: `artifactMime` is the type of the stored file, if any. */
const hasArtifact = (row) => Boolean(row.artifactMime) && !row.zeroRetention && !row.expired;

const PAGE_SIZE = 100;
const MAX_PAGES = 5;
/** Longer than Zapier's longest poll interval (15 minutes) plus the longest capture. */
const LOOKBACK_MS = 60 * 60 * 1000;

/**
 * The newest completed captures. A busy project completes more than a page between two polls, so it
 * reads on until the captures are too old to be new to Zapier (at most MAX_PAGES pages).
 */
const perform = async (z) => {
  const rows = [];
  let cursor;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await z.request({
      url: apiUrl('/api/v1/captures'),
      params: { status: 'completed', limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) },
      // The capture at the cursor can be deleted between two pages, and a later page can meet a
      // rate limit: keep what was read. The next poll reads the last hour again.
      skipThrowForStatus: page > 0,
    });
    if (response.status >= 400) break;
    rows.push(...(response.data.captures || []));
    cursor = response.data.nextCursor;
    const oldest = rows.length ? Date.parse(rows[rows.length - 1].createdAt) : NaN;
    if (!cursor || !(oldest > Date.now() - LOOKBACK_MS)) break;
  }
  return rows.map((row) => flattenCapture({ ...row, hasArtifact: hasArtifact(row) }));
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
