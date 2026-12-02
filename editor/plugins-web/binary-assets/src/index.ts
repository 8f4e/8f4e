import type { EditorPlugin, LoadingIndicatorHandle } from '@8f4e/editor-core';
import { resolveMemoryTarget } from '@8f4e/editor-state/memory';
import { binaryAssetsEditorConfigSchemaContribution, resolveBinaryAssetLoadRequests } from './config';
import fetchBinaryAsset from './fetchBinaryAsset';

type BinaryAssetSource = Awaited<ReturnType<typeof fetchBinaryAsset>>;

type BinaryAsset = {
	id: string;
	url: string;
	source?: BinaryAssetSource;
	memoryIds: string[];
	downloadLoading?: LoadingIndicatorHandle;
};

type AssetMemoryCopy = Pick<BinaryAsset, 'source' | 'memoryIds'>;

type MemoryDestination = { byteAddress: number; allocatedByteLength: number };

function copyAssetsToMemory(
	bytes: Uint8Array,
	destinations: ReadonlyMap<string, MemoryDestination | undefined>,
	copies: readonly AssetMemoryCopy[]
) {
	for (const { source, memoryIds } of copies) {
		if (!source) continue;
		for (const memoryId of memoryIds) {
			const memory = destinations.get(memoryId);
			if (!memory) continue;
			const { byteAddress, allocatedByteLength } = memory;
			const length = Math.min(source.data.byteLength, allocatedByteLength);
			if (byteAddress + length > bytes.byteLength) continue;
			bytes.set(new Uint8Array(source.data, 0, length), byteAddress);
		}
	}
}

