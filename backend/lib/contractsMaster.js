// Alimenta los módulos PROYECTOS y CONTRATOS a partir del .xlsx de contratos
// sincronizado desde SharePoint.
//
// syncContracts.js guarda el archivo crudo para que el motor de análisis del
// frontend lo procese; ESTE módulo, además, parsea la hoja "Contratos" en el
// servidor y hace un upsert idempotente en las tablas `projects`/`contracts`,
// de modo que esas fichas queden alimentadas con las mismas cifras del Excel
// (código de contrato, monto contratado, fechas, estado, empresa).
//
// El parseo replica el mapeo de columnas del motor del frontend
// (contratos/lib/excel-processor) para la hoja "Contratos", así el código y el
// monto coinciden con lo que el usuario ya ve en el Dashboard. No se reimplementa
// el motor de cálculo completo: solo se lee la hoja maestra de contratos.

const XLSX = require('xlsx');
const { pool } = require('../db');
const { parseDateValue, parseNumberValue } = require('./bulkInsert');

// Nombres/alias conocidos de la hoja de contratos (igual que el motor del front).
const CONTRATOS_SHEET_CANDIDATES = ['Contratos', '1Contratos'];

// Normaliza una clave/encabezado: sin acentos, mayúsculas, espacios colapsados.
// Debe coincidir con excel-processor (cleanKey) para que los lookups peguen.
function cleanKey(k) {
  return String(k == null ? '' : k)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().replace(/\s+/g, ' ').toUpperCase();
}

// Normaliza el N° de contrato: recorta y quita el ".0" que agrega Excel al leer
// celdas numéricas ("12345.0" → "12345").
function normalizeContractId(raw) {
  return String(raw == null ? '' : raw).trim().replace(/\.0+$/, '');
}

// Primer valor no vacío entre varias claves candidatas del row ya normalizado.
function pick(row, ...keys) {
  for (const k of keys) {
    const v = row[cleanKey(k)];
    if (v != null && String(v).trim() !== '') return v;
  }
  return undefined;
}

// Estado del contrato: lleva el texto del Excel al mismo conjunto que usa el
// alta manual (routes/contracts.js). Devuelve null si viene vacío (deja default).
function normalizeStatus(v) {
  if (v == null || String(v).trim() === '') return null;
  const s = String(v).trim().toUpperCase();
  if (/CERRAD|CLOSED/.test(s)) return 'Closed';
  if (/RESCIND|RESUEL|TERMINAD/.test(s)) return 'Terminated';
  if (/LIQUID|SETTLEMENT/.test(s)) return 'In Settlement';
  if (/VIGENTE|ACTIV|ABIERT|EN EJEC|CURSO/.test(s)) return 'Active';
  if (/BORRADOR|DRAFT/.test(s)) return 'Draft';
  return String(v).trim().slice(0, 30);
}

// Código estable para el proyecto derivado del GRUPO INVERSION.
function projectCodeFromGroup(group) {
  const slug = String(group).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  return slug ? `GRP-${slug}` : null;
}

function resolveContractsSheet(wb) {
  const names = wb.SheetNames;
  for (const cand of CONTRATOS_SHEET_CANDIDATES) {
    const m = names.find((n) => n.toLowerCase().trim() === cand.toLowerCase().trim());
    if (m) return m;
  }
  return names.find((n) => n.toLowerCase().includes('contrato')) || null;
}

// Busca la fila de encabezados: la que trae CONTRATO + ADENDA/MONTO. Usa >= para
// que, en empate, gane la fila más abajo (los títulos/resúmenes van arriba).
function findHeaderRow(matrix) {
  const anchors = ['CONTRATO', 'ADENDA', 'MONTO'];
  let best = { idx: -1, score: 0 };
  const limit = Math.min(matrix.length, 30);
  for (let i = 0; i < limit; i++) {
    const cells = (matrix[i] || []).map(cleanKey).filter(Boolean);
    if (cells.length < 3) continue;
    const hasContrato = cells.some((c) => c.includes('CONTRATO'));
    if (!hasContrato) continue;
    let score = 0;
    for (const a of anchors) {
      if (cells.some((c) => c === a || c.startsWith(`${a} `) || c.startsWith(`${a}_`) || c.includes(a))) score++;
    }
    if (score >= 2 && score >= best.score) best = { idx: i, score };
  }
  return best.idx;
}

