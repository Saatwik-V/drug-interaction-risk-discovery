import { query } from './client';
import { getSchemaCapabilities } from './capabilities';

/**
 * The append-only audit trail (table audit_log, added by the v2 schema). Writing is best effort: an audit entry
 * must never make the audited action fail, and a database that has not been reseeded yet has no such table.
 */
export interface AuditEntryInput {
  actor: string;
  actorRole: 'DOCTOR' | 'ADMIN';
  action: string;
  entityType?: string;
  entityId?: string | number;
  detail?: Record<string, unknown>;
}

export interface AuditEntry {
  audit_id: number;
  occurred_at: string;
  actor: string;
  actor_role: string;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  detail: Record<string, unknown> | null;
}

export async function recordAudit(entry: AuditEntryInput): Promise<boolean> {
  try {
    const caps = await getSchemaCapabilities();
    if (!caps.auditLog) return false;
    await query(
      `INSERT INTO audit_log (actor, actor_role, action, entity_type, entity_id, detail)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb);`,
      [
        entry.actor.slice(0, 100),
        entry.actorRole,
        entry.action.slice(0, 60),
        entry.entityType?.slice(0, 40) ?? null,
        entry.entityId === undefined ? null : String(entry.entityId).slice(0, 60),
        entry.detail ? JSON.stringify(entry.detail) : null,
      ],
      entry.actorRole
    );
    return true;
  } catch (err) {
    console.error('[audit] could not record entry:', (err as Error).message);
    return false;
  }
}

/** Newest first. Returns `available: false` when the database has no audit table yet. */
export async function listAudit(limit: number): Promise<{ available: boolean; entries: AuditEntry[] }> {
  const caps = await getSchemaCapabilities();
  if (!caps.auditLog) return { available: false, entries: [] };
  const n = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200);
  const res = await query<AuditEntry>(
    `SELECT audit_id::int, occurred_at::TEXT, actor, actor_role, action, entity_type, entity_id, detail
     FROM audit_log ORDER BY audit_id DESC LIMIT $1;`,
    [n],
    'ADMIN'
  );
  return { available: true, entries: res.rows };
}
