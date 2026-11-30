import { compileProject, parseProjectSource } from '@8f4e/compiler';
import type { EditorPlugin } from '@8f4e/editor-core';
import { describe, expect, it, vi } from 'vitest';
import { exposedSource } from './__tests__/exposed-source';
import { setup } from './__tests__/setup';
import { createCrossfadePlugin } from './index';

const source = ['module audio', 'float dry 0.25', 'float wet 0.75', '; @crossfade &dry &wet', 'moduleEnd'];
describe('crossfade plugin', () => {
	it('rebinds controls after compilation relocates memory without changing layout', async () => {
		const test = await setup(createCrossfadePlugin, source);
		const inputRevision = test.state.compilerInputRevision;
		const replacement = await compileProject(
			parseProjectSource(['8f4e/v1', 'entry main', ...source, 'entryEnd'].join('\n')),
			{
				cache: test.compiled.cache,
				startingMemoryAllocationUnitAddress: 32,
			}
		);
		const layoutsChanged = vi.fn();
		test.events.on('codeBlockLayoutsChanged', layoutsChanged);
		const previous = test.compiled.memoryPlan.modules.audio.memory;
		const memory = replacement.memoryPlan.modules.audio.memory;
		expect(memory.dry.allocationUnitAddress).not.toBe(previous.dry.allocationUnitAddress);
		expect(memory.wet.allocationUnitAddress).not.toBe(previous.wet.allocationUnitAddress);

		test.publishCompileResult(replacement, inputRevision);
		expect(layoutsChanged).not.toHaveBeenCalled();
		test.render();
		const [x, y] = vi.mocked(test.draw.startGroup).mock.calls[0];
		test.events.dispatch('codeBlockPointerDown', {
			codeBlock: test.block,
			x: test.block.x + x - test.state.viewport.x,
			y: test.block.y + y + 1 - test.state.viewport.y,
		});
		expect(test.writeMemory.mock.calls).toEqual([
			[{ byteAddress: memory.dry.byteAddress, valueType: 'float32' }, 1],
			[{ byteAddress: memory.wet.byteAddress, valueType: 'float32' }, 0],
		]);
	});
	it('writes both fixed-reference targets while dragging', async () => {
		const test = await setup(createCrossfadePlugin, [
			'module audio',
			'float dry 0.25',
			'float wet 0.75',
			'float& left &dry',
			'float& right &wet',
			'; @crossfade left right',
			'moduleEnd',
		]);
		test.render();
		const [x, y] = vi.mocked(test.draw.startGroup).mock.calls[0];
		test.events.dispatch('codeBlockPointerDown', {
			codeBlock: test.block,
			x: test.block.x + x - test.state.viewport.x,
			y: test.block.y + y + 1 - test.state.viewport.y,
		});
		const memory = test.compiled.memoryPlan.modules.audio.memory;
		expect(test.memoryViews.float32[memory.dry.allocationUnitAddress]).toBe(1);
		expect(test.memoryViews.float32[memory.wet.allocationUnitAddress]).toBe(0);
	});
	it.each(['view', 'edit'] as const)('drags through pointer events in %s mode without moving the block', async mode => {
		const test = await setup(createCrossfadePlugin, source, { mode });
		test.render();
		const [localX, localY] = vi.mocked(test.draw.startGroup).mock.calls[0];
		const { x: beforeX, y: beforeY } = test.block;
		const x = test.block.x + localX - test.state.viewport.x;
		const y = test.block.y + localY + 1 - test.state.viewport.y;
		test.events.dispatch('pointerdown', { x: x + test.state.viewport.vGrid / 2, y, stopPropagation: false });
		const memory = test.compiled.memoryPlan.modules.audio.memory;
		expect(test.memoryViews.float32[memory.dry.allocationUnitAddress]).toBe(1);
		expect(test.memoryViews.float32[memory.wet.allocationUnitAddress]).toBe(0);
		const drag = { x: x + test.block.width, y, movementX: 20, movementY: 20, stopPropagation: false };
		test.events.dispatch('codeBlockPointerMove', drag);
		expect(drag.stopPropagation).toBe(true);
		expect(test.memoryViews.float32[memory.dry.allocationUnitAddress]).toBe(0);
		expect(test.memoryViews.float32[memory.wet.allocationUnitAddress]).toBe(1);
		expect([test.block.x, test.block.y]).toEqual([beforeX, beforeY]);
		test.events.dispatch('codeBlockPointerUp');
		test.writeMemory.mockClear();
		test.events.dispatch('codeBlockPointerMove', { ...drag, stopPropagation: false });
		expect(test.writeMemory).not.toHaveBeenCalled();
	});
	it('consumes drag movement before ordinary listeners registered earlier', async () => {
		const onMove = vi.fn();
		const plugin = (options: Parameters<typeof createCrossfadePlugin>[0]): EditorPlugin => ({
			id: 'crossfade-with-ordinary-listener',
			setup: context => {
				context.events.on('codeBlockPointerMove', onMove);
				const dispose = createCrossfadePlugin(options).setup(context);
				return () => {
					dispose();
					context.events.off('codeBlockPointerMove', onMove);
				};
			},
		});
		const test = await setup(plugin, source);
		test.render();
		const [localX, localY] = vi.mocked(test.draw.startGroup).mock.calls[0];
		const x = test.block.x + localX - test.state.viewport.x;
		const y = test.block.y + localY + 1 - test.state.viewport.y;
		test.events.dispatch('pointerdown', { x, y, stopPropagation: false });
		test.events.dispatch('codeBlockPointerMove', { x: x + 20, y, movementX: 20, movementY: 0, stopPropagation: false });
		expect(onMove).not.toHaveBeenCalled();
		test.events.dispatch('codeBlockPointerUp');
		test.events.dispatch('codeBlockPointerMove', { x: x + 40, y, movementX: 20, movementY: 0, stopPropagation: false });
		expect(onMove).toHaveBeenCalledOnce();
	});
	it('writes to the backing addresses of exposed project-group memory', async () => {
		const test = await setup(createCrossfadePlugin, exposedSource);
		test.render();
		const [x, y] = vi.mocked(test.draw.startGroup).mock.calls[0];
		test.events.dispatch('codeBlockPointerDown', {
			codeBlock: test.block,
			x: test.block.x + x + test.state.viewport.vGrid / 2 - test.state.viewport.x,
			y: test.block.y + y + 1 - test.state.viewport.y,
		});
		const memory = test.compiled.memoryPlan.modules['audio/voice'].memory;
		expect(test.memoryViews.float32[memory.level.allocationUnitAddress]).toBe(1);
		expect(test.memoryViews.float32[memory.wet.allocationUnitAddress]).toBe(0);
	});
	it('drops invalid references and rejects unsupported memory types', async () => {
		const test = await setup(createCrossfadePlugin, source);
		for (const code of [
			['module audio', '; @crossfade &dry &missing', 'moduleEnd'],
			['module audio', '; @crossfade &dry &dry', 'moduleEnd'],
		]) {
			test.update(code);
			test.render();
			if (code[1].includes('missing')) expect(test.draw.drawFill).not.toHaveBeenCalled();
			else expect(test.draw.drawFill).toHaveBeenCalled();
		}
		const integer = await setup(createCrossfadePlugin, [
			'module audio',
			'int dry 0',
			'float wet 0',
			'; @crossfade &dry &wet',
			'moduleEnd',
		]);
		integer.render();
		expect(integer.draw.drawFill).not.toHaveBeenCalled();
	});
	it('is optional, releases active interactions, and keeps editors independent', async () => {
		const omitted = await setup(createCrossfadePlugin, source, { installed: false });
		omitted.render();
		expect(omitted.block.gaps.size).toBe(0);
		expect(omitted.draw.drawFill).not.toHaveBeenCalled();
		const first = await setup(createCrossfadePlugin, source);
		const second = await setup(createCrossfadePlugin, source);
		first.render();
		const [x, y] = vi.mocked(first.draw.startGroup).mock.calls[0];
		first.events.dispatch('codeBlockPointerDown', {
			codeBlock: first.block,
			x: x - first.state.viewport.x,
			y: y + 1 - first.state.viewport.y,
		});
		first.uninstall();
		first.writeMemory.mockClear();
		first.events.dispatch('codeBlockPointerMove', { x: 500, y: 50, stopPropagation: false });
		first.update(source);
		first.render();
		second.render();
		expect(first.writeMemory).not.toHaveBeenCalled();
		expect(first.block.gaps.size).toBe(0);
		expect(first.draw.drawFill).not.toHaveBeenCalled();
		expect(second.draw.drawFill).toHaveBeenCalled();
	});
});
