# PWA updates

`@8f4e/editor-plugin-pwa-updates` observes a page-owned service worker and presents pending updates through
the editor's dialogs and loading indicators. First installation is silent. A new version downloads automatically
and contributes a loading entry without opening a dialog. Once the update is ready to activate, **Update available**
offers **Reload** or **Later**. The main menu's **Reload to update** action reopens the ready dialog.

Create the plugin with `createPwaUpdatesPlugin({ serviceWorker: navigator.serviceWorker })` and install it
alongside the dialog and loading-indicator renderers. It can load through a deferred registry after the first render.

The host owns registration, cache policy, and refreshing windows after a controller change. The plugin only
observes `serviceWorker.ready`, registration/installing-worker events, and sends `SKIP_WAITING` after Reload.
Disposal removes event listeners, its menu item, and its dialog, and cancels any in-progress loading entry.

Verify with `npx nx run @8f4e/editor-plugin-pwa-updates:build|test|typecheck|lint`. Production desktop/Android
dialog interactions are covered by `npx nx run @8f4e/editor-webapp:test:browser`.
