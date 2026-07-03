const { Router } = require('express');
const { pool } = require('../db');
const { createBulkHandler } = require('../lib/bulkInsert');
const { actorOrgId, orgCond } = require('../lib/scope');
const { resolveContractIds } = require('../lib/contractLink');

const router = Router();

// Columns of the documents register, in the order shown in the UI.
const DOC_COLUMNS = [
  'status', 'status_g', 'n_contrato', 'empresa', 'ruc', 'contrato', 'descripcion_contrato',
  'fecha', 'transmittal', 'item', 'referencia', 'documento_nro', 'rev', 'descripcion',
  'tipo_doc', 'status_contratista', 'responsable',
];

// RFI-specific fields (due date, response date, question text).
const RFI_COLUMNS = ['fecha_vencimiento', 'fecha_respuesta', 'pregunta'];
// Link columns settable via create/update (not part of the paste grid).
const LINK_COLUMNS = ['claim_id', 'parent_id'];
// Annotations set in the claim workspace (complementary per-line data).
const ANNOTATION_COLUMNS = ['claim_note', 'claim_data'];
const JSON_COLUMNS = ['claim_data'];
const WRITE_COLUMNS = [...DOC_COLUMNS, ...RFI_COLUMNS, ...LINK_COLUMNS, ...ANNOTATION_COLUMNS];

// A Cerrado claim no longer accepts documents. Rejects an attempt to link a
// document to a closed claim; unlinking (claim_id null/empty) is always allowed.
async function assertClaimAcceptsDocs(body) {
  if (!Object.prototype.hasOwnProperty.call(body, 'claim_id')) return;
  const raw = body.claim_id;
  if (raw == null || raw === '') return;
  const id = parseInt(raw, 10);
  if (!Number.isFinite(id)) return;
  const { rows } = await pool.query('SELECT status FROM claims WHERE id = $1', [id]);
  if (rows.length && String(rows[0].status || '').trim().toUpperCase() === 'CERRADO') {
    const err = new Error('El claim está cerrado y no acepta más documentos');
    err.statusCode = 409;
    throw err;
  }
}

// A document is PENDING when STATUS G is not "ATENDIDO" (o "EMAIL ATENDIDO",
// que cuenta igual como atendido/aprobado); due 3 days after FECHA.
const PENDING_SQL = "UPPER(TRIM(COALESCE(status_g,''))) NOT IN ('ATENDIDO', 'EMAIL ATENDIDO')";
const DIAS_ATRASO_SQL =
  "CASE WHEN fecha IS NOT NULL THEN GREATEST(0, (CURRENT_DATE - (fecha + INTERVAL '3 day')::date)) END";

// Carga masiva por pegado desde Excel
router.post('/bulk', createBulkHandler({
  table: 'documents',
  columns: DOC_COLUMNS,
  required: [],
  dateColumns: ['fecha'],
  // Vincula al contrato registrado las filas recién pegadas (por código
  // normalizado o alias). Las que no matcheen quedan en la bandeja de vínculos.
  afterCommit: (req) => resolveContractIds(pool, actorOrgId(req)),
}));

