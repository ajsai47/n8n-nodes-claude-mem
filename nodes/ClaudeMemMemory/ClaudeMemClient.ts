export type ClaudeMemTransport = 'http' | 'streamableHttp';

export interface ClaudeMemClientConfig {
	baseUrl: string;
	transport?: ClaudeMemTransport;
	mcpPath?: string;
	apiToken?: string;
	requestTimeoutMs?: number;
	maxResponseBytes?: number;
	allowInsecureHttp?: boolean;
	fetchImpl?: typeof fetch;
}

export interface SaveMemoryRequest {
	project: string;
	text: string;
	title?: string;
}

export interface SaveMemoryResponse {
	id: number;
	project: string;
	title?: string;
}

export interface ObservationRecord {
	id: number;
	project?: string;
	title?: string;
	text: string;
	createdAt?: string;
	createdAtEpoch?: number;
}

export interface SearchMemoryRequest {
	project: string;
	query: string;
	limit?: number;
}

export interface HealthResponse {
	status: string;
	version?: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MiB cap (n8n AI response size safety)

export class ClaudeMemClient {
	private readonly baseUrl: string;
	private readonly transport: ClaudeMemTransport;
	private readonly mcpPath: string;
	private readonly apiToken?: string;
	private readonly requestTimeoutMs: number;
	private readonly maxResponseBytes: number;
	private readonly fetchImpl: typeof fetch;
	private mcpSessionId?: string;
	private mcpInitialized = false;
	private rpcCounter = 0;

	constructor(config: ClaudeMemClientConfig) {
		this.baseUrl = config.baseUrl.replace(/\/+$/, '');
		const parsed = new URL(this.baseUrl);
		const loopback = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname) || parsed.hostname.endsWith('.localhost');
		if (parsed.protocol === 'http:' && !loopback && !config.allowInsecureHttp) {
			throw new Error(
				`ClaudeMemClient: refusing plaintext HTTP to non-loopback host "${parsed.hostname}". ` +
					'Chat history and credentials would traverse the network unencrypted. Use an HTTPS endpoint (or keep the server on localhost), or set allowInsecureHttp only on networks you control.',
			);
		}
		this.transport = config.transport ?? 'http';
		this.mcpPath = config.mcpPath
			? config.mcpPath.startsWith('/')
				? config.mcpPath
				: `/${config.mcpPath}`
			: '/mcp';
		this.apiToken = config.apiToken?.trim() || undefined;
		this.requestTimeoutMs = config.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.maxResponseBytes = config.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
		this.fetchImpl = config.fetchImpl ?? globalThis.fetch;
	}

	async health(): Promise<HealthResponse> {
		const raw = await this.requestText('GET', '/api/health');
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		return {
			status: typeof parsed.status === 'string' ? parsed.status : 'ok',
			version: typeof parsed.version === 'string' ? parsed.version : undefined,
		};
	}

	async saveMemory(req: SaveMemoryRequest): Promise<SaveMemoryResponse> {
		if (this.transport === 'streamableHttp') {
			const res = await this.callMcpTool('save_memory', {
				project: req.project,
				text: req.text,
				...(req.title ? { title: req.title } : {}),
			});
			return {
				id: Number(res.id ?? 0),
				project: req.project,
				title: req.title,
			};
		}

		const raw = await this.requestText('POST', '/api/memory/save', {
			project: req.project,
			text: req.text,
			...(req.title ? { title: req.title } : {}),
		});
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		return {
			id: Number(parsed.id ?? parsed.observationId ?? 0),
			project: req.project,
			title: req.title,
		};
	}

	async search(req: SearchMemoryRequest): Promise<ObservationRecord[]> {
		const limit = req.limit ?? 20;
		if (this.transport === 'streamableHttp') {
			const res = await this.callMcpTool('search', {
				project: req.project,
				query: req.query,
				limit,
			});
			return this.normalizeObservations(res);
		}

		const params = new URLSearchParams({
			project: req.project,
			query: req.query,
			limit: String(limit),
		});
		const raw = await this.requestText('GET', `/api/search?${params.toString()}`);
		const parsed = JSON.parse(raw) as unknown;
		return this.normalizeObservations(parsed);
	}

