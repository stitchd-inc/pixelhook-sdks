import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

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
				"A project API key (pl_live_... or pl_agent_...). Create one in the Pixelhook dashboard under your project's API keys.",
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://pixelhook.dev',
			description: 'Change only for a self-hosted or staging Pixelhook instance',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl || "https://pixelhook.dev"}}',
			url: '/api/v1/flows',
			method: 'GET',
		},
	};
}
