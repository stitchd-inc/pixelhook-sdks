'use strict';

const {
  apiUrl,
  handleErrors,
  flattenCapture,
  captureOutputFields,
  formatOutputFields,
  captureSample,
} = require('../lib/common');

const perform = async (z, bundle) => {
  const id = String(bundle.inputData.id || '').trim();
  // A blank ID would request the list of captures instead of one capture.
  if (!id) return [];
  const response = await z.request({
    url: apiUrl(`/api/v1/captures/${encodeURIComponent(id)}`),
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
      'Finds a capture by its ID and returns its status, page title, format results (such as Markdown, metadata and audit scores) and errors.',
  },
  operation: {
    perform,
    inputFields: [
      {
        key: 'id',
        label: 'Capture ID',
        required: true,
        dynamic: 'list_captures.id.name',
        helpText:
          'Choose a recent capture, or map the capture ID from an earlier step, for example `cap_01JFX3K9Q2M7ZP4T8V6N5R2W1A`.',
      },
    ],
    sample: captureSample,
    outputFields: [...captureOutputFields, ...formatOutputFields],
  },
};
