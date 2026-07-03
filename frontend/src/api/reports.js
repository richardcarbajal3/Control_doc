const BASE = `${import.meta.env.VITE_API_URL || ''}/api/reports`;

export async function getDocumentsReport() {
  const res = await fetch(`${BASE}/documents`);
  if (!res.ok) throw new Error('Error al obtener el reporte');
  return res.json();
}

// Reporte ejecutivo consolidado: por contrato, absorbe el estado de sus
// documentos, claims y órdenes de cambio (enganchados por contract_id).
export async function getExecutiveReport() {
  const res = await fetch(`${BASE}/executive`);
  if (!res.ok) throw new Error('Error al obtener el reporte ejecutivo');
  return res.json();
}
