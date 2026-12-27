import { describe, expect, it } from 'vitest';
import getCodeBlockNameFromSource from '../../project/blocks/getCodeBlockNameFromSource';
import getCodeBlockTypeFromSource from '../../project/blocks/getCodeBlockTypeFromSource';
import { parseBlockDirectives } from '../parseBlockDirectives';
import { collectProjectRuntimeDirectives } from './collectProjectRuntimeDirectives';

function block(code: string[], creationIndex = 0) {
	return {
		groupPath: '',
		block: {
			readOnly: false,
			projectPath: '',
			creationIndex,
			name: getCodeBlockNameFromSource(code),
			blockType: getCodeBlockTypeFromSource(code),
			parsedDirectives: parseBlockDirectives(code),
		},
	};
}

describe('@mode directive', () => {
	it.each(['edit', 'view'] as const)('accepts %s in standalone and trailing comments', mode => {
		for (const code of [
			[`module test ; @mode ${mode}`, 'moduleEnd'],
			['note mode', `; @mode ${mode}`, 'noteEnd'],
		]) {
			const result = collectProjectRuntimeDirectives([block(code)], new Map());
			expect(result.initialMode).toBe(mode);
			expect(result.errors).toEqual([]);
		}
	});

	it.each(['', 'other', 'EDIT', 'edit view'])('reports invalid arguments: %s', args => {
		const result = collectProjectRuntimeDirectives([block(['note mode', `; @mode ${args}`, 'noteEnd'], 8)], new Map());
		expect(result.initialMode).toBeUndefined();
		expect(result.errors).toEqual([
			{ codeBlockId: 8, projectPath: '', lineNumber: 1, message: '@mode requires exactly 1 argument: edit or view' },
		]);
	});

	it.each(['edit', 'view', 'invalid'])('invalidates duplicates across blocks after %s', first => {
		const result = collectProjectRuntimeDirectives(
			[
				block(['note first', `; @mode ${first}`, 'noteEnd']),
				block(['note second', '; @mode edit', '; @mode view', 'noteEnd'], 12),
			],
			new Map()
		);
		expect(result.initialMode).toBeUndefined();
		expect(result.errors.filter(error => error.codeBlockId === 12)).toEqual([
			{ codeBlockId: 12, projectPath: '', lineNumber: 1, message: '@mode may be declared only once per project' },
			{ codeBlockId: 12, projectPath: '', lineNumber: 2, message: '@mode may be declared only once per project' },
		]);
	});
});
