import { findInstructionCommentStart } from '../parseLine';

/**
 * Checks if a line contains the #skipExecution compiler directive.
 * @param line - The line to check.
 * @returns True if the line is a #skipExecution directive, false otherwise.
 */
export default function isSkipExecutionDirective(line: string): boolean {
	const commentStart = findInstructionCommentStart(line);
	const instruction = commentStart === -1 ? line : line.slice(0, commentStart);
	return instruction.trim() === '#skipExecution';
}
