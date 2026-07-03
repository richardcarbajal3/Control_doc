// Cliente del backend para el módulo Análisis (/api/analysis).
// El token de sesión lo agrega el wrapper global instalado en main.jsx
// (installAuthFetch), así que aquí basta con fetch normal.
import type { ContractData, ConsolidatedContract, SpecializedSheetLog } from './excel-processor';
import type { ExecutiveKpiDef } from './specialized-sheets-config';

export interface AnalysisSnapshot {
  contracts: ContractData[];
  consolidated: ConsolidatedContract[];
  specializedSheetLogs: SpecializedSheetLog[];
}

export interface ContractMatch {
  id: number;
  code: string;
  title: string;
  status: string;
  currency: string;
  amount: string | number | null;
  contractor_name: string | null;
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
  return res.json();
}

export async function fetchKpis(): Promise<ExecutiveKpiDef[] | null> {
  const body = await json<{ kpis: ExecutiveKpiDef[] | null }>(await fetch('/api/analysis/kpis'));
  return body.kpis ?? null;
}

export async function saveKpis(kpis: ExecutiveKpiDef[] | null): Promise<void> {
  await json(await fetch('/api/analysis/kpis', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kpis }),
  }));
}

export async function fetchSnapshot(): Promise<{ data: AnalysisSnapshot | null; fileName?: string; updatedAt?: string }> {
  const body = await json<{ data: AnalysisSnapshot | null; file_name?: string; updated_at?: string }>(
    await fetch('/api/analysis/snapshot')
  );
  return { data: body.data ?? null, fileName: body.file_name, updatedAt: body.updated_at };
}

export async function saveSnapshot(fileName: string | null, data: AnalysisSnapshot): Promise<void> {
  await json(await fetch('/api/analysis/snapshot', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fileName, data }),
  }));
}

export async function deleteSnapshot(): Promise<void> {
  await json(await fetch('/api/analysis/snapshot', { method: 'DELETE' }));
}

// ── Reporte operativo (Control Doc): estado de documentos, RFI/RNC, claims y
// órdenes de cambio por contrato, enganchados por la FK contract_id. Los
// conteos llegan como string (bigint de Postgres); se coercen en la vista.
export interface ContractOperational {
  id: number;
  code: string;
  title: string;
  status: string;
  project_name: string | null;
  docs_total: number | string;
  docs_pend: number | string;
  docs_atrasados: number | string;
  docs_max_atraso: number | string;
  rfi_total: number | string;
  rfi_pend: number | string;
  rfi_atrasados: number | string;
  rfi_by_status: Record<string, number>;
  rnc_total: number | string;
  rnc_pend: number | string;
  rnc_atrasados: number | string;
  rnc_by_status: Record<string, number>;
  claims_total: number | string;
  claims_abiertos: number | string;
  claims_by_status: Record<string, number>;
  co_total: number | string;
  co_aprobadas: number | string;
  co_monto_solicitado: number | string;
  co_monto_aprobado: number | string;
  co_by_status: Record<string, number>;
}
export interface OperationalReport {
  sla_days: number;
  contracts: ContractOperational[];
  sin_contrato: Record<string, number | string>;
  totals: Record<string, number>;
}

export async function fetchOperationalReport(): Promise<OperationalReport> {
  return json<OperationalReport>(await fetch('/api/reports/executive'));
}

export async function matchContracts(codes: string[]): Promise<Record<string, ContractMatch>> {
  if (codes.length === 0) return {};
  const body = await json<{ matches: Record<string, ContractMatch> }>(
    await fetch('/api/analysis/contract-match', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codes }),
    })
  );
  return body.matches || {};
}
