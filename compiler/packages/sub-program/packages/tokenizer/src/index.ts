export { parseCommentContinuationLine, parseFunctionDocumentationTagLine } from './parseFunctionDocumentation';
export { findInstructionCommentStart } from './parseLine';

import instructionParser from './syntax/instructionParser';

export type { SourceTokenLocation } from '@8f4e/language-spec';
export {
	foldArgumentContinuationLines,
	type PreparedSourceLines,
	prepareSourceLines,
	type SourceLine,
} from './sourceLines';
export * from './syntax';
export { instructionParser };
