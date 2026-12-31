import type { INodeProperties } from 'n8n-workflow';
import {
	additionalJsonOption,
	binaryPropertyField,
	DEVICE_PROFILES,
	PROXY_COUNTRIES,
	waitFields,
} from './shared';

const show = (operation: string[]) => ({ resource: ['capture'], operation });

export const captureOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['capture'] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				description: 'Capture a web page or HTML as screenshots, PDF, video, Markdown and more',
				action: 'Create a capture',
			},
			{
				name: 'Delete',
				value: 'delete',
				description: 'Delete a capture and its stored files',
				action: 'Delete a capture',
			},
			{
				name: 'Download Artifact',
				value: 'download',
				description: 'Download the image, PDF, video, HTML or MHTML file of a capture',
				action: 'Download a capture artifact',
			},
			{
				name: 'Get',
				value: 'get',
				description: 'Get a capture with its status and extracted content',
				action: 'Get a capture',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				description: 'List captures, newest first',
				action: 'Get many captures',
			},
		],
		default: 'create',
	},
];

export const captureFields: INodeProperties[] = [
	// create
	{
		displayName: 'Source',
		name: 'source',
		type: 'options',
		options: [
			{ name: 'URL', value: 'url' },
			{ name: 'HTML', value: 'html' },
		],
		default: 'url',
		displayOptions: { show: show(['create']) },
		description: 'Capture a public URL or HTML that you supply',
	},
	{
		displayName: 'URL',
		name: 'url',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'https://example.com',
		displayOptions: { show: { ...show(['create']), source: ['url'] } },
		description: 'The page to capture',
	},
	{
		displayName: 'HTML',
		name: 'html',
		type: 'string',
		typeOptions: { rows: 6 },
		required: true,
		default: '',
		displayOptions: { show: { ...show(['create']), source: ['html'] } },
		description: 'The HTML document to render',
	},
	{
		displayName: 'Formats',
		name: 'formats',
		type: 'multiOptions',
		options: [
			{
				name: 'Accessibility',
				value: 'accessibility',
				description: 'WCAG 2.2 A and AA problems of the page, by impact. Adds 1 credit.',
			},
			{
				name: 'Audit',
				value: 'audit',
				description:
					'Performance, accessibility, SEO and security scores and findings. Adds 1 credit.',
			},
			{ name: 'AVIF', value: 'avif' },
			{
				name: 'Elements',
				value: 'elements',
				description: 'Interactive elements with their positions',
			},
			{ name: 'GIF', value: 'gif' },
			{ name: 'HTML', value: 'html', description: 'The rendered HTML' },
			{ name: 'JPEG', value: 'jpeg' },
			{
				name: 'JSON',
				value: 'json',
				description:
					'Values picked by CSS selectors. Needs "extractSelectors" in Additional Options (JSON).',
			},
			{ name: 'Markdown', value: 'markdown' },
			{
				name: 'Metadata',
				value: 'metadata',
				description: 'Title, description, Open Graph tags and more',
			},
			{ name: 'MHTML', value: 'mhtml', description: 'A single-file web archive' },
			{ name: 'PDF', value: 'pdf' },
			{ name: 'PNG', value: 'png' },
			{ name: 'Text', value: 'text', description: 'The visible text' },
			{ name: 'TIFF', value: 'tiff' },
			{ name: 'Video', value: 'video', description: 'A recording of the page loading' },
			{ name: 'WebP', value: 'webp' },
		],
		default: ['png'],
		displayOptions: { show: show(['create']) },
		description: 'The outputs to produce from one page load. Choose at most one image format.',
	},
	{
		displayName: 'Device',
		name: 'deviceProfile',
		type: 'options',
		options: DEVICE_PROFILES,
		default: 'desktop',
		displayOptions: { show: show(['create']) },
		description: 'The viewport, pixel ratio and user agent to emulate',
	},
	{
		displayName: 'Full Page',
		name: 'fullPage',
		type: 'boolean',
		default: false,
		displayOptions: { show: show(['create']) },
		description: 'Whether to capture the whole scrollable page instead of the first screen',
	},
	...waitFields(show(['create'])),
	{
		displayName: 'Download File',
		name: 'download',
		type: 'boolean',
		default: true,
		displayOptions: { show: { ...show(['create']), waitForCompletion: [true] } },
		description:
			'Whether to download the image (or the PDF or video when no image format is chosen) into a binary field',
	},
	binaryPropertyField({ ...show(['create']), waitForCompletion: [true], download: [true] }),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: show(['create']) },
		options: [
			additionalJsonOption(
				'More capture options as a JSON object with camelCase keys, for example {"waitMs": 2000, "resizeWidth": 800, "failOn4xx": true}. Fields set above take priority.',
			),
			{
				displayName: 'Block Ads and Banners',
				name: 'blockAdsAndBanners',
				type: 'boolean',
				default: false,
				description: 'Whether to block ads and hide cookie banners before capturing',
			},
			{
				displayName: 'Color Scheme',
				name: 'colorScheme',
				type: 'options',
				options: [
					{ name: 'Light', value: 'light' },
					{ name: 'Dark', value: 'dark' },
				],
				default: 'light',
				description: 'The prefers-color-scheme value to emulate',
			},
			{
				displayName: 'Idempotency Key',
				name: 'idempotencyKey',
				type: 'string',
				default: '',
				description:
					'A key that makes repeated submissions return the same capture. By default each execution uses a new random key.',
			},
			{
				displayName: 'Preset',
				name: 'preset',
				type: 'string',
				default: '',
				description:
					'The ID or name of a capture preset. Options set here override the preset. Formats, Device and Full Page override it only when you change them from their defaults (PNG, Desktop, off). To force a default, put it in Additional Options (JSON), for example {"deviceProfile": "desktop"}.',
			},
			{
				displayName: 'Proxy Country',
				name: 'proxyCountry',
				type: 'options',
				options: PROXY_COUNTRIES,
				default: 'us',
				description:
					'The country the managed proxy exits in. Needs Proxy Mode "Always". The page also gets that country\'s locale, time zone and location unless you set them.',
			},
			{
				displayName: 'Proxy Mode',
				name: 'proxyMode',
				type: 'options',
				options: [
					{
						name: 'Always',
						value: 'always',
						description:
							"Load the page through Pixelhook's managed residential proxy (Pro plan and up). Adds 5 credits for the first 5 MB, then 2 per further MB, at most 75.",
					},
					{
						name: 'Direct',
						value: 'direct',
						description: "Load the page from Pixelhook's servers",
					},
				],
				default: 'always',
				description: 'How the browser reaches the page. Cannot be combined with your own "proxy".',
			},
			{
				displayName: 'Stealth',
				name: 'stealth',
				type: 'options',
				options: [
					{
						name: 'Always',
						value: 'always',
						description: 'Act like a person (pauses, mouse movement) on every page',
					},
					{
						name: 'Auto',
						value: 'auto',
						description: 'Act like a person only when the page is a bot challenge',
					},
					{ name: 'Off', value: 'off' },
				],
				default: 'auto',
				description:
					'Stealth mode for bot-protected sites (paid plans). Costs 1 extra credit when stealth was used. It never solves CAPTCHAs. Needs a URL source: an HTML capture with Auto or Always is refused.',
			},
			{
				displayName: 'Wait for Selector',
				name: 'waitForSelector',
				type: 'string',
				default: '',
				placeholder: '#content',
				description: 'A CSS selector to wait for before capturing',
			},
		],
	},
	// get, delete, download
	{
		displayName: 'Capture ID',
		name: 'captureId',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'cap_...',
		displayOptions: { show: show(['get', 'delete', 'download']) },
	},
	{
		displayName: 'File',
		name: 'kind',
		type: 'options',
		options: [
			{ name: 'HTML', value: 'html' },
			{ name: 'Image', value: 'image' },
			{ name: 'MHTML', value: 'mhtml' },
			{ name: 'PDF', value: 'pdf' },
			{ name: 'Video', value: 'video' },
		],
		default: 'image',
		displayOptions: { show: show(['download']) },
		description: 'Which stored file to download. The capture must have produced it.',
	},
	binaryPropertyField(show(['download'])),
	// getAll
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		displayOptions: { show: show(['getAll']) },
		description: 'Whether to return all results or only up to a given limit',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		displayOptions: { show: { ...show(['getAll']), returnAll: [false] } },
		description: 'Max number of results to return',
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: show(['getAll']) },
		options: [
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				options: [
					{ name: 'Blocked', value: 'blocked' },
					{ name: 'Completed', value: 'completed' },
					{ name: 'Failed', value: 'failed' },
				],
				default: 'completed',
			},
		],
	},
];
