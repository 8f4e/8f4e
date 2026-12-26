import type { EditorPluginContext } from '@8f4e/editor-core';
import type {
	CodeBlockLayoutsChangedEvent,
	EditorCodeBlock,
	EntryBounds,
	EventDispatcher,
} from '@8f4e/editor-state-types';
import { createFunctionId, createProjectModuleId, type PlannedMemoryDeclaration } from '@8f4e/language-spec';
import type { FrameContext } from '@8f4e/web-ui';
import { deriveEndpoints, type MemoryWireOutput, type WireEndpoints, type WireOutput } from './deriveEndpoints';

/** Receives viewport-relative endpoints, selection highlighting and whether the connection is callable. */
export type WireConnectionVisitor = (
	inputX: number,
	inputY: number,
	outputX: number,
	outputY: number,
	highlighted: boolean,
	callable: boolean
) => void;

interface WireGeometry {
	endpointsByBlock: WeakMap<EditorCodeBlock, WireEndpoints>;
	outputsByByteAddress: ReadonlyMap<number, MemoryWireOutput>;
	outputsByDeclaration: ReadonlyMap<PlannedMemoryDeclaration, MemoryWireOutput>;
	outputsByExposureId: ReadonlyMap<string, MemoryWireOutput>;
	outputsByCallableId: ReadonlyMap<string, WireOutput>;
	entryOutputsByCallableId: ReadonlyMap<string, EntryBounds>;
}

/** Track settled connection geometry for one renderer, independently of connector presentation. */
export function createWireConnections(store: EditorPluginContext['store'], events: EventDispatcher) {
	const state = store.getState();
	const endpointsByBlock = new WeakMap<EditorCodeBlock, WireEndpoints>();
	const outputsByByteAddress = new Map<number, MemoryWireOutput>();
	const outputsByDeclaration = new Map<PlannedMemoryDeclaration, MemoryWireOutput>();
	const outputsByExposureId = new Map<string, MemoryWireOutput>();
	const outputsByCallableId = new Map<string, WireOutput>();
	const entryOutputsByCallableId = new Map<string, EntryBounds>();
	const geometry = {
		endpointsByBlock,
		outputsByByteAddress,
		outputsByDeclaration,
		outputsByExposureId,
		outputsByCallableId,
		entryOutputsByCallableId,
	};
	const refresh = ({ level, codeBlocks }: CodeBlockLayoutsChangedEvent) => {
		if (level !== state.project.activeLevel) return;
		if (state.viewport.vGrid <= 0 || state.viewport.hGrid <= 0) return;
		for (const block of codeBlocks) endpointsByBlock.set(block, deriveEndpoints(block, state));
		outputsByByteAddress.clear();
		outputsByDeclaration.clear();
		outputsByExposureId.clear();
		outputsByCallableId.clear();
		for (const block of level.blocks) {
			for (const output of endpointsByBlock.get(block)?.outputs ?? []) {
				if ('callableId' in output) outputsByCallableId.set(output.callableId, output);
				else {
					outputsByByteAddress.set(output.memory.byteAddress, output);
					outputsByDeclaration.set(output.memory, output);
					if (output.exposureId) outputsByExposureId.set(output.exposureId, output);
				}
			}
		}
	};
	const refreshActiveLevel = () => {
		const level = state.project.activeLevel;
		refresh({ level, codeBlocks: level.blocks });
	};
	const refreshEntryOutputs = () => {
		entryOutputsByCallableId.clear();
		const { activeLevel, entryBounds } = state.project;
		for (const entry of entryBounds) {
			const name = createProjectModuleId(activeLevel.path, entry.entryName);
			entryOutputsByCallableId.set(createFunctionId(name, []), entry);
		}
	};
	refreshActiveLevel();
	refreshEntryOutputs();
	events.on('codeBlockLayoutsChanged', refresh);
	store.subscribe('compiler.result', refreshActiveLevel);
	store.subscribe('project.entryBounds', refreshEntryOutputs);
	return {
		/** Visit active connections, including offscreen endpoints, using current pointer values. */
		visit: (frame: FrameContext, visitor: WireConnectionVisitor) => visitConnections(frame, geometry, visitor),
		dispose: () => {
			events.off('codeBlockLayoutsChanged', refresh);
			store.unsubscribe('compiler.result', refreshActiveLevel);
			store.unsubscribe('project.entryBounds', refreshEntryOutputs);
			outputsByByteAddress.clear();
			outputsByDeclaration.clear();
			outputsByExposureId.clear();
			outputsByCallableId.clear();
			entryOutputsByCallableId.clear();
		},
	};
}

function visitConnections(
	{ state, blockPositions, memoryViews, viewport }: FrameContext,
	{
		endpointsByBlock,
		outputsByByteAddress,
		outputsByDeclaration,
		outputsByExposureId,
		outputsByCallableId,
		entryOutputsByCallableId,
	}: WireGeometry,
	visit: WireConnectionVisitor
): void {
	const selectedBlock = state.project.activeLevel.selectedBlock;
	const memory = memoryViews.int32;
	for (const { codeBlock, x, y } of blockPositions.ordered) {
		if (!codeBlock.name) {
			continue;
		}

		const isInputSelected = codeBlock === selectedBlock;
		for (const input of endpointsByBlock.get(codeBlock)?.inputs ?? []) {
			const { source } = input;
			const output =
				source.kind === 'callable'
					? outputsByCallableId.get(source.callableId)
					: source.kind === 'reference'
						? source.exposureId
							? outputsByExposureId.get(source.exposureId)
							: outputsByDeclaration.get(source.memory)
						: outputsByByteAddress.get(memory[source.allocationUnitAddress]);

			if (!output) {
				if (source.kind !== 'callable') continue;
				const entry = entryOutputsByCallableId.get(source.callableId);
				if (!entry) continue;

				// The title connector is three cells wide and inset one cell from the outline's left edge.
				visit(
					x + input.x,
					y + input.y,
					entry.x + Math.round(viewport.vGrid * 2.5) - viewport.x,
					entry.y + Math.round(viewport.hGrid / 2) - viewport.y,
					isInputSelected || selectedBlock?.entry === entry.entryName,
					true
				);
				continue;
			}
			const renderedOutput = blockPositions.byCodeBlock.get(output.codeBlock);
			if (!renderedOutput) continue;

			const highlighted = isInputSelected || output.codeBlock === selectedBlock;
			visit(
				x + input.x,
				y + input.y,
				renderedOutput.x + output.x,
				renderedOutput.y + output.y,
				highlighted,
				source.kind === 'callable'
			);
		}
	}
}
