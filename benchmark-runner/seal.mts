import { readFileSync, writeFileSync } from 'node:fs';
import { recordBody, seal, workspace } from '../src/domain.ts';

const file = process.argv[2];
if (!file) throw new Error('Pass the generated workspace JSON path.');

const snapshot = JSON.parse(readFileSync(file, 'utf8'));
const sealed = workspace.parse({
  ...snapshot,
  evidence: snapshot.evidence.map((record: unknown) => seal(recordBody.parse(record))),
});
writeFileSync(file, JSON.stringify(sealed, null, 2) + '\n');
