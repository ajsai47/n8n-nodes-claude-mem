export type FactKind = 'standing_rule' | 'entity_fact';

export interface StructuredFact {
	kind: FactKind;
	/** Normalized entity key, e.g. "nova-api" or "global" for standing user rules */
	entity: string;
	/** Normalized attribute/slot key, e.g. "database", "region", "response_format" */
	slot: string;
	/** Concise canonical fact text */
	statement: string;
	/** Extracted value portion when available */
	value?: string;
	/** True when the turn explicitly supersedes an earlier value */
	isUpdate?: boolean;
}

const SENSITIVE_PATTERN =
	/\b(password|secret|api[_ -]?key|bearer|passphrase|private[_ -]?key|access[_ -]?token)\b/i;

const SLOT_PATTERNS: Array<{ slot: string; pattern: RegExp }> = [
	{ slot: 'database', pattern: /\b(database|db|datastore|postgres|postgresql|mysql|sqlite|duckdb|mongodb|redis|clickhouse|dynamodb|cockroachdb|supabase|planetscale)\b/i },
	{ slot: 'queue', pattern: /\b(queue|broker|pubsub|kafka|nats|rabbitmq|sqs|bullmq)\b/i },
	{ slot: 'region', pattern: /\b(region|datacenter|us-east|us-west|eu-west|eu-central|ap-south|ap-northeast|frankfurt|virginia|oregon|dublin|tokyo|singapore)\b/i },
	{ slot: 'hosting', pattern: /\b(hosting|cloud|deployed|deploy(?:s|ed|ment)?|aws|gcp|azure|fly\.io|render|vercel|cloudflare|railway|kubernetes|ecs|fargate|hetzner)\b/i },
	{ slot: 'port', pattern: /\b(port|listen(?:s|ing)?\s+on)\b|\b:\d{3,5}\b/i },
	{ slot: 'owner', pattern: /\b(owner|lead|maintainer|dri|on-?call|maintained\s+by|owned\s+by|managed\s+by)\b/i },
	{ slot: 'release_day', pattern: /\b(release|deploy|ship(?:s|ping)?)\s+(?:day|window|cadence|schedule)|every\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i },
	{ slot: 'language', pattern: /\b(language|runtime|written\s+in|built\s+(?:with|in)|typescript|python|golang|go\b|rust|java|kotlin|swift|node\.?js|bun|elixir)\b/i },
	{ slot: 'auth', pattern: /\b(auth|authentication|sso|oauth|oidc|jwt|saml|passkey|clerk|auth0|cognito)\b/i },
	{ slot: 'cache', pattern: /\b(cache|caching|memcached|valkey|dragonfly|cdn)\b/i },
	{ slot: 'budget', pattern: /\b(budget|cap|limit|quota|sla|latency|timeout|rate\s+limit)\b/i },
	{ slot: 'currency', pattern: /\b(currency|usd|eur|gbp|jpy|cad|aud|chf)\b/i },
	{ slot: 'timezone', pattern: /\b(timezone|time\s+zone|utc|pst|est|cet|jst|ist|america\/|europe\/|asia\/)\b/i },
	{ slot: 'format', pattern: /\b(format|json|yaml|markdown|bullet|bullets|table|concise|brief|csv|xml|iso\s*8601|metric|imperial)\b/i },
];

const STOP_ENTITIES = new Set([
	'the', 'this', 'that', 'these', 'those', 'our', 'my', 'your', 'their', 'its',
	'we', 'you', 'they', 'all', 'any', 'each', 'every', 'some', 'no', 'not',
	'now', 'today', 'yesterday', 'tomorrow', 'always', 'never', 'please', 'note',
	'update', 'rule', 'policy', 'preference', 'default', 'actually', 'instead',
	'from', 'with', 'for', 'into', 'onto', 'over', 'under', 'about', 'after',
	'before', 'during', 'since', 'until', 'while', 'when', 'where', 'what',
	'which', 'who', 'whom', 'whose', 'why', 'how', 'can', 'could', 'should',
	'would', 'will', 'must', 'may', 'might', 'project', 'service', 'app', 'team',
	'system', 'workflow', 'agent', 'user', 'assistant', 'memory', 'session',
	'responses', 'answers', 'replies', 'messages', 'output', 'outputs', 'dates',
	'numbers', 'prices', 'amounts', 'code', 'sql', 'emails', 'reports', 'summaries',
]);

