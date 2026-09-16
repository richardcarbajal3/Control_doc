CREATE TABLE IF NOT EXISTS companies (
  id SERIAL PRIMARY KEY,
  ruc VARCHAR(20) UNIQUE NOT NULL,
  razon_social VARCHAR(255) NOT NULL,
  nombre_comercial VARCHAR(255),
  tipo VARCHAR(50) NOT NULL DEFAULT 'Contratista',
  pais VARCHAR(100) DEFAULT 'Perú',
  email_contacto VARCHAR(255),
  telefono VARCHAR(50),
  estado VARCHAR(30) NOT NULL DEFAULT 'Activa',
  extra_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50) UNIQUE NOT NULL,
  name VARCHAR(255) NOT NULL,
  descripcion TEXT,
  tipo VARCHAR(50) NOT NULL DEFAULT 'Construcción',
  ubicacion VARCHAR(255),
  fecha_inicio DATE,
  fecha_fin DATE,
  estado VARCHAR(30) NOT NULL DEFAULT 'Planificación',
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  extra_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- contracts table follows CONTRACT_MODEL_V1 (English schema).
-- NOTE: on an already-provisioned database this CREATE is a no-op (IF NOT
-- EXISTS); the live columns were aligned via backend/db/migrations.
CREATE TABLE IF NOT EXISTS contracts (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50) UNIQUE NOT NULL,
  title VARCHAR(255) NOT NULL,
  type VARCHAR(50) NOT NULL DEFAULT 'Work',
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  contractor_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  mandante_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  amount NUMERIC(18,2),
  currency VARCHAR(10) NOT NULL DEFAULT 'PEN',
  start_date DATE,
  end_date DATE,
  actual_end_date DATE,
  status VARCHAR(30) NOT NULL DEFAULT 'Draft',
  description TEXT,
  extra_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Claims (Reclamaciones) — see docs/ROADMAP.md Fase 2.1 and docs/ARCHITECTURE.md.
-- A claim groups the correspondence/documents that support it.
CREATE TABLE IF NOT EXISTS claims (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50),
  title VARCHAR(255) NOT NULL,
  type VARCHAR(50) NOT NULL DEFAULT 'Otro',
  n_contrato VARCHAR(120),
  status VARCHAR(30) NOT NULL DEFAULT 'Abierto',
  description TEXT,
  extra_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50),
  title VARCHAR(255),
  version VARCHAR(20) DEFAULT '1.0',
  status VARCHAR(60),
  status_g VARCHAR(60),
  n_contrato VARCHAR(120),
  empresa VARCHAR(255),
  ruc VARCHAR(20),
  contrato VARCHAR(255),
  descripcion_contrato TEXT,
  fecha DATE,
  transmittal VARCHAR(255),
  item VARCHAR(60),
  referencia VARCHAR(255),
  documento_nro VARCHAR(255),
  rev VARCHAR(30),
  descripcion TEXT,
  tipo_doc VARCHAR(60),
  status_contratista VARCHAR(60),
  responsable VARCHAR(120),
  claim_note TEXT,
  claim_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  claim_id INTEGER REFERENCES claims(id) ON DELETE SET NULL,
  parent_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  extra_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Self-healing additive columns. These run on every boot and are no-ops once