// Extrae el N° de contrato de un row normalizado, con fallback por regex para
// las variantes Unicode de "N° CONTRATO" (° U+00B0 vs º U+00BA).
function contractIdOf(row) {
  const direct = normalizeContractId(pick(row, 'N° CONTRATO', 'CONTRATO', 'N CONTRATO', 'NO CONTRATO', 'Nº CONTRATO'));
  if (direct) return direct;
  for (const [k, v] of Object.entries(row)) {
    if (/^N.?\s?CONTRATO$/.test(k)) return normalizeContractId(v);
  }
  return '';
}

// Parsea la hoja "Contratos" y devuelve registros maestros consolidados por
// contrato (sumando adendas) más la lista de proyectos derivados.
function parseContractsSheet(buffer) {
  const wb = XLSX.read(buffer, { cellDates: false });
  const sheetName = resolveContractsSheet(wb);
  if (!sheetName) {
    throw new Error(`No se encontró la hoja de Contratos. Hojas disponibles: ${wb.SheetNames.join(', ')}`);
  }
  const ws = wb.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
  const headerIdx = findHeaderRow(matrix);
  if (headerIdx < 0) {
    throw new Error(`No se encontró la fila de encabezados (CONTRATO/ADENDA) en la hoja "${sheetName}"`);
  }
  const rawHeaders = matrix[headerIdx];
  const headers = rawHeaders.map(cleanKey);

  // Agrupa las filas por contrato; cada contrato acumula sus adendas.
  const byContract = new Map();
  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const cells = matrix[r] || [];
    const row = {};
    for (let c = 0; c < headers.length; c++) {
      const h = headers[c];
      if (!h) continue;
      let v = cells[c];
      if (typeof v === 'string') v = v.trim();
      if (v === '' || v == null) continue;
      row[h] = v;
    }
    const contractId = contractIdOf(row);
    if (!contractId) continue;

    const entry = {
      addendum: String(pick(row, 'ADENDA') ?? '0').trim() || '0',
      amount: parseNumberValue(pick(row,
        'MONTO CONTRATADO US$ (SIN IGV)', 'MONTO CONTRATADO US$', 'MONTO CONTRATADO', 'MONTO', 'IMPORTE')) || 0,
      description: pick(row, 'DESCRIPCION CONTRATO', 'DESCRIPCION', 'OBJETO', 'NOMBRE'),
      company: pick(row, 'EMPRESA', 'CONTRATISTA'),
      ruc: pick(row, 'RUC'),
      estado: pick(row, 'ESTADO'),
      contractDate: parseDateValue(pick(row, 'FECHA SUSCRIPCION DE CONTRATO', 'FECHA SUSCRIPCION', 'FECHA CONTRATO')),
      startDate: parseDateValue(pick(row, 'FECHA ACTA DE INICIO DE OBRA2', 'FECHA INICIO', 'INICIO')),
      endDate: parseDateValue(pick(row,
        'FECHA RECEPCION PROVISIONAL / FIN SEGUN CONTRATO (ULTIMA)', 'FECHA FIN', 'FIN')),
      investmentGroup: pick(row, 'GRUPO INVERSION', 'GRUPO'),
    };
    if (!byContract.has(contractId)) byContract.set(contractId, []);
    byContract.get(contractId).push(entry);
  }

  const projects = new Map(); // code -> { code, name }
  const contracts = [];
  for (const [contractId, addendums] of byContract) {
    addendums.sort((a, b) => (parseFloat(a.addendum) || 0) - (parseFloat(b.addendum) || 0));
    const base = addendums[0];
    const totalAmount = addendums.reduce((s, a) => s + (a.amount || 0), 0);
    // Fecha fin: la de la adenda más alta que tenga una (la "última").
    let endDate = base.endDate || null;
    for (const a of addendums) if (a.endDate) endDate = a.endDate;

    const groupRaw = base.investmentGroup ? String(base.investmentGroup).trim() : '';
    const group = groupRaw && !/^sin\s+grupo$/i.test(groupRaw) ? groupRaw : '';
    const projectCode = group ? projectCodeFromGroup(group) : null;
    if (projectCode && !projects.has(projectCode)) projects.set(projectCode, { code: projectCode, name: group });

    const description = base.description ? String(base.description).trim() : '';
    contracts.push({
      code: contractId,
      title: description || `Contrato ${contractId}`,
      description: description || null,
      amount: totalAmount || null,
      currency: 'USD',
      start_date: base.startDate || base.contractDate || null,
      end_date: endDate,
      status: normalizeStatus(base.estado),
      projectCode,
      company: base.company ? String(base.company).trim() : null,
      ruc: base.ruc ? String(base.ruc).trim() : null,
      extra: {
        EMPRESA: base.company ? String(base.company).trim() : undefined,
        RUC: base.ruc ? String(base.ruc).trim() : undefined,
        ESTADO: base.estado ? String(base.estado).trim() : undefined,
        GRUPO_INVERSION: group || undefined,
        ADENDAS: addendums.length,
        MONTO_CONTRATADO_USD: totalAmount || undefined,
        FUENTE: 'sync-contratos',
      },
    });
  }

  return { sheet: sheetName, projects: [...projects.values()], contracts };
}

