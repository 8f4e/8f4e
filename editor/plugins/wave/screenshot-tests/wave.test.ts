import type { PaletteConfig } from '@8f4e/editor-palette';
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import { setTestViewportSizeAtOrigin } from '@8f4e/editor-state-testing';
import initView, { type MemoryViews } from '@8f4e/web-ui';
import { Engine } from 'glugglugglug';
import { expect, onTestFinished, test } from 'vitest';
import { wavePlugin } from '../src/index';

type WaveMemory = Awaited<
	ReturnType<typeof setupCompiledBlockTest>
>['compiled']['memoryPlan']['modules'][string]['memory'];

async function drawWaveFixture(
	source: string,
	initialize: (views: MemoryViews, memory: WaveMemory) => void,
	colors: PaletteConfig = {}
) {
	const canvas = document.createElement('canvas');
	canvas.width = 768;
	canvas.height = 512;
	canvas.style.background = '#000';
	document.body.append(canvas);
	onTestFinished(() => canvas.remove());
	const { store, events, state, renderRegistry, compiled, memoryViews } = await setupCompiledBlockTest(
		['module audio', '; @pos 4 3', ...source.split('\n'), 'moduleEnd'],
		{ blockName: 'audio', plugin: wavePlugin }
	);
	setTestViewportSizeAtOrigin(state.viewport, canvas.width, canvas.height);
	store.set('editorConfig.color', colors);
	initialize(memoryViews, compiled.memoryPlan.modules.audio.memory);

	const renderer = await initView(store, events, new Engine(canvas), memoryViews, {
		loading: store.loading,
		renderRegistry,
	});

	try {
		renderer.renderFrame();
		await expect(canvas).toMatchScreenshot();
	} finally {
		renderer.destroy();
	}
}

test('wave plugin draws all heights with a live playhead', () =>
	drawWaveFixture(
		`float[] samples 64
float& buffer &samples
float* playhead &samples
; @wave &samples count(samples) playhead
; @wave2 buffer count(buffer) playhead
; @wave4 buffer count(buffer) playhead`,
		(views, memory) => {
			for (let index = 0; index < 64; index++)
				views.float32[memory.samples.byteAddress / 4 + index] = Math.sin((index * Math.PI * 4) / 63);
			views.int32[memory.playhead.allocationUnitAddress] = memory.samples.byteAddress + 40 * 4;
		}
	));

test('wave plugin follows double pointers to int16 samples', () =>
	drawWaveFixture(
		`int16[] samples 64
int16* selected &samples
int16** buffer &selected
int16* playhead &samples
int16** cursor &playhead
; @wave &samples count(samples) playhead
; @wave2 *buffer count(samples) *cursor
; @wave4 *buffer count(samples) *cursor`,
		(views, memory) => {
			for (let index = 0; index < 64; index++)
				views.int16[memory.samples.byteAddress / 2 + index] = Math.round(Math.sin((index * Math.PI * 4) / 63) * 32767);
			views.int32[memory.playhead.allocationUnitAddress] = memory.samples.byteAddress + 40 * 2;
			views.int32[memory.selected.allocationUnitAddress] = memory.samples.byteAddress;
			views.int32[memory.buffer.allocationUnitAddress] = memory.selected.byteAddress;
			views.int32[memory.cursor.allocationUnitAddress] = memory.playhead.byteAddress;
		}
	));

test('wave playhead remains visible with dark code colors on a gray theme', () =>
	drawWaveFixture(
		`float[] samples 64
float* playhead &samples
; @wave4 &samples count(samples) playhead`,
		(views, memory) => {
			for (let index = 0; index < 64; index++)
				views.float32[memory.samples.byteAddress / 4 + index] = Math.sin((index * Math.PI * 4) / 63);
			views.int32[memory.playhead.allocationUnitAddress] = memory.samples.byteAddress + 40 * 4;
		},
		{
			canvas: '#818c8e',
			surface: '#96a1a3',
			ink: '#1d282e',
			primary: '#5b1a29',
			secondary: '#09324f',
			highlight: '#80d2dc',
			warning: '#efb567',
		}
	));
