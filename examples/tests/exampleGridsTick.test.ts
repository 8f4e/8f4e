import { describe, expect, it } from 'vitest';
import { loadExample } from './exampleRuntime';

describe('Grids clock ticks', () => {
	it('holds trigger and accent flags between ticks while preserving density controls', async () => {
		const { modules, view, call } = await loadExample('audio/gridsPatterns.8f4e');
		const output = modules['grids/outputs'].memory;
		const gates = ['bd', 'sd', 'hh', 'accentBD', 'accentSD', 'accentHH'];
		const densities = ['densityBD', 'densitySD', 'densityHH'];
		const densityValues = [37, 129, 255];
		const read = (field: string) => view.getInt32(output[field].byteAddress, true);
		const write = (field: string, value: number) => view.setInt32(output[field].byteAddress, value, true);
		const tick = () => {
			view.setInt32(modules.clock.memory.phase.byteAddress, 48000 * 60, true);
			call('sample');
		};

		densities.forEach((field, index) => write(field, densityValues[index]));
		call('sample');
		expect(gates.map(read)).toEqual([0, 0, 0, 0, 0, 0]);

		tick();
		const firstStepGates = [1, 0, 1, 1, 0, 0];
		expect(gates.map(read)).toEqual(firstStepGates);
		expect(densities.map(read)).toEqual(densityValues);

		densities.forEach(field => write(field, 0));
		call('sample');
		expect(gates.map(read)).toEqual(firstStepGates);

		tick();
		expect(gates.map(read)).toEqual([0, 0, 0, 0, 0, 0]);
		expect(densities.map(read)).toEqual([0, 0, 0]);
	});
});
