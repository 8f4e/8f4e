import { promises as fs } from 'fs';
import path from 'path';
import { prepareRuntime } from '../run/prepareRuntime';

interface CaptureCommandArgs {
	inputPath?: string;
	bufferId?: string;
	cycles: number;
	repeat: number;
	sets: string[];
	setJsons: string[];
	loadFiles: string[];
	outPath?: string;
}

function parsePositiveInteger(raw: string, flag: string): number {
	const parsed = Number(raw);
	if (!Number.isInteger(parsed) || parsed <= 0) {
		throw new Error(`Invalid ${flag} value: ${raw}`);
	}
	return parsed;
}

function parseCaptureArgs(args: string[]): CaptureCommandArgs {
	let inputPath: string | undefined;
	let bufferId: string | undefined;
	let cycles = 128;
	let repeat = 1;
	let outPath: string | undefined;
	const sets: string[] = [];
	const setJsons: string[] = [];
	const loadFiles: string[] = [];

	for (let i = 0; i < args.length; i += 1) {
		const arg = args[i];

		if (arg === '--buffer') {
			bufferId = args[i + 1];
			i += 1;
			continue;
		}
		if (arg === '--cycles') {
			cycles = parsePositiveInteger(args[i + 1] ?? '', '--cycles');
			i += 1;
			continue;
		}
		if (arg === '--repeat') {
			repeat = parsePositiveInteger(args[i + 1] ?? '', '--repeat');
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
		if (arg === '--out') {
			outPath = args[i + 1];
			i += 1;
			continue;
		}
		if (!inputPath && !arg.startsWith('-')) {
			inputPath = arg;
			continue;
		}

		throw new Error(`Unknown capture argument: ${arg}`);
	}

	return {
		inputPath,
		bufferId,
		cycles,
		repeat,
		sets,
		setJsons,
		loadFiles,
		outPath,
	};
}

export function getCaptureUsage(): string {
	return 'Usage: cli capture <input.8f4e> --buffer <id> [--cycles <n>] [--repeat <n>] [--set <id>=<value>]... [--set-json <id>=<json>]... [--load-file <id>=<path>]... --out <file.bin>';
}

export async function runCaptureCommand(args: string[]): Promise<void> {
	const parsed = parseCaptureArgs(args);

	if (!parsed.inputPath || !parsed.bufferId || !parsed.outPath) {
		throw new Error(getCaptureUsage());
	}

	const runner = await prepareRuntime({
		inputPath: parsed.inputPath,
		sets: parsed.sets,
		setJsons: parsed.setJsons,
		loadFiles: parsed.loadFiles,
	});

	const chunks: Uint8Array[] = [];
	for (let i = 0; i < parsed.repeat; i += 1) {
		runner.runCycles(parsed.cycles);
		chunks.push(runner.readBytes(parsed.bufferId));
	}

	const resolvedOut = path.resolve(process.cwd(), parsed.outPath);
	await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
	await fs.writeFile(resolvedOut, Buffer.concat(chunks));
}
