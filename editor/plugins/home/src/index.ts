import type { EditorPlugin } from '@8f4e/editor-core';
import {
	centerViewportOnCodeBlock,
	createCodeErrorContribution,
	matchRuntimeDirectives,
	updateViewport,
	walkProjectLevels,
} from '@8f4e/editor-state';
import type { CodeError, EditorLifecycleEvents, ProjectLevel, ViewportBlockAlignment } from '@8f4e/editor-state-types';

const directiveDefinitions = [{ name: 'home' }];

function parseAlignment(args: readonly string[]): ViewportBlockAlignment | undefined {
	if (args.length > 1) return;
	const alignment = args[0] ?? 'center';
	if (
		alignment === 'center' ||
		alignment === 'left' ||
		alignment === 'right' ||
		alignment === 'top' ||
		alignment === 'bottom'
	)
		return alignment;
}

function findHome(level: ProjectLevel) {
	for (const codeBlock of level.blocks) {
		let alignment: ViewportBlockAlignment | undefined;
		for (const directive of matchRuntimeDirectives(codeBlock.parsedDirectives, directiveDefinitions)) {
			alignment = parseAlignment(directive.args) ?? alignment;
		}
		if (alignment !== undefined) return { codeBlock, alignment };
	}
}

function findDuplicateHomeErrors(rootLevel: ProjectLevel): CodeError[] {
	const errors: CodeError[] = [];
	for (const level of walkProjectLevels(rootLevel)) {
		let seenHome = false;
		// Diagnostic ownership must not follow the mutable draw order used by navigation.
		for (const block of [...level.blocks].sort((a, b) => a.creationIndex - b.creationIndex)) {
			for (const directive of matchRuntimeDirectives(block.parsedDirectives, directiveDefinitions)) {
				if (seenHome) {
					errors.push({
						codeBlockId: block.creationIndex,
						projectPath: block.projectPath,
						lineNumber: directive.sourceLineIndex,
						message: 'Duplicate @home directive in this project level.',
					});
				}
				seenHome = true;
			}
		}
	}
	return errors;
}

export const homePlugin: EditorPlugin = {
	id: 'home',
	setup: ({ store, events, menus }) => {
		const state = store.getState();
		const diagnostics = createCodeErrorContribution(store, 'home');
		const refreshErrors = () => diagnostics.update(findDuplicateHomeErrors(state.project.rootLevel));
		const onResolveInitialProjectViewport = (event: EditorLifecycleEvents['resolveInitialProjectViewport']) => {
			const home = findHome(event.level);
			if (home) {
				Object.assign(
					event.position,
					centerViewportOnCodeBlock(state.viewport, home.codeBlock, { alignment: home.alignment })
				);
			}
		};
		const onGoHome = () => {
			const home = findHome(state.project.activeLevel);
			if (home) store.set('project.activeLevel.selectedBlock', home.codeBlock);
			const { x, y } = home
				? centerViewportOnCodeBlock(state.viewport, home.codeBlock, { alignment: home.alignment })
				: { x: 0, y: 0 };
			updateViewport(state, x, y, events, 'navigation');
		};

		store.subscribe('projectChange', refreshErrors);
		refreshErrors();
		events.on('resolveInitialProjectViewport', onResolveInitialProjectViewport);
		events.on('goHome', onGoHome);
		const unregisterMenuItem = menus.registerItem('mainMenu', ({ state }) => {
			if (state.editorMode === 'edit') return { title: 'Go @home', action: 'goHome', close: true };
		});
		return () => {
			unregisterMenuItem();
			events.off('resolveInitialProjectViewport', onResolveInitialProjectViewport);
			events.off('goHome', onGoHome);
			store.unsubscribe('projectChange', refreshErrors);
			diagnostics.dispose();
		};
	},
};
