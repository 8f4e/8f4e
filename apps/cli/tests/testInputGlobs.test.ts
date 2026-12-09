import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runTestCommand } from '../src/test/command';

let root: string;
const inRoot = (...segments: string[]) => path.join(root, ...segments);

// Use a real, self-contained test entry so matched files go through the usual command.
const passingTest = `8f4e/v1

entry test
module addWorks
push 1
push 2
add
assertEqual 3
moduleEnd
entryEnd
`;

async function readInputFiles(inputSpecs: string[]): Promise<string[]> {
	const readFile = vi.spyOn(fs, 'readFile');
	try {
		await runTestCommand(inputSpecs);
		return readFile.mock.calls.map(([file]) => path.resolve(String(file)));
	} finally {
		readFile.mockRestore();
	}
}

async function readDirectoriesFor(inputSpecs: string[]): Promise<string[]> {
	const readdir = vi.spyOn(fs, 'readdir');
	try {
		await runTestCommand(inputSpecs);
		return readdir.mock.calls.map(([directory]) => path.resolve(String(directory)));
	} finally {
		readdir.mockRestore();
	}
}

describe('test command input globs', () => {
	beforeAll(async () => {
		root = await fs.mkdtemp(path.join(os.tmpdir(), '8f4e-cli-globs-'));
		const files = [
			['a.8f4em'],
			['b.8f4e'],
			['notes.txt'],
			['fixture-1', 'c.8f4em'],
			['fixture-1', 'deep', 'f.8f4em'],
			['fixture-1', 'deep', 'deeper', 'g.8f4em'],
			['fixture-2', 'd.8f4em'],
			['fixture-ab', 'e.8f4em'],
		];
		for (const segments of files) {
			await fs.mkdir(path.dirname(inRoot(...segments)), { recursive: true });
			await fs.writeFile(inRoot(...segments), passingTest);
		}
	});

	beforeEach(() => {
		vi.spyOn(process.stdout, 'write').mockReturnValue(true);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	afterAll(async () => {
		await fs.rm(root, { recursive: true, force: true });
	});

	it('matches a shallow glob in the starting directory only', async () => {
		await expect(readInputFiles([inRoot('*.8f4em')])).resolves.toEqual([inRoot('a.8f4em')]);
		await expect(readInputFiles([inRoot('?.8f4e')])).resolves.toEqual([inRoot('b.8f4e')]);
	});

	it('matches a fixed-depth glob with ? in a directory component', async () => {
		await expect(readInputFiles([inRoot('fixture-?', '*.8f4em')])).resolves.toEqual([
			inRoot('fixture-1', 'c.8f4em'),
			inRoot('fixture-2', 'd.8f4em'),
		]);
	});

	it('keeps recursive matching for ** segments and ** inside a component', async () => {
		await expect(readInputFiles([inRoot('**', '*.8f4em')])).resolves.toEqual([
			inRoot('a.8f4em'),
			inRoot('fixture-1', 'c.8f4em'),
			inRoot('fixture-1', 'deep', 'deeper', 'g.8f4em'),
			inRoot('fixture-1', 'deep', 'f.8f4em'),
			inRoot('fixture-2', 'd.8f4em'),
			inRoot('fixture-ab', 'e.8f4em'),
		]);
		await expect(readInputFiles([inRoot('fixture-1**.8f4em')])).resolves.toEqual([
			inRoot('fixture-1', 'c.8f4em'),
			inRoot('fixture-1', 'deep', 'deeper', 'g.8f4em'),
			inRoot('fixture-1', 'deep', 'f.8f4em'),
		]);
	});

	it('sorts and deduplicates overlapping inputs and explicit paths', async () => {
		await expect(
			readInputFiles([
				inRoot('fixture-?', '*.8f4em'),
				inRoot('*.8f4em'),
				inRoot('fixture-1', 'c.8f4em'),
				inRoot('fixture-*', 'c.8f4em'),
			])
		).resolves.toEqual([inRoot('a.8f4em'), inRoot('fixture-1', 'c.8f4em'), inRoot('fixture-2', 'd.8f4em')]);
	});

	it('returns explicit paths without reading directories', async () => {
		const readdir = vi.spyOn(fs, 'readdir');

		await expect(readInputFiles([inRoot('a.8f4em')])).resolves.toEqual([inRoot('a.8f4em')]);
		expect(process.stdout.write).toHaveBeenCalledWith('Ran 1 assertion.\n');
		expect(readdir).not.toHaveBeenCalled();
	});

	it('keeps the no-match and extension errors', async () => {
		await expect(runTestCommand([inRoot('*.missing')])).rejects.toThrow('No input files matched.');
		await expect(runTestCommand([inRoot('fixture-?', '*.8f4em'), inRoot('*.txt')])).rejects.toThrow(
			'Invalid input file'
		);
	});

	it('does not read directories deeper than a non-recursive glob can match', async () => {
		await expect(readDirectoriesFor([inRoot('*.8f4em')])).resolves.toEqual([path.resolve(root)]);

		const fixedDepth = await readDirectoriesFor([inRoot('fixture-?', '*.8f4em')]);
		expect(fixedDepth.sort()).toEqual(
			[root, inRoot('fixture-1'), inRoot('fixture-2'), inRoot('fixture-ab')].map(directory => path.resolve(directory))
		);

		const recursive = await readDirectoriesFor([inRoot('**', '*.8f4em')]);
		expect(recursive).toContain(path.resolve(inRoot('fixture-1', 'deep', 'deeper')));
	});
});
