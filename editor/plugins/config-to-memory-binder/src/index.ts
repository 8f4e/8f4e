import type { CodeError, EditorPlugin } from '@8f4e/editor-core';
import { isMemoryTarget, matchRuntimeDirectives, resolveConfigValue, walkProjectBlocks } from '@8f4e/editor-state';
import { getCodeBlockMemoryScope, type MemoryScope, resolveMemoryTarget } from '@8f4e/editor-state/memory';

interface Target {
	scope: MemoryScope;
	memoryId: string;
}

interface Binding {
	targetKey: string;
	encoded?: string;
	data?: Uint8Array;
}

interface Destination {
	byteAddress: number;
	allocatedByteLength: number;
}

function decodeBase64(value: string): Uint8Array | undefined {
	try {
		const decoded = atob(value);
		const bytes = new Uint8Array(decoded.length);
		for (let index = 0; index < bytes.length; index++) bytes[index] = decoded.charCodeAt(index);
		return bytes;
	} catch {
		return undefined;
	}
}

function targetKey({ scope, memoryId }: Target): string {
	return JSON.stringify([scope.kind, scope.kind === 'module' ? scope.moduleId : scope.groupPath, memoryId]);
}

/** Copy resolved binary config strings into declared runtime memory ranges. */
export function createConfigToMemoryBinderPlugin({
	getMemoryBytes,
}: {
	getMemoryBytes: () => Uint8Array | undefined;
}): EditorPlugin {
	return {
		id: 'config-to-memory-binder',
		setup: ({ store, events }) => {
			const state = store.getState();
			let waitingForProjectCompile = state.compiler.result.inputRevision !== state.compilerInputRevision;
			let bindings = new Map<string, Binding>();
			let targets = new Map<string, Target>();
			let resolvedLayout: ReturnType<typeof resolveMemoryLayout>;
			let appliedLayoutSignature: string | undefined;
			let sourceErrors: CodeError[] = [];
			let targetErrors: { targetKey: string; error: CodeError }[] = [];

			function resolveMemoryLayout() {
				const { memoryGeneration } = state.compiler.result;
				if (memoryGeneration === null) return;
				const destinations = new Map<string, Destination | undefined>();
				for (const [key, { scope, memoryId }] of targets) {
					destinations.set(key, resolveMemoryTarget(state, scope, memoryId)?.memory);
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
				const layout = (resolvedLayout ??= resolveMemoryLayout());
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
					resolvedLayout
				) {
					for (const { targetKey, error } of targetErrors) {
						if (!resolvedLayout.destinations.get(targetKey)) errors.push(error);
					}
				}
				if (JSON.stringify(state.codeErrors['config-to-memory-binder'] ?? []) !== JSON.stringify(errors)) {
					store.set('codeErrors.config-to-memory-binder', errors);
				}
			}

			function syncBindings() {
				const next = new Map<string, Binding>();
				const nextTargets = new Map<string, Target>();
				const changed: Binding[] = [];
				const decoded = new Map<string, Uint8Array | undefined>();
				sourceErrors = [];
				targetErrors = [];
				for (const binding of bindings.values()) {
					if (binding.encoded !== undefined) decoded.set(binding.encoded, binding.data);
				}
				for (const block of walkProjectBlocks(state.project.rootLevel)) {
					const groupPath = block.childLevel?.path ?? block.projectPath;
					const scope: MemoryScope =
						block.blockType === 'module' ? getCodeBlockMemoryScope(block) : { kind: 'project', groupPath };
					for (const directive of matchRuntimeDirectives(block.parsedDirectives, [{ name: 'bind' }])) {
						const [path, address] = directive.args;
						const error = (message: string): CodeError => ({
							codeBlockId: block.creationIndex,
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
						const value = resolveConfigValue(state, groupPath, path);
						const encoded = typeof value === 'string' ? value : undefined;
						if (encoded !== undefined && !decoded.has(encoded)) decoded.set(encoded, decodeBase64(encoded));
						const data = encoded === undefined ? undefined : decoded.get(encoded);
						if (value === undefined) sourceErrors.push(error(`@bind: unknown config path '${path}'.`));
						else if (encoded === undefined) sourceErrors.push(error(`@bind: config '${path}' must be a string.`));
						else if (!data) sourceErrors.push(error(`@bind: config '${path}' is not valid base64.`));
						else targetErrors.push({ targetKey: id, error: error(`@bind: memory target '${address}' not found.`) });
						if (next.has(key)) continue;
						const previous = bindings.get(key);
						const binding = previous && previous.encoded === encoded ? previous : { targetKey: id, encoded, data };
						next.set(key, binding);
						nextTargets.set(id, target);
						if (binding !== previous) changed.push(binding);
					}
				}
				if (nextTargets.size !== targets.size || [...nextTargets.keys()].some(key => !targets.has(key))) {
					targets = nextTargets;
					resolvedLayout = undefined;
				}
				bindings = next;
				syncMemory(changed);
				publishErrors();
			}

			function onProjectWillReplace() {
				waitingForProjectCompile = true;
				resolvedLayout = undefined;
				appliedLayoutSignature = undefined;
			}

			function onCompilerResult() {
				waitingForProjectCompile = false;
				resolvedLayout = undefined;
				syncMemory();
				publishErrors();
			}

			events.on('projectWillReplace', onProjectWillReplace);
			store.subscribe('projectChange', syncBindings);
			store.subscribe('editorConfig', syncBindings);
			store.subscribe('editorConfigByGroupPath', syncBindings);
			store.subscribe('compiler.result', onCompilerResult);
			syncBindings();
			return () => {
				events.off('projectWillReplace', onProjectWillReplace);
				store.unsubscribe('projectChange', syncBindings);
				store.unsubscribe('editorConfig', syncBindings);
				store.unsubscribe('editorConfigByGroupPath', syncBindings);
				store.unsubscribe('compiler.result', onCompilerResult);
				bindings.clear();
				targets.clear();
				resolvedLayout = undefined;
				if (state.codeErrors['config-to-memory-binder'] !== undefined) {
					const errors = { ...state.codeErrors };
					delete errors['config-to-memory-binder'];
					store.set('codeErrors', errors);
				}
			};
		},
	};
}
