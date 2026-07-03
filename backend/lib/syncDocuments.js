// Autosincronización del registro de Documentos desde un Excel en SharePoint.
//
// Flujo: descarga el .xlsx (lib/sharepoint) -> lee la hoja configurada ->
// detecta la fila de encabezados -> mapea columnas por NOMBRE (insensible a
// mayúsculas/espacios) -> hace upsert por (organization_id, # TRANSMITTAL,
// DOCUMENTO NRO). No borra: solo inserta filas nuevas y actualiza existentes,
// para no destruir vínculos a claims hechos dentro de la app.

const XLSX = require('xlsx');
const { pool } = require('../db');
const { downloadSharePointFile } = require('./sharepoint');
const { parseDateValue, parseNumberValue } = require('./bulkInsert');
const { resolveContractIds } = require('./contractLink');

// Columnas reales de la tabla documents que provienen del Excel, con su
// encabezado esperado. El mapeo real es por nombre normalizado (ver normHeader).
const COLUMN_BY_HEADER = {
  'TIPO DE FLUJO': 'status',
  'STATUS': 'status', // alias por compatibilidad (encabezado anterior)
  'ESTADO TRANSMITTAL': 'status_g',
  'STATUS G': 'status_g', // alias por compatibilidad (encabezado anterior)
  'N° CONTRATO': 'n_contrato',
  'EMPRESA': 'empresa',
  'RUC': 'ruc',
  'CONTRATO DC': 'contrato',
  'CONTRATO': 'contrato', // alias por compatibilidad (encabezado anterior)
  'DESCRIPCIÓN CONTRATO': 'descripcion_contrato',
  'FECHA': 'fecha',
  '# TRANSMITTAL': 'transmittal',
  'ITEM': 'item',
  'REFERENCIA': 'referencia',
  'DOCUMENTO NRO': 'documento_nro',
  'REV.': 'rev',
  'REV': 'rev',
  'DESCRIPCIÓN': 'descripcion',
  'TIPO DE DOC': 'tipo_doc',
  'ESTATUS DE DOCUMENTO': 'status_contratista',
  'STATUS DE CONTRATISTA': 'status_contratista', // alias por compatibilidad
  'RESPONSABLE': 'responsable',
};

const DATE_COLUMNS = new Set(['fecha']);
const KEY_HEADERS = ['# TRANSMITTAL', 'DOCUMENTO NRO']; // para autodetectar encabezados

// Normaliza un encabezado: recorta, colapsa espacios internos y pasa a mayúsculas.
// Así "Documento Nro", "  documento   nro " y "DOCUMENTO NRO" coinciden.
function normHeader(h) {
  return String(h == null ? '' : h).replace(/\s+/g, ' ').trim().toUpperCase();
}

// Busca, en las primeras filas, la que parece la fila de encabezados: la que
// contiene "# TRANSMITTAL" (o el mayor número de encabezados conocidos).
function findHeaderRow(rows) {
  let best = { idx: -1, score: 0 };
  const limit = Math.min(rows.length, 25);
  for (let i = 0; i < limit; i++) {
    const set = new Set((rows[i] || []).map(normHeader));
    const hasTransmittal = set.has('# TRANSMITTAL');
    let score = 0;
    for (const h of Object.keys(COLUMN_BY_HEADER)) if (set.has(normHeader(h))) score++;
    if (hasTransmittal && score > best.score) best = { idx: i, score };
  }
  return best.idx;
}

