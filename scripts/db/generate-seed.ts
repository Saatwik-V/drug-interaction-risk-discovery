/**
 * Generates the two seed files from the curated dataset (data/curated/*.json):
 *
 *   database/postgres/03_seed_synthetic.sql   drugs, provenance, documented pairs, patients, prescriptions
 *   database/neo4j/02_import.cypher           the interaction graph: drugs, enzymes, transporters, roles
 *
 * Output is deterministic (same JSON in, same bytes out; no timestamps). Run:
 *
 *   npm run db:generate              write the files
 *   npm run db:generate -- --check   exit 1 if a file on disk differs from what the JSON would generate
 *
 * CI runs the --check form, so the JSON and the generated files cannot drift apart.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs';
import path from 'path';
import {
  CURATED_DATASET_TAG,
  CURATED_SOURCE,
  ORIGINAL_SOURCE,
  datasetCounts,
  drugUid,
  loadDataset,
  targetUid,
  validateDataset,
  type Dataset,
} from '../../lib/curated/dataset';

export const GENERATED_FILES = {
  postgres: path.join('database', 'postgres', '03_seed_synthetic.sql'),
  neo4j: path.join('database', 'neo4j', '02_import.cypher'),
} as const;

const sql = (v: string | null | undefined): string => (v === null || v === undefined ? 'NULL' : `'${v.replace(/'/g, "''")}'`);
/** A double-quoted Cypher string literal (JSON string syntax is valid Cypher string syntax). */
const cy = (v: string): string => JSON.stringify(v);

const isOriginalPair = (pairId: number) => pairId >= 1001 && pairId <= 1009;

function banner(kind: 'sql' | 'cypher', title: string, d: Dataset): string[] {
  const c = datasetCounts(d);
  const p = kind === 'sql' ? '-- ' : '// ';
  const rule = (kind === 'sql' ? '-- ' : '// ') + '='.repeat(78);
  return [
    rule,
    `${p}${title}`,
    `${p}GENERATED FILE: do not edit by hand. Source of truth: data/curated/*.json`,
    `${p}Regenerate with: npm run db:generate   (CI runs: npm run db:generate -- --check)`,
    `${p}Patient-Specific Multi-Hop Drug Interaction Risk Discovery, PES University DBMS Level 3`,
    `${p}`,
    `${p}Contents: ${c.drugs} drugs, ${c.pairs} documented pairs, ${c.targets} enzymes/transporters,`,
    `${p}${c.roleEdges} drug-to-target roles, ${c.patients} synthetic patients, ${c.prescriptions} prescriptions.`,
    `${p}The first nine pairs keep their DDInter source. Every other pair is labelled`,
    `${p}"${CURATED_SOURCE}".`,
    `${p}Patients are synthetic. Educational prototype, not medical advice.`,
    rule,
    '',
  ];
}

