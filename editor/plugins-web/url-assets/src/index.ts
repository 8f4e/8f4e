import type { EditorPlugin, LoadingIndicatorHandle } from '@8f4e/editor-core';
import { resolveMemoryTarget } from '@8f4e/editor-state/memory';
import { createProjectModuleId, type ProjectGroupPath } from '@8f4e/language-spec';
import {
	resolveUrlAssetLoadRequests,
	type UrlAssetLoadRequest,
	urlAssetsEditorConfigSchemaContribution,
} from './config';
import fetchUrlAsset from './fetchUrlAsset';

type UrlAssetSource = Awaited<ReturnType<typeof fetchUrlAsset>>;

type UrlAsset = UrlAssetLoadRequest & {
	source?: UrlAssetSource;
	downloadLoading?: LoadingIndicatorHandle;
};

type AssetMemoryCopy = Pick<UrlAsset, 'groupPath' | 'source' | 'memoryIds'>;
type ScopedMemoryTarget = { groupPath: ProjectGroupPath; memoryId: string };

type MemoryDestination = { byteAddress: number; allocatedByteLength: number };

function scopedKey(groupPath: ProjectGroupPath, id: string): string {
	return createProjectModuleId(groupPath, encodeURIComponent(id));
}

function assetKey(asset: Pick<UrlAsset, 'groupPath' | 'id'>): string {
	return scopedKey(asset.groupPath, asset.id);
}

function copyAssetsToMemory(
	bytes: Uint8Array,
	destinations: ReadonlyMap<string, MemoryDestination | undefined>,
	copies: Iterable<AssetMemoryCopy>
) {
	for (const { groupPath, source, memoryIds } of copies) {
		if (!source) continue;
		for (const memoryId of memoryIds) {
			const memory = destinations.get(scopedKey(groupPath, memoryId));
			if (!memory) continue;
			const { byteAddress, allocatedByteLength } = memory;
			const length = Math.min(source.data.byteLength, allocatedByteLength);
			if (byteAddress + length > bytes.byteLength) continue;
			bytes.set(new Uint8Array(source.data, 0, length), byteAddress);
		}
	}
}

