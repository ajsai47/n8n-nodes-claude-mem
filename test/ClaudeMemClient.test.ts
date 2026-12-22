import { describe, expect, it, vi } from 'vitest';
import { ClaudeMemClient } from '../nodes/ClaudeMemMemory/ClaudeMemClient';

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'content-type': 'application/json',
			...extraHeaders,
		},
	});
}

describe('ClaudeMemClient', () => {
	it('sends HTTP REST save, search, list, and health requests with optional Bearer auth', async () => {
		const calls: Array<{ url: string; method?: string; headers?: HeadersInit; body?: string }> = [];
		const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			calls.push({ url, method: init?.method, headers: init?.headers, body: init?.body as string | undefined });

			if (url.endsWith('/api/health')) {
				return jsonResponse({ status: 'ok', version: '17.18.1' });
			}
			if (url.endsWith('/api/memory/save')) {
				return jsonResponse({ id: 42, project: 'demo' });
			}
			if (url.includes('/api/search?')) {
				return jsonResponse({
					observations: [{ id: 42, project: 'demo', title: 'n8n_fact:atlas:database', text: 'Atlas uses DuckDB' }],
				});
			}
			if (url.includes('/api/observations?')) {
				return jsonResponse({
					observations: [{ id: 42, project: 'demo', title: 'n8n_fact:atlas:database', text: 'Atlas uses DuckDB' }],
				});
			}
			return jsonResponse({ error: 'not found' }, 404);
		}) as unknown as typeof fetch;

		const client = new ClaudeMemClient({
			baseUrl: 'http://127.0.0.1:37700/',
			transport: 'http',
			apiToken: 'tok-test-123',
			fetchImpl: mockFetch,
		});

		const health = await client.health();
		expect(health).toEqual({ status: 'ok', version: '17.18.1' });

		const saved = await client.saveMemory({ project: 'demo', title: 't1', text: 'hello' });
		expect(saved.id).toBe(42);

		const found = await client.search({ project: 'demo', query: 'DuckDB', limit: 5 });
		expect(found).toHaveLength(1);
		expect(found[0].text).toBe('Atlas uses DuckDB');

		const listed = await client.listObservations('demo', 25);
		expect(listed).toHaveLength(1);

		// Verify Bearer token attached to every call
		for (const call of calls) {
			const hdrs = call.headers as Record<string, string>;
			expect(hdrs.Authorization).toBe('Bearer tok-test-123');
		}
	});

	it('supports Streamable-HTTP MCP transport with SSE responses and mcp-session-id tracking', async () => {
		const seenSessionIds: Array<string | undefined> = [];
		const mockFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
			const hdrs = init?.headers as Record<string, string>;
			seenSessionIds.push(hdrs['mcp-session-id']);
			const body = JSON.parse(String(init?.body)) as { id: number; method: string };

			if (body.method === 'initialize') {
				return jsonResponse(
					{ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26' } },
					200,
					{ 'mcp-session-id': 'sess-abc-123' },
				);
			}
			// Return SSE stream for tools/call
			const sse = [
				'event: message',
				`data: ${JSON.stringify({
					jsonrpc: '2.0',
					id: body.id,
					result: {
						content: [
							{
								type: 'text',
								text: JSON.stringify({
									observations: [{ id: 7, title: 'n8n_fact:nova-api:port', text: 'nova-api listens on port 8081' }],
								}),
							},
						],
					},
				})}`,
				'',
			].join('\n');
			return new Response(sse, {
				status: 200,
				headers: { 'content-type': 'text/event-stream' },
			});
		}) as unknown as typeof fetch;

		const client = new ClaudeMemClient({
			baseUrl: 'http://127.0.0.1:37700',
			transport: 'streamableHttp',
			mcpPath: '/mcp',
			fetchImpl: mockFetch,
		});

		const results = await client.search({ project: 'demo', query: 'nova-api', limit: 5 });
		expect(results).toHaveLength(1);
		expect(results[0].id).toBe(7);
		expect(seenSessionIds).toEqual([undefined, 'sess-abc-123']);
	});

	it('enforces bounded response size limit', async () => {
		const bigBody = 'x'.repeat(2048);
		const mockFetch = vi.fn(async () => new Response(bigBody, { status: 200 })) as unknown as typeof fetch;

		const client = new ClaudeMemClient({
			baseUrl: 'http://127.0.0.1:37700',
			maxResponseBytes: 512,
			fetchImpl: mockFetch,
		});

		await expect(client.health()).rejects.toThrow(/exceeded maximum size limit/i);
	});
});
