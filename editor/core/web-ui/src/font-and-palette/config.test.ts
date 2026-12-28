import { EventEmitter } from 'node:events';
import { BASE_COLORS, resolvePalette } from '@8f4e/editor-palette';
import { configDirectivePlugin } from '@8f4e/editor-plugin-config-directive';
import initState, { applyCodeBlockSourceEdits, EMPTY_DEFAULT_PROJECT } from '@8f4e/editor-state';
import type { EventDispatcher } from '@8f4e/editor-state-types';
import { DEFAULT_FONT, FONT_NAMES } from '@8f4e/sprite-generator';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getAppearanceFont, getConfiguredPalette, registerWebUiConfig } from './config';

describe('web-ui configuration', () => {
	let store: ReturnType<typeof initState>;
	let events: EventDispatcher;
	beforeEach(() => {
		const emitter = new EventEmitter();
		events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
		store = initState(events, { callbacks: {} });
		configDirectivePlugin.setup({ store });
		registerWebUiConfig(store);
	});
	afterEach(() => store.dispose());
	const load = (...settings: string[]) => {
		events.dispatch('loadProject', {
			project: {
				...EMPTY_DEFAULT_PROJECT,
				notes: [{ id: 0, code: ['note settings', ...settings.map(setting => `; @config ${setting}`), 'noteEnd'] }],
			},
		});
		return store.getState();
	};

	it('supplies rendering defaults without adding them to project configuration', () => {
		const state = store.getState();
		expect(getAppearanceFont(state)).toBe(DEFAULT_FONT);
		expect(getConfiguredPalette(state.editorConfig)).toEqual(resolvePalette());
		expect(state.editorConfig).toEqual({});
	});

	it('rejects overlapping registrations and keeps the original font and color rules', () => {
		expect(() => store.registerConfigSchemas({ hostFont: { root: 'font', schema: { type: 'string' } } })).toThrow(
			"it overlaps 'font', already owned by 'font'"
		);
		expect(() =>
			store.registerConfigSchemas({ hostColor: { root: 'color.primary', schema: { type: 'string' } } })
		).toThrow("it overlaps 'color', already owned by 'color'");

		const state = load('font x11miscfixed6x10', 'color.primary #123456');
		expect(state.editorConfig).toEqual({ font: 'x11miscfixed6x10', color: { primary: '#123456' } });
		expect(state.codeErrors['runtime-directives']).toEqual([]);
	});

	it.each(FONT_NAMES)('accepts the supported font %s from project source', font => {
		const state = load(`font ${font}`);
		expect(state.editorConfig.font).toBe(font);
		expect(getAppearanceFont(state)).toBe(font);
		expect(state.codeErrors['runtime-directives']).toEqual([]);
	});

	it.each([
		['tiny', 'x11miscfixed6x10'],
		['small', 'pixelcode6x12'],
		['medium', 'ibmvga8x16'],
		['large', 'terminus12x24bold'],
	])('resolves %s to %s while retaining the authored alias', (alias, font) => {
		const state = load(`font ${alias}`);
		expect(state.editorConfig.font).toBe(alias);
		expect(getAppearanceFont(state, 'spleen16x32')).toBe(font);
		expect(state.codeErrors['runtime-directives']).toEqual([]);
	});

	it.each(['eaglespcgaalt38x8', 'notjammonoprophet8x8', 'notjammonocrooked8x8', 'unsciifantasy8x8'])(
		'falls back to the default when project source names removed font %s',
		font => {
			const state = load(`font ${font}`);
			expect(state.editorConfig.font).toBeUndefined();
			expect(getAppearanceFont(state)).toBe(DEFAULT_FONT);
			expect(state.codeErrors['runtime-directives'][0]?.message).toContain(`@config font: invalid value '${font}'`);
		}
	);

	it('uses schema diagnostics for unsupported fonts and misspelled paths', () => {
		const state = load('font terminus8x16bld', 'color.fill.waveform #fff', 'color.primar #fff');
		expect(state.codeErrors['runtime-directives'].map(error => error.message)).toEqual([
			"@config font: invalid value 'terminus8x16bld' Did you mean 'terminus8x16bold'?",
			"@config: unknown config path 'color.fill.waveform'",
			"@config: unknown config path 'color.primar' Did you mean 'color.primary'?",
		]);
	});

	it.each(['#abc', '#112233', 'rgba(1,2,3,0.6)'])('accepts the shared base colors with value %s', value => {
		const state = load(...BASE_COLORS.map(name => `color.${name} ${value}`));
		expect(state.editorConfig.color).toEqual(Object.fromEntries(BASE_COLORS.map(name => [name, value])));
		expect(state.codeErrors['runtime-directives']).toEqual([]);
	});

	it.each(['???', '#12345', 'red', 'rgba(0,0,0,2)'])('rejects invalid base colors: %s', value => {
		const state = load(`color.ink ${value}`);
		expect(state.codeErrors['runtime-directives'][0]?.message).toBe(
			`@config color.ink: invalid color value '${value}'`
		);
	});

	it('resolves settings through project loading, editing, and replacement', () => {
		const state = load('font x11miscfixed6x10', 'color.primary #123456');
		expect(state.editorConfig).toEqual({ font: 'x11miscfixed6x10', color: { primary: '#123456' } });
		expect(state.codeErrors['runtime-directives']).toEqual([]);
		const codeBlock = state.project.rootLevel.blocks.find(block => block.name === 'settings')!;
		applyCodeBlockSourceEdits(store, [
			{ codeBlock, code: ['note settings', '; @config font huge', '; @config color.primary ???', 'noteEnd'] },
		]);
		expect(state.editorConfig).toEqual({});
		expect(state.codeErrors['runtime-directives'].map(error => error.lineNumber)).toEqual([1, 2]);
		events.dispatch('loadProject', { project: EMPTY_DEFAULT_PROJECT });
		expect(state.editorConfig).toEqual({});
		expect(state.codeErrors['runtime-directives']).toEqual([]);
	});
});
