import { parseProjectSource } from '@8f4e/compiler';
import { promises as fs } from 'fs';
import path from 'path';
import compileProjectModules from '../compile/compileProjectModules';
import { createRuntimeRunner } from './runtimeRunner';
import type { RuntimeRunner } from './types';

export interface PrepareRuntimeOptions {
	inputPath: string;
	sets: string[];
	setJsons: string[];
	loadFiles: string[];
}

function parseAssignment(raw: string): { id: string; value: string } {
	const eqIndex = raw.indexOf('=');
	if (eqIndex <= 0 || eqIndex === raw.length - 1) {
		throw new Error(`Invalid assignment: ${raw}`);
	}

	return {
		id: raw.slice(0, eqIndex),
		value: raw.slice(eqIndex + 1),
	};
}

export async function prepareRuntime(options: PrepareRuntimeOptions): Promise<RuntimeRunner> {
	const resolvedInput = path.resolve(process.cwd(), options.inputPath);
	if (path.extname(resolvedInput) !== '.8f4e') {
		throw new Error('Invalid input file: expected a .8f4e project file');
	}

	const inputRaw = await fs.readFile(resolvedInput, 'utf8');
	const project = parseProjectSource(inputRaw);

	const compileResult = await compileProjectModules(project, {
		compilerOptions: { startingMemoryAllocationUnitAddress: 0 },
	});

	const runner = await createRuntimeRunner(compileResult);

	runner.initialize();

	for (const raw of options.sets) {
		const { id, value } = parseAssignment(raw);
		const numericValue = Number(value);
		if (Number.isNaN(numericValue)) {
			throw new Error(`Invalid numeric value for --set ${id}: ${value}`);
		}
		runner.write(id, numericValue);
	}

	for (const raw of options.setJsons) {
		const { id, value } = parseAssignment(raw);
		const parsedValue = JSON.parse(value) as unknown;
		if (typeof parsedValue === 'number') {
			runner.write(id, parsedValue);
			continue;
		}
		if (Array.isArray(parsedValue) && parsedValue.every(item => typeof item === 'number')) {
			runner.write(id, parsedValue);
			continue;
		}
		throw new Error(`Invalid JSON value for --set-json ${id}: expected number or number[]`);
	}

	for (const raw of options.loadFiles) {
		const { id, value } = parseAssignment(raw);
		const resolvedFile = path.resolve(process.cwd(), value);
		const bytes = await fs.readFile(resolvedFile);
		runner.writeBytes(id, bytes);
	}

	return runner;
}
