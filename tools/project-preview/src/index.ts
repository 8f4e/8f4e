import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';
import sharp from 'sharp';

import { startPreviewServer } from './server';

export const PROJECT_PREVIEW_FORMATS = ['icon'] as const;
export type ProjectPreviewFormat = (typeof PROJECT_PREVIEW_FORMATS)[number];

export const DEFAULT_PREVIEW_SIZE = 64;
export const ICON_PREVIEW_SIZE = DEFAULT_PREVIEW_SIZE;
export const DEFAULT_PREVIEW_POSITION = { x: 0, y: 0 } as const;
export const DEFAULT_PREVIEW_START_AT_MS = 0;
export const DEFAULT_PREVIEW_CAPTURE_INTERVAL_MS = 1_000;
export const DEFAULT_PREVIEW_FRAME_COUNT = 1;
export const DEFAULT_PREVIEW_FRAMES_PER_SECOND = 1;
/** @deprecated Use `DEFAULT_PREVIEW_START_AT_MS`. */
export const DEFAULT_PREVIEW_RUN_FOR_MS = DEFAULT_PREVIEW_START_AT_MS;

const AUDIO_PERMISSION_DIALOG_ID = 'audio-worklet-permission';
const AUDIO_PERMISSION_BUTTON_ACTION = 'grantAudioPermission';

export interface ProjectPreviewPosition {
	/** Horizontal distance between the image's left edge and the code block's left edge. */
	x: number;
	/** Vertical distance between the image's top edge and the code block's top edge. */
	y: number;
}

export interface GenerateProjectPreviewOptions {
	/** Milliseconds to wait between screenshots used as animation frames. */
	captureIntervalMs?: number;
	/** Preview layout to render. */
	format: ProjectPreviewFormat;
	/** Number of screenshots to encode as GIF frames. */
	frameCount?: number;
	/** Playback rate for animated GIF frames, independent of capture timing. */
	framesPerSecond?: number;
	/** Path to an 8f4e project source file. */
	inputPath: string;
	/** Destination path for the generated GIF. */
	outputPath: string;
	/** Distance between the preview edges and the target code block. */
	position?: ProjectPreviewPosition;
	/** @deprecated Use `startAtMs`. */
	runForMs?: number;
	/** Width and height of the square output image in pixels. */
	size?: number;
	/** Start an audio runtime and wait this many milliseconds before capturing the first frame. */
	startAtMs?: number;
	/** Maximum time to wait for the editor to load and render the project. */
	timeoutMs?: number;
	/** Editor loading indicators that must finish before framing the preview. */
	waitForIndicators?: readonly string[];
}

interface PreviewCodeBlock {
	parsedDirectives: { name: string; args: string[] }[];
	x: number;
	y: number;
}

interface PreviewState {
	project: {
		activeLevel: { blocks: PreviewCodeBlock[] };
		rootLevel: { blocks: PreviewCodeBlock[] };
	};
	dialogStack: Array<{ id: string }>;
	loadingIndicators: Array<{ id: string; status: string }>;
	featureFlags: {
		canvasOverlays: boolean;
	};
	projectChange: { revision: number };
	viewport: {
		height: number;
		width: number;
		x: number;
		y: number;
	};
}

interface PreviewWindow {
	requestAnimationFrame: (callback: () => void) => number;
	state?: PreviewState;
	getPreviewDialogButtonTarget?: (dialogId: string, buttonAction: string) => { x: number; y: number } | undefined;
}

function resolveEditorAssetsPath(): string {
	const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
	return path.resolve(packageRoot, '../../apps/editor-webapp/dist');
}

async function validatePaths(inputPath: string, outputPath: string, editorAssetsPath: string): Promise<void> {
	if (path.extname(inputPath) !== '.8f4e') {
		throw new Error(`Project input must be an .8f4e file: ${inputPath}`);
	}

	const inputStat = await fs.stat(inputPath).catch(() => undefined);
	if (!inputStat?.isFile()) {
		throw new Error(`Project input does not exist or is not a file: ${inputPath}`);
	}

	if (path.extname(outputPath).toLowerCase() !== '.gif') {
		throw new Error(`Preview output must be a .gif file: ${outputPath}`);
	}

	const editorEntryPoint = path.join(editorAssetsPath, 'index.html');
	const editorStat = await fs.stat(editorEntryPoint).catch(() => undefined);
	if (!editorStat?.isFile()) {
		throw new Error(
			`Editor website build not found at ${editorEntryPoint}. Build @8f4e/editor-webapp before generating previews.`
		);
	}
}

function getGifFrameDelayMs(framesPerSecond: number): number {
	return Math.round(1_000 / framesPerSecond);
}

