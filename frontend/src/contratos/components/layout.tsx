// La navegación del módulo de Análisis vive ahora en el sidebar único del
// host (ver src/components/Sidebar.jsx), así que este layout ya no monta su
// propio sidebar ni logo — evita la duplicidad de menús y marcas.
export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <div className="container mx-auto p-4 max-w-7xl animate-in fade-in slide-in-from-bottom-4 duration-500">
        {children}
      </div>
    </div>
  );
}
