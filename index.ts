export { ClaudeMemApi, type ClaudeMemCredentialsData } from './credentials/ClaudeMemApi.credentials';
export { ClaudeMemMemory } from './nodes/ClaudeMemMemory/ClaudeMemMemory.node';
export {
	ClaudeMemChatMemory,
	ClaudeMemChatMessageHistory,
	cleanupOrphanedToolMessages,
	trimWithToolCallSafety,
	type ClaudeMemChatMemoryOptions,
} from './nodes/ClaudeMemMemory/ClaudeMemChatMemory';
export {
	ClaudeMemClient,
	type ClaudeMemClientConfig,
	type ClaudeMemTransport,
	type ObservationRecord,
} from './nodes/ClaudeMemMemory/ClaudeMemClient';
export {
	classifySlot,
	extractQueryEntities,
	extractStructuredFacts,
	normalizeEntity,
	type StructuredFact,
} from './nodes/ClaudeMemMemory/factExtraction';
