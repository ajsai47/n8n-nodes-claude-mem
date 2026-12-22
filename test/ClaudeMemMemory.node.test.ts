import { NodeConnectionTypes, type ISupplyDataFunctions } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { ClaudeMemChatMemory } from '../nodes/ClaudeMemMemory/ClaudeMemChatMemory';
import { ClaudeMemMemory } from '../nodes/ClaudeMemMemory/ClaudeMemMemory.node';

function createMockSupplyDataContext(params: Record<string, unknown>, evaluatedSessionId?: unknown) {
	return {
		getCredentials: vi.fn().mockResolvedValue({
			baseUrl: 'http://127.0.0.1:37700',
			transport: 'http',
			apiToken: '',
			requestTimeoutMs: 5000,
		}),
		getNodeParameter: vi.fn((name: string, _index: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		),
		evaluateExpression: vi.fn(() => evaluatedSessionId),
		getNode: vi.fn(() => ({ name: 'Claude-Mem Memory', type: 'n8n-nodes-claude-mem.claudeMemMemory', typeVersion: 1 })),
	} as unknown as ISupplyDataFunctions;
}

describe('ClaudeMemMemory node', () => {
	it('declares AiMemory output and claudeMemApi credential', () => {
		const node = new ClaudeMemMemory();
		expect(node.description.outputs).toEqual([NodeConnectionTypes.AiMemory]);
		expect(node.description.credentials).toEqual([{ name: 'claudeMemApi', required: true }]);
		expect(node.description.name).toBe('claudeMemMemory');
	});

	it('supplies a ClaudeMemChatMemory instance from Chat Trigger sessionId', async () => {
		const node = new ClaudeMemMemory();
		const ctx = createMockSupplyDataContext(
			{
				sessionIdType: 'fromInput',
				project: 'acme-support',
				contextWindowLength: 10,
				maxRecalledMemories: 6,
				injectStandingRules: true,
				enableFactSuperseding: true,
				currentQuery: 'What database does nova-api use?',
			},
			'chat-session-99',
		);

		const supplied = await node.supplyData.call(ctx, 0);
		expect(supplied.response).toBeInstanceOf(ClaudeMemChatMemory);
	});

	it('supplies memory with customKey and rejects empty session IDs', async () => {
		const node = new ClaudeMemMemory();
		const okCtx = createMockSupplyDataContext({
			sessionIdType: 'customKey',
			sessionKey: 'tenant-42',
			project: 'acme-support',
		});
		const supplied = await node.supplyData.call(okCtx, 0);
		expect(supplied.response).toBeInstanceOf(ClaudeMemChatMemory);

		const badCtx = createMockSupplyDataContext({
			sessionIdType: 'customKey',
			sessionKey: '',
			project: 'acme-support',
		});
		await expect(node.supplyData.call(badCtx, 0)).rejects.toThrow(/Invalid or empty session ID/i);
	});
});
