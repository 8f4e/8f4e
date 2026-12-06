import { parseDirectiveContinuationArgs, serializeDirectiveComment } from '../directiveRecords';
import { parseDirectiveLineRecord } from '../parseDirectiveLineRecord';

/** Replace one directive's raw arguments (including continuation lines) without changing neighboring directives. */
export function replaceDirectiveArguments(
	code: readonly string[],
	sourceLineIndex: number,
	args: readonly string[]
): string[] {
	const line = code[sourceLineIndex];
	const { commentStart, record } = parseDirectiveLineRecord(line);
	let end = sourceLineIndex + 1;
	while (end < code.length && parseDirectiveContinuationArgs(code[end]) !== undefined) end++;
	const prefix = record!.isTrailing ? line.slice(0, commentStart) : '';
	return [
		...code.slice(0, sourceLineIndex),
		prefix + serializeDirectiveComment(record!.name, args),
		...code.slice(end),
	];
}