export function generatePostgresSeed(d: Dataset): string {
  const L: string[] = banner('sql', '03_seed_synthetic.sql', d);
  const section = (n: number, title: string) => L.push('-- ' + '-'.repeat(78), `-- ${n}. ${title}`, '-- ' + '-'.repeat(78));

  const drugs = [...d.drugs].sort((a, b) => a.id - b.id);
  section(1, 'DRUGS (10 original + curated educational additions)');
  L.push('INSERT INTO drugs (drug_id, canonical_name, pubchem_cid, inchikey, smiles, drug_type, therapeutic_class) VALUES');
  L.push(
    drugs
      .map((x) => `(${x.id}, ${sql(x.name)}, ${sql(x.pubchemCid)}, ${sql(x.inchikey)}, ${sql(x.smiles)}, ${sql(x.type)}, ${sql(x.class)})`)
      .join(',\n') + ';'
  );
  L.push('', "SELECT setval('drugs_drug_id_seq', (SELECT MAX(drug_id) FROM drugs));", '');

  section(2, 'DRUG SOURCE MAPPINGS (provenance links for the original ten drugs only)');
  L.push('INSERT INTO drug_source_mappings (drug_id, source_name, source_drug_id, source_drug_name, match_method) VALUES');
  L.push(
    [...d.mappings]
      .sort((a, b) => a.drugId - b.drugId || a.source.localeCompare(b.source))
      .map((m) => `(${m.drugId}, ${sql(m.source)}, ${sql(m.sourceDrugId)}, ${sql(m.sourceDrugName)}, ${sql(m.matchMethod)})`)
      .join(',\n') + ';'
  );
  L.push('');

  const pairs = [...d.interactions].sort((a, b) => a.pairId - b.pairId);
  section(3, 'DOCUMENTED DDI PAIRS (canonical unordered pairs, drug_a_id < drug_b_id)');
  L.push('INSERT INTO ddi_pairs (pair_id, drug_a_id, drug_b_id, note) VALUES');
  L.push(pairs.map((p) => `(${p.pairId}, ${p.drugA}, ${p.drugB}, ${sql(p.note)})`).join(',\n') + ';');
  L.push('', "SELECT setval('ddi_pairs_pair_id_seq', (SELECT MAX(pair_id) FROM ddi_pairs));", '');

  section(4, 'SEVERITIES (DDInter for the original nine, curated educational subset for the rest)');
  L.push('INSERT INTO ddi_severities (pair_id, severity_level, source_dataset, source_atc_codes) VALUES');
  L.push(
    pairs
      .map((p) => `(${p.pairId}, ${sql(p.severity)}, ${sql(isOriginalPair(p.pairId) ? 'DDInter' : CURATED_DATASET_TAG)}, ${sql(p.atcCodes)})`)
      .join(',\n') + ';'
  );
  L.push('');

  section(5, 'MECHANISMS (none: see the note below)');
  const mech: string[] = [];
  for (const p of pairs) {
    for (const m of [...p.mechanisms].sort()) mech.push(`(${p.pairId}, ${sql(m)}, ${sql(isOriginalPair(p.pairId) ? 'MecDDI' : CURATED_DATASET_TAG)})`);
  }
  if (mech.length) {
    L.push('INSERT INTO ddi_mechanisms (pair_id, mechanism_category, source_dataset) VALUES');
    L.push(mech.join(',\n') + ';');
  } else {
    L.push('-- No mechanism categories are loaded: the only source of them (MecDDI) may not be redistributed.');
  }
  L.push('');

  const patients = [...d.patients].sort((a, b) => a.patientId - b.patientId);
  section(6, `SYNTHETIC PATIENTS (${patients.length}, spread across ${d.accounts.filter((a) => a.role === 'DOCTOR').length} demo doctors)`);
  L.push('INSERT INTO patients (patient_id, mrn, full_name, gender, date_of_birth, primary_condition, primary_doctor, is_synthetic) VALUES');
  L.push(
    patients
      .map(
        (p) =>
          `(${p.patientId}, ${sql(p.mrn)}, ${sql(p.fullName)}, ${sql(p.gender)}, ${sql(p.dateOfBirth)}, ${sql(p.primaryCondition)}, ${sql(p.primaryDoctor)}, TRUE)`
      )
      .join(',\n') + ';'
  );
  L.push('', "SELECT setval('patients_patient_id_seq', (SELECT MAX(patient_id) FROM patients));", '');

  section(7, 'SYNTHETIC PRESCRIPTIONS (all ACTIVE)');
  L.push('INSERT INTO prescriptions (patient_id, drug_id, dosage, frequency, status, prescribed_by, start_date) VALUES');
  const rx: string[] = [];
  for (const p of patients) {
    for (const r of p.prescriptions) {
      rx.push(`(${p.patientId}, ${r.drugId}, ${sql(r.dosage)}, ${sql(r.frequency)}, 'ACTIVE', ${sql(r.prescribedBy)}, ${sql(r.startDate)})`);
    }
  }
  L.push(rx.join(',\n') + ';');
  L.push('', "SELECT setval('prescriptions_prescription_id_seq', (SELECT MAX(prescription_id) FROM prescriptions));", '');

  section(8, 'USER ACCOUNTS ARE NOT SEEDED HERE');
  L.push(
    '-- Login accounts (admin and the demo doctors/administrator listed in data/curated/accounts.json)',
    '-- are created by `npm run db:seed-users` and `npm run deploy:bootstrap`, which hash passwords taken',
    '-- from your private environment. No password or password hash is stored in this repository.',
    ''
  );
  return L.join('\n');
}

