import { syntaxErrorAt } from '@8f4e/compiler-diagnostics';
import type {
	DocumentBlockType,
	ProjectBlock,
	ProjectEntryExposure,
	ProjectEntryName,
	ProjectExecutableBlock,
	ProjectGroupObjectModel,
	ProjectMemoryExposure,
	ProjectObjectModel,
} from '@8f4e/language-spec';
import {
	documentBlockInstructionByType,
	documentBlockInstructionPairs,
	projectInstructions,
} from '@8f4e/language-spec';
import { classifyProjectScopeLine, SyntaxErrorCode } from '@8f4e/tokenizer';
import { FORMAT_HEADER } from './delimiters';
import { parseProjectEntryExposureLine } from './projectEntryExposure';
import { getEntryName } from './projectLines';
import { parseProjectMemoryExposureLine } from './projectMemoryExposure';
import {
	isBlock,
	readProjectSource,
	type SourceBlock,
	type SourceGroupBlock,
	type SourceLine,
	type SourceNode,
	sourceLines,
} from './projectSource';
import { expandProjectTemplateNodes } from './projectTemplates';

function createScopeBuilder() {
	return {
		entries: [] as ProjectEntryName[],
		execution: [] as ProjectExecutableBlock[],
		signatures: [] as ProjectBlock[],
		functions: [] as ProjectBlock[],
		constants: [] as ProjectBlock[],
		includes: [] as ProjectBlock[],
		notes: [] as ProjectBlock[],
		unknown: [],
	};
}

type ScopeBuilder = ReturnType<typeof createScopeBuilder>;
type ScopeContext =
	| { kind: 'root'; project: ScopeBuilder }
	| {
			kind: 'group';
			project: ScopeBuilder & {
				code: string[];
				exposures: ProjectMemoryExposure[];
				entryExposures: ProjectEntryExposure[];
			};
	  }
	| { kind: 'entry'; project: ScopeBuilder; name: string };

/** Block ids remain unique expanded-source positions; source spans keep original document rows for errors. */
type ExpandedSourcePosition = { nextLineNumber: number };

function addBlock(
	target: ScopeBuilder,
	node: SourceBlock,
	type: DocumentBlockType,
	id: number,
	position: ExpandedSourcePosition,
	entry?: string
): void {
	const code = sourceLines([node]);
	position.nextLineNumber += code.length - 2;
	const block: ProjectBlock = { id, code };
	if (type === 'module') {
		if (!entry)
			throw syntaxErrorAt(
				SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
				`Parse error at line ${node.start.lineNumber}: module blocks must be inside an entry block`,
				{ kind: 'document' },
				{ lineNumber: node.start.lineNumber - 1 }
			);
		target.execution.push({ ...block, type: 'module', entry });
	} else {
		const collections = {
			signature: target.signatures,
			function: target.functions,
			constants: target.constants,
			includes: target.includes,
			note: target.notes,
		};
		collections[type].push(block);
	}
}

function readGroup(
	node: SourceGroupBlock,
	entry: string,
	id: number,
	position: ExpandedSourcePosition
): ProjectGroupObjectModel {
	const group = {
		...createScopeBuilder(),
		type: 'group',
		id,
		name: node.header.name,
		entry,
		code: [node.start.text],
		exposures: [] as ProjectMemoryExposure[],
		entryExposures: [] as ProjectEntryExposure[],
	} satisfies ProjectGroupObjectModel;
	readScope(node.children, { kind: 'group', project: group }, position);
	group.code.push(node.end.text);
	return group;
}

