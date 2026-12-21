'use strict';

const { apiUrl } = require('../lib/common');

const perform = async (z, bundle) => {
  const response = await z.request({
    url: apiUrl(z, bundle, '/api/v1/captures'),
    params: { limit: 100 },
  });
  // Expired captures are still listed, but their results are deleted and reading one fails.
  return (response.data.captures || [])
    .filter((capture) => !capture.expired)
    .map((capture) => ({
      id: capture.id,
      name: `${capture.pageTitle || capture.targetUrl || 'HTML capture'} (${capture.status})`,
      status: capture.status,
      createdAt: capture.createdAt || null,
    }));
};

module.exports = {
  key: 'list_captures',
  noun: 'Capture',
  display: {
    label: 'List Captures',
    description: 'Lists the recent captures in the project, for dropdowns.',
    hidden: true,
  },
  operation: {
    perform,
    sample: {
      id: 'cap_01JFX3K9Q2M7ZP4T8V6N5R2W1A',
      name: 'Example Domain (completed)',
      status: 'completed',
      createdAt: '2026-12-20T14:03:11.000Z',
    },
    outputFields: [
      { key: 'id', label: 'Capture ID' },
      { key: 'name', label: 'Name' },
      { key: 'status', label: 'Status' },
      { key: 'createdAt', label: 'Created At', type: 'datetime' },
    ],
  },
};
