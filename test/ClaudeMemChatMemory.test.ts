import { AIMessage, HumanMessage, ToolMessage } from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import {
	ClaudeMemChatMemory,
	cleanupOrphanedToolMessages,
	trimWithToolCallSafety,
} from '../nodes/ClaudeMemMemory/ClaudeMemChatMemory';
import { ClaudeMemClient, type ObservationRecord } from '../nodes/ClaudeMemMemory/ClaudeMemClient';

/**
 * In-memory fake HTTP backend mimicking Claude-Mem worker REST endpoints so tests
 * verify true restart durability when ClaudeMemChatMemory is re-instantiated.
 */
function createFakeClaudeMemFetch() {
	let nextId = 1;
	const rows: ObservationRecord[] = [];

	const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(input));
		if (url.pathname === '/api/memory/save' && init?.method === 'POST') {
			const body = JSON.parse(String(init.body)) as { project: string; title?: string; text: string };
			const rec: ObservationRecord = {
				id: nextId++,
				project: body.project,
				title: body.title,
				text: body.text,
				createdAtEpoch: Date.now(),
			};
			rows.push(rec);
			return new Response(JSON.stringify({ id: rec.id, project: rec.project }), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			});
		}
		if (url.pathname === '/api/observations') {
			const project = url.searchParams.get('project') ?? '';
			const limit = Number(url.searchParams.get('limit') ?? 500);
			const matched = rows.filter((r) => r.project === project).slice(-limit);
			return new Response(JSON.stringify({ observations: matched }), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			});
		}
		return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
	}) as unknown as typeof fetch;

	return { fetchImpl, rows };
}

