import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import { EVENT_HEADER, SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignature } from './signature';

export const PIXELHOOK_EVENTS = [
	'audit.completed',
	'audit.failed',
	'batch.completed',
	'capture.completed',
	'capture.failed',
	'comparison.completed',
	'comparison.failed',
];

function firstHeader(value: string | string[] | undefined): string | undefined {
	return Array.isArray(value) ? value[0] : value;
}

export class PixelhookTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Pixelhook Trigger',
		name: 'pixelhookTrigger',
		icon: { light: 'file:../../icons/pixelhook.svg', dark: 'file:../../icons/pixelhook.dark.svg' },
		group: ['trigger'],
		version: [1],
		subtitle: '={{($parameter["events"] || []).join(", ") || "All events"}}',
		description:
			'Starts the workflow when Pixelhook sends a job webhook (capture, audit, comparison or batch)',
		defaults: {
			name: 'Pixelhook Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'Pixelhook has no API to register webhooks. Copy the webhook URL above and pass it as "webhookUrl", with the same secret as "webhookSecret", on each capture, audit, comparison or batch request.',
				name: 'setupNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Webhook Secret',
				name: 'secret',
				type: 'string',
				typeOptions: { password: true },
				required: true,
				default: '',
				description:
					'The value you send as "webhookSecret" with your Pixelhook jobs. Requests without a valid signature get HTTP 401.',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: PIXELHOOK_EVENTS.map((event) => ({ name: event, value: event })),
				default: [],
				description: 'The events that start the workflow. Leave empty to accept all events.',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Timestamp Tolerance (Seconds)',
						name: 'toleranceSeconds',
						type: 'number',
						typeOptions: { minValue: 30 },
						default: 300,
						description: 'Reject deliveries whose signed timestamp is older or newer than this',
					},
				],
			},
		],
	};

	// Pixelhook has no webhook subscription API: the URL is passed per job, so there is nothing to
	// register or remove. These methods keep n8n's webhook lifecycle complete without remote calls.
	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const headers = this.getHeaderData();
		const secret = this.getNodeParameter('secret', '') as string;
		const events = this.getNodeParameter('events', []) as string[];
		const options = this.getNodeParameter('options', {}) as IDataObject;

		if (!req.rawBody && typeof req.readRawBody === 'function') await req.readRawBody();
		const rawBody: Buffer | string = req.rawBody ?? JSON.stringify(this.getBodyData());

		const check = verifySignature(
			rawBody,
			firstHeader(headers[SIGNATURE_HEADER]),
			firstHeader(headers[TIMESTAMP_HEADER]),
			secret,
			{ toleranceSeconds: (options.toleranceSeconds as number | undefined) ?? 300 },
		);
		if (!check.valid) {
			const res = this.getResponseObject();
			res.status(401).json({ error: { code: 'INVALID_SIGNATURE', message: check.reason } });
			return { noWebhookResponse: true };
		}

		const body = this.getBodyData();
		const event = String(body.event ?? firstHeader(headers[EVENT_HEADER]) ?? '');
		if (events.length && !events.includes(event)) {
			return { webhookResponse: { received: true, ignored: true } };
		}
		return { workflowData: [[{ json: body }]] };
	}
}
