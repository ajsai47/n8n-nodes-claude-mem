import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
	Icon,
} from 'n8n-workflow';

export interface ClaudeMemCredentialsData {
	baseUrl: string;
	apiToken?: string;
	requestTimeoutMs?: number;
	allowInsecureHttp?: boolean;
}

export class ClaudeMemApi implements ICredentialType {
	name = 'claudeMemApi';

	displayName = 'Claude-Mem API';

	icon: Icon = 'file:claudemem.svg';

	documentationUrl = 'https://github.com/thedotmack/claude-mem';

	properties: INodeProperties[] = [
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'http://127.0.0.1:37700',
			required: true,
			placeholder: 'http://127.0.0.1:37700',
			description:
				'HTTP endpoint of the local or sidecar Claude-Mem worker REST API (no external embedding API key required). Plaintext HTTP is only accepted for loopback endpoints unless you enable Allow Insecure HTTP below — use HTTPS for any remote host',
		},
		{
			displayName: 'Allow Insecure HTTP',
			name: 'allowInsecureHttp',
			type: 'boolean',
			default: false,
			description:
				'Permit plaintext HTTP to non-loopback hosts (e.g. a Docker sidecar on a private container network). Chat history and your bearer token are sent unencrypted — only enable on networks you control',
		},
		{
			displayName: 'API Token (Optional)',
			name: 'apiToken',
			type: 'string',
			typeOptions: {
				password: true,
			},
			default: '',
			description:
				'Optional Bearer token when connecting through a reverse proxy or authenticated endpoint',
		},
		{
			displayName: 'Request Timeout (ms)',
			name: 'requestTimeoutMs',
			type: 'number',
			default: 10000,
			typeOptions: {
				minValue: 500,
				maxValue: 60000,
			},
			description: 'Maximum milliseconds to wait for a Claude-Mem HTTP response',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '={{ $credentials.apiToken ? "Bearer " + $credentials.apiToken : undefined }}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{ $credentials.baseUrl }}',
			url: '/api/health',
			method: 'GET',
		},
	};
}
