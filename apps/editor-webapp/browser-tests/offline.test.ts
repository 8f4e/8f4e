import { once } from 'node:events';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { DefaultEditorInstance } from '@8f4e/editor-default';
import type { WebMcpTool } from '@8f4e/editor-webmcp';
import { expect, type Page, test } from '@playwright/test';

declare global {
	interface Window {
		state: DefaultEditorInstance['state'];
		pwaTools: Map<string, WebMcpTool>;
		pwaUpdateChecks: number;
	}
}

async function waitForEditor(page: Page) {
	await page.waitForFunction(() => window.pwaTools?.has('get_compiler_diagnostics'));
	await expect.poll(() => page.evaluate(() => window.state.compiler.isCompiling)).toBe(false);
}

async function call(page: Page, name: string, args: Record<string, unknown> = {}) {
	return page.evaluate(({ name, args }) => window.pwaTools.get(name)!.execute(args), { name, args });
}

async function insert(page: Page, code: string, entry?: string) {
	// Exercise the editor API without depending on desktop keyboard input on touch devices.
	await page.evaluate(() => {
		window.state.editorMode = 'edit';
	});
	await call(page, 'get_project');
	expect(await call(page, 'apply_edits', { edits: [{ operation: 'insert', code, ...(entry ? { entry } : {}) }] })).toBe(
		'Edits applied.'
	);
}

test.beforeEach(async ({ context, page }) => {
	await context.addInitScript(() => {
		window.pwaTools = new Map();
		window.pwaUpdateChecks = 0;
		const update = ServiceWorkerRegistration.prototype.update;
		ServiceWorkerRegistration.prototype.update = function () {
			window.pwaUpdateChecks++;
			return update.call(this);
		};
		Object.defineProperty(document, 'modelContext', {
			value: { registerTool: (tool: WebMcpTool) => window.pwaTools.set(tool.name, tool) },
		});
	});
	await page.goto('/');
	await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
	await waitForEditor(page);
	expect(await page.evaluate(() => window.state.dialogStack)).toEqual([]);
});

test('installs a complete offline cache and cold-starts with lazy plugins and a runtime', async ({ context, page }) => {
	const manifest = await page.evaluate(async () => (await fetch('/manifest.webmanifest')).json());
	expect(manifest).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'fullscreen' });
	expect(manifest.orientation).toBeUndefined();
	expect(manifest.icons).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ sizes: '192x192' }),
			expect.objectContaining({ sizes: '512x512', purpose: 'maskable' }),
		])
	);
	const iconSizes = await page.evaluate(async (icons: Array<{ src: string }>) => {
		return Promise.all(
			icons.map(async icon => {
				const bitmap = await createImageBitmap(await (await fetch(icon.src)).blob());
				return `${bitmap.width}x${bitmap.height}`;
			})
		);
	}, manifest.icons);
	expect(iconSizes).toEqual(['192x192', '512x512', '512x512']);
	const assets = (await readdir('dist/assets', { recursive: true })).filter(path => /\.(js|css|ico)$/.test(path));
	const cached = await page.evaluate(async () => {
		const names = await caches.keys();
		const entries = await Promise.all(names.map(async name => (await caches.open(name)).keys()));
		return entries.flat().map(request => new URL(request.url).pathname);
	});
	for (const asset of assets) expect(cached).toContain(`/assets/${asset}`);

	// The plugin is downloaded by the service worker, but has not been imported by the page.
	const plotAsset = (
		await Promise.all(assets.map(async path => ({ path, code: await readFile(`dist/assets/${path}`, 'utf8') })))
	).find(asset => asset.code.includes('id:"plot",setup:'))!.path;
	const imported = await page.evaluate(() => performance.getEntriesByType('resource').map(entry => entry.name));
	expect(imported.some(url => url.endsWith(plotAsset))).toBe(false);

	await context.setOffline(true);
	await page.close();
	const offlinePage = await context.newPage();
	const failures: string[] = [];
	offlinePage.on('pageerror', error => failures.push(error.message));
	await offlinePage.goto('/?offline-launch=1');
	await waitForEditor(offlinePage);
	expect(await offlinePage.evaluate(() => crossOriginIsolated)).toBe(true);
	const pluginResponse = offlinePage.waitForResponse(response => response.url().endsWith(plotAsset));
	await insert(
		offlinePage,
		'module offlinePlot\n; @pos 3 3\nfloat[] points 4 -1.0 0.0 1.0 0.0\n; @plot &points 4 -1 1\nmoduleEnd'
	);
	expect((await pluginResponse).fromServiceWorker()).toBe(true);
	await expect
		.poll(() =>
			offlinePage.evaluate(
				() => window.state.project.activeLevel.blocks.find(block => block.name === 'offlinePlot')?.gaps.get(3)?.size
			)
		)
		.toBeGreaterThan(0);
	await insert(
		offlinePage,
		'note offlineSettings\n; @config font x11miscfixed6x10\n; @config testRuntime.enabled true\nnoteEnd'
	);
	await insert(offlinePage, 'includes\ninclude std/math/exp2\nincludesEnd');
	await insert(offlinePage, 'module offlineAssertions\npush 0.0\ncall exp2\nassertEqual 1.0\nmoduleEnd', 'test');
	await expect.poll(() => offlinePage.evaluate(() => window.state.info.testRuntime?.status)).toBe('passed');
	expect(await offlinePage.evaluate(() => window.state.codeErrors)).toMatchObject({
		compiler: [],
		'editor-directives': [],
	});
	await offlinePage.reload();
	await waitForEditor(offlinePage);
	expect(await call(offlinePage, 'get_project')).toContain('module offlinePlot');
	await expect.poll(() => offlinePage.evaluate(() => window.state.info.testRuntime?.status)).toBe('passed');
	expect(failures).toEqual([]);
	await offlinePage.screenshot({ path: '.playwright-results/offline-editor.png' });
});

