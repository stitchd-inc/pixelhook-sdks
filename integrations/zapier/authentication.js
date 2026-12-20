'use strict';

const { apiUrl, DEFAULT_BASE_URL } = require('./lib/common');

const test = async (z, bundle) => {
  const response = await z.request({ url: apiUrl(z, bundle, '/api/v1/flows') });
  return response.data;
};

// Shows which key a connection uses without revealing it: "pl_live_…a1b2".
const connectionLabel = (z, bundle) => {
  const key = String(bundle.authData.apiKey || '');
  const prefix = (key.match(/^pl_[a-z]+_/) || [''])[0];
  return `${prefix}…${key.slice(-4)}`;
};

module.exports = {
  type: 'custom',
  test,
  connectionLabel,
  fields: [
    {
      key: 'apiKey',
      label: 'API Key',
      type: 'password',
      required: true,
      helpText:
        'A Pixelhook project key (`pl_live_...`) or agent key (`pl_agent_...`). Create one in the [Pixelhook dashboard](https://pixelhook.dev). The key belongs to one project, and the app works in that project.',
    },
    {
      key: 'baseUrl',
      label: 'Base URL',
      type: 'string',
      required: false,
      default: DEFAULT_BASE_URL,
      helpText: `Leave this as ${DEFAULT_BASE_URL} unless you run Pixelhook on your own server. Must start with https://.`,
    },
  ],
};
