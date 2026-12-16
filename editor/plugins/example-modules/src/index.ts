import type { EditorPlugin, LoadingIndicatorHandle } from '@8f4e/editor-core';
import {
	getCodeBlockNameFromSource,
	getCodeBlockTypeFromSource,
	insertCodeBlocks,
	type SerializedCodeBlock,
} from '@8f4e/editor-state';
import { createModuleCatalog } from './catalog';
import { ADD_EXAMPLE_MODULE, buildCategoryTree, EXAMPLE_MODULES_MENU, getCategoryMenuItems } from './categoryMenu';
import extractPublicBlockFromModuleSource from './extractPublicBlockFromModuleSource';

export function createExampleModulesPlugin({
	sources,
}: {
	/** Lazy source loaders keyed by module-relative paths without the .8f4em extension. */
	sources: ReadonlyMap<string, () => Promise<string>>;
}): EditorPlugin {
	return {
		id: 'example-modules',
		setup: ({ store, events, menus, loading }) => {
			const state = store.getState();
			const catalog = createModuleCatalog(sources);
			const categories = buildCategoryTree(catalog.modules);
			let disposed = false;
			const pendingLoads = new Set<LoadingIndicatorHandle>();
			const loadSource = async (slug: string) => {
				const indicator = loading.add({ id: `module:${slug}`, message: `Loading module ${slug}...` });
				pendingLoads.add(indicator);
				try {
					const source = await catalog.getModule(slug);
					indicator.done();
					return source;
				} catch (error) {
					indicator.fail();
					throw error;
				} finally {
					pendingLoads.delete(indicator);
				}
			};
			const unregisterMenu = menus.registerMenu(EXAMPLE_MODULES_MENU, (_state, { path }: { path: string[] }) =>
				getCategoryMenuItems(categories, path)
			);
			const unregisterItem = menus.registerItem('mainMenu', ({ state }) =>
				state.editorMode === 'edit'
					? {
							title: 'Add Built-in Block',
							submenu: { menu: EXAMPLE_MODULES_MENU, payload: { path: [] } },
						}
					: undefined
			);

			const addModule = async ({ slug, x, y }: { slug: string; x: number; y: number }) => {
				if (disposed || state.editorMode !== 'edit') return;
				const source = await loadSource(slug);
				if (disposed || state.editorMode !== 'edit') return;
				if (state.viewport.vGrid <= 0 || state.viewport.hGrid <= 0) return;
				const code = extractPublicBlockFromModuleSource(source);
				if (getCodeBlockTypeFromSource(code) === 'constants' && getCodeBlockNameFromSource(code) === 'env') return;

				const dependencies = [...new Set(catalog.getDependenciesFromSource(slug, source))];
				const loadedDependencies: string[] = [];
				for (const dependency of dependencies) {
					if (disposed || state.editorMode !== 'edit') return;
					try {
						const dependencySource = await loadSource(dependency);
						if (disposed || state.editorMode !== 'edit') return;
						loadedDependencies.push(dependencySource);
					} catch (error) {
						console.warn(`Failed to load dependency: ${dependency}`, error);
					}
				}

				if (disposed || state.editorMode !== 'edit') return;
				const importedBlocks: SerializedCodeBlock[] = [{ code, gridCoordinates: { x: 0, y: 0 } }];
				const importedIdentities = new Set(
					state.project.activeLevel.blocks.map(block => `${block.blockType}\0${block.name}`)
				);
				importedIdentities.add(`${getCodeBlockTypeFromSource(code)}\0${getCodeBlockNameFromSource(code)}`);
				let dependencyGridX = 40;
				for (const dependencySource of loadedDependencies) {
					const dependencyCode = extractPublicBlockFromModuleSource(dependencySource);
					const identity = `${getCodeBlockTypeFromSource(dependencyCode)}\0${getCodeBlockNameFromSource(dependencyCode)}`;
					if (importedIdentities.has(identity)) continue;
					importedIdentities.add(identity);
					importedBlocks.push({
						code: dependencyCode,
						gridCoordinates: { x: dependencyGridX, y: 0 },
					});
					dependencyGridX += 40;
				}
				insertCodeBlocks(store, { x, y, blocks: importedBlocks }, { history: 'checkpoint' });
			};
			events.on(ADD_EXAMPLE_MODULE, addModule);
			return () => {
				disposed = true;
				for (const indicator of pendingLoads) indicator.cancel();
				pendingLoads.clear();
				events.off(ADD_EXAMPLE_MODULE, addModule);
				unregisterItem();
				unregisterMenu();
			};
		},
	};
}
