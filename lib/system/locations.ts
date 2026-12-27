/**
 * Human-readable "where does this run" labels for the public status page. They are derived from the host
 * name of a connection string, but only a provider and a region ever come out: never the host, the project or
 * instance id, the user name, the password or the port.
 */
import { hostOf, isLocalHost } from '../config/env';

const NEON_AWS_REGIONS: Record<string, string> = {
  'us-east-1': 'N. Virginia',
  'us-east-2': 'Ohio',
  'us-west-2': 'Oregon',
  'eu-central-1': 'Frankfurt',
  'eu-west-2': 'London',
  'ap-southeast-1': 'Singapore',
  'ap-southeast-2': 'Sydney',
  'sa-east-1': 'Sao Paulo',
};

const NEON_AZURE_REGIONS: Record<string, string> = {
  eastus2: 'East US 2',
  westus3: 'West US 3',
  gwc: 'Germany West Central',
};

/** Vercel region codes (VERCEL_REGION) for the regions most projects use. */
const VERCEL_REGIONS: Record<string, string> = {
  arn1: 'Stockholm', bom1: 'Mumbai', cdg1: 'Paris', cle1: 'Cleveland', cpt1: 'Cape Town', dub1: 'Dublin',
  dxb1: 'Dubai', fra1: 'Frankfurt', gru1: 'Sao Paulo', hkg1: 'Hong Kong', hnd1: 'Tokyo', iad1: 'Washington, D.C.',
  icn1: 'Seoul', kix1: 'Osaka', lhr1: 'London', pdx1: 'Portland', sfo1: 'San Francisco', sin1: 'Singapore', syd1: 'Sydney',
};

/** "Neon, Singapore (ap-southeast-1)", "Local PostgreSQL", or undefined when the provider is not recognised. */
export function postgresLocation(connectionUrl: string | undefined): string | undefined {
  if (!connectionUrl) return undefined;
  const host = hostOf(connectionUrl).toLowerCase();
  if (!host) return undefined;
  if (isLocalHost(host)) return 'Local PostgreSQL';
  const aws = /\.([a-z]{2}-[a-z]+-\d)\.aws\.neon\.tech$/.exec(host);
  if (aws) return `Neon, ${NEON_AWS_REGIONS[aws[1]] ?? aws[1]} (${aws[1]})`;
  const azure = /\.([a-z0-9]+)\.azure\.neon\.tech$/.exec(host);
  if (azure) return `Neon on Azure, ${NEON_AZURE_REGIONS[azure[1]] ?? azure[1]} (${azure[1]})`;
  if (host.endsWith('.neon.tech')) return 'Neon';
  return undefined;
}

/** "Neo4j Aura (instance id withheld)", "Local Neo4j", or undefined. Aura URIs carry no region. */
export function neo4jLocation(uri: string | undefined): string | undefined {
  if (!uri) return undefined;
  const host = hostOf(uri).toLowerCase();
  if (!host) return undefined;
  if (isLocalHost(host)) return 'Local Neo4j';
  if (host.endsWith('.databases.neo4j.io')) return 'Neo4j Aura';
  return undefined;
}

export function vercelRegionLabel(code: string | undefined): string | undefined {
  if (!code) return undefined;
  const c = code.trim().toLowerCase();
  return VERCEL_REGIONS[c] ?? undefined;
}
