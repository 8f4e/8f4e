import { compileCurrentProject } from '@8f4e/editor-plugin-testing/compile';
import type { EditorCodeBlock } from '@8f4e/editor-state-types';
import { expect, it } from 'vitest';
import { setup } from '../__tests__/setup';
import type { Scope } from '../types';
import { writeScopeSample } from './history';
import { registerScopePreparation } from './layout';

it('retains no scope layout data for blocks without scopes, including after removing the last directive', async () => {
	const source = ['module audio', 'float level 0', 'moduleEnd'];
	const test = await setup(source, { installed: false });
	const scopesByBlock = new WeakMap<EditorCodeBlock, Scope[]>();
	const preparation = registerScopePreparation(test.store.layout, scopesByBlock);

	try {
		expect(scopesByBlock.has(test.block)).toBe(false);
		expect(test.block.gaps.length).toBe(0);

		test.update(['module audio', 'float level 0', '; @scope level 30', 'moduleEnd']);
		test.acceptCompilation(await compileCurrentProject(test.state));
		preparation.refresh(test.state);
		expect(scopesByBlock.get(test.block)).toHaveLength(1);
		expect(test.block.gaps.find(gap => gap.displayRow === 2)?.heightInRows).toBe(8);

		test.update(source);
		expect(scopesByBlock.has(test.block)).toBe(false);
		expect(test.block.gaps.length).toBe(0);
	} finally {
		preparation.dispose();
	}
});

it('keeps the history of a folded scope while its directive stays on the same line', async () => {
	const source = ['module audio', 'float level 0', '; @hide', '; @scope level 10 -1 1', 'moduleEnd'];
	const test = await setup(source, { installed: false });
	const scopesByBlock = new WeakMap<EditorCodeBlock, Scope[]>();
	const preparation = registerScopePreparation(test.store.layout, scopesByBlock);

	try {
		test.store.set('project.activeLevel.selectedBlock', test.block);
		preparation.refresh(test.state);
		const [scope] = scopesByBlock.get(test.block)!;
		writeScopeSample(scope.history, 1);
		writeScopeSample(scope.history, 2);

		test.store.set('project.activeLevel.selectedBlock', undefined);
		preparation.refresh(test.state);
		expect(scopesByBlock.has(test.block)).toBe(false);

		test.store.set('project.activeLevel.selectedBlock', test.block);
		preparation.refresh(test.state);
		expect(scopesByBlock.get(test.block)![0].history.count).toBe(2);
	} finally {
		preparation.dispose();
	}
});

it('starts a fresh history when a directive changes to match another directive it was folded beside', async () => {
	const source = [
		'module audio',
		'float level 0',
		'; @hide',
		'; @scope level 10 -1 1',
		'; @scope level 20 -2 2',
		'moduleEnd',
	];
	const test = await setup(source, { installed: false });
	const scopesByBlock = new WeakMap<EditorCodeBlock, Scope[]>();
	const preparation = registerScopePreparation(test.store.layout, scopesByBlock);

	try {
		test.store.set('project.activeLevel.selectedBlock', test.block);
		preparation.refresh(test.state);
		const [first, second] = scopesByBlock.get(test.block)!;
		writeScopeSample(first.history, 1);
		writeScopeSample(first.history, 2);
		writeScopeSample(second.history, 3);
		writeScopeSample(second.history, 4);

		// Fold both scopes, then make the first directive match the second one's rate.
		test.store.set('project.activeLevel.selectedBlock', undefined);
		preparation.refresh(test.state);
		test.update([
			'module audio',
			'float level 0',
			'; @hide',
			'; @scope level 20 -2 2',
			'; @scope level 20 -2 2',
			'moduleEnd',
		]);
		test.acceptCompilation(await compileCurrentProject(test.state));
		preparation.refresh(test.state);
		test.store.set('project.activeLevel.selectedBlock', test.block);
		preparation.refresh(test.state);

		const [edited, unchanged] = scopesByBlock.get(test.block)!;
		expect(edited.history.count).toBe(0);
		expect(unchanged.history.count).toBe(2);
	} finally {
		preparation.dispose();
	}
});
