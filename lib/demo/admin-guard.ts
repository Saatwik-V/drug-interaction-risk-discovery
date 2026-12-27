import type { SessionPayload } from '../auth/jwt';
import { DemoRestrictedError, isDemoAdminUsername } from './demo-mode';
import { recordAudit } from '../postgres/audit-service';

export interface DemoRestriction {
  /** Short name of the blocked action, e.g. "create a database user". */
  action: string;
  /** What a real administrator achieves with it, and why the shared demo account may not. */
  explanation: string;
  /** The statements that would have run. Never contains a secret (passwords are shown as '***'). */
  wouldRun: string[];
}

/**
 * The public demo administrator shares one public password, so anything that changes shared state in a way that could
 * lock other visitors out (users, grants, DDL, the interaction graph, deleting patients) is refused with
 * 403 DEMO_RESTRICTED and the SQL that would have run. The real `admin` account, and every account when
 * DEMO_MODE is off, is untouched by this guard. The blocked attempt is written to the audit trail.
 */
export async function blockForDemoAdmin(session: SessionPayload, restriction: DemoRestriction): Promise<void> {
  if (!isDemoAdminUsername(session.username)) return;
  await recordAudit({
    actor: session.username,
    actorRole: 'ADMIN',
    action: 'DEMO_RESTRICTED',
    detail: { blocked: restriction.action },
  });
  throw new DemoRestrictedError(restriction.action, restriction.explanation, restriction.wouldRun);
}

export const SHARED_DEMO_REASON =
  'The demo administrator login is shared by every visitor, so actions that change shared state for everyone (accounts, privileges, schema, the graph) are switched off. ';
