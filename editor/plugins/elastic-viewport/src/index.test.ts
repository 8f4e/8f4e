import { EventEmitter } from 'node:events';
import type { EditorCodeBlock, EditorPlugin } from '@8f4e/editor-core';
import initState, { EMPTY_DEFAULT_PROJECT, setGridSize, updateViewport } from '@8f4e/editor-state';
import { createMockCodeBlock, createMockViewport, TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import { createEditorRenderRegistry } from '@8f4e/web-ui';
import { afterEach, describe, expect, it } from 'vitest';
import { createElasticViewportPlugin } from './index';

const cleanups: (() => void)[] = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()?.();
});

function setup({
	plugin = createElasticViewportPlugin({ prefersReducedMotion: () => false }),
	blocks,
	project,
	withGrid = true,
}: {
	plugin?: EditorPlugin;
	blocks?: EditorCodeBlock[];
	project?: typeof EMPTY_DEFAULT_PROJECT;
	withGrid?: boolean;
} = {}) {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	const renderRegistry = createEditorRenderRegistry();
	const state = store.getState();
	state.viewport = createMockViewport();
	if (!withGrid) Object.assign(state.viewport, { vGrid: 0, hGrid: 0 });
	const small = createMockCodeBlock({ x: 300, y: 100, width: 80, height: 64 });
	const large = createMockCodeBlock({ width: 384, height: 224, creationIndex: 1 });
	if (project) events.dispatch('loadProject', { project });
	else state.project.activeLevel.blocks.push(...(blocks ?? [small, large]));
	const dispose = plugin.setup({
		store,
		events,
		menus: store.menus,
		layout: store.layout,
		loading: store.loading,
		renderRegistry,
	});
	cleanups.push(store.dispose, dispose);
	const frame = (time: number, suppressOffsets = false) =>
		renderRegistry.prepareCodeBlockOffsets(state, time, suppressOffsets);
	const pan = (dx: number, dy = 0) => {
		state.viewport.x += dx;
		state.viewport.y += dy;
	};
	const manualPan = (dx: number, dy = 0) =>
		updateViewport(state, state.viewport.x + dx, state.viewport.y + dy, events, 'pan');
	const settle = (...codeBlocks: EditorCodeBlock[]) =>
		events.dispatch('codeBlockLayoutsChanged', { level: state.project.activeLevel, codeBlocks });
	return { state, store, events, emitter, small, large, dispose, frame, pan, manualPan, settle };
}

const note = (id: number, name: string, rows: number) => ({
	id,
	code: [`note ${name}`, ...Array.from({ length: rows - 2 }, () => '; line'), 'noteEnd'],
});

