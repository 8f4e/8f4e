import type { ProjectLevel } from '@8f4e/editor-state-types';
import { describe, expect, it } from 'vitest';
import { createMockCodeBlock } from '../__tests__/helpers/mockEditorState';
import { findParentProjectLevel, getDirectiveGroupPath, updateProjectLevelPath } from './tree';

function fixture() {
	const child: ProjectLevel = { entries: [], path: 'Audio/Voices', blocks: [createMockCodeBlock({ name: 'voice' })] };
	const audio: ProjectLevel = {
		entries: [],
		path: 'Audio',
		blocks: [createMockCodeBlock({ name: 'Voices', childLevel: child })],
	};
	const root: ProjectLevel = {
		entries: [],
		path: '',
		blocks: [createMockCodeBlock({ name: 'Audio', childLevel: audio })],
	};
	return { root, audio, child };
}

describe('project tree', () => {
	it('uses a group declaration as the directive scope, otherwise the owning project level', () => {
		const { root, audio, child } = fixture();
		expect(getDirectiveGroupPath(root.blocks[0])).toBe(audio.path);
		expect(getDirectiveGroupPath(audio.blocks[0])).toBe(child.path);
		expect(getDirectiveGroupPath(createMockCodeBlock({ projectPath: child.path }))).toBe(child.path);
		expect(getDirectiveGroupPath(createMockCodeBlock({ projectPath: '' }))).toBe('');
	});

	it('finds immediate parents, including empty groups', () => {
		const { root, audio, child } = fixture();
		child.blocks.length = 0;
		expect(findParentProjectLevel(root, child)).toBe(audio);
		expect(findParentProjectLevel(root, audio)).toBe(root);
		expect(findParentProjectLevel(root, root)).toBeUndefined();
	});

	it('finds the parent by actual ownership even when sibling group paths are identical', () => {
		const { root, audio, child } = fixture();
		const second = fixture();
		root.blocks.push(second.root.blocks[0]);
		expect(second.child.path).toBe(child.path);
		expect(findParentProjectLevel(root, child)).toBe(audio);
		expect(findParentProjectLevel(root, second.child)).toBe(second.audio);
		expect(findParentProjectLevel(root, { ...second.child })).toBeUndefined();
	});

	it('updates nested paths after a group rename while retaining its remembered view', () => {
		const { audio, child } = fixture();
		child.viewport = { centerColumn: 8, centerRow: 6 };
		updateProjectLevelPath(audio, 'Synth');
		expect(audio.path).toBe('Synth');
		expect(child.path).toBe('Synth/Voices');
		expect(child.blocks[0].projectPath).toBe('Synth/Voices');
		expect(child.viewport).toEqual({ centerColumn: 8, centerRow: 6 });
	});
});