	async listObservations(project: string, limit = 100): Promise<ObservationRecord[]> {
		if (this.transport === 'streamableHttp') {
			// Fall back to broad MCP search when listing over Streamable-HTTP MCP
			return this.search({ project, query: '*', limit });
		}
		const params = new URLSearchParams({
			project,
			limit: String(limit),
		});
		const raw = await this.requestText('GET', `/api/observations?${params.toString()}`);
		const parsed = JSON.parse(raw) as unknown;
		return this.normalizeObservations(parsed);
	}

	async getObservationsByIds(ids: number[]): Promise<ObservationRecord[]> {
		if (ids.length === 0) return [];
		if (this.transport === 'streamableHttp') {
			const res = await this.callMcpTool('get_observations', { ids });
			return this.normalizeObservations(res);
		}
		const raw = await this.requestText('POST', '/api/observations/batch', { ids });
		const parsed = JSON.parse(raw) as unknown;
		return this.normalizeObservations(parsed);
	}

	private async ensureMcpInitialized(): Promise<void> {
		if (this.mcpInitialized) return;
		const payload = {
			jsonrpc: '2.0',
			id: ++this.rpcCounter,
			method: 'initialize',
			params: {
				protocolVersion: '2025-03-26',
				capabilities: {},
				clientInfo: { name: 'n8n-nodes-claude-mem', version: '0.1.0' },
			},
		};
		await this.sendMcpRpc(payload);
		this.mcpInitialized = true;
	}

	private async callMcpTool(
		name: string,
		args: Record<string, unknown>,
	): Promise<Record<string, unknown>> {
		await this.ensureMcpInitialized();
		const payload = {
			jsonrpc: '2.0',
			id: ++this.rpcCounter,
			method: 'tools/call',
			params: {
				name,
				arguments: args,
			},
		};
		const rpcResponse = await this.sendMcpRpc(payload);
		if (rpcResponse.error) {
			const errObj = rpcResponse.error as { message?: string };
			throw new Error(`Claude-Mem MCP error: ${errObj.message ?? 'unknown error'}`);
		}
		const result = (rpcResponse.result ?? {}) as Record<string, unknown>;
		if (Array.isArray(result.content)) {
			const textPart = result.content.find(
				(c): c is { type: string; text: string } =>
					typeof c === 'object' && c !== null && (c as { type?: string }).type === 'text',
			);
			if (textPart?.text) {
				try {
					const decoded = JSON.parse(textPart.text) as Record<string, unknown>;
					if (typeof decoded === 'object' && decoded !== null) {
						return decoded;
					}
				} catch {
					return { text: textPart.text };
				}
			}
		}
		return result;
	}

	private async sendMcpRpc(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
		const headers: Record<string, string> = {
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
		};
		if (this.apiToken) {
			headers.Authorization = `Bearer ${this.apiToken}`;
		}
		if (this.mcpSessionId) {
			headers['mcp-session-id'] = this.mcpSessionId;
		}

		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
		try {
			const response = await this.fetchImpl(`${this.baseUrl}${this.mcpPath}`, {
				method: 'POST',
				headers,
				body: JSON.stringify(payload),
				signal: controller.signal,
			});
			const sid = response.headers.get('mcp-session-id');
			if (sid) {
				this.mcpSessionId = sid;
			}
			const text = await this.readBoundedBody(response);
			if (!response.ok) {
				throw new Error(`Claude-Mem MCP HTTP ${response.status}: ${text.slice(0, 200)}`);
			}
			const contentType = response.headers.get('content-type') ?? '';
			if (contentType.includes('text/event-stream')) {
				return this.parseSseJsonRpc(text);
			}
			return JSON.parse(text) as Record<string, unknown>;
		} finally {
			clearTimeout(timer);
		}
	}

