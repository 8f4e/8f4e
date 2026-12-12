import { createNodePreset } from '@8f4e/config/vitest';
import { mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(viteConfig, createNodePreset({ include: ['src/**/*.test.ts'] }));
