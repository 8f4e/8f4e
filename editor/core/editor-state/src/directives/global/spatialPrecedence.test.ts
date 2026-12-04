import { EventEmitter } from 'node:events';
import { TEST_GRID_SIZE } from '@8f4e/editor-state-testing';
import type { ProjectObjectModel } from '@8f4e/language-spec';
import { parseProjectSource } from '@8f4e/project-preparser';
import { afterEach, describe, expect, it } from 'vitest';
import initState from '~/__tests__/helpers/configState';
import { applyCodeBlockSourceEdits, resolveConfigValue, serializeToProject, setGridSize } from '../../index';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length) cleanups.pop()!();
});

function setup(source: string) {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, {
		callbacks: {},
		editorConfigSchemaContributions: { test: { root: 'testSetting', schema: { type: 'string', enum: ['sample'] } } },
	});
	setGridSize(store.getState(), events, TEST_GRID_SIZE);
	cleanups.push(store.dispose);
	const load = (project: string | ProjectObjectModel) =>
		events.dispatch('loadProject', { project: typeof project === 'string' ? parseProjectSource(project) : project });
	load(source);
	events.dispatch('enterEditMode');
	return { store, state: store.getState(), events, load };
}

const twoNotes = `8f4e/v1
note left
; @pos 0 0
; @config export.fileName left
noteEnd
note right
; @pos 80 0
; @config export.fileName right
noteEnd`;

it('replaces only its own error contribution when source directives change', () => {
	const test = setup('8f4e/v1\nnote valid\nnoteEnd');
	const errors = [{ codeBlockId: 0, lineNumber: 0, message: 'Plugin error' }];
	test.store.set('codeErrors.custom', errors);
	test.load('8f4e/v1\nnote invalid\n; @config unknown.path value\nnoteEnd');
	expect(test.state.codeErrors['runtime-directives'].length).toBeGreaterThan(0);
	expect(test.state.codeErrors.custom).toBe(errors);
	test.load('8f4e/v1\nnote valid\nnoteEnd');
	expect(test.state.codeErrors['runtime-directives']).toEqual([]);
	expect(test.state.codeErrors.custom).toBe(errors);
});

