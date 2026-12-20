'use strict';

const {
  apiUrl,
  handleErrors,
  flattenCapture,
  captureOutputFields,
  captureSample,
} = require('../lib/common');

const perform = async (z, bundle) => {
  const id = String(bundle.inputData.id || '').trim();
  const response = await z.request({
    url: apiUrl(z, bundle, `/api/v1/captures/${encodeURIComponent(id)}`),
    skipThrowForStatus: true,
  });
  if (response.status === 404) return [];
  // Any other error gets the app's usual error message.
  await handleErrors({ ...response, skipThrowForStatus: false }, z);
  return [flattenCapture({ id, ...response.data.capture })];
};

module.exports = {
  key: 'find_capture',
  noun: 'Capture',
  display: {
    label: 'Find Capture',
    description:
      'Finds a capture by its ID and returns its status, page title, Markdown, text and errors.',
  },
  operation: {
    perform,
    inputFields: [
      {
        key: 'id',
        label: 'Capture ID',
        required: true,
        helpText: 'The capture ID, for example `cap_01JFX3K9Q2M7ZP4T8V6N5R2W1A`.',
      },
    ],
    sample: captureSample,
    outputFields: captureOutputFields,
  },
};