export function normalizeEntity(raw: string): string {
	return raw
		.trim()
		.toLowerCase()
		.replace(/^['"`]+|['"`.,:;!?]+$/g, '')
		.replace(/\s+/g, '-');
}

export function classifySlot(text: string): string {
	for (const { slot, pattern } of SLOT_PATTERNS) {
		if (pattern.test(text)) {
			return slot;
		}
	}
	return 'general';
}

function classifyStandingRuleSlot(text: string): string {
	const lower = text.toLowerCase();
	if (/\b(timezone|time\s+zone|utc|pst|est|cet|jst)\b/.test(lower)) return 'rule:timezone';
	if (/\b(currency|usd|eur|gbp|jpy|cad|aud|dollar|euro)\b/.test(lower)) return 'rule:currency';
	if (/\b(date|dates|iso\s*8601|yyyy-mm-dd|mm\/dd|dd\/mm)\b/.test(lower)) return 'rule:date_format';
	if (/\b(unit|units|metric|imperial|celsius|fahrenheit|km|miles)\b/.test(lower)) return 'rule:units';
	if (/\b(language|spanish|french|german|japanese|english|portuguese)\b/.test(lower)) return 'rule:language';
	if (/\b(tone|formal|casual|concise|brief|terse|verbose|bullet|bullets|table|json|yaml|markdown|emoji|emojis)\b/.test(lower)) {
		return 'rule:response_format';
	}
	if (/\b(cite|citation|source|sources|link|links|footnote)\b/.test(lower)) return 'rule:citations';
	if (/\b(approval|confirm|confirmation|ask\s+before|never\s+delete|never\s+send|never\s+deploy|read-?only|dry-?run)\b/.test(lower)) {
		return 'rule:safety_policy';
	}
	if (/\b(code|typescript|python|sql|comments|tests|lint)\b/.test(lower)) return 'rule:coding_style';
	const slot = classifySlot(text);
	return slot === 'general' ? `rule:general` : `rule:${slot}`;
}

function splitSentences(text: string): string[] {
	return text
		.split(/(?:\r?\n)+|(?<=[.!?;])\s+/)
		.map((s) => s.trim())
		.filter((s) => s.length >= 6);
}

function isQuestion(sentence: string): boolean {
	if (sentence.endsWith('?')) return true;
	return /^(?:what|which|who|where|when|why|how|is|are|does|do|did|can|could|would|should|tell me|remind me|list|show)\b/i.test(
		sentence,
	);
}

function isUpdateCue(sentence: string): boolean {
	return /\b(update|updated|actually|switched|switch|migrated|migrate|moved|move|changed|change|replaced|replace|now\s+uses?|no\s+longer|instead\s+of|supersedes?|override|new\s+rule|going\s+forward|from\s+now\s+on|effective\s+immediately)\b/i.test(
		sentence,
	);
}

/**
 * Extracts structured standing user rules and entity-scoped facts from a user message.
 * Purely deterministic and local — requires zero external LLM or embedding API keys.
 */
export function extractStructuredFacts(input: string): StructuredFact[] {
	if (!input || input.length > 8192) return [];
	const facts: StructuredFact[] = [];

	for (const rawSentence of splitSentences(input)) {
		if (rawSentence.length > 320) continue;
		if (isQuestion(rawSentence)) continue;
		if (SENSITIVE_PATTERN.test(rawSentence)) continue;

		const sentence = rawSentence.replace(/^(?:note|fyi|update|rule|policy|decision|correction|actually|going forward|from now on|effective immediately)[:,]\s*/i, '').trim();
		const updated = isUpdateCue(rawSentence);

		// 1. Standing user rules / preferences (apply across turns & restarts)
		const isStandingRule =
			/^(?:always|never|prefer|please\s+always|please\s+never|do\s+not|don't|from\s+now\s+on|going\s+forward|remember\s+to|make\s+sure\s+to|my\s+standing\s+rule|standing\s+rule|rule:|all\s+responses|all\s+answers|all\s+dates|all\s+prices|all\s+times|respond\s+in|format\s+all|use\s+(?:metric|imperial|iso|utc|usd|eur|gbp|bullets?|json|markdown|tables?))\b/i.test(
				sentence,
			) ||
			/\b(?:always\s+(?:use|include|respond|format|reply|show|report|write|keep|ask|confirm)|never\s+(?:use|include|send|delete|deploy|exceed|mention|assume)|standing\s+rule|my\s+preference\s+is|i\s+prefer\s+(?:concise|brief|bullet|json|markdown|table|metric|imperial|utc|iso))\b/i.test(
				rawSentence,
			);

		if (isStandingRule) {
			const entityFromRule = extractEntityFromSentence(sentence);
			if (!entityFromRule) {
				facts.push({
					kind: 'standing_rule',
					entity: 'global',
					slot: classifyStandingRuleSlot(rawSentence),
					statement: sentence,
					isUpdate: updated,
				});
				continue;
			}
		}

		// 2. Entity-scoped facts (e.g. "For nova-api, database is PostgreSQL", "atlas-billing switched to DuckDB")
		const entityMatch = extractEntityFromSentence(sentence);
		if (entityMatch) {
			const slot = classifySlot(sentence);
			facts.push({
				kind: 'entity_fact',
				entity: entityMatch.entity,
				slot,
				statement: sentence,
				value: entityMatch.value,
				isUpdate: updated,
			});
		}
	}

	return facts;
}

function extractEntityFromSentence(sentence: string): { entity: string; value?: string } | null {
	const patterns: RegExp[] = [
		// "For project nova-api, we switched to ..." / "For nova-api, the database is ..."
		/^(?:for|in|on)\s+(?:project\s+|service\s+|app\s+)?([a-z][a-z0-9_.-]{2,40})[:,]?\s+(.+)$/i,
		// "Project nova-api uses ..." / "nova-api now runs on ..." / "nova-api switched from X to Y"
		/^(?:project\s+|service\s+|app\s+)?([a-z][a-z0-9_.-]{2,40})\s+(?:now\s+)?(?:uses|use|runs\s+on|deploys\s+to|deployed\s+to|ships\s+on|is\s+hosted\s+on|is\s+maintained\s+by|is\s+owned\s+by|switched\s+to|switched\s+from|migrated\s+to|migrated\s+from|moved\s+to|replaced|adopted|standardized\s+on|listens\s+on|is\s+written\s+in|is\s+built\s+(?:with|in)|has\s+(?:owner|lead|port|region|database|budget|sla))\s+(.+)$/i,
		// "nova-api's database is PostgreSQL" / "nova-api database is PostgreSQL"
		/^(?:project\s+|service\s+|app\s+)?([a-z][a-z0-9_.-]{2,40})(?:'s)?\s+(?:primary\s+|default\s+|new\s+|current\s+)?(?:database|db|queue|broker|region|hosting|cloud|port|owner|lead|maintainer|release\s+day|deploy\s+day|language|runtime|auth|cache|budget|sla|timezone|currency|format)\s+(?:is|are|was\s+changed\s+to|changed\s+to|will\s+be|=)\s+(.+)$/i,
		// "The database for nova-api is PostgreSQL" / "Owner for project nova-api is Dana"
		/^(?:the\s+|our\s+|new\s+|current\s+)?(?:primary\s+|default\s+)?(?:database|db|queue|broker|region|hosting|cloud|port|owner|lead|maintainer|release\s+day|deploy\s+day|language|runtime|auth|cache|budget|sla|timezone|currency|format)\s+(?:for|of)\s+(?:project\s+|service\s+|app\s+)?([a-z][a-z0-9_.-]{2,40})\s+(?:is|are|will\s+be|changed\s+to|now)\s+(.+)$/i,
		// "We switched nova-api to DuckDB" / "Move atlas-billing to eu-central-1"
		/^(?:we|our\s+team|i)\s+(?:switched|migrated|moved|updated|set|configured|assigned)\s+(?:project\s+|service\s+|app\s+)?([a-z][a-z0-9_.-]{2,40})\s+(?:to|from|on|with|database|region|port|owner)\s+(.+)$/i,
	];

	for (const pattern of patterns) {
		const match = pattern.exec(sentence);
		if (!match) continue;
		const candidate = normalizeEntity(match[1]);
		if (!candidate || candidate.length < 2 || STOP_ENTITIES.has(candidate)) continue;
		return {
			entity: candidate,
			value: match[2]?.trim(),
		};
	}
	return null;
}

/**
 * Extracts normalized candidate entity tokens from a user query for strict entity disambiguation.
 * Preserves hyphenated/underscored project names (e.g. "nova-api" != "nova-web").
 */
export function extractQueryEntities(query: string, knownEntities: Set<string>): Set<string> {
	const matched = new Set<string>();
	const lower = query.toLowerCase();

	// 1. Exact token boundary match against known stored entities (handles hyphenated names cleanly)
	for (const entity of knownEntities) {
		if (entity === 'global') continue;
		const escaped = entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const boundary = new RegExp(`(?<![a-z0-9_-])${escaped}(?![a-z0-9_-])`, 'i');
		if (boundary.test(lower)) {
			matched.add(entity);
		}
	}

	return matched;
}

export function tokenizeForOverlap(text: string): Set<string> {
	const tokens = text
		.toLowerCase()
		.match(/[a-z0-9][a-z0-9_-]{1,40}/g);
	return new Set((tokens ?? []).filter((t) => !STOP_ENTITIES.has(t)));
}