// Listar documentos (con búsqueda opcional)
router.get('/', async (req, res) => {
  try {
    const { search } = req.query;
    const params = [];
    const conds = [];
    const oc = orgCond(req, params, 'documents.organization_id');
    if (oc) conds.push(oc);
    if (search) {
      params.push(`%${search}%`);
      const s = params.length;
      conds.push(`(documents.documento_nro ILIKE $${s} OR documents.descripcion ILIKE $${s}
                 OR documents.n_contrato ILIKE $${s} OR documents.empresa ILIKE $${s} OR documents.transmittal ILIKE $${s})`);
    }
    const query = `SELECT documents.*, (${PENDING_SQL}) AS is_pending, ${DIAS_ATRASO_SQL} AS dias_atraso,
        COALESCE((SELECT array_agg(cd.claim_id) FROM claim_documents cd WHERE cd.document_id = documents.id), ARRAY[]::int[]) AS claim_ids,
        c.extra_data->>'x_ruc' AS ruc,
        c.code AS contract_code, c.title AS contract_title
      FROM documents
      LEFT JOIN contracts c ON c.id = documents.contract_id`
      + (conds.length ? ' WHERE ' + conds.join(' AND ') : '')
      + ` ORDER BY fecha ASC NULLS LAST,
          NULLIF(regexp_replace(transmittal, '[^0-9]', '', 'g'), '')::numeric ASC NULLS LAST,
          transmittal ASC NULLS LAST, id ASC`;
    const { rows } = await pool.query(query, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Obtener documento por ID
router.get('/:id', async (req, res) => {
  try {
    const params = [req.params.id];
    let q = 'SELECT * FROM documents WHERE id = $1';
    const oc = orgCond(req, params);
    if (oc) q += ` AND ${oc}`;
    const { rows } = await pool.query(q, params);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Documento no encontrado' });
    }
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Parse a JSON string defensively; non-JSON falls back to an empty object.
function safeParse(s) {
  try { const o = JSON.parse(s); return o && typeof o === 'object' ? o : {}; }
  catch { return {}; }
}

// Build (columns, placeholders, values) for the documents register fields.
// Only columns present in the body are included, so a partial update (e.g.
// assigning a claim) never nulls out the fields it did not send.
function buildFields(body) {
  const cols = [];
  const placeholders = [];
  const values = [];
  let p = 1;
  for (const c of WRITE_COLUMNS) {
    if (!Object.prototype.hasOwnProperty.call(body, c)) continue;
    let v = body[c];
    if (JSON_COLUMNS.includes(c)) {
      // Accept an object or a JSON string; store as JSONB text.
      v = v == null ? null : JSON.stringify(typeof v === 'string' ? safeParse(v) : v);
    } else {
      if (typeof v === 'string') v = v.trim();
      if (v === '' || v === undefined) v = null;
      if (LINK_COLUMNS.includes(c) && v != null) {
        const n = parseInt(v, 10);
        v = Number.isFinite(n) ? n : null;
      }
    }
    cols.push(c);
    placeholders.push(`$${p++}`);
    values.push(v);
  }
  return { cols, placeholders, values, nextParam: p };
}

// Mirror a form's claim_id into the M2M membership (add-only: never removes the
// document from other claims). Membership is the source of truth for linking.
// When linking, the claim inherits the document's N° de contrato if it has none
// yet, without ever overwriting a contract already set on the claim.
async function addClaimMembership(req, documentId) {
  const raw = req.body.claim_id;
  if (raw == null || raw === '') return;
  const claimId = parseInt(raw, 10);
  if (!Number.isFinite(claimId)) return;
  await pool.query(
    `INSERT INTO claim_documents (claim_id, document_id, organization_id)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [claimId, documentId, actorOrgId(req)]
  );
  await inheritClaimContract(claimId, documentId);
}

// If the claim has no contract yet, inherit it from the linked document.
async function inheritClaimContract(claimId, documentId) {
  await pool.query(
    `UPDATE claims c
        SET n_contrato = d.n_contrato, updated_at = NOW()
       FROM documents d
      WHERE c.id = $1 AND d.id = $2
        AND COALESCE(TRIM(c.n_contrato), '') = ''
        AND COALESCE(TRIM(d.n_contrato), '') <> ''`,
    [claimId, documentId]
  );
}

// Crear documento
router.post('/', async (req, res) => {
  try {
    await assertClaimAcceptsDocs(req.body);
    const { cols, placeholders, values } = buildFields(req.body);
    // Stamp the document with the actor's organization (tenant isolation).
    cols.push('organization_id');
    placeholders.push(`$${values.length + 1}`);
    values.push(actorOrgId(req));
    const sql = `INSERT INTO documents (${cols.join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING *`;
    const { rows } = await pool.query(sql, values);
    await addClaimMembership(req, rows[0].id);
    await resolveContractIds(pool, actorOrgId(req)).catch(() => {});
    res.status(201).json(rows[0]);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// Actualizar documento (parcial: solo los campos enviados)
router.put('/:id', async (req, res) => {
  try {
    await assertClaimAcceptsDocs(req.body);
    const { cols, values, nextParam } = buildFields(req.body);
    if (cols.length === 0) return res.status(400).json({ error: 'No hay campos para actualizar' });
    const setClause = cols.map((c, i) => `${c} = $${i + 1}`).join(', ');
    const params = [...values, req.params.id];
    let q = `UPDATE documents SET ${setClause}, updated_at = NOW() WHERE id = $${nextParam}`;
    const oc = orgCond(req, params);
    if (oc) q += ` AND ${oc}`;
    q += ' RETURNING *';
    const { rows } = await pool.query(q, params);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Documento no encontrado' });
    }
    await addClaimMembership(req, rows[0].id);
    // Si cambió el número de contrato, se re-resuelve el vínculo desde cero.
    if (Object.prototype.hasOwnProperty.call(req.body, 'n_contrato')) {
      await pool.query('UPDATE documents SET contract_id = NULL WHERE id = $1', [rows[0].id]).catch(() => {});
      await resolveContractIds(pool, actorOrgId(req)).catch(() => {});
    }
    res.json(rows[0]);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// Eliminar documento
router.delete('/:id', async (req, res) => {
  try {
    const params = [req.params.id];
    let q = 'DELETE FROM documents WHERE id = $1';
    const oc = orgCond(req, params);
    if (oc) q += ` AND ${oc}`;
    q += ' RETURNING *';
    const { rows } = await pool.query(q, params);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Documento no encontrado' });
    }
    res.json({ message: 'Documento eliminado', document: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
