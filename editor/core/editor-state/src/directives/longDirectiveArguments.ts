import type { ParsedDirectiveRecord } from '@8f4e/editor-state-types';
import { isLongDirectiveArgumentReference, parseDirectiveRecords } from './directiveRecords';

const MAX_INLINE_ARGUMENT_LENGTH = 64;

/** Replace actual directive argument tokens without changing surrounding source or whitespace. */
function mapDirectiveArguments(code: readonly string[], transform: (argument: string) => string): readonly string[] {
	let result: string[] | undefined;
	let previousRow = -1;
	let cursor = 0;
	let parts: string[] = [];
	const finishRow = () => {
		if (!result || previousRow === -1) return;
		parts.push(code[previousRow].slice(cursor));
		result[previousRow] = parts.join('');
	};
	parseDirectiveRecords(code, undefined, (argument, row, column) => {
		const replacement = transform(argument);
		if (replacement === argument) return;
		result ??= [...code];
		if (row !== previousRow) {
			finishRow();
			previousRow = row;
			cursor = 0;
			parts = [];
		}
		parts.push(code[row].slice(cursor, column), replacement);
		cursor = column + argument.length;
	});
	finishRow();
	return result ?? code;
}

/** Owns project-local argument references, which remain available until project replacement. */
export class LongDirectiveArguments {
	private readonly entries = new Map<string, string>();
	readonly values: ReadonlyMap<string, string> = this.entries;
	private readonly reserved = new Set<string>();
	private nextId = 0;

	/** Reserve labels from incoming source before any arguments are compacted during project loading. */
	reserveSourceReferences(code: readonly string[]): void {
		if (!code.some(line => line.includes('[long:'))) return;
		this.reserveMissingReferences(parseDirectiveRecords(code));
	}

	/** Reserve authored missing labels so later allocations cannot resolve them accidentally. */
	reserveMissingReferences(records: readonly ParsedDirectiveRecord[]): void {
		for (const { args, longArgumentReferences } of records) {
			for (let index = 0; index < args.length; index++) {
				if (longArgumentReferences?.[index] !== undefined) continue;
				const label = args[index];
				if (isLongDirectiveArgumentReference(label) && !this.entries.has(label)) this.reserved.add(label);
			}
		}
	}

	/** Allocate a fresh reference even when another argument has the same value. */
	create(value: string): string {
		let label: string;
		do {
			label = `[long:${this.nextId++}]`;
		} while (this.reserved.has(label));
		this.entries.set(label, value);
		return label;
	}

	/** Replace an existing value, without allocating a new reference. */
	set(reference: string, value: string): boolean {
		const previous = this.entries.get(reference);
		if (previous === undefined || previous === value) return false;
		this.entries.set(reference, value);
		return true;
	}

	/** Store a long argument as a reference; preserve short values and authored labels inline. */
	compactArgument(argument: string): string {
		if (argument.length <= MAX_INLINE_ARGUMENT_LENGTH || isLongDirectiveArgumentReference(argument)) return argument;
		return this.create(argument);
	}

	/** Ingest caller-owned source, retaining an independent array even when no arguments change. */
	compact(code: readonly string[]): readonly string[] {
		const compacted = code.some(line => line.length > MAX_INLINE_ARGUMENT_LENGTH)
			? mapDirectiveArguments(code, argument => this.compactArgument(argument))
			: code;
		return compacted === code ? [...code] : compacted;
	}
}

/** Expand valid labels for portable source, leaving unresolved labels editable and visible. */
export function expandLongDirectiveArguments(
	code: readonly string[],
	values: ReadonlyMap<string, string>
): readonly string[] {
	if (!values.size || !code.some(line => line.includes('[long:'))) return code;
	return mapDirectiveArguments(code, argument => values.get(argument) ?? argument);
}
