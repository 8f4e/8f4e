import { BASE_COLORS, isPaletteColor, type PaletteConfig, resolvePalette } from '@8f4e/editor-palette';
import type { EditorConfig, EditorConfigSchemaContribution, State } from '@8f4e/editor-state-types';
import { DEFAULT_FONT, FONT_NAMES, type Font } from '@8f4e/sprite-generator';
import type { StateManager } from '@8f4e/state-manager';

const fontSchemaContribution: EditorConfigSchemaContribution = {
	root: 'font',
	schema: { type: 'string', enum: FONT_NAMES },
};

const colorSchemaContribution: EditorConfigSchemaContribution = {
	root: 'color',
	schema: {
		type: 'object',
		properties: Object.fromEntries(BASE_COLORS.map(name => [name, { type: 'string' }])),
		additionalProperties: false,
	},
	validateValue: (entry, schema) => {
		if (schema.type === 'string' && !isPaletteColor(entry.value)) {
			return `@config ${entry.path}: invalid color value '${entry.value}'`;
		}

		return undefined;
	},
};

export function registerWebUiConfig(store: StateManager<State>): void {
	store.set('editorConfigSchemaContributions', {
		...store.getState().editorConfigSchemaContributions,
		'builtin:font': fontSchemaContribution,
		'builtin:color': colorSchemaContribution,
	});
}

/** Choose the renderer font without modifying resolved project configuration. */
export function getAppearanceFont(
	state: Pick<State, 'appearance' | 'editorConfig'>,
	defaultFont: Font = DEFAULT_FONT
): Font {
	return ((state.appearance.fontOverride ?? state.editorConfig.font) as Font | undefined) ?? defaultFont;
}

export function getConfiguredPalette(config: EditorConfig) {
	return resolvePalette(config.color as PaletteConfig | undefined);
}
