import { EventEmitter } from 'node:events';
import { compileProject, parseProjectSource } from '@8f4e/compiler';
import { expect, it } from 'vitest';
import initState, {
	applyCodeBlockSourceEdits,
	getCallablePorts,
	projectCompilerResult,
	serializeToProject,
} from '~/index';
import { getProjectGroupMemoryExposures } from '~/memory/projectGroupMemoryExposures';
import resolveMemoryTarget from '~/memory/resolveMemoryTarget';

const source = `8f4e/v1
signature tick
signatureEnd
entry main
group voice
expose tick entry first
entry first
module counter
int count
moduleEnd
entryEnd
entry second
entryEnd
groupEnd
module scheduler
fn& tick run voice:tick
call run
moduleEnd
entryEnd`;

it.each([
	{ declarations: ['expose tick entry first', 'expose tick entry second'], lineNumber: 2 },
	{ declarations: ['expose tick entry first', 'expose tick &counter:count'], lineNumber: 2 },
	{ declarations: ['expose tick entry first extra'], lineNumber: 1 },
	{ declarations: ['expose tick entry first', 'expose broken entry child:port:extra'], lineNumber: 2 },
])('reports exposure errors after editing a group: $declarations', async ({ declarations, lineNumber }) => {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	try {
		store.projectTransactions.load(parseProjectSource(source));
		const state = store.getState();
		await compileProject(serializeToProject(state));
		const group = state.project.rootLevel.blocks.find(block => block.name === 'voice')!;
		const code = ['group voice', ...declarations, 'groupEnd'];
		applyCodeBlockSourceEdits(store, [{ codeBlock: group, code }]);
		expect(group.code).toEqual(code);
		await expect(compileProject(serializeToProject(state))).rejects.toMatchObject({
			diagnostic: {
				domain: 'syntax',
				instruction: 'expose',
				location: { kind: 'block', projectBlockId: group.creationIndex, projectGroupPath: '', lineNumber },
			},
		});
	} finally {
		store.dispose();
	}
});

it('keeps prototype-property group names usable before compilation and after worker transfer', async () => {
	const emitter = new EventEmitter();
	const events = { on: emitter.on.bind(emitter), off: emitter.off.bind(emitter), dispatch: emitter.emit.bind(emitter) };
	const store = initState(events, { callbacks: {} });
	try {
		const state = store.getState();
		for (const name of ['voice', 'constructor', 'toString', '__proto__']) {
			store.projectTransactions.load(
				parseProjectSource(
					source
						.replace('group voice', `group ${name}\nexpose count &counter:count`)
						.replace('voice:tick', `${name}:tick`)
				)
			);
			const group = state.project.rootLevel.blocks.find(block => block.name === name)!;
			expect(getCallablePorts(group, state).outputs).toEqual([]);
			expect(getProjectGroupMemoryExposures(group, state)).toEqual([]);
			const compiled = await compileProject(serializeToProject(state));
			store.set(
				'compiler.result',
				projectCompilerResult({ ...structuredClone(compiled), memoryGeneration: 1 }, state.compilerInputRevision)
			);
			expect(getCallablePorts(group, state).outputs).toHaveLength(1);
			expect(getProjectGroupMemoryExposures(group, state)).toHaveLength(1);
			expect(resolveMemoryTarget(state, { kind: 'project', groupPath: '' }, `${name}:count`)).toMatchObject({
				moduleId: `${name}/counter`,
			});
		}
	} finally {
		store.dispose();
	}
});
