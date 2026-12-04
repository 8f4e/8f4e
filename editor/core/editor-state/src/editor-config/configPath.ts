import type { EditorConfig, EditorConfigValue } from '@8f4e/editor-state-types';
import isPlainObject from '../utils/isPlainObject';

export function readConfigPath(config: EditorConfig | undefined, path: string): EditorConfigValue | undefined {
	let current: EditorConfigValue | undefined = config;
	for (const part of path.split('.')) {
		if ((!isPlainObject(current) && !Array.isArray(current)) || !Object.hasOwn(current, part)) return undefined;
		current = (current as Record<string, EditorConfigValue>)[part];
	}
	return current;
}

export function setPathValue(target: Record<string, unknown>, path: string, value: EditorConfigValue): void {
	const segments = path.split('.');
	const leafSegment = segments[segments.length - 1];
	let current = target;

	for (let i = 0; i < segments.length - 1; i++) {
		const segment = segments[i];
		const existing = current[segment];

		if (!isPlainObject(existing)) {
			const next: Record<string, unknown> = {};
			current[segment] = next;
			current = next;
			continue;
		}

		current = existing;
	}

	current[leafSegment] = value;
}

export function setEditorConfigPath(config: EditorConfig, path: string, value: EditorConfigValue): void {
	setPathValue(config, path, value);
}
