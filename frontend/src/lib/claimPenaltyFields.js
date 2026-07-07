// Campos complementarios para evaluar una penalidad dentro de un claim.
// Se guardan en claims.extra_data (JSONB) bajo la clave `key` de cada campo.
// Las secciones reflejan la prioridad real para poder evaluar el caso:
// sin los "imprescindibles" no se puede estimar el impacto ni el riesgo.
export const CLAIM_PENALTY_SECTIONS = [
  {
    title: 'Imprescindibles',
    required: true,
    fields: [
      { key: 'evento_fecha', label: 'Fecha del evento que originó la penalidad', type: 'date' },
      { key: 'penalidad_monto', label: 'Monto de la penalidad', type: 'text', placeholder: 'Ej. USD 5,000 o 1% del contrato' },
      {
        key: 'evaluacion_estado',
        label: 'Estado del proceso de evaluación',
        type: 'select',
        options: ['Pendiente de evaluación', 'En revisión por DSSOMA', 'En Legal', 'Penalidad confirmada', 'Penalidad anulada'],
      },
      { key: 'argumento_contratista', label: 'Resumen del argumento del contratista', type: 'textarea', placeholder: 'Ej. Indica que el evento fue comunicado verbalmente al supervisor el mismo día y formalizado posteriormente.' },
      { key: 'posicion_msp', label: 'Resumen de la posición de MSP', type: 'textarea', placeholder: 'Ej. La cláusula exige notificación escrita dentro de 24 horas y ello no ocurrió.' },
    ],
  },
  {
    title: 'Muy útiles',
    required: false,
    fields: [
      { key: 'clausula', label: 'Cláusula contractual relacionada', type: 'text', placeholder: 'Ej. Cláusula 18.4 - Notificación de eventos no deseados' },
      {
        key: 'estado_economico',
        label: 'Estado económico del contrato',
        type: 'select',
        options: ['Facturado', 'Pendiente de pago', 'Liquidado', 'Cerrado', 'En liquidación'],
      },
      {
        key: 'responsable_actual',
        label: 'Responsable actual',
        type: 'select',
        options: ['DSSOMA', 'Contratos', 'Legal', 'Operaciones'],
      },
    ],
  },
  {
    title: 'Opcionales',
    required: false,
    fields: [
      { key: 'criticidad', label: 'Nivel de criticidad del claim', type: 'select', options: ['Alto', 'Medio', 'Bajo'] },
      { key: 'probabilidad_interna', label: 'Probabilidad interna de perder', type: 'select', options: ['Alta', 'Media', 'Baja'] },
    ],
  },
];

export const CLAIM_PENALTY_FIELDS = CLAIM_PENALTY_SECTIONS.flatMap((s) => s.fields);

const REQUIRED_FIELDS = CLAIM_PENALTY_SECTIONS.find((s) => s.required)?.fields || [];

// Cuenta cuántos campos "imprescindibles" ya tienen valor, para mostrar un
// checklist rápido (ej. "3/5 completos") en el detalle del claim.
export function countImprescindiblesCompletos(extraData) {
  const data = extraData || {};
  const completos = REQUIRED_FIELDS.filter((f) => String(data[f.key] || '').trim() !== '').length;
  return { completos, total: REQUIRED_FIELDS.length };
}
