'use strict';

const { version } = require('./package.json');
const { version: platformVersion } = require('zapier-platform-core');

const authentication = require('./authentication');
const hydrators = require('./hydrators');
const { addHeaders, handleErrors } = require('./lib/common');

const capture = require('./creates/capture');
const extractMarkdown = require('./creates/extract_markdown');
const runFlow = require('./creates/run_flow');
const compareViewports = require('./creates/compare_viewports');
const findCapture = require('./searches/capture');
const completedCapture = require('./triggers/completed_capture');
const flowRun = require('./triggers/flow_run');
const flowAlert = require('./triggers/flow_alert');
const listFlows = require('./triggers/list_flows');
const listCaptures = require('./triggers/list_captures');

const byKey = (...items) => Object.fromEntries(items.map((item) => [item.key, item]));

module.exports = {
  version,
  platformVersion,
  // Input reaches `perform` as the user left it: the code handles blank fields itself.
  flags: { cleanInputData: false },
  authentication,
  beforeRequest: [addHeaders],
  afterResponse: [handleErrors],
  hydrators,
  triggers: byKey(completedCapture, flowRun, flowAlert, listFlows, listCaptures),
  creates: byKey(capture, extractMarkdown, runFlow, compareViewports),
  searches: byKey(findCapture),
};
