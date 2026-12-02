import type { RuntimeDirectiveLinePresentation } from '@8f4e/editor-state-types';
import highlightRuntimeDirective from './highlightRuntimeDirective';
import type { SyntaxFonts, SyntaxHighlighting } from './types';

export default function highlightSyntaxNote<T>(
	code: readonly string[],
	directiveLines: readonly RuntimeDirectiveLinePresentation[],
	fonts: SyntaxFonts<T>
): SyntaxHighlighting<T> {
	return code.map((line, sourceLineIndex) => {
		const colors = new Array<T | undefined>(line.length).fill(undefined);
		const delimiter = /^\s*(note|noteEnd)(?=\s|$)/.exec(line);
		if (delimiter && (sourceLineIndex === 0 || delimiter[1] === 'noteEnd')) {
			const start = delimiter[0].length - delimiter[1].length;
			colors[start] = fonts.fontInstruction;
			if (start + delimiter[1].length < line.length) colors[start + delimiter[1].length] = fonts.fontCode;
			return colors;
		}
		if (line.length > 0) colors[0] = fonts.fontCodeComment;
		const { directiveMarkerPositions } = directiveLines[sourceLineIndex];
		highlightRuntimeDirective(directiveMarkerPositions, colors, fonts.fontCode, fonts.fontCodeComment);
		return colors;
	});
}
