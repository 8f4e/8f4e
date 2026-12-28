import { BASE_COLORS, isPaletteColor, type PaletteConfig, resolvePalette } from '@8f4e/editor-palette';
import type {
	EditorConfig,
	EditorConfigSchemaContribution,
	RegisterEditorConfigSchemas,
	State,
} from '@8f4e/editor-state-types';
import { DEFAULT_FONT, FONT_NAMES, type Font } from '@8f4e/sprite-generator';

// Only the catalog's canonical names participate in keyboard font cycling.
const fontSettings = new Map<string, Font>([
	...FONT_NAMES.map((font): [string, Font] => [font, font]),
	['tiny', 'x11miscfixed6x10'],
	['small', 'pixelcode6x12'],
	['medium', 'ibmvga8x16'],
	['large', 'terminus12x24bold'],
]);

const fontSchemaContribution: EditorConfigSchemaContribution = {
	root: 'font',
	schema: { type: 'string', enum: [...fontSettings.keys()] },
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
	const name = state.appearance.fontOverride ?? state.editorConfig.font;
	if (typeof name !== 'string') return defaultFont;
	return fontSettings.get(name) ?? defaultFont;
}

export function getConfiguredPalette(config: EditorConfig) {
	return resolvePalette(config.color as PaletteConfig | undefined);
}
