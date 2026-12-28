import type {
	Icon,
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IHttpRequestOptions,
	INodeProperties,
} from 'n8n-workflow';
import { assertSecureUrl } from '../nodes/Pixelhook/GenericFunctions';

export class PixelhookApi implements ICredentialType {
	name = 'pixelhookApi';

	displayName = 'Pixelhook API';

	icon: Icon = { light: 'file:../icons/pixelhook.svg', dark: 'file:../icons/pixelhook.dark.svg' };

	documentationUrl =
		'https://github.com/stitchd-inc/pixelhook-sdks/tree/main/integrations/n8n#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			placeholder: 'pl_live_...',
			description:
				"A project API key (pl_live_...). Create one in the Pixelhook dashboard under your project's API keys.",
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://pixelhook.dev',
			description:
				'Change only for a self-hosted or staging Pixelhook instance. Must use https:// (http:// is allowed only for localhost).',
		},
	];

	/** Adds the API key. Runs for node requests and for the credential test. */
	async authenticate(
		credentials: ICredentialDataDecryptedObject,
		requestOptions: IHttpRequestOptions,
	): Promise<IHttpRequestOptions> {
		// Some n8n code paths still pass the URL as `uri`.
		const { url, uri, baseURL } = requestOptions as IHttpRequestOptions & { uri?: string };
		const target = String(url || uri || '');
		// Never send the key in clear text.
		assertSecureUrl(/^[a-z][a-z\d+.-]*:/i.test(target) ? target : String(baseURL ?? ''));
		requestOptions.headers = {
			...requestOptions.headers,
			Authorization: `Bearer ${credentials.apiKey}`,
		};
		return requestOptions;
	}

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl || "https://pixelhook.dev"}}',
			url: '/api/v1/flows',
			method: 'GET',
		},
	};
}
