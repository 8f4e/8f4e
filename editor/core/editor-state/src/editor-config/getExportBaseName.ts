import type { State } from '@8f4e/editor-state-types';
import { EXPORT_FILE_NAME_CONFIG_PATH } from './exportFileName';
import { resolveConfigValue } from './resolveConfigValue';

export default function getExportBaseName(state: State): string {
	const exportFileName = resolveConfigValue(state, '', EXPORT_FILE_NAME_CONFIG_PATH);
	if (typeof exportFileName !== 'string' || !exportFileName) {
		return 'project';
	}
	return exportFileName.replace(/\.(wasm|8f4e)$/, '');
}
