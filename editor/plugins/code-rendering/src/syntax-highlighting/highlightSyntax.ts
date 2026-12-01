import type { CodeBlockType, EditorDirectiveLinePresentation } from '@8f4e/editor-state-types';
import highlightSyntax8f4e from './highlightSyntax8f4e';
import highlightSyntaxNote from './highlightSyntaxNote';
import type { SyntaxFonts, SyntaxHighlighting } from './types';

export default function highlightSyntax<T>(
	code: readonly string[],
	blockType: CodeBlockType,
	directiveLines: readonly EditorDirectiveLinePresentation[],
	fonts: SyntaxFonts<T>
): SyntaxHighlighting<T> {
	if (blockType !== 'note') return highlightSyntax8f4e(code, directiveLines, fonts);
	return highlightSyntaxNote(code, directiveLines, fonts);
}
