function normalizeFileUrl(uri: string): string | undefined {
	if (!URL.canParse(uri)) return undefined;
	const file = new URL(uri);
	if ((file.protocol !== 'http:' && file.protocol !== 'https:') || file.pathname.endsWith('/')) return undefined;
	for (const part of ['pathname', 'search', 'hash'] as const) {
		file[part] = file[part].replace(/[[\]]/g, encodeURIComponent);
	}
	return file.href;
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
		const file = normalizeFileUrl(uri);
		if (file === undefined) {
			throw new Error(`Invalid directory index: ${indexUrl} line ${index + 1} must be an absolute HTTP(S) file URL`);
		}
		return [file];
	});
}
