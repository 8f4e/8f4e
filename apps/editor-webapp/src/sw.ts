import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, PrecacheController, PrecacheRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope;

const precache = new PrecacheController();
precache.addToCacheList(self.__WB_MANIFEST);

// Reuse Workbox's revision keys and caching strategy, but replace its serial install loop.
self.addEventListener('install', event => {
	const entries = precache.getURLsToCacheKeys().entries();
	let failed = false;
	const cacheAssets = async () => {
		try {
			for (const [url, cacheKey] of entries) {
				if (failed) return;
				const request = new Request(url, {
					cache: cacheKey === url ? 'default' : 'reload',
					credentials: 'same-origin',
					integrity: precache.getIntegrityForCacheKey(cacheKey),
				});
				// Wait for both the response and the cache write before taking another entry.
				await Promise.all(precache.strategy.handleAll({ event, request, params: { cacheKey } }));
			}
		} catch (error) {
			failed = true;
			throw error;
		}
	};
	// Avoid an unbounded burst of requests on resource-constrained browsers.
	event.waitUntil(Promise.all(Array.from({ length: 4 }, cacheAssets)));
});

self.addEventListener('activate', precache.activate);
cleanupOutdatedCaches();
clientsClaim();

registerRoute(new PrecacheRoute(precache));
registerRoute(
	new NavigationRoute(precache.createHandlerBoundToURL('index.html'), {
		allowlist: [/^\/(?:index\.html)?(?:\?.*)?$/],
	})
);

self.addEventListener('message', event => {
	if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});
