'use strict';

const { apiUrl } = require('./lib/common');

const test = async (z) => {
  const response = await z.request({ url: apiUrl('/api/v1/flows') });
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
  ],
};