describe('group-relative pan size classification', () => {
	it('uses the frequency of common sizes even when rare extremes are offscreen', () => {
		const block = (cols: number, rows: number, x = 100) =>
			createMockCodeBlock({ width: cols * TEST_GRID_SIZE.vGrid, height: rows * TEST_GRID_SIZE.hGrid, x });
		const sample = (includeOutliers: boolean) => {
			const smaller = Array.from({ length: 3 }, () => block(50, 6));
			const larger = Array.from({ length: 3 }, () => block(50, 8));
			const offscreen = includeOutliers ? [block(50, 1, 2000), block(50, 20, 2000)] : [];
			const { frame, pan } = setup({ blocks: [...smaller, ...larger, ...offscreen] });
			frame(0);
			pan(40);
			const offset = frame(16)!;
			return [...smaller, ...larger].map(block => offset(block)?.x);
		};
		expect(sample(false)).toEqual([13, 13, 13, 21, 21, 21]);
		expect(sample(true)).toEqual([14, 14, 14, 20, 20, 20]);
	});

	it('can distinguish display areas that are one grid cell apart', () => {
		const blocks = [
			createMockCodeBlock({ width: 50 * TEST_GRID_SIZE.vGrid, height: 6 * TEST_GRID_SIZE.hGrid }),
			createMockCodeBlock({ width: 43 * TEST_GRID_SIZE.vGrid, height: 7 * TEST_GRID_SIZE.hGrid }),
		];
		const { frame, pan } = setup({ blocks });
		frame(0);
		pan(40);
		const offset = frame(16)!;
		expect(blocks.map(block => offset(block)?.x)).toEqual([13, 21]);
	});

	it.each(['root', 'nested'] as const)(
		'keeps the %s visit ranking through edits and history restores, then replaces it on project open',
		scope => {
			const first = note(0, 'first', 8);
			const second = note(1, 'second', 10);
			const resized = note(1, 'second', 3);
			const projectWith = (notes: (typeof first)[]): typeof EMPTY_DEFAULT_PROJECT =>
				scope === 'root'
					? { ...EMPTY_DEFAULT_PROJECT, notes }
					: {
							...EMPTY_DEFAULT_PROJECT,
							execution: [
								{
									...EMPTY_DEFAULT_PROJECT,
									type: 'group',
									id: 2,
									name: 'notes',
									code: ['group notes', 'groupEnd'],
									entry: 'main',
									entryExposures: [],
									exposures: [],
									notes,
								},
							],
						};
			const { store, state, events, frame, pan } = setup({ project: projectWith([first, second]) });
			const findBlock = (name: string) => state.project.activeLevel.blocks.find(block => block.name === name)!;
			const enterNested = () => {
				if (scope === 'nested') events.dispatch('openProjectGroup', { codeBlock: findBlock('notes') });
			};
			const sample = (time: number) => {
				frame(time, true);
				pan(40);
				const offset = frame(time + 16)!;
				return ['first', 'second'].map(name => offset(findBlock(name))?.x);
			};
			enterNested();
			expect(sample(0)).toEqual(scope === 'root' ? [11, 23] : [13, 21]);

			store.projectTransactions.apply({ updates: [{ codeBlock: findBlock('second'), code: resized.code }] });
			const editedOffsets = scope === 'root' ? [11, 9] : [13, 9];
			expect(sample(32)).toEqual(editedOffsets);

			store.projectTransactions.restore(store.projectTransactions.capture());
			expect(sample(64)).toEqual(editedOffsets);

			events.dispatch('loadProject', { project: projectWith([first, resized]) });
			enterNested();
			expect(sample(96)).toEqual(scope === 'root' ? [17, 11] : [21, 13]);
		}
	);

	it('ranks the active level when the first grid arrives and keeps the ranking through later grid changes', () => {
		const { store, state, events, frame, pan } = setup({ blocks: [], withGrid: false });
		events.dispatch('loadProject', {
			project: { ...EMPTY_DEFAULT_PROJECT, notes: [note(0, 'first', 8), note(1, 'second', 10)] },
		});
		const first = state.project.activeLevel.blocks.find(block => block.name === 'first')!;
		const second = state.project.activeLevel.blocks.find(block => block.name === 'second')!;
		expect(first.width).toBe(0);

		setGridSize(state, events, TEST_GRID_SIZE);
		frame(0);
		pan(40);
		const initial = frame(16)!;
		expect([initial(first)?.x, initial(second)?.x]).toEqual([11, 23]);

		store.projectTransactions.apply({ updates: [{ codeBlock: second, code: note(1, 'second', 3).code }] });
		setGridSize(state, events, { vGrid: 9, hGrid: 18 });
		frame(32);
		pan(40);
		const changedGrid = frame(48)!;
		expect([changedGrid(first)?.x, changedGrid(second)?.x]).toEqual([11, 9]);
	});

	it('ranks the root and each group from settled sizes on every visit', () => {
		const { store, state, events, frame, pan } = setup({ blocks: [] });
		events.dispatch('loadProject', {
			project: {
				...EMPTY_DEFAULT_PROJECT,
				notes: [note(0, 'root', 8)],
				execution: [
					{
						...EMPTY_DEFAULT_PROJECT,
						type: 'group',
						id: 1,
						name: 'audio',
						code: ['group audio', 'groupEnd'],
						entry: 'main',
						entryExposures: [],
						exposures: [],
						notes: [note(2, 'firstChild', 10), note(3, 'secondChild', 12)],
					},
				],
			},
		});
		const { blocks } = state.project.activeLevel;
		const root = blocks.find(block => block.name === 'root')!;
		const group = blocks.find(block => block.name === 'audio')!;
		frame(0);
		pan(40);
		expect(frame(16)?.(root)).toEqual({ x: 17, y: 0 });

		const { blocks: children } = group.childLevel!;
		const first = children.find(block => block.name === 'firstChild')!;
		const second = children.find(block => block.name === 'secondChild')!;
		expect(first.width).toBe(0);
		store.projectTransactions.apply({ updates: [{ codeBlock: second, code: note(3, 'secondChild', 3).code }] });

		const sample = (time: number) => {
			frame(time, true);
			pan(40);
			const offset = frame(time + 16)!;
			return [offset(first)?.x, offset(second)?.x];
		};
		events.dispatch('openProjectGroup', { codeBlock: group });
		expect(sample(32)).toEqual([21, 13]);

		store.projectTransactions.apply({
			updates: [
				{ codeBlock: second, code: note(3, 'secondChild', 12).code },
				{ codeBlock: root, code: note(0, 'root', 80).code },
			],
		});
		expect(sample(64)).toEqual([21, 26]);

		events.dispatch('goToParentProjectGroup');
		frame(96, true);
		pan(40);
		expect(frame(112)?.(root)).toEqual({ x: 23, y: 0 });

		events.dispatch('openProjectGroup', { codeBlock: group });
		expect(sample(128)).toEqual([13, 21]);
	});

	it.each(['loaded', 'newly created'] as const)('uses the midpoint until revisiting an empty %s group', origin => {
		const groupSource = ['group audio', 'groupEnd'];
		const emptyGroup = {
			...EMPTY_DEFAULT_PROJECT,
			type: 'group' as const,
			id: 0,
			name: 'audio',
			code: groupSource,
			entry: 'main',
			entryExposures: [],
			exposures: [],
		};
		const { store, state, events, frame, pan } = setup({
			project: {
				...EMPTY_DEFAULT_PROJECT,
				execution: origin === 'loaded' ? [emptyGroup] : [],
			},
		});
		const root = state.project.activeLevel;
		const group =
			root.blocks.find(block => block.name === 'audio') ??
			store.projectTransactions.apply({
				inserts: [{ targetLevel: root, source: { code: groupSource, childLevel: { entries: [], blocks: [] } } }],
			}).insertedBlocks[0];
		events.dispatch('openProjectGroup', { codeBlock: group });
		const { insertedBlocks } = store.projectTransactions.apply({
			inserts: [
				{ targetLevel: group.childLevel!, source: note(1, 'short', 3) },
				{ targetLevel: group.childLevel!, source: note(2, 'tall', 12) },
			],
		});
		expect(insertedBlocks[0].height).toBeLessThan(insertedBlocks[1].height);
		const sample = (time: number) => {
			frame(time, true);
			pan(40);
			const offset = frame(time + 16)!;
			return insertedBlocks.map(block => offset(block)?.x);
		};
		expect(sample(0)).toEqual([17, 17]);
		events.dispatch('goToParentProjectGroup');
		events.dispatch('openProjectGroup', { codeBlock: group });
		expect(sample(32)).toEqual([13, 21]);
	});
});

