'use strict';

const hydrators = require('../hydrators');
const {
  IMAGE_FORMATS,
  submitAndWait,
  idempotencyField,
  captureOutputFields,
  formatOutputFields,
  captureSample,
} = require('../lib/common');

const FORMATS = [
  'png', 'jpeg', 'webp', 'avif', 'tiff', 'gif', 'pdf', 'video', 'html', 'mhtml',
  'markdown', 'text', 'metadata', 'elements', 'json', 'audit',
  'accessibility',
];
const DEVICE_PROFILES = [
  'desktop', 'desktop_1440p', 'desktop_4k', 'laptop', 'ipad_pro', 'iphone_15_pro', 'pixel_8',
];
// Exit countries of the managed proxy (ISO 3166-1 alpha-2).
const PROXY_COUNTRIES = [
  'us', 'ca', 'mx', 'br', 'ar', 'gb', 'ie', 'fr', 'de', 'nl', 'be', 'ch', 'at', 'es', 'pt', 'it',
  'se', 'no', 'dk', 'fi', 'pl', 'au', 'nz', 'jp', 'kr', 'in', 'sg', 'ae', 'za',
];

// Zapier can send booleans as strings ("true", "false", "yes", "no").
const toBool = (value) => value === true || /^(true|yes|1)$/i.test(String(value));

/**
 * The values that this action's fields start with. Zapier saves them in the step, so a value like
 * this does not show that the user chose it. The API lets every value sent override the preset:
 * with a preset, these are left out unless the user lists the field in "Override Preset".
 */
const FIELD_DEFAULTS = {
  formats: 'png',
  deviceProfile: 'desktop',
  fullPage: false,
  blockAdsAndBanners: false,
};

const perform = async (z, bundle) => {
  const input = bundle.inputData;
  const url = String(input.url || '').trim();
  const html = String(input.html || '');
  if (Boolean(url) === Boolean(html)) {
    throw new z.errors.Error('Enter either a URL or HTML, not both.', 'InvalidInput', 400);
  }
  const chosen = [].concat(input.formats || []).filter(Boolean);
  const formats = chosen.length ? chosen : ['png'];
  const imageFormats = formats.filter((f) => IMAGE_FORMATS.includes(f));
  if (imageFormats.length > 1) {
    throw new z.errors.Error(
      `Choose at most one image format per capture (you chose ${imageFormats.join(', ')}).`,
      'InvalidInput',
      400,
    );
  }
  const selectors = Object.fromEntries(
    Object.entries(input.extractSelectors || {}).filter(([, selector]) => selector),
  );
  // A preset can hold the selectors; the API checks the merged options.
  if (formats.includes('json') && !input.preset && Object.keys(selectors).length === 0) {
    throw new z.errors.Error(
      'The "json" format needs at least one Extract Selector (a name and a CSS selector).',
      'InvalidInput',
      400,
    );
  }

  const body = { formats };
  if (url) body.url = url;
  else body.html = html;
  if (Object.keys(selectors).length) body.extractSelectors = selectors;
  const textKeys = [
    'deviceProfile', 'waitForSelector', 'colorScheme', 'preset', 'stealth', 'proxyMode', 'proxyCountry',
  ];
  for (const key of textKeys) {
    if (input[key]) body[key] = input[key];
  }
  for (const key of ['fullPage', 'blockAdsAndBanners']) {
    // Blank means not set, so that a preset's value is kept.
    if (input[key] !== undefined && input[key] !== null && input[key] !== '') body[key] = toBool(input[key]);
  }

  if (input.preset) {
    const forced = [].concat(input.overridePreset || []);
    for (const [key, value] of Object.entries(FIELD_DEFAULTS)) {
      // String() also turns a list with one format into that format.
      if (String(body[key]) === String(value) && !forced.includes(key)) delete body[key];
    }
  }

  const { result, formats: captured } = await submitAndWait(z, bundle, body);

  // Attach the main file: the image if one was requested, otherwise the PDF.
  const fileKind =
    captured.find((f) => IMAGE_FORMATS.includes(f)) || (captured.includes('pdf') ? 'pdf' : null);
  result.file =
    fileKind && result.hasArtifact
      ? z.dehydrateFile(hydrators.downloadArtifact, {
          captureId: result.id,
          kind: fileKind === 'pdf' ? 'pdf' : undefined,
          filename: `${result.id}.${fileKind === 'jpeg' ? 'jpg' : fileKind}`,
        })
      : null;
  return result;
};

