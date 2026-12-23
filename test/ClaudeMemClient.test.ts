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
	it('sends HTTP REST save, search, list, batch, and health requests with optional Bearer auth', async () => {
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
			if (url.endsWith('/api/observations/batch')) {
				return jsonResponse({
					observations: [{ id: 42, project: 'demo', title: 'n8n_fact:atlas:database', text: 'Atlas uses DuckDB' }],
				});
			}
			return jsonResponse({ error: 'not found' }, 404);
		}) as unknown as typeof fetch;

		const client = new ClaudeMemClient({
			baseUrl: 'http://127.0.0.1:37700/',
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

		const batched = await client.getObservationsByIds([42]);
		expect(batched).toHaveLength(1);

		for (const call of calls) {
			const hdrs = call.headers as Record<string, string>;
			expect(hdrs.Authorization).toBe('Bearer tok-test-123');
		}
	});

	it('refuses plaintext HTTP to non-loopback hosts unless allowInsecureHttp is enabled', () => {
		expect(
			() =>
				new ClaudeMemClient({
					baseUrl: 'http://memory.internal:37700',
				}),
		).toThrow(/refusing plaintext HTTP/i);

		expect(
			() =>
				new ClaudeMemClient({
					baseUrl: 'http://memory.internal:37700',
					allowInsecureHttp: true,
				}),
		).not.toThrow();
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