-- applied, so an already-provisioned database (e.g. production on Neon) gains
-- the extra_data column on the next deploy WITHOUT a manual migration. Safe:
-- additive only, never drops or rewrites data.
ALTER TABLE companies  ADD COLUMN IF NOT EXISTS extra_data JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE projects   ADD COLUMN IF NOT EXISTS extra_data JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE contracts  ADD COLUMN IF NOT EXISTS extra_data JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE documents  ADD COLUMN IF NOT EXISTS extra_data JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Documents register columns (Control Doc transmittal layout). Additive and
-- idempotent so existing databases gain them on the next deploy. Legacy
-- code/title/status lose their NOT NULL so paste-loaded rows are not blocked.
ALTER TABLE documents ALTER COLUMN code   DROP NOT NULL;
ALTER TABLE documents ALTER COLUMN title  DROP NOT NULL;
ALTER TABLE documents ALTER COLUMN status DROP NOT NULL;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS status_g VARCHAR(60);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS n_contrato VARCHAR(120);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS empresa VARCHAR(255);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS ruc VARCHAR(20);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS contrato VARCHAR(255);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS descripcion_contrato TEXT;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS fecha DATE;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS transmittal VARCHAR(255);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS item VARCHAR(60);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS referencia VARCHAR(255);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS documento_nro VARCHAR(255);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS rev VARCHAR(30);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS descripcion TEXT;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS tipo_doc VARCHAR(60);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS status_contratista VARCHAR(60);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS responsable VARCHAR(120);
-- Complementary per-line note added while a document is linked to a claim.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS claim_note TEXT;
-- Complementary per-line structured fields (Campo 1/2/3…) within a claim.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS claim_data JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Claims and the links from documents: claim_id groups documents into a claim
-- (claim_documents); parent_id links a letter to the document it answers (thread).
ALTER TABLE claims    ADD COLUMN IF NOT EXISTS extra_data JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE claims    ADD COLUMN IF NOT EXISTS type VARCHAR(50) NOT NULL DEFAULT 'Otro';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS claim_id INTEGER REFERENCES claims(id) ON DELETE SET NULL;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS parent_id INTEGER REFERENCES documents(id) ON DELETE SET NULL;

-- =========================================================================
-- Authentication & access control (see docs T-12/T-13/T-15)
-- Users sign in with an email + password. The app owner (superadmin) sells
-- subscriptions: each client is an organization, and the superadmin assigns a
-- user as that organization's admin. The org admin then authorizes other
-- emails into the organization (regardless of their domain).
-- =========================================================================
CREATE TABLE IF NOT EXISTS organizations (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'active',
  plan VARCHAR(50),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(255),
  password_hash VARCHAR(255),
  role VARCHAR(30) NOT NULL DEFAULT 'member',
  organization_id INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Per-contract role assignment (loaded by an admin, often via Excel paste).
CREATE TABLE IF NOT EXISTS contract_members (
  id SERIAL PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(40) NOT NULL DEFAULT 'lector',
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (contract_id, user_id)
);

-- Corporate domains allowed to register/login (e.g. shouxin.com.pe).
CREATE TABLE IF NOT EXISTS allowed_domains (
  id SERIAL PRIMARY KEY,
  domain VARCHAR(255) NOT NULL UNIQUE,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Self-healing (idempotent) for existing databases.
ALTER TABLE users ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE SET NULL;

-- =========================================================================
-- Multi-tenant data isolation (Fase 3): every data table is scoped to an
-- organization. Added via self-healing ALTERs (organizations already exists
-- above). ON DELETE CASCADE so removing a client removes its data.
-- =========================================================================
ALTER TABLE companies  ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE projects   ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;

-- OneDrive base URL configured once per organization. The app constructs
-- per-contract deep links as: onedrive_base_url + '/' + contract_code
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS onedrive_base_url TEXT;
ALTER TABLE contracts  ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE claims     ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE documents  ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;

-- Acelera el upsert de la autosincronización, que busca documentos por
-- (organización, # transmittal, documento nro). NO es único a propósito: así no
-- falla si en datos existentes hubiera combinaciones repetidas.
CREATE INDEX IF NOT EXISTS idx_documents_sync_key
  ON documents (organization_id, transmittal, documento_nro);

-- Uniqueness becomes per-tenant: two organizations may reuse the same RUC or
-- contract/project code. NULL organization_id (legacy/owner data) stays distinct.
ALTER TABLE companies DROP CONSTRAINT IF EXISTS companies_ruc_key;
ALTER TABLE projects  DROP CONSTRAINT IF EXISTS projects_code_key;
ALTER TABLE contracts DROP CONSTRAINT IF EXISTS contracts_code_key;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'companies_org_ruc_key') THEN
    ALTER TABLE companies ADD CONSTRAINT companies_org_ruc_key UNIQUE (organization_id, ruc);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'projects_org_code_key') THEN
    ALTER TABLE projects ADD CONSTRAINT projects_org_code_key UNIQUE (organization_id, code);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_org_code_key') THEN
    ALTER TABLE contracts ADD CONSTRAINT contracts_org_code_key UNIQUE (organization_id, code);
  END IF;
END $$;

-- =========================================================================
-- Many-to-many: a document/transmittal can belong to several claims. The old
-- single documents.claim_id is kept for backward-compat but membership now
-- lives here. Existing links are backfilled (idempotent) so nothing is lost.
-- =========================================================================
CREATE TABLE IF NOT EXISTS claim_documents (
  claim_id INTEGER NOT NULL REFERENCES claims(id) ON DELETE CASCADE,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT NOW(),
  PRIMARY KEY (claim_id, document_id)
);
INSERT INTO claim_documents (claim_id, document_id, organization_id)
SELECT claim_id, id, organization_id FROM documents WHERE claim_id IS NOT NULL
ON CONFLICT DO NOTHING;

-- La PK (claim_id, document_id) no sirve para buscar por document_id solo.
-- El listado de Documentos hace ese lookup por cada fila (para saber a qué
-- claims está vinculada), así que sin este índice es un escaneo completo de
-- claim_documents por cada documento: se vuelve más lento a medida que
-- crecen ambas tablas.
CREATE INDEX IF NOT EXISTS idx_claim_documents_document_id ON claim_documents (document_id);

-- =========================================================================
-- Configuración global de la autosincronización del Excel de documentos.
-- Una sola fila (id = 1). El admin la edita desde la web app: enlace de
-- SharePoint del Excel, hoja, organización destino y si está activa. El último
-- resultado se guarda en sync_last_run para mostrarlo en la interfaz.
-- =========================================================================
CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  sync_share_url TEXT,
  sync_sheet VARCHAR(120) NOT NULL DEFAULT 'Documentos',
  sync_org_id INTEGER REFERENCES organizations(id) ON DELETE SET NULL,
  sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  sync_last_run JSONB,
  updated_at TIMESTAMP DEFAULT NOW(),
  CONSTRAINT app_settings_singleton CHECK (id = 1)
);
INSERT INTO app_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- =========================================================================
-- Autosincronización del Excel de CONTRATOS (módulo Análisis).
-- Paralelo a la sync de Documentos, pero en vez de volcar filas a una tabla,
-- guarda el .xlsx crudo descargado de SharePoint. El módulo de Análisis del
-- frontend lo procesa con su propio motor (misma llave CONTRATO+ADENDA), así
-- las cifras coinciden exactamente con la carga manual. Aditivo e idempotente.
-- =========================================================================
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS sync_contracts_share_url TEXT;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS sync_contracts_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS sync_contracts_last_run JSONB;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS sync_contracts_file BYTEA;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS sync_contracts_filename TEXT;
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS sync_contracts_synced_at TIMESTAMP;