export function generateNeo4jImport(d: Dataset): string {
  const L: string[] = banner('cypher', '02_import.cypher', d);
  const part = (title: string) => L.push('// ' + '-'.repeat(78), `// ${title}`, '// ' + '-'.repeat(78), '');

  const drugs = [...d.drugs].sort((a, b) => a.id - b.id);
  part('Part A: Drugs');
  L.push('UNWIND [');
  L.push(
    drugs
      .map((x) => {
        const parts = [`id: ${x.id}`, `uid: ${cy(drugUid(x.id))}`, `name: ${cy(x.name)}`, `type: ${cy(x.type)}`, `class: ${cy(x.class)}`];
        if (x.pubchemCid) parts.push(`pubchem: ${cy(x.pubchemCid)}`);
        return `  {${parts.join(', ')}}`;
      })
      .join(',\n')
  );
  L.push(']', 'AS d', 'MERGE (drug:Drug {drug_id: d.id})');
  L.push(
    'ON CREATE SET drug.created_at = datetime()',
    'SET drug.uid = d.uid, drug.canonical_name = d.name, drug.drug_type = d.type, drug.therapeutic_class = d.class, drug.pubchem_cid = d.pubchem;',
    ''
  );

  const targets = d.targets.filter((t) => t.kind !== 'effect').sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  part('Part B: Enzymes and transporters (the "Target" nodes that make multi-hop reasoning possible)');
  for (const kind of ['enzyme', 'transporter'] as const) {
    const rows = targets.filter((t) => t.kind === kind);
    L.push('UNWIND [');
    L.push(rows.map((t) => `  {id: ${cy(t.id)}, uid: ${cy(targetUid(t))}, name: ${cy(t.name)}, description: ${cy(t.description)}}`).join(',\n'));
    L.push(']', 'AS t', 'MERGE (n:Target {target_id: t.id})');
    L.push(`SET n:${kind === 'enzyme' ? 'Enzyme' : 'Transporter'}, n.uid = t.uid, n.name = t.name, n.description = t.description;`, '');
  }

  const effects = d.targets.filter((t) => t.kind === 'effect').sort((a, b) => a.id.localeCompare(b.id));
  part('Part C: Clinical effects shared across drugs (currently QT prolongation)');
  L.push('UNWIND [');
  L.push(effects.map((t) => `  {id: ${cy(t.id)}, uid: ${cy(targetUid(t))}, name: ${cy(t.name)}, description: ${cy(t.description)}}`).join(',\n'));
  L.push(']', 'AS e', 'MERGE (n:Effect {effect_id: e.id})', 'SET n.uid = e.uid, n.name = e.name, n.description = e.description;', '');

  const pairs = [...d.interactions].sort((a, b) => a.pairId - b.pairId);
  part('Part D: Documented interaction pairs (severity, mechanism categories, one-line note, source)');
  L.push('UNWIND [');
  L.push(
    pairs
      .map(
        (p) =>
          `  {a: ${p.drugA}, b: ${p.drugB}, pair_id: ${p.pairId}, severity: ${cy(p.severity)}, mechanisms: [${[...p.mechanisms]
            .sort()
            .map(cy)
            .join(', ')}], source: ${cy(p.source)}, note: ${cy(p.note)}}`
      )
      .join(',\n')
  );
  L.push(']', 'AS rel', 'MATCH (d1:Drug {drug_id: rel.a})', 'MATCH (d2:Drug {drug_id: rel.b})', 'MERGE (d1)-[r:INTERACTS_WITH]-(d2)');
  L.push(
    'ON CREATE SET r.created_at = datetime()',
    'SET r.pair_id = rel.pair_id, r.severity_level = rel.severity, r.mechanism_categories = rel.mechanisms,',
    '    r.evidence_sources = rel.source, r.note = rel.note;',
    ''
  );

  part('Part E: Drug-to-enzyme and drug-to-transporter roles (standard pharmacology reference tables)');
  const roles = [...d.roles].sort((a, b) => a.drugId - b.drugId || a.target.localeCompare(b.target));
  const statementFor = (role: 'INHIBITS' | 'INDUCES' | 'SUBSTRATE_OF', setClause: string, fields: (r: (typeof roles)[number]) => string[]) => {
    const rows = roles.filter((r) => r.role === role);
    L.push('UNWIND [');
    L.push(rows.map((r) => `  {drug: ${r.drugId}, target: ${cy(r.target)}${fields(r).length ? ', ' + fields(r).join(', ') : ''}}`).join(',\n'));
    L.push(']', 'AS x', 'MATCH (d:Drug {drug_id: x.drug})', 'MATCH (t:Target {target_id: x.target})', `MERGE (d)-[r:${role}]->(t)`, `${setClause};`, '');
  };
  statementFor('INHIBITS', 'SET r.strength = x.strength', (r) => (r.strength ? [`strength: ${cy(r.strength)}`] : []));
  statementFor('INDUCES', 'SET r.strength = x.strength', (r) => (r.strength ? [`strength: ${cy(r.strength)}`] : []));
  statementFor('SUBSTRATE_OF', 'SET r.contribution = x.contribution, r.prodrug = coalesce(x.prodrug, false)', (r) => [
    `contribution: ${cy(r.contribution ?? 'minor')}`,
    ...(r.prodrug ? ['prodrug: true'] : []),
  ]);

  const qt = roles.filter((r) => r.role === 'PROLONGS_QT');
  L.push('UNWIND [');
  L.push(qt.map((r) => `  {drug: ${r.drugId}, effect: ${cy(r.target)}, risk: ${cy(r.risk ?? 'known')}}`).join(',\n'));
  L.push(']', 'AS x', 'MATCH (d:Drug {drug_id: x.drug})', 'MATCH (e:Effect {effect_id: x.effect})', 'MERGE (d)-[r:PROLONGS_QT]->(e)', 'SET r.risk = x.risk;', '');

  return L.join('\n');
}

