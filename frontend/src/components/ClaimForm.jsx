import { useState, useEffect } from 'react';
import { CLAIM_TYPES, CLAIM_STATUSES } from '../lib/claimOptions';
import { CLAIM_PENALTY_SECTIONS } from '../lib/claimPenaltyFields';

export default function ClaimForm({ claim, onSave, onCancel }) {
  const [form, setForm] = useState({
    code: '', title: '', type: 'Otro', n_contrato: '', status: 'Abierto', description: '',
  });
  const [extraData, setExtraData] = useState({});
  const [error, setError] = useState('');

  useEffect(() => {
    if (claim) {
      setForm({
        code: claim.code || '',
        title: claim.title || '',
        type: claim.type || 'Otro',
        n_contrato: claim.n_contrato || '',
        status: claim.status || 'Abierto',
        description: claim.description || '',
      });
      setExtraData({ ...(claim.extra_data || {}) });
    }
  }, [claim]);

  const handleChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });
  const handleExtraChange = (key, value) => setExtraData((s) => ({ ...s, [key]: value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.title.trim()) { setError('El título es obligatorio'); return; }
    try { await onSave({ ...form, extra_data: extraData }); } catch (err) { setError(err.message); }
  };

  return (
    <div className="modal-overlay">
      <div className="modal">
        <h2>{claim ? 'Editar Claim' : 'Nuevo Claim'}</h2>
        <form onSubmit={handleSubmit}>
          {error && <div className="form-error">{error}</div>}

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="code">Código</label>
              <input id="code" name="code" value={form.code} onChange={handleChange} placeholder="CLM-001" />
            </div>
            <div className="form-group">
              <label htmlFor="type">Tipo</label>
              <select id="type" name="type" value={form.type} onChange={handleChange}>
                {CLAIM_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="title">Título</label>
            <input id="title" name="title" value={form.title} onChange={handleChange} required />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label htmlFor="n_contrato">N° Contrato</label>
              <input id="n_contrato" name="n_contrato" value={form.n_contrato} onChange={handleChange} />
            </div>
            <div className="form-group">
              <label htmlFor="status">Estado</label>
              <select id="status" name="status" value={form.status} onChange={handleChange}>
                {CLAIM_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="description">Descripción</label>
            <textarea id="description" name="description" rows={3} value={form.description} onChange={handleChange} />
          </div>

          {CLAIM_PENALTY_SECTIONS.map((section) => (
            <div key={section.title}>
              <h3 className="section-title">
                {section.title} {section.required && <span className="pill pill-warn" style={{ fontSize: '0.65rem', marginLeft: '0.3rem' }}>evaluación de penalidad</span>}
              </h3>
              {section.fields.map((f) => (
                <div className="form-group" key={f.key}>
                  <label htmlFor={f.key}>{f.label}</label>
                  {f.type === 'select' && (
                    <select id={f.key} value={extraData[f.key] || ''} onChange={(e) => handleExtraChange(f.key, e.target.value)}>
                      <option value="">— Selecciona —</option>
                      {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  )}
                  {f.type === 'textarea' && (
                    <textarea id={f.key} rows={2} placeholder={f.placeholder} value={extraData[f.key] || ''} onChange={(e) => handleExtraChange(f.key, e.target.value)} />
                  )}
                  {f.type === 'date' && (
                    <input id={f.key} type="date" value={extraData[f.key] || ''} onChange={(e) => handleExtraChange(f.key, e.target.value)} />
                  )}
                  {f.type === 'text' && (
                    <input id={f.key} type="text" placeholder={f.placeholder} value={extraData[f.key] || ''} onChange={(e) => handleExtraChange(f.key, e.target.value)} />
                  )}
                </div>
              ))}
            </div>
          ))}

          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={onCancel}>Cancelar</button>
            <button type="submit" className="btn btn-primary">{claim ? 'Guardar Cambios' : 'Crear Claim'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