export function createUrlAssetsPlugin({
	getMemoryBytes,
}: {
	getMemoryBytes: () => Uint8Array | undefined;
}): EditorPlugin {
	return {
		id: 'url-assets',
		setup: ({ store, loading, events }) => {
			const state = store.getState();
			// A lazy installation may occur after a project load but before its compilation is accepted.
			let waitingForProjectCompile = state.compiler.result.inputRevision !== state.compilerInputRevision;
			const unregisterSchema = store.registerConfigSchemas({
				urlAssets: urlAssetsEditorConfigSchemaContribution,
			});
			let assets = new Map<string, UrlAsset>();
			const pendingDownloads = new Map<string, AbortController>();
			let disposed = false;
			let configSignature = '';
			let constantsSignature = '{}';
			let configuredMemoryTargets = new Map<string, ScopedMemoryTarget>();
			let resolvedLayout: ReturnType<typeof resolveMemoryLayout>;
			let appliedMemoryLayoutSignature: string | undefined;

			function finishDownload(asset: UrlAsset, status: 'done' | 'failed' | 'cancelled') {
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
				for (const [key, { groupPath, memoryId }] of configuredMemoryTargets) {
					destinations.set(key, resolveMemoryTarget(state, { kind: 'project', groupPath }, memoryId)?.memory);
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
				if (reloadAll || newCopies.length) {
					const bytes = getMemoryBytes();
					if (!bytes) {
						appliedMemoryLayoutSignature = undefined;
						return;
					}
					copyAssetsToMemory(bytes, layout.destinations, reloadAll ? assets.values() : newCopies);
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
				const byScope = new Map<ProjectGroupPath, { lines: string[]; names: Set<string> }>();
				for (const asset of assets.values()) {
					if (!asset.source) continue;
					const name = `ASSET_${asset.id.toUpperCase()}_SIZE`;
					const scoped = byScope.get(asset.groupPath) ?? {
						lines: ['; URL asset sizes in bytes'],
						names: new Set<string>(),
					};
					if (scoped.names.has(name)) continue;
					scoped.names.add(name);
					scoped.lines.push(`; '${asset.source.fileName}'`, `const ${name} ${asset.source.data.byteLength}`);
					byScope.set(asset.groupPath, scoped);
				}
				const contributions = Object.fromEntries([...byScope].map(([path, { lines }]) => [path, lines]));
				const signature = JSON.stringify(contributions);
				if (signature === constantsSignature) return;
				constantsSignature = signature;
				store.set('envConstantContributions.urlAssets', contributions);
			}

			async function fetchAssetsForUrl(url: string) {
				const controller = new AbortController();
				pendingDownloads.set(url, controller);
				let source: UrlAssetSource;
				try {
					source = await fetchUrlAsset(url, controller.signal);
				} catch (error) {
					if (disposed || controller.signal.aborted) return;
					const matchingAssets = [...assets.values()].filter(asset => asset.url === url);
					if (!matchingAssets.length) return;
					console.error('Failed to fetch URL asset:', url, error);
					for (const asset of matchingAssets) finishDownload(asset, 'failed');
					return;
				} finally {
					if (pendingDownloads.get(url) === controller) pendingDownloads.delete(url);
				}
				if (disposed || controller.signal.aborted) return;
				const matchingAssets = [...assets.values()].filter(asset => asset.url === url);
				if (!matchingAssets.length) return;
				for (const asset of matchingAssets) {
					asset.source = source;
					finishDownload(asset, 'done');
				}
				publishConstants();
				if (disposed) return;
				syncMemory(matchingAssets.filter(asset => assets.get(assetKey(asset)) === asset));
			}

			function syncConfig() {
				const requests = resolveUrlAssetLoadRequests(state.editorConfigByGroupPath);
				const nextSignature = JSON.stringify(requests);
				if (nextSignature === configSignature) return;
				configSignature = nextSignature;
				const nextMemoryTargets = new Map<string, ScopedMemoryTarget>();
				for (const { groupPath, memoryIds } of requests) {
					for (const memoryId of memoryIds) {
						nextMemoryTargets.set(scopedKey(groupPath, memoryId), { groupPath, memoryId });
					}
				}
				if (
					nextMemoryTargets.size !== configuredMemoryTargets.size ||
					[...nextMemoryTargets.keys()].some(key => !configuredMemoryTargets.has(key))
				) {
					configuredMemoryTargets = nextMemoryTargets;
					resolvedLayout = undefined;
				}
				const previousAssets = assets;
				const sourcesByUrl = new Map<string, UrlAssetSource>();
				for (const asset of previousAssets.values()) {
					if (asset.source) sourcesByUrl.set(asset.url, asset.source);
				}
				const addedTargets = new Map<UrlAsset, string[]>();
				assets = new Map();
				for (const request of requests) {
					const key = assetKey(request);
					const previous = previousAssets.get(key);
					const asset: UrlAsset =
						previous?.url === request.url
							? previous
							: { ...request, source: sourcesByUrl.get(request.url), memoryIds: [] };
					const previousTargets = new Set(asset.memoryIds);
					const added = request.memoryIds.filter(memoryId => !previousTargets.has(memoryId));
					if (added.length) addedTargets.set(asset, added);
					asset.memoryIds = request.memoryIds;
					assets.set(key, asset);
				}
				for (const [key, asset] of previousAssets) {
					if (assets.get(key) !== asset) finishDownload(asset, 'cancelled');
				}
				const activeUrls = new Set(Array.from(assets.values(), asset => asset.url));
				for (const [url, controller] of pendingDownloads) {
					if (activeUrls.has(url)) continue;
					pendingDownloads.delete(url);
					controller.abort();
				}
				for (const [key, asset] of assets) {
					if (!asset.source && previousAssets.get(key) !== asset) {
						asset.downloadLoading = loading.add({ id: `asset:${key}`, message: `Loading ${key}...` });
					}
				}
				publishConstants();
				syncMemory(
					[...assets.values()].flatMap(asset => {
						const memoryIds = addedTargets.get(asset);
						return asset.source && memoryIds ? [{ groupPath: asset.groupPath, source: asset.source, memoryIds }] : [];
					})
				);
				for (const asset of assets.values()) {
					if (!asset.source && asset.downloadLoading && !pendingDownloads.has(asset.url))
						void fetchAssetsForUrl(asset.url);
				}
			}

			events.on('projectWillReplace', onProjectWillReplace);
			store.subscribe('editorConfigByGroupPath', syncConfig);
			store.subscribe('compiler.result', syncCompilerResult);
			syncConfig();

			return () => {
				disposed = true;
				events.off('projectWillReplace', onProjectWillReplace);
				store.unsubscribe('editorConfigByGroupPath', syncConfig);
				store.unsubscribe('compiler.result', syncCompilerResult);
				for (const asset of assets.values()) finishDownload(asset, 'cancelled');
				for (const controller of pendingDownloads.values()) controller.abort();
				pendingDownloads.clear();
				assets.clear();
				resolvedLayout = undefined;
				const constants = { ...store.getState().envConstantContributions };
				delete constants.urlAssets;
				store.set('envConstantContributions', constants);
				unregisterSchema();
			};
		},
	};
}