describe('spatial configuration precedence', () => {
	it.each([
		{ name: 'horizontal position before vertical position', first: '20 -10', second: '0 10', winner: 'first' },
		{ name: 'vertical position at the same horizontal position', first: '0 10', second: '0 -10', winner: 'first' },
		{ name: 'creation order at the same grid position', first: '0 0', second: '0 0', winner: 'second' },
	])('uses $name independently of drawing order', ({ first, second, winner }) => {
		const { state, store, load } = setup(`8f4e/v1
note first
; @pos ${first}
; @config export.fileName first
noteEnd
note second
; @pos ${second}
; @config export.fileName second
noteEnd`);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe(winner);
		const blocks = state.project.rootLevel.blocks;
		const reversed = [...blocks].reverse();
		blocks.splice(0, blocks.length, ...reversed);
		store.set('project.activeLevel.blocks', blocks);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe(winner);
		expect(blocks).toEqual(reversed);
		load(serializeToProject(state));
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe(winner);
	});

	it('uses spatial order across block types before and after snapshot reload', () => {
		const { state, load } = setup(`8f4e/v1
note right
; @pos 20 0
; @config export.fileName right
noteEnd
entry main
module left
; @pos -20 0
; @config export.fileName left
moduleEnd
entryEnd`);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('right');
		load(serializeToProject(state));
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('right');
	});

	it('combines different paths and applies directives in source order, skipping invalid values', () => {
		const { state } = setup(`8f4e/v1
note right
; @pos 20 0
; @config export.fileName first
; @config export.fileName second
; @config export.fileName last
; @config testSetting invalid
noteEnd
note left
; @pos 0 0
; @config export.fileName left
; @config testSetting sample
noteEnd`);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('last');
		expect(state.editorConfig.testSetting).toBe('sample');
		expect(state.codeErrors['runtime-directives']).toEqual([
			expect.objectContaining({ lineNumber: 5, message: expect.stringContaining("invalid value 'invalid'") }),
		]);
	});

	it('refreshes precedence after a position-only source edit', () => {
		const { state, store } = setup(twoNotes);
		const original = store.projectTransactions.capture();
		const left = state.project.rootLevel.blocks.find(block => block.name === 'left')!;
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('right');
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: left, code: left.code.map(line => line.replace('@pos 0 0', '@pos 100 0')) },
		]);
		expect({ x: left.gridX, y: left.gridY }).toEqual({ x: 100, y: 0 });
		expect({ x: left.x, y: left.y }).toEqual({ x: 100 * state.viewport.vGrid, y: 0 });
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('left');
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: left, code: left.code.map(line => line.replace('@pos 100 0', '@pos 100 -')) },
		]);
		expect({ x: left.gridX, y: left.gridY }).toEqual({ x: 100, y: 0 });
		expect({ x: left.x, y: left.y }).toEqual({ x: 100 * state.viewport.vGrid, y: 0 });
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('left');
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: left, code: left.code.map(line => line.replace('@pos 100 -', '@pos 100 0')) },
		]);
		const moved = store.projectTransactions.capture();
		store.projectTransactions.restore(original);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('right');
		store.projectTransactions.restore(moved);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('left');
	});

	it('keeps precedence on selection and updates it when a drag completes', () => {
		const { state, events, load } = setup(twoNotes);
		const left = state.project.rootLevel.blocks.find(block => block.name === 'left')!;
		const pointer = {
			x: left.x - state.viewport.x + 1,
			y: left.y - state.viewport.y + 1,
			movementX: 0,
			movementY: 0,
			buttons: 1,
			stopPropagation: false,
			canvasWidth: 800,
			canvasHeight: 600,
			altKey: false,
		};
		events.dispatch('pointerdown', pointer);
		expect(state.project.rootLevel.blocks.at(-1)).toBe(left);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('right');
		events.dispatch('pointerup');
		events.dispatch('pointerdown', pointer);
		events.dispatch('pointermove', { ...pointer, movementX: 100 * state.viewport.vGrid });
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('right');
		events.dispatch('pointerup');
		expect(left.gridX).toBe(100);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('left');
		load(serializeToProject(state));
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('left');
	});

	it('orders nested groups locally and keeps each subtree in its parent position', () => {
		const { state, store, events, load } = setup(`8f4e/v1
note rootRight
; @pos 20 0
; @config export.fileName rootRight
noteEnd
entry main
group outer
; @pos 10 0
; @config export.fileName outer
note childRight
; @pos 1000 0
; @config export.fileName childRight
noteEnd
entry main
group inner
; @pos 0 0
; @config export.fileName inner
note leaf
; @pos 2000 0
; @config export.fileName leaf
noteEnd
entry main
entryEnd
groupEnd
entryEnd
groupEnd
entryEnd`);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('rootRight');
		const outer = state.project.rootLevel.blocks.find(block => block.name === 'outer')!;
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: outer, code: outer.code.map(line => line.replace('@pos 10 0', '@pos 30 0')) },
		]);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('childRight');
		events.dispatch('openProjectGroup', { codeBlock: outer });
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('childRight');
		const childRight = state.project.activeLevel.blocks.find(block => block.name === 'childRight')!;
		applyCodeBlockSourceEdits(store, [
			{ codeBlock: childRight, code: childRight.code.map(line => line.replace('@pos 1000 0', '@pos -10 0')) },
		]);
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('leaf');
		events.dispatch('goToParentProjectGroup');
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('leaf');
		load(serializeToProject(state));
		expect(resolveConfigValue(state, '', 'export.fileName')).toBe('leaf');
	});
});
