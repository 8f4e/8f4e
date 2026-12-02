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

export function createBinaryAssetsPlugin({
	getMemoryBytes,
}: {
	getMemoryBytes: () => Uint8Array | undefined;
}): EditorPlugin {
	return {
		id: 'binary-assets',
		setup: ({ store, loading }) => {
			const unregisterSchema = store.registerConfigSchemas({
				binaryAssets: binaryAssetsEditorConfigSchemaContribution,
			});
			let assets: BinaryAsset[] = [];
			const pendingDownloads = new Map<string, AbortController>();
			let disposed = false;
			let signature = '';
			let memoryLayoutSignature: string | undefined;

			function finishDownload(asset: BinaryAsset, status: 'done' | 'failed' | 'cancelled') {
				const indicator = asset.downloadLoading;
				asset.downloadLoading = undefined;
				if (status === 'done') indicator?.done();
				else if (status === 'failed') indicator?.fail();
				else indicator?.cancel();
			}

			function getMemoryLayoutSignature() {
				const state = store.getState();
				const memoryIds = new Set(assets.flatMap(asset => asset.memoryIds));
				// A generation change covers physical layout changes; aliases can also redirect in reused memory.
				const destinations = [...memoryIds].map(memoryId => {
					const memory = resolveMemoryTarget(state, { kind: 'project', groupPath: '' }, memoryId)?.memory;
					return [memoryId, memory?.byteAddress, memory?.allocatedByteLength];
				});
				return JSON.stringify([state.compiler.result.memoryGeneration, destinations]);
			}

			function copyAssetsToMemory(copies: readonly AssetMemoryCopy[]) {
				const state = store.getState();
				const bytes = getMemoryBytes();
				if (state.compiler.result.memoryGeneration === null || !bytes) {
					memoryLayoutSignature = undefined;
					return;
				}
				for (const { source, memoryIds } of copies) {
					if (!source) continue;
					for (const memoryId of memoryIds) {
						const memory = resolveMemoryTarget(state, { kind: 'project', groupPath: '' }, memoryId)?.memory;
						if (!memory) continue;
						const { byteAddress, allocatedByteLength } = memory;
						const length = Math.min(source.data.byteLength, allocatedByteLength);
						if (byteAddress + length > bytes.byteLength) continue;
						bytes.set(new Uint8Array(source.data, 0, length), byteAddress);
					}
				}
			}

			function syncAssetsToMemory() {
				const nextSignature = getMemoryLayoutSignature();
				if (memoryLayoutSignature === nextSignature) return;
				memoryLayoutSignature = nextSignature;
				copyAssetsToMemory(assets);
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
				store.set(
					'envConstantContributions.binaryAssets',
					lines.length ? ['; Binary asset sizes in bytes', ...lines] : []
				);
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
				if (memoryLayoutSignature === undefined) syncAssetsToMemory();
				else {
					const copies = matchingAssets.filter(asset => assets.includes(asset));
					if (copies.length) copyAssetsToMemory(copies);
				}
			}

			function syncConfig() {
				const requests = resolveBinaryAssetLoadRequests(store.getState().editorConfig.bin);
				const nextSignature = JSON.stringify(requests);
				if (nextSignature === signature) return;
				signature = nextSignature;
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
				if (memoryLayoutSignature === undefined) syncAssetsToMemory();
				else {
					// Configuration edits copy only added destinations; refresh the layout signature for the new target set.
					memoryLayoutSignature = getMemoryLayoutSignature();
					const copies = assets.flatMap(asset => {
						const memoryIds = addedTargets.get(asset);
						return asset.source && memoryIds ? [{ source: asset.source, memoryIds }] : [];
					});
					if (copies.length) copyAssetsToMemory(copies);
				}
				for (const asset of assets) {
					if (!asset.source && asset.downloadLoading && !pendingDownloads.has(asset.url))
						void fetchAssetsForUrl(asset.url);
				}
			}

			store.subscribe('editorConfig.bin', syncConfig);
			store.subscribe('compiler.result', syncAssetsToMemory);
			syncConfig();

			return () => {
				disposed = true;
				store.unsubscribe('editorConfig.bin', syncConfig);
				store.unsubscribe('compiler.result', syncAssetsToMemory);
				for (const asset of assets) finishDownload(asset, 'cancelled');
				for (const controller of pendingDownloads.values()) controller.abort();
				pendingDownloads.clear();
				assets = [];
				const constants = { ...store.getState().envConstantContributions };
				delete constants.binaryAssets;
				store.set('envConstantContributions', constants);
				unregisterSchema();
			};
		},
	};
}
