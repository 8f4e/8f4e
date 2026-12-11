import { promises as fs } from 'fs';
import path from 'path';
import { prepareRuntime } from './prepareRuntime';

interface RunCommandArgs {
	inputPath?: string;
	cycles: number;
	sets: string[];
	setJsons: string[];
	loadFiles: string[];
	dumps: string[];
	outPath?: string;
}

function parsePositiveInteger(raw: string, flag: string): number {
	const parsed = Number(raw);
	if (!Number.isInteger(parsed) || parsed < 0) {
		throw new Error(`Invalid ${flag} value: ${raw}`);
	}
	return parsed;
}

function parseRunArgs(args: string[]): RunCommandArgs {
	let inputPath: string | undefined;
	let cycles = 1;
	let outPath: string | undefined;
	const sets: string[] = [];
	const setJsons: string[] = [];
	const loadFiles: string[] = [];
	const dumps: string[] = [];

	for (let i = 0; i < args.length; i += 1) {
		const arg = args[i];

		if (arg === '--cycles') {
			cycles = parsePositiveInteger(args[i + 1] ?? '', '--cycles');
			i += 1;
			continue;
		}
		if (arg === '--set') {
			sets.push(args[i + 1] ?? '');
			i += 1;
			continue;
		}
		if (arg === '--set-json') {
			setJsons.push(args[i + 1] ?? '');
			i += 1;
			continue;
		}
		if (arg === '--load-file') {
			loadFiles.push(args[i + 1] ?? '');
			i += 1;
			continue;
		}
		if (arg === '--dump') {
			dumps.push(args[i + 1] ?? '');
			i += 1;
			continue;
		}
		if (arg === '--out') {
			outPath = args[i + 1];
			i += 1;
			continue;
		}
		if (!inputPath && !arg.startsWith('-')) {
			inputPath = arg;
			continue;
		}

		throw new Error(`Unknown run argument: ${arg}`);
	}

	return {
		inputPath,
		cycles,
		sets,
		setJsons,
		loadFiles,
		dumps,
		outPath,
	};
}

export function getRunUsage(): string {
	return 'Usage: cli run <input.8f4e> [--cycles <n>] [--set <id>=<value>]... [--set-json <id>=<json>]... [--load-file <id>=<path>]... [--dump <id>]... [--out <file.json>]';
}

export async function runRunCommand(args: string[]): Promise<void> {
	const parsed = parseRunArgs(args);

	if (!parsed.inputPath) {
		throw new Error(getRunUsage());
	}

	if (parsed.dumps.length === 0) {
		throw new Error('At least one --dump <id> is required');
	}

	const runner = await prepareRuntime({
		inputPath: parsed.inputPath,
		sets: parsed.sets,
		setJsons: parsed.setJsons,
		loadFiles: parsed.loadFiles,
	});

	runner.runCycles(parsed.cycles);

	const output: Record<string, number | number[]> = {};
	for (const id of parsed.dumps) {
		output[id] = runner.read(id);
	}

	const serialized = JSON.stringify(output, null, 2);

	if (parsed.outPath) {
		const resolvedOut = path.resolve(process.cwd(), parsed.outPath);
		await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
		await fs.writeFile(resolvedOut, serialized + '\n');
		return;
	}

	process.stdout.write(serialized + '\n');
}
