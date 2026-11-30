import { createLibConfig } from '@8f4e/config/vite';
import { defineConfig } from 'vite';

const baseConfig = createLibConfig({
	entry: './src/index.ts',
	outDir: 'dist',
	emptyOutDir: false,
	external: ['@8f4e/language-spec', '@8f4e/editor-state', '@8f4e/editor-state/memory', '@8f4e/web-ui'],
});

export default defineConfig({
	...baseConfig,
	build: {
		...baseConfig.build,
		lib: {
			entry: { index: './src/index.ts', testing: './src/testing.ts' },
			formats: ['es'],
			fileName: (_format, entryName) => `${entryName}.js`,
		},
	},
});
