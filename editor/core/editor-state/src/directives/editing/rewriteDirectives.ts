import { parseDirectiveContinuationArgs } from '../directiveRecords';
import { parseDirectiveLineRecord } from '../parseDirectiveLineRecord';

/** Rewrite each matching logical directive, including its continuation lines, leaving unrelated source unchanged. */
export function rewriteDirectives(
	code: readonly string[],
	name: string,
	rewrite: (args: string[], instructionPrefix: string | undefined) => string | undefined
): string[] {
	const result: string[] = [];
	for (let index = 0; index < code.length; index++) {
		const line = code[index];
		const { commentStart, record } = parseDirectiveLineRecord(line);
		if (record?.name !== name) {
			result.push(line);
			continue;
		}
		while (index + 1 < code.length) {
			const continuation = parseDirectiveContinuationArgs(code[index + 1]);
			if (continuation === undefined) break;
			record.args.push(...continuation);
			index++;
		}
		const replacement = rewrite(record.args, record.isTrailing ? line.slice(0, commentStart) : undefined);
		if (replacement !== undefined) result.push(replacement);
	}
	return result;
}
