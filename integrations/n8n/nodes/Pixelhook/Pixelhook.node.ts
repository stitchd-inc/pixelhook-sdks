import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { handlers } from './actions';
import { captureFields, captureOperations } from './descriptions/CaptureDescription';
import {
	auditFields,
	auditOperations,
	comparisonFields,
	comparisonOperations,
	flowFields,
	flowOperations,
	instructionFields,
	instructionOperations,
	markdownFields,
	markdownOperations,
} from './descriptions/OtherDescriptions';
import { asNodeError, pixelhookJson } from './GenericFunctions';

export class Pixelhook implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Pixelhook',
		name: 'pixelhook',
		icon: { light: 'file:../../icons/pixelhook.svg', dark: 'file:../../icons/pixelhook.dark.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Capture websites as screenshots, PDFs, video and Markdown with Pixelhook',
		defaults: {
			name: 'Pixelhook',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'pixelhookApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Audit', value: 'audit' },
					{ name: 'Capture', value: 'capture' },
					{ name: 'Comparison', value: 'comparison' },
					{ name: 'Flow', value: 'flow' },
					{ name: 'Instruction', value: 'instruction' },
					{ name: 'Markdown', value: 'markdown' },
				],
				default: 'capture',
			},
			...captureOperations,
			...captureFields,
			...markdownOperations,
			...markdownFields,
			...flowOperations,
			...flowFields,
			...comparisonOperations,
			...comparisonFields,
			...auditOperations,
			...auditFields,
			...instructionOperations,
			...instructionFields,
		],
	};

	methods = {
		loadOptions: {
			async getFlows(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const body = await pixelhookJson.call(this, {
					method: 'GET',
					path: '/api/v1/flows',
				});
				return ((body.flows as IDataObject[]) ?? []).map((flow) => ({
					name: `${flow.name ?? flow.id}${flow.enabled === false ? ' (paused)' : ''}`,
					value: String(flow.id),
				}));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const handler = handlers[resource]?.[operation];
				if (!handler) {
					throw new NodeOperationError(
						this.getNode(),
						`The operation "${operation}" is not supported for "${resource}"`,
						{ itemIndex: i },
					);
				}
				for (const result of await handler.call(this, i)) {
					returnData.push({ ...result, pairedItem: { item: i } });
				}
			} catch (error) {
				const nodeError = asNodeError(this.getNode(), error, i);
				if (this.continueOnFail()) {
					const output = (nodeError.context?.output as IDataObject | undefined) ?? {};
					returnData.push({
						json: { error: nodeError.message, ...output },
						pairedItem: { item: i },
					});
					continue;
				}
				throw nodeError;
			}
		}

		return [returnData];
	}
}
