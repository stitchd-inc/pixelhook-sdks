'use strict';

const { apiUrl, flowIdField, requireFlowId } = require('../lib/common');

const perform = async (z, bundle) => {
  const flowId = requireFlowId(z, bundle);
  const wanted = bundle.inputData.status;
  const response = await z.request({
    url: apiUrl(`/api/v1/flows/${encodeURIComponent(flowId)}/alerts`),
    params: { limit: 50 },
  });
  return (response.data.alerts || [])
    .filter((alert) => !wanted || alert.status === wanted)
    .map((alert) => ({
      id: String(alert.id),
      flowId: String(alert.flowId),
      runId: alert.runId === null || alert.runId === undefined ? null : String(alert.runId),
      ruleId: alert.ruleId === undefined ? null : String(alert.ruleId),
      ruleType: alert.ruleType || null,
      status: alert.status,
      summary: alert.summary || '',
      details: alert.details || {},
      createdAt: alert.createdAt,
    }));
};

module.exports = {
  key: 'flow_alert',
  noun: 'Flow Alert',
  display: {
    label: 'New Flow Alert',
    description:
      'Triggers when a Capture Flow alert rule fires or recovers, for example a visual change or a failed check.',
  },
  operation: {
    perform,
    inputFields: [
      flowIdField,
      {
        key: 'status',
        label: 'Alert Status',
        required: false,
        choices: { triggered: 'Triggered', recovered: 'Recovered' },
        helpText: 'Only trigger on this status. Leave empty for both.',
      },
    ],
    sample: {
      id: 'alr_01JFX7D8E9F0G1H2J3K4L5M6N7',
      flowId: '37',
      runId: '4812',
      ruleId: 'rule_visual_1',
      ruleType: 'visual_change',
      status: 'triggered',
      summary: 'Pricing page changed: 6.4% of pixels differ from the previous run.',
      details: { diffPct: 6.4, thresholdPct: 2 },
      createdAt: '2026-12-20T09:00:21.000Z',
    },
    outputFields: [
      { key: 'id', label: 'Alert ID' },
      { key: 'flowId', label: 'Flow ID' },
      { key: 'runId', label: 'Run ID' },
      { key: 'ruleId', label: 'Rule ID' },
      { key: 'ruleType', label: 'Rule Type' },
      { key: 'status', label: 'Status' },
      { key: 'summary', label: 'Summary' },
      // The other rule types have their own details, which Zapier finds in the live result.
      { key: 'details__diffPct', label: 'Changed Pixels (%)', type: 'number' },
      { key: 'details__thresholdPct', label: 'Change Threshold (%)', type: 'number' },
      { key: 'createdAt', label: 'Created At', type: 'datetime' },
    ],
  },
};