function validateRenderOptions(
	size: number,
	position: ProjectPreviewPosition,
	startAtMs: number,
	captureIntervalMs: number,
	frameCount: number,
	framesPerSecond: number
): void {
	if (!Number.isSafeInteger(size) || size <= 0) {
		throw new Error(`Preview size must be a positive integer: ${size}`);
	}
	if (!Number.isSafeInteger(position.x) || !Number.isSafeInteger(position.y)) {
		throw new Error(`Preview position offsets must be integers: ${position.x}, ${position.y}`);
	}
	if (!Number.isSafeInteger(startAtMs) || startAtMs < 0) {
		throw new Error(`Preview start time must be a non-negative integer: ${startAtMs}`);
	}
	if (!Number.isSafeInteger(captureIntervalMs) || captureIntervalMs <= 0) {
		throw new Error(`Preview capture interval must be a positive integer: ${captureIntervalMs}`);
	}
	if (!Number.isSafeInteger(frameCount) || frameCount <= 0) {
		throw new Error(`Preview frame count must be a positive integer: ${frameCount}`);
	}
	if (!Number.isFinite(framesPerSecond) || framesPerSecond <= 0) {
		throw new Error(`Preview playback rate must be a positive number: ${framesPerSecond}`);
	}
	const gifFrameDelayMs = getGifFrameDelayMs(framesPerSecond);
	if (gifFrameDelayMs < 10 || gifFrameDelayMs > 65_535) {
		throw new Error(`Preview playback rate must produce a GIF frame delay between 10 and 65535 milliseconds`);
	}
}

async function writePreviewImage(pngFrames: Buffer[], outputPath: string, framesPerSecond: number): Promise<void> {
	const image = pngFrames.length === 1 ? sharp(pngFrames[0]) : sharp(pngFrames, { join: { animated: true } });
	const animationOptions =
		pngFrames.length === 1
			? {}
			: {
					delay: pngFrames.map(() => getGifFrameDelayMs(framesPerSecond)),
					loop: 0,
				};
	await image
		.gif({
			colours: 256,
			dither: 0,
			effort: 10,
			reuse: false,
			...animationOptions,
		})
		.toFile(outputPath);
}

/**
 * Generates a deterministic project preview with the production editor renderer.
 *
 * The icon format places the first valid `@home` code block, or the first root
 * code block, at the configured position and captures a square image.
 */
