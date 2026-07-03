import { useState, useEffect } from 'react';
import { getExecutiveReport } from '../api/reports';

const n = (v) => Number(v || 0);

// Formatea un monto (los montos vienen por moneda del contrato/OC).
function money(v) {
  const x = n(v);
  return x ? x.toLocaleString('es-PE', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) : '0';
}

// Chips "Estado: n" a partir del objeto {estado: conteo}.
function StatusChips({ byStatus, tone = 'var(--accent)' }) {
  const entries = Object.entries(byStatus || {}).filter(([, c]) => n(c) > 0);
  if (entries.length === 0) return <span style={{ color: 'var(--text-secondary)' }}>—</span>;
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
      {entries.map(([s, c]) => (
        <span key={s} className="chip" style={{ background: tone, color: '#fff', fontSize: '0.72rem' }} title={s}>
          {s}: {c}
        </span>
      ))}
    </span>
  );
}

function Tile({ label, value, hint, tone }) {
  return (
    <div className="stat-tile" style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '0.75rem 1rem', minWidth: 130 }}>
      <div style={{ fontSize: '1.5rem', fontWeight: 700, color: tone || 'var(--text)' }}>{value}</div>
      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{label}</div>
      {hint != null && <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{hint}</div>}
    </div>
  );
}

export default function ExecutiveConsolidated() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getExecutiveReport()
      .then((d) => { if (alive) setData(d); })
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const exportCsv = () => {
    if (!data) return;
    const headers = ['CONTRATO', 'TÍTULO', 'PROYECTO', 'ESTADO',
      'DOCS TOTAL', 'DOCS PEND', 'DOCS ATRASADOS', 'MAX ATRASO',
      'RFI PEND', 'RFI ATRASADOS', 'RNC PEND', 'RNC ATRASADOS',
      'CLAIMS TOTAL', 'CLAIMS ABIERTOS',
      'OC TOTAL', 'OC APROBADAS', 'OC MONTO SOLICITADO', 'OC MONTO APROBADO'];
    const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [headers.map(esc).join(',')];
    data.contracts.forEach((c) => lines.push([
      c.code, c.title, c.project_name, c.status,
      c.docs_total, c.docs_pend, c.docs_atrasados, c.docs_max_atraso,
      c.rfi_pend, c.rfi_atrasados, c.rnc_pend, c.rnc_atrasados,
      c.claims_total, c.claims_abiertos,
      c.co_total, c.co_aprobadas, c.co_monto_solicitado, c.co_monto_aprobado,
    ].map(esc).join(',')));
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'estado_operativo_por_contrato.csv';
    a.click(); URL.revokeObjectURL(url);
  };

  if (loading) return <div style={{ padding: '2rem' }}>Cargando reporte…</div>;
  if (error) return <div className="form-error" style={{ margin: '1rem' }}>{error}</div>;
  if (!data) return null;

  const t = data.totals || {};
  const sc = data.sin_contrato || {};
  const hasSinContrato = n(sc.docs_total) + n(sc.claims_total) + n(sc.co_total) > 0;

  return (
    <div className="executive-consolidated" style={{ padding: '1rem 1.25rem' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0 }}>Estado operativo por contrato</h2>
          <p style={{ color: 'var(--text-secondary)', margin: '0.25rem 0 0', fontSize: '0.9rem' }}>
            Por contrato, absorbe el estado de <strong>documentos</strong> (incl. <strong>RFI</strong> y{' '}
            <strong>RNC</strong>), <strong>claims</strong> y <strong>órdenes de cambio</strong> — enganchados por
            el número de contrato (llave normalizada). Complementa al <em>Reporte Ejecutivo</em> financiero del
            módulo Análisis (Excel de Contratos).
          </p>
        </div>
        <button className="btn btn-secondary" onClick={exportCsv}>⬇ Exportar CSV</button>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', margin: '1rem 0 1.25rem' }}>
        <Tile label="Contratos" value={n(t.contracts)} />
        <Tile label="Docs pendientes" value={n(t.docs_pend)} hint={`${n(t.docs_atrasados)} atrasados`} tone={n(t.docs_atrasados) ? 'var(--danger, #c0392b)' : undefined} />
        <Tile label="RFI pendientes" value={n(t.rfi_pend)} hint={`${n(t.rfi_atrasados)} atrasados`} tone={n(t.rfi_atrasados) ? 'var(--danger, #c0392b)' : undefined} />
        <Tile label="RNC pendientes" value={n(t.rnc_pend)} hint={`${n(t.rnc_atrasados)} atrasados`} tone={n(t.rnc_atrasados) ? 'var(--danger, #c0392b)' : undefined} />
        <Tile label="Claims abiertos" value={n(t.claims_abiertos)} hint={`${n(t.claims_total)} en total`} />
        <Tile label="Órd. de cambio" value={n(t.co_total)} hint={`${n(t.co_aprobadas)} aprobadas`} />
        <Tile label="OC monto solicitado" value={money(t.co_monto_solicitado)} />
        <Tile label="OC monto aprobado" value={money(t.co_monto_aprobado)} tone="var(--success, #16794b)" />
      </div>

      <div className="doc-table-scroll">
        <table className="doc-table">
          <thead>
            <tr>
              <th>Contrato</th>
              <th>Proyecto</th>
              <th style={{ textAlign: 'center' }} colSpan={3}>Documentos</th>
              <th style={{ textAlign: 'center' }} colSpan={2}>RFI</th>
              <th style={{ textAlign: 'center' }} colSpan={2}>RNC</th>
              <th style={{ textAlign: 'center' }} colSpan={2}>Claims</th>
              <th style={{ textAlign: 'center' }} colSpan={2}>Órdenes de cambio</th>
            </tr>
            <tr>
              <th />
              <th />
              <th style={{ textAlign: 'center' }}>Total</th>
              <th style={{ textAlign: 'center' }}>Pend.</th>
              <th style={{ textAlign: 'center' }}>Atras.</th>
              <th style={{ textAlign: 'center' }}>Pend.</th>
              <th style={{ textAlign: 'center' }}>Atras.</th>
              <th style={{ textAlign: 'center' }}>Pend.</th>
              <th style={{ textAlign: 'center' }}>Atras.</th>
              <th style={{ textAlign: 'center' }}>Abiertos</th>
              <th>Por estado</th>
              <th style={{ textAlign: 'center' }}>Total</th>
              <th>Estado / montos</th>
            </tr>
          </thead>
          <tbody>
            {data.contracts.map((c) => (
              <tr key={c.id}>
                <td>
                  <span className="chip" style={{ background: 'var(--accent)', color: '#fff' }}>{c.code}</span>{' '}
                  <span style={{ fontSize: '0.85rem' }}>{c.title}</span>
                </td>
                <td style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{c.project_name || '—'}</td>
                <td style={{ textAlign: 'center' }}>{n(c.docs_total)}</td>
                <td style={{ textAlign: 'center' }}>{n(c.docs_pend)}</td>
                <td style={{ textAlign: 'center', color: n(c.docs_atrasados) ? 'var(--danger, #c0392b)' : 'inherit', fontWeight: n(c.docs_atrasados) ? 700 : 400 }}>
                  {n(c.docs_atrasados)}{n(c.docs_max_atraso) ? <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}> ({n(c.docs_max_atraso)}d)</span> : null}
                </td>
                <td style={{ textAlign: 'center' }}>{n(c.rfi_pend)}</td>
                <td style={{ textAlign: 'center', color: n(c.rfi_atrasados) ? 'var(--danger, #c0392b)' : 'inherit', fontWeight: n(c.rfi_atrasados) ? 700 : 400 }}>{n(c.rfi_atrasados)}</td>
                <td style={{ textAlign: 'center' }}>{n(c.rnc_pend)}</td>
                <td style={{ textAlign: 'center', color: n(c.rnc_atrasados) ? 'var(--danger, #c0392b)' : 'inherit', fontWeight: n(c.rnc_atrasados) ? 700 : 400 }}>{n(c.rnc_atrasados)}</td>
                <td style={{ textAlign: 'center' }}>{n(c.claims_abiertos)}/{n(c.claims_total)}</td>
                <td><StatusChips byStatus={c.claims_by_status} tone="#6c5ce7" /></td>
                <td style={{ textAlign: 'center' }}>{n(c.co_total)}</td>
                <td>
                  <StatusChips byStatus={c.co_by_status} tone="#0984e3" />
                  {n(c.co_total) > 0 && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                      sol. {money(c.co_monto_solicitado)} · aprob. {money(c.co_monto_aprobado)}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {hasSinContrato && (
              <tr style={{ background: 'var(--bg-secondary)' }}>
                <td colSpan={2} style={{ fontStyle: 'italic', color: 'var(--text-secondary)' }}>
                  Sin contrato vinculado
                  <div style={{ fontSize: '0.7rem' }}>Resuélvelo en Proyectos → Vínculos</div>
                </td>
                <td style={{ textAlign: 'center' }}>{n(sc.docs_total)}</td>
                <td style={{ textAlign: 'center' }}>{n(sc.docs_pend)}</td>
                <td style={{ textAlign: 'center' }}>{n(sc.docs_atrasados)}</td>
                <td style={{ textAlign: 'center' }}>{n(sc.rfi_pend)}</td>
                <td>—</td>
                <td style={{ textAlign: 'center' }}>{n(sc.rnc_pend)}</td>
                <td>—</td>
                <td style={{ textAlign: 'center' }}>{n(sc.claims_abiertos)}/{n(sc.claims_total)}</td>
                <td>—</td>
                <td style={{ textAlign: 'center' }}>{n(sc.co_total)}</td>
                <td>—</td>
              </tr>
            )}
            {data.contracts.length === 0 && !hasSinContrato && (
              <tr><td colSpan={13} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '1.5rem' }}>
                No hay contratos registrados todavía.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
