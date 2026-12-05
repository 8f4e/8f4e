import {
	getCodeBlockMemoryScope,
	prepareAddressedRead,
	prepareMemoryAccess,
	prepareNumericRead,
} from '@8f4e/editor-state/memory';
import type { CodeBlockLayoutContext, EditorCodeBlock, EditorLayoutRegistry, State } from '@8f4e/editor-state-types';
import { readScopeDirectives } from '../helpers/data';
import type { Scope, ScopeHistory } from '../types';
import { createScopeHistory, resizeScopeHistory } from './history';

const HEIGHT_IN_ROWS = 8;

/** What survives folding: the directive occurrence, the binding it belongs to, and its samples. */
interface RetainedScope {
	/** Source line plus the directive's index on that line; stable while the directive stays put. */
	occurrence: string;
	/** Configuration and memory binding the history was sampled with. */
	key: string;
	history: ScopeHistory;
}

export function registerScopePreparation(
	layout: EditorLayoutRegistry,
	visibleScopesByBlock: WeakMap<EditorCodeBlock, Scope[]>
) {
	const contribution = layout.createContribution();
	const retainedScopesByBlock = new WeakMap<EditorCodeBlock, RetainedScope[]>();
	const request = ({ codeBlock }: CodeBlockLayoutContext) => {
		const items = readScopeDirectives(codeBlock.parsedDirectives).scopes;
		contribution.update(codeBlock, {
			gaps: items.map(data => ({ sourceLineIndex: data.lineNumber, heightInRows: HEIGHT_IN_ROWS })),
		});
	};
	const prepare = ({ codeBlock, state }: CodeBlockLayoutContext) => {
		const items = readScopeDirectives(codeBlock.parsedDirectives).scopes;
		if (!items.length) {
			visibleScopesByBlock.delete(codeBlock);
			retainedScopesByBlock.delete(codeBlock);
			return;
		}
		const previous = [...(retainedScopesByBlock.get(codeBlock) ?? [])];
		const visible: Scope[] = [];
		const retained: RetainedScope[] = [];
		const occurrencesByLine = new Map<number, number>();
		const memoryScope = getCodeBlockMemoryScope(codeBlock);
		const { hGrid, vGrid } = state.viewport;
		const x = (codeBlock.lineNumberColumnWidth + 2) * vGrid;
		const width = Math.max(1, Math.floor(codeBlock.width - x - vGrid));
		for (const [index, data] of items.entries()) {
			const occurrenceIndex = occurrencesByLine.get(data.lineNumber) ?? 0;
			occurrencesByLine.set(data.lineNumber, occurrenceIndex + 1);
			const occurrence = `${data.lineNumber}:${occurrenceIndex}`;
			const gap = contribution.getGap(codeBlock, index);
			const access = prepareMemoryAccess(state, memoryScope, data.memoryId);
			const read = access && (prepareAddressedRead(access) ?? prepareNumericRead(access));
			if (!read) continue;

			const key = JSON.stringify([data.memoryId, data.sampleRate, read.address, read.spec.valueType]);
			// Match the directive occurrence first, then check what it is bound to. Matching on the
			// configuration alone would hand a directive that just changed its range or rate the
			// history of a different, unchanged directive that now has the same key.
			const previousIndex = previous.findIndex(entry => entry.occurrence === occurrence);
			const prior = previousIndex === -1 ? undefined : previous.splice(previousIndex, 1)[0];
			const history = prior?.key === key ? prior.history : undefined;
			if (!gap) {
				if (history) retained.push({ occurrence, key, history });
				continue;
			}

			const scope: Scope = {
				key,
				x,
				y: gap.startGridRow * hGrid,
				width,
				height: hGrid * gap.heightInRows,
				minValue: data.minValueOverride ?? read.spec.minValue,
				maxValue: data.maxValueOverride ?? read.spec.maxValue,
				sampleRate: data.sampleRate,
				read,
				history: history ? resizeScopeHistory(history, width) : createScopeHistory(width),
			};
			visible.push(scope);
			retained.push({ occurrence, key, history: scope.history });
		}
		if (visible.length) visibleScopesByBlock.set(codeBlock, visible);
		else visibleScopesByBlock.delete(codeBlock);
		if (retained.length) retainedScopesByBlock.set(codeBlock, retained);
		else retainedScopesByBlock.delete(codeBlock);
	};
	const unsubscribe = layout.subscribe({ request, settled: prepare });
	return {
		refresh: (state: State) => {
			if (state.viewport.vGrid <= 0 || state.viewport.hGrid <= 0) return;
			for (const codeBlock of state.project.activeLevel.blocks) prepare({ codeBlock, state });
		},
		dispose: () => {
			unsubscribe();
			contribution.dispose();
		},
	};
}
