import type { CodeBlockDrawerContext, EditorCodeBlock, State } from '@8f4e/editor-core';
import { createDrawContextMock, createTestMemoryViews } from '@8f4e/editor-plugin-testing/drawing';

export function createDrawingContext(state: State, codeBlock: EditorCodeBlock) {
	const draw = createDrawContextMock();
	const context: CodeBlockDrawerContext = {
		draw,
		state,
		codeBlock,
		memoryViews: createTestMemoryViews(),
	};
	return { draw, context };
}
