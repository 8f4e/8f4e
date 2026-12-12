import { resolveDirectoryFileUrl } from './directoryManifest';

type LoadSource = {
	url?: string;
	directoryUrl?: string;
	error?: string;
};

/** Resolve a load against its group-local directory or the browser page when no directory is configured. */
export default function resolveLoadUrl(url: string, baseUrl?: string): string | undefined {
	try {
		if (URL.canParse(url)) return new URL(url).href;
		const pageUrl = document.baseURI;
		if (baseUrl === undefined) return new URL(url, pageUrl).href;
		const directory = new URL(baseUrl, pageUrl);
		if (!directory.pathname.endsWith('/')) directory.pathname += '/';
		return new URL(url, directory).href;
	} catch {
		return undefined;
	}
}

/** Resolve the download and optional picker from an @load directive. */
export function resolveLoadSource(args: readonly string[], baseUrl?: string): LoadSource {
	const [, rawUrl, option] = args;
	if (args.length < 2 || args.length > 3 || (option !== undefined && option !== 'browse')) {
		return { error: '@load requires <path> <url> [browse]' };
	}
	const url = resolveLoadUrl(rawUrl, baseUrl);
	if (url === undefined) return { error: `@load: cannot resolve URL '${rawUrl}'` };
	if (option === undefined) return { url };

	const parsed = new URL(url);
	if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
		return { error: '@load: browse requires an HTTP or HTTPS URL' };
	}

	const directory = new URL('.', parsed);
	const fileName = parsed.pathname.slice(directory.pathname.length);
	if (!fileName) return { directoryUrl: directory.href };
	return { directoryUrl: directory.href, url };
}

/** Prefer a configured-base-relative URL, then preserve the authored form when it resolves to the chosen file. */
export function resolvePickedLoadReference(
	rawUrl: string,
	{ directoryUrl }: { directoryUrl: string },
	path: string,
	baseUrl?: string
): string | undefined {
	const url = resolveDirectoryFileUrl(directoryUrl, path);
	if (url === undefined) return undefined;

	if (baseUrl !== undefined) {
		const base = resolveLoadUrl('./', baseUrl);
		if (base !== undefined && url.startsWith(base)) {
			const relative = url.slice(base.length);
			const candidate = relative.startsWith('/') || URL.canParse(relative) ? `./${relative}` : relative;
			if (resolveLoadUrl(candidate, baseUrl) === url) return candidate;
		}
	}

	if (!url.startsWith(directoryUrl)) return url;
	const reference = rawUrl.split(/[?#]/, 1)[0];
	const directoryReference = reference.slice(0, reference.lastIndexOf('/') + 1);
	const candidate = directoryReference + url.slice(directoryUrl.length);
	return resolveLoadUrl(candidate, baseUrl) === url ? candidate : url;
}