export async function generateProjectPreview({
	captureIntervalMs = DEFAULT_PREVIEW_CAPTURE_INTERVAL_MS,
	format,
	frameCount = DEFAULT_PREVIEW_FRAME_COUNT,
	framesPerSecond = DEFAULT_PREVIEW_FRAMES_PER_SECOND,
	inputPath,
	outputPath,
	position = DEFAULT_PREVIEW_POSITION,
	runForMs,
	size = DEFAULT_PREVIEW_SIZE,
	startAtMs,
	timeoutMs = 15_000,
	waitForIndicators = [],
}: GenerateProjectPreviewOptions): Promise<void> {
	if (format !== 'icon') {
		throw new Error(`Unsupported preview format: ${format as string}`);
	}

	const resolvedInputPath = path.resolve(inputPath);
	const resolvedOutputPath = path.resolve(outputPath);
	const editorAssetsPath = resolveEditorAssetsPath();
	if (startAtMs !== undefined && runForMs !== undefined) {
		throw new Error('Use either startAtMs or the deprecated runForMs option, not both');
	}
	const shouldStartAudio = startAtMs !== undefined || runForMs !== undefined;
	const firstCaptureTimeMs = startAtMs ?? runForMs ?? DEFAULT_PREVIEW_START_AT_MS;
	validateRenderOptions(size, position, firstCaptureTimeMs, captureIntervalMs, frameCount, framesPerSecond);
	await validatePaths(resolvedInputPath, resolvedOutputPath, editorAssetsPath);
	await fs.mkdir(path.dirname(resolvedOutputPath), { recursive: true });

	const previewServer = await startPreviewServer({
		editorAssetsPath,
		projectPath: resolvedInputPath,
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

	try {
		browser = await chromium.launch({ headless: true });
		const initialViewport = shouldStartAudio
			? { width: Math.max(size, 640), height: Math.max(size, 480) }
			: { width: size, height: size };
		const page = await browser.newPage({
			deviceScaleFactor: 1,
			reducedMotion: 'reduce',
			viewport: initialViewport,
		});
		const pageErrors: string[] = [];
		page.on('pageerror', error => pageErrors.push(error.message));

		const projectResponsePromise = page.waitForResponse(
			response => new URL(response.url()).pathname === '/project.8f4e',
			{ timeout: timeoutMs }
		);
		const editorUrl = new URL(previewServer.url);
		editorUrl.searchParams.set('projectUrl', '/project.8f4e');
		if (shouldStartAudio) editorUrl.searchParams.set('previewDialogTargets', '1');
		await page.goto(editorUrl.href, {
			waitUntil: 'domcontentloaded',
			timeout: timeoutMs,
		});
		const projectResponse = await projectResponsePromise;
		if (!projectResponse.ok()) {
			throw new Error(`Editor failed to load the project: HTTP ${projectResponse.status()}`);
		}

		try {
			await page.waitForFunction(
				() => {
					const state = (globalThis as unknown as PreviewWindow).state;
					return Boolean(state && state.projectChange.revision > 0 && state.project.rootLevel.blocks.length > 0);
				},
				undefined,
				{ timeout: timeoutMs }
			);
		} catch {
			const suffix = pageErrors.length > 0 ? ` Browser error: ${pageErrors.at(-1)}` : '';
			throw new Error(`Project failed to load in the editor.${suffix}`);
		}

		if (waitForIndicators.length > 0) {
			await page.waitForFunction(
				ids => {
					const indicators = (globalThis as unknown as PreviewWindow).state?.loadingIndicators;
					return ids.every(id => indicators?.some(indicator => indicator.id === id && indicator.status === 'done'));
				},
				waitForIndicators,
				{ timeout: timeoutMs }
			);
		}

		const canvas = page.locator('#glcanvas');
		if (shouldStartAudio) {
			let target: { x: number; y: number };
			try {
				const position = await page.waitForFunction(
					({ dialogId, buttonAction }) => {
						const preview = globalThis as unknown as PreviewWindow;
						if (
							!preview.state?.loadingIndicators.some(
								indicator => indicator.id === 'plugin:mouse-input' && indicator.status === 'done'
							)
						)
							return;
						return preview.getPreviewDialogButtonTarget?.(dialogId, buttonAction);
					},
					{
						dialogId: AUDIO_PERMISSION_DIALOG_ID,
						buttonAction: AUDIO_PERMISSION_BUTTON_ACTION,
					},
					{ timeout: timeoutMs }
				);
				const resolved = await position.jsonValue();
				await position.dispose();
				if (!resolved) throw new Error('Audio permission target disappeared');
				target = resolved;
			} catch {
				const suffix = pageErrors.length > 0 ? ` Browser error: ${pageErrors.at(-1)}` : '';
				throw new Error(`Project did not request audio runtime permission before the timeout.${suffix}`);
			}

			await canvas.click({ position: target });
			if (firstCaptureTimeMs > 0) {
				await page.waitForTimeout(firstCaptureTimeMs);
			}

			const permissionRequestedAgain = await page.evaluate(dialogId => {
				const state = (globalThis as unknown as PreviewWindow).state;
				return state?.dialogStack.some(dialog => dialog.id === dialogId) ?? false;
			}, AUDIO_PERMISSION_DIALOG_ID);
			if (permissionRequestedAgain) {
				const suffix = pageErrors.length > 0 ? ` Browser error: ${pageErrors.at(-1)}` : '';
				throw new Error(`Audio runtime failed to start.${suffix}`);
			}

			await page.setViewportSize({ width: size, height: size });
			await page.waitForFunction(
				([width, height]) => {
					const state = (globalThis as unknown as PreviewWindow).state;
					return state?.viewport.width === width && state.viewport.height === height;
				},
				[size, size],
				{ timeout: timeoutMs }
			);
		}

		await page.evaluate(async previewPosition => {
			const previewWindow = globalThis as unknown as PreviewWindow;
			const state = previewWindow.state;
			const blocks = state?.project.rootLevel.blocks;
			const targetBlock =
				blocks?.find(block =>
					block.parsedDirectives.some(
						directive =>
							directive.name === 'home' &&
							directive.args.length <= 1 &&
							['center', 'left', 'right', 'top', 'bottom'].includes(directive.args[0] ?? 'center')
					)
				) ?? blocks?.[0];
			if (!state || !targetBlock) {
				throw new Error('Preview code block disappeared before capture');
			}

			state.viewport.x = targetBlock.x - previewPosition.x;
			state.viewport.y = targetBlock.y - previewPosition.y;
			state.featureFlags.canvasOverlays = false;
			state.dialogStack.length = 0;

			await new Promise<void>(resolve => previewWindow.requestAnimationFrame(() => resolve()));
			await new Promise<void>(resolve => previewWindow.requestAnimationFrame(() => resolve()));
		}, position);

		const pngFrames: Buffer[] = [];
		for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
			if (frameIndex > 0) {
				await page.waitForTimeout(captureIntervalMs);
			}

			const renderDeadline = Date.now() + timeoutMs;
			let png: Buffer<ArrayBufferLike> = Buffer.alloc(0);
			while (Date.now() < renderDeadline) {
				png = await canvas.screenshot({ type: 'png' });
				const stats = await sharp(png).stats();
				if (stats.channels.some(channel => channel.stdev > 0)) {
					break;
				}
				await page.waitForTimeout(50);
			}
			if (png.length === 0 || !(await sharp(png).stats()).channels.some(channel => channel.stdev > 0)) {
				throw new Error('Project preview did not render visible content before the timeout.');
			}
			pngFrames.push(png);
		}
		await writePreviewImage(pngFrames, resolvedOutputPath, framesPerSecond);
	} finally {
		try {
			await browser?.close();
		} finally {
			await previewServer.close();
		}
	}
}
