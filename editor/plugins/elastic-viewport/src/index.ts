import type {
	CodeBlockOffsetResolver,
	CodeBlockPositionEffect,
	EditorCodeBlock,
	EditorPlugin,
	ProjectLevel,
} from '@8f4e/editor-core';
import { type AreaRank, createAreaRanking, walkLevelsByOwner } from './area-ranking';
import { createEntryMotion } from './entry-motion';
import {
	type ElasticViewportPluginOptions,
	type ResolvedElasticViewportOptions,
	resolveElasticViewportOptions,
} from './options';
import { createViewportSpring, createViewportSpringSolver, resetViewportSpring, type ViewportSpring } from './spring';

export type {
	ElasticViewportEntryOptions,
	ElasticViewportPanOptions,
	ElasticViewportPluginOptions,
	ElasticViewportSizeProfile,
	ElasticViewportSpringOptions,
} from './options';

interface SpringBlend {
	gridCells: number;
	rank: AreaRank | undefined;
	from: ViewportSpring;
	to: ViewportSpring;
	fromWeight: number;
	toWeight: number;
}

function blockArea(block: EditorCodeBlock, cellArea: number): number {
	return (block.width * block.height) / cellArea;
}

function createPositionEffect(options: ResolvedElasticViewportOptions) {
	const {
		prefersReducedMotion,
		maxFrameGapMs,
		maxCameraStepPixels,
		pan,
		spring: springOptions,
		entry: entryOptions,
	} = options;
	const { sizeProfiles, maxOffsetPixels } = pan;
	const maxCameraStepSquared = maxCameraStepPixels ** 2;
	const reach = Math.ceil(maxOffsetPixels * Math.max(...sizeProfiles.map(profile => profile.influence)));
	// Keep shared responses current so blocks can start using them as soon as they approach the viewport.
	const springProfiles = sizeProfiles.map(profile => ({
		...profile,
		spring: createViewportSpring(),
		advance: createViewportSpringSolver(profile.frequency, maxOffsetPixels, springOptions),
	}));
	const blendsByBlock = new WeakMap<EditorCodeBlock, SpringBlend>();
	const entry = createEntryMotion(entryOptions, springOptions);
	let previousLevel: ProjectLevel | undefined;
	let previousTime: number | undefined;
	let viewportX = 0;
	let viewportY = 0;
	let viewportWidth = 0;
	let viewportHeight = 0;
	let vGrid = 0;
	let hGrid = 0;
	let wasInteractionSuppressed = false;
	let moving = false;
	let pendingCameraChange: 'pan' | 'jump' | undefined;
	let useEntryMotion = false;
	let hasSharedOffset = false;
	let left = 0;
	let right = 0;
	let top = 0;
	let bottom = 0;
	const onViewportChanged = ({ source }: { source?: 'navigation' | 'pan' }) => {
		// Don't treat a frame containing both a jump and a pan as a continuous pan.
		pendingCameraChange = source === 'pan' && pendingCameraChange !== 'jump' ? 'pan' : 'jump';
	};

	const getFixedProfilePosition = (area: number): number => {
		const upper = springProfiles.findIndex(profile => profile.gridCells >= area);
		if (upper === -1) return springProfiles.length - 1;
		if (upper === 0) return 0;
		const from = springProfiles[upper - 1].gridCells;
		return upper - 1 + (area - from) / (springProfiles[upper].gridCells - from);
	};
	const prepareBlends = (blocks: readonly EditorCodeBlock[], cellArea: number, rank: AreaRank | undefined) => {
		for (const block of blocks) {
			const gridCells = blockArea(block, cellArea);
			const previous = blendsByBlock.get(block);
			if (previous?.gridCells === gridCells && previous.rank === rank) continue;
			const profilePosition = rank ? rank(gridCells) * (springProfiles.length - 1) : getFixedProfilePosition(gridCells);
			const lower = Math.floor(profilePosition);
			const upper = Math.ceil(profilePosition);
			const from = springProfiles[lower];
			const to = springProfiles[upper];
			const mix = profilePosition - lower;
			blendsByBlock.set(block, {
				gridCells,
				rank,
				from: from.spring,
				to: to.spring,
				fromWeight: (1 - mix) * from.influence,
				toWeight: mix * to.influence,
			});
		}
	};

	// The renderer consumes each offset before resolving the next block.
	const offset = { x: 0, y: 0 };
	const resolveOffset: CodeBlockOffsetResolver = block => {
		if (block.x >= right || block.y >= bottom || block.x + block.width <= left || block.y + block.height <= top) return;
		offset.x = 0;
		offset.y = 0;
		if (hasSharedOffset) {
			const blend = blendsByBlock.get(block);
			if (blend) {
				const { from, to, fromWeight, toWeight } = blend;
				// Keep glyphs and decorations aligned on whole pixels without rounding the simulation or its blend.
				offset.x = Math.round(from.x * fromWeight + to.x * toWeight) || 0;
				offset.y = Math.round(from.y * fromWeight + to.y * toWeight) || 0;
			}
		}
		if (useEntryMotion) entry.resolve(block, offset);
		return offset.x || offset.y ? offset : undefined;
	};

	const effect: CodeBlockPositionEffect = (state, frameTime, suppressOffsets) => {
		const { viewport, project } = state;
		const { activeLevel, draggedCodeBlock } = project;
		const previousX = viewportX;
		const previousY = viewportY;
		const elapsedMs = previousTime === undefined ? 0 : frameTime - previousTime;
		const dx = viewport.x - previousX;
		const dy = viewport.y - previousY;
		const moved = dx !== 0 || dy !== 0;
		const resized = viewport.width !== viewportWidth || viewport.height !== viewportHeight;
		const manualPan = moved && pendingCameraChange === 'pan' && !resized;
		if (resized || pendingCameraChange === 'jump' || (moved && !manualPan)) entry.reset();
		pendingCameraChange = undefined;
		const interactionSuppressed = prefersReducedMotion() || draggedCodeBlock !== undefined;
		const reset =
			previousTime === undefined ||
			activeLevel !== previousLevel ||
			viewport.vGrid !== vGrid ||
			viewport.hGrid !== hGrid ||
			elapsedMs < 0 ||
			elapsedMs > maxFrameGapMs ||
			dx ** 2 + dy ** 2 > maxCameraStepSquared ||
			suppressOffsets ||
			interactionSuppressed ||
			wasInteractionSuppressed;

		previousLevel = activeLevel;
		previousTime = frameTime;
		viewportX = viewport.x;
		viewportY = viewport.y;
		viewportWidth = viewport.width;
		viewportHeight = viewport.height;
		vGrid = viewport.vGrid;
		hGrid = viewport.hGrid;
		wasInteractionSuppressed = interactionSuppressed;

		if (reset) {
			if (moving) for (const { spring } of springProfiles) resetViewportSpring(spring);
			moving = false;
			entry.reset();
			return;
		}
		useEntryMotion = manualPan || entry.hasMotion();
		if (!moving && !moved && !useEntryMotion) return;
		if (useEntryMotion) entry.beginFrame(previousX, previousY, viewport, frameTime, elapsedMs, manualPan);

		moving = false;
		hasSharedOffset = false;
		const elapsedSeconds = elapsedMs / 1000;
		for (const { spring, advance, influence } of springProfiles) {
			if (advance(spring, elapsedSeconds, dx, dy)) moving = true;
			if (Math.max(Math.abs(spring.x), Math.abs(spring.y)) * influence >= 0.5) hasSharedOffset = true;
		}
		if (!hasSharedOffset && !useEntryMotion) return;
		// Entry motion only applies to logically visible blocks. Only ordinary lag can draw an offscreen block.
		left = viewport.x - reach;
		right = viewport.x + viewport.width + reach;
		top = viewport.y - reach;
		bottom = viewport.y + viewport.height + reach;
		return resolveOffset;
	};
	return { effect, prepareBlends, onViewportChanged };
}

