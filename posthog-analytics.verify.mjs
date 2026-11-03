#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════
//  Offline verification runner for the PostHog integration
//
//    node posthog-analytics.verify.mjs
//
//  Bundles the real src/services/analytics.ts with esbuild (already part of
//  this project's Vite toolchain) three times — configured, unconfigured
//  and token-without-host — then runs tests/posthog-analytics.test.mjs with
//  node:test. The child process gets a mostly empty environment, a synthetic
//  project token and no way to reach the network: nothing is deployed and
//  nothing is delivered.
// ═══════════════════════════════════════════════════════════

import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = import.meta.dirname;
const TEST_FILE = path.join(ROOT, 'tests', 'posthog-analytics.test.mjs');
const ANALYTICS_SOURCE = path.join(ROOT, 'src', 'services', 'analytics.ts');

// Synthetic values only. Deliberately not shaped like a real PostHog token
// (no phc_/phx_ prefix) and pointing at a reserved, non-routable host.
const SYNTHETIC_TOKEN = 'analytics-offline-verification-token';
const SYNTHETIC_HOST = 'https://ingest.analytics-test.invalid';

function fail(message) {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
}

function assertToolchain() {
  if (!existsSync(TEST_FILE)) fail(`missing test file: ${path.relative(ROOT, TEST_FILE)}`);
  if (!existsSync(ANALYTICS_SOURCE)) fail(`missing analytics source: ${path.relative(ROOT, ANALYTICS_SOURCE)}`);

  const testSource = readFileSync(TEST_FILE, 'utf8');
  if (!/\bassert\./.test(testSource)) fail('test file contains no assertions');
  if (!/\btest\(/.test(testSource)) fail('test file contains no tests');

  const manifestPath = path.join(ROOT, 'package.json');
  const lockPath = path.join(ROOT, 'package-lock.json');
  if (!existsSync(manifestPath) || !existsSync(lockPath)) fail('missing package.json or package-lock.json');

  let esbuild;
  try {
    esbuild = require('esbuild');
  } catch {
    fail('esbuild is not installed — run npm install before verifying');
  }
  return esbuild;
}

async function bundleVariants(esbuild, outDir) {
  const variants = [
    { name: 'analytics.configured.mjs', token: SYNTHETIC_TOKEN, host: SYNTHETIC_HOST },
    { name: 'analytics.unconfigured.mjs', token: '', host: '' },
    { name: 'analytics.nohost.mjs', token: SYNTHETIC_TOKEN, host: '' },
  ];

  for (const variant of variants) {
    await esbuild.build({
      entryPoints: [ANALYTICS_SOURCE],
      outfile: path.join(outDir, variant.name),
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'esnext',
      mainFields: ['module', 'main'],
      define: {
        'import.meta.env.VITE_POSTHOG_PROJECT_TOKEN': JSON.stringify(variant.token),
        'import.meta.env.VITE_POSTHOG_HOST': JSON.stringify(variant.host),
      },
      logLevel: 'silent',
    });
  }
}

/** OS/path/temp values only — no dotenv, no framework values, no real config. */
function childEnvironment(bundleDir) {
  const env = {
    VD_ANALYTICS_BUNDLES: bundleDir,
    NODE_ENV: 'test',
  };
  for (const key of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'windir', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'LANG', 'LC_ALL']) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

function parseCounts(output) {
  const patterns = {
    pass: /^(?:#|ℹ)\s*pass\s+(\d+)\s*$/m,
    fail: /^(?:#|ℹ)\s*fail\s+(\d+)\s*$/m,
    tests: /^(?:#|ℹ)\s*tests\s+(\d+)\s*$/m,
  };
  const counts = {};
  for (const [name, pattern] of Object.entries(patterns)) {
    const match = output.match(pattern);
    counts[name] = match ? Number(match[1]) : null;
  }
  return counts;
}

async function main() {
  const esbuild = assertToolchain();
  const bundleDir = mkdtempSync(path.join(tmpdir(), 'voicediary-posthog-verify-'));

  try {
    await bundleVariants(esbuild, bundleDir);

    // --test-force-exit: the SDK keeps timers alive after the suite finishes.
    const run = spawnSync(process.execPath, ['--test', '--test-force-exit', TEST_FILE], {
      cwd: ROOT,
      env: childEnvironment(bundleDir),
      encoding: 'utf8',
      shell: false,
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
    });

    if (run.error) fail(`could not run the test suite: ${run.error.message}`);

    const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    const counts = parseCounts(output);

    if (counts.pass === null) {
      console.error(output);
      fail('the test runner produced no summary (missing runner or crashed suite)');
    }
    if (counts.pass === 0) {
      console.error(output);
      fail('the suite reported zero passing tests');
    }
    if (run.status !== 0 || (counts.fail ?? 0) > 0) {
      console.error(output);
      fail(`${counts.fail ?? '?'} of ${counts.tests ?? '?'} offline tests failed`);
    }

    console.log(output.trim());
    console.log(
      `\n✓ offline verification passed — ${counts.pass} test${counts.pass === 1 ? '' : 's'}, ` +
      'no network delivery, synthetic project token only',
    );
  } finally {
    rmSync(bundleDir, { recursive: true, force: true });
  }
}

await main();
