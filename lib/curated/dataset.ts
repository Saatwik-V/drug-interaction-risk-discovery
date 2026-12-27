/**
 * The curated dataset: the single source of truth for everything the demo databases contain.
 *
 *   data/curated/*.json  --(scripts/db/generate-seed.ts)-->  database/postgres/03_seed_synthetic.sql
 *                                                              database/neo4j/02_import.cypher
 *
 * Nothing else is edited by hand when the data changes: edit the JSON, run `npm run db:generate`,
 * commit the three files together. `npm run db:generate -- --check` (and CI) fails when the generated
 * files are stale.
 *
 * The same loader feeds the pure TypeScript reference traversal (lib/curated/reference-graph.ts), the
 * API's list of demo accounts and the test-only fake Neo4j, so none of them can drift from the seed.
 * Provenance is part of the data: the original nine pairs keep their DDInter/MecDDI source; every pair
 * added later is labelled as a curated educational subset. Patients are synthetic.
 */
import drugsJson from '../../data/curated/drugs.json';
import mappingsJson from '../../data/curated/drug-source-mappings.json';
import targetsJson from '../../data/curated/targets.json';
import rolesJson from '../../data/curated/roles.json';
import interactionsJson from '../../data/curated/interactions.json';
import patientsJson from '../../data/curated/patients.json';
import accountsJson from '../../data/curated/accounts.json';

export const ORIGINAL_SOURCE = 'DDInter+MecDDI';
export const CURATED_SOURCE = 'Curated educational subset (standard pharmacology references)';
/** Short form stored in PostgreSQL (source_dataset is VARCHAR(50)); the app expands it to CURATED_SOURCE. */
export const CURATED_DATASET_TAG = 'Curated educational subset';

/** The MecDDI categories the PostgreSQL CHECK constraint allows (ck_mechanism_category). */
export const MECHANISM_CATEGORIES = [
  'Affected cellular transport',
  'Affected excretion pathways',
  'Affected gastrointestinal absorption',
  'Affected intra_extra-hepatic metabolism',
  'Affected organization distribution',
  'Pharmacodynamic additive effects',
  'Pharmacodynamic antagonistic effects',
] as const;

export type Severity = 'Major' | 'Moderate' | 'Minor';
export type RoleKind = 'SUBSTRATE_OF' | 'INHIBITS' | 'INDUCES' | 'PROLONGS_QT';

export interface CuratedDrug {
  id: number;
  name: string;
  class: string;
  type: string;
  origin: 'original' | 'curated';
  pubchemCid?: string;
  inchikey?: string;
  smiles?: string;
}
export interface SourceMapping { drugId: number; source: 'DDInter' | 'MecDDI'; sourceDrugId: string; sourceDrugName: string; matchMethod: string }
export interface CuratedTarget { id: string; kind: 'enzyme' | 'transporter' | 'effect'; name: string; description: string }
export interface CuratedRole {
  drugId: number;
  drug: string;
  target: string;
  role: RoleKind;
  strength?: 'strong' | 'moderate' | 'weak';
  contribution?: 'major' | 'minor';
  prodrug?: boolean;
  risk?: 'known';
}
export interface CuratedInteraction {
  pairId: number;
  drugA: number;
  drugB: number;
  drugAName: string;
  drugBName: string;
  severity: Severity;
  mechanisms: string[];
  note: string;
  source: string;
  atcCodes?: string;
}
export interface CuratedPrescription { drugId: number; drug: string; dosage: string; frequency: string; startDate: string; prescribedBy: string }
export interface CuratedPatient {
  patientId: number;
  mrn: string;
  fullName: string;
  gender: 'Male' | 'Female' | 'Other';
  dateOfBirth: string;
  primaryCondition: string;
  primaryDoctor: string;
  origin: 'original' | 'curated';
  prescriptions: CuratedPrescription[];
}
export interface CuratedAccount { username: string; role: 'DOCTOR' | 'ADMIN'; fullName: string; title: string; blurb: string }

export interface Dataset {
  drugs: CuratedDrug[];
  mappings: SourceMapping[];
  targets: CuratedTarget[];
  roles: CuratedRole[];
  interactions: CuratedInteraction[];
  patients: CuratedPatient[];
  accounts: CuratedAccount[];
}