	private parseSseJsonRpc(sseBody: string): Record<string, unknown> {
		const lines = sseBody.split(/\r?\n/);
		let lastJson: Record<string, unknown> | undefined;
		for (const line of lines) {
			if (!line.startsWith('data:')) continue;
			const data = line.slice(5).trim();
			if (!data || data === '[DONE]') continue;
			try {
				const parsed = JSON.parse(data) as Record<string, unknown>;
				if (parsed && typeof parsed === 'object') {
					lastJson = parsed;
				}
			} catch {
				// Ignore non-JSON SSE control frames
			}
		}
		if (!lastJson) {
			throw new Error('Claude-Mem MCP SSE stream returned no JSON-RPC payload');
		}
		return lastJson;
	}

	private async requestText(
		method: 'GET' | 'POST',
		path: string,
		body?: Record<string, unknown>,
	): Promise<string> {
		const headers: Record<string, string> = {
			Accept: 'application/json',
		};
		if (body !== undefined) {
			headers['Content-Type'] = 'application/json';
		}
		if (this.apiToken) {
			headers.Authorization = `Bearer ${this.apiToken}`;
		}

		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
		try {
			const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
				method,
				headers,
				body: body !== undefined ? JSON.stringify(body) : undefined,
				signal: controller.signal,
			});
			const text = await this.readBoundedBody(response);
			if (!response.ok) {
				throw new Error(`Claude-Mem HTTP ${response.status}: ${text.slice(0, 200)}`);
			}
			return text;
		} finally {
			clearTimeout(timer);
		}
	}

	private async readBoundedBody(response: Response): Promise<string> {
		if (!response.body) {
			return '';
		}
		const reader = response.body.getReader();
		const chunks: Uint8Array[] = [];
		let total = 0;
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (!value) continue;
				total += value.byteLength;
				if (total > this.maxResponseBytes) {
					await reader.cancel();
					throw new Error(
						`Claude-Mem response exceeded maximum size limit (${this.maxResponseBytes} bytes)`,
					);
				}
				chunks.push(value);
			}
		} finally {
			reader.releaseLock();
		}
		const merged = new Uint8Array(total);
		let offset = 0;
		for (const chunk of chunks) {
			merged.set(chunk, offset);
			offset += chunk.byteLength;
		}
		return new TextDecoder().decode(merged);
	}

	private normalizeObservations(raw: unknown): ObservationRecord[] {
		if (!raw || typeof raw !== 'object') return [];
		if (Array.isArray(raw)) {
			return raw.map((item) => this.mapObservation(item)).filter((x): x is ObservationRecord => x !== null);
		}
		const obj = raw as Record<string, unknown>;
		const list = obj.observations ?? obj.items ?? obj.results;
		if (Array.isArray(list)) {
			return list.map((item) => this.mapObservation(item)).filter((x): x is ObservationRecord => x !== null);
		}
		return [];
	}

	private mapObservation(item: unknown): ObservationRecord | null {
		if (!item || typeof item !== 'object') return null;
		const rec = item as Record<string, unknown>;
		const text =
			typeof rec.text === 'string'
				? rec.text
				: typeof rec.narrative === 'string'
					? rec.narrative
					: typeof rec.content === 'string'
						? rec.content
						: '';
		if (!text) return null;
		return {
			id: Number(rec.id ?? 0),
			project: typeof rec.project === 'string' ? rec.project : undefined,
			title: typeof rec.title === 'string' ? rec.title : undefined,
			text,
			createdAt: typeof rec.created_at === 'string' ? rec.created_at : typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
			createdAtEpoch:
				typeof rec.created_at_epoch === 'number'
					? rec.created_at_epoch
					: typeof rec.createdAtEpoch === 'number'
						? rec.createdAtEpoch
						: undefined,
		};
	}
}