export function generateAll(d: Dataset = loadDataset()): Record<string, string> {
  const problems = validateDataset(d);
  if (problems.length) throw new Error(`The curated dataset is inconsistent:\n  - ${problems.join('\n  - ')}`);
  return {
    [GENERATED_FILES.postgres]: generatePostgresSeed(d),
    [GENERATED_FILES.neo4j]: generateNeo4jImport(d),
  };
}

/** Files whose content differs from what the dataset generates (a missing file counts as stale). */
export function staleFiles(root = '.', files: Record<string, string> = generateAll()): string[] {
  return Object.entries(files)
    .filter(([file, content]) => {
      const full = path.join(root, file);
      return !existsSync(full) || readFileSync(full, 'utf8') !== content;
    })
    .map(([file]) => file);
}

function main() {
  const check = process.argv.includes('--check');
  const files = generateAll();
  if (check) {
    const stale = staleFiles('.', files);
    if (stale.length) {
      console.error('Generated seed files are out of date with data/curated/*.json:');
      for (const f of stale) console.error(`  - ${f}`);
      console.error('Run `npm run db:generate` and commit the result.');
      process.exitCode = 1;
      return;
    }
    console.log(`Seed files are up to date (${Object.keys(files).length} files match data/curated).`);
    return;
  }
  for (const [file, content] of Object.entries(files)) {
    writeFileSync(file, content);
    console.log(`wrote ${file}`);
  }
  const c = datasetCounts(loadDataset());
  console.log(`${c.drugs} drugs, ${c.pairs} pairs, ${c.targets} targets, ${c.roleEdges} roles, ${c.patients} patients, ${c.prescriptions} prescriptions`);
}

if (require.main === module) main();

export { ORIGINAL_SOURCE };
