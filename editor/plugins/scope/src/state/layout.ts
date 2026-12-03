import {
	getCodeBlockMemoryScope,
	prepareAddressedRead,
	prepareMemoryAccess,
	prepareNumericRead,
} from '@8f4e/editor-state/memory';
import type { CodeBlockLayoutContext, EditorCodeBlock, EditorLayoutRegistry, State } from '@8f4e/editor-state-types';
import type { ScopeDirectiveReader } from '../helpers/data';
import type { Scope } from '../types';
import { createScopeHistory, resizeScopeHistory } from './history';

const HEIGHT_IN_ROWS = 8;

export function registerScopePreparation(
	layout: EditorLayoutRegistry,
	scopesByBlock: WeakMap<EditorCodeBlock, Scope[]>,
	readScopeDirectives: ScopeDirectiveReader
) {
	const contribution = layout.createContribution();
	const prepare = ({ codeBlock, state }: CodeBlockLayoutContext, reason: 'layout' | 'data') => {
		const items = readScopeDirectives(codeBlock.parsedDirectives).scopes;
		if (!items.length) {
			scopesByBlock.delete(codeBlock);
			if (reason === 'layout') contribution.remove(codeBlock);
			return;
		}
		if (reason === 'layout') {
			contribution.update(codeBlock, {
				verticalSpaceAfterSourceLine: items.map(data => ({
					sourceLineIndex: data.lineNumber,
					heightInRows: HEIGHT_IN_ROWS,
				})),
			});
		}
		const previous = [...(scopesByBlock.get(codeBlock) ?? [])];
		const scopes: Scope[] = [];
		const memoryScope = getCodeBlockMemoryScope(codeBlock);
		const { hGrid, vGrid } = state.viewport;
		const x = (codeBlock.lineNumberColumnWidth + 2) * vGrid;
		const width = Math.max(1, Math.floor(codeBlock.width - x - vGrid));
		for (const [index, data] of items.entries()) {
			const gap = contribution.getGap(codeBlock, index);
			if (!gap) continue;
			const access = prepareMemoryAccess(state, memoryScope, data.memoryId);
			const read = access && (prepareAddressedRead(access) ?? prepareNumericRead(access));
			if (!read) continue;

			const key = JSON.stringify([data.memoryId, data.sampleRate, read.address, read.spec.valueType]);
			const geometry = {
				key,
				x,
				y: gap.startGridRow * hGrid,
				width,
				height: hGrid * gap.heightInRows,
				minValue: data.minValueOverride ?? read.spec.minValue,
				maxValue: data.maxValueOverride ?? read.spec.maxValue,
				sampleRate: data.sampleRate,
				read,
			};
			const previousIndex = previous.findIndex(scope => scope.key === key);
			if (previousIndex === -1) {
				scopes.push({ ...geometry, history: createScopeHistory(width) });
			} else {
				const [scope] = previous.splice(previousIndex, 1);
				Object.assign(scope, geometry);
				scope.history = resizeScopeHistory(scope.history, width);
				scopes.push(scope);
			}
		}
		if (scopes.length) scopesByBlock.set(codeBlock, scopes);
		else scopesByBlock.delete(codeBlock);
	};
	const unsubscribe = layout.subscribe(context => prepare(context, 'layout'));
	return {
		refresh: (state: State) => {
			if (state.viewport.vGrid <= 0 || state.viewport.hGrid <= 0) return;
			for (const codeBlock of state.project.activeLevel.blocks) prepare({ codeBlock, state }, 'data');
		},
		dispose: () => {
			unsubscribe();
			contribution.dispose();
		},
	};
}
