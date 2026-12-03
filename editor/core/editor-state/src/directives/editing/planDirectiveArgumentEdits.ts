import type { DirectiveArgumentEdit, EditorCodeBlock, ParsedDirectiveRecord } from '@8f4e/editor-state-types';
import type { LongDirectiveArguments } from '../longDirectiveArguments';
import { replaceDirectiveArguments } from './replaceDirectiveArguments';

function groupByDirective(edits: readonly DirectiveArgumentEdit[]) {
	const byBlock = new Map<EditorCodeBlock, Map<number, Map<number, DirectiveArgumentEdit>>>();
	for (const edit of edits) {
		const { codeBlock, directive, argumentIndex } = edit;
		if (codeBlock.readOnly) continue;
		let byLine = byBlock.get(codeBlock);
		if (!byLine) byBlock.set(codeBlock, (byLine = new Map()));
		let byIndex = byLine.get(directive.sourceLineIndex);
		if (!byIndex) byLine.set(directive.sourceLineIndex, (byIndex = new Map()));
		byIndex.set(argumentIndex, edit);
	}
	return byBlock;
}

/** Resolve edits to one directive, retaining existing reference tokens in the source. */
function editDirective(
	directive: ParsedDirectiveRecord,
	edits: Map<number, DirectiveArgumentEdit>,
	longArguments: LongDirectiveArguments,
	longArgumentUpdates: Map<string, string>
) {
	const args: string[] = [];
	const count = Math.max(directive.args.length, ...[...edits.keys()].map(index => index + 1));
	let sourceChanged = false;
	for (let index = 0; index < count; index++) {
		const reference = directive.longArgumentReferences?.[index];
		const previous = reference ?? directive.args[index];
		const edit = edits.get(index);
		if (!edit) {
			if (previous !== undefined) args.push(previous);
			continue;
		}
		const { value, preferReference } = edit;
		if (value === undefined) {
			sourceChanged ||= previous !== undefined;
		} else if (reference !== undefined) {
			longArgumentUpdates.set(reference, value);
			args.push(reference);
		} else if (preferReference) {
			args.push(longArguments.create(value));
			sourceChanged = true;
		} else {
			args.push(value);
			sourceChanged ||= previous !== value;
		}
	}
	return sourceChanged ? args : undefined;
}

/** Translate argument changes into source edits and in-place long argument updates. */
export function planDirectiveArgumentEdits(
	edits: readonly DirectiveArgumentEdit[],
	longArguments: LongDirectiveArguments
) {
	const updates: { codeBlock: EditorCodeBlock; code: string[] }[] = [];
	const longArgumentUpdates = new Map<string, string>();
	for (const [codeBlock, byLine] of groupByDirective(edits)) {
		let code = codeBlock.code;
		// Rewriting a continuation must not shift later edit targets.
		for (const [row, byIndex] of [...byLine].sort(([first], [second]) => second - first)) {
			const directive = codeBlock.parsedDirectives.find(directive => directive.sourceLineIndex === row)!;
			const args = editDirective(directive, byIndex, longArguments, longArgumentUpdates);
			if (args) code = replaceDirectiveArguments(code, row, args);
		}
		if (code !== codeBlock.code) updates.push({ codeBlock, code });
	}
	return { updates, longArgumentUpdates };
}
