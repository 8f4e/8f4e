import initEditor, { getEditorBlockId } from '@8f4e/editor-core';
import { EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import { Engine } from 'glugglugglug';
import { expect, test } from 'vitest';
import { codeRenderingPlugin } from '../src/index';

test('renders code, notes, tabs, folds, and contributed gaps', async () => {
	const canvas = document.createElement('canvas');
	canvas.width = 960;
	canvas.height = 480;
	document.body.append(canvas);
	const editor = await initEditor(canvas, {
		renderer: new Engine(canvas),
		plugins: [
			codeRenderingPlugin,
			{
				id: 'fixture-layout',
				setup: ({ layout }) => {
					const contribution = layout.createContribution();
					const unsubscribe = layout.subscribe({
						request: ({ codeBlock }) => {
							if (codeBlock.name === 'syntax')
								contribution.update(codeBlock, {
									gaps: [{ sourceLineIndex: 5, heightInRows: 2 }],
								});
						},
					});
					return () => {
						unsubscribe();
						contribution.dispose();
					};
				},
			},
		],
		initialProject: {
			...EMPTY_DEFAULT_PROJECT,
			execution: [
				{
					...EMPTY_DEFAULT_PROJECT,
					type: 'group',
					id: 4,
					entry: 'main',
					name: 'fixture',
					code: ['group fixture', 'groupEnd'],
					entryExposures: [],
					exposures: [],
					execution: [
						{
							type: 'module',
							entry: 'main',
							id: 0,
							code: [
								'module syntax',
								'; @pos 4 3',
								'; @tab 8 16',
								'int\tvalue\t42',
								'push 0b1010 ; binary bits',
								'push 0xff',
								'add',
								'drop',
								'moduleEnd',
							],
						},
						{
							type: 'module',
							entry: 'main',
							id: 1,
							code: ['module quoted', '; @pos 52 3', 'push "a; @label" ; @watch', 'drop', 'moduleEnd'],
						},
						{
							type: 'module',
							entry: 'main',
							id: 2,
							code: ['module folded', '; @pos 52 13', '; @hide', 'push 123', 'drop', 'moduleEnd'],
						},
					],
					notes: [
						{
							id: 3,
							code: [
								'note explanation',
								'; @pos 4 18',
								'# Code rendering',
								'Text and *emphasis* with 123.',
								'éΩ ┌─┐ │░▒▓│ └─┘',
								'noteEnd',
							],
						},
					],
				},
			],
		},
	});
	editor.pauseRendering();
	try {
		// Exercise the isolated renderer in a child project, away from the managed root environment.
		const group = editor.state.project.rootLevel.blocks.find(block => block.name === 'fixture')!;
		editor.navigation.openGroup(getEditorBlockId(group));
		editor.renderFrame();
		await expect(canvas).toMatchScreenshot('code-rendering');
	} finally {
		editor.dispose();
		canvas.remove();
	}
});
