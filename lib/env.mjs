import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));

// Reads .env when it exists. Variables already set in the environment win, as with loadEnvFile.
export function loadDotEnv() {
  try {
    loadEnvFile(resolve(projectRoot, '.env'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
