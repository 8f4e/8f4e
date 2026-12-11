import type { EditorPluginContext } from '@8f4e/editor-core';
import type { CodeBlockLayoutsChangedEvent, EditorCodeBlock, EventDispatcher, State } from '@8f4e/editor-state-types';
import type { FrameBlockPositions } from '@8f4e/web-ui';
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
}

/** Track settled connection geometry for one renderer, independently of connector presentation. */
export function createWireConnections(store: EditorPluginContext['store'], events: EventDispatcher) {
	const state = store.getState();
	const endpointsByBlock = new WeakMap<EditorCodeBlock, WireEndpoints>();
	const outputsByByteAddress = new Map<number, WireOutput>();
	const outputsByCallableId = new Map<string, WireOutput>();
	const geometry = { endpointsByBlock, outputsByByteAddress, outputsByCallableId };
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
	refreshActiveLevel();
	events.on('codeBlockLayoutsChanged', refresh);
	store.subscribe('compiler.result', refreshActiveLevel);
	return {
		/** Visit active connections, including offscreen endpoints, using current pointer values. */
		visit: (blockPositions: FrameBlockPositions, memory: Int32Array, visitor: WireConnectionVisitor) =>
			visitConnections(state, blockPositions, memory, geometry, visitor),
		dispose: () => {
			events.off('codeBlockLayoutsChanged', refresh);
			store.unsubscribe('compiler.result', refreshActiveLevel);
			outputsByByteAddress.clear();
			outputsByCallableId.clear();
		},
	};
}

export function visitConnections(
	state: State,
	blockPositions: FrameBlockPositions,
	memory: Int32Array,
	{ endpointsByBlock, outputsByByteAddress, outputsByCallableId }: WireGeometry,
	visit: WireConnectionVisitor
): void {
	const selectedBlock = state.project.activeLevel.selectedBlock;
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