-- =========================================================================
-- RFI fields on documents: due date, response date, and the question text.
-- Additive and idempotent.
-- =========================================================================
ALTER TABLE documents ADD COLUMN IF NOT EXISTS fecha_vencimiento DATE;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS fecha_respuesta DATE;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS pregunta TEXT;

-- =========================================================================
-- Change Orders (Órdenes de Cambio / OC).
-- Each OC tracks a scope/cost change against a contract, with its own
-- status lifecycle and supporting documents drawn from the documents table.
-- =========================================================================
CREATE TABLE IF NOT EXISTS change_orders (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50),
  n_contrato VARCHAR(120),
  title VARCHAR(255) NOT NULL,
  description TEXT,
  monto_solicitado NUMERIC(18,2),
  monto_aprobado NUMERIC(18,2),
  currency VARCHAR(10) NOT NULL DEFAULT 'USD',
  status VARCHAR(40) NOT NULL DEFAULT 'Borrador',
  organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  extra_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Many-to-many: an OC is supported by documents from the documents table.
CREATE TABLE IF NOT EXISTS change_order_documents (
  change_order_id INTEGER NOT NULL REFERENCES change_orders(id) ON DELETE CASCADE,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT NOW(),
  PRIMARY KEY (change_order_id, document_id)
);

-- =========================================================================
-- Document classification rules: two-pass classification (code first, then
-- keywords). source = 'codigo' matches against documento_nro; 'descripcion'
-- matches against the descripcion field. Lower priority number = runs first.
-- =========================================================================
CREATE TABLE IF NOT EXISTS doc_classification_rules (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  source VARCHAR(20) NOT NULL DEFAULT 'codigo',
  pattern VARCHAR(255) NOT NULL,
  familia VARCHAR(100) NOT NULL,
  priority INTEGER NOT NULL DEFAULT 10,
  created_at TIMESTAMP DEFAULT NOW()
);

