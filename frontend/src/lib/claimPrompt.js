// Arma un prompt de texto plano con el contexto de un claim, listo para que
// el usuario lo copie y lo pegue en un LLM externo (ChatGPT, Claude, Gemini,
// etc). La app NO llama a ningún proveedor de IA: solo ahorra el trabajo de
// juntar y digitar la data del caso.
import { CLAIM_LINE_FIELDS } from './claimLineFields';
import { CLAIM_PENALTY_SECTIONS } from './claimPenaltyFields';

function fmtDate(v) {
  if (!v) return '—';
  const d = new Date(v);
  return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-PE', { year: 'numeric', month: 'short', day: 'numeric' });
}

function fmtAmount(amount, currency) {
  if (amount == null) return '—';
  const n = Number(amount);
  if (Number.isNaN(n)) return '—';
  return `${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency || ''}`.trim();
}

export function buildClaimPrompt(data) {
  if (!data) return '';
  const lines = [];

  lines.push('Contexto de un reclamo (claim) contractual. Con esta información, ayúdame a:');
  lines.push('1) resumir la situación en pocas líneas,');
  lines.push('2) identificar riesgos y plazos críticos,');
  lines.push('3) sugerir próximos pasos concretos a seguir.');
  lines.push('');

  lines.push('--- CLAIM ---');
  lines.push(`Código: ${data.code || '—'}`);
  lines.push(`Título: ${data.title || '—'}`);
  lines.push(`Tipo: ${data.type || '—'}`);
  lines.push(`Estado: ${data.status || '—'}`);
  lines.push(`N° Contrato: ${data.n_contrato || '—'}`);
  if (data.description) lines.push(`Descripción: ${data.description}`);
  lines.push('');

  const extra = data.extra_data || {};
  const missingImprescindibles = [];
  lines.push('--- EVALUACIÓN DE PENALIDAD ---');
  CLAIM_PENALTY_SECTIONS.forEach((section) => {
    section.fields.forEach((f) => {
      const value = String(extra[f.key] || '').trim();
      if (value) {
        lines.push(`${f.label}: ${value}`);
      } else {
        lines.push(`${f.label}: — (no especificado)`);
        if (section.required) missingImprescindibles.push(f.label);
      }
    });
  });
  if (missingImprescindibles.length > 0) {
    lines.push(`⚠ Falta información imprescindible: ${missingImprescindibles.join(', ')}.`);
  }
  lines.push('');

  if (data.contract) {
    const c = data.contract;
    lines.push('--- CONTRATO VINCULADO ---');
    lines.push(`Código: ${c.code || '—'}`);
    lines.push(`Título: ${c.title || '—'}`);
    lines.push(`Tipo: ${c.type || '—'}`);
    lines.push(`Estado: ${c.status || '—'}`);
    lines.push(`Monto: ${fmtAmount(c.amount, c.currency)}`);
    lines.push(`Contratista: ${c.contractor_name || '—'}`);
    lines.push(`Mandante: ${c.mandante_name || '—'}`);
    lines.push(`Fecha inicio: ${fmtDate(c.start_date)}`);
    lines.push(`Fecha fin (plazo): ${fmtDate(c.end_date)}`);
    if (c.actual_end_date) lines.push(`Fecha fin real: ${fmtDate(c.actual_end_date)}`);
    if (c.description) lines.push(`Alcance: ${c.description}`);
    lines.push('');
  }

  const docs = data.documents || [];
  lines.push(`--- DOCUMENTOS DE SOPORTE (${docs.length}) ---`);
  if (docs.length === 0) {
    lines.push('(sin documentos vinculados)');
  } else {
    docs.forEach((d, i) => {
      const atraso = d.is_pending && d.dias_atraso > 0 ? `${d.dias_atraso} días de atraso` : 'sin atraso';
      lines.push(`${i + 1}. ${d.documento_nro || `#${d.id}`} — ${fmtDate(d.fecha)} — ${d.status_g || 'PENDIENTE'} (${atraso})`);
      if (d.descripcion) lines.push(`   Descripción: ${d.descripcion}`);
      const extra = CLAIM_LINE_FIELDS
        .map((f) => [f.label, d.claim_data?.[f.key]])
        .filter(([, v]) => v)
        .map(([label, v]) => `${label}: ${v}`)
        .join(' · ');
      if (extra) lines.push(`   ${extra}`);
    });
  }

  return lines.join('\n');
}
