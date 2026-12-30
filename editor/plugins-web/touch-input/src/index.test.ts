import { EMPTY_DEFAULT_PROJECT, serializeToProject } from '@8f4e/editor-state';
import { INPUT_LAYERS, type InternalPointerEvent } from '@8f4e/editor-state-types';
import { describe, expect, it, vi } from 'vitest';
import { finger, setup } from './__tests__/setup';

const point = (x: number, y: number) => [finger(x, y)];

describe('touch viewport navigation', () => {
	it('keeps vertical swipes native and preserves the vertical position in horizontal mode', () => {
		const test = setup('horizontal');
		expect(test.inputTarget.style.touchAction).toBe('pan-y');
		test.state.viewport.y = 3;
		test.touch('touchstart', [finger(100, 100)]);
		expect(test.touch('touchmove', [finger(102, 130)]).defaultPrevented).toBe(false);
		test.touch('touchmove', [finger(140, 130)]);
		expect(test.changed).not.toHaveBeenCalled();
		test.touch('touchend');
		test.touch('touchstart', [finger(100, 100)]);
		expect(test.touch('touchmove', [finger(130, 105)]).defaultPrevented).toBe(true);
		test.touch('touchend');
		expect(test.state.viewport).toMatchObject({ x: -30, y: 3 });
	});

	it('keeps horizontal swipes native in vertical mode', () => {
		const test = setup('vertical');
		expect(test.inputTarget.style.touchAction).toBe('pan-x');
		test.state.viewport.x = 3;
		test.touch('touchstart', [finger(100, 100)]);
		expect(test.touch('touchmove', [finger(130, 102)]).defaultPrevented).toBe(false);
		test.touch('touchend');
		test.touch('touchstart', [finger(100, 100)]);
		expect(test.touch('touchmove', [finger(105, 130)]).defaultPrevented).toBe(true);
		test.touch('touchend');
		expect(test.state.viewport).toMatchObject({ x: 3, y: -30 });
	});

	it('pans with exactly one finger and ignores multiple fingers', () => {
		const test = setup();
		test.touch('touchstart', point(100, 100));
		expect(test.touch('touchmove', point(102, 101)).defaultPrevented).toBe(false);
		expect(test.touch('touchmove', point(130, 118)).defaultPrevented).toBe(true);
		expect(test.state.viewport).toMatchObject({ x: -30, y: -18 });
		test.touch('touchend');
		const viewport = { ...test.state.viewport };
		test.touch('touchstart', [finger(100, 100), finger(140, 140)]);
		test.touch('touchmove', [finger(140, 130), finger(180, 170)]);
		expect(test.state.viewport).toEqual(viewport);
	});

	it.each(['view', 'edit'] as const)('pans without editing source or project history in %s mode', mode => {
		const test = setup();
		test.store.set('editorMode', mode);
		const source = serializeToProject(test.state);
		const revision = test.state.projectChange.revision;
		test.touch('touchstart', point(100, 100));
		expect(test.touch('touchmove', point(130, 118)).defaultPrevented).toBe(true);
		expect(test.state.viewport).toMatchObject({ x: -30, y: -18 });
		expect(test.changed).toHaveBeenCalledWith({ previousX: 0, previousY: 0, x: -30, y: -18, source: 'pan' });
		expect(test.touch('touchend').defaultPrevented).toBe(true);
		expect(test.state.viewport).toMatchObject({ x: -30, y: -18 });
		expect(serializeToProject(test.state)).toEqual(source);
		expect(test.state.projectChange.revision).toBe(revision);
	});

	it('leaves unclaimed taps available to native handling', () => {
		const test = setup();
		expect(test.touch('touchstart', [finger(100, 100)]).defaultPrevented).toBe(false);
		expect(test.touch('touchmove', [finger(102, 101)]).defaultPrevented).toBe(false);
		expect(test.touch('touchend').defaultPrevented).toBe(false);
		expect(test.changed).not.toHaveBeenCalled();
	});

	it('accumulates fractional movement from the gesture origin', () => {
		const test = setup();
		test.touch('touchstart', point(100, 100));
		for (let x = 106; x <= 110; x += 0.25) test.touch('touchmove', point(x, 100));
		expect(test.state.viewport.x).toBe(-10);
	});

	it('keeps the last position when cancelled and ignores subsequent movement', () => {
		const test = setup();
		test.touch('touchstart', point(100, 100));
		test.touch('touchmove', point(130, 118));
		test.touch('touchcancel');
		expect(test.state.viewport).toMatchObject({ x: -30, y: -18 });
		test.touch('touchmove', point(180, 180));
		expect(test.state.viewport).toMatchObject({ x: -30, y: -18 });
	});

	it('does not resume a gesture after a second finger is removed', () => {
		const test = setup();
		test.touch('touchstart', point(100, 100));
		test.touch('touchmove', point(130, 118));
		test.touch('touchstart', [finger(130, 118), finger(200, 200)]);
		expect(test.state.viewport).toMatchObject({ x: -30, y: -18 });
		test.touch('touchend', point(130, 118));
		test.touch('touchmove', point(180, 180));
		expect(test.state.viewport).toMatchObject({ x: -30, y: -18 });
	});

	it('drops an active gesture when replacing the project', () => {
		const test = setup();
		test.touch('touchstart', point(100, 100));
		test.events.dispatch('loadProject', { project: EMPTY_DEFAULT_PROJECT });
		const { x, y } = test.state.viewport;
		test.touch('touchmove', point(140, 140));
		expect(test.state.viewport).toMatchObject({ x, y });
	});

	it('cleans up listeners, styles, and the active gesture when disposed', () => {
		const test = setup();
		expect(test.inputTarget.style.touchAction).toBe('none');
		test.touch('touchstart', point(100, 100));
		test.uninstall();
		expect(test.inputTarget.style.touchAction).toBe('pan-y');
		test.touch('touchmove', point(140, 140));
		expect(test.changed).not.toHaveBeenCalled();
	});

	it('keeps gesture state separate for each editor', () => {
		const first = setup();
		const second = setup();
		first.touch('touchstart', point(100, 100));
		second.touch('touchmove', point(140, 140));
		expect(second.changed).not.toHaveBeenCalled();
	});

	it('rejects a blocked press without claiming it and allows a later swipe', () => {
		const test = setup();
		const block = vi.fn((event: InternalPointerEvent) => {
			event.stopPropagation = true;
			event.blocked = true;
		});
		const move = vi.fn();
		const release = vi.fn();
		test.events.on('pointerdown', block, { capture: true, layer: INPUT_LAYERS.modalOverlay + 1 });
		test.events.on('pointermove', move, { capture: true });
		test.events.on('pointerup', release, { capture: true });

		expect(test.touch('touchstart', point(100, 100)).defaultPrevented).toBe(true);
		test.touch('touchmove', point(130, 118));
		test.touch('touchend');
		expect(move).not.toHaveBeenCalled();
		expect(release).not.toHaveBeenCalled();
		expect(test.changed).not.toHaveBeenCalled();

		test.events.off('pointerdown', block);
		test.touch('touchstart', point(100, 100));
		test.touch('touchmove', point(130, 118));
		test.touch('touchend');
		expect(test.state.viewport).toMatchObject({ x: -30, y: -18 });
	});

	it('continues move and release dispatch for a widget-claimed touch', () => {
		const test = setup();
		const claim = vi.fn((event: InternalPointerEvent) => {
			event.stopPropagation = true;
		});
		const move = vi.fn();
		const release = vi.fn();
		test.events.on('pointerdown', claim, { capture: true, layer: INPUT_LAYERS.codeBlock });
		test.events.on('pointermove', move, { capture: true });
		test.events.on('pointerup', release, { capture: true });

		expect(test.touch('touchstart', point(100, 100)).defaultPrevented).toBe(true);
		expect(test.touch('touchmove', point(130, 118)).defaultPrevented).toBe(true);
		expect(test.touch('touchend').defaultPrevented).toBe(true);
		expect(claim).toHaveBeenCalledOnce();
		expect(move).toHaveBeenCalledOnce();
		expect(release).toHaveBeenCalledOnce();
		expect(test.changed).not.toHaveBeenCalled();
	});
});
