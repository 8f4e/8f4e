import type { EditorPluginContext } from '@8f4e/editor-core';
import type {
	CodeBlockLayoutsChangedEvent,
	EditorCodeBlock,
	EntryBounds,
	EventDispatcher,
} from '@8f4e/editor-state-types';
import { createFunctionId, createProjectModuleId } from '@8f4e/language-spec';
import type { FrameContext } from '@8f4e/web-ui';
import { deriveEndpoints, type WireEndpoints, type WireOutput } from './deriveEndpoints';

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
	outputsByByteAddress: ReadonlyMap<number, WireOutput>;
	outputsByCallableId: ReadonlyMap<string, WireOutput>;
	entryOutputsByCallableId: ReadonlyMap<string, EntryBounds>;
}

/** Track settled connection geometry for one renderer, independently of connector presentation. */
export function createWireConnections(
	store: EditorPluginContext['store'],
	events: EventDispatcher,
	entryWires: boolean
) {
	const state = store.getState();
	const endpointsByBlock = new WeakMap<EditorCodeBlock, WireEndpoints>();
	const outputsByByteAddress = new Map<number, WireOutput>();
	const outputsByCallableId = new Map<string, WireOutput>();
	const entryOutputsByCallableId = new Map<string, EntryBounds>();
	const geometry = { endpointsByBlock, outputsByByteAddress, outputsByCallableId, entryOutputsByCallableId };
	const refresh = ({ level, codeBlocks }: CodeBlockLayoutsChangedEvent) => {
		if (level !== state.project.activeLevel) return;
		if (state.viewport.vGrid <= 0 || state.viewport.hGrid <= 0) return;
		for (const block of codeBlocks) endpointsByBlock.set(block, deriveEndpoints(block, state));
		outputsByByteAddress.clear();
		outputsByCallableId.clear();
		for (const block of level.blocks) {
			for (const output of endpointsByBlock.get(block)?.outputs ?? []) {
				if ('callableId' in output) outputsByCallableId.set(output.callableId, output);
				else outputsByByteAddress.set(output.byteAddress, output);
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
	events.on('codeBlockLayoutsChanged', refresh);
	store.subscribe('compiler.result', refreshActiveLevel);
	if (entryWires) {
		refreshEntryOutputs();
		store.subscribe('project.entryBounds', refreshEntryOutputs);
	}
	return {
		/** Visit active connections, including offscreen endpoints, using current pointer values. */
		visit: (frame: FrameContext, visitor: WireConnectionVisitor) => visitConnections(frame, geometry, visitor),
		dispose: () => {
			events.off('codeBlockLayoutsChanged', refresh);
			store.unsubscribe('compiler.result', refreshActiveLevel);
			if (entryWires) store.unsubscribe('project.entryBounds', refreshEntryOutputs);
			outputsByByteAddress.clear();
			outputsByCallableId.clear();
			entryOutputsByCallableId.clear();
		},
	};
}

function visitConnections(
	{ state, blockPositions, memoryViews, viewport }: FrameContext,
	{ endpointsByBlock, outputsByByteAddress, outputsByCallableId, entryOutputsByCallableId }: WireGeometry,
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
			const output =
				input.source.kind === 'callable'
					? outputsByCallableId.get(input.source.callableId)
					: outputsByByteAddress.get(
							input.source.kind === 'reference' ? input.source.byteAddress : memory[input.source.allocationUnitAddress]
						);

			if (!output) {
				if (input.source.kind !== 'callable') continue;
				const entry = entryOutputsByCallableId.get(input.source.callableId);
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
				input.source.kind === 'callable'
			);
		}
	}
}
