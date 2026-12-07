const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const { readFile, writeFile, unlink } = require('node:fs/promises');
const { resolve } = require('node:path');
const { validate } = require('@forge/manifest');

const { parse, stringify } = createRequire(require.resolve('@forge/manifest'))('yaml');

function verifyMetadata(config) {
  const metadata = config.app?.rovo;
  const strings = (values) => values.every(value => typeof value === 'string' && value.trim());
  if (!metadata || Object.keys(metadata).sort().join(',') !== 'description,keywords,tag'
      || typeof metadata.tag !== 'string' || !/^[a-z0-9-]{1,8}$/.test(metadata.tag)
      || typeof metadata.description !== 'string' || !metadata.description.trim() || metadata.description.length > 100
      || !Array.isArray(metadata.keywords) || !metadata.keywords.length || !strings(metadata.keywords)
      || metadata.keywords.join('').length > 50) {
    throw new Error('Invalid app.rovo discovery metadata. See the Forge manifest Rovo metadata reference.');
  }
  const tools = config.modules?.['rovo:mcp']?.flatMap(module => module.tools ?? []) ?? [];
  const actions = new Map((config.modules?.action ?? []).map(action => [action.key, action]));
  if (!tools.length || tools.some(key => actions.get(key)?.actionVerb !== 'GET'))
    throw new Error('Every exposed MCP tool must reference an existing read-only action.');
}

async function main() {
  const [flag, output, ...extra] = process.argv.slice(2);
  if (flag && (flag !== '--compat-out' || !output || extra.length)) {
    throw new Error('Usage: node scripts/check-forge-manifest.cjs [--compat-out /path/to/alternate/manifest.yml]');
  }

  const canonical = resolve(__dirname, '..', 'manifest.yml');
  const config = parse(await readFile(canonical, 'utf8'));
  verifyMetadata(config);

  const primary = await validate(false, canonical);
  const publishedErrors = (primary.errors ?? []).filter(item => item.level === 'error');
  if (!primary.success && (publishedErrors.length !== 1 || !/^app should NOT have additional property 'rovo'$/.test(publishedErrors[0].message))) {
    throw new Error('Packaged Forge schema errors:\n' + publishedErrors.map(item => item.message).join('\n'));
  }
  if (primary.success && !flag) {
    console.log('Canonical manifest and app.rovo metadata passed packaged Forge validation.');
    return;
  }

  const { rovo: _metadata, ...app } = config.app;
  const compatibility = stringify({ ...config, app });
  const temporary = resolve(__dirname, '..', '.forge-schema-' + randomUUID() + '.yml');
  await writeFile(temporary, compatibility, { flag: 'wx' });
  try {
    const checked = await validate(false, temporary);
    if (!checked.success) {
      throw new Error('Compatibility schema errors:\n' + (checked.errors ?? []).map(item => item.message).join('\n'));
    }
    console.log('Pre-January 5 compatibility variant passed packaged Forge schema validation.');
    console.log('Canonical app.rovo metadata passed local checks against the documented property limits.');
  } finally {
    await unlink(temporary);
  }

  if (flag) {
    const path = resolve(output);
    if (path === canonical) throw new Error('Use a separate development copy. The canonical manifest must retain app.rovo.');
    const banner = '# Compatibility variant. For a temporary approved development test before January 5, 2027 only.\n';
    await writeFile(path, banner + compatibility, { flag: 'wx' });
    console.log('Created temporary development manifest at ' + path);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
