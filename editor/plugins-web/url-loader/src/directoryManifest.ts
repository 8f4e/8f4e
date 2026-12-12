function resolveDirectoryFile(directory: URL, path: string): URL | undefined {
	if (URL.canParse(path)) {
		const file = new URL(path);
		if ((file.protocol !== 'http:' && file.protocol !== 'https:') || file.pathname.endsWith('/')) return undefined;
		for (const part of ['pathname', 'search', 'hash'] as const) {
			file[part] = file[part].replace(/[[\]]/g, encodeURIComponent);
		}
		return file;
	}
	if (!directory.pathname.endsWith('/') || !path || path.startsWith('/') || /[\\?#]/.test(path)) {
		return undefined;
	}

	// Whitespace separates directive arguments, and bracketed long-argument references are reserved.
	const file = new URL(path.replace(/[\s[\]\p{Cc}]/gu, encodeURIComponent), directory);
	if (file.host !== directory.host || !file.pathname.startsWith(directory.pathname) || file.pathname.endsWith('/')) {
		return undefined;
	}
	return file;
}

/** Resolve an HTTP(S) file URL or a relative file path inside its directory. */
export function resolveDirectoryFileUrl(directoryUrl: string, path: string): string | undefined {
	try {
		return resolveDirectoryFile(new URL(directoryUrl), path)?.href;
	} catch {
		return undefined;
	}
}

/** Read index.uri as text/uri-list: one absolute HTTP(S) file URL per non-comment line. */
export async function fetchDirectoryManifest(directoryUrl: string, signal?: AbortSignal): Promise<string[]> {
	signal?.throwIfAborted();
	const indexUrl = new URL('index.uri', directoryUrl).href;
	const response = await fetch(indexUrl, { signal });
	signal?.throwIfAborted();
	if (response.status === 404 || response.status === 410) return [];
	if (!response.ok) throw new Error(`Failed to fetch directory index: ${indexUrl} (${response.status})`);
	const contents = await response.text();
	signal?.throwIfAborted();
	return contents.split(/\r\n|\n|\r/).flatMap((line, index) => {
		const uri = line.trim();
		if (!uri || uri.startsWith('#')) return [];
		const file = URL.canParse(uri) ? resolveDirectoryFileUrl(directoryUrl, uri) : undefined;
		if (file === undefined) {
			throw new Error(`Invalid directory index: ${indexUrl} line ${index + 1} must be an absolute HTTP(S) file URL`);
		}
		return [file];
	});
}
