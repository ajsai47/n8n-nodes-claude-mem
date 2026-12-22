import { cpSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcIcon = resolve(root, 'nodes/ClaudeMemMemory/claudemem.svg');
const dstIcon = resolve(root, 'dist/nodes/ClaudeMemMemory/claudemem.svg');

mkdirSync(dirname(dstIcon), { recursive: true });
cpSync(srcIcon, dstIcon);
