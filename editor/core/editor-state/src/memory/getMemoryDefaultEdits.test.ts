import { createMockCodeBlock, createMockState } from '@8f4e/editor-state-testing';
import type { EditorCodeBlock, State } from '@8f4e/editor-state-types';
import { describe, expect, it } from 'vitest';
import { refreshBlockSourceMetadata } from '../project/blocks/refreshSourceMetadata';
import { getMemoryDefaultEdits } from './getMemoryDefaultEdits';

function createProjectState(code: string): { state: State; codeBlock: EditorCodeBlock } {
	const state = createMockState();
	const codeBlock = createMockCodeBlock({
		blockType: 'module',
		name: 'demo',
		code: ['module demo', code, 'moduleEnd'],
	});
	refreshBlockSourceMetadata(codeBlock);
	state.project.rootLevel.blocks = [codeBlock];
	state.project.activeLevel.blocks = [codeBlock];
	return { state, codeBlock };
}

describe('getMemoryDefaultEdits', () => {
	it.each([
		['int gate "A;B" ; @watch', 'int gate 42 ; @watch'],
		['int gate "A;B" ; @watch ; @hide', 'int gate 42 ; @watch ; @hide'],
		[String.raw`int gate "A\";B" ; @watch`, 'int gate 42 ; @watch'],
		['int gate "A B;C" ; @watch', 'int gate 42 ; @watch'],
		['int gate "A;B";@watch', 'int gate 42 ;@watch'],
		['int gate "A;B"', 'int gate 42'],
		['\tint gate "A;B" ; @watch', '\tint gate 42 ; @watch'],
		['int gate 7 ; @watch', 'int gate 42 ; @watch'],
	])('replaces only the scalar default in %s', (source, expected) => {
		const { state, codeBlock } = createProjectState(source);

		expect(
			getMemoryDefaultEdits(state, [[{ moduleId: 'demo', memoryName: 'gate', value: '42', isArray: false }]])
		).toEqual([{ codeBlock, code: ['module demo', expected, 'moduleEnd'] }]);
	});

	it('uses the original comment offset when successive groups save the same declaration', () => {
		const { state, codeBlock } = createProjectState('int gate "A;B" ; @watch ; @hide');
		const first = { moduleId: 'demo', memoryName: 'gate', value: '123456', isArray: false };

		expect(getMemoryDefaultEdits(state, [[first], [{ ...first, value: '7' }]])).toEqual([
			{ codeBlock, code: ['module demo', 'int gate 7 ; @watch ; @hide', 'moduleEnd'] },
		]);
		expect(codeBlock.code[1]).toBe('int gate "A;B" ; @watch ; @hide');
	});

	it.each([
		['int[] notes 4 60 64 ; @watch', '62 67', 'int[] notes 4 62 67 ; @watch'],
		['int[] notes 4 60 64 ; @watch', '', 'int[] notes 4 ; @watch'],
	])('preserves trailing directives for array defaults in %s', (source, value, expected) => {
		const { state, codeBlock } = createProjectState(source);

		expect(getMemoryDefaultEdits(state, [[{ moduleId: 'demo', memoryName: 'notes', value, isArray: true }]])).toEqual([
			{ codeBlock, code: ['module demo', expected, 'moduleEnd'] },
		]);
	});
});
