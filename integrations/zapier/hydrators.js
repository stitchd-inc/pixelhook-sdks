'use strict';

const { apiUrl } = require('./lib/common');

/**
 * Downloads a capture file with the connection's API key and stashes it, so Zapier can pass it
 * on to Google Drive, S3, email and so on. Runs only when a later step uses the file.
 */
const downloadArtifact = async (z, bundle) => {
  const { captureId, kind, filename } = bundle.inputData;
  const query = kind ? `?kind=${encodeURIComponent(kind)}` : '';
  const request = z.request({
    url: apiUrl(z, bundle, `/api/v1/captures/${encodeURIComponent(captureId)}/artifact${query}`),
    raw: true,
  });
  return z.stashFile(request, undefined, filename);
};

module.exports = { downloadArtifact };
