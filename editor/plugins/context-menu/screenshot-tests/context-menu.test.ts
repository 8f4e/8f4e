import initEditor from '@8f4e/editor-core';
import { PALETTE_INDICES } from '@8f4e/editor-palette';
import type { EventDispatcher } from '@8f4e/editor-state-types';
import { textToGlyphIds } from '@8f4e/web-ui';
import { createAsciiCanvasRenderer, readAsciiViewport } from '@8f4e/web-ui-testing';
import { expect, test, vi } from 'vitest';
import { contextMenuPlugin } from '../src/index';

const FLOATING_UI = textToGlyphIds('Floating UI');

test.each([
	{ width: 768, height: 384 },
	{ width: 320, height: 568 },
])('renders and clamps menu content at $width × $height', async ({ width, height }) => {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	document.body.append(canvas);
	let events!: EventDispatcher;
	const choose = vi.fn();
	const editor = await initEditor(canvas, {
		renderer: createAsciiCanvasRenderer(canvas),
		plugins: [
			contextMenuPlugin,
			{
				id: 'fixture-menu',
				setup: context => {
					events = context.events;
					const removeOverlay = context.renderRegistry.registerCanvasOverlay(({ draw }) => {
						draw.drawFill(width - 180, height - 96, PALETTE_INDICES.negativeSurface, 180, 96);
						draw.drawGlyphs(width - 172, height - 80, FLOATING_UI, PALETTE_INDICES.negativeOn);
					});
					const removeMenu = context.menus.registerMenu('mainMenu', () => [
						{ title: 'Actions', isSectionTitle: true },
						{ title: 'Choose', action: 'choose', close: false },
						{
							title: 'More actions',
							submenu: { menu: 'fixture-more-actions', payload: { title: 'Nested action' } },
						},
						{ divider: true },
						{ title: 'Unavailable', disabled: true },
					]);
					const removeSubmenu = context.menus.registerMenu(
						'fixture-more-actions',
						(_state, { title }: { title: string }) => [{ title, action: 'choose', close: true }]
					);
					events.on('choose', choose);
					return () => {
						events.off('choose', choose);
						removeSubmenu();
						removeOverlay();
						removeMenu();
					};
				},
			},
		],
	});
	editor.pauseRendering();
	try {
		events.dispatch('contextmenu', { x: width - 1, y: height - 1 });
		await vi.waitFor(() => expect(editor.state.contextMenu.items).toHaveLength(5));
		editor.state.featureFlags.canvasOverlays = false;
		editor.renderFrame();
		await expect(readAsciiViewport(canvas)).toMatchFileSnapshot(`./__snapshots__/context-menu-${width}.viewport.snap`);
		if (width === 768) {
			editor.state.featureFlags.canvasOverlays = true;
			editor.renderFrame();
			await expect(readAsciiViewport(canvas)).toMatchFileSnapshot(
				'./__snapshots__/context-menu-above-overlay.viewport.snap'
			);
		}

		const pressRow = (index: number) => {
			const { viewport, contextMenu } = editor.state;
			const x = viewport.width - 1;
			const y = viewport.height - (contextMenu.items.length - index - 0.5) * viewport.hGrid;
			events.dispatch('pointerdown', {
				x,
				y,
				movementX: 0,
				movementY: 0,
				buttons: 1,
				altKey: false,
				canvasWidth: width,
				canvasHeight: height,
				stopPropagation: false,
			});
			return { x, y };
		};
		const choosePosition = pressRow(1);
		expect(choose).toHaveBeenCalledExactlyOnceWith(choosePosition);
		expect(editor.state.contextMenu.open).toBe(true);
		expect(editor.state.contextMenu.items[2].title).toBe('More actions');

		pressRow(2);
		await vi.waitFor(() =>
			expect(editor.state.contextMenu.items.map(item => item.title)).toEqual(['Back', 'Nested action'])
		);
		expect(editor.state.contextMenu.open).toBe(true);
		pressRow(0);
		await vi.waitFor(() => expect(editor.state.contextMenu.items[2]?.title).toBe('More actions'));
	} finally {
		editor.dispose();
		canvas.remove();
	}
});
