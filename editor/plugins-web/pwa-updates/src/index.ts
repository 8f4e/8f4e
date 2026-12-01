import type { EditorPlugin, LoadingIndicatorHandle } from '@8f4e/editor-core';

const UPDATE_ID = 'pwa-update';
const SHOW_UPDATE = 'showPwaUpdate';
const APPLY_UPDATE = 'applyPwaUpdate';

/** Observe the page-owned service worker without registering or activating it on startup. */
export function createPwaUpdatesPlugin({
	serviceWorker,
}: {
	serviceWorker: Pick<ServiceWorkerContainer, 'ready'>;
}): EditorPlugin {
	return {
		id: 'pwa-updates',
		setup: ({ events, loading, menus }) => {
			let disposed = false;
			let registration: ServiceWorkerRegistration | undefined;
			let installing: ServiceWorker | null = null;
			let download: { worker: ServiceWorker; indicator: LoadingIndicatorHandle } | undefined;
			let announced: ServiceWorker | null = null;
			let applying: ServiceWorker | null = null;
			const showUpdate = () => {
				if (!registration?.waiting) return;
				events.dispatch('addDialog', {
					id: UPDATE_ID,
					title: 'Update available',
					text: 'An update is ready. Reload to update all open 8f4e windows.',
					buttons: [{ title: 'Reload', action: APPLY_UPDATE }, { title: 'Later' }],
				});
			};
			const trackDownload = (worker: ServiceWorker | null) => {
				if (worker === (download?.worker ?? null)) return;
				if (download) {
					const { worker: previous, indicator } = download;
					if (
						previous.state === 'installed' ||
						previous === registration?.waiting ||
						previous === registration?.active
					) {
						indicator.done();
					} else if (previous === installing && previous.state === 'redundant') {
						indicator.fail();
					} else {
						indicator.cancel();
					}
				}
				download = worker
					? { worker, indicator: loading.add({ id: UPDATE_ID, message: 'Downloading editor update...' }) }
					: undefined;
			};
			const notifyUpdate = () => {
				const waiting = registration?.waiting ?? null;
				const downloading = registration?.active && installing?.state === 'installing' ? installing : null;
				trackDownload(downloading);
				if (waiting === announced) return;
				announced?.removeEventListener('statechange', onWaitingStateChange);
				announced = waiting;
				if (waiting) {
					waiting.addEventListener('statechange', onWaitingStateChange);
					showUpdate();
				} else {
					events.dispatch('removeDialog', { id: UPDATE_ID });
				}
			};
			const onWaitingStateChange = () => notifyUpdate();
			const watchInstallation = () => {
				installing?.removeEventListener('statechange', notifyUpdate);
				installing = registration?.installing ?? null;
				installing?.addEventListener('statechange', notifyUpdate);
				notifyUpdate();
			};
			const applyUpdate = () => {
				const waiting = registration?.waiting;
				if (!waiting || applying === waiting) return;
				applying = waiting;
				waiting.postMessage({ type: 'SKIP_WAITING' });
			};
			const removeMenu = menus.registerItem('mainMenu', () =>
				registration?.waiting ? { title: 'Reload to update', action: SHOW_UPDATE, close: true } : undefined
			);
			events.on(SHOW_UPDATE, showUpdate);
			events.on(APPLY_UPDATE, applyUpdate);
			void serviceWorker.ready.then(readyRegistration => {
				if (disposed) return;
				registration = readyRegistration;
				registration.addEventListener('updatefound', watchInstallation);
				watchInstallation();
			});
			return () => {
				disposed = true;
				registration?.removeEventListener('updatefound', watchInstallation);
				installing?.removeEventListener('statechange', notifyUpdate);
				announced?.removeEventListener('statechange', onWaitingStateChange);
				download?.indicator.cancel();
				download = undefined;
				events.off(SHOW_UPDATE, showUpdate);
				events.off(APPLY_UPDATE, applyUpdate);
				removeMenu();
				events.dispatch('removeDialog', { id: UPDATE_ID });
			};
		},
	};
}
