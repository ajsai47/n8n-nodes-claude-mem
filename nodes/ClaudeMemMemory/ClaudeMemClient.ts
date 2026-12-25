export interface ClaudeMemClientConfig {
	baseUrl: string;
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
	private readonly apiToken?: string;
	private readonly requestTimeoutMs: number;
	private readonly maxResponseBytes: number;
	private readonly fetchImpl: typeof fetch;

	constructor(config: ClaudeMemClientConfig) {
		this.baseUrl = config.baseUrl.replace(/\/+$/, '');
		const parsed = new URL(this.baseUrl);
		const loopback =
			['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname) ||
			parsed.hostname.endsWith('.localhost');
		if (parsed.protocol === 'http:' && !loopback && !config.allowInsecureHttp) {
			throw new Error(
				`ClaudeMemClient: refusing plaintext HTTP to non-loopback host "${parsed.hostname}". ` +
					'Chat history and credentials would traverse the network unencrypted. Use an HTTPS endpoint (or keep the server on localhost), or set allowInsecureHttp only on networks you control.',
			);
		}
		this.apiToken = config.apiToken?.trim() || undefined;
		this.requestTimeoutMs = config.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
		this.maxResponseBytes = config.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
		this.fetchImpl = config.fetchImpl ?? fetch;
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
		const raw = await this.requestText('POST', '/api/observations/batch', { ids });
		const parsed = JSON.parse(raw) as unknown;
		return this.normalizeObservations(parsed);
	}

	private async requestText(
		method: 'GET' | 'POST',
		path: string,
		body?: Record<string, unknown>,
	): Promise<string> {
		const headers: Record<string, string> = {
			Accept: 'application/json',
			'User-Agent': 'claude-mem-n8n/0.1.5',
		};
		if (body !== undefined) {
			headers['Content-Type'] = 'application/json';
		}
		if (this.apiToken) {
			headers.Authorization = `Bearer ${this.apiToken}`;
		}

		const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
			method,
			headers,
			body: body !== undefined ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(this.requestTimeoutMs),
		});
		const text = await this.readBoundedBody(response);
		if (!response.ok) {
			throw new Error(`Claude-Mem HTTP ${response.status}: ${text.slice(0, 200)}`);
		}
		return text;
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
			return raw
				.map((item) => this.mapObservation(item))
				.filter((x): x is ObservationRecord => x !== null);
		}
		const obj = raw as Record<string, unknown>;
		const list = obj.observations ?? obj.items ?? obj.results;
		if (Array.isArray(list)) {
			return list
				.map((item) => this.mapObservation(item))
				.filter((x): x is ObservationRecord => x !== null);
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
			createdAt:
				typeof rec.created_at === 'string'
					? rec.created_at
					: typeof rec.createdAt === 'string'
						? rec.createdAt
						: undefined,
			createdAtEpoch:
				typeof rec.created_at_epoch === 'number'
					? rec.created_at_epoch
					: typeof rec.createdAtEpoch === 'number'
						? rec.createdAtEpoch
						: undefined,
		};
	}
}
