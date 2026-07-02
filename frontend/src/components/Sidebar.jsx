export default function Sidebar({
  sections, groups, group, tab, onSelectTab,
  currentUser, isAdmin, isOwner, onOpenOneDrive, onOpenSync, onLogout,
  collapsed, onToggleCollapsed,
}) {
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
                  {/* Colapsado: se muestra el icono propio de la hoja (o el del
                      grupo como respaldo) para poder distinguirlas sin etiqueta. */}
                  {collapsed && <span aria-hidden="true">{sections[key].icon || g.icon}</span>}
                  {!collapsed && sections[key].label}
                </button>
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
