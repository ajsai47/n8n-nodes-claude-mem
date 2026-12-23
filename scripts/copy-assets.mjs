import { cpSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcIcon = resolve(root, 'nodes/ClaudeMemMemory/claudemem.svg');

for (const dst of [
	resolve(root, 'dist/nodes/ClaudeMemMemory/claudemem.svg'),
	resolve(root, 'dist/credentials/claudemem.svg'),
]) {
	mkdirSync(dirname(dst), { recursive: true });
	cpSync(srcIcon, dst);
}
