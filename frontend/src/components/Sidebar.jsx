import {
  ChevronLeft, ChevronRight, FolderSync, RefreshCw, LogOut, Power,
} from 'lucide-react';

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
        {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
      </button>

      <div className="sidebar-brand">
        {collapsed ? 'PF' : 'ProjectFlow'}
      </div>

      <nav className="sidebar-nav">
        {groups.map((g) => {
          const GroupIcon = g.icon;
          return (
            <div className="sidebar-group" key={g.key}>
              {!collapsed && (
                <div className="sidebar-group-label">
                  {GroupIcon && <GroupIcon className="sidebar-group-icon" size={14} aria-hidden="true" />}
                  <span>{g.label}</span>
                </div>
              )}
              {g.tabs.map((key) => {
                // Cada hoja lleva su propio icono (lucide). Se muestra siempre
                // —expandido y colapsado— para poder distinguir las hojas de un
                // vistazo; si faltara, se usa el del grupo como respaldo.
                const ItemIcon = sections[key].icon || GroupIcon;
                return (
                  <div key={key} className="sidebar-item-wrap">
                    <button
                      className={`sidebar-item ${tab === key ? 'sidebar-item-active' : ''}`}
                      onClick={() => onSelectTab(key)}
                      title={collapsed ? sections[key].label : undefined}
                    >
                      {ItemIcon && (
                        <ItemIcon className="sidebar-item-icon" size={18} aria-hidden="true" />
                      )}
                      {!collapsed && <span>{sections[key].label}</span>}
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}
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
            <FolderSync size={15} aria-hidden="true" />{!collapsed && ' OneDrive'}
          </button>
        )}
        {isAdmin && (
          <button
            className="btn btn-secondary btn-small sidebar-footer-btn"
            onClick={onOpenSync}
            title="Configurar y ejecutar la sincronización del Excel"
          >
            <RefreshCw size={15} aria-hidden="true" />{!collapsed && ' Sync'}
          </button>
        )}
        <button
          className="btn btn-secondary btn-small sidebar-footer-btn"
          onClick={onLogout}
          title="Cerrar sesión"
        >
          {collapsed ? <Power size={15} aria-hidden="true" /> : <><LogOut size={15} aria-hidden="true" /> Salir</>}
        </button>
      </div>
    </aside>
  );
}
