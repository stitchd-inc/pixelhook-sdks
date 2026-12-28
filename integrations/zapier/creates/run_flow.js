'use strict';

const {
  apiUrl,
  pollJob,
  pendingNote,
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
    url: apiUrl(`/api/v1/flows/${flowId}/run`),
    method: 'POST',
    headers: key ? { 'Idempotency-Key': key } : {},
  });
  const runId = accepted.data.id;

  const { body, problem } = await pollJob(
    z,
    `/api/v1/flows/${flowId}/runs/${encodeURIComponent(runId)}`,
    (b) => isTerminal(b.run && b.run.status),
    startedAt,
  );

  const result = flattenRun(
    body.run || {
      id: runId,
      flowId: requireFlowId(z, bundle),
      status: accepted.data.status || 'queued',
    },
  );
  result.captureIds = (body.captures || []).map((c) => c.id).filter(Boolean);
  result.note = isTerminal(result.status) ? null : pendingNote(PENDING_NOTE, problem);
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
