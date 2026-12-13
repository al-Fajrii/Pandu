import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs'];
const INDEX_FILES = ['index.ts', 'index.tsx', 'index.js', 'index.mjs'];

function hasKnownExtension(pathname) {
  return /\.(?:[cm]?[jt]sx?)$/.test(pathname);
}

function resolveCandidate(basePath) {
  if (hasKnownExtension(basePath) && existsSync(basePath)) return basePath;
  for (const extension of EXTENSIONS) {
    if (existsSync(`${basePath}${extension}`)) return `${basePath}${extension}`;
  }
  for (const indexFile of INDEX_FILES) {
    const candidate = join(basePath, indexFile);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Node's --experimental-strip-types requires explicit file extensions, while
 * Vercel's esbuild bundler requires relative API imports without `.ts`.
 * This resolver lets the local test runner consume the extensionless API imports.
 */
export async function resolve(specifier, context, nextResolve) {
  const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
  if (!isRelative || hasKnownExtension(specifier) || !context.parentURL) {
    return nextResolve(specifier, context);
  }

  const basePath = fileURLToPath(new URL(specifier, context.parentURL));
  const resolved = resolveCandidate(basePath);
  if (resolved) {
    return { url: pathToFileURL(resolved).href, shortCircuit: true };
  }

  return nextResolve(specifier, context);
}
