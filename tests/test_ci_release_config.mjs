import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function readJson(relPath) {
  const fullPath = path.join(repoRoot, relPath);
  assert.ok(fs.existsSync(fullPath), `Expected file to exist: ${relPath}`);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

describe('CI and Release Management configuration', () => {
  it('configures GitHub Actions CI workflow for push to main and pull_request', () => {
    const ciPath = path.join(repoRoot, '.github', 'workflows', 'ci.yml');
    assert.ok(fs.existsSync(ciPath), '.github/workflows/ci.yml must exist');
    const content = fs.readFileSync(ciPath, 'utf8');

    assert.match(content, /push:/);
    assert.match(content, /branches:\s*\n\s*-\s*main/);
    assert.match(content, /pull_request:/);
    assert.match(content, /ubuntu-latest/);
    assert.match(content, /windows-latest/);
    assert.match(content, /npm ci/);
    assert.match(content, /npm test/);
  });

  it('configures release-please workflow on push to main', () => {
    const rpPath = path.join(repoRoot, '.github', 'workflows', 'release-please.yml');
    assert.ok(fs.existsSync(rpPath), '.github/workflows/release-please.yml must exist');
    const content = fs.readFileSync(rpPath, 'utf8');

    assert.match(content, /push:/);
    assert.match(content, /branches:\s*\n\s*-\s*main/);
    assert.match(content, /contents:\s*write/);
    assert.match(content, /pull-requests:\s*write/);
    assert.match(content, /googleapis\/release-please-action@v4/);
    assert.match(content, /config-file:\s*release-please-config\.json/);
    assert.match(content, /manifest-file:\s*\.release-please-manifest\.json/);
  });

  it('syncs versions across package.json, plugin.json, sidecar package.json, and release-please manifest', () => {
    const pkg = readJson('package.json');
    const plugin = readJson('plugin.json');
    const sidecarPkg = readJson('sidecars/solony-panel/package.json');
    const manifest = readJson('.release-please-manifest.json');
    const config = readJson('release-please-config.json');

    assert.equal(typeof pkg.version, 'string');
    assert.equal(plugin.version, pkg.version);
    assert.equal(sidecarPkg.version, pkg.version);
    assert.equal(manifest['.'], pkg.version);

    const rootPkgConfig = config.packages?.['.'];
    assert.ok(rootPkgConfig, 'release-please-config.json must configure root package "."');
    assert.equal(rootPkgConfig['release-type'], 'node');
    assert.equal(rootPkgConfig['changelog-path'], 'CHANGELOG.md');

    const extraFiles = rootPkgConfig['extra-files'] || [];
    const expectedExtraPaths = ['plugin.json', 'sidecars/solony-panel/package.json'];
    for (const expectedPath of expectedExtraPaths) {
      const entry = extraFiles.find((f) => f.path === expectedPath);
      assert.ok(entry, `extra-files must include ${expectedPath}`);
      assert.equal(entry.type, 'json');
      assert.equal(entry.jsonpath, '$.version');
    }
  });
});
