export { parseCommentContinuationLine, parseFunctionDocumentationTagLine } from './parseFunctionDocumentation';
export { findInstructionCommentStart } from './parseLine';

import instructionParser from './syntax/instructionParser';

export {
	foldArgumentContinuationLines,
	type PreparedSourceLines,
	prepareSourceLines,
	type SourceLine,
} from './sourceLines';
export * from './syntax';
export { instructionParser };
