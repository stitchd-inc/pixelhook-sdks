'use strict';

const { apiUrl, flattenCapture, captureOutputFields, captureSample } = require('../lib/common');

const perform = async (z, bundle) => {
  const response = await z.request({
    url: apiUrl(z, bundle, '/api/v1/captures'),
    params: { status: 'completed', limit: 50 },
  });
  return (response.data.captures || []).map(flattenCapture);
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
    sample: captureSample,
    outputFields: captureOutputFields,
  },
};
