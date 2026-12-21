'use strict';

const {
  apiUrl,
  pollUntil,
  isTerminal,
  idempotencyKey,
  idempotencyField,
  flowIdField,
  requireFlowId,
  flattenRun,
  runOutputFields,
  runSample,
} = require('../lib/common');

const PENDING_NOTE =
  'The run is still in progress. Zapier gives a step about 30 seconds, so this step returns now. ' +
  'Use the "New Flow Run" trigger to act on finished runs.';

const perform = async (z, bundle) => {
  const startedAt = Date.now();
  const flowId = encodeURIComponent(requireFlowId(z, bundle));
  const key = idempotencyKey(bundle, 'flow_run');
  const accepted = await z.request({
    url: apiUrl(z, bundle, `/api/v1/flows/${flowId}/run`),
    method: 'POST',
    headers: key ? { 'Idempotency-Key': key } : {},
  });
  const runId = encodeURIComponent(accepted.data.id);

  const body = await pollUntil(
    async () => {
      const response = await z.request({
        url: apiUrl(z, bundle, `/api/v1/flows/${flowId}/runs/${runId}`),
      });
      return response.data;
    },
    (b) => isTerminal(b.run && b.run.status),
    startedAt,
  );

  const result = flattenRun(body.run);
  result.captureIds = (body.captures || []).map((c) => c.id).filter(Boolean);
  result.note = isTerminal(result.status) ? null : PENDING_NOTE;
  return result;
};

module.exports = {
  key: 'run_flow',
  noun: 'Flow Run',
  display: {
    label: 'Run Flow',
    description: 'Starts a run of a saved Capture Flow and returns the run.',
  },
  operation: {
    perform,
    inputFields: [flowIdField, idempotencyField],
    sample: {
      ...runSample,
      captureIds: ['cap_01JFX5A1B2C3', 'cap_01JFX5A1B2C4', 'cap_01JFX5A1B2C5'],
      note: null,
    },
    outputFields: [
      ...runOutputFields,
      { key: 'captureIds', label: 'Capture IDs', list: true },
      { key: 'note', label: 'Note' },
    ],
  },
};
