import type { EditorDirectiveLinePresentation } from '@8f4e/editor-state-types';
import type { SyntaxFonts } from '../types';

export const syntaxFonts: SyntaxFonts<string> = {
	fontInstruction: 'instruction',
	fontCode: 'code',
	fontCodeComment: 'comment',
	fontNumbers: 'number',
	fontBinaryZero: 'zero',
	fontBinaryOne: 'one',
	fontBasePrefix: 'prefix',
};

export const noDirectiveLine: EditorDirectiveLinePresentation = { commentStart: -1, directiveMarkerPositions: [] };
