import type { CodeError, EditorPlugin } from '@8f4e/editor-core';
import {
	createCodeErrorContribution,
	getDirectiveGroupPath,
	isMemoryTarget,
	matchRuntimeDirectives,
	resolveConfigSource,
	walkProjectBlocks,
} from '@8f4e/editor-state';
import { getCodeBlockMemoryScope, type MemoryScope, resolveMemoryTarget } from '@8f4e/editor-state/memory';

interface Target {
	scope: MemoryScope;
	memoryId: string;
}

interface Binding extends Target {
	targetKey: string;
	data?: Uint8Array;
}

interface Destination {
	byteAddress: number;
	allocatedByteLength: number;
}

function targetKey({ scope, memoryId }: Target): string {
	return JSON.stringify([scope.kind, scope.kind === 'module' ? scope.moduleId : scope.groupPath, memoryId]);
}

/** Copy resolved binary config values into declared runtime memory ranges. */
export function createConfigToMemoryBinderPlugin({
	getMemoryBytes,
}: {
	getMemoryBytes: () => Uint8Array | undefined;
}): EditorPlugin {
	return {
		id: 'config-to-memory-binder',
		setup: ({ store, events }) => {
			const state = store.getState();
			const diagnostics = createCodeErrorContribution(store, 'config-to-memory-binder');
			let waitingForProjectCompile = state.compiler.result.inputRevision !== state.compilerInputRevision;
			let bindings = new Map<string, Binding>();
			let appliedLayoutSignature: string | undefined;
			let sourceErrors: CodeError[] = [];
			let targetErrors: { target: Target; error: CodeError }[] = [];

			function resolveMemoryLayout() {
				const { memoryGeneration } = state.compiler.result;
				if (memoryGeneration === null) return;
				const destinations = new Map<string, Destination | undefined>();
				for (const { targetKey, scope, memoryId } of bindings.values()) {
					destinations.set(targetKey, resolveMemoryTarget(state, scope, memoryId)?.memory);
				}
				const signature = JSON.stringify([
					memoryGeneration,
					[...destinations.keys()].sort().map(key => {
						const destination = destinations.get(key);
						return [key, destination?.byteAddress, destination?.allocatedByteLength];
					}),
				]);
				return { destinations, signature };
			}

			function syncMemory(changed?: readonly Binding[]) {
				if (waitingForProjectCompile) return;
				const layout = resolveMemoryLayout();
				if (!layout) {
					appliedLayoutSignature = undefined;
					return;
				}
				const reloadAll = changed === undefined || appliedLayoutSignature === undefined;
				if (reloadAll && appliedLayoutSignature === layout.signature) return;
				const copies = (reloadAll ? [...bindings.values()] : changed).filter(binding => binding.data !== undefined);
				if (copies.length) {
					const bytes = getMemoryBytes();
					if (!bytes) {
						appliedLayoutSignature = undefined;
						return;
					}
					for (const { targetKey, data } of copies) {
						const destination = layout.destinations.get(targetKey);
						if (!destination) continue;
						const { byteAddress, allocatedByteLength } = destination;
						const length = Math.min(data!.byteLength, allocatedByteLength);
						if (byteAddress + length <= bytes.byteLength) bytes.set(data!.subarray(0, length), byteAddress);
					}
				}
				appliedLayoutSignature = layout.signature;
			}

			function publishErrors() {
				const errors = [...sourceErrors];
				if (
					!waitingForProjectCompile &&
					state.compiler.result.inputRevision === state.compilerInputRevision &&
					state.compiler.result.memoryGeneration !== null
				) {
					for (const { target, error } of targetErrors) {
						if (!resolveMemoryTarget(state, target.scope, target.memoryId)) errors.push(error);
					}
				}
				diagnostics.update(errors);
			}

			function syncBindings() {
				const next = new Map<string, Binding>();
				const changed: Binding[] = [];
				sourceErrors = [];
				targetErrors = [];
				for (const block of walkProjectBlocks(state.project.rootLevel)) {
					const groupPath = getDirectiveGroupPath(block);
					const scope = getCodeBlockMemoryScope(block);
					for (const directive of matchRuntimeDirectives(block.parsedDirectives, [{ name: 'bind' }])) {
						const [path, address] = directive.args;
						const error = (message: string): CodeError => ({
							codeBlockId: block.creationIndex,
							projectPath: block.projectPath,
							lineNumber: directive.sourceLineIndex,
							message,
						});
						if (directive.args.length !== 2 || !isMemoryTarget(address)) {
							sourceErrors.push(error('@bind requires a config path and a memory address.'));
							continue;
						}
						const memoryId = address.startsWith('&') ? address.slice(1) : address;
						const target = { scope, memoryId };
						const id = targetKey(target);
						const key = JSON.stringify([id, groupPath, path]);
						const source = resolveConfigSource(state, groupPath, path);
						const value = source?.value;
						const data = value instanceof Uint8Array ? value : undefined;
						if (data) targetErrors.push({ target, error: error(`@bind: memory target '${address}' not found.`) });
						else if (!source?.pending) {
							sourceErrors.push(
								error(
									value === undefined
										? `@bind: unknown config path '${path}'.`
										: `@bind: config '${path}' must be binary data.`
								)
							);
						}
						if (next.has(key)) continue;
						const previous = bindings.get(key);
						const binding = { ...target, targetKey: id, data };
						next.set(key, binding);
						if (!previous || previous.data !== data) changed.push(binding);
					}
				}
				bindings = next;
				syncMemory(changed);
				publishErrors();
			}

			function onProjectWillReplace() {
				waitingForProjectCompile = true;
				appliedLayoutSignature = undefined;
			}

			function onCompilerResult() {
				waitingForProjectCompile = false;
				syncMemory();
				publishErrors();
			}

			events.on('projectWillReplace', onProjectWillReplace);
			events.on('projectDirectivesChanged', syncBindings);
			store.subscribe('compilerInputRevision', publishErrors);
			store.subscribe('compiler.result', onCompilerResult);
			syncBindings();
			return () => {
				events.off('projectWillReplace', onProjectWillReplace);
				events.off('projectDirectivesChanged', syncBindings);
				store.unsubscribe('compilerInputRevision', publishErrors);
				store.unsubscribe('compiler.result', onCompilerResult);
				bindings.clear();
				diagnostics.dispose();
			};
		},
	};
}
