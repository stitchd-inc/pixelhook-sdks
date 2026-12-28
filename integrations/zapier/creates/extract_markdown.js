'use strict';

const { submitAndWait, idempotencyField } = require('../lib/common');

const perform = async (z, bundle) => {
  const url = String(bundle.inputData.url || '').trim();
  const { result: capture } = await submitAndWait(z, bundle, { url, formats: ['markdown'] });
  return {
    id: capture.id,
    status: capture.status,
    markdown: capture.markdown,
    title: capture.pageTitle,
    finalUrl: capture.finalUrl,
    creditsCharged: capture.creditsCharged,
    note: capture.note,
  };
};

module.exports = {
  key: 'extract_markdown',
  noun: 'Markdown',
  display: {
    label: 'Extract Markdown',
    description:
      'Renders a web page in a real browser (JavaScript included) and returns its main content as clean Markdown.',
  },
  operation: {
    perform,
    inputFields: [
      {
        key: 'url',
        label: 'URL',
        required: true,
        helpText: 'The page to read, for example `https://example.com/blog/post`.',
      },
      idempotencyField,
    ],
    sample: {
      id: 'cap_01JFX4B2C3D4E5F6G7H8J9K0L1',
      status: 'completed',
      markdown:
        '# Release notes\n\n## Version 3.1\n\n- Faster PDF rendering\n- New `pixel_8` device profile',
      title: 'Release notes | Example',
      finalUrl: 'https://example.com/blog/release-notes',
      creditsCharged: 1,
      note: null,
    },
    outputFields: [
      { key: 'id', label: 'Capture ID' },
      { key: 'status', label: 'Status' },
      { key: 'markdown', label: 'Markdown' },
      { key: 'title', label: 'Page Title' },
      { key: 'finalUrl', label: 'Final URL' },
      { key: 'creditsCharged', label: 'Credits Charged', type: 'number' },
      { key: 'note', label: 'Note' },
    ],
  },
};
