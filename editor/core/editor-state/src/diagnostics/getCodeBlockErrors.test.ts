import type { CodeError, ProjectLevel } from '@8f4e/editor-state-types';
import { expect, it } from 'vitest';
import { createMockCodeBlock, createMockState } from '../__tests__/helpers/mockEditorState';
import getCodeBlockErrors, { findCodeErrorLocation } from './getCodeBlockErrors';

function fixture() {
	const root = createMockCodeBlock({
		creationIndex: 0,
		projectPath: '',
		name: 'root',
		code: ['module root', 'moduleEnd'],
	});
	const voice = createMockCodeBlock({
		creationIndex: 2,
		projectPath: 'audio',
		name: 'voice',
		code: ['module voice', 'push 1', 'moduleEnd'],
	});
	const group = createMockCodeBlock({
		creationIndex: 1,
		projectPath: '',
		name: 'audio',
		code: ['group audio', 'pass missing', 'groupEnd'],
		childLevel: { path: 'audio', entries: [], blocks: [voice] },
	});
	const copy = createMockCodeBlock({
		creationIndex: 3,
		name: 'audio',
		code: ['group audio', 'pass missing', 'groupEnd'],
		childLevel: { path: 'audio', entries: [], blocks: [] },
	});
	const project: ProjectLevel = { path: '', entries: [], blocks: [root, group, copy] };
	const error = (fields: Partial<CodeError>): CodeError => ({
		codeBlockId: -1,
		lineNumber: 0,
		message: 'Fixture error',
		...fields,
	});
	return { root, voice, group, copy, project, error };
}

it('finds source locations in root, nested and group blocks', () => {
	const { root, voice, group, project, error } = fixture();
	expect(
		findCodeErrorLocation(project, error({ codeBlockId: root.creationIndex, projectPath: root.projectPath }))
	).toEqual({
		codeBlock: root,
		lineNumber: 0,
	});
	expect(
		findCodeErrorLocation(
			project,
			error({ codeBlockId: voice.creationIndex, projectPath: voice.projectPath, lineNumber: 2 })
		)
	).toEqual({
		codeBlock: voice,
		lineNumber: 2,
	});
	expect(
		findCodeErrorLocation(
			project,
			error({ codeBlockId: group.creationIndex, projectPath: group.projectPath, lineNumber: 1 })
		)
	).toEqual({
		codeBlock: group,
		lineNumber: 1,
	});
});

it('returns no location for missing blocks or lines outside the current source', () => {
	const { root, project, error } = fixture();
	expect(findCodeErrorLocation(project, error({ codeBlockId: undefined }))).toBeUndefined();
	expect(findCodeErrorLocation(project, error({ codeBlockId: 999 }))).toBeUndefined();
	for (const lineNumber of [undefined, -1, root.code.length]) {
		expect(
			findCodeErrorLocation(
				project,
				error({ codeBlockId: root.creationIndex, projectPath: root.projectPath, lineNumber })
			)
		).toBeUndefined();
	}
});

it('matches only the targeted group when two groups share a path', () => {
	const { group, copy, project, error } = fixture();
	const diagnostic = error({ codeBlockId: copy.creationIndex, projectPath: copy.projectPath });
	const state = createMockState({ project: { rootLevel: project }, codeErrors: { compiler: [diagnostic] } });
	expect(findCodeErrorLocation(project, diagnostic)?.codeBlock).toBe(copy);
	expect(getCodeBlockErrors(state, group)).toEqual([]);
	expect(getCodeBlockErrors(state, copy)).toEqual([diagnostic]);
});

it('resolves repeated block IDs through the owning project level', () => {
	const { root, voice, project, error } = fixture();
	voice.creationIndex = root.creationIndex;
	const rootError = error({ codeBlockId: root.creationIndex, projectPath: root.projectPath });
	const voiceError = error({ codeBlockId: voice.creationIndex, projectPath: voice.projectPath });
	const state = createMockState({ project: { rootLevel: project }, codeErrors: { compiler: [voiceError, rootError] } });
	expect(findCodeErrorLocation(project, rootError)?.codeBlock).toBe(root);
	expect(findCodeErrorLocation(project, voiceError)?.codeBlock).toBe(voice);
	expect(getCodeBlockErrors(state, root)).toEqual([rootError]);
	expect(getCodeBlockErrors(state, voice)).toEqual([voiceError]);
});
