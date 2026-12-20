import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';

export const DEVICE_PROFILES: INodePropertyOptions[] = [
	{ name: 'Desktop (1920x1080)', value: 'desktop' },
	{ name: 'Desktop 1440p', value: 'desktop_1440p' },
	{ name: 'Desktop 4K', value: 'desktop_4k' },
	{ name: 'iPad Pro', value: 'ipad_pro' },
	{ name: 'iPhone 15 Pro', value: 'iphone_15_pro' },
	{ name: 'Laptop', value: 'laptop' },
	{ name: 'Pixel 8', value: 'pixel_8' },
];

type Show = Record<string, Array<string | boolean>>;

/** "Wait for Completion" and "Timeout (Seconds)" for an operation that submits a job. */
export function waitFields(
	show: Show,
	defaultWait = true,
	defaultTimeout = 120,
): INodeProperties[] {
	const wait: INodeProperties = {
		displayName: 'Wait for Completion',
		name: 'waitForCompletion',
		type: 'boolean',
		default: true,
		displayOptions: { show },
		description:
			'Whether to wait until the job finishes and return its result. When off, the node returns the job ID right away.',
	};
	return [
		defaultWait ? wait : { ...wait, default: false },
		{
			displayName: 'Timeout (Seconds)',
			name: 'timeout',
			type: 'number',
			typeOptions: { minValue: 5, maxValue: 3600 },
			default: defaultTimeout,
			displayOptions: { show: { ...show, waitForCompletion: [true] } },
			description: 'How long to wait for the job before the node fails',
		},
	];
}

export function binaryPropertyField(show: Show): INodeProperties {
	return {
		displayName: 'Put Output File in Field',
		name: 'binaryPropertyName',
		type: 'string',
		default: 'data',
		required: true,
		displayOptions: { show },
		hint: 'The name of the output binary field to put the file in',
	};
}

export function additionalJsonOption(description: string): INodeProperties {
	return {
		displayName: 'Additional Options (JSON)',
		name: 'additionalOptions',
		type: 'json',
		default: '{}',
		description,
	};
}
