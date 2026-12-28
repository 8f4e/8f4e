import { EventEmitter } from 'node:events';
import { compileProject, parseProjectSource } from '@8f4e/compiler';
import type { EditorCodeBlock, ProjectLevel } from '@8f4e/editor-state-types';
import { getProjectGroups, getProjectModules } from '@8f4e/language-spec';
import { describe, expect, it } from 'vitest';
import { createMockCodeBlock } from '~/__tests__/helpers/mockEditorState';
import initState from '~/index';
import serializeProjectLevel from './serializeProjectLevel';

describe('serializeProjectLevel', () => {
	it('preserves signatures and callable bindings through loading and serialization', async () => {
		const emitter = new EventEmitter();
		const events = {
			on: emitter.on.bind(emitter),
			off: emitter.off.bind(emitter),
			dispatch: emitter.emit.bind(emitter),
		};
		const store = initState(events, { callbacks: {} });
		try {
			store.projectTransactions.load(
				parseProjectSource(`8f4e/v1
signature transform
param float value
signatureEnd float
function double
param float value
push value
mul 2.0
functionEnd float
entry main
module processor
fn& transform shape double
call shape 0.5
drop
moduleEnd
entryEnd`)
			);
			const saved = serializeProjectLevel(store.getState().project.rootLevel);
			expect(saved.signatures.map(block => block.code)).toEqual([
				['signature transform', 'param float value', 'signatureEnd float'],
			]);
			const compiled = await compileProject(saved);
			expect(compiled.compiledModules.processor.callableBindings).toMatchObject([
				{ name: 'shape', targetName: 'double' },
			]);
		} finally {
			store.dispose();
		}
	});

	it('shares readonly entry definitions, including empty entries, and excludes runtime level data', () => {
		const child: ProjectLevel = {
			path: 'worker',
			entries: ['foo', 'bar'],
			blocks: [],
			viewport: { centerColumn: 4, centerRow: 4 },
		};
		const level: ProjectLevel = {
			path: '',
			entries: ['main', 'rootEmpty'],
			viewport: { centerColumn: 16, centerRow: 16 },
			blocks: [
				createMockCodeBlock({ name: 'worker', entry: 'main', code: ['group worker', 'groupEnd'], childLevel: child }),
			],
		};
		const saved = serializeProjectLevel(level);
		const savedChild = getProjectGroups(saved)[0];
		expect(saved.entries).toBe(level.entries);
		expect(savedChild.entries).toBe(child.entries);
		level.entries = [...level.entries, 'later'];
		child.entries = [...child.entries, 'later'];
		expect(saved.entries).toEqual(['main', 'rootEmpty']);
		expect(savedChild.entries).toEqual(['foo', 'bar']);
		expect(savedChild.execution).toEqual([]);
		for (const project of [saved, savedChild]) {
			expect(project).not.toHaveProperty('path');
			expect(project).not.toHaveProperty('viewport');
		}
	});

	it('places editor blocks in their canonical collections', () => {
		const result = serializeProjectLevel({
			path: '',
			entries: ['main'],
			blocks: [
				createMockCodeBlock({
					code: ['module second', 'moduleEnd'],
					blockType: 'module',
					creationIndex: 2,
					entry: 'main',
					gridX: 10,
					gridY: 0,
				}),
				createMockCodeBlock({
					code: ['function first', 'functionEnd'],
					blockType: 'function',
					creationIndex: 1,
					gridX: 0,
					gridY: 0,
				}),
			],
		});

		expect(result.functions).toEqual([{ id: 1, code: ['function first', 'functionEnd'] }]);
		expect(getProjectModules(result)).toEqual([
			{ type: 'module', id: 2, code: ['module second', 'moduleEnd'], entry: 'main' },
		]);
	});

	it('sorts code blocks by grid position before mapping', () => {
		const blocks: EditorCodeBlock[] = [
			createMockCodeBlock({ name: 'a', code: ['line 1'], gridX: 20, gridY: 0 }),
			createMockCodeBlock({ name: 'b', code: ['line 2'], gridX: 0, gridY: 10 }),
			createMockCodeBlock({ name: 'c', code: ['line 3'], gridX: 0, gridY: 0 }),
		];

		const result = serializeProjectLevel({ path: '', entries: [], blocks: blocks });

		expect(result.unknown.map(block => block.code[0])).toEqual(['line 3', 'line 2', 'line 1']);
	});

	it('includes all notes regardless of their names in the exported project', () => {
		const blocks: EditorCodeBlock[] = [
			createMockCodeBlock({
				name: 'local',
				creationIndex: 0,
				blockType: 'note',
				code: ['note local.editorConfig', '; @config testSetting sample', 'noteEnd'],
			}),
			createMockCodeBlock({
				name: 'project-note',
				creationIndex: 1,
				blockType: 'note',
				code: ['note', 'project note', 'noteEnd'],
			}),
			createMockCodeBlock({
				name: 'typed-note',
				creationIndex: 2,
				blockType: 'note',
				code: ['note custom', 'Some custom note content', 'noteEnd'],
			}),
		];

		const result = serializeProjectLevel({ path: '', entries: [], blocks: blocks });

		expect(result.notes.map(block => block.code[0])).toEqual(['note local.editorConfig', 'note', 'note custom']);
	});

	it('stores module entries on module blocks', () => {
		const blocks: EditorCodeBlock[] = [
			createMockCodeBlock({
				name: 'main',
				creationIndex: 1,
				blockType: 'module',
				entry: 'main',
				code: ['module main', 'moduleEnd'],
			}),
			createMockCodeBlock({
				name: 'entry',
				creationIndex: 2,
				blockType: 'module',
				entry: 'entry1',
				code: ['module entry', 'moduleEnd'],
			}),
		];

		const result = serializeProjectLevel({ path: '', entries: ['main', 'entry1'], blocks: blocks });

		expect(getProjectModules(result)).toEqual([
			{ type: 'module', id: 1, code: ['module main', 'moduleEnd'], entry: 'main' },
			{ type: 'module', id: 2, code: ['module entry', 'moduleEnd'], entry: 'entry1' },
		]);
	});

	it('reconstructs recursively owned projects from nested project code-block slices', () => {
		const result = serializeProjectLevel({
			path: '',
			entries: ['main'],
			blocks: [
				createMockCodeBlock({
					name: 'Audio',
					entry: 'main',
					code: ['group Audio', '; keep this comment', 'expose level &voice:level', 'groupEnd'],
					childLevel: {
						entries: ['main'],
						path: '',
						blocks: [
							createMockCodeBlock({
								name: 'Oscillator',
								entry: 'main',
								code: ['group Oscillator', '; child comment', '', 'expose childLevel &voice:level', 'groupEnd'],
								childLevel: {
									entries: ['main'],
									path: '',
									blocks: [
										createMockCodeBlock({
											creationIndex: 1,
											blockType: 'module',
											entry: 'main',
											code: ['module voice', 'moduleEnd'],
										}),
									],
								},
							}),
						],
					},
				}),
			],
		});

		expect(getProjectGroups(result)[0]).toMatchObject({
			entries: ['main'],
			entry: 'main',
			name: 'Audio',

			code: ['group Audio', '; keep this comment', 'expose level &voice:level', 'groupEnd'],
			exposures: [
				{
					lineNumber: 2,
					name: 'level',
					targetModuleName: 'voice',
					targetMemoryName: 'level',
				},
			],
			execution: [
				{
					entry: 'main',
					entries: ['main'],
					id: 0,
					type: 'group',
					name: 'Oscillator',
					exposures: [{ name: 'childLevel', lineNumber: 3 }],

					execution: [{ type: 'module', id: 1, entry: 'main', code: ['module voice', 'moduleEnd'] }],
				},
			],
		});
	});

	it('preserves empty nested projects represented by project-group blocks', () => {
		const result = serializeProjectLevel({
			path: '',
			entries: ['main'],
			blocks: [
				createMockCodeBlock({
					name: 'Empty',
					entry: 'main',
					code: ['group Empty', 'groupEnd'],
					childLevel: { entries: [], path: '', blocks: [] },
				}),
			],
		});

		expect(getProjectGroups(result)).toEqual([
			{
				entry: 'main',
				entries: [],
				type: 'group',
				id: 0,
				name: 'Empty',

				code: ['group Empty', 'groupEnd'],
				entryExposures: [],
				exposures: [],
				execution: [],
				signatures: [],
				functions: [],
				constants: [],
				includes: [],
				notes: [],
				unknown: [],
			},
		]);
	});
	it('shares owned source for document blocks and nested projects across serializations', () => {
		const note = createMockCodeBlock({ blockType: 'note', code: ['note', 'original', 'noteEnd'] });
		const module = createMockCodeBlock({
			blockType: 'module',
			entry: 'main',
			code: ['module root', 'int value 1', 'moduleEnd'],
		});
		const child = createMockCodeBlock({
			blockType: 'module',
			entry: 'main',
			code: ['module child', 'int value 2', 'moduleEnd'],
		});
		const group = createMockCodeBlock({
			name: 'voice',
			entry: 'main',
			code: ['group voice', 'groupEnd'],
			childLevel: { entries: ['main'], path: '', blocks: [child] },
		});
		const blocks = [note, module, group];
		const saved = serializeProjectLevel({ path: '', entries: ['main'], blocks: blocks });
		const savedGroup = getProjectGroups(saved)[0];
		expect(saved.notes[0].code).toBe(note.code);
		expect(getProjectModules(saved)[0].code).toBe(module.code);
		expect(savedGroup.code).toBe(group.code);
		expect(getProjectModules(savedGroup)[0].code).toBe(child.code);

		note.code = note.code.with(1, 'changed');
		module.code = module.code.with(1, 'int value 3');
		group.code = group.code.toSpliced(1, 0, '; @testDirective');
		child.code = child.code.with(1, 'int value 4');
		expect(saved.notes[0].code).toEqual(['note', 'original', 'noteEnd']);
		expect(getProjectModules(saved)[0].code).toEqual(['module root', 'int value 1', 'moduleEnd']);
		expect(getProjectGroups(saved)[0].code).toEqual(['group voice', 'groupEnd']);
		expect(getProjectModules(getProjectGroups(saved)[0])[0].code).toEqual(['module child', 'int value 2', 'moduleEnd']);

		const updated = serializeProjectLevel({ path: '', entries: ['main'], blocks });
		expect(updated.notes[0].code).toBe(note.code);
		expect(getProjectModules(updated)[0].code).toBe(module.code);
		expect(getProjectGroups(updated)[0].code).toBe(group.code);
		expect(getProjectModules(getProjectGroups(updated)[0])[0].code).toBe(child.code);
	});

	it('produces identical JSON independently of live object keys and array order, including nested ties', () => {
		const first = createMockCodeBlock({
			blockType: 'module',
			entry: 'main',
			creationIndex: 1,
			gridX: 0,
			gridY: 0,
			code: ['module first', 'moduleEnd'],
		});
		const second = createMockCodeBlock({
			blockType: 'module',
			entry: 'main',
			creationIndex: 2,
			gridX: 0,
			gridY: 0,
			code: ['module second', '; @hide', 'moduleEnd'],
		});
		const group = createMockCodeBlock({
			name: 'voice',
			entry: 'main',
			creationIndex: 3,
			gridX: 4,
			gridY: 8,
			code: ['group voice', 'expose value &first:value', 'groupEnd'],
			childLevel: { entries: ['main'], path: '', blocks: [second, first] },
		});
		const blocks = [second, group, first];
		const reorder = (block: EditorCodeBlock): EditorCodeBlock =>
			({
				...Object.fromEntries(Object.entries(block).reverse()),
				...(block.childLevel === undefined
					? {}
					: {
							childLevel: {
								entries: ['main'],
								path: '',
								blocks: [...block.childLevel.blocks].reverse().map(reorder),
							},
						}),
			}) as EditorCodeBlock;
		const original = serializeProjectLevel({ path: '', entries: ['main'], blocks: blocks });
		const reordered = serializeProjectLevel({
			path: '',
			entries: ['main'],
			blocks: [...blocks].reverse().map(reorder),
		});

		expect(JSON.stringify(reordered)).toBe(JSON.stringify(original));
		expect(getProjectModules(original).map(block => block.id)).toEqual([1, 2]);
		expect(getProjectModules(getProjectGroups(original)[0]).map(block => block.id)).toEqual([1, 2]);
	});
});
