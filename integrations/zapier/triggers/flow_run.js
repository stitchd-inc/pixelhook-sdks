'use strict';

const {
  apiUrl,
  isTerminal,
  flowIdField,
  requireFlowId,
  flattenRun,
  runOutputFields,
  runSample,
} = require('../lib/common');

const perform = async (z, bundle) => {
  const flowId = requireFlowId(z, bundle);
  const response = await z.request({
    url: apiUrl(z, bundle, `/api/v1/flows/${encodeURIComponent(flowId)}/runs`),
  });
  // Only finished runs: Zapier sees each id once, so a run that is still going would never
  // trigger again with its result.
  return (response.data.runs || [])
    .filter((run) => isTerminal(run.status))
    .map((run) => flattenRun({ flowId, ...run }))
    .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
};

module.exports = {
  key: 'flow_run',
  noun: 'Flow Run',
  display: {
    label: 'New Flow Run',
    description: 'Triggers when a run of a Capture Flow finishes (completed, failed or blocked).',
  },
  operation: {
    perform,
    inputFields: [flowIdField],
    sample: runSample,
    outputFields: runOutputFields,
  },
};
