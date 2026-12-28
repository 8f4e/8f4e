import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { generateProjectPreview } from '../../../tools/project-preview/dist/index.js';

import { projects as exampleProjects } from '../src/examples/projects.ts';
import { projects as unlistedProjects } from '../src/unlisted-examples/projects.ts';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const previewRoot = path.join(packageRoot, 'src', 'project-previews');
const exampleProjectRoot = fileURLToPath(import.meta.resolve('@8f4e/examples/projects'));
const compilerTestPreviewSource = fileURLToPath(
	import.meta.resolve('@8f4e/compiler/test-fixtures/argument-continuation.test.8f4e')
);
const audioAnimation = {
	captureIntervalMs: 1000,
	frameCount: 4,
	framesPerSecond: 2,
	startAtMs: 5000,
};
const textureAnimation = {
	captureIntervalMs: 350,
	frameCount: 4,
	framesPerSecond: 3,
	waitForIndicators: ['texture-runtime'],
};
const featuredProjects = [
	{ id: 'dx7-algorithm-5-eight-voices' },
	{ id: 'reverb', ...audioAnimation },
	{ id: 'hymn-to-aurora', ...audioAnimation },
	{ id: 'grids-patterns', position: { x: -8, y: -288 }, waitForIndicators: ['plugin:slider', 'compiler'] },
	{
		id: 'digit-classifier',
		position: { x: -1176, y: -192 },
		waitForIndicators: ['compiler', 'plugin:connectors', 'plugin:s-curve-wires'],
	},
	{ id: 'game-of-life', position: { x: -32, y: -320 }, ...textureAnimation },
	{ id: 'polyrhythm', position: { x: -8, y: -76 }, waitForIndicators: ['plugin:slider', 'compiler'] },
	{
		id: 'mandelbrot-smooth-zoom',
		position: { x: -160, y: -384 },
		waitForIndicators: ['plugin:texture-runtime', 'worker-runtime'],
	},
	{
		id: 'formant-synth',
		position: { x: -16, y: -152 },
		startAtMs: 1500,
		frameCount: 4,
		framesPerSecond: 3,
		captureIntervalMs: 450,
	},
	{
		id: 'mega-drive-vgm-player',
		position: { x: -2976, y: 104 },
		waitForIndicators: ['compiler', 'plugin:connectors'],
	},
	{ id: 'overlay-texture', position: { x: 328, y: -256 }, ...textureAnimation },
	{ id: 'self-playing-piano', position: { x: -16, y: 8 }, waitForIndicators: ['plugin:piano', 'compiler'] },
];

const jobs = [
	...[...exampleProjects, ...unlistedProjects].map(project => ({
		inputPath: path.join(exampleProjectRoot, project.path),
		outputPath: path.join(previewRoot, 'examples', project.path.replace(/\.8f4e$/, '.gif')),
	})),
	...featuredProjects.map(({ id, ...options }) => {
		const project = exampleProjects.find(candidate => candidate.id === id);
		if (!project) throw new Error(`Featured project not found: ${id}`);
		return {
			inputPath: path.join(exampleProjectRoot, project.path),
			outputPath: path.join(previewRoot, 'featured', `${id}.gif`),
			size: 256,
			...options,
		};
	}),
	{
		inputPath: compilerTestPreviewSource,
		outputPath: path.join(previewRoot, 'compiler-test.gif'),
	},
];

jobs.sort((left, right) => left.outputPath.localeCompare(right.outputPath));
await fs.rm(previewRoot, { recursive: true, force: true });

for (const job of jobs) {
	await generateProjectPreview({ format: 'icon', ...job });
	console.log(`Created ${path.relative(packageRoot, job.outputPath)}`);
}

console.log(`Generated ${jobs.length} project previews.`);
