export type DirectoryManifestFile = { path: string; label?: string };

function resolveDirectoryFile(directory: URL, path: string): URL | undefined {
	if (!directory.pathname.endsWith('/') || !path || path.startsWith('/') || /[\\?#]/.test(path) || URL.canParse(path)) {
		return undefined;
	}

	// Whitespace separates directive arguments, and bracketed long-argument references are reserved.
	const file = new URL(path.replace(/[\s[\]\p{Cc}]/gu, encodeURIComponent), directory);
	if (file.host !== directory.host || !file.pathname.startsWith(directory.pathname) || file.pathname.endsWith('/')) {
		return undefined;
	}
	return file;
}

/** Resolve a selected relative file path inside its directory. */
export function resolveDirectoryFileUrl(directoryUrl: string, path: string): string | undefined {
	try {
		return resolveDirectoryFile(new URL(directoryUrl), path)?.href;
	} catch {
		return undefined;
	}
}

/** Download and validate the directory's manifest. Returned paths can be saved as directive arguments. */
export async function fetchDirectoryManifest(
	directoryUrl: string,
	signal?: AbortSignal
): Promise<DirectoryManifestFile[]> {
	signal?.throwIfAborted();
	const directory = new URL(directoryUrl);
	const indexUrl = new URL('index.json', directory).href;
	const response = await fetch(indexUrl, { signal });
	signal?.throwIfAborted();
	if (response.status === 404 || response.status === 410) return [];
	if (!response.ok) throw new Error(`Failed to fetch directory index: ${indexUrl} (${response.status})`);
	const manifest: unknown = await response.json();
	signal?.throwIfAborted();
	if (typeof manifest !== 'object' || manifest === null || !('files' in manifest) || !Array.isArray(manifest.files)) {
		throw new Error(`Invalid directory index: ${indexUrl} must contain a files array`);
	}

	return manifest.files.map((entry: unknown, index: number) => {
		if (typeof entry !== 'object' || entry === null || !('path' in entry) || typeof entry.path !== 'string') {
			throw new Error(`Invalid directory index: ${indexUrl} entry ${index + 1} must contain a path`);
		}
		const file = resolveDirectoryFile(directory, entry.path);
		const label = 'label' in entry ? entry.label : undefined;
		if (!file || (label !== undefined && typeof label !== 'string')) {
			throw new Error(
				`Invalid directory index: ${indexUrl} entry ${index + 1} must have a relative file path and optional label`
			);
		}
		const path = file.pathname.slice(directory.pathname.length);
		return { path: path.startsWith('/') || URL.canParse(path) ? `./${path}` : path, label };
	});
}
