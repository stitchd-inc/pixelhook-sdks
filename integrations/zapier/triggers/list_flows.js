'use strict';

const { apiUrl } = require('../lib/common');

const perform = async (z, bundle) => {
  const response = await z.request({ url: apiUrl(z, bundle, '/api/v1/flows') });
  return (response.data.flows || []).map((flow) => ({
    id: String(flow.id),
    name: flow.name || `Flow ${flow.id}`,
    enabled: flow.enabled !== false,
  }));
};

module.exports = {
  key: 'list_flows',
  noun: 'Flow',
  display: {
    label: 'List Flows',
    description: 'Lists the Capture Flows in the project, for dropdowns.',
    hidden: true,
  },
  operation: {
    perform,
    sample: { id: '37', name: 'Pricing page monitor', enabled: true },
    outputFields: [
      { key: 'id', label: 'Flow ID' },
      { key: 'name', label: 'Name' },
      { key: 'enabled', label: 'Enabled', type: 'boolean' },
    ],
  },
};
