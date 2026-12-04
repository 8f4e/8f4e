import { BASE_COLORS, isPaletteColor, type PaletteConfig, resolvePalette } from '@8f4e/editor-palette';
import type {
	EditorConfig,
	EditorConfigSchemaContribution,
	RegisterEditorConfigSchemas,
	State,
} from '@8f4e/editor-state-types';
import { DEFAULT_FONT, FONT_NAMES, type Font } from '@8f4e/sprite-generator';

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
		if (schema.type === 'string' && typeof entry.value === 'string' && !isPaletteColor(entry.value)) {
			return `${entry.diagnosticLabel} ${entry.path}: invalid color value '${entry.value}'`;
		}

		return undefined;
	},
};

export function registerWebUiConfig(store: { registerConfigSchemas: RegisterEditorConfigSchemas }): void {
	store.registerConfigSchemas({
		font: fontSchemaContribution,
		color: colorSchemaContribution,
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