// Convierte el buffer del Excel en filas-objeto {columnaBD: valor, extra_data:{}}
// listas para upsert. Solo incluye filas con # TRANSMITTAL no vacío.
function rowsFromWorkbook(buffer, sheetName) {
  const wb = XLSX.read(buffer, { cellDates: false });
  const realName = wb.SheetNames.find((n) => n.toLowerCase() === String(sheetName).toLowerCase());
  if (!realName) {
    throw new Error(`La hoja "${sheetName}" no existe. Hojas disponibles: ${wb.SheetNames.join(', ')}`);
  }
  const ws = wb.Sheets[realName];
  const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
  const headerIdx = findHeaderRow(matrix);
  if (headerIdx < 0) {
    throw new Error(`No se encontró la fila de encabezados (se requiere "# TRANSMITTAL") en la hoja "${realName}"`);
  }
  const headers = matrix[headerIdx].map(normHeader);
  const transmittalCol = headers.indexOf(normHeader('# TRANSMITTAL'));

  const out = [];
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const cells = matrix[r] || [];
    const transmittal = String(cells[transmittalCol] == null ? '' : cells[transmittalCol]).trim();
    if (!transmittal) continue; // data suelta debajo de los registros -> se ignora

    const known = {};
    const extra = {};
    for (let c = 0; c < headers.length; c++) {
      const header = headers[c];
      if (!header) continue;
      let v = cells[c];
      if (typeof v === 'string') v = v.trim();
      if (v === '' || v == null) continue;
      const col = COLUMN_BY_HEADER[header];
      if (col) {
        known[col] = DATE_COLUMNS.has(col) ? parseDateValue(v) : v;
      } else {
        extra[matrix[headerIdx][c]] = v; // preserva el encabezado original en extra_data
      }
    }
    known.extra_data = extra;
    out.push(known);
  }
  return out;
}

