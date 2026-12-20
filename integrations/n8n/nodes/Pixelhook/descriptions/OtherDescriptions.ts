import type { INodeProperties } from 'n8n-workflow';
import { additionalJsonOption, DEVICE_PROFILES, waitFields } from './shared';

// ----- Markdown -----

export const markdownOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['markdown'] } },
		options: [
			{
				name: 'Extract',
				value: 'extract',
				description: 'Turn a web page into clean Markdown',
				action: 'Extract markdown from a page',
			},
		],
		default: 'extract',
	},
];

const markdownShow = { resource: ['markdown'], operation: ['extract'] };

export const markdownFields: INodeProperties[] = [
	{
		displayName: 'URL',
		name: 'url',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'https://example.com/article',
		displayOptions: { show: markdownShow },
		description: 'The page to convert',
	},
	{
		displayName: 'Timeout (Seconds)',
		name: 'timeout',
		type: 'number',
		typeOptions: { minValue: 5, maxValue: 3600 },
		default: 120,
		displayOptions: { show: markdownShow },
		description: 'How long to wait for the capture before the node fails',
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: markdownShow },
		options: [
			additionalJsonOption(
				'More capture options as a JSON object with camelCase keys, for example {"waitMs": 2000}',
			),
			{
				displayName: 'Block Ads and Banners',
				name: 'blockAdsAndBanners',
				type: 'boolean',
				default: true,
				description: 'Whether to block ads and hide cookie banners before reading the page',
			},
			{
				displayName: 'Wait for Selector',
				name: 'waitForSelector',
				type: 'string',
				default: '',
				placeholder: 'article',
				description: 'A CSS selector to wait for before reading the page',
			},
		],
	},
];

// ----- Flow -----

export const flowOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['flow'] } },
		options: [
			{
				name: 'Get Alerts',
				value: 'getAlerts',
				description: 'Get the recent alerts of a flow',
				action: 'Get flow alerts',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				description: 'List the flows of the project',
				action: 'Get many flows',
			},
			{
				name: 'Get Run',
				value: 'getRun',
				description: 'Get a flow run and its captures',
				action: 'Get a flow run',
			},
			{
				name: 'Pause',
				value: 'pause',
				description: 'Stop a flow from running on its schedule',
				action: 'Pause a flow',
			},
			{
				name: 'Resume',
				value: 'resume',
				description: 'Let a paused flow run on its schedule again',
				action: 'Resume a flow',
			},
			{
				name: 'Run',
				value: 'run',
				description: 'Start a flow run now',
				action: 'Run a flow',
			},
		],
		default: 'run',
	},
];

const flowShow = (operation: string[]) => ({ resource: ['flow'], operation });

export const flowFields: INodeProperties[] = [
	{
		displayName: 'Flow Name or ID',
		name: 'flowId',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getFlows' },
		required: true,
		default: '',
		displayOptions: { show: flowShow(['run', 'getRun', 'pause', 'resume', 'getAlerts']) },
		description:
			'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
	},
	...waitFields(flowShow(['run']), false, 300),
	{
		displayName: 'Run ID',
		name: 'runId',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: flowShow(['getRun']) },
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		displayOptions: { show: flowShow(['getAll']) },
		description: 'Whether to return all results or only up to a given limit',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		displayOptions: { show: { ...flowShow(['getAll']), returnAll: [false] } },
		description: 'Max number of results to return',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1, maxValue: 100 },
		default: 50,
		displayOptions: { show: flowShow(['getAlerts']) },
		description: 'Max number of results to return',
	},
];

// ----- Comparison -----

export const comparisonOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['comparison'] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				description: 'Capture a page on several devices and compare the results',
				action: 'Create a comparison',
			},
			{
				name: 'Get',
				value: 'get',
				description: 'Get a comparison and its results',
				action: 'Get a comparison',
			},
		],
		default: 'create',
	},
];

const comparisonShow = (operation: string[]) => ({ resource: ['comparison'], operation });

export const comparisonFields: INodeProperties[] = [
	{
		displayName: 'URL',
		name: 'url',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'https://example.com',
		displayOptions: { show: comparisonShow(['create']) },
		description: 'The page to compare',
	},
	{
		displayName: 'Devices',
		name: 'profiles',
		type: 'multiOptions',
		options: DEVICE_PROFILES,
		default: ['desktop', 'iphone_15_pro'],
		displayOptions: { show: comparisonShow(['create']) },
		description: 'Two to four device profiles to capture the page on',
	},
	...waitFields(comparisonShow(['create'])),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: comparisonShow(['create']) },
		options: [additionalJsonOption('More comparison options as a JSON object with camelCase keys')],
	},
	{
		displayName: 'Comparison ID',
		name: 'comparisonId',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: comparisonShow(['get']) },
	},
];

// ----- Audit -----

export const auditOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['audit'] } },
		options: [
			{
				name: 'Create',
				value: 'create',
				description: 'Audit a website for performance, SEO, accessibility and more',
				action: 'Create an audit',
			},
			{
				name: 'Get',
				value: 'get',
				description: 'Get an audit report',
				action: 'Get an audit',
			},
		],
		default: 'create',
	},
];

const auditShow = (operation: string[]) => ({ resource: ['audit'], operation });

export const auditFields: INodeProperties[] = [
	{
		displayName: 'URL',
		name: 'url',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'https://example.com',
		displayOptions: { show: auditShow(['create']) },
		description: 'The website to audit',
	},
	...waitFields(auditShow(['create'])),
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: { show: auditShow(['create']) },
		options: [additionalJsonOption('More audit options as a JSON object with camelCase keys')],
	},
	{
		displayName: 'Audit ID',
		name: 'auditId',
		type: 'string',
		required: true,
		default: '',
		displayOptions: { show: auditShow(['get']) },
	},
];

// ----- Instruction -----

export const instructionOperations: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['instruction'] } },
		options: [
			{
				name: 'Translate',
				value: 'translate',
				description: 'Turn a plain-language request into a capture configuration',
				action: 'Translate an instruction',
			},
		],
		default: 'translate',
	},
];

export const instructionFields: INodeProperties[] = [
	{
		displayName: 'Instruction',
		name: 'instruction',
		type: 'string',
		typeOptions: { rows: 3 },
		required: true,
		default: '',
		placeholder: 'Full-page dark mode screenshot of stripe.com on an iPhone',
		displayOptions: { show: { resource: ['instruction'], operation: ['translate'] } },
		description:
			'What to capture, in plain language. The result is a capture configuration you can pass to Capture > Create.',
	},
];
