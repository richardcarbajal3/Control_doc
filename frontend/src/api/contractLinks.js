// Reconciliación por número de contrato: números del registro (documentos /
// claims / OC) que no matchean con ningún contrato, y los alias confirmados
// que fijan la equivalencia de forma permanente.
const BASE = `${import.meta.env.VITE_API_URL || ''}/api/contracts`;

export const getUnmatchedContracts = async () => {
  const res = await fetch(`${BASE}/unmatched`);
  if (!res.ok) throw new Error('Error al obtener contratos sin vincular');
  return res.json();
};

export const getContractAliases = async () => {
  const res = await fetch(`${BASE}/aliases`);
  if (!res.ok) throw new Error('Error al obtener alias de contrato');
  return res.json();
};

export const createContractAlias = async (raw, contractId) => {
  const res = await fetch(`${BASE}/aliases`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw, contract_id: contractId }),
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || 'Error al confirmar el vínculo'); }
  return res.json();
};

export const deleteContractAlias = async (id) => {
  const res = await fetch(`${BASE}/aliases/${id}`, { method: 'DELETE' });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e.error || 'Error al borrar el alias'); }
  return res.json();
};
