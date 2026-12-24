# n8n-nodes-claude-mem

n8n Community Node providing persistent AI Agent memory backed by the [Claude-Mem](https://github.com/thedotmack/claude-mem) HTTP Worker REST API.

## Prerequisites

- **n8n** with AI Agent / LangChain nodes enabled (provides `n8n-workflow` and `@langchain/core`), running on **Node.js >= 20.15.0**.
- A running **Claude-Mem worker** listening on `http://127.0.0.1:37777` (start via `npx -y claude-mem@17.18.1` or your Claude-Mem plugin/service).

## Features

- **Persistent across n8n restarts**: Stores durable project decisions, standing rules, and preferences in a Claude-Mem worker (tested with `claude-mem@17.18.1`) rather than an ephemeral in-memory buffer.
- **Native HTTP Worker REST API**: Connects directly to `/api/health`, `/api/memory/save`, `/api/search`, `/api/observations`, and `/api/observations/batch` (`http://127.0.0.1:37777` by default).
- **Zero external embedding API key required**: Standing-rule recall, stale-fact suppression, and entity disambiguation run locally on the Claude-Mem worker.
- **Strict security posture**: Zero runtime dependencies, bounded response sizes, HTTPS enforcement for non-loopback hosts unless explicitly opted in, and password-masked optional Bearer token authentication.

## Installation

In n8n: **Settings -> Community Nodes -> Install a community node** and enter `n8n-nodes-claude-mem`.

> **Note for standalone npm inspection:** If testing outside an n8n container on Node 20, run `npm install --omit=peer n8n-nodes-claude-mem` so npm does not pull `n8n-workflow@3.x` (`isolated-vm` requires Node >= 24).

## Usage

1. Create a **Claude-Mem API** credential (`claudeMemApi`) pointing to your running Claude-Mem worker (`http://127.0.0.1:37777` by default) and click **Test** (`GET /api/health`).
2. Add an **AI Agent** node and connect **Claude-Mem Memory** to its **Memory** (`AiMemory`) port.

## 30-Second Proof It Works

Verify your local Claude-Mem worker is reachable before opening n8n:

```bash
curl -fsS http://127.0.0.1:37777/api/health
```

Then run a two-turn test in your n8n AI Agent workflow:
1. Session 1: send `"Remember that we use PostgreSQL 17 for primary storage."`
2. Start a fresh chat session with the same `Project` (`n8n-default`) and ask `"Which database do we use?"` — the agent recalls `PostgreSQL 17`.

## Development

```bash
npm ci --ignore-scripts
npm run build
npm test
npm pack --dry-run
```

## License

MIT
