import { parseDirectiveRecords } from './directiveRecords';

const MAX_INLINE_ARGUMENT_LENGTH = 64;
const REFERENCE_PATTERN = /^\[long:\d+\]$/;

export function isLongDirectiveArgumentReference(argument: string): boolean {
	return REFERENCE_PATTERN.test(argument);
}

/** Replace actual directive argument tokens without changing surrounding source or whitespace. */
function mapDirectiveArguments(code: string[], transform: (argument: string) => string): string[] {
	let result = code;
	let previousRow = -1;
	let cursor = 0;
	let parts: string[] = [];
	const finishRow = () => {
		if (previousRow === -1) return;
		parts.push(code[previousRow].slice(cursor));
		result[previousRow] = parts.join('');
	};
	parseDirectiveRecords(code, undefined, (argument, row, column) => {
		const replacement = transform(argument);
		if (replacement === argument) return;
		if (result === code) result = [...code];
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
	return result;
}

/** Project-local immutable values. Keep old labels available for undo/redo until project replacement. */
export class LongDirectiveArguments {
	readonly values = new Map<string, string>();
	private readonly references = new Map<string, string>();
	private readonly reserved = new Set<string>();
	private nextId = 0;

	/** An authored missing label must not silently become bound to an unrelated value. */
	reserveMissingReferences(code: readonly string[]): void {
		if (!code.some(line => line.includes('[long:'))) return;
		parseDirectiveRecords(code, undefined, label => {
			if (isLongDirectiveArgumentReference(label) && !this.values.has(label)) this.reserved.add(label);
		});
	}

	compact(code: string[]): string[] {
		if (!code.some(line => line.length > MAX_INLINE_ARGUMENT_LENGTH)) return code;
		return mapDirectiveArguments(code, argument => {
			if (argument.length <= MAX_INLINE_ARGUMENT_LENGTH || isLongDirectiveArgumentReference(argument)) return argument;
			const existing = this.references.get(argument);
			if (existing !== undefined) return existing;
			let label: string;
			do {
				label = `[long:${this.nextId++}]`;
			} while (this.reserved.has(label));
			this.values.set(label, argument);
			this.references.set(argument, label);
			return label;
		});
	}
}

/** Expand valid labels for portable source, leaving unresolved labels editable and visible. */
export function expandLongDirectiveArguments(code: string[], values: ReadonlyMap<string, string>): string[] {
	if (!values.size || !code.some(line => line.includes('[long:'))) return [...code];
	const expanded = mapDirectiveArguments(code, argument => values.get(argument) ?? argument);
	return expanded === code ? [...code] : expanded;
}
