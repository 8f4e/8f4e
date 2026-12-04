import type {
	EditorCodeBlock,
	EditorConfigProvider,
	EditorConfigSchemaContributionRegistry,
	EditorMode,
	ProjectLevel,
	State,
} from '@8f4e/editor-state-types';
import type { StateManager } from '@8f4e/state-manager';
import { createCodeErrorContribution } from '../../diagnostics/createCodeErrorContribution';
import { createEditorConfigResolver } from '../../editor-config/resolveConfigEntries';
import compareCodeBlocksByPosition from '../../project/blocks/compareCodeBlocksByPosition';
import { isGeneratedEnvironmentBlock } from '../../project/generatedEnvironment';
import { getDirectiveGroupPath } from '../../project/tree';
import deepEqual from '../../utils/deepEqual';
import {
	type BlockRuntimeDirectiveContribution,
	collectBlockRuntimeDirectives,
	mergeProjectRuntimeDirectives,
} from './collectProjectRuntimeDirectives';

function collectDirectiveBlocks(level: ProjectLevel): EditorCodeBlock[] {
	return level.blocks
		.filter(block => !isGeneratedEnvironmentBlock(block))
		.sort(compareCodeBlocksByPosition)
		.flatMap(block => (block.childLevel ? [block, ...collectDirectiveBlocks(block.childLevel)] : [block]));
}

function readBlockInputs(block: EditorCodeBlock) {
	const { gridX, gridY, parsedDirectives, projectPath, name, blockType, readOnly } = block;
	return {
		gridX,
		gridY,
		parsedDirectives,
		projectPath,
		name,
		blockType,
		readOnly,
		groupPath: getDirectiveGroupPath(block),
	};
}

interface CachedDirectiveBlock {
	block: EditorCodeBlock;
	inputs: ReturnType<typeof readBlockInputs>;
	contribution: BlockRuntimeDirectiveContribution;
}

/** Retain authored block contributions and resolve the aggregate only when their inputs change. */
export default function createProjectDirectiveResolver(store: Pick<StateManager<State>, 'getState' | 'set'>) {
	const state = store.getState();
	const resolveEditorConfigEntries = createEditorConfigResolver();
	const diagnostics = createCodeErrorContribution(store, 'runtime-directives');
	let ordered: CachedDirectiveBlock[] = [];
	let byBlock = new Map<EditorCodeBlock, CachedDirectiveBlock>();
	const dirtyBlocks = new Set<EditorCodeBlock>();
	let rebuildPending = true;
	let initialMode: EditorMode | undefined;

	function invalidateProject() {
		rebuildPending = true;
		dirtyBlocks.clear();
	}

	function invalidateBlocks(blocks: readonly EditorCodeBlock[]) {
		for (const block of blocks) dirtyBlocks.add(block);
	}

	/**
	 * Resolve after source metadata has been refreshed. Structural changes, spatial moves and external provider/schema
	 * refreshes rebuild the canonical authored order; ordinary edits update only their block contributions.
	 */
	function resolve(
		schemas: EditorConfigSchemaContributionRegistry,
		providers: ReadonlyMap<string, EditorConfigProvider>
	): { initialMode: EditorMode | undefined; configChanged: boolean } {
		const dirty = [...dirtyBlocks];
		const rebuild =
			rebuildPending ||
			dirty.some(block => {
				const { gridX, gridY } = byBlock.get(block)!.inputs;
				return gridX !== block.gridX || gridY !== block.gridY;
			});
		// Consume invalidation before collecting: synchronous subscribers may request another resolution.
		rebuildPending = false;
		dirtyBlocks.clear();
		let changed = rebuild;
		if (rebuild) {
			ordered = collectDirectiveBlocks(state.project.rootLevel).map(block => {
				const inputs = readBlockInputs(block);
				return {
					block,
					inputs,
					contribution: collectBlockRuntimeDirectives({ block, groupPath: inputs.groupPath }, providers),
				};
			});
			byBlock = new Map(ordered.map(record => [record.block, record]));
		} else {
			for (const block of dirty) {
				const cached = byBlock.get(block)!;
				const inputs = readBlockInputs(block);
				if (deepEqual(cached.inputs, inputs)) continue;
				cached.inputs = inputs;
				const contribution = collectBlockRuntimeDirectives({ block, groupPath: inputs.groupPath }, providers);
				if (!deepEqual(cached.contribution, contribution)) {
					cached.contribution = contribution;
					changed = true;
				}
			}
		}
		if (!changed) return { initialMode, configChanged: false };

		const merged = mergeProjectRuntimeDirectives(ordered.map(record => record.contribution));
		initialMode = merged.initialMode;
		const {
			config: nextEditorConfig,
			configByGroupPath,
			sources,
			errors: configErrors,
		} = resolveEditorConfigEntries(merged.configEntries, schemas);
		const nextErrors = [...merged.errors, ...configErrors];

		let configChanged = false;
		if (!deepEqual(nextEditorConfig, state.editorConfig)) {
			store.set('editorConfig', nextEditorConfig);
			configChanged = true;
		}
		if (!deepEqual(configByGroupPath, state.editorConfigByGroupPath)) {
			store.set('editorConfigByGroupPath', configByGroupPath);
			configChanged = true;
		}
		if (!deepEqual(sources, state.editorConfigSources)) {
			store.set('editorConfigSources', sources);
			configChanged = true;
		}

		diagnostics.update(nextErrors);
		return { initialMode, configChanged };
	}

	return { invalidateProject, invalidateBlocks, resolve };
}
