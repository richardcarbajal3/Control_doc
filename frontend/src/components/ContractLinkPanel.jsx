import { useState, useEffect, useCallback } from 'react';
import {
  getUnmatchedContracts, getContractAliases, createContractAlias, deleteContractAlias,
} from '../api/contractLinks';

// Bandeja de reconciliación por número de contrato. Muestra los números que
// llegan del registro (documentos / claims / OC) pero no matchean con ningún
// contrato registrado, y permite confirmar la equivalencia en un clic. El
// alias confirmado sobrevive a las re-sincronizaciones del Excel.
export default function ContractLinkPanel() {
  const [items, setItems] = useState([]);
  const [contracts, setContracts] = useState([]);
  const [aliases, setAliases] = useState([]);
  const [picks, setPicks] = useState({});      // raw -> contract_id elegido
  const [loading, setLoading] = useState(true);
  const [busyRaw, setBusyRaw] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [u, a] = await Promise.all([getUnmatchedContracts(), getContractAliases()]);
      setItems(u.items || []);
      setContracts(u.contracts || []);
      setAliases(a || []);
      // Pre-selecciona la sugerencia de cada fila.
      const initial = {};
      for (const it of u.items || []) if (it.suggestion) initial[it.raw] = String(it.suggestion.id);
      setPicks(initial);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const confirm = async (raw) => {
    const contractId = parseInt(picks[raw], 10);
    if (!Number.isFinite(contractId)) { setError('Elige un contrato antes de confirmar.'); return; }
    setBusyRaw(raw);
    setError('');
    setNotice('');
    try {
      const r = await createContractAlias(raw, contractId);
      const n = r.resolved
        ? Object.values(r.resolved).reduce((s, t) => s + (t.byCode || 0) + (t.byAlias || 0), 0)
        : 0;
      setNotice(`Vinculado "${raw}". ${n} registro(s) enlazado(s).`);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyRaw(null);
    }
  };

  const removeAlias = async (id) => {
    if (!window.confirm('¿Borrar este alias? Los registros que dependían de él volverán a quedar sin vincular.')) return;
    setError('');
    setNotice('');
    try {
      await deleteContractAlias(id);
      await load();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="contract-link-panel">
      <h2>Vinculación de contratos</h2>
      <p style={{ color: 'var(--text-secondary)', maxWidth: 780, fontSize: '0.9rem' }}>
        Los números de contrato se digitan a mano en dos Excel (Documentos y Contratos), así que a veces
        difieren por un espacio o una mayúscula. La app resuelve sola esos casos; aquí solo aparecen los que
        <strong> ni normalizando coinciden</strong>. Confirma a qué contrato corresponde cada uno: la
        equivalencia queda guardada y se aplica también en las próximas sincronizaciones. Si prefieres
        corregirlo en el origen, edita el Excel y vuelve a sincronizar.
      </p>

      {error && <div className="form-error">{error}</div>}
      {notice && <div className="form-notice" style={{ color: 'var(--success, #16794b)', margin: '0.5rem 0' }}>{notice}</div>}

      {loading ? (
        <p style={{ color: 'var(--text-secondary)' }}>Cargando…</p>
      ) : (
        <>
          <h3 style={{ marginTop: '1rem' }}>Sin vincular ({items.length})</h3>
          {items.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)' }}>
              🎉 Todo el registro está vinculado a un contrato. No hay nada por reconciliar.
            </p>
          ) : (
            <div className="doc-table-scroll">
              <table className="doc-table">
                <thead>
                  <tr>
                    <th>N° contrato (del registro)</th>
                    <th style={{ width: 70, textAlign: 'center' }}>Docs</th>
                    <th style={{ width: 70, textAlign: 'center' }}>Claims</th>
                    <th style={{ width: 70, textAlign: 'center' }}>OC</th>
                    <th style={{ minWidth: 240 }}>Corresponde al contrato…</th>
                    <th style={{ width: 120 }} />
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => (
                    <tr key={it.raw}>
                      <td>
                        <code style={{ background: 'var(--bg-secondary)', padding: '2px 6px', borderRadius: 4 }}>{it.raw}</code>
                        {it.suggestion && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>
                            ¿Quisiste decir <strong>{it.suggestion.code}</strong>?
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: 'center' }}>{it.doc_count}</td>
                      <td style={{ textAlign: 'center' }}>{it.claim_count}</td>
                      <td style={{ textAlign: 'center' }}>{it.oc_count}</td>
                      <td>
                        <select
                          value={picks[it.raw] || ''}
                          onChange={(e) => setPicks({ ...picks, [it.raw]: e.target.value })}
                          style={{ width: '100%' }}
                        >
                          <option value="">— Elegir contrato —</option>
                          {contracts.map((c) => (
                            <option key={c.id} value={c.id}>{c.code} — {c.title}</option>
                          ))}
                        </select>
                      </td>
                      <td className="actions-cell">
                        <button
                          className="btn btn-small btn-primary"
                          onClick={() => confirm(it.raw)}
                          disabled={busyRaw === it.raw || !picks[it.raw]}
                        >
                          {busyRaw === it.raw ? '…' : 'Confirmar'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3 style={{ marginTop: '1.75rem' }}>Alias confirmados ({aliases.length})</h3>
          {aliases.length === 0 ? (
            <p style={{ color: 'var(--text-secondary)' }}>Aún no has confirmado equivalencias.</p>
          ) : (
            <div className="doc-table-scroll">
              <table className="doc-table">
                <thead>
                  <tr>
                    <th>Texto del registro</th>
                    <th>Contrato</th>
                    <th style={{ width: 100 }} />
                  </tr>
                </thead>
                <tbody>
                  {aliases.map((a) => (
                    <tr key={a.id}>
                      <td><code style={{ background: 'var(--bg-secondary)', padding: '2px 6px', borderRadius: 4 }}>{a.raw_sample || a.raw_key}</code></td>
                      <td><span className="chip" style={{ background: 'var(--accent)', color: '#fff' }}>{a.contract_code}</span> {a.contract_title}</td>
                      <td className="actions-cell">
                        <button className="btn btn-small btn-delete" onClick={() => removeAlias(a.id)}>Borrar</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
