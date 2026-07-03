const express = require('express');
const router = express.Router();
const { pool } = require('../db');

// Pending = STATUS G not "ATENDIDO". Due 3 days after FECHA; overdue when past due.
const SLA_DAYS = 3;

// The CTE is scoped to the actor's organization (the owner sees everything).
function buildCte(req) {
  const scoped = !(req.user && req.user.role === 'superadmin');
  const where = scoped ? 'WHERE doc.organization_id = $1' : '';
  const params = scoped ? [req.user.organization_id] : [];
  const cte = `
    WITH d AS (
      SELECT
        doc.*,
        (UPPER(TRIM(COALESCE(doc.status_g,''))) NOT IN ('ATENDIDO', 'EMAIL ATENDIDO')) AS is_pending,
        CASE WHEN doc.fecha IS NOT NULL
          THEN GREATEST(0, (CURRENT_DATE - (doc.fecha + INTERVAL '${SLA_DAYS} day')::date))
        END AS dias_atraso
      FROM documents doc
      ${where}
    )
  `;
  return { cte, params };
}

// Dashboard de presentación para Documentos / Correspondencia.
router.get('/documents', async (req, res) => {
  try {
    const { cte: DOC_CTE, params } = buildCte(req);
    const totals = await pool.query(`${DOC_CTE}
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE is_pending) AS pendientes,
        COUNT(*) FILTER (WHERE NOT is_pending) AS atendidos,
        COUNT(*) FILTER (WHERE is_pending AND COALESCE(dias_atraso,0) > 0) AS atrasados,
        COALESCE(MAX(dias_atraso) FILTER (WHERE is_pending), 0) AS max_atraso,
        COALESCE(ROUND(AVG(dias_atraso) FILTER (WHERE is_pending AND dias_atraso > 0)), 0) AS prom_atraso
      FROM d`, params);

    const byResponsable = await pool.query(`${DOC_CTE}
      SELECT
        COALESCE(NULLIF(TRIM(responsable),''), 'Sin responsable') AS responsable,
        COUNT(*) FILTER (WHERE is_pending) AS pendientes,
        COUNT(*) FILTER (WHERE is_pending AND COALESCE(dias_atraso,0) > 0) AS atrasados,
        COALESCE(MAX(dias_atraso) FILTER (WHERE is_pending), 0) AS max_atraso
      FROM d
      GROUP BY 1
      HAVING COUNT(*) FILTER (WHERE is_pending) > 0
      ORDER BY atrasados DESC, pendientes DESC`, params);

    const byStatusG = await pool.query(`${DOC_CTE}
      SELECT COALESCE(NULLIF(TRIM(status_g),''), '(sin estado)') AS status_g, COUNT(*) AS count
      FROM d GROUP BY 1 ORDER BY count DESC`, params);

    const pendientesList = await pool.query(`${DOC_CTE}
      SELECT id, documento_nro, descripcion, responsable, n_contrato, empresa,
             fecha, status, status_g, dias_atraso, claim_id
      FROM d
      WHERE is_pending
      ORDER BY COALESCE(dias_atraso,0) DESC, fecha NULLS LAST
      LIMIT 500`, params);

    res.json({
      sla_days: SLA_DAYS,
      totals: totals.rows[0],
      byResponsable: byResponsable.rows,
      byStatusG: byStatusG.rows,
      pendientes: pendientesList.rows,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// Reporte EJECUTIVO CONSOLIDADO por contrato. Absorbe, para cada contrato
// registrado, el estado operativo de sus documentos, claims y órdenes de
// cambio — todo enganchado por la FK contract_id (la llave normalizada). Lo
// que no está vinculado a ningún contrato se agrupa en "Sin contrato" para
// que nada quede oculto.
//
// Usado por el card "Estado Operativo (Control Doc)" embebido en Reporte
// Ejecutivo (frontend/src/contratos/pages/executive-view.tsx, vía
// fetchOperationalReport). No confundir con la extinta pestaña independiente
// "Estado Operativo" (ExecutiveConsolidated.jsx) — ese consumidor se eliminó,
// pero este endpoint sigue siendo necesario para el card embebido.
// =========================================================================

// Documento pendiente = STATUS G distinto de "ATENDIDO" / "EMAIL ATENDIDO"
// (ambos cuentan como atendido/aprobado); atrasado = pendiente y con días de
// atraso > 0 (vence 3 días después de FECHA).
const DOC_PENDING = "UPPER(TRIM(COALESCE(status_g,''))) NOT IN ('ATENDIDO', 'EMAIL ATENDIDO')";
const DOC_ATRASO = `CASE WHEN fecha IS NOT NULL THEN GREATEST(0, (CURRENT_DATE - (fecha + INTERVAL '${SLA_DAYS} day')::date)) ELSE 0 END`;
// Mismo criterio que frontend/src/lib/isRfi.js e isStateModeDoc: RFI por
// código/descripción/tipo_doc; RNC como token separado (evita falsas alarmas
// dentro de otra palabra). Correspondencia (RFI/RNC) se sigue por estado, no
// por revisión, así que se reporta aparte del resto de documentos.
const DOC_IS_RFI = "(documento_nro ILIKE '%RFI%' OR descripcion ILIKE '%RFI%' OR UPPER(TRIM(COALESCE(tipo_doc,''))) = 'RFI')";
const DOC_IS_RNC = `(NOT ${DOC_IS_RFI} AND (COALESCE(tipo_doc,'') || ' ' || COALESCE(documento_nro,'') || ' ' || COALESCE(descripcion,'')) ~* '\\yRNC\\y')`;

// Cláusula de organización reutilizable para una tabla dada. El owner
// (superadmin) ve todo; el resto queda confinado a su organización.
function orgWhere(req, col = 'organization_id') {
  const scoped = !(req.user && req.user.role === 'superadmin');
  return {
    scoped,
    clause: scoped ? `${col} = $1` : 'TRUE',
    params: scoped ? [req.user.organization_id] : [],
  };
}

router.get('/executive', async (req, res) => {
  try {
    const { clause, params } = orgWhere(req);

    // Agregados por contract_id (incluye la fila contract_id = NULL).
    const docsAgg = `
      SELECT contract_id,
             COUNT(*)                                        AS docs_total,
             COUNT(*) FILTER (WHERE ${DOC_PENDING})          AS docs_pend,
             COUNT(*) FILTER (WHERE ${DOC_PENDING} AND ${DOC_ATRASO} > 0) AS docs_atrasados,
             COALESCE(MAX((${DOC_ATRASO})) FILTER (WHERE ${DOC_PENDING}), 0) AS docs_max_atraso,
             COUNT(*) FILTER (WHERE ${DOC_IS_RFI})                              AS rfi_total,
             COUNT(*) FILTER (WHERE ${DOC_IS_RFI} AND ${DOC_PENDING})           AS rfi_pend,
             COUNT(*) FILTER (WHERE ${DOC_IS_RFI} AND ${DOC_PENDING} AND ${DOC_ATRASO} > 0) AS rfi_atrasados,
             COUNT(*) FILTER (WHERE ${DOC_IS_RNC})                              AS rnc_total,
             COUNT(*) FILTER (WHERE ${DOC_IS_RNC} AND ${DOC_PENDING})           AS rnc_pend,
             COUNT(*) FILTER (WHERE ${DOC_IS_RNC} AND ${DOC_PENDING} AND ${DOC_ATRASO} > 0) AS rnc_atrasados
        FROM documents WHERE ${clause} GROUP BY contract_id`;

    // Desglose de RFI/RNC por su estado real (STATUS G), no por el binario
    // pendiente/atrasado: así se ve cuántos hay abiertos, en curso, cerrados o
    // atendidos. Correspondencia (RFI/RNC) se sigue por estado, no por revisión.
    const rfiByStatus = `
      SELECT contract_id,
             COALESCE(NULLIF(TRIM(status_g),''), '(sin estado)') AS status,
             COUNT(*) AS cnt
        FROM documents WHERE ${clause} AND ${DOC_IS_RFI} GROUP BY contract_id, 2`;
    const rncByStatus = `
      SELECT contract_id,
             COALESCE(NULLIF(TRIM(status_g),''), '(sin estado)') AS status,
             COUNT(*) AS cnt
        FROM documents WHERE ${clause} AND ${DOC_IS_RNC} GROUP BY contract_id, 2`;
    const rfiAgg = `SELECT contract_id, jsonb_object_agg(status, cnt) AS rfi_by_status FROM rfis GROUP BY contract_id`;
    const rncAgg = `SELECT contract_id, jsonb_object_agg(status, cnt) AS rnc_by_status FROM rncs GROUP BY contract_id`;

    const claimsByStatus = `
      SELECT contract_id,
             COALESCE(NULLIF(TRIM(status),''), '(sin estado)') AS status,
             COUNT(*) AS cnt
        FROM claims WHERE ${clause} GROUP BY contract_id, 2`;
    const claimsAgg = `
      SELECT contract_id,
             SUM(cnt)                                              AS claims_total,
             SUM(cnt) FILTER (WHERE UPPER(status) <> 'CERRADO')    AS claims_abiertos,
             jsonb_object_agg(status, cnt)                         AS claims_by_status
        FROM cs GROUP BY contract_id`;

    const coByStatus = `
      SELECT contract_id,
             COALESCE(NULLIF(TRIM(status),''), '(sin estado)') AS status,
             COUNT(*) AS cnt,
             SUM(COALESCE(monto_solicitado,0)) AS sol,
             SUM(COALESCE(monto_aprobado,0))   AS apr
        FROM change_orders WHERE ${clause} GROUP BY contract_id, 2`;
    const coAgg = `
      SELECT contract_id,
             SUM(cnt)                                          AS co_total,
             SUM(cnt) FILTER (WHERE UPPER(status) = 'APROBADA') AS co_aprobadas,
             SUM(sol)                                          AS co_monto_solicitado,
             SUM(apr)                                          AS co_monto_aprobado,
             jsonb_object_agg(status, cnt)                     AS co_by_status
        FROM cos GROUP BY contract_id`;

    // Fila por contrato registrado.
    const ctClause = req.user && req.user.role === 'superadmin' ? 'TRUE' : 'ct.organization_id = $1';
    const perContract = await pool.query(
      `WITH da AS (${docsAgg}),
            rfis AS (${rfiByStatus}), rfa AS (${rfiAgg}),
            rncs AS (${rncByStatus}), rna AS (${rncAgg}),
            cs AS (${claimsByStatus}), ca AS (${claimsAgg}),
            cos AS (${coByStatus}),   coa AS (${coAgg})
       SELECT ct.id, ct.code, ct.title, ct.status, ct.amount, ct.currency,
              p.name AS project_name,
              COALESCE(da.docs_total,0)       AS docs_total,
              COALESCE(da.docs_pend,0)        AS docs_pend,
              COALESCE(da.docs_atrasados,0)   AS docs_atrasados,
              COALESCE(da.docs_max_atraso,0)  AS docs_max_atraso,
              COALESCE(da.rfi_total,0)        AS rfi_total,
              COALESCE(da.rfi_pend,0)         AS rfi_pend,
              COALESCE(da.rfi_atrasados,0)    AS rfi_atrasados,
              COALESCE(rfa.rfi_by_status,'{}'::jsonb) AS rfi_by_status,
              COALESCE(da.rnc_total,0)        AS rnc_total,
              COALESCE(da.rnc_pend,0)         AS rnc_pend,
              COALESCE(da.rnc_atrasados,0)    AS rnc_atrasados,
              COALESCE(rna.rnc_by_status,'{}'::jsonb) AS rnc_by_status,
              COALESCE(ca.claims_total,0)     AS claims_total,
              COALESCE(ca.claims_abiertos,0)  AS claims_abiertos,
              COALESCE(ca.claims_by_status,'{}'::jsonb) AS claims_by_status,
              COALESCE(coa.co_total,0)        AS co_total,
              COALESCE(coa.co_aprobadas,0)    AS co_aprobadas,
              COALESCE(coa.co_monto_solicitado,0) AS co_monto_solicitado,
              COALESCE(coa.co_monto_aprobado,0)   AS co_monto_aprobado,
              COALESCE(coa.co_by_status,'{}'::jsonb) AS co_by_status
         FROM contracts ct
         LEFT JOIN projects p ON p.id = ct.project_id
         LEFT JOIN da  ON da.contract_id  = ct.id
         LEFT JOIN rfa ON rfa.contract_id = ct.id
         LEFT JOIN rna ON rna.contract_id = ct.id
         LEFT JOIN ca  ON ca.contract_id  = ct.id
         LEFT JOIN coa ON coa.contract_id = ct.id
        WHERE ${ctClause}
        ORDER BY ct.code`,
      params
    );

    // Bucket "Sin contrato": lo que quedó con contract_id NULL en cada módulo.
    const sinContrato = await pool.query(
      `WITH da AS (${docsAgg}),
            cs AS (${claimsByStatus}), ca AS (${claimsAgg}),
            cos AS (${coByStatus}),   coa AS (${coAgg})
       SELECT
         COALESCE((SELECT docs_total      FROM da  WHERE contract_id IS NULL), 0) AS docs_total,
         COALESCE((SELECT docs_pend       FROM da  WHERE contract_id IS NULL), 0) AS docs_pend,
         COALESCE((SELECT docs_atrasados  FROM da  WHERE contract_id IS NULL), 0) AS docs_atrasados,
         COALESCE((SELECT rfi_pend        FROM da  WHERE contract_id IS NULL), 0) AS rfi_pend,
         COALESCE((SELECT rnc_pend        FROM da  WHERE contract_id IS NULL), 0) AS rnc_pend,
         COALESCE((SELECT claims_total    FROM ca  WHERE contract_id IS NULL), 0) AS claims_total,
         COALESCE((SELECT claims_abiertos FROM ca  WHERE contract_id IS NULL), 0) AS claims_abiertos,
         COALESCE((SELECT co_total        FROM coa WHERE contract_id IS NULL), 0) AS co_total`,
      params
    );

    // Totales de la organización.
    const rows = perContract.rows;
    const sc = sinContrato.rows[0] || {};
    const num = (v) => Number(v || 0);
    const totals = rows.reduce((t, r) => ({
      contracts: t.contracts + 1,
      docs_total: t.docs_total + num(r.docs_total),
      docs_pend: t.docs_pend + num(r.docs_pend),
      docs_atrasados: t.docs_atrasados + num(r.docs_atrasados),
      rfi_total: t.rfi_total + num(r.rfi_total),
      rfi_pend: t.rfi_pend + num(r.rfi_pend),
      rfi_atrasados: t.rfi_atrasados + num(r.rfi_atrasados),
      rnc_total: t.rnc_total + num(r.rnc_total),
      rnc_pend: t.rnc_pend + num(r.rnc_pend),
      rnc_atrasados: t.rnc_atrasados + num(r.rnc_atrasados),
      claims_total: t.claims_total + num(r.claims_total),
      claims_abiertos: t.claims_abiertos + num(r.claims_abiertos),
      co_total: t.co_total + num(r.co_total),
      co_aprobadas: t.co_aprobadas + num(r.co_aprobadas),
      co_monto_solicitado: t.co_monto_solicitado + num(r.co_monto_solicitado),
      co_monto_aprobado: t.co_monto_aprobado + num(r.co_monto_aprobado),
    }), {
      contracts: 0, docs_total: 0, docs_pend: 0, docs_atrasados: 0,
      rfi_total: 0, rfi_pend: 0, rfi_atrasados: 0,
      rnc_total: 0, rnc_pend: 0, rnc_atrasados: 0,
      claims_total: 0, claims_abiertos: 0, co_total: 0, co_aprobadas: 0,
      co_monto_solicitado: 0, co_monto_aprobado: 0,
    });

    res.json({ sla_days: SLA_DAYS, contracts: rows, sin_contrato: sc, totals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