export function createBinaryAssetsPlugin({
	getMemoryBytes,
}: {
	getMemoryBytes: () => Uint8Array | undefined;
}): EditorPlugin {
	return {
		id: 'binary-assets',
		setup: ({ store, loading, events }) => {
			const state = store.getState();
			// A lazy installation may occur after a project load but before its compilation is accepted.
			let waitingForProjectCompile = state.compiler.result.inputRevision !== state.compilerInputRevision;
			const unregisterSchema = store.registerConfigSchemas({
				binaryAssets: binaryAssetsEditorConfigSchemaContribution,
			});
			let assets: BinaryAsset[] = [];
			const pendingDownloads = new Map<string, AbortController>();
			let disposed = false;
			let configSignature = '';
			let configuredMemoryIds = new Set<string>();
			let resolvedLayout: ReturnType<typeof resolveMemoryLayout>;
			let appliedMemoryLayoutSignature: string | undefined;

			function finishDownload(asset: BinaryAsset, status: 'done' | 'failed' | 'cancelled') {
				const indicator = asset.downloadLoading;
				asset.downloadLoading = undefined;
				if (status === 'done') indicator?.done();
				else if (status === 'failed') indicator?.fail();
				else indicator?.cancel();
			}

			function resolveMemoryLayout() {
				const state = store.getState();
				const { memoryGeneration } = state.compiler.result;
				if (memoryGeneration === null) return;
				const destinations = new Map<string, MemoryDestination | undefined>();
				for (const memoryId of configuredMemoryIds) {
					destinations.set(memoryId, resolveMemoryTarget(state, { kind: 'project', groupPath: '' }, memoryId)?.memory);
				}
				// A generation change covers physical layout changes; aliases can also redirect in reused memory.
				const signature = JSON.stringify([
					memoryGeneration,
					[...destinations].map(([id, memory]) => [id, memory?.byteAddress, memory?.allocatedByteLength]),
				]);
				return { signature, destinations };
			}

			function syncMemory(newCopies?: readonly AssetMemoryCopy[]) {
				if (waitingForProjectCompile) return;
				const layout = (resolvedLayout ??= resolveMemoryLayout());
				if (!layout) {
					appliedMemoryLayoutSignature = undefined;
					return;
				}
				const reloadAll = newCopies === undefined || appliedMemoryLayoutSignature === undefined;
				if (reloadAll && appliedMemoryLayoutSignature === layout.signature) return;
				// New downloads and config edits copy only the affected destinations when the layout is already populated.
				const copies = reloadAll ? assets : newCopies;
				if (reloadAll || copies.length) {
					const bytes = getMemoryBytes();
					if (!bytes) {
						appliedMemoryLayoutSignature = undefined;
						return;
					}
					copyAssetsToMemory(bytes, layout.destinations, copies);
				}
				appliedMemoryLayoutSignature = layout.signature;
			}

			function onProjectWillReplace() {
				// Replacement config and download completions must not write through the outgoing memory layout.
				waitingForProjectCompile = true;
				resolvedLayout = undefined;
				appliedMemoryLayoutSignature = undefined;
			}

			function syncCompilerResult() {
				waitingForProjectCompile = false;
				resolvedLayout = undefined;
				syncMemory();
			}

			function publishConstants() {
				const lines: string[] = [];
				const names = new Set<string>();
				for (const asset of assets) {
					if (!asset.source) continue;
					const name = `ASSET_${asset.id.toUpperCase()}_SIZE`;
					if (names.has(name)) continue;
					names.add(name);
					lines.push(`; '${asset.source.fileName}'`, `const ${name} ${asset.source.data.byteLength}`);
				}
				store.set('envConstantContributions.binaryAssets', {
					'': lines.length ? ['; Binary asset sizes in bytes', ...lines] : [],
				});
			}

			async function fetchAssetsForUrl(url: string) {
				const controller = new AbortController();
				pendingDownloads.set(url, controller);
				let source: BinaryAssetSource;
				try {
					source = await fetchBinaryAsset(url, controller.signal);
				} catch (error) {
					if (disposed || controller.signal.aborted) return;
					const matchingAssets = assets.filter(asset => asset.url === url);
					if (!matchingAssets.length) return;
					console.error('Failed to fetch binary asset:', url, error);
					for (const asset of matchingAssets) finishDownload(asset, 'failed');
					return;
				} finally {
					if (pendingDownloads.get(url) === controller) pendingDownloads.delete(url);
				}
				if (disposed || controller.signal.aborted) return;
				const matchingAssets = assets.filter(asset => asset.url === url);
				if (!matchingAssets.length) return;
				for (const asset of matchingAssets) {
					asset.source = source;
					finishDownload(asset, 'done');
				}
				publishConstants();
				if (disposed) return;
				syncMemory(matchingAssets.filter(asset => assets.includes(asset)));
			}

			function syncConfig() {
				const requests = resolveBinaryAssetLoadRequests(store.getState().editorConfig.bin);
				const nextSignature = JSON.stringify(requests);
				if (nextSignature === configSignature) return;
				configSignature = nextSignature;
				const nextMemoryIds = new Set(requests.flatMap(request => request.memoryIds));
				if (
					nextMemoryIds.size !== configuredMemoryIds.size ||
					[...nextMemoryIds].some(memoryId => !configuredMemoryIds.has(memoryId))
				) {
					configuredMemoryIds = nextMemoryIds;
					resolvedLayout = undefined;
				}
				const previousAssets = new Map(assets.map(asset => [asset.id, asset]));
				const sourcesByUrl = new Map(assets.filter(asset => asset.source).map(asset => [asset.url, asset.source]));
				const addedTargets = new Map<BinaryAsset, string[]>();
				assets = requests.map(request => {
					const previous = previousAssets.get(request.id);
					const asset: BinaryAsset =
						previous?.url === request.url
							? previous
							: { id: request.id, url: request.url, source: sourcesByUrl.get(request.url), memoryIds: [] };
					const previousTargets = new Set(asset.memoryIds);
					const added = request.memoryIds.filter(memoryId => !previousTargets.has(memoryId));
					if (added.length) addedTargets.set(asset, added);
					asset.memoryIds = request.memoryIds;
					return asset;
				});
				for (const asset of previousAssets.values()) {
					if (!assets.includes(asset)) finishDownload(asset, 'cancelled');
				}
				const activeUrls = new Set(assets.map(asset => asset.url));
				for (const [url, controller] of pendingDownloads) {
					if (activeUrls.has(url)) continue;
					pendingDownloads.delete(url);
					controller.abort();
				}
				for (const asset of assets) {
					if (!asset.source && previousAssets.get(asset.id) !== asset) {
						asset.downloadLoading = loading.add({ id: `asset:${asset.id}`, message: `Loading ${asset.id}...` });
					}
				}
				publishConstants();
				syncMemory(
					assets.flatMap(asset => {
						const memoryIds = addedTargets.get(asset);
						return asset.source && memoryIds ? [{ source: asset.source, memoryIds }] : [];
					})
				);
				for (const asset of assets) {
					if (!asset.source && asset.downloadLoading && !pendingDownloads.has(asset.url))
						void fetchAssetsForUrl(asset.url);
				}
			}

			events.on('projectWillReplace', onProjectWillReplace);
			store.subscribe('editorConfig.bin', syncConfig);
			store.subscribe('compiler.result', syncCompilerResult);
			syncConfig();

			return () => {
				disposed = true;
				events.off('projectWillReplace', onProjectWillReplace);
				store.unsubscribe('editorConfig.bin', syncConfig);
				store.unsubscribe('compiler.result', syncCompilerResult);
				for (const asset of assets) finishDownload(asset, 'cancelled');
				for (const controller of pendingDownloads.values()) controller.abort();
				pendingDownloads.clear();
				assets = [];
				resolvedLayout = undefined;
				const constants = { ...store.getState().envConstantContributions };
				delete constants.binaryAssets;
				store.set('envConstantContributions', constants);
				unregisterSchema();
			};
		},
	};
}
