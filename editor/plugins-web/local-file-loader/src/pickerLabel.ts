import { decodePath } from './resolveLocalPath';

/** Display one decoded name, keeping the trailing slash for folders. */
export function pickerRowLabel(path: string): string {
	const name = decodePath(path).at(-1)!;
	return path.endsWith('/') ? `${name}/` : name;
}
