import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import {
  TrendingUp, Layers, SearchCheck, CalendarDays, Target, Building2, ScrollText,
  ClipboardList, Scale, Repeat2, BarChart3, Building, Users, Landmark,
  FolderKanban, FileText, Settings2, Link2,
  SlidersHorizontal, Tags, Compass, FileSpreadsheet, Plus, Columns3, Clock,
} from 'lucide-react';

const ContratosApp = lazy(() => import('./contratos/ContratosApp'));

import Sidebar from './components/Sidebar';
import DocumentList from './components/DocumentList';
import DocumentForm from './components/DocumentForm';
import CompanyList from './components/CompanyList';
import CompanyForm from './components/CompanyForm';
import ProjectList from './components/ProjectList';
import ProjectForm from './components/ProjectForm';
import ContractList from './components/ContractList';
import ContractForm from './components/ContractForm';
import ContractLinkPanel from './components/ContractLinkPanel';
import ClaimList from './components/ClaimList';
import ClaimForm from './components/ClaimForm';
import ClaimDetail from './components/ClaimDetail';
import ClaimDropPanel from './components/ClaimDropPanel';
import DocumentDetail from './components/DocumentDetail';
import ContractMembers from './components/ContractMembers';
import UserList from './components/UserList';
import UserForm from './components/UserForm';
import OrgList from './components/OrgList';
import OrgForm from './components/OrgForm';
import OrgSettings from './components/OrgSettings';
import SyncSettings from './components/SyncSettings';
import AssignAdminForm from './components/AssignAdminForm';
import Login from './components/Login';
import PasteGrid from './components/PasteGrid';
import PresentationReport from './components/PresentationReport';
import RFIPanel from './components/RFIPanel';
import DocJourneyList from './components/DocJourneyList';
import { isTrackedDoc } from './lib/docJourney';
import ChangeOrderList from './components/ChangeOrderList';
import ChangeOrderForm from './components/ChangeOrderForm';
import ChangeOrderDetail from './components/ChangeOrderDetail';
import ClassificationRules from './components/ClassificationRules';
import { IMPORT_CONFIGS } from './lib/importConfig';
import { useFloatingPanel } from './lib/useFloatingPanel';
import { applyClassification } from './lib/classify';
import { isRfiDoc } from './lib/isRfi';
import { startVersionWatch } from './lib/versionCheck';

import { getDocuments, createDocument, updateDocument, deleteDocument } from './api/documents';
import { getCompanies, createCompany, updateCompany, deleteCompany } from './api/companies';
import { getProjects, createProject, updateProject, deleteProject } from './api/projects';
import { getContracts, createContract, updateContract, deleteContract } from './api/contracts';
import { getClaims, createClaim, updateClaim, deleteClaim, addDocToClaim, removeDocFromClaim } from './api/claims';
import { getChangeOrders, createChangeOrder, updateChangeOrder, deleteChangeOrder, addDocToChangeOrder, removeDocFromChangeOrder } from './api/changeOrders';
import { getUsers, createUser, updateUser, deleteUser } from './api/users';
import {
  getOrganizations, createOrganization, updateOrganization, deleteOrganization, assignOrgAdmin,
} from './api/organizations';
import { getMe, logout } from './api/auth';
import { getToken } from './api/http';
import { getRules } from './api/classificationRules';

// ProjectFlow no es un ERP de pantallas aisladas: es un espacio de trabajo.
// Toda la navegación vive en un único sidebar colapsable, agrupada en tres
// secciones (Proyectos | Documentos | Otros). `SECTIONS` describe cada hoja
// (etiqueta + rol requerido) y `NAV_GROUPS` define a qué grupo pertenece y en
// qué orden aparece dentro del sidebar.
// Cada hoja lleva su propio `icon`, que es lo que se ve cuando el sidebar está
// colapsado (así se distinguen sin la etiqueta). El módulo de Análisis dejó de
// ser un tab "Dashboard" con submenú: sus vistas (Ejecutivo, Consolidado, etc.)
// ahora son hojas directas del grupo Proyectos. Cada `dash-*` monta el mismo
// <ContratosApp/> y navega por hash a su ruta (ver DASH_TABS).
const SECTIONS = {
  // Proyectos (primero el Dashboard, luego las fichas maestras)
  'dash-executive': { label: 'Reporte Ejecutivo', icon: TrendingUp },
  'dash-consolidated': { label: 'Consolidado', icon: Layers },
  'dash-detail': { label: 'Detalle Adendas', icon: SearchCheck },
  'dash-daily': { label: 'Avance Diario', icon: CalendarDays },
  'dash-kpis': { label: 'Configurar KPIs', icon: Target },
  projects: { label: 'Proyectos', icon: Building2 },
  contracts: { label: 'Contratos', icon: ScrollText },
  'contract-links': { label: 'Vínculos', role: 'admin', icon: Link2 },
  // Documentos
  documents: { label: 'Registro', icon: ClipboardList },
  claims: { label: 'Claims', icon: Scale },
  'change-orders': { label: 'Órd. Cambio', icon: Repeat2 },
  presentation: { label: 'CD_Reporte', icon: BarChart3 },
  // Otros (carga de datos de apoyo y administración)
  companies: { label: 'Empresas', icon: Building },
  users: { label: 'Usuarios', role: 'admin', icon: Users },
  organizations: { label: 'Organizaciones', role: 'owner', icon: Landmark },
};

// Rutas hash del módulo de Análisis (ContratosApp) para cada hoja `dash-*`.
const DASH_TABS = {
  'dash-executive': '/executive',
  'dash-consolidated': '/consolidated',
  'dash-detail': '/detail',
  'dash-daily': '/daily-progress',
  'dash-kpis': '/kpis',
};
const isDashTab = (key) => Object.prototype.hasOwnProperty.call(DASH_TABS, key);

const NAV_GROUPS = [
  { key: 'proyectos', label: 'Proyectos', icon: FolderKanban, tabs: ['dash-executive', 'dash-consolidated', 'dash-detail', 'dash-daily', 'dash-kpis', 'projects', 'contracts', 'contract-links'] },
  { key: 'documentos', label: 'Documentos', icon: FileText, tabs: ['documents', 'claims', 'change-orders', 'presentation'] },
  { key: 'otros', label: 'Otros', icon: Settings2, tabs: ['companies', 'users', 'organizations'] },
];

