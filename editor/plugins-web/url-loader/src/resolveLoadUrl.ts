/** Resolve a load against its group-local directory or the browser page when no directory is configured. */
export default function resolveLoadUrl(
	url: string,
	baseUrl?: string,
	pageUrl = globalThis.document?.baseURI ?? globalThis.location?.href
): string | undefined {
	try {
		if (URL.canParse(url)) return new URL(url).href;
		if (baseUrl === undefined) return new URL(url, pageUrl).href;
		const directory = new URL(baseUrl, pageUrl);
		if (!directory.pathname.endsWith('/')) directory.pathname += '/';
		return new URL(url, directory).href;
	} catch {
		return undefined;
	}
}