describe('ClaudeMemChatMemory', () => {
	it('persists standing user rules across simulated n8n restarts', async () => {
		const backend = createFakeClaudeMemFetch();
		const makeMemory = (currentQuery?: string) =>
			new ClaudeMemChatMemory({
				client: new ClaudeMemClient({ baseUrl: 'http://127.0.0.1:37777', fetchImpl: backend.fetchImpl }),
				project: 'wf-ops',
				sessionId: 'sess-1',
				contextWindowLength: 2,
				currentQuery,
			});

		const memBeforeRestart = makeMemory();
		await memBeforeRestart.saveContext(
			{ input: 'Always format all dates in ISO 8601 UTC and never use emojis.' },
			{ output: 'Understood, I will use ISO 8601 UTC and no emojis.' },
		);
		// Push older turn out of the 2-turn sliding window
		for (let i = 1; i <= 4; i++) {
			await memBeforeRestart.saveContext(
				{ input: `Routine status ping ${i}` },
				{ output: `Status OK ${i}` },
			);
		}

		// Simulate n8n restart: brand new ClaudeMemChatMemory instance
		const memAfterRestart = makeMemory('Summarize today deploy schedule.');
		const vars = await memAfterRestart.loadMemoryVariables({});
		const history = vars.chat_history;
		expect(history[0].getType()).toBe('system');
		expect(String(history[0].content)).toContain('ISO 8601 UTC');
		expect(String(history[0].content)).toContain('never use emojis');
	});

	it('supersedes older facts and suppresses stale values on recall', async () => {
		const backend = createFakeClaudeMemFetch();
		const client = new ClaudeMemClient({ baseUrl: 'http://127.0.0.1:37777', fetchImpl: backend.fetchImpl });

		const mem = new ClaudeMemChatMemory({
			client,
			project: 'wf-arch',
			sessionId: 'sess-arch',
			contextWindowLength: 1,
		});

		await mem.saveContext(
			{ input: 'For atlas-billing, the database is PostgreSQL.' },
			{ output: 'Noted PostgreSQL for atlas-billing.' },
		);
		await mem.saveContext(
			{ input: 'Update: for atlas-billing, we switched to DuckDB as the database.' },
			{ output: 'Updated atlas-billing database to DuckDB.' },
		);
		await mem.saveContext({ input: 'Thanks!' }, { output: 'You are welcome.' });

		const loaded = await mem.loadMemoryVariables({ input: 'What database does atlas-billing use?' });
		const sysText = String(loaded.chat_history[0].content);
		expect(sysText).toContain('DuckDB');
		expect(sysText).not.toContain('PostgreSQL');
	});

	it('disambiguates similar project entities without cross-entity bleed', async () => {
		const backend = createFakeClaudeMemFetch();
		const client = new ClaudeMemClient({ baseUrl: 'http://127.0.0.1:37777', fetchImpl: backend.fetchImpl });

		const mem = new ClaudeMemChatMemory({
			client,
			project: 'wf-multi',
			sessionId: 'sess-multi',
			contextWindowLength: 1,
		});

		await mem.saveContext(
			{ input: 'For nova-api, the database is CockroachDB and region is eu-central-1.' },
			{ output: 'Saved nova-api config.' },
		);
		await mem.saveContext(
			{ input: 'For nova-web, the database is SQLite and region is us-east-1.' },
			{ output: 'Saved nova-web config.' },
		);
		await mem.saveContext({ input: 'Moving on.' }, { output: 'Sure.' });

		const loaded = await mem.loadMemoryVariables({ input: 'Which database does nova-api use?' });
		const sysText = String(loaded.chat_history[0].content);
		expect(sysText).toContain('CockroachDB');
		expect(sysText).not.toContain('SQLite');
		expect(sysText).not.toContain('nova-web');
	});

	it('preserves tool-call message pairs and strips orphaned tool messages on trim', async () => {
		const backend = createFakeClaudeMemFetch();
		const client = new ClaudeMemClient({ baseUrl: 'http://127.0.0.1:37777', fetchImpl: backend.fetchImpl });

		const mem = new ClaudeMemChatMemory({
			client,
			project: 'wf-tools',
			sessionId: 'sess-tools',
			contextWindowLength: 1,
		});

		// Turn 1 with tool call
		await mem.chatHistory.addMessages([
			new HumanMessage('Check weather in Paris'),
			new AIMessage({
				content: '',
				tool_calls: [{ id: 'call-1', name: 'weather', args: { city: 'Paris' }, type: 'tool_call' }],
			}),
			new ToolMessage({ content: '18C sunny', tool_call_id: 'call-1', name: 'weather' }),
			new AIMessage('Paris is 18C and sunny.'),
		]);

		// Turn 2 with parallel tool calls
		await mem.chatHistory.addMessages([
			new HumanMessage('Check Tokyo and NYC'),
			new AIMessage({
				content: '',
				tool_calls: [
					{ id: 'call-2', name: 'weather', args: { city: 'Tokyo' }, type: 'tool_call' },
					{ id: 'call-3', name: 'weather', args: { city: 'NYC' }, type: 'tool_call' },
				],
			}),
			new ToolMessage({ content: '22C', tool_call_id: 'call-2', name: 'weather' }),
			new ToolMessage({ content: '15C', tool_call_id: 'call-3', name: 'weather' }),
			new AIMessage('Tokyo is 22C and NYC is 15C.'),
		]);

		const loaded = await mem.loadMemoryVariables({});
		const msgs = loaded.chat_history;
		// Only turn 2 kept, intact: Human -> AI(tool_calls) -> Tool -> Tool -> AI
		expect(msgs.map((m) => m.getType())).toEqual(['human', 'ai', 'tool', 'tool', 'ai']);

		// Direct orphan cleanup check
		const dirty = [
			new ToolMessage({ content: 'orphan', tool_call_id: 'dead-1', name: 'tool' }),
			new AIMessage({
				content: '',
				tool_calls: [{ id: 'dead-2', name: 'tool', args: {}, type: 'tool_call' }],
			}),
			new HumanMessage('Clean turn'),
			new AIMessage('Clean answer'),
			new AIMessage({
				content: '',
				tool_calls: [{ id: 'trailing-orphan', name: 'tool', args: {}, type: 'tool_call' }],
			}),
		];
		const cleaned = cleanupOrphanedToolMessages(dirty);
		expect(cleaned.map((m) => m.getType())).toEqual(['human', 'ai']);

		const trimmed = trimWithToolCallSafety(cleaned, 1);
		expect(trimmed.map((m) => m.getType())).toEqual(['human', 'ai']);
	});
});