module.exports = {
  key: 'capture',
  noun: 'Capture',
  display: {
    label: 'Capture Website',
    description:
      'Captures a web page or HTML as a screenshot, PDF, Markdown, text and more, and returns the file.',
  },
  operation: {
    perform,
    inputFields: [
      {
        key: 'url',
        label: 'URL',
        required: false,
        helpText: 'The page to capture, for example `https://example.com`. Enter a URL or HTML.',
      },
      {
        key: 'html',
        label: 'HTML',
        type: 'text',
        required: false,
        helpText: 'Raw HTML to render instead of a URL.',
      },
      {
        key: 'formats',
        label: 'Formats',
        list: true,
        required: true,
        default: 'png',
        choices: FORMATS,
        helpText:
          'What to produce. At most one image format (png, jpeg, webp, avif, tiff, gif). Most formats add no credits; video, audit and accessibility do. `audit` gives performance, accessibility, SEO and security scores with findings.',
      },
      {
        key: 'deviceProfile',
        label: 'Device',
        required: false,
        default: 'desktop',
        choices: DEVICE_PROFILES,
      },
      {
        key: 'fullPage',
        label: 'Full Page',
        type: 'boolean',
        required: false,
        default: 'false',
        helpText: 'Capture the whole scrollable page, not only the first screen.',
      },
      {
        key: 'waitForSelector',
        label: 'Wait for Selector',
        required: false,
        helpText: 'A CSS selector to wait for before the capture, for example `#content`.',
      },
      {
        key: 'blockAdsAndBanners',
        label: 'Block Ads and Cookie Banners',
        type: 'boolean',
        required: false,
        default: 'false',
      },
      {
        key: 'colorScheme',
        label: 'Color Scheme',
        required: false,
        choices: { light: 'Light', dark: 'Dark' },
      },
      {
        key: 'stealth',
        label: 'Stealth',
        required: false,
        choices: { off: 'Off', auto: 'Auto', always: 'Always' },
        helpText:
          'For bot-protected sites (paid plans). `auto` acts like a person only when the page is a bot challenge; `always` does it on every page. Costs 1 extra credit when stealth was used. It never solves CAPTCHAs. Needs a URL: a raw HTML capture with `auto` or `always` is refused.',
      },
      {
        key: 'proxyMode',
        label: 'Proxy Mode',
        required: false,
        choices: { direct: 'Direct', always: 'Always (managed residential proxy)' },
        helpText:
          'Load the page through Pixelhook\'s managed residential proxy (Pro plan and up). Adds credits by the data sent through the proxy: 5 for the first 5 MB, then 2 per further MB, at most 75.',
      },
      {
        key: 'proxyCountry',
        label: 'Proxy Country',
        required: false,
        choices: PROXY_COUNTRIES,
        helpText:
          'The country the managed proxy exits in (default `us`). Needs Proxy Mode "always". The page also gets that country\'s locale, time zone and location.',
      },
      {
        key: 'preset',
        label: 'Preset',
        required: false,
        helpText:
          'The ID or name of a saved Pixelhook preset. Options you set here override it. Formats, Device, Full Page and Block Ads override it only when you change them from the values they start with (png, desktop, no, no).',
      },
      {
        key: 'overridePreset',
        label: 'Override Preset',
        list: true,
        required: false,
        choices: {
          formats: 'Formats',
          deviceProfile: 'Device',
          fullPage: 'Full Page',
          blockAdsAndBanners: 'Block Ads and Cookie Banners',
        },
        helpText:
          'Only with a Preset: fields above whose value must replace the preset\'s, also when it is the value they start with.',
      },
      {
        key: 'extractSelectors',
        label: 'Extract Selectors',
        dict: true,
        required: false,
        helpText:
          'Only for the "json" format: a name for each value and the CSS selector to read it from, for example `price` = `.price`.',
      },
      idempotencyField,
    ],
    sample: {
      ...captureSample,
      note: null,
      file: 'https://pixelhook.dev/sample/cap_01JFX3K9Q2M7ZP4T8V6N5R2W1A.png',
    },
    outputFields: [
      ...captureOutputFields,
      ...formatOutputFields,
      { key: 'file', label: 'File', type: 'file' },
      { key: 'note', label: 'Note' },
    ],
  },
};
