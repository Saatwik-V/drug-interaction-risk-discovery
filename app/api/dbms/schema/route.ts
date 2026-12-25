import { NextRequest, NextResponse } from 'next/server';
import {
  getDatabaseTables,
  getTableColumns,
  getAllConstraints,
  generateCreateTableDdl,
} from '@/lib/postgres/schema-service';
import { requireRole } from '@/lib/auth/session';
import { toErrorResponse, errorResponse } from '@/lib/api/respond';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    await requireRole(request, ['DOCTOR', 'ADMIN']);

    const { searchParams } = new URL(request.url);
    const tableName = searchParams.get('table');
    const action = searchParams.get('action'); // 'list_tables' | 'columns' | 'constraints' | 'ddl'

    // Table names are only ever used as bound parameters, but we still reject
    // anything that is not a plausible identifier or not an existing table.
    if (tableName !== null) {
      const known = await getDatabaseTables();
      if (!/^[a-z_][a-z0-9_]{0,62}$/.test(tableName) || !known.includes(tableName)) {
        return errorResponse('Unknown table.', 404);
      }
    }

    if (!tableName || action === 'list_tables') {
      const tables = await getDatabaseTables();
      const constraints = await getAllConstraints();
      return NextResponse.json({
        success: true,
        tables,
        totalConstraints: constraints.length,
      });
    }

    if (action === 'columns') {
      const columns = await getTableColumns(tableName);
      return NextResponse.json({ success: true, table: tableName, columns });
    }

    if (action === 'constraints') {
      const constraints = await getAllConstraints(tableName);
      return NextResponse.json({ success: true, table: tableName, constraints });
    }

    // Default: Return full schema bundle for table (Columns, Constraints, DDL)
    const columns = await getTableColumns(tableName);
    const constraints = await getAllConstraints(tableName);
    const ddl = await generateCreateTableDdl(tableName);

    return NextResponse.json({
      success: true,
      table: tableName,
      columns,
      constraints,
      ddl,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
