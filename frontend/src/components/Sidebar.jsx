import { useEffect, useState } from 'react';

// Sub-páginas del módulo de Análisis (Contratos), que antes vivían en su
// propio sidebar interno (ver contratos/components/layout.tsx). Ese módulo
// usa ruteo por hash (wouter + useHashLocation), así que basta con enlaces
// nativos a `#/...` para navegar: el router del módulo escucha `hashchange`.
const ANALISIS_SUBITEMS = [
  { href: '/', label: 'Cargar Datos' },
  { href: '/executive', label: 'Reporte Ejecutivo' },
  { href: '/consolidated', label: 'Consolidado' },
  { href: '/detail', label: 'Detalle Adendas' },
  { href: '/daily-progress', label: 'Avance Diario' },
  { href: '/reportes-cd', label: 'Reportes Control Doc' },
  { href: '/kpis', label: 'Configurar KPIs' },
];

function useHashPath() {
  const [path, setPath] = useState(() => window.location.hash.replace(/^#/, '') || '/');
  useEffect(() => {
    const onHash = () => setPath(window.location.hash.replace(/^#/, '') || '/');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  return path;
}

export default function Sidebar({
  sections, groups, group, tab, onSelectTab,
  currentUser, isAdmin, isOwner, onOpenOneDrive, onOpenSync, onLogout,
  collapsed, onToggleCollapsed,
}) {
  const hashPath = useHashPath();

  return (
    <aside className={`sidebar ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <button
        className="sidebar-toggle"
        onClick={onToggleCollapsed}
        aria-label={collapsed ? 'Expandir menú' : 'Colapsar menú'}
        title={collapsed ? 'Expandir menú' : 'Colapsar menú'}
      >
        {collapsed ? '»' : '«'}
      </button>

      <div className="sidebar-brand">
        {collapsed ? 'PF' : 'ProjectFlow'}
      </div>

      <nav className="sidebar-nav">
        {groups.map((g) => (
          <div className="sidebar-group" key={g.key}>
            {!collapsed && (
              <div className="sidebar-group-label">
                <span aria-hidden="true">{g.icon}</span> {g.label}
              </div>
            )}
            {g.tabs.map((key) => (
              <div key={key} className="sidebar-item-wrap">
                <button
                  className={`sidebar-item ${tab === key ? 'sidebar-item-active' : ''}`}
                  onClick={() => onSelectTab(key)}
                  title={collapsed ? sections[key].label : undefined}
                >
                  {collapsed && <span aria-hidden="true">{g.icon}</span>}
                  {!collapsed && sections[key].label}
                </button>
                {key === 'analisis' && tab === 'analisis' && !collapsed && (
                  <div className="sidebar-subitems">
                    {ANALISIS_SUBITEMS.map((s) => (
                      <a
                        key={s.href}
                        href={`#${s.href}`}
                        className={`sidebar-subitem ${hashPath === s.href ? 'sidebar-subitem-active' : ''}`}
                      >
                        {s.label}
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
      </nav>

      <div className="sidebar-footer">
        {!collapsed && (
          <span className="user-role" title={currentUser.email}>{currentUser.role}</span>
        )}
        {isAdmin && !isOwner && (
          <button
            className="btn btn-secondary btn-small sidebar-footer-btn"
            onClick={onOpenOneDrive}
            title="Configurar integración OneDrive"
          >
            📁{!collapsed && ' OneDrive'}
          </button>
        )}
        {isAdmin && (
          <button
            className="btn btn-secondary btn-small sidebar-footer-btn"
            onClick={onOpenSync}
            title="Configurar y ejecutar la sincronización del Excel"
          >
            🔄{!collapsed && ' Sync'}
          </button>
        )}
        <button
          className="btn btn-secondary btn-small sidebar-footer-btn"
          onClick={onLogout}
          title="Cerrar sesión"
        >
          {collapsed ? '⏻' : 'Salir'}
        </button>
      </div>
    </aside>
  );
}
