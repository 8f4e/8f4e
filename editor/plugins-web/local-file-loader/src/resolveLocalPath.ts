/** Decode one segment at a time so an encoded separator can never change the folder hierarchy. */
export function decodePath(path: string): string[] {
	const segments = (path.endsWith('/') ? path.slice(0, -1) : path).split('/').map(decodeURIComponent);
	if (
		!/^[a-zA-Z0-9_-]+$/.test(segments[0]) ||
		segments.some(name => !name || name === '.' || name === '..' || /[/\\\0]/.test(name))
	) {
		throw new Error('Invalid local path');
	}
	return segments;
}

type LocalSource = { error: string } | { directoryPath: string; selectedPath?: string; browse: boolean };

/** A directory is a picker starting point. Only a file reference supplies bytes. */
export function resolveLocalSource(args: readonly string[]): LocalSource {
	const [, path, option] = args;
	const browse = option === 'browse';
	if (args.length < 2 || args.length > 3 || (option !== undefined && !browse)) {
		return { error: '@loadLocal requires <configPath> <alias/path> [browse]' };
	}
	try {
		const segments = decodePath(path);
		const reference = segments.map(encodeURIComponent).join('/');
		if (path.endsWith('/') && browse) return { directoryPath: reference + '/', browse };
		if (!path.endsWith('/') && segments.length > 1) {
			return { directoryPath: reference.slice(0, reference.lastIndexOf('/') + 1), selectedPath: reference, browse };
		}
	} catch {
		// Invalid escapes and invalid segments share the same source diagnostic.
	}
	return { error: `@loadLocal: invalid local path '${path}'` };
}