test('downloads an update in parallel and preserves the saved project and binary cache on reload', async ({
	context,
	page,
}) => {
	await insert(page, 'module savedBeforeUpdate\nint value 7\nmoduleEnd');
	const otherPage = await context.newPage();
	await otherPage.goto('/');
	await waitForEditor(otherPage);
	await expect.poll(() => otherPage.evaluate(() => window.pwaUpdateChecks)).toBe(1);
	await page.evaluate(async () => {
		const binaryCache = await caches.open('8f4e-binary-assets');
		await binaryCache.put('/sample.bin', new Response(new Uint8Array([1, 2, 3])));
	});
	const worker = await readFile('dist/sw.js', 'utf8');
	let releaseDownloads!: () => void;
	const downloadsMayFinish = new Promise<void>(resolve => {
		releaseDownloads = resolve;
	});
	let activeDownloads = 0;
	let maxActiveDownloads = 0;
	const requestedAssets = new Set<string>();
	const assetServer = createServer(async (request, response) => {
		requestedAssets.add(request.url!);
		activeDownloads++;
		maxActiveDownloads = Math.max(maxActiveDownloads, activeDownloads);
		response.writeHead(200, {
			'Access-Control-Allow-Origin': '*',
			'Content-Type': 'text/plain',
			'Cross-Origin-Resource-Policy': 'cross-origin',
		});
		response.flushHeaders();
		await downloadsMayFinish;
		activeDownloads--;
		response.end('update asset');
	});
	try {
		assetServer.listen(0, '127.0.0.1');
		await once(assetServer, 'listening');
		const address = assetServer.address();
		if (!address || typeof address === 'string') throw new Error('Expected the update asset server to have a port');
		const assetPaths = Array.from({ length: 8 }, (_, index) => `/pwa-update-test/${index}.txt`);
		const assetUrls = assetPaths.map(path => `http://127.0.0.1:${address.port}${path}`);
		const updatedWorker = worker.replace(/\{[^{}]*\burl["']?\s*:\s*["']index\.html["'][^{}]*\}/, entry =>
			[...assetUrls.map(url => JSON.stringify({ url, revision: null })), entry].join(',')
		);
		expect(updatedWorker).not.toBe(worker);
		await writeFile('dist/sw.js', updatedWorker);
		await page.reload();
		// None of the new files can finish yet, so a serial installer would get stuck on the first one.
		await expect.poll(() => activeDownloads).toBeGreaterThanOrEqual(2);
		await expect
			.poll(() => page.evaluate(() => window.state.loadingIndicators.find(indicator => indicator.id === 'pwa-update')))
			.toMatchObject({ message: 'Downloading editor update...', status: 'loading' });
		expect(await page.evaluate(() => window.state.dialogStack.some(dialog => dialog.id === 'pwa-update'))).toBe(false);
		expect(
			await page.evaluate(async () => {
				const registration = (await navigator.serviceWorker.getRegistration())!;
				return {
					installing: registration.installing?.state,
					waiting: registration.waiting !== null,
					controlledByActive: navigator.serviceWorker.controller === registration.active,
				};
			})
		).toEqual({ installing: 'installing', waiting: false, controlledByActive: true });
		releaseDownloads();
		await expect
			.poll(() =>
				page.evaluate(() => {
					const dialog = window.state.dialogStack.find(dialog => dialog.id === 'pwa-update');
					return dialog && { text: dialog.text, buttons: dialog.buttons.map(button => button.title) };
				})
			)
			.toEqual({ text: expect.stringContaining('An update is ready'), buttons: ['Reload', 'Later'] });
		await expect
			.poll(() => page.evaluate(() => window.state.loadingIndicators.find(indicator => indicator.id === 'pwa-update')))
			.toMatchObject({ status: 'done' });
		expect(maxActiveDownloads).toBeLessThanOrEqual(4);
		expect(requestedAssets).toEqual(new Set(assetPaths));
		expect(
			await page.evaluate(
				async urls => (await Promise.all(urls.map(url => caches.match(url)))).every(response => response?.ok),
				assetUrls
			)
		).toBe(true);
		if (test.info().project.name === 'chromium') {
			const { width, height } = page.viewportSize()!;
			await expect(page).toHaveScreenshot('update-ready-dialog.png', {
				clip: { x: width / 2 - 320, y: height / 2 - 72, width: 640, height: 144 },
			});
		}
		await page.locator('#glcanvas').screenshot({ path: '.playwright-results/update-dialog.png' });
		expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(true);
		expect(await call(page, 'get_project')).toContain('module savedBeforeUpdate');
		expect(await call(otherPage, 'get_project')).toContain('module savedBeforeUpdate');
		// Click Later in the centered canvas dialog, then reopen with the update still waiting in the other window.
		const viewport = page.viewportSize()!;
		const mobile = test.info().project.use.isMobile;
		const buttonY = viewport.height * (mobile ? 0.54 : 0.55);
		await page.locator('#glcanvas').click({ position: { x: viewport.width * (mobile ? 0.86 : 0.7), y: buttonY } });
		await expect.poll(() => page.evaluate(() => window.state.dialogStack.length)).toBe(0);
		expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(true);
		await page.reload();
		await waitForEditor(page);
		await expect.poll(() => page.evaluate(() => window.state.dialogStack.at(-1)?.id)).toBe('pwa-update');
		await Promise.all([
			page.waitForEvent('load'),
			otherPage.waitForEvent('load'),
			page.locator('#glcanvas').click({ position: { x: viewport.width * (mobile ? 0.64 : 0.62), y: buttonY } }),
		]);
		await waitForEditor(page);
		await waitForEditor(otherPage);
		expect(await call(page, 'get_project')).toContain('module savedBeforeUpdate');
		expect(await call(otherPage, 'get_project')).toContain('module savedBeforeUpdate');
		expect(
			await page.evaluate(async () => {
				const response = await (await caches.open('8f4e-binary-assets')).match('/sample.bin');
				return Array.from(new Uint8Array(await response!.arrayBuffer()));
			})
		).toEqual([1, 2, 3]);
	} finally {
		releaseDownloads();
		await Promise.all([
			writeFile('dist/sw.js', worker),
			new Promise<void>(resolve => {
				assetServer.close(() => resolve());
				assetServer.closeAllConnections();
			}),
		]);
	}
});