// Aplica las filas a la BD con upsert manual por (organization_id, transmittal,
// documento_nro). Evita necesitar un índice único en producción (que podría
// chocar con datos existentes) y no borra filas que ya no estén en el Excel.
//
// Estrategia de emparejamiento (en orden):
//   1. transmittal + documento_nro  (ambos presentes) — match exacto.
//   2. transmittal + diferenciador, cuando el registro existente tiene
//      documento_nro vacío y el Excel trae uno lleno → se rellena en lugar de
//      insertar duplicado. Cubre el caso "la sync corrió antes de completar
//      el campo". El diferenciador es ITEM si viene lleno, o si no
//      DESCRIPCIÓN; no se usa transmittal solo porque un transmittal
//      normalmente trae varias filas/documentos y eso fusionaría filas
//      distintas entre sí. Si la fila no trae ITEM, DESCRIPCIÓN ni
//      DOCUMENTO NRO, no hay nada confiable con qué correlacionarla: se
//      inserta tal cual (se completará/fusionará en una sync posterior en
//      cuanto tenga alguno de esos tres datos).
// Normaliza un valor de columna para comparar "¿cambió de verdad?" entre lo
// que trae el Excel y lo que ya está en la BD, sin falsos positivos por tipos
// distintos (Date vs 'YYYY-MM-DD') o espacios.
function normSyncValue(v) {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

function draftDifferentiator(item, descripcion) {
  const it = String(item == null ? '' : item).trim();
  if (it) return `item:${it}`;
  const desc = String(descripcion == null ? '' : descripcion).trim();
  if (desc) return `desc:${desc}`;
  return null;
}

async function upsertRows(rows, orgId) {
  const stats = { total: rows.length, inserted: 0, updated: 0, skipped: 0, errors: [] };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const exactKeyOf = (t, d) => `${String(t).trim()}||${String(d == null ? '' : d).trim()}`;
    const draftKeyOf = (t, diff) => `${String(t).trim()}||${diff}`;
    const existing = new Map(); // exactKeyOf(transmittal, documento_nro) -> id
    const drafts = new Map();   // draftKeyOf(transmittal, diferenciador) -> id (solo registros con documento_nro vacío)
    const byId = new Map();     // id -> fila completa actual, para detectar si algo cambió de verdad
    const orgCond = orgId == null ? 'organization_id IS NULL' : 'organization_id = $1';
    const cols = ['status', 'status_g', 'n_contrato', 'empresa', 'ruc', 'contrato', 'descripcion_contrato',
      'fecha', 'transmittal', 'item', 'referencia', 'documento_nro', 'rev', 'descripcion',
      'tipo_doc', 'status_contratista', 'responsable'];
    const { rows: cur } = await client.query(
      `SELECT id, extra_data, ${cols.join(', ')} FROM documents WHERE ${orgCond}`,
      orgId == null ? [] : [orgId]
    );
    for (const d of cur) {
      const docNro = String(d.documento_nro == null ? '' : d.documento_nro).trim();
      const t = String(d.transmittal == null ? '' : d.transmittal).trim();
      if (docNro !== '') {
        existing.set(exactKeyOf(d.transmittal, d.documento_nro), d.id);
      } else if (t) {
        const diff = draftDifferentiator(d.item, d.descripcion);
        if (diff) drafts.set(draftKeyOf(t, diff), d.id);
      }
      byId.set(d.id, d);
    }

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const incomingDocNro = String(row.documento_nro == null ? '' : row.documento_nro).trim();
      const incomingTransmittal = String(row.transmittal == null ? '' : row.transmittal).trim();
      const diff = draftDifferentiator(row.item, row.descripcion);
      const draftKey = incomingTransmittal && diff ? draftKeyOf(incomingTransmittal, diff) : null;
      const extra = JSON.stringify(row.extra_data || {});

      // Resuelve el id del registro a actualizar, aplicando el fallback de merge:
      // primero match exacto; si no hay y llega documento_nro lleno (o sigue
      // vacío), se busca un "borrador" con el mismo transmittal + diferenciador.
      let matchId = incomingDocNro ? existing.get(exactKeyOf(row.transmittal, row.documento_nro)) : null;
      if (matchId == null && draftKey) matchId = drafts.get(draftKey);

      try {
        await client.query('SAVEPOINT sp');
        if (matchId != null) {
          // UPDATE solo de las columnas presentes (no pisa con null lo no enviado).
          const old = byId.get(matchId);
          let changed = false;
          const sets = [];
          const vals = [];
          let p = 1;
          for (const c of cols) {
            if (c in row) {
              sets.push(`${c} = $${p++}`); vals.push(row[c]);
              if (old && normSyncValue(row[c]) !== normSyncValue(old[c])) changed = true;
            }
          }
          sets.push(`extra_data = $${p++}`); vals.push(extra);
          if (old && extra !== JSON.stringify(old.extra_data || {})) changed = true;
          // Solo se toca updated_at cuando algo del contenido realmente cambió:
          // el sync corre cada 15 min y reescribe todas las filas del Excel,
          // así que sin esta guarda TODO documento aparecería "recién editado"
          // en cada corrida, inutilizando el filtro de recencia en Documentos.
          if (changed) sets.push('updated_at = NOW()');
          vals.push(matchId);
          await client.query(`UPDATE documents SET ${sets.join(', ')} WHERE id = $${p}`, vals);
          // Actualiza los mapas para que corridas posteriores en el mismo batch usen la clave nueva.
          if (incomingDocNro) {
            existing.set(exactKeyOf(row.transmittal, row.documento_nro), matchId);
            if (draftKey) drafts.delete(draftKey); // ya tiene documento_nro: deja de ser borrador
          } else if (draftKey) {
            drafts.set(draftKey, matchId);
          }
          stats.updated++;
        } else {
          const insCols = ['organization_id'];
          const insVals = [orgId];
          for (const c of cols) if (c in row) { insCols.push(c); insVals.push(row[c]); }
          insCols.push('extra_data'); insVals.push(extra);
          const ph = insVals.map((_, k) => `$${k + 1}`);
          const { rows: ins } = await client.query(
            `INSERT INTO documents (${insCols.join(', ')}) VALUES (${ph.join(', ')}) RETURNING id`,
            insVals
          );
          if (incomingDocNro) {
            existing.set(exactKeyOf(row.transmittal, row.documento_nro), ins[0].id);
          } else if (draftKey) {
            drafts.set(draftKey, ins[0].id); // evita doble inserción si el Excel repite la fila en el mismo batch
          }
          stats.inserted++;
        }
        await client.query('RELEASE SAVEPOINT sp');
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT sp');
        stats.skipped++;
        if (stats.errors.length < 50) stats.errors.push({ row: i + 1, transmittal: incomingTransmittal, documento_nro: incomingDocNro, error: e.message });
      }
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return stats;
}

// Punto de entrada: descarga, parsea y sincroniza. Devuelve estadísticas.
async function syncDocuments({ shareUrl, sheet, orgId } = {}) {
  const url = shareUrl || process.env.SYNC_SHARE_URL;
  const sheetName = sheet || process.env.SYNC_SHEET || 'Documentos';
  const org = orgId !== undefined ? orgId : parseOrgId(process.env.SYNC_ORG_ID);
  if (!url) throw new Error('Falta SYNC_SHARE_URL (enlace de SharePoint del Excel)');

  const startedAt = new Date();
  const { buffer } = await downloadSharePointFile(url);
  const rows = rowsFromWorkbook(buffer, sheetName);
  const stats = await upsertRows(rows, org);
  // Vincula al contrato registrado las filas recién sincronizadas (por código
  // normalizado o alias). No debe tumbar la sincronización si falla.
  try { await resolveContractIds(pool, org); }
  catch (e) { if (stats.errors && stats.errors.length < 50) stats.errors.push({ error: `resolveContractIds: ${e.message}` }); }
  return { ...stats, sheet: sheetName, orgId: org, startedAt, finishedAt: new Date() };
}

// SYNC_ORG_ID vacío/ausente => null (organización del owner/superadmin).
function parseOrgId(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) throw new Error(`SYNC_ORG_ID inválido: ${raw}`);
  return n;
}

