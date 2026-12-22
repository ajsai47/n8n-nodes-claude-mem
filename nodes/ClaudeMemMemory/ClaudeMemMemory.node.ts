import {
	NodeConnectionTypes,
	NodeOperationError,
	type INodeType,
	type INodeTypeDescription,
	type ISupplyDataFunctions,
	type SupplyData,
} from 'n8n-workflow';
import type { ClaudeMemCredentialsData } from '../../credentials/ClaudeMemApi.credentials';
import { ClaudeMemChatMemory } from './ClaudeMemChatMemory';
import { ClaudeMemClient } from './ClaudeMemClient';

function coerceSessionId(
	ctx: ISupplyDataFunctions,
	raw: unknown,
	itemIndex: number,
): string {
	if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim();
	if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
	throw new NodeOperationError(ctx.getNode(), 'Invalid or empty session ID', {
		description:
			"Expected a non-empty text session ID from the Chat Trigger ('sessionId') or the 'Key' parameter.",
		itemIndex,
	});
}

function resolveSessionId(ctx: ISupplyDataFunctions, itemIndex: number): string {
	const sessionIdType = ctx.getNodeParameter('sessionIdType', itemIndex, 'fromInput') as string;
	if (sessionIdType === 'fromInput') {
		const evaluated = ctx.evaluateExpression('{{ $json.sessionId }}', itemIndex);
		return coerceSessionId(ctx, evaluated, itemIndex);
	}
	const customKey = ctx.getNodeParameter('sessionKey', itemIndex, '');
	return coerceSessionId(ctx, customKey, itemIndex);
}

export class ClaudeMemMemory implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Claude-Mem Memory',
		name: 'claudeMemMemory',
		icon: 'file:claudemem.svg',
		group: ['transform'],
		version: 1,
		description:
			'Persistent AI Agent memory backed by Claude-Mem over HTTP or Streamable-HTTP MCP (survives restarts, zero external embedding API key required)',
		defaults: {
			name: 'Claude-Mem Memory',
		},
		credentials: [
			{
				name: 'claudeMemApi',
				required: true,
			},
		],
		codex: {
			categories: ['AI'],
			subcategories: {
				AI: ['Memory'],
				Memory: ['Other memories'],
			},
			resources: {
				primaryDocumentation: [
					{
						url: 'https://github.com/thedotmack/claude-mem',
					},
				],
			},
		},
		inputs: [],
		outputs: [NodeConnectionTypes.AiMemory],
		outputNames: ['Memory'],
		properties: [
			{
				displayName: 'Session ID',
				name: 'sessionIdType',
				type: 'options',
				default: 'fromInput',
				options: [
					{
						name: 'Connected Chat Trigger Node',
						value: 'fromInput',
						description:
							"Looks for an input field called 'sessionId' from a connected Chat Trigger node",
					},
					{
						name: 'Define Below',
						value: 'customKey',
						description: 'Use an expression or static text as the session key',
					},
				],
			},
			{
				displayName: 'Key',
				name: 'sessionKey',
				type: 'string',
				default: '',
				description: 'The session key used to scope chat turns in Claude-Mem',
				displayOptions: {
					show: {
						sessionIdType: ['customKey'],
					},
				},
			},
			{
				displayName: 'Project Namespace',
				name: 'project',
				type: 'string',
				default: 'n8n-default',
				required: true,
				description:
					'Claude-Mem project namespace used to isolate durable facts and chat turns across workflows or tenants',
			},
			{
				displayName: 'Context Window Length',
				name: 'contextWindowLength',
				type: 'number',
				default: 10,
				typeOptions: {
					minValue: 1,
					maxValue: 100,
				},
				description:
					'Number of recent conversation turns to return alongside recalled durable memories (preserves tool-call message pairs)',
			},
			{
				displayName: 'Max Recalled Durable Memories',
				name: 'maxRecalledMemories',
				type: 'number',
				default: 6,
				typeOptions: {
					minValue: 0,
					maxValue: 25,
				},
				description:
					'Maximum number of standing rules and entity-scoped facts injected into the agent context',
			},
			{
				displayName: 'Inject Standing User Rules',
				name: 'injectStandingRules',
				type: 'boolean',
				default: true,
				description:
					'Whether to automatically persist and re-inject standing user rules across restarts and long runs',
			},
			{
				displayName: 'Suppress Superseded Facts',
				name: 'enableFactSuperseding',
				type: 'boolean',
				default: true,
				description:
					'Whether newer decisions for the same entity and slot replace older stale facts during recall',
			},
			{
				displayName: 'Current Prompt Expression',
				name: 'currentQuery',
				type: 'string',
				default: '={{ $json.chatInput ?? $json.input ?? "" }}',
				description:
					'Optional expression for the current user prompt so Claude-Mem can run entity-scoped recall when the Agent calls loadMemoryVariables({})',
			},
		],
	};

	async supplyData(this: ISupplyDataFunctions, itemIndex: number): Promise<SupplyData> {
		const credentials = (await this.getCredentials(
			'claudeMemApi',
		)) as unknown as ClaudeMemCredentialsData;

		const sessionId = resolveSessionId(this, itemIndex);
		const project = String(this.getNodeParameter('project', itemIndex, 'n8n-default')).trim() || 'n8n-default';
		const contextWindowLength = Number(
			this.getNodeParameter('contextWindowLength', itemIndex, 10),
		);
		const maxRecalledMemories = Number(
			this.getNodeParameter('maxRecalledMemories', itemIndex, 6),
		);
		const injectStandingRules = Boolean(
			this.getNodeParameter('injectStandingRules', itemIndex, true),
		);
		const enableFactSuperseding = Boolean(
			this.getNodeParameter('enableFactSuperseding', itemIndex, true),
		);
		const currentQuery = String(
			this.getNodeParameter('currentQuery', itemIndex, '') ?? '',
		);

		const client = new ClaudeMemClient({
			baseUrl: credentials.baseUrl,
			transport: credentials.transport ?? 'http',
			mcpPath: credentials.mcpPath,
			apiToken: credentials.apiToken,
			requestTimeoutMs: credentials.requestTimeoutMs,
			allowInsecureHttp: credentials.allowInsecureHttp,
		});

		const memory = new ClaudeMemChatMemory({
			client,
			project,
			sessionId,
			contextWindowLength,
			maxRecalledMemories,
			injectStandingRules,
			enableFactSuperseding,
			currentQuery,
		});

		return {
			response: memory,
		};
	}
}
