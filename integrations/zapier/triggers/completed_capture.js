'use strict';

const { apiUrl, flattenCapture, captureOutputFields, captureSample } = require('../lib/common');

// The capture list has no page content, file flag or diagnostics. Leave those fields out here,
// because they would always look empty. Find Capture returns them.
const NOT_LISTED = ['markdown', 'text', 'hasArtifact', 'diagnosticsSummary'];
const listed = (capture) =>
  Object.fromEntries(Object.entries(capture).filter(([key]) => !NOT_LISTED.includes(key)));

const perform = async (z) => {
  const response = await z.request({
    url: apiUrl('/api/v1/captures'),
    params: { status: 'completed', limit: 50 },
  });
  return (response.data.captures || []).map((capture) => listed(flattenCapture(capture)));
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
    sample: listed(captureSample),
    outputFields: captureOutputFields.filter((field) => !NOT_LISTED.includes(field.key)),
  },
};