const rucDigits = (v) => String(v == null ? '' : v).replace(/\D/g, '');

function cleanExtra(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) if (v !== undefined && v !== null && v !== '') out[k] = v;
  return out;
}

// Upsert idempotente (no borra): empareja por (organization_id, code). Primero
// los proyectos derivados (para resolver project_id), luego los contratos.
async function upsertContractsMaster({ buffer, orgId }) {
  const { sheet, projects, contracts } = parseContractsSheet(buffer);
  const stats = {
    sheet,
    orgId: orgId == null ? null : orgId,
    projects: { total: projects.length, inserted: 0, updated: 0 },
    contracts: { total: contracts.length, inserted: 0, updated: 0, skipped: 0, linkedProject: 0, linkedContractor: 0 },
    errors: [],
  };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const orgCond = orgId == null ? 'organization_id IS NULL' : 'organization_id = $1';
    const orgParams = orgId == null ? [] : [orgId];

    // --- Proyectos ---
    const projIdByCode = new Map();
    const { rows: existProj } = await client.query(`SELECT id, code FROM projects WHERE ${orgCond}`, orgParams);
    for (const p of existProj) projIdByCode.set(String(p.code), p.id);
    for (const p of projects) {
      const existingId = projIdByCode.get(p.code);
      if (existingId != null) {
        await client.query('UPDATE projects SET name = $1, updated_at = NOW() WHERE id = $2', [p.name, existingId]);
        stats.projects.updated++;
      } else {
        const { rows } = await client.query(
          'INSERT INTO projects (organization_id, code, name) VALUES ($1, $2, $3) RETURNING id',
          [orgId, p.code, p.name]
        );
        projIdByCode.set(p.code, rows[0].id);
        stats.projects.inserted++;
      }
    }

    // Empresas del org, para resolver el contratista por RUC o razón social.
    const { rows: comps } = await client.query(`SELECT id, ruc, razon_social FROM companies WHERE ${orgCond}`, orgParams);
    const compByRuc = new Map();
    const compByName = new Map();
    for (const c of comps) {
      const d = rucDigits(c.ruc);
      if (d) compByRuc.set(d, c.id);
      if (c.razon_social) compByName.set(String(c.razon_social).trim().toUpperCase(), c.id);
    }

    // Columnas LEGADAS (español) que sobreviven en instalaciones migradas desde
    // el modelo anterior. Varias siguen con NOT NULL (p. ej. `titulo`), así que
    // si escribimos solo las columnas en inglés (title, status, …) el INSERT
    // revienta y la fila se omite. Detectamos en runtime cuáles existen y las
    // rellenamos espejando el valor de su equivalente en inglés, con un valor
    // no-nulo seguro para las que suelen ser obligatorias. En instalaciones
    // limpias (sin estas columnas) el conjunto queda vacío y no se hace nada.
    const { rows: colRows } = await client.query(
      `SELECT column_name, is_nullable, data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'contracts'`
    );
    const colMeta = new Map(colRows.map((r) => [r.column_name, r]));
    // [columna legada, resolver(contract, contractorId)] — orden estable.
    const LEGACY_MIRROR = [
      ['titulo', (c) => c.title],
      ['tipo', () => 'Work'],
      ['estado', (c) => c.status || 'Draft'],
      ['moneda', (c) => c.currency || 'USD'],
      ['monto_original', (c) => (c.amount == null ? 0 : c.amount)],
      ['descripcion', (c) => c.description],
      ['contratista_id', (c, contractorId) => contractorId],
      ['fecha_inicio', (c) => c.start_date],
      ['fecha_fin', (c) => c.end_date],
    ].filter(([col]) => colMeta.has(col));

    // Fallback no-nulo por tipo, para columnas legadas NOT NULL sin valor espejo.
    const notNullFallback = (dataType) => {
      if (/char|text/.test(dataType)) return '';
      if (/numeric|integer|double|real|decimal/.test(dataType)) return 0;
      return null; // fechas u otros: se deja que la BD decida (raro que sea NOT NULL)
    };
    // Devuelve [{col, val}] de columnas legadas a incluir para este contrato:
    // omite las nulas que sean opcionales; fuerza un valor a las NOT NULL.
    const legacyEntriesFor = (c, contractorId) => {
      const out = [];
      for (const [col, resolve] of LEGACY_MIRROR) {
        let val = resolve(c, contractorId);
        if (val == null) {
          if (colMeta.get(col).is_nullable === 'NO') val = notNullFallback(colMeta.get(col).data_type);
          else continue; // opcional y sin valor -> no la escribimos
        }
        out.push({ col, val });
      }
      return out;
    };

    // --- Contratos ---
    const conIdByCode = new Map();
    const { rows: existCon } = await client.query(`SELECT id, code FROM contracts WHERE ${orgCond}`, orgParams);
    for (const c of existCon) conIdByCode.set(String(c.code), c.id);

    for (let i = 0; i < contracts.length; i++) {
      const c = contracts[i];
      const projectId = c.projectCode ? (projIdByCode.get(c.projectCode) ?? null) : null;
      if (projectId != null) stats.contracts.linkedProject++;
      let contractorId = null;
      const d = rucDigits(c.ruc);
      if (d && compByRuc.has(d)) contractorId = compByRuc.get(d);
      else if (c.company && compByName.has(c.company.toUpperCase())) contractorId = compByName.get(c.company.toUpperCase());
      if (contractorId != null) stats.contracts.linkedContractor++;
      const extra = JSON.stringify(cleanExtra(c.extra));

      try {
        await client.query('SAVEPOINT sp');
        const existingId = conIdByCode.get(c.code);
        if (existingId != null) {
          const sets = [];
          const vals = [];
          let p = 1;
          const put = (col, val) => { if (val !== undefined && val !== null) { sets.push(`${col} = $${p++}`); vals.push(val); } };
          put('title', c.title);
          put('amount', c.amount);
          put('currency', c.currency);
          put('start_date', c.start_date);
          put('end_date', c.end_date);
          put('status', c.status);
          put('description', c.description);
          put('project_id', projectId);
          put('contractor_id', contractorId);
          // Mantiene las columnas legadas (español) en sincronía con las inglesas.
          for (const { col, val } of legacyEntriesFor(c, contractorId)) { sets.push(`${col} = $${p++}`); vals.push(val); }
          sets.push(`extra_data = extra_data || $${p++}::jsonb`); vals.push(extra);
          sets.push('updated_at = NOW()');
          vals.push(existingId);
          await client.query(`UPDATE contracts SET ${sets.join(', ')} WHERE id = $${p}`, vals);
          stats.contracts.updated++;
        } else {
          const cols = ['organization_id', 'code', 'title'];
          const vals = [orgId, c.code, c.title];
          let p = 3;
          const put = (col, val) => { if (val !== undefined && val !== null) { cols.push(col); vals.push(val); p++; } };
          put('amount', c.amount);
          put('currency', c.currency);
          put('start_date', c.start_date);
          put('end_date', c.end_date);
          put('status', c.status);
          put('description', c.description);
          put('project_id', projectId);
          put('contractor_id', contractorId);
          // Rellena las columnas legadas NOT NULL (titulo, estado, …) que aún
          // existan, para no violar la restricción y omitir la fila.
          for (const { col, val } of legacyEntriesFor(c, contractorId)) { cols.push(col); vals.push(val); }
          cols.push('extra_data'); vals.push(extra);
          const ph = vals.map((_, k) => `$${k + 1}`);
          const { rows } = await client.query(
            `INSERT INTO contracts (${cols.join(', ')}) VALUES (${ph.join(', ')}) RETURNING id`, vals
          );
          conIdByCode.set(c.code, rows[0].id);
          stats.contracts.inserted++;
        }
        await client.query('RELEASE SAVEPOINT sp');
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT sp');
        stats.contracts.skipped++;
        if (stats.errors.length < 50) stats.errors.push({ code: c.code, error: e.message });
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

module.exports = { parseContractsSheet, upsertContractsMaster, cleanKey, normalizeStatus };
