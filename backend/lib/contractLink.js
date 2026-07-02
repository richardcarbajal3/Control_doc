// Resolución del vínculo por número de contrato.
//
// Rellena documents/claims/change_orders.contract_id a partir del texto libre
// `n_contrato`, en dos pasos:
//   1) por código normalizado (tolera espacios de más/menos y mayúsculas)
//   2) por alias confirmado por el usuario (tabla contract_aliases)
//
// Solo toca filas con contract_id NULL, así que NUNCA pisa un vínculo ya
// resuelto y es idempotente (correrla de nuevo no cambia nada). Cuando se pasa
// `orgId` limita el trabajo a esa organización (null = datos del owner); sin
// `orgId` resuelve todas las organizaciones (uso en el arranque).
const { pool } = require('../db');

const TABLES = ['documents', 'claims', 'change_orders'];

async function resolveContractIds(db = pool, orgId = undefined) {
  const out = {};
  for (const t of TABLES) {
    const params = [];
    let scope = '';
    if (orgId !== undefined) {
      if (orgId === null) {
        scope = ' AND t.organization_id IS NULL';
      } else {
        params.push(orgId);
        scope = ` AND t.organization_id = $${params.length}`;
      }
    }

    // 1) Match por código normalizado (subsume el match exacto).
    const byCode = await db.query(
      `UPDATE ${t} t
          SET contract_id = c.id, updated_at = NOW()
         FROM contracts c
        WHERE t.contract_id IS NULL
          AND COALESCE(TRIM(t.n_contrato), '') <> ''
          AND c.organization_id IS NOT DISTINCT FROM t.organization_id
          AND normalize_contract_code(c.code) = normalize_contract_code(t.n_contrato)${scope}`,
      params
    );

    // 2) Match por alias confirmado (lo que la normalización no pudo resolver).
    const byAlias = await db.query(
      `UPDATE ${t} t
          SET contract_id = a.contract_id, updated_at = NOW()
         FROM contract_aliases a
        WHERE t.contract_id IS NULL
          AND COALESCE(TRIM(t.n_contrato), '') <> ''
          AND a.organization_id IS NOT DISTINCT FROM t.organization_id
          AND a.raw_key = normalize_contract_code(t.n_contrato)${scope}`,
      params
    );

    out[t] = { byCode: byCode.rowCount, byAlias: byAlias.rowCount };
  }
  return out;
}

module.exports = { resolveContractIds };