export function loadDataset(): Dataset {
  return {
    drugs: drugsJson as CuratedDrug[],
    mappings: mappingsJson as SourceMapping[],
    targets: targetsJson as CuratedTarget[],
    roles: rolesJson as CuratedRole[],
    interactions: interactionsJson as CuratedInteraction[],
    patients: patientsJson as CuratedPatient[],
    accounts: accountsJson as CuratedAccount[],
  };
}

/** Stable uid used by the graph: "drug:12", "enzyme:CYP3A4", "transporter:P-gp", "effect:QT_PROLONGATION". */
export const drugUid = (id: number) => `drug:${id}`;
export const targetUid = (t: Pick<CuratedTarget, 'id' | 'kind'>) => `${t.kind}:${t.id}`;

export function evidenceLabel(source: string): string {
  return source === CURATED_DATASET_TAG ? CURATED_SOURCE : source;
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

/** Returns a list of problems; an empty list means the dataset is internally consistent. */
export function validateDataset(d: Dataset): string[] {
  const errs: string[] = [];
  const err = (m: string) => errs.push(m);

  const drugById = new Map<number, CuratedDrug>();
  const names = new Set<string>();
  for (const x of d.drugs) {
    if (drugById.has(x.id)) err(`duplicate drug id ${x.id}`);
    drugById.set(x.id, x);
    if (names.has(x.name)) err(`duplicate drug name ${x.name}`);
    names.add(x.name);
    if (x.name !== x.name.toLowerCase()) err(`drug name must be lower case: ${x.name}`);
    if (!x.class) err(`drug ${x.name} has no class`);
    if (/[^\x20-\x7e]/.test(x.name + x.class)) err(`drug ${x.name} has non-ASCII text`);
  }
  for (let i = 1; i <= 10; i++) if (drugById.get(i)?.origin !== 'original') err(`drug id ${i} must be one of the original ten`);

  for (const m of d.mappings) if (!drugById.has(m.drugId) || drugById.get(m.drugId)!.origin !== 'original') err(`source mapping for non-original drug ${m.drugId}`);

  const targets = new Map(d.targets.map((t) => [t.id, t]));
  if (targets.size !== d.targets.length) err('duplicate target id');

  const keys = new Set<string>();
  const pairIds = new Set<number>();
  for (const p of d.interactions) {
    const a = drugById.get(p.drugA), b = drugById.get(p.drugB);
    if (!a || !b) { err(`pair ${p.pairId} refers to an unknown drug`); continue; }
    if (a.name !== p.drugAName || b.name !== p.drugBName) err(`pair ${p.pairId} names do not match ids`);
    if (!(p.drugA < p.drugB)) err(`pair ${p.pairId} must have drugA < drugB`);
    const k = `${p.drugA}|${p.drugB}`;
    if (keys.has(k)) err(`duplicate pair ${a.name} / ${b.name}`);
    keys.add(k);
    if (pairIds.has(p.pairId)) err(`duplicate pair id ${p.pairId}`);
    pairIds.add(p.pairId);
    if (!['Major', 'Moderate', 'Minor'].includes(p.severity)) err(`pair ${p.pairId} has severity ${p.severity}`);
    for (const m of p.mechanisms) if (!(MECHANISM_CATEGORIES as readonly string[]).includes(m)) err(`pair ${p.pairId} has unknown mechanism "${m}"`);
    if (!p.note || /[^\x20-\x7e]/.test(p.note) || /;\s*$/.test(p.note) || /[\\"]/.test(p.note)) err(`pair ${p.pairId} note must be plain ASCII text without quotes, backslashes or a trailing semicolon`);
    const original = p.pairId >= 1001 && p.pairId <= 1009;
    if (original && p.source !== ORIGINAL_SOURCE) err(`original pair ${p.pairId} must keep source ${ORIGINAL_SOURCE}`);
    if (!original && p.source !== CURATED_SOURCE) err(`pair ${p.pairId} must be labelled "${CURATED_SOURCE}"`);
  }
  if (d.interactions.filter((p) => p.pairId >= 1001 && p.pairId <= 1009).length !== 9) err('the nine original pairs 1001-1009 must all be present');

  const roleKeys = new Set<string>();
  for (const r of d.roles) {
    const drug = drugById.get(r.drugId);
    if (!drug || drug.name !== r.drug) err(`role refers to unknown drug ${r.drug}`);
    const t = targets.get(r.target);
    if (!t) { err(`role ${r.drug} ${r.role} ${r.target}: unknown target`); continue; }
    const k = `${r.drugId}|${r.target}|${r.role}`;
    if (roleKeys.has(k)) err(`duplicate role ${k}`);
    roleKeys.add(k);
    if (r.role === 'PROLONGS_QT') { if (t.kind !== 'effect') err(`${r.drug}: PROLONGS_QT must point to an effect`); continue; }
    if (t.kind === 'effect') err(`${r.drug}: ${r.role} cannot point to an effect`);
    if (r.role === 'SUBSTRATE_OF' && !r.contribution) err(`${r.drug} substrate of ${r.target} needs a contribution`);
    if (r.role !== 'SUBSTRATE_OF' && t.kind === 'enzyme' && !r.strength) err(`${r.drug} ${r.role} ${r.target} needs a strength`);
    if (r.prodrug && r.role !== 'SUBSTRATE_OF') err(`${r.drug}: only substrate roles can be prodrug`);
  }

  const accounts = new Set(d.accounts.map((a) => a.username));
  const mrns = new Set<string>();
  const patientNames = new Set<string>();
  const patientIds = new Set<number>();
  for (const p of d.patients) {
    if (patientIds.has(p.patientId)) err(`duplicate patient id ${p.patientId}`);
    patientIds.add(p.patientId);
    if (mrns.has(p.mrn)) err(`duplicate MRN ${p.mrn}`);
    mrns.add(p.mrn);
    if (patientNames.has(p.fullName)) err(`duplicate patient name ${p.fullName}`);
    patientNames.add(p.fullName);
    if (!isoDate.test(p.dateOfBirth) || Number.isNaN(Date.parse(p.dateOfBirth))) err(`patient ${p.fullName} has a bad date of birth`);
    if (!accounts.has(p.primaryDoctor)) err(`patient ${p.fullName} has unknown doctor ${p.primaryDoctor}`);
    const seen = new Set<number>();
    for (const rx of p.prescriptions) {
      const drug = drugById.get(rx.drugId);
      if (!drug || drug.name !== rx.drug) err(`patient ${p.fullName}: unknown drug ${rx.drug}`);
      if (seen.has(rx.drugId)) err(`patient ${p.fullName}: ${rx.drug} listed twice`);
      seen.add(rx.drugId);
      if (!isoDate.test(rx.startDate)) err(`patient ${p.fullName}: bad start date for ${rx.drug}`);
      if (rx.prescribedBy !== p.primaryDoctor && !accounts.has(rx.prescribedBy)) err(`patient ${p.fullName}: unknown prescriber ${rx.prescribedBy}`);
    }
    if (p.patientId > 4 && (p.prescriptions.length < 4 || p.prescriptions.length > 9)) err(`patient ${p.fullName} should have 4-9 prescriptions`);
  }
  for (let i = 1; i <= 4; i++) if (d.patients.find((p) => p.patientId === i)?.origin !== 'original') err(`patient ${i} must be one of the original four`);
  if (!d.accounts.some((a) => a.username === 'demo_doctor' && a.role === 'DOCTOR')) err('demo_doctor account is required');
  if (!d.accounts.some((a) => a.username === 'demo_admin' && a.role === 'ADMIN')) err('demo_admin account is required');
  return errs;
}

export interface DatasetCounts { drugs: number; pairs: number; targets: number; roleEdges: number; patients: number; prescriptions: number; doctors: number }
export function datasetCounts(d: Dataset): DatasetCounts {
  return {
    drugs: d.drugs.length,
    pairs: d.interactions.length,
    targets: d.targets.filter((t) => t.kind !== 'effect').length,
    roleEdges: d.roles.length,
    patients: d.patients.length,
    prescriptions: d.patients.reduce((n, p) => n + p.prescriptions.length, 0),
    doctors: d.accounts.filter((a) => a.role === 'DOCTOR').length,
  };
}
