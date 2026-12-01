import { prepareEditorDirectives } from '@8f4e/editor-state';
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

export const directiveLinesFor = (code: string[]) => prepareEditorDirectives(code).directiveLines;
