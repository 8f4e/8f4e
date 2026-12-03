import { PALETTE_INDICES } from '@8f4e/editor-palette';
import { setupCompiledBlockTest } from '@8f4e/editor-plugin-testing/program';
import { setSourceCaret } from '@8f4e/editor-state';
import { describe, expect, it } from 'vitest';
import { tooltipsPlugin } from './index';

async function setup(installed = true) {
	const fixture = await setupCompiledBlockTest(
		['module controls', 'int gate 0', 'push 1', 'push 2', 'add', 'drop', 'moduleEnd'],
		{ blockName: 'controls', plugin: installed ? tooltipsPlugin : undefined }
	);
	fixture.store.set('project.activeLevel.selectedBlock', fixture.block);
	setSourceCaret(fixture.store, 4, 0);
	return fixture;
}

describe('tooltips plugin', () => {
	it('draws selected-line documentation and compiler stack analysis through the overlay contribution', async () => {
		const test = await setup();
		test.render();
		expect(test.draw.drawFill).toHaveBeenCalledWith(
			expect.any(Number),
			expect.any(Number),
			PALETTE_INDICES.inverseSurface,
			expect.any(Number),
			5 * 16
		);
		expect(test.draw.drawFill.mock.calls.map(call => call[2])).toContain(PALETTE_INDICES.negativeSoft);
		test.store.set('project.activeLevel.selectedBlock', undefined);
		test.render();
		expect(test.draw.drawFill).not.toHaveBeenCalled();
	});

	it('has no tooltip contribution when omitted or disposed', async () => {
		const omitted = await setup(false);
		omitted.render();
		expect(omitted.draw.drawFill).not.toHaveBeenCalled();
		const installed = await setup();
		installed.uninstall();
		installed.render();
		expect(installed.draw.drawFill).not.toHaveBeenCalled();
	});

	it('keeps tooltip state and registrations independent across editors', async () => {
		const first = await setup();
		const second = await setup();
		first.uninstall();
		first.render();
		second.render();
		expect(first.draw.drawFill).not.toHaveBeenCalled();
		expect(second.draw.drawFill).toHaveBeenCalled();
	});
});