-- =========================================================================
-- Módulo Análisis (pestaña 📊): persistencia propia, aislada del resto.
-- Una fila por organización. Ningún otro módulo lee estas tablas, por lo
-- que agregarlas o quitarlas no afecta a documentos, claims, OC ni usuarios.
-- =========================================================================
CREATE TABLE IF NOT EXISTS analysis_kpi_config (
  organization_id INTEGER PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  kpis JSONB NOT NULL,
  updated_at TIMESTAMP DEFAULT NOW()
);

-- Último resultado del Excel procesado en el navegador (ProcessingResult),
-- para que el dashboard sobreviva recargas y se comparta dentro de la org.
CREATE TABLE IF NOT EXISTS analysis_snapshots (
  organization_id INTEGER PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  file_name VARCHAR(255),
  data JSONB NOT NULL,
  updated_at TIMESTAMP DEFAULT NOW()
);

-- =========================================================================
-- Vinculación por NÚMERO DE CONTRATO (llave compartida entre Control Doc,
-- Contratos y Proyectos). El número se digita a mano en dos Excel distintos
-- (Documentos y Contratos), por lo que a veces difiere por espacios de más o
-- de menos, o mayúsculas. Estrategia en tres capas:
--   1) match exacto/normalizado (esta función, tolera espacios/mayúsculas)
--   2) alias confirmado por el usuario (tabla contract_aliases), permanente
--   3) lo que no matchea queda con contract_id NULL -> bandeja de reconciliación
-- El texto original (n_contrato) NUNCA se toca: solo se deriva contract_id.
-- =========================================================================

-- Normaliza un número de contrato: sin espacios (extremos o internos) y en
-- MAYÚSCULAS. IMMUTABLE para poder usarla en índices funcionales.
-- El espacio "de más" que digitan a mano en Excel muchas veces no es un
-- espacio ASCII normal sino uno "duro" (NBSP, U+00A0) o de ancho cero que
-- copian/pegan sin darse cuenta; \s de Postgres no los reconoce, así que se
-- normalizan a espacio común (o se eliminan) antes de aplicar \s+.
CREATE OR REPLACE FUNCTION normalize_contract_code(txt text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT UPPER(REGEXP_REPLACE(
    TRIM(COALESCE(
      REPLACE(REPLACE(REPLACE(txt, CHR(160), ' '), CHR(8203), ''), CHR(65279), ''),
      ''
    )),
    '\s+', '', 'g'
  ))
$$;

-- FK dura (opcional) al contrato registrado. Aditiva; conserva n_contrato como
-- valor legible. ON DELETE SET NULL: borrar un contrato no borra sus documentos,
-- solo los desvincula (reaparecen en la bandeja de reconciliación).
ALTER TABLE documents     ADD COLUMN IF NOT EXISTS contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL;
ALTER TABLE claims        ADD COLUMN IF NOT EXISTS contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL;
ALTER TABLE change_orders ADD COLUMN IF NOT EXISTS contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_documents_contract_id     ON documents (contract_id);
CREATE INDEX IF NOT EXISTS idx_claims_contract_id        ON claims (contract_id);
CREATE INDEX IF NOT EXISTS idx_change_orders_contract_id ON change_orders (contract_id);

-- Acelera el match normalizado contra contracts.code (por organización).
-- Se recrea en cada arranque (DROP + CREATE, no IF NOT EXISTS) porque es un
-- índice funcional: si normalize_contract_code() cambia de definición, un
-- índice ya construido sigue sirviendo los valores calculados con la versión
-- vieja hasta que se reconstruye.
DROP INDEX IF EXISTS idx_contracts_norm_code;
CREATE INDEX idx_contracts_norm_code
  ON contracts (organization_id, normalize_contract_code(code));

-- Equivalencias confirmadas por el usuario: "este texto = contrato X". raw_key
-- es el número tal como llega del Excel, ya normalizado, para el match directo.
-- Sobrevive a las re-sincronizaciones: aunque el Excel siga con el typo, el
-- alias vuelve a resolver el vínculo sin volver a preguntar.
CREATE TABLE IF NOT EXISTS contract_aliases (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  raw_key VARCHAR(255) NOT NULL,
  raw_sample VARCHAR(255),
  contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (organization_id, raw_key)
);
