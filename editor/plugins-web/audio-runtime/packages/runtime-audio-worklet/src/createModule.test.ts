import { afterEach, describe, expect, it, vi } from 'vitest';

import createModule from './createModule';

function mockInstantiation(exports: WebAssembly.Exports) {
	vi.spyOn(WebAssembly, 'instantiate').mockResolvedValue({
		instance: { exports } as WebAssembly.Instance,
		module: {} as WebAssembly.Module,
	} as WebAssembly.WebAssemblyInstantiatedSource);
}

describe('createModule', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('uses the main export to fill each audio buffer by default', async () => {
		const main = vi.fn();
		mockInstantiation({
			main,
			initDefaults: vi.fn(),
			buffer: vi.fn(),
		});

		const result = await createModule(new WebAssembly.Memory({ initial: 1 }), new Uint8Array());

		expect(result.buffer).toBe(main);
	});

	it('uses the configured export to fill each audio buffer', async () => {
		const entry = 'alternate';
		const render = vi.fn();
		mockInstantiation({
			main: vi.fn(),
			initDefaults: vi.fn(),
			[entry]: render,
		});

		const result = await createModule(new WebAssembly.Memory({ initial: 1 }), new Uint8Array(), entry);

		expect(result.buffer).toBe(render);
	});

	it('returns an empty buffer function when the export is missing', async () => {
		mockInstantiation({
			initDefaults: vi.fn(),
		});

		const result = await createModule(new WebAssembly.Memory({ initial: 1 }), new Uint8Array());

		expect(result.buffer).toBeTypeOf('function');
		expect(() => result.buffer()).not.toThrow();
	});
});