const groupKeyOfTab = (tabKey) => NAV_GROUPS.find((g) => g.tabs.includes(tabKey))?.key;

function useModule(fetchFn, deps = []) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [error, setError] = useState(null);

  const fetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try { setItems(await fetchFn(search)); }
    catch (e) { console.error(e); setError(e.message || 'Error al cargar datos'); }
    finally { setLoading(false); }
  }, [search, ...deps]);

  useEffect(() => {
    const t = setTimeout(fetch, 300);
    return () => clearTimeout(t);
  }, [fetch]);

  return { items, loading, search, setSearch, refresh: fetch, error };
}

// Vigila si se desplegó una versión nueva del frontend. Cuando la detecta,
// muestra un aviso y recarga sola — el usuario no tiene que saber cuándo
// actualizar. La recarga automática se pospone si hay un formulario/modal
// abierto (presencia de .modal-overlay), para no interrumpir ni perder datos.
function useVersionWatch() {
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => startVersionWatch(() => setUpdateReady(true)), []);

  useEffect(() => {
    if (!updateReady) return undefined;
    const id = setInterval(() => {
      if (!document.querySelector('.modal-overlay')) {
        window.location.reload();
      }
    }, 10000);
    return () => clearInterval(id);
  }, [updateReady]);

  return updateReady;
}

function UpdateBanner() {
  return (
    <div className="update-banner" role="alert">
      <span className="update-banner-text">
        🔄 Hay una versión nueva disponible.
      </span>
      <button className="btn btn-small update-banner-btn" onClick={() => window.location.reload()}>
        Actualizar ahora
      </button>
    </div>
  );
}

// Top-level: handle the session. The data hooks live in <Dashboard> so they
// only mount (and fire API calls) once the user is authenticated.
export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const updateReady = useVersionWatch();

  useEffect(() => {
    const onUnauth = () => setUser(null);
    window.addEventListener('cd-unauthorized', onUnauth);
    (async () => {
      if (getToken()) {
        try { setUser(await getMe()); } catch { /* invalid token */ }
      }
      setChecking(false);
    })();
    return () => window.removeEventListener('cd-unauthorized', onUnauth);
  }, []);

  const onLogout = () => { logout(); setUser(null); };

  let content;
  if (checking) content = <div className="loading">Cargando…</div>;
  else if (!user) content = <Login onLoggedIn={setUser} />;
  else if (user.role !== 'superadmin' && user.organization_id == null) {
    content = <NoAccess user={user} onLogout={onLogout} />;
  } else {
    content = <Dashboard currentUser={user} onLogout={onLogout} />;
  }

  return (
    <>
      {updateReady && <UpdateBanner />}
      {content}
    </>
  );
}

// Shown to a self-registered user who has not been assigned to a client yet.
function NoAccess({ user, onLogout }) {
  return (
    <div className="login-screen">
      <div className="login-card">
        <h1>ProjectFlow</h1>
        <p className="login-sub">Hola, {user.full_name || user.email}</p>
        <p>Tu cuenta fue creada pero aún <strong>no está asignada a un cliente</strong>.
          El administrador debe habilitarte el acceso. Vuelve a intentar más tarde.</p>
        <button className="btn btn-secondary btn-block" onClick={onLogout}>Salir</button>
      </div>
    </div>
  );
}