// Lee la configuración global de sincronización (tabla app_settings, fila 1).
async function getConfig() {
  const { rows } = await pool.query(
    'SELECT sync_share_url, sync_sheet, sync_org_id, sync_enabled, sync_last_run FROM app_settings WHERE id = 1'
  );
  return rows[0] || { sync_share_url: null, sync_sheet: 'Documentos', sync_org_id: null, sync_enabled: true, sync_last_run: null };
}

// Ejecuta la sincronización tomando los parámetros de app_settings y guarda el
// resultado en sync_last_run. Es lo que invocan tanto el cron como el botón
// "Sincronizar ahora". Si no hay enlace o está desactivada, no hace nada.
async function syncFromConfig({ ignoreEnabled = false } = {}) {
  const cfg = await getConfig();
  const url = cfg.sync_share_url || process.env.SYNC_SHARE_URL;
  if (!url) return { skipped: true, reason: 'No hay enlace de SharePoint configurado' };
  if (!cfg.sync_enabled && !ignoreEnabled) return { skipped: true, reason: 'Sincronización desactivada' };

  const result = await syncDocuments({
    shareUrl: url,
    sheet: cfg.sync_sheet || 'Documentos',
    orgId: cfg.sync_org_id == null ? null : cfg.sync_org_id,
  });
  const summary = {
    ok: true, at: new Date().toISOString(),
    inserted: result.inserted, updated: result.updated, skipped: result.skipped,
    total: result.total, sheet: result.sheet, errors: result.errors,
  };
  await saveLastRun(summary);
  return summary;
}

// Persiste el resultado (o error) de la última corrida para mostrarlo en la UI.
async function saveLastRun(summary) {
  try {
    await pool.query('UPDATE app_settings SET sync_last_run = $1 WHERE id = 1', [JSON.stringify(summary)]);
  } catch (e) {
    console.error('[sync] no se pudo guardar sync_last_run:', e.message);
  }
}

module.exports = { syncDocuments, syncFromConfig, getConfig, saveLastRun, rowsFromWorkbook, findHeaderRow, normHeader };