function readScopeLine(node: SourceLine, context: ScopeContext): void {
	const line = node.text;
	const trimmed = line.trim();
	if (context.kind === 'group') {
		const { project } = context;
		if (node.declaration === 'expose' && /^expose\s+\S+\s+entry(?:\s|$)/.test(trimmed)) {
			const exposure = { ...parseProjectEntryExposureLine(trimmed, node.lineNumber), lineNumber: project.code.length };
			if ([...project.entryExposures, ...project.exposures].some(item => item.name === exposure.name))
				throw syntaxErrorAt(
					SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
					`Duplicate exposure "${exposure.name}"`,
					{ kind: 'document' },
					{ lineNumber: node.lineNumber - 1 }
				);
			project.entryExposures.push(exposure);
		} else if (node.declaration === 'expose') {
			const exposure = {
				...parseProjectMemoryExposureLine(trimmed, node.lineNumber),
				lineNumber: project.code.length,
			};
			if ([...project.exposures, ...project.entryExposures].some(item => item.name === exposure.name))
				throw syntaxErrorAt(
					SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
					`Parse error at line ${node.lineNumber}: duplicate exposure "${exposure.name}"`,
					{ kind: 'document' },
					{ lineNumber: node.lineNumber - 1 }
				);
			project.exposures.push(exposure);
		}
		project.code.push(line);
		return;
	}
	const scopeLine = classifyProjectScopeLine(line);
	if (scopeLine.kind === 'gap') return;
	if (context.kind === 'entry')
		throw syntaxErrorAt(
			SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
			`Parse error at line ${node.lineNumber}: entry "${context.name}" can only contain module or group blocks, got "${trimmed}"`,
			{ kind: 'document' },
			{ lineNumber: node.lineNumber - 1 }
		);
	const message =
		scopeLine.kind === 'declaration'
			? `instruction "${scopeLine.instruction}" is only allowed in a group body`
			: `expected opener keyword, got "${trimmed}"`;
	throw syntaxErrorAt(
		SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
		`Parse error at line ${node.lineNumber}: ${message}`,
		{ kind: 'document' },
		{ lineNumber: node.lineNumber - 1 }
	);
}

function readScopeBlock(node: SourceBlock, context: ScopeContext, id: number, position: ExpandedSourcePosition): void {
	const { project } = context;
	if (node.opener === 'entry') {
		if (context.kind === 'entry')
			throw syntaxErrorAt(
				SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
				`Parse error at line ${node.start.lineNumber}: entry blocks cannot be nested inside entries`,
				{ kind: 'document' },
				{ lineNumber: node.start.lineNumber - 1 }
			);
		const name = getEntryName(node.start.text, node.start.lineNumber);
		if (!project.entries.includes(name)) project.entries.push(name);
		readScope(node.children, { kind: 'entry', project, name }, position);
		return;
	}
	if (node.opener === 'group') {
		if (context.kind !== 'entry')
			throw syntaxErrorAt(
				SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
				`Parse error at line ${node.start.lineNumber}: group blocks must be inside an entry block`,
				{ kind: 'document' },
				{ lineNumber: node.start.lineNumber - 1 }
			);
		const group = readGroup(node, context.name, id, position);
		if (project.execution.some(block => block.type === 'group' && block.name === group.name))
			throw syntaxErrorAt(
				SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
				`Parse error at line ${node.start.lineNumber}: duplicate sibling group "${group.name}"`,
				{ kind: 'document' },
				{ lineNumber: node.start.lineNumber - 1 }
			);
		project.execution.push(group);
		return;
	}
	const entry = context.kind === 'entry' ? context.name : undefined;
	if (entry && node.opener !== documentBlockInstructionByType.module.start)
		throw syntaxErrorAt(
			SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
			`Parse error at line ${node.start.lineNumber}: entry "${entry}" can only contain module or group blocks, got "${node.start.text.trim()}"`,
			{ kind: 'document' },
			{ lineNumber: node.start.lineNumber - 1 }
		);
	const type = documentBlockInstructionPairs.find(({ start }) => start === node.opener)!.type;
	addBlock(project, node, type, id, position, entry);
}

function readScope(nodes: SourceNode[], context: ScopeContext, position: ExpandedSourcePosition): void {
	for (const node of nodes) {
		if (isBlock(node)) {
			const id = position.nextLineNumber++;
			readScopeBlock(node, context, id, position);
			position.nextLineNumber++;
		} else {
			position.nextLineNumber++;
			readScopeLine(node, context);
		}
	}
}

/** Parses `.8f4e` text into the canonical compiler-owned project object model. */
export function parseProjectSource(text: string): ProjectObjectModel {
	const header = text.split('\n', 1)[0].trim();
	if (header !== FORMAT_HEADER)
		throw syntaxErrorAt(
			SyntaxErrorCode.INVALID_BLOCK_STRUCTURE,
			`Invalid .8f4e file: expected header "${FORMAT_HEADER}", got "${header}"`,
			{ kind: 'document' },
			{ lineNumber: 0 }
		);
	const project = createScopeBuilder();
	const nodes = readProjectSource(text, [projectInstructions.template]).slice(1);
	readScope(expandProjectTemplateNodes(nodes), { kind: 'root', project }, { nextLineNumber: 2 });
	return project;
}