function Dashboard({ currentUser, onLogout }) {
  const isOwner = currentUser.role === 'superadmin';
  const isAdmin = isOwner || currentUser.role === 'admin';

  // Secciones visibles según el rol, agrupadas para la navegación de dos niveles.
  const canSee = useCallback((key) => {
    const r = SECTIONS[key]?.role;
    if (r === 'owner') return isOwner;
    if (r === 'admin') return isAdmin;
    return true;
  }, [isOwner, isAdmin]);
  const groups = useMemo(
    () => NAV_GROUPS
      .map((g) => ({ ...g, tabs: g.tabs.filter(canSee) }))
      .filter((g) => g.tabs.length),
    [canSee]
  );

  const initialTab = isOwner ? 'organizations' : 'documents';
  const [tab, setTab] = useState(initialTab);
  const [group, setGroup] = useState(groupKeyOfTab(initialTab));
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [editing, setEditing] = useState(null);
  const [claimDetail, setClaimDetail] = useState(null);
  const [claimMode, setClaimMode] = useState(false);
  const [claimFloat, setClaimFloat] = useState(() => {
    try { return localStorage.getItem('claimDock.float') === '1'; } catch { return false; }
  });
  const [claimMin, setClaimMin] = useState(() => {
    try { return localStorage.getItem('claimDock.min') === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('claimDock.float', claimFloat ? '1' : '0'); } catch { /* ignore */ }
  }, [claimFloat]);
  useEffect(() => {
    try { localStorage.setItem('claimDock.min', claimMin ? '1' : '0'); } catch { /* ignore */ }
  }, [claimMin]);
  const [dockMode, setDockMode] = useState('claims'); // 'claims' | 'change-orders'
  // Unified journey ("recorrido / trazabilidad") view: one row per root
  // document. RFI/RNC track by state over time; the rest track by revision.
  const [docJourney, setDocJourney] = useState(false);
  // Familias seleccionadas como subbotones dentro del Recorrido. Vacío = todas.
  const [journeyFamilias, setJourneyFamilias] = useState(() => new Set());
  const [linkBusy, setLinkBusy] = useState(false);
  // Contract filter for the Claims / Change Orders tabs: narrows each list to
  // a single contract so users only see what's related to that contract.
  const [claimsContractFilter, setClaimsContractFilter] = useState('');
  const [coContractFilter, setCoContractFilter] = useState('');
  const [docFilters, setDocFilters] = useState({});
  // Quick "recency" filter: keeps documents whose own FECHA (the date on the
  // transmittal) falls within the last N days. Combines by AND with the other
  // document filters (docFilters).
  const [docTimeFilter, setDocTimeFilter] = useState('');
  // Persisted custom order of the document filter segments (drag to reorder).
  const [filterOrder, setFilterOrder] = useState(() => {
    try {
      const raw = localStorage.getItem('docFilters.order');
      const arr = raw ? JSON.parse(raw) : null;
      return Array.isArray(arr) ? arr : null;
    } catch { return null; }
  });
  useEffect(() => {
    try {
      if (filterOrder) localStorage.setItem('docFilters.order', JSON.stringify(filterOrder));
    } catch { /* ignore */ }
  }, [filterOrder]);
  const [dragFilter, setDragFilter] = useState(null);
  const [dragOverFilter, setDragOverFilter] = useState(null);
  const [showFilters, setShowFilters] = useState(false);
  const [showFilterHelp, setShowFilterHelp] = useState(() => {
    try { return localStorage.getItem('docFilters.help') === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('docFilters.help', showFilterHelp ? '1' : '0'); } catch { /* ignore */ }
  }, [showFilterHelp]);
  const filtersRef = useRef(null);
  const filtersPanel = useFloatingPanel('docFilters', { defaultPos: { x: 24, y: 132 }, enabled: showFilters });
  const docListRef = useRef(null);

  // Close the filters popover when clicking outside of it.
  useEffect(() => {
    if (!showFilters) return undefined;
    const onDown = (e) => {
      if (filtersRef.current && !filtersRef.current.contains(e.target)) setShowFilters(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showFilters]);
  const [selectedClaimIds, setSelectedClaimIds] = useState([]);
  const [docDetail, setDocDetail] = useState(null);
  const [coDetail, setCoDetail] = useState(null);
  const [claimView, setClaimView] = useState('highlight'); // highlight | related | unrelated
  const [rolesContract, setRolesContract] = useState(null);
  const [assignAdminOrg, setAssignAdminOrg] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [showOrgSettings, setShowOrgSettings] = useState(false);
  const [showSyncSettings, setShowSyncSettings] = useState(false);
  const [onedriveBaseUrl, setOnedriveBaseUrl] = useState(currentUser.onedrive_base_url || null);
  const [classificationRules, setClassificationRules] = useState([]);
  const [showClassification, setShowClassification] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      const saved = localStorage.getItem('sidebar.collapsed');
      if (saved != null) return saved === '1';
    } catch { /* ignore */ }
    return typeof window !== 'undefined' && window.innerWidth < 900;
  });
  useEffect(() => {
    try { localStorage.setItem('sidebar.collapsed', sidebarCollapsed ? '1' : '0'); } catch { /* ignore */ }
  }, [sidebarCollapsed]);

  useEffect(() => {
    getRules().then(setClassificationRules).catch(() => {});
  }, []);

  const docs = useModule(getDocuments);
  const claims = useModule(getClaims);
  const changeOrders = useModule(getChangeOrders);
  const companies = useModule(getCompanies);
  const projects = useModule(getProjects);
  const contracts = useModule(getContracts);
  const users = useModule(getUsers);
  const orgs = useModule(isOwner ? getOrganizations : async () => []);

  // Vuelve la vista a su estado neutro al cambiar de sección: cierra formularios,
  // paneles, filtros y modos, para que cada herramienta abra limpia.
  const resetViews = () => {
    setShowForm(false); setShowImport(false); setEditing(null);
    setClaimDetail(null); setDocDetail(null); setClaimMode(false);
    setSelectedClaimIds([]); setClaimView('highlight'); setDocFilters({});
    setDocTimeFilter('');
    setShowFilters(false); setDocJourney(false); setJourneyFamilias(new Set());
    setRolesContract(null); setAssignAdminOrg(null);
  };
  const selectTab = (key) => {
    // Las hojas del Dashboard comparten un mismo <ContratosApp/>; para cambiar
    // de vista basta con navegar por hash a su ruta (el módulo escucha hashchange).
    if (isDashTab(key)) {
      const route = DASH_TABS[key];
      if (window.location.hash.replace(/^#/, '') !== route) window.location.hash = route;
    }
    setTab(key); setGroup(groupKeyOfTab(key)); resetViews();
  };

  const openCreate = () => { setDeleteError(''); setEditing(null); setShowForm(true); };
  const openEdit = (item) => { setDeleteError(''); setEditing(item); setShowForm(true); };
  const closeForm = () => { setShowForm(false); setEditing(null); };

  const handleSaveDoc = async (data) => {
    if (editing) await updateDocument(editing.id, data);
    else await createDocument(data);
    closeForm(); docs.refresh();
  };
  const handleDeleteDoc = async (doc) => {
    const label = doc.documento_nro || doc.descripcion || doc.n_contrato || `#${doc.id}`;
    if (window.confirm(`¿Eliminar el documento "${label}"?`)) {
      try { await deleteDocument(doc.id); docs.refresh(); setDeleteError(''); }
      catch (err) { setDeleteError(err.message); }
    }
  };

  const handleSaveCompany = async (data) => {
    if (editing) await updateCompany(editing.id, data);
    else await createCompany(data);
    closeForm(); companies.refresh();
  };
  const handleDeleteCompany = async (c) => {
    if (window.confirm(`¿Eliminar la empresa "${c.razon_social}"?`)) {
      try { await deleteCompany(c.id); companies.refresh(); setDeleteError(''); }
      catch (err) { setDeleteError(err.message); }
    }
  };

  const handleSaveProject = async (data) => {
    if (editing) await updateProject(editing.id, data);
    else await createProject(data);
    closeForm(); projects.refresh();
  };
  const handleDeleteProject = async (p) => {
    if (window.confirm(`¿Eliminar el proyecto "${p.name}"?`)) {
      try { await deleteProject(p.id); projects.refresh(); setDeleteError(''); }
      catch (err) { setDeleteError(err.message); }
    }
  };

  const handleSaveContract = async (data) => {
    if (editing) await updateContract(editing.id, data);
    else await createContract(data);
    closeForm(); contracts.refresh();
  };
  const handleDeleteContract = async (c) => {
    if (window.confirm(`¿Eliminar el contrato "${c.title}"?`)) {
      try { await deleteContract(c.id); contracts.refresh(); setDeleteError(''); }
      catch (err) { setDeleteError(err.message); }
    }
  };

  const linkDocToClaim = async (docId, claimId) => {
    setLinkBusy(true);
    try { await addDocToClaim(claimId, docId); docs.refresh(); claims.refresh(); }
    catch (err) { setDeleteError(err.message); }
    finally { setLinkBusy(false); }
  };
  const unlinkDoc = async (docId, claimId) => {
    setLinkBusy(true);
    try { await removeDocFromClaim(claimId, docId); docs.refresh(); claims.refresh(); }
    catch (err) { setDeleteError(err.message); }
    finally { setLinkBusy(false); }
  };

  const linkDocToChangeOrder = async (docId, coId) => {
    setLinkBusy(true);
    try { await addDocToChangeOrder(coId, docId); docs.refresh(); changeOrders.refresh(); }
    catch (err) { setDeleteError(err.message); }
    finally { setLinkBusy(false); }
  };
  const unlinkDocFromChangeOrder = async (docId, coId) => {
    setLinkBusy(true);
    try { await removeDocFromChangeOrder(coId, docId); docs.refresh(); changeOrders.refresh(); }
    catch (err) { setDeleteError(err.message); }
    finally { setLinkBusy(false); }
  };

  const handleSaveClaim = async (data) => {
    if (editing) await updateClaim(editing.id, data);
    else await createClaim(data);
    closeForm(); claims.refresh();
  };
  const handleDeleteClaim = async (c) => {
    if (window.confirm(`¿Eliminar el claim "${c.title}"?`)) {
      try { await deleteClaim(c.id); claims.refresh(); setDeleteError(''); }
      catch (err) { setDeleteError(err.message); }
    }
  };

  const handleSaveChangeOrder = async (data) => {
    if (editing) await updateChangeOrder(editing.id, data);
    else await createChangeOrder(data);
    closeForm(); changeOrders.refresh();
  };
  const handleDeleteChangeOrder = async (co) => {
    if (window.confirm(`¿Eliminar la orden de cambio "${co.title}"?`)) {
      try { await deleteChangeOrder(co.id); changeOrders.refresh(); setDeleteError(''); }
      catch (err) { setDeleteError(err.message); }
    }
  };

  // Contextual row-click: RFI → RFIPanel, else → DocumentDetail
  const handleDocRowClick = (doc) => {
    if (isRfiDoc(doc)) setDocDetail({ ...doc, _panel: 'rfi' });
    else setDocDetail(doc);
  };

  const handleSaveUser = async (data) => {
    if (editing) await updateUser(editing.id, data);
    else await createUser(data);
    closeForm(); users.refresh();
  };
  const handleDeleteUser = async (u) => {
    if (window.confirm(`¿Eliminar al usuario "${u.email}"?`)) {
      try { await deleteUser(u.id); users.refresh(); setDeleteError(''); }
      catch (err) { setDeleteError(err.message); }
    }
  };

  const handleSaveOrg = async (data) => {
    if (editing) await updateOrganization(editing.id, data);
    else await createOrganization(data);
    closeForm(); orgs.refresh();
  };
  const handleDeleteOrg = async (o) => {
    if (window.confirm(`¿Eliminar el cliente "${o.name}"? (sus usuarios quedan sin organización)`)) {
      try { await deleteOrganization(o.id); orgs.refresh(); setDeleteError(''); }
      catch (err) { setDeleteError(err.message); }
    }
  };
  const handleAssignAdmin = async (data) => {
    await assignOrgAdmin(assignAdminOrg.id, data);
    setAssignAdminOrg(null); orgs.refresh();
  };

  const tabConfig = {
    documents: { label: 'Documento', searchPlaceholder: 'Buscar documento (nro, descripción, contrato)...' },
    claims: { label: 'Claim', searchPlaceholder: 'Buscar claim (código, título, contrato)...' },
    'change-orders': { label: 'Orden de Cambio', searchPlaceholder: 'Buscar por código, título o contrato...' },
    companies: { label: 'Empresa', searchPlaceholder: 'Buscar por RUC o razón social...' },
    projects: { label: 'Proyecto', searchPlaceholder: 'Buscar por código o nombre...' },
    contracts: { label: 'Contrato', searchPlaceholder: 'Buscar por código o título...' },
    users: { label: 'Usuario', searchPlaceholder: 'Usuarios…' },
    organizations: { label: 'Cliente', searchPlaceholder: 'Clientes…' },
  };

  const activeModule = { documents: docs, claims, 'change-orders': changeOrders, companies, projects, contracts, users, organizations: orgs }[tab];
  const cfg = tabConfig[tab];
  const importConfig = IMPORT_CONFIGS[tab];

  const handleImported = () => { activeModule?.refresh(); };

  // Documents with virtual `familia` field derived from classification rules.
  const docsWithFamilia = useMemo(
    () => applyClassification(docs.items, classificationRules),
    [docs.items, classificationRules]
  );

  // Quick filters for the Documents tab. Each is a dropdown built from the
  // distinct values present, so the user can narrow the register fast.
  const DOC_FILTER_FIELDS = [
    { key: 'familia', label: 'FAMILIA' },
    { key: 'n_contrato', label: 'Contrato' },
    { key: 'status', label: 'STATUS' },
    { key: 'status_g', label: 'STATUS G' },
    { key: 'empresa', label: 'EMPRESA' },
    { key: 'transmittal', label: '# TRANSMITTAL' },
    { key: 'responsable', label: 'RESPONSABLE' },
  ];
  // Quick "recency" filter options: how far back to look, in días naturales,
  // usando la FECHA propia del documento (la que trae el transmittal) — no
  // fechas internas de sincronización/registro.
  const DOC_TIME_FILTER_OPTIONS = [
    { value: '', label: 'Todo' },
    { value: '1', label: 'Últimas 24 horas' },
    { value: '2', label: 'Últimos 2 días' },
    { value: '3', label: 'Últimos 3 días' },
  ];
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const dayIndexUTC = (ms) => Math.floor(ms / MS_PER_DAY);
  const withinDocTimeFilter = (d) => {
    if (!docTimeFilter) return true;
    if (!d.fecha) return false;
    const ts = new Date(d.fecha).getTime();
    if (Number.isNaN(ts)) return false;
    const daysAgo = dayIndexUTC(Date.now()) - dayIndexUTC(ts);
    return daysAgo < Number(docTimeFilter);
  };

  // Filter fields laid out in the user's saved order. Unknown/new fields are
  // appended so the list stays complete even after the field set changes.
  const orderedFilterFields = useMemo(() => {
    if (!filterOrder) return DOC_FILTER_FIELDS;
    const byKey = new Map(DOC_FILTER_FIELDS.map((f) => [f.key, f]));
    const ordered = filterOrder.map((k) => byKey.get(k)).filter(Boolean);
    for (const f of DOC_FILTER_FIELDS) {
      if (!ordered.includes(f)) ordered.push(f);
    }
    return ordered;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterOrder]);
  // Move a filter segment to where another one sits (drag-and-drop reorder).
  const moveFilter = (fromKey, toKey) => {
    if (!fromKey || fromKey === toKey) return;
    const base = orderedFilterFields.map((f) => f.key);
    const from = base.indexOf(fromKey);
    const to = base.indexOf(toKey);
    if (from === -1 || to === -1) return;
    const next = [...base];
    next.splice(from, 1);
    next.splice(to, 0, fromKey);
    setFilterOrder(next);
  };
  // Cascading filter options (Excel-slicer style): each field shows only the
  // values that remain possible given the OTHER active filters.
  const docFilterOptions = useMemo(() => {
    const activeEntries = Object.entries(docFilters).filter(([, v]) => Array.isArray(v) && v.length);
    const opts = {};
    for (const f of DOC_FILTER_FIELDS) {
      // For field f, apply all active filters EXCEPT the one for f itself.
      const otherFilters = activeEntries.filter(([k]) => k !== f.key);
      const base = (otherFilters.length ? docsWithFamilia.filter((d) =>
            otherFilters.every(([k, vals]) => {
              const dv = String(d[k] ?? '').toUpperCase();
              return vals.some((v) => String(v).toUpperCase() === dv);
            })
          )
        : docsWithFamilia).filter(withinDocTimeFilter);
      opts[f.key] = [...new Set(base.map((d) => d[f.key]).filter((v) => v != null && v !== ''))]
        .sort((a, b) => String(a).localeCompare(String(b), 'es'));
    }
    return opts;
  }, [docsWithFamilia, docFilters, docTimeFilter]);
  // docFilters maps field -> array of selected values (multi-select). A field
  // with selections keeps docs whose value is any of them; fields combine (AND).
  // docTimeFilter narrows further by recency, combined by AND like every other filter.
  const visibleDocs = useMemo(() => {
    const active = Object.entries(docFilters).filter(([, v]) => Array.isArray(v) && v.length);
    let docs = active.length
      ? docsWithFamilia.filter((d) => active.every(([k, vals]) => {
          const dv = String(d[k] ?? '').toUpperCase();
          return vals.some((v) => String(v).toUpperCase() === dv);
        }))
      : docsWithFamilia;
    return docs.filter(withinDocTimeFilter);
  }, [docsWithFamilia, docFilters, docTimeFilter]);
  const anyDocFilter = Object.values(docFilters).some((v) => Array.isArray(v) && v.length) || !!docTimeFilter;
  const activeFilterCount = Object.values(docFilters).filter((v) => Array.isArray(v) && v.length).length + (docTimeFilter ? 1 : 0);

  // Familias que EXISTEN entre los documentos con seguimiento del recorrido.
  // Alimentan los subbotones que aparecen al activar 🧭 Recorrido.
  const journeyFamiliaOptions = useMemo(
    () => [...new Set(
      visibleDocs.filter(isTrackedDoc).map((d) => d.familia).filter((v) => v != null && v !== '')
    )].sort((a, b) => String(a).localeCompare(String(b), 'es')),
    [visibleDocs]
  );
  // Documentos del recorrido acotados por las familias elegidas en los
  // subbotones. Sin selección = todas las familias.
  const journeyDocs = useMemo(
    () => (journeyFamilias.size === 0
      ? visibleDocs
      : visibleDocs.filter((d) => journeyFamilias.has(d.familia))),
    [visibleDocs, journeyFamilias]
  );
  const toggleJourneyFamilia = (fam) =>
    setJourneyFamilias((prev) => {
      const next = new Set(prev);
      next.has(fam) ? next.delete(fam) : next.add(fam);
      return next;
    });
  // Si cambia el conjunto de familias disponibles, descarta selecciones que ya
  // no existen para que ningún subbotón quede "activo" sin datos detrás.
  useEffect(() => {
    setJourneyFamilias((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(journeyFamiliaOptions);
      const next = new Set([...prev].filter((f) => valid.has(f)));
      return next.size === prev.size ? prev : next;
    });
  }, [journeyFamiliaOptions]);

  // Contract-group fields: n_contrato, empresa, contrato, descripcion_contrato are
  // all related to the same contract record. If ANY of them is filtered to a single
  // value the entire group is redundant in the table — hide all and show in the band.
  const CONTRACT_HEADER_KEYS = ['n_contrato', 'ruc', 'empresa', 'contrato', 'descripcion_contrato'];
  const hiddenDocKeys = useMemo(() => {
    const groupFiltered = CONTRACT_HEADER_KEYS.some((k) => {
      const sel = docFilters[k];
      return Array.isArray(sel) && sel.length === 1;
    });
    return groupFiltered ? CONTRACT_HEADER_KEYS : [];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docFilters]);

  // When the documents are filtered by contract, the claims panel follows suit:
  // only claims belonging to the selected contract(s) remain visible.
  const visibleClaims = useMemo(() => {
    const contracts = docFilters.n_contrato;
    if (!Array.isArray(contracts) || !contracts.length) return claims.items;
    return claims.items.filter((c) => contracts.includes(String(c.n_contrato ?? '')));
  }, [claims.items, docFilters.n_contrato]);

  // Claims / Change Orders tabs: contract dropdown filter, so the user can
  // narrow either list to only what belongs to one selected contract.
  const filteredClaims = useMemo(() => {
    if (!claimsContractFilter) return claims.items;
    return claims.items.filter((c) => String(c.contract_id ?? '') === String(claimsContractFilter));
  }, [claims.items, claimsContractFilter]);
  const filteredChangeOrders = useMemo(() => {
    if (!coContractFilter) return changeOrders.items;
    return changeOrders.items.filter((co) => String(co.contract_id ?? '') === String(coContractFilter));
  }, [changeOrders.items, coContractFilter]);

  // Claim-mode view: count related/unrelated among the currently visible docs,
  // and pick which subset the table shows depending on the chosen mode.
  const hasClaim = (d) => Array.isArray(d.claim_ids) && d.claim_ids.length > 0;
  const inSelected = (d) => Array.isArray(d.claim_ids) && d.claim_ids.some((id) => selectedClaimIds.includes(id));
  const relatedCount = useMemo(() => visibleDocs.filter(hasClaim).length, [visibleDocs]);
  const unrelatedCount = visibleDocs.length - relatedCount;
  const claimViewDocs = useMemo(() => {
    if (claimView === 'unrelated') return visibleDocs.filter((d) => !hasClaim(d));
    if (claimView === 'related') {
      const rel = visibleDocs.filter(hasClaim);
      // Selecting one or more claims focuses the view on just those claims (union).
      return selectedClaimIds.length ? rel.filter(inSelected) : rel;
    }
    return visibleDocs;
  }, [visibleDocs, claimView, selectedClaimIds]);

  // Create a claim inline from the side panel (no need to leave Documents).
  const handleCreateClaimInline = async (data) => {
    const created = await createClaim(data);
    claims.refresh();
    return created;
  };

  return (
    <div className={`app ${tab === 'documents' && claimMode ? 'claim-active' : ''} ${claimMode && claimFloat ? 'claim-floating' : ''} ${claimMode && claimMin ? 'claim-min' : ''}`}>
      <Sidebar
        sections={SECTIONS}
        groups={groups}
        group={group}
        tab={tab}
        onSelectTab={selectTab}
        currentUser={currentUser}
        isAdmin={isAdmin}
        isOwner={isOwner}
        onOpenOneDrive={() => setShowOrgSettings(true)}
        onOpenSync={() => setShowSyncSettings(true)}
        onLogout={onLogout}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((v) => !v)}
      />

      <main className={`main${tab === 'documents' ? ' main-full' : ''}${isDashTab(tab) ? ' main-analisis' : ''}`}>
        {tab === 'presentation' ? (
          <PresentationReport />
        ) : tab === 'contract-links' ? (
          <ContractLinkPanel />
        ) : isDashTab(tab) ? (
          <Suspense fallback={<div style={{padding:'2rem',textAlign:'center'}}>Cargando módulo de análisis...</div>}>
            <ContratosApp />
          </Suspense>
        ) : (
          <>
            <div className="toolbar-sticky">
            <div className="toolbar">
              <input
                type="text"
                className="search-input"
                placeholder={cfg.searchPlaceholder}
                value={activeModule.search}
                onChange={(e) => activeModule.setSearch(e.target.value)}
              />
              {(tab === 'claims' || tab === 'change-orders') && (
                <select
                  className="search-input contract-filter-select"
                  value={tab === 'claims' ? claimsContractFilter : coContractFilter}
                  onChange={(e) => (tab === 'claims' ? setClaimsContractFilter : setCoContractFilter)(e.target.value)}
                  title="Filtrar por contrato"
                >
                  <option value="">Todos los contratos</option>
                  {contracts.items.map((c) => (
                    <option key={c.id} value={c.id}>{c.code} — {c.title}</option>
                  ))}
                </select>
              )}
              {tab === 'documents' && (
                <div className="filters-dropdown" ref={filtersRef}>
                  <button
                    className={`btn btn-icon ${anyDocFilter ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setShowFilters((v) => !v)}
                    title={`Filtros${activeFilterCount ? ` (${activeFilterCount})` : ''}`}
                  >
                    <SlidersHorizontal size={16} aria-hidden="true" />
                    {activeFilterCount > 0 && <span className="btn-icon-badge">{activeFilterCount}</span>}
                  </button>
                  {showFilters && (
                    <div
                      className="filters-popover filters-popover--float"
                      ref={filtersPanel.panelRef}
                      style={filtersPanel.style}
                    >
                      <div className="filters-popover-bar" onPointerDown={filtersPanel.onDragStart}>
                        <span className="filters-popover-title">
                          <span className="claim-dock-grip" aria-hidden="true">⠿</span>
                          Filtros{activeFilterCount ? ` (${activeFilterCount})` : ''}
                        </span>
                        <span className="filters-popover-ctls">
                          {anyDocFilter && (
                            <button className="chip" onClick={() => { setDocFilters({}); setDocTimeFilter(''); }}>Limpiar</button>
                          )}
                          <button
                            className={`dock-ctl ${showFilterHelp ? 'dock-ctl-on' : ''}`}
                            title={showFilterHelp ? 'Ocultar ayuda' : 'Mostrar ayuda'}
                            onClick={() => setShowFilterHelp((v) => !v)}
                          >
                            ?
                          </button>
                          <button className="dock-ctl" title="Cerrar" onClick={() => setShowFilters(false)}>✕</button>
                        </span>
                      </div>
                      <div className="filters-popover-body">
                        {showFilterHelp && (
                          <div className="doc-filters-hint">Ctrl+clic para elegir varios o quitar · arrastra ⠿ para reordenar los filtros</div>
                        )}
                        <label className="report-filter doc-time-filter">
                          <span className="report-filter-head">
                            <Clock size={14} aria-hidden="true" />
                            <span className="filter-label-text">RECIENTES</span>
                          </span>
                          <select
                            value={docTimeFilter}
                            onChange={(e) => setDocTimeFilter(e.target.value)}
                          >
                            {DOC_TIME_FILTER_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>{o.label}</option>
                            ))}
                          </select>
                        </label>
                        <div className="report-filters doc-filters">
                          {orderedFilterFields.map((f) => (
                            <label
                              key={f.key}
                              className={`report-filter ${dragOverFilter === f.key && dragFilter !== f.key ? 'filter-drop-over' : ''} ${dragFilter === f.key ? 'filter-dragging' : ''}`}
                              onDragOver={(e) => { if (dragFilter) { e.preventDefault(); setDragOverFilter(f.key); } }}
                              onDragLeave={() => setDragOverFilter((k) => (k === f.key ? null : k))}
                              onDrop={(e) => {
                                e.preventDefault();
                                moveFilter(e.dataTransfer.getData('text/filter') || dragFilter, f.key);
                                setDragFilter(null);
                                setDragOverFilter(null);
                              }}
                            >
                              <span className="report-filter-head">
                                <span
                                  className="filter-grip"
                                  draggable
                                  title="Arrastra para reordenar"
                                  onDragStart={(e) => {
                                    e.dataTransfer.setData('text/filter', f.key);
                                    e.dataTransfer.effectAllowed = 'move';
                                    setDragFilter(f.key);
                                  }}
                                  onDragEnd={() => { setDragFilter(null); setDragOverFilter(null); }}
                                >⠿</span>
                                <span className="filter-label-text">{f.label} {docFilters[f.key]?.length ? `(${docFilters[f.key].length})` : ''}</span>
                              </span>
                              <select
                                multiple
                                size={5}
                                value={docFilters[f.key] || []}
                                onChange={(e) =>
                                  setDocFilters((s) => ({ ...s, [f.key]: Array.from(e.target.selectedOptions, (o) => o.value) }))
                                }
                              >
                                {docFilterOptions[f.key].map((v) => <option key={v} value={v}>{v}</option>)}
                              </select>
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {tab === 'documents' && (
                <button
                  className={`btn btn-icon ${docJourney ? 'btn-primary' : 'btn-secondary'}`}
                  title="Recorrido / trazabilidad: agrupa por documento raíz. RFI/RNC siguen el estado en el tiempo; los demás siguen la revisión (manda la mayor: A<B<…<0<1<…). Excluye documentos informativos."
                  onClick={() => setDocJourney((v) => !v)}
                >
                  <Compass size={16} aria-hidden="true" />
                </button>
              )}
              {tab === 'documents' && (
                <button
                  className={`btn btn-icon ${claimMode ? 'btn-primary' : 'btn-secondary'}`}
                  title={claimMode ? 'Salir del modo de vinculación a Claims' : 'Vincular documentos a Claims'}
                  onClick={() => { setClaimMode((v) => !v); setSelectedClaimIds([]); setClaimView('highlight'); }}
                >
                  <Link2 size={16} aria-hidden="true" />
                </button>
              )}
              {importConfig && (
                <button className="btn btn-icon btn-secondary" onClick={() => setShowImport(true)} title="Pegar filas desde Excel">
                  <FileSpreadsheet size={16} aria-hidden="true" />
                </button>
              )}
              {tab === 'documents' && !docJourney && (
                <button
                  type="button"
                  className="btn btn-icon btn-secondary"
                  onClick={() => docListRef.current?.resetAll()}
                  title="Restablecer el ancho de todas las columnas a su valor por defecto"
                >
                  <Columns3 size={16} aria-hidden="true" />
                </button>
              )}
              {tab === 'documents' && isAdmin && (
                <button
                  className="btn btn-icon btn-secondary"
                  onClick={() => setShowClassification(true)}
                  title="Reglas de clasificación de documentos por familia"
                >
                  <Tags size={16} aria-hidden="true" />
                </button>
              )}
              <button className="btn btn-icon btn-primary" onClick={openCreate} title={`Nuevo ${cfg.label}`}>
                <Plus size={16} aria-hidden="true" />
              </button>
            </div>
            </div>

            {deleteError && (
              <div className="alert-error">
                {deleteError}
                <button className="alert-close" onClick={() => setDeleteError('')}>✕</button>
              </div>
            )}

            {activeModule.error && (
              <div className="alert-error">
                Error al cargar datos: {activeModule.error}
                <button className="btn btn-small" style={{marginLeft:'1rem'}} onClick={activeModule.refresh}>Reintentar</button>
              </div>
            )}

            {activeModule.loading ? (
              <div className="loading">Cargando...</div>
            ) : (
              <>
                {tab === 'documents' && docJourney && (
                  <>
                    {journeyFamiliaOptions.length > 0 && (
                      <div className="journey-familias" role="group" aria-label="Filtrar recorrido por familia">
                        <button
                          className={`btn btn-small ${journeyFamilias.size === 0 ? 'btn-primary' : 'btn-secondary'}`}
                          title="Mostrar todas las familias"
                          onClick={() => setJourneyFamilias(new Set())}
                        >
                          Todas
                        </button>
                        {journeyFamiliaOptions.map((fam) => (
                          <button
                            key={fam}
                            className={`btn btn-small ${journeyFamilias.has(fam) ? 'btn-primary' : 'btn-secondary'}`}
                            title={`Familia: ${fam}`}
                            onClick={() => toggleJourneyFamilia(fam)}
                          >
                            {fam}
                          </button>
                        ))}
                      </div>
                    )}
                    <DocJourneyList documents={journeyDocs} onRowClick={handleDocRowClick} onedriveBaseUrl={onedriveBaseUrl} />
                  </>
                )}
                {tab === 'documents' && !docJourney && (
                  claimMode ? (
                    <div className="docs-claim-split">
                      <div className="docs-claim-main">
                        <DocumentList
                          ref={docListRef}
                          documents={claimViewDocs}
                          onEdit={openEdit}
                          onDelete={handleDeleteDoc}
                          draggable
                          highlightClaimIds={claimView === 'highlight' ? selectedClaimIds : []}
                          onRowClick={handleDocRowClick}
                          onedriveBaseUrl={onedriveBaseUrl}
                          hiddenKeys={hiddenDocKeys}
                        />
                      </div>
                      <ClaimDropPanel
                        documents={visibleDocs}
                        claims={visibleClaims}
                        changeOrders={changeOrders.items}
                        dockMode={dockMode}
                        onDockMode={setDockMode}
                        onAssign={dockMode === 'claims' ? linkDocToClaim : linkDocToChangeOrder}
                        onUnassign={dockMode === 'claims' ? unlinkDoc : unlinkDocFromChangeOrder}
                        onCreateClaim={dockMode === 'claims' ? handleCreateClaimInline : null}
                        onCreateChangeOrder={dockMode === 'change-orders' ? async (data) => { await createChangeOrder(data); changeOrders.refresh(); } : null}
                        defaultContract={docFilters.n_contrato?.length === 1 ? docFilters.n_contrato[0] : ''}
                        selectedClaimIds={selectedClaimIds}
                        onSelectClaim={(id) => setSelectedClaimIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))}
                        viewMode={claimView}
                        onViewMode={setClaimView}
                        relatedCount={relatedCount}
                        unrelatedCount={unrelatedCount}
                        busy={linkBusy}
                        floating={claimFloat}
                        onToggleFloat={() => setClaimFloat((v) => !v)}
                        minimized={claimMin}
                        onToggleMinimize={() => setClaimMin((v) => !v)}
                        onOpenDetail={(c) => dockMode === 'claims' ? setClaimDetail(c) : setCoDetail(c)}
                      />
                    </div>
                  ) : (
                    <DocumentList ref={docListRef} documents={visibleDocs} onEdit={openEdit} onDelete={handleDeleteDoc} onRowClick={handleDocRowClick} onedriveBaseUrl={onedriveBaseUrl} hiddenKeys={hiddenDocKeys} />
                  )
                )}
                {tab === 'claims' && (
                  <ClaimList
                    claims={filteredClaims}
                    onEdit={openEdit}
                    onDelete={handleDeleteClaim}
                    onOpen={(c) => setClaimDetail(c)}
                  />
                )}
                {tab === 'change-orders' && (
                  <ChangeOrderList
                    changeOrders={filteredChangeOrders}
                    onEdit={openEdit}
                    onDelete={handleDeleteChangeOrder}
                    onOpen={(co) => setCoDetail(co)}
                  />
                )}
                {tab === 'companies' && (
                  <CompanyList companies={companies.items} onEdit={openEdit} onDelete={handleDeleteCompany} />
                )}
                {tab === 'projects' && (
                  <ProjectList projects={projects.items} onEdit={openEdit} onDelete={handleDeleteProject} />
                )}
                {tab === 'contracts' && (
                  <ContractList
                    contracts={contracts.items}
                    onEdit={openEdit}
                    onDelete={handleDeleteContract}
                    onManageRoles={isAdmin ? setRolesContract : undefined}
                    onedriveBaseUrl={onedriveBaseUrl}
                  />
                )}
                {tab === 'users' && (
                  <UserList
                    users={users.items}
                    currentUser={currentUser}
                    onEdit={openEdit}
                    onDelete={handleDeleteUser}
                  />
                )}
                {tab === 'organizations' && (
                  <OrgList
                    organizations={orgs.items}
                    onEdit={openEdit}
                    onDelete={handleDeleteOrg}
                    onAssignAdmin={setAssignAdminOrg}
                  />
                )}
              </>
            )}
          </>
        )}
      </main>

      {showForm && tab === 'documents' && (
        <DocumentForm
          document={editing}
          claims={claims.items}
          documents={docs.items}
          onSave={handleSaveDoc}
          onCancel={closeForm}
        />
      )}
      {showForm && tab === 'claims' && (
        <ClaimForm claim={editing} onSave={handleSaveClaim} onCancel={closeForm} />
      )}
      {showForm && tab === 'change-orders' && (
        <ChangeOrderForm co={editing} onSave={handleSaveChangeOrder} onCancel={closeForm} />
      )}
      {showForm && tab === 'users' && (
        <UserForm
          user={editing}
          isSuperadmin={currentUser.role === 'superadmin'}
          onSave={handleSaveUser}
          onCancel={closeForm}
        />
      )}
      {showForm && tab === 'organizations' && (
        <OrgForm org={editing} onSave={handleSaveOrg} onCancel={closeForm} />
      )}
      {assignAdminOrg && (
        <AssignAdminForm org={assignAdminOrg} onSave={handleAssignAdmin} onCancel={() => setAssignAdminOrg(null)} />
      )}
      {showForm && tab === 'companies' && (
        <CompanyForm company={editing} onSave={handleSaveCompany} onCancel={closeForm} />
      )}
      {showForm && tab === 'projects' && (
        <ProjectForm
          project={editing}
          companies={companies.items}
          onSave={handleSaveProject}
          onCancel={closeForm}
        />
      )}
      {showForm && tab === 'contracts' && (
        <ContractForm
          contract={editing}
          projects={projects.items}
          companies={companies.items}
          onSave={handleSaveContract}
          onCancel={closeForm}
        />
      )}

      {showImport && importConfig && (
        <PasteGrid
          resource={tab}
          config={importConfig}
          onClose={() => setShowImport(false)}
          onDone={handleImported}
        />
      )}

      {claimDetail && (
        <ClaimDetail
          claim={claimDetail}
          allDocuments={docs.items}
          onClose={() => setClaimDetail(null)}
          onChanged={() => { claims.refresh(); docs.refresh(); }}
          floating={claimMode}
        />
      )}

      {docDetail && docDetail._panel === 'rfi' ? (
        <RFIPanel
          doc={docDetail}
          allDocuments={docs.items}
          onClose={() => setDocDetail(null)}
          onChanged={() => { docs.refresh(); claims.refresh(); }}
        />
      ) : docDetail ? (
        <DocumentDetail
          doc={docDetail}
          allDocuments={docs.items}
          claims={claims.items}
          onClose={() => setDocDetail(null)}
          onedriveBaseUrl={onedriveBaseUrl}
        />
      ) : null}

      {coDetail && (
        <ChangeOrderDetail
          co={coDetail}
          allDocuments={docs.items}
          onClose={() => setCoDetail(null)}
          onChanged={() => changeOrders.refresh()}
        />
      )}

      {rolesContract && (
        <ContractMembers contract={rolesContract} onClose={() => setRolesContract(null)} />
      )}

      {showOrgSettings && (
        <OrgSettings
          currentValue={onedriveBaseUrl}
          onSaved={(url) => { setOnedriveBaseUrl(url); setShowOrgSettings(false); }}
          onCancel={() => setShowOrgSettings(false)}
        />
      )}
      {showSyncSettings && (
        <SyncSettings isOwner={isOwner} onClose={() => setShowSyncSettings(false)} />
      )}
      {showClassification && (
        <ClassificationRules
          onClose={() => setShowClassification(false)}
          onChange={() => getRules().then(setClassificationRules).catch(() => {})}
        />
      )}
    </div>
  );
}