/** Creates a render-only elastic viewport effect, with motion preference supplied by the host. */
export function createElasticViewportPlugin(options: ElasticViewportPluginOptions): EditorPlugin {
	const tuning = resolveElasticViewportOptions(options);
	const projectRelative = options.pan?.sizeProfiles === undefined;
	return {
		id: 'elastic-viewport',
		setup: ({ store, events, layout, renderRegistry }) => {
			const state = store.getState();
			const { project, viewport } = state;
			const { effect, prepareBlends, onViewportChanged } = createPositionEffect(tuning);
			const ranksByOwner = new Map<string, AreaRank>();
			const ranksByLevel = new WeakMap<ProjectLevel, AreaRank>();
			let snapshotPending = false;
			const refresh = ({ level, codeBlocks }: { level: ProjectLevel; codeBlocks: readonly EditorCodeBlock[] }) => {
				prepareBlends(codeBlocks, Math.max(1, viewport.vGrid * viewport.hGrid), ranksByLevel.get(level));
			};
			const refreshActive = () => refresh({ level: project.activeLevel, codeBlocks: project.activeLevel.blocks });
			const takeSnapshot = () => {
				if (!snapshotPending || viewport.vGrid <= 0 || viewport.hGrid <= 0) return;
				snapshotPending = false;
				const levels = [...walkLevelsByOwner(project.rootLevel)];
				// Only the active level is guaranteed to have settled on the current grid.
				layout.refreshBlocks(levels.flatMap(([, level]) => (level === project.activeLevel ? [] : level.blocks)));
				const cellArea = viewport.vGrid * viewport.hGrid;
				ranksByOwner.clear();
				for (const [owner, level] of levels) {
					const rank = createAreaRanking(level.blocks.map(block => blockArea(block, cellArea)));
					if (!rank) continue;
					ranksByOwner.set(owner, rank);
					ranksByLevel.set(level, rank);
				}
				refreshActive();
			};
			const cancelPendingSnapshot = () => {
				snapshotPending = false;
			};
			const onProjectChange = () => {
				if (state.projectChange.kind === 'replace') {
					snapshotPending = true;
					takeSnapshot();
				} else if (state.projectChange.kind === 'restore' && !snapshotPending) {
					// Undo/redo creates new level objects, but does not open a new project.
					for (const [owner, level] of walkLevelsByOwner(project.rootLevel)) {
						const rank = ranksByOwner.get(owner);
						if (rank) ranksByLevel.set(level, rank);
					}
					refreshActive();
				}
			};
			if (projectRelative) {
				snapshotPending = state.projectChange.revision > 0;
				takeSnapshot();
				store.subscribe('projectChange', onProjectChange);
				events.on('projectWillReplace', cancelPendingSnapshot);
				events.on('gridSizeChanged', takeSnapshot);
			}
			refreshActive();
			events.on('codeBlockLayoutsChanged', refresh);
			events.on('viewportChanged', onViewportChanged);
			const unregister = renderRegistry.registerCodeBlockPositionEffect(effect);
			return () => {
				if (projectRelative) {
					store.unsubscribe('projectChange', onProjectChange);
					events.off('projectWillReplace', cancelPendingSnapshot);
					events.off('gridSizeChanged', takeSnapshot);
				}
				events.off('codeBlockLayoutsChanged', refresh);
				events.off('viewportChanged', onViewportChanged);
				unregister();
			};
		},
	};
}
