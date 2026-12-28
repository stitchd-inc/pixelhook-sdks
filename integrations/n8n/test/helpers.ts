import type { IDataObject, IExecuteFunctions, IHttpRequestOptions, INode } from 'n8n-workflow';

export const testNode: INode = {
	id: 'node-1',
	name: 'Pixelhook',
	type: 'n8n-nodes-pixelhook.pixelhook',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

export interface FakeResponse {
	statusCode?: number;
	headers?: IDataObject;
	body?: unknown;
	/** Reject the request with this error, like a dropped connection. */
	networkError?: string;
}

export interface FakeContextOptions {
	params: IDataObject;
	responses: FakeResponse[];
	continueOnFail?: boolean;
	baseUrl?: string;
	executionId?: string;
}

/** A minimal stand-in for n8n's IExecuteFunctions: records requests and replays responses. */
export function fakeContext(options: FakeContextOptions) {
	const requests: IHttpRequestOptions[] = [];
	const responses = [...options.responses];
	const context = {
		getInputData: () => [{ json: {} }],
		getNode: () => testNode,
		getExecutionId: () => options.executionId ?? 'exec-1',
		continueOnFail: () => options.continueOnFail ?? false,
		getNodeParameter: (name: string, _itemIndex: number, fallback?: unknown) =>
			name in options.params ? options.params[name] : fallback,
		getCredentials: async () => ({
			apiKey: 'pl_live_test',
			baseUrl: options.baseUrl ?? 'https://pixelhook.test/',
		}),
		helpers: {
			httpRequestWithAuthentication: async (
				credentialName: string,
				request: IHttpRequestOptions,
			) => {
				if (credentialName !== 'pixelhookApi')
					throw new Error(`unexpected credential ${credentialName}`);
				requests.push(request);
				const next = responses.shift();
				if (!next) throw new Error(`no fake response left for ${request.method} ${request.url}`);
				if (next.networkError) throw new Error(next.networkError);
				return { statusCode: 200, headers: {}, body: {}, ...next };
			},
			prepareBinaryData: async (data: Buffer, fileName?: string, mimeType?: string) => ({
				data: data.toString('base64'),
				fileName,
				mimeType,
			}),
		},
	};
	return { context: context as unknown as IExecuteFunctions, requests, remaining: responses };
}