describe('elastic viewport plugin', () => {
	it('lags, overshoots, and settles in both axes without altering logical positions', () => {
		const { state, small, large, frame, pan } = setup();
		expect(frame(0)).toBeUndefined();
		pan(34, -34);
		const start = frame(16);
		expect(start?.(small)).toEqual({ x: 11, y: -11 });
		expect(start?.(large)).toEqual({ x: 18, y: -18 });

		const catchUp = frame(96)!;
		const { x: smallX, y: smallY } = catchUp(small)!;
		const { x: largeX, y: largeY } = catchUp(large)!;
		expect(smallX).toBeGreaterThan(0);
		expect(smallX).toBeLessThan(largeX);
		expect(largeX).toBeLessThan(18);
		expect(smallY).toBeLessThan(0);
		expect(smallY).toBeGreaterThan(largeY);

		const smallOvershoot = frame(180);
		expect(smallOvershoot?.(small)).toEqual({ x: -1, y: 1 });
		expect(smallOvershoot?.(large)?.x).toBeGreaterThan(0);
		frame(246);
		const largeOvershoot = frame(326)?.(large)?.x;
		expect(largeOvershoot).toBeLessThan(0);
		expect(largeOvershoot).toBeGreaterThan(-4);
		for (let time = 406; time <= 886; time += 80) frame(time);
		expect(frame(900)).toBeUndefined();
		expect(small).toMatchObject({ x: 300, y: 100 });
		expect(state.viewport).toMatchObject({ x: 34, y: -34 });
	});

	it('uses elapsed time rather than the number of frames to settle', () => {
		const sample = (frameCount: number) => {
			const { small, large, frame, pan } = setup();
			frame(0);
			pan(40, 20);
			frame(20);
			for (let i = 1; i < frameCount; i++) frame(20 + (85 * i) / frameCount);
			const offset = frame(105);
			const smallOffset = offset?.(small);
			const smallCoordinates = smallOffset && { ...smallOffset };
			const largeOffset = offset?.(large);
			return { small: smallCoordinates, large: largeOffset && { ...largeOffset } };
		};
		const slower = sample(8);
		expect(slower.small).toBeDefined();
		expect(slower.large).toBeDefined();
		expect(slower).toEqual(sample(16));
	});

	it('limits the diagonal rendering displacement during a fast pan', () => {
		const { small, frame, pan } = setup();
		frame(0);
		pan(120, 120);
		const offset = frame(16)?.(small);
		expect(offset).toEqual({ x: 11, y: 11 });
	});

	it('skips distant blocks but keeps offsets for offscreen blocks that could enter view', () => {
		const { state, frame, pan, settle } = setup();
		const { width: viewportWidth, height: viewportHeight } = state.viewport;
		const width = 640;
		const height = 256;
		const panX = 80;
		const block = (x: number, y: number, creationIndex: number) =>
			createMockCodeBlock({ x, y, width, height, creationIndex });
		// The largest spring offset can bring the near block one pixel into view. The other blocks are just out of reach.
		const near = block(panX - width - 30, 100, 2);
		const far = [
			block(panX - width - 31, 100, 3),
			block(panX + viewportWidth + 31, 100, 4),
			block(200, -height - 31, 5),
			block(200, viewportHeight + 31, 6),
		];
		state.project.activeLevel.blocks.push(near, ...far);
		settle(near, ...far);
		frame(0);
		pan(panX);
		const offset = frame(16);
		expect(offset?.(near)).toEqual({ x: 31, y: 0 });
		for (const block of far) expect(offset?.(block)).toBeUndefined();
	});

	it('holds an entering block only when the viewport moves through manual panning', () => {
		const sample = (manual: boolean) => {
			const { state, frame, pan, manualPan, settle } = setup();
			const block = createMockCodeBlock({ x: state.viewport.width + 4, y: 100, width: 80, height: 64 });
			state.project.activeLevel.blocks.push(block);
			settle(block);
			frame(0);
			(manual ? manualPan : pan)(12);
			const offset = frame(16)?.(block)?.x ?? 0;
			return block.x - state.viewport.x + offset - state.viewport.width;
		};
		expect(sample(true)).toBe(0);
		expect(sample(false)).toBeLessThan(0);
	});

	it('discards held entries when a navigation frame suppresses offsets', () => {
		const { state, frame, manualPan, settle } = setup();
		const block = createMockCodeBlock({ x: state.viewport.width + 4, y: 100, width: 80, height: 64 });
		state.project.activeLevel.blocks.push(block);
		settle(block);
		frame(0);
		manualPan(12);
		expect(frame(16)?.(block)).toEqual({ x: 8, y: 0 });
		expect(frame(32, true)).toBeUndefined();
		expect(frame(48)).toBeUndefined();
	});

	it('preserves weight differences even when a sustained fast pan saturates the springs', () => {
		const { state, small, frame, pan, settle } = setup();
		const largest = createMockCodeBlock({ width: 640, height: 256, creationIndex: 3 });
		state.project.activeLevel.blocks.push(largest);
		settle(largest);
		frame(0);
		for (let i = 1; i < 18; i++) {
			pan(20);
			frame(i * (1000 / 60));
		}
		pan(20);
		const offset = frame(300);
		expect(offset?.(small)).toEqual({ x: 15, y: 0 });
		expect(offset?.(largest)).toEqual({ x: 31, y: 0 });
	});

	it('blends between response profiles for blocks with nearby sizes', () => {
		const sample = (width: number, height: number) => {
			const { small, frame, pan, settle } = setup();
			Object.assign(small, { width, height });
			settle(small);
			frame(0);
			pan(40);
			return frame(16)?.(small)?.x;
		};
		expect([sample(80, 48), sample(80, 64), sample(80, 80)]).toEqual([9, 13, 17]);
	});

	it('gives equally sized blocks the same lag regardless of their identity', () => {
		const { state, small, frame, pan, settle } = setup();
		const twin = createMockCodeBlock({ width: small.width, height: small.height, creationIndex: 3 });
		state.project.activeLevel.blocks.push(twin);
		settle(twin);
		frame(0);
		pan(40, 20);
		for (const time of [16, 64, 160]) {
			const offset = frame(time)!;
			// Copy the first result because the resolver reuses its offset object.
			const first = offset(small);
			const expected = first && { ...first };
			expect(offset(twin)).toEqual(expected);
		}
	});

	it('prepares revised blend weights from settled block dimensions and font grid', () => {
		const { state, small, frame, pan, settle } = setup();
		frame(0);
		pan(40);
		const offset = frame(16);
		expect(offset?.(small)).toEqual({ x: 13, y: 0 });

		Object.assign(small, { width: 144 });
		// Drawing only needs the prepared weights, not geometry that is still being settled.
		expect(offset?.(small)).toEqual({ x: 13, y: 0 });
		settle(small);
		expect(offset?.(small)).toEqual({ x: 17, y: 0 });

		state.viewport.vGrid *= 2;
		small.x *= 2;
		settle(small);
		expect(frame(32)).toBeUndefined();
		pan(40);
		expect(frame(48)?.(small)).toEqual({ x: 9, y: 0 });
	});

	it('prepares blends for settled blocks when entering a group after loading a project', () => {
		const { state, events, frame, pan } = setup();
		events.dispatch('loadProject', {
			project: {
				...EMPTY_DEFAULT_PROJECT,
				execution: [
					{
						...EMPTY_DEFAULT_PROJECT,
						type: 'group',
						id: 0,
						name: 'audio',
						code: ['group audio', 'groupEnd'],
						entry: 'main',
						entryExposures: [],
						exposures: [],
						execution: [{ type: 'module', id: 1, entry: 'main', code: ['module child', 'moduleEnd'] }],
					},
				],
			},
		});
		const group = state.project.activeLevel.blocks.find(block => block.name === 'audio')!;
		events.dispatch('openProjectGroup', { codeBlock: group });
		const child = state.project.activeLevel.blocks.find(block => block.name === 'child')!;
		frame(0);
		pan(40);
		expect(frame(16)?.(child)).toEqual({ x: 17, y: 0 });
	});

	it.each(['project change', 'font grid change', 'camera jump', 'long frame gap'] as const)(
		'clears residual motion on a %s',
		reason => {
			const { state, small, frame, pan } = setup();
			frame(0);
			pan(40);
			expect(frame(16)?.(small)).toBeDefined();
			let time = 32;
			switch (reason) {
				case 'project change':
					state.project.activeLevel = { ...state.project.activeLevel };
					pan(40);
					break;
				case 'font grid change':
					state.viewport.vGrid += 2;
					pan(40);
					break;
				case 'camera jump':
					pan(250);
					break;
				case 'long frame gap':
					time = 300;
					pan(40);
					break;
			}
			expect(frame(time)).toBeUndefined();
			pan(15);
			expect(frame(time + 16)?.(small)).toEqual({ x: 5, y: 0 });
		}
	);

	it('resets during camera suppression and springs on the next manual pan', () => {
		const { small, frame, pan } = setup();
		frame(0);
		pan(40);
		expect(frame(16)?.(small)).toBeDefined();
		pan(80);
		expect(frame(32, true)).toBeUndefined();
		expect(frame(48, true)).toBeUndefined();
		pan(15);
		expect(frame(64)?.(small)).toEqual({ x: 5, y: 0 });
	});

	it.each(['direct dragging', 'reduced motion'] as const)(
		'suppresses the effect during and immediately after %s',
		reason => {
			let reducedMotion = false;
			const { state, small, frame, pan } = setup({
				plugin: createElasticViewportPlugin({ prefersReducedMotion: () => reducedMotion }),
			});
			frame(0);
			pan(40);
			expect(frame(16)?.(small)).toBeDefined();

			const suppress = (enabled: boolean) => {
				if (reason === 'direct dragging') state.project.draggedCodeBlock = enabled ? small : undefined;
				if (reason === 'reduced motion') reducedMotion = enabled;
			};
			suppress(true);
			pan(20);
			expect(frame(32)).toBeUndefined();
			pan(20);
			expect(frame(48)).toBeUndefined();
			suppress(false);
			pan(20);
			expect(frame(64)).toBeUndefined();
			pan(15);
			expect(frame(80)?.(small)).toEqual({ x: 5, y: 0 });
		}
	);

	it('starts at rest at an existing camera position and ignores movement of a block itself', () => {
		const { small, frame, pan } = setup();
		pan(80, 40);
		expect(frame(0)).toBeUndefined();
		small.x += 40;
		expect(frame(16)).toBeUndefined();
	});

	it('uses the configured pan cap for blocks outside the default rendering reach', () => {
		const panOptions = { maxOffsetPixels: 80 };
		const plugin = createElasticViewportPlugin({ prefersReducedMotion: () => false, pan: panOptions });
		// Later edits to the caller's settings do not change the constructed plugin.
		panOptions.maxOffsetPixels = 24;
		const { state, frame, pan, settle } = setup({ plugin });
		// Larger than the opening sample, these blocks use the top pan profile.
		const near = createMockCodeBlock({ x: 120 - 384 - 40, y: 100, width: 384, height: 240 });
		const beyond = createMockCodeBlock({ x: near.x - 13, y: 100, width: 384, height: 240 });
		state.project.activeLevel.blocks.push(near, beyond);
		settle(near, beyond);
		frame(0);
		pan(120);
		const offset = frame(16);
		expect(offset?.(near)).toEqual({ x: 51, y: 0 });
		expect(offset?.(beyond)).toBeUndefined();
	});

	it('allows a bouncier pan response or critical damping without overshoot', () => {
		const sample = (dampingRatio: number) => {
			const { frame, pan, small } = setup({
				plugin: createElasticViewportPlugin({ prefersReducedMotion: () => false, spring: { dampingRatio } }),
			});
			frame(0);
			pan(48);
			const offsets = [];
			for (let time = 16; time <= 512; time += 16) offsets.push(frame(time)?.(small)?.x ?? 0);
			return offsets;
		};
		const bouncy = sample(0.25);
		const critical = sample(1);
		expect(critical[0]).toBeGreaterThan(0);
		expect(bouncy[0]).toBe(critical[0]);
		expect(Math.min(...bouncy)).toBeLessThan(-1);
		expect(Math.min(...critical)).toBe(0);
		expect(critical.at(-1)).toBe(0);
	});

	it.each(['pull', 'idle'] as const)('releases an entry at the configured %s threshold', reason => {
		const { state, frame, manualPan, settle } = setup({
			plugin: createElasticViewportPlugin({
				prefersReducedMotion: () => false,
				entry: { releaseDistancePixels: 24, idleReleaseMs: 32, frequency: 40 },
			}),
		});
		const block = createMockCodeBlock({ x: state.viewport.width + 4, y: 100, width: 80, height: 64 });
		state.project.activeLevel.blocks.push(block);
		settle(block);
		const visibleDepth = (time: number) =>
			state.viewport.x + state.viewport.width - block.x - (frame(time)?.(block)?.x ?? 0);
		frame(0);
		manualPan(12);
		expect(visibleDepth(16)).toBe(0);
		if (reason === 'pull') {
			manualPan(32);
			expect(visibleDepth(32)).toBeGreaterThan(0);
		} else {
			expect(visibleDepth(47)).toBe(0);
			expect(visibleDepth(48)).toBe(0);
			expect(visibleDepth(80)).toBeGreaterThan(0);
		}
	});

	it('applies the configured camera-step and frame-gap guards independently', () => {
		const { frame, pan, small } = setup({
			plugin: createElasticViewportPlugin({
				prefersReducedMotion: () => false,
				maxCameraStepPixels: 55,
				maxFrameGapMs: 45,
			}),
		});
		frame(0);
		pan(55);
		expect(frame(16)?.(small)?.x).toBeGreaterThan(0);
		pan(56);
		expect(frame(32)).toBeUndefined();
		pan(20);
		expect(frame(77)?.(small)?.x).toBeGreaterThan(0);
		pan(20);
		expect(frame(123)).toBeUndefined();
	});

	it('owns isolated state per installation and unregisters drawing and layout notifications on disposal', () => {
		const plugin = createElasticViewportPlugin({ prefersReducedMotion: () => false });
		const first = setup({ plugin });
		const second = setup({ plugin });
		first.frame(0);
		second.frame(0);
		first.pan(40);
		second.pan(-20);
		expect(first.frame(16)?.(first.small)).toEqual({ x: 13, y: 0 });
		expect(second.frame(16)?.(second.small)).toEqual({ x: -6, y: 0 });

		const listeners = first.emitter.listenerCount('codeBlockLayoutsChanged');
		first.dispose();
		expect(first.emitter.listenerCount('codeBlockLayoutsChanged')).toBe(listeners - 1);
		expect(first.frame(32)).toBeUndefined();
		expect(second.frame(32)?.(second.small)?.x).toBeLessThan(0);
	});
});
