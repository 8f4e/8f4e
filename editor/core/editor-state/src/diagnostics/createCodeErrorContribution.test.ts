import type { CodeError } from '@8f4e/editor-state-types';
import createStateManager from '@8f4e/state-manager';
import { expect, it, onTestFinished, vi } from 'vitest';
import { createMockState } from '../__tests__/helpers/mockEditorState';
import { createCodeErrorContribution } from './createCodeErrorContribution';

it('publishes the first list, then only notifies when ordered diagnostics change', () => {
	const state = createMockState();
	const store = createStateManager(state);
	onTestFinished(store.dispose);
	const diagnostics = createCodeErrorContribution(store, 'owner');
	const changed = vi.fn();
	store.subscribe('codeErrors', changed);
	diagnostics.update([]);
	diagnostics.update([]);
	expect(changed).toHaveBeenCalledOnce();
	const first: CodeError[] = [{ codeBlockId: 2, lineNumber: 1, message: 'A' }, { message: 'B' }];
	diagnostics.update(first);
	diagnostics.update([
		{ message: 'A', lineNumber: 1, codeBlockId: 2 },
		{ message: 'B', lineNumber: undefined },
	]);
	expect(state.codeErrors.owner).toBe(first);
	expect(changed).toHaveBeenCalledTimes(2);
	const updates: CodeError[][] = [
		[{ ...first[0], message: 'C' }, first[1]],
		[{ ...first[0], message: 'C', lineNumber: 3 }, first[1]],
		[{ ...first[0], message: 'C', lineNumber: 3, codeBlockId: 4 }, first[1]],
		[{ ...first[0], message: 'C', lineNumber: 3, codeBlockId: 4, projectPath: 'audio' }, first[1]],
		[first[1], { ...first[0], message: 'C', lineNumber: 3, codeBlockId: 4 }],
		[first[1]],
		[],
	];
	for (const errors of updates) {
		diagnostics.update(errors);
		expect(state.codeErrors.owner).toBe(errors);
	}
	expect(changed).toHaveBeenCalledTimes(2 + updates.length);
});

it('disposes only the owning contribution and does not republish a missing entry', () => {
	const state = createMockState();
	const store = createStateManager(state);
	onTestFinished(store.dispose);
	const first = createCodeErrorContribution(store, 'first');
	const second = createCodeErrorContribution(store, 'second');
	const retained = [{ message: 'Retained' }];
	first.update([{ message: 'Removed' }]);
	second.update(retained);
	const changed = vi.fn();
	store.subscribe('codeErrors', changed);
	first.dispose();
	first.dispose();
	expect(state.codeErrors).toEqual({ second: retained });
	expect(state.codeErrors.second).toBe(retained);
	expect(changed).toHaveBeenCalledOnce();
	second.dispose();
	expect(state.codeErrors).toEqual({});
	expect(changed).toHaveBeenCalledTimes(2);
});
