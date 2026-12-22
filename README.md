# n8n-nodes-claude-mem

n8n Community Node providing persistent AI Agent memory backed by Claude-Mem over HTTP Worker REST API or Streamable-HTTP MCP.

## Features

- **Persistent across n8n restarts**: Stores durable project decisions, standing rules, and preferences in a Claude-Mem worker (tested with `claude-mem@17.18.1`) rather than an ephemeral in-memory buffer.
- **Two transports**:
  - **HTTP Worker REST API** (`http://127.0.0.1:37700` by default)
  - **Streamable HTTP MCP** (`/mcp` JSON-RPC 2.0 over HTTP/SSE for Docker/Cloud HTTP-only setups)
- **Zero external embedding API key required**: Standing-rule recall, stale-fact suppression, and entity disambiguation run locally on the Claude-Mem worker.
- **Strict security posture**: Zero runtime dependencies, bounded response sizes, HTTPS enforcement for non-loopback hosts unless explicitly opted in, and password-masked optional Bearer token authentication.

## Installation

In n8n: **Settings -> Community Nodes -> Install a community node** and enter `n8n-nodes-claude-mem`.

## Usage

1. Create a **Claude-Mem API** credential (`claudeMemApi`) pointing to your running Claude-Mem worker (`http://127.0.0.1:37700` by default) and click **Test** (`GET /api/health`).
2. Add an **AI Agent** node and connect **Claude-Mem Memory** to its **Memory** (`AiMemory`) port.

## Development

```bash
npm ci --ignore-scripts
npm run build
npm test
npm pack --dry-run
```

## License

MIT
