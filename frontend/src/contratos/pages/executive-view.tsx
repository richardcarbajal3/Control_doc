import { useState, useRef, useEffect, useMemo } from "react";
import { useAppStore } from "@/store";
import { Layout } from "@/components/layout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis, Tooltip, Cell, PieChart, Pie, CartesianGrid } from "recharts";
import { DollarSign, FileText, Activity, TrendingUp, ShieldCheck, Lock, ChevronDown, ChevronRight, FilterX, Calendar, Clock, AlertTriangle, FileCheck, ArrowRight, Printer, Shield, Banknote, Tag, Building2, User, PanelLeftClose, PanelLeft, SlidersHorizontal } from "lucide-react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableFooter } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { SlicerFilter } from "@/components/slicer-filter";
import { cn } from "@/lib/utils";
import { aggregateSpecializedData, computeExecutiveKpis, computeContractKpis, EXECUTIVE_KPIS, type AggregatedSheetData, type AggregatedField, type ComputedKpi } from "@/lib/specialized-sheets-config";
import type { ConsolidatedContract } from "@/lib/excel-processor";
import { useKpiConfigStore, getEffectiveKpis } from "@/lib/kpi-store";
import { fetchOperationalReport, type OperationalReport, type ContractOperational } from "@/lib/analysis-api";

// Coerción numérica (los conteos llegan como string desde Postgres).
const opNum = (v: unknown) => Number(v || 0);
// Misma normalización que el backend (normalize_contract_code): sin espacios,
// en MAYÚSCULAS. Sirve para casar el N° de contrato del Excel con el contrato
// registrado (contracts.code) del reporte operativo.
const normContractKey = (v: unknown) => String(v ?? '').trim().replace(/\s+/g, '').toUpperCase();

// Etiqueta canónica para categorías de inversión (Tipo/Grupo). Los registros
// sin categorizar llegan como '', null o un guion "-"; se muestran como
// "Sin clasificar" para que la categoría sea explícita y accionable.
const UNCLASSIFIED = 'Sin clasificar';
const catLabel = (v: unknown) => {
  const s = String(v ?? '').trim();
  return !s || s === '-' ? UNCLASSIFIED : s;
};

// Formateo de moneda USD que evita "-$0": los saldos que se redondean a cero
// desde flotantes ligeramente negativos deben mostrarse como "$0", nunca "-$0".
const usd = (n: number, decimals = 0) => {
  const factor = 10 ** decimals;
  let v = Math.round((Number(n) || 0) * factor) / factor;
  if (v === 0) v = 0; // colapsa el cero negativo (-0) a 0 positivo
  return v.toLocaleString('en-US', {
    style: 'currency', currency: 'USD',
    minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  });
};

// Etiquetas de KPI que ya se muestran como tarjetas principales (Inversión
// Total, Pagado, Custodia = Retención + Garantías). Se ocultan de "Indicadores
// adicionales" para no duplicar la misma cifra en dos lugares.
const REDUNDANT_KPI_LABELS = new Set(['Monto Total', 'Total Pagado', 'Retención Total', 'Garantías Total']);


export default function ExecutiveView() {
  const contracts = useAppStore(s => s.contracts);
  const consolidated = useAppStore(s => s.consolidated);
  // Fecha del último snapshot de datos cargado, para dar contexto temporal al
  // reporte ("Datos actualizados: ...").
  const lastUpdated = useAppStore(s => s.lastUpdated);
  const configuredKpis = useKpiConfigStore(s => getEffectiveKpis(s));
  const [viewMode, setViewMode] = useState<"type" | "group">("type");
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedContractClasses, setSelectedContractClasses] = useState<string[]>([]);
  const [selectedContractId, setSelectedContractId] = useState<string | null>(null);
  // Reporte operativo (Control Doc) desde la API, para inyectar el estado de
  // documentos/RFI/RNC/claims/OC en este Reporte Ejecutivo.
  const [operational, setOperational] = useState<OperationalReport | null>(null);
  const [operationalError, setOperationalError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetchOperationalReport()
      .then((r) => { if (alive) { setOperational(r); setOperationalError(null); } })
      .catch((e) => { if (alive) { setOperational(null); setOperationalError(e?.message || 'Error desconocido'); } });
    return () => { alive = false; };
  }, []);
  // Índice por código de contrato normalizado, para casar con el N° del Excel.
  const operationalByCode = useMemo(() => {
    const m = new Map<string, ContractOperational>();
    for (const c of operational?.contracts || []) m.set(normContractKey(c.code), c);
    return m;
  }, [operational]);
  // Estado: multi-select, se comporta como segmentación de datos (slicer) con
  // la Clase — cada uno acota las opciones disponibles del otro.
  const [selectedStates, setSelectedStates] = useState<string[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Helper: classify raw ESTADO into main category using substring matching
  // Handles prefixed states like "3 CERRADO (i)", "2.0 EJECUCION", etc.
  // IMPORTANT: Must be defined before any useMemo that references it to avoid TDZ.
  const getMainStateCategory = (state: string): string => {
    const s = state.toUpperCase().trim();
    if (s.includes('CERRADO')) return 'CERRADOS';
    if (s.includes('EJECUCION')) return 'EJECUCION';
    return 'FINIQUITO';
  };

  // Scroll to detail section when categories are selected
  useEffect(() => {
    if (selectedCategories.length > 0 && scrollRef.current) {
      scrollRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [selectedCategories]);

  // Extract unique contract classes (filtered by state if active)
  const availableContractClasses = useMemo(() => {
    const classes = new Set<string>();
    const source = selectedStates.length > 0
      ? consolidated.filter(c => selectedStates.includes(getMainStateCategory(c.state?.trim() || 'Sin Estado')))
      : consolidated;
    source.forEach(c => {
      c.items.forEach(i => { if (i.contractClass) classes.add(i.contractClass); });
    });
    return Array.from(classes).sort();
  }, [consolidated, selectedStates]);

  // Estado: opciones disponibles (filtradas por clase si hay alguna
  // seleccionada), para que Clase y Estado se acoten mutuamente como
  // segmentación de datos (slicers cruzados).
  const availableStates = useMemo(() => {
    const states = new Set<string>();
    const source = selectedContractClasses.length > 0
      ? consolidated.filter(c => c.items.some(i => selectedContractClasses.includes(i.contractClass || '')))
      : consolidated;
    source.forEach(c => states.add(getMainStateCategory(c.state?.trim() || 'Sin Estado')));
    const order = ['EJECUCION', 'FINIQUITO', 'CERRADOS'];
    return order.filter(s => states.has(s));
  }, [consolidated, selectedContractClasses]);

  // Auto-clear class selections that are no longer available when state filter changes
  useEffect(() => {
    if (selectedContractClasses.length > 0) {
      const valid = selectedContractClasses.filter(cls => availableContractClasses.includes(cls));
      if (valid.length !== selectedContractClasses.length) {
        setSelectedContractClasses(valid);
      }
    }
  }, [availableContractClasses]);

  // Auto-clear state selections that are no longer available when class filter changes
  useEffect(() => {
    if (selectedStates.length > 0) {
      const valid = selectedStates.filter(s => availableStates.includes(s));
      if (valid.length !== selectedStates.length) {
        setSelectedStates(valid);
      }
    }
  }, [availableStates]);

  const filteredByClassConsolidated = useMemo(() => {
    if (selectedContractClasses.length === 0) return consolidated;
    return consolidated.filter(c => c.items.some(i => selectedContractClasses.includes(i.contractClass || '')));
  }, [consolidated, selectedContractClasses]);

  // Status hierarchy for Estado Contratos KPI card
  // Responds to class filter AND category selection from pie chart
  const statusHierarchy = useMemo(() => {
    const source = selectedCategories.length > 0
      ? filteredByClassConsolidated.filter(c =>
          c.items.some(item => {
            const key = viewMode === "type"
              ? catLabel(item.investmentType)
              : catLabel(item.investmentGroup);
            return selectedCategories.includes(key);
          })
        )
      : filteredByClassConsolidated;

    const mainCounts: Record<string, number> = { EJECUCION: 0, FINIQUITO: 0, CERRADOS: 0 };
    const finiquitoSubs: Record<string, number> = {};

    source.forEach(c => {
      const raw = c.state?.trim() || 'Sin Estado';
      const main = getMainStateCategory(raw);
      mainCounts[main] = (mainCounts[main] || 0) + 1;
      if (main === 'FINIQUITO') {
        finiquitoSubs[raw] = (finiquitoSubs[raw] || 0) + 1;
      }
    });

    return { mainCounts, finiquitoSubs };
  }, [filteredByClassConsolidated, selectedCategories, viewMode]);

  // Apply state filter (multi-select) on top of class filter
  const filteredByStateConsolidated = useMemo(() => {
    if (selectedStates.length === 0) return filteredByClassConsolidated;
    return filteredByClassConsolidated.filter(c => {
      const main = getMainStateCategory(c.state?.trim() || 'Sin Estado');
      return selectedStates.includes(main);
    });
  }, [filteredByClassConsolidated, selectedStates]);

  // KPI source: use category-filtered contracts if categories are selected, otherwise use state-filtered
  const kpiSource = useMemo(() => {
    if (selectedCategories.length === 0) return filteredByStateConsolidated;
    return filteredByStateConsolidated.filter(c =>
      c.items.some(item => {
        const key = viewMode === "type"
          ? catLabel(item.investmentType)
          : catLabel(item.investmentGroup);
        return selectedCategories.includes(key);
      })
    );
  }, [filteredByStateConsolidated, selectedCategories, viewMode]);

  const totalInvestment = kpiSource.reduce((acc, c) => acc + c.totalAmount, 0);
  const totalPaid = kpiSource.reduce((acc, c) => acc + c.totalPaid, 0);
  // Suma de Retención (Pagos) + Garantías (Cartas Fianza)
  const totalRetentionAndGuarantees = kpiSource.reduce((acc, c) => acc + c.totalRetention + c.totalGuarantees, 0);
  const totalProvisions = kpiSource.reduce((acc, c) => acc + c.totalExecuted, 0);
  // % de presupuesto ejecutado (pagado / contratado) — contexto comparativo.
  const percentExecuted = totalInvestment > 0 ? (totalPaid / totalInvestment) * 100 : 0;

  // Provisions detail per contract for the collapsible table
  const provisionsDetail = useMemo(() => {
    return kpiSource
      .filter(c => c.totalExecuted > 0)
      .map(c => {
        const parent = c.items.find(i => i.addendumId === '0') || c.items[0];
        return {
          contractId: c.contractId,
          description: parent?.description || '-',
          company: parent?.company || '-',
          provisions: c.totalExecuted,
        };
      })
      .sort((a, b) => b.provisions - a.provisions);
  }, [kpiSource]);

  // Executive KPIs: contract-source + specialized-source (E_ sheets)
  const executiveKpis = useMemo((): ComputedKpi[] => {
    // Contract-source KPIs (always work if data exists)
    const contractKpis = computeContractKpis(kpiSource, configuredKpis);
    // Specialized-source KPIs (from E_ sheets)
    const allEntries = kpiSource.flatMap(c => c.items.flatMap(i => i.specializedData));
    const specializedKpis = allEntries.length > 0 ? computeExecutiveKpis(allEntries, configuredKpis) : [];
    // Oculta los KPIs que ya aparecen como tarjetas principales (evita mostrar
    // Inversión Total / Pagado / Retención / Garantías dos veces).
    return [...contractKpis, ...specializedKpis].filter(k => !REDUNDANT_KPI_LABELS.has(k.label));
  }, [kpiSource, configuredKpis]);


  // Check if any contract has specialized data (for showing info message)
  const hasAnySpecializedData = useMemo(() => {
    return consolidated.some(c => c.items.some(i => i.specializedData.length > 0));
  }, [consolidated]);

  // ¿Hay algún filtro activo (Clase / Estado / Categoría)? Se usa para que el
  // card "Estado Operativo (Control Doc)" también responda a la segmentación,
  // igual que los KPIs financieros.
  const hasActiveFilters =
    selectedContractClasses.length > 0 ||
    selectedStates.length > 0 ||
    selectedCategories.length > 0;

  // Estado Operativo (Control Doc): totales que responden a los filtros. Sin
  // filtros se muestran los totales globales de la organización (que incluyen
  // contratos que quizá no estén en el Excel). Con cualquier filtro activo, se
  // recalculan sumando el estado operativo de SOLO los contratos que
  // sobreviven al filtro (kpiSource), casados por N° de contrato normalizado.
  const operationalTotals = useMemo(() => {
    if (!operational) return null;
    if (!hasActiveFilters) return operational.totals;
    const acc: Record<string, number> = {
      docs_pend: 0, docs_atrasados: 0, rfi_total: 0, rfi_pend: 0, rfi_atrasados: 0,
      rnc_total: 0, rnc_pend: 0, rnc_atrasados: 0, claims_abiertos: 0, claims_total: 0,
      co_total: 0, co_aprobadas: 0, co_monto_solicitado: 0, co_monto_aprobado: 0,
    };
    for (const c of kpiSource) {
      const op = operationalByCode.get(normContractKey(c.contractId));
      if (!op) continue;
      acc.docs_pend += opNum(op.docs_pend);
      acc.docs_atrasados += opNum(op.docs_atrasados);
      acc.rfi_total += opNum(op.rfi_total);
      acc.rfi_pend += opNum(op.rfi_pend);
      acc.rfi_atrasados += opNum(op.rfi_atrasados);
      acc.rnc_total += opNum(op.rnc_total);
      acc.rnc_pend += opNum(op.rnc_pend);
      acc.rnc_atrasados += opNum(op.rnc_atrasados);
      acc.claims_abiertos += opNum(op.claims_abiertos);
      acc.claims_total += opNum(op.claims_total);
      acc.co_total += opNum(op.co_total);
      acc.co_aprobadas += opNum(op.co_aprobadas);
      acc.co_monto_solicitado += opNum(op.co_monto_solicitado);
      acc.co_monto_aprobado += opNum(op.co_monto_aprobado);
    }
    return acc;
  }, [operational, hasActiveFilters, kpiSource, operationalByCode]);

  // Build a set of contract IDs from the state-filtered consolidated list for filtering individual contracts
  const stateFilteredContractIds = useMemo(() => {
    if (selectedStates.length === 0) return null;
    const ids = new Set<string>();
    filteredByStateConsolidated.forEach(c => ids.add(c.contractId));
    return ids;
  }, [filteredByStateConsolidated, selectedStates]);

  // Chart Data: Investment by Type vs Group (Filtered by Class + State)
  const investmentMap = useMemo(() => {
    return contracts.reduce((acc, c) => {
      // Filter by Class first
      if (selectedContractClasses.length > 0 && !selectedContractClasses.includes(c.contractClass || '')) return acc;
      // Filter by State
      if (stateFilteredContractIds && !stateFilteredContractIds.has(c.contractId)) return acc;

      const key = viewMode === "type"
        ? catLabel(c.investmentType)
        : catLabel(c.investmentGroup);
      acc[key] = (acc[key] || 0) + c.amount;
      return acc;
    }, {} as Record<string, number>);
  }, [contracts, viewMode, selectedContractClasses, stateFilteredContractIds]);
  
  const investmentChartData = Object.entries(investmentMap).map(([name, value]) => ({ name, value }));

  // Filtered Contracts Logic - Show CONSOLIDATED Contracts that match the category AND Class AND State
  const filteredConsolidatedContracts = useMemo(() => {
    if (selectedCategories.length === 0) return [];

    return filteredByStateConsolidated.filter(c => {
        // Check if any addendum in this contract matches ANY of the selected categories
        return c.items.some(item => {
           const key = viewMode === "type"
            ? catLabel(item.investmentType)
            : catLabel(item.investmentGroup);
           return selectedCategories.includes(key);
        });
      });
  }, [filteredByStateConsolidated, selectedCategories, viewMode]);

  const selectedContractDetails = selectedContractId
    ? consolidated.find(c => c.contractId === selectedContractId)
    : null;

  // Detail dialog helpers
  const fmt = (n: number) => n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const getParentInfo = (items: typeof contracts) => items.find(i => i.addendumId === '0') || items[0];
  const getGroupGuarantees = (items: typeof contracts) => items.flatMap(i => i.guaranteesList);
  const getGroupAdelanto = (items: typeof contracts) => {
    const total = items.reduce((s, i) => s + i.adelantoContrato, 0);
    const amort = items.reduce((s, i) => s + i.amortizacionAdelanto, 0);
    return { total, amort, pending: total - amort };
  };

  // Reusable contract detail card renderer (used in Dialog and inline print view)
  const renderContractDetailCard = (contractDetails: ConsolidatedContract, blockPrefix: string = '') => {
    // Estado operativo de ESTE contrato (casado por N° de contrato normalizado).
    const op = operationalByCode.get(normContractKey(contractDetails.contractId));
    const parent = getParentInfo(contractDetails.items);
    const guarantees = getGroupGuarantees(contractDetails.items);
    const adelanto = getGroupAdelanto(contractDetails.items);
    const contractSpecialized = aggregateSpecializedData(
      contractDetails.items.flatMap(i => i.specializedData)
    );
    const subtotalInicio = contractDetails.items.find(i => i.startDate && i.startDate !== '-')?.startDate || '-';
    const subtotalFin = contractDetails.items.find(i => i.endDate && i.endDate !== '-')?.endDate || '-';
    const subtotalMonto = contractDetails.items.reduce((s, i) => s + i.amount, 0);

    return (
      <div className="space-y-0">
        {/* ============ BLOQUE 1: Data General ============ */}
        <div className="pb-3 border-b bg-muted/30 rounded-t-lg px-4 py-3">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-lg font-heading font-bold">
                Contrato Padre: <span className="font-mono">{contractDetails.contractId}</span>
              </span>
              <span className={`text-xs px-2 py-1 rounded-full font-medium ${
                contractDetails.state === 'Activo' ? 'bg-green-100 text-green-700' :
                contractDetails.state === 'Cerrado' ? 'bg-gray-100 text-gray-600' :
                'bg-yellow-100 text-yellow-700'
              }`}>
                {contractDetails.state}
              </span>
            </div>

            {parent?.description && (
              <p className="text-sm text-foreground">{parent.description}</p>
            )}
            {parent?.chineseDescription && (
              <p className="text-sm text-muted-foreground italic">{parent.chineseDescription}</p>
            )}

            <div className="flex flex-wrap gap-4 text-xs text-muted-foreground mt-1">
              {parent?.contractClass && parent.contractClass !== 'Sin Clase' && (
                <span className="flex items-center gap-1">
                  <Tag className="h-3 w-3" />
                  Clase: <span className="text-foreground font-medium">{parent.contractClass}</span>
                </span>
              )}
              {parent?.company && parent.company !== '-' && (
                <span className="flex items-center gap-1">
                  <Building2 className="h-3 w-3" />
                  Empresa: <span className="text-foreground font-medium">{parent.company}</span>
                </span>
              )}
              {parent?.responsible && parent.responsible !== '-' && (
                <span className="flex items-center gap-1">
                  <User className="h-3 w-3" />
                  Resp: <span className="text-foreground font-medium">{parent.responsible}</span>
                </span>
              )}
              {parent?.modalidadContratacion && (
                <span className="flex items-center gap-1">
                  <Tag className="h-3 w-3" />
                  Modalidad: <span className="text-foreground font-medium">{parent.modalidadContratacion}</span>
                </span>
              )}
              {parent?.contacto && (
                <span className="flex items-center gap-1">
                  <User className="h-3 w-3" />
                  Contacto: <span className="text-foreground font-medium">{parent.contacto}</span>
                </span>
              )}
            </div>

            {guarantees.length > 0 && (
              <div className="mt-2 space-y-1">
                <span className="flex items-center gap-1 text-xs text-muted-foreground font-medium">
                  <Shield className="h-3 w-3" />
                  Cartas Fianza / Polizas:
                </span>
                <div className="grid gap-1 ml-4">
                  {guarantees.map((g, i) => (
                    <div key={i} className="text-xs text-muted-foreground flex flex-wrap gap-3">
                      <span>Nro: <span className="text-foreground font-medium">{g.nroCarta}</span></span>
                      <span>Monto: <span className="text-foreground font-mono">{fmt(g.monto)}</span></span>
                      <span>Vigencia: <span className="text-foreground font-medium">{g.fechaVencimiento}</span></span>
                      {g.detalle !== '-' && <span>({g.detalle})</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {adelanto.total > 0 && (
              <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <Banknote className="h-3 w-3" />
                  Adelanto Contrato: <span className="text-foreground font-mono font-medium">{fmt(adelanto.total)}</span>
                </span>
                <span>
                  Amortizacion: <span className="text-foreground font-mono font-medium">{fmt(adelanto.amort)}</span>
                </span>
                <span>
                  Por Amortizar: <span className="text-orange-600 font-mono font-medium">{fmt(adelanto.pending)}</span>
                </span>
              </div>
            )}

            {(() => {
              const totalMontoEjecutado = contractDetails.items.reduce((s, i) => s + i.montoEjecutado, 0);
              return totalMontoEjecutado > 0 ? (
                <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Banknote className="h-3 w-3" />
                    Monto Ejecutado: <span className="text-foreground font-mono font-medium">{fmt(totalMontoEjecutado)}</span>
                  </span>
                </div>
              ) : null;
            })()}
          </div>
        </div>

        {/* ============ BLOQUE Estado Operativo (Control Doc) ============ */}
        <div className="px-4 py-3 border-b bg-blue-50/20">
          <h4 className="text-sm font-medium text-foreground flex items-center gap-2 mb-2">
            <FileCheck className="h-4 w-4 text-blue-600" />
            Estado Operativo (Control Doc)
          </h4>
          {op ? (
            <div className="space-y-2">
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
                {[
                  { label: 'Docs pend.', value: opNum(op.docs_pend), sub: `${opNum(op.docs_atrasados)} atras.`, danger: opNum(op.docs_atrasados) > 0 },
                  { label: 'RFI', value: `${opNum(op.rfi_pend)}/${opNum(op.rfi_total)}`, sub: `pend. · ${opNum(op.rfi_atrasados)} atras.`, danger: opNum(op.rfi_atrasados) > 0 },
                  { label: 'RNC', value: `${opNum(op.rnc_pend)}/${opNum(op.rnc_total)}`, sub: `pend. · ${opNum(op.rnc_atrasados)} atras.`, danger: opNum(op.rnc_atrasados) > 0 },
                  { label: 'Claims', value: `${opNum(op.claims_abiertos)}/${opNum(op.claims_total)}`, sub: 'abiertos', danger: false },
                  { label: 'OC', value: opNum(op.co_total), sub: `${opNum(op.co_aprobadas)} aprob.`, danger: false },
                  { label: 'OC aprob. $', value: opNum(op.co_monto_aprobado).toLocaleString('es-PE'), sub: `sol. ${opNum(op.co_monto_solicitado).toLocaleString('es-PE')}`, danger: false },
                ].map((k) => (
                  <div key={k.label} className="border rounded-md p-2 bg-background">
                    <p className="text-[9px] text-muted-foreground uppercase tracking-wide">{k.label}</p>
                    <p className={cn('text-sm font-bold font-mono', k.danger ? 'text-red-600' : '')}>{k.value}</p>
                    <p className="text-[9px] text-muted-foreground">{k.sub}</p>
                  </div>
                ))}
              </div>
              {(Object.keys(op.rfi_by_status || {}).length > 0 || Object.keys(op.rnc_by_status || {}).length > 0 ||
                Object.keys(op.claims_by_status || {}).length > 0 || Object.keys(op.co_by_status || {}).length > 0) && (
                <div className="flex flex-wrap gap-3 text-[11px]">
                  {Object.keys(op.rfi_by_status || {}).length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="text-muted-foreground">RFI:</span>
                      {Object.entries(op.rfi_by_status).map(([s, c]) => (
                        <Badge key={s} variant="outline" className="text-[10px]">{s}: {c}</Badge>
                      ))}
                    </div>
                  )}
                  {Object.keys(op.rnc_by_status || {}).length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="text-muted-foreground">RNC:</span>
                      {Object.entries(op.rnc_by_status).map(([s, c]) => (
                        <Badge key={s} variant="outline" className="text-[10px]">{s}: {c}</Badge>
                      ))}
                    </div>
                  )}
                  {Object.keys(op.claims_by_status || {}).length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="text-muted-foreground">Claims:</span>
                      {Object.entries(op.claims_by_status).map(([s, c]) => (
                        <Badge key={s} variant="secondary" className="text-[10px]">{s}: {c}</Badge>
                      ))}
                    </div>
                  )}
                  {Object.keys(op.co_by_status || {}).length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="text-muted-foreground">OC:</span>
                      {Object.entries(op.co_by_status).map(([s, c]) => (
                        <Badge key={s} variant="outline" className="text-[10px]">{s}: {c}</Badge>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Este contrato no está registrado en el módulo Contratos, o su número no coincide con ninguno.
              Vincúlalo en <span className="font-medium">Proyectos → Vínculos</span> para ver aquí sus documentos, claims y OC.
            </p>
          )}
        </div>

        {/* ============ BLOQUE 2: Detalle Contractual (Collapsible) ============ */}
        <Collapsible open={isBlockOpen(`${blockPrefix}contractual`)} onOpenChange={() => toggleBlock(`${blockPrefix}contractual`)}>
          <div className="border-b">
            <CollapsibleTrigger asChild>
              <button className="w-full px-4 py-2 bg-muted/20 flex items-center gap-2 hover:bg-muted/40 transition-colors cursor-pointer">
                {isBlockOpen(`${blockPrefix}contractual`) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                <h4 className="text-sm font-medium text-foreground">Detalle Contractual</h4>
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40">
                      <TableHead className="w-[120px]">Contrato / Adenda</TableHead>
                      <TableHead className="min-w-[180px]">Descripcion</TableHead>
                      <TableHead className="text-center">Inicio Plazo</TableHead>
                      <TableHead className="text-center">Plazo</TableHead>
                      <TableHead className="text-center">Fin</TableHead>
                      <TableHead className="text-center">Ampliacion Plazo</TableHead>
                      <TableHead className="text-right">Monto</TableHead>
                      <TableHead className="text-right">Deductivo</TableHead>
                      <TableHead className="text-right">Monto Neto</TableHead>
                      <TableHead className="min-w-[150px]">Observaciones</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {contractDetails.items.map((row) => (
                      <TableRow key={row.key} className="hover:bg-muted/30 transition-colors">
                        <TableCell className="text-xs font-medium">
                          {row.addendumId === '0' ? 'Contrato' : `Adenda ${row.addendumId}`}
                        </TableCell>
                        <TableCell className="text-xs">{row.description || '-'}</TableCell>
                        <TableCell className="text-xs text-center">{row.startDate || '-'}</TableCell>
                        <TableCell className="text-xs text-center">{row.executionTerm || '-'}</TableCell>
                        <TableCell className="text-xs text-center">{row.endDate || '-'}</TableCell>
                        <TableCell className="text-xs text-center">{row.extensionTerm && row.extensionTerm !== '-' ? row.extensionTerm : '-'}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{fmt(row.amount)}</TableCell>
                        <TableCell className="text-right font-mono text-xs text-muted-foreground">
                          {row.deductivo ? fmt(row.deductivo) : '-'}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-medium">{fmt(row.amountNet)}</TableCell>
                        <TableCell className="text-xs text-muted-foreground max-w-[200px]" title={row.observaciones}>
                          {row.observaciones || '-'}
                        </TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-muted/50 font-medium">
                      <TableCell className="text-xs font-bold" colSpan={2}>Subtotal</TableCell>
                      <TableCell className="text-xs text-center">{subtotalInicio}</TableCell>
                      <TableCell></TableCell>
                      <TableCell className="text-xs text-center">{subtotalFin}</TableCell>
                      <TableCell></TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold">{fmt(subtotalMonto)}</TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold">
                        {fmt(contractDetails.items.reduce((s, i) => s + i.deductivo, 0))}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold">
                        {fmt(contractDetails.items.reduce((s, i) => s + i.amountNet, 0))}
                      </TableCell>
                      <TableCell></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </CollapsibleContent>
          </div>
        </Collapsible>

        {/* ============ BLOQUE 3: Detalle de Pagos y Facturas (Collapsible) ============ */}
        <Collapsible open={isBlockOpen(`${blockPrefix}pagos`)} onOpenChange={() => toggleBlock(`${blockPrefix}pagos`)}>
          <div className="border-b">
            <CollapsibleTrigger asChild>
              <button className="w-full px-4 py-2 bg-muted/20 flex items-center gap-2 hover:bg-muted/40 transition-colors cursor-pointer">
                {isBlockOpen(`${blockPrefix}pagos`) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                <h4 className="text-sm font-medium text-foreground">Detalle de Pagos y Financiero</h4>
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40">
                      <TableHead className="w-[120px]">Contrato / Adenda</TableHead>
                      <TableHead className="text-right text-green-600">Pagos</TableHead>
                      <TableHead className="text-right">Provisiones</TableHead>
                      <TableHead className="text-right">O. Servicio</TableHead>
                      <TableHead className="text-right">O. Cambio</TableHead>
                      <TableHead className="text-right">Garantias</TableHead>
                      <TableHead className="text-right font-bold text-primary">Saldo x Pagar</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {contractDetails.items.map((row) => (
                      <TableRow key={row.key} className="hover:bg-muted/30 transition-colors">
                        <TableCell className="text-xs font-medium">
                          {row.addendumId === '0' ? 'Contrato' : `Adenda ${row.addendumId}`}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-green-700/80 font-medium">{fmt(row.payments)}</TableCell>
                        <TableCell className="text-right font-mono text-xs text-muted-foreground">{fmt(row.provisions)}</TableCell>
                        <TableCell className="text-right font-mono text-xs text-muted-foreground">{fmt(row.serviceOrders)}</TableCell>
                        <TableCell className="text-right font-mono text-xs text-muted-foreground">{fmt(row.changeOrders)}</TableCell>
                        <TableCell className="text-right font-mono text-xs text-muted-foreground">{fmt(row.guarantees)}</TableCell>
                        <TableCell className="text-right font-mono text-xs font-bold">{fmt(row.saldoPorPagar)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="bg-muted/50 font-medium">
                      <TableCell className="text-xs font-bold">Subtotal</TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold text-green-700/80">
                        {fmt(contractDetails.items.reduce((s, i) => s + i.payments, 0))}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold">
                        {fmt(contractDetails.items.reduce((s, i) => s + i.provisions, 0))}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold">
                        {fmt(contractDetails.items.reduce((s, i) => s + i.serviceOrders, 0))}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold">
                        {fmt(contractDetails.items.reduce((s, i) => s + i.changeOrders, 0))}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold">
                        {fmt(contractDetails.items.reduce((s, i) => s + i.guarantees, 0))}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold">
                        {fmt(contractDetails.items.reduce((s, i) => s + i.saldoPorPagar, 0))}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>

              {/* Detalle de Facturas (dentro de Pagos) */}
              {(() => {
                const allInvoices = contractDetails.items.flatMap(item =>
                  item.paymentsList.map(p => ({ ...p, adenda: item.addendumId }))
                );
                return (
                  <div className="border-t">
                    <div className="px-4 py-1.5 bg-muted/10">
                      <span className="text-xs font-medium text-muted-foreground">Facturas ({allInvoices.length})</span>
                    </div>
                    {allInvoices.length === 0 ? (
                      <div className="px-4 py-3 text-xs text-muted-foreground italic">
                        No se encontraron registros de facturas. Verifique que el archivo Excel contenga la hoja "Pago", "4Pago" o "Pagos" con las columnas CONTRATO, ADENDA, VALOR SIN IGV.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <Table>
                          <TableHeader>
                            <TableRow className="bg-muted/20">
                              <TableHead className="text-xs">Adenda</TableHead>
                              <TableHead className="text-xs">Valorizacion</TableHead>
                              <TableHead className="text-xs">Descripcion</TableHead>
                              <TableHead className="text-xs">Factura</TableHead>
                              <TableHead className="text-xs">Fecha Contabilizacion</TableHead>
                              <TableHead className="text-right text-xs">Monto (sin IGV)</TableHead>
                              <TableHead className="text-right text-xs">Retencion</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {allInvoices.map((inv, idx) => (
                              <TableRow key={idx} className="hover:bg-muted/20 transition-colors">
                                <TableCell className="text-xs">{inv.adenda === '0' ? 'Contrato' : `Adenda ${inv.adenda}`}</TableCell>
                                <TableCell className="text-xs font-medium">{inv.valorizacion || '-'}</TableCell>
                                <TableCell className="text-xs text-muted-foreground max-w-[200px] truncate" title={inv.descripcion}>{inv.descripcion || '-'}</TableCell>
                                <TableCell className="text-xs font-medium">{inv.factura || '-'}</TableCell>
                                <TableCell className="text-xs">{inv.fechaContabilizacion || '-'}</TableCell>
                                <TableCell className="text-right font-mono text-xs">{fmt(inv.monto)}</TableCell>
                                <TableCell className="text-right font-mono text-xs text-muted-foreground">{fmt(inv.retencion)}</TableCell>
                              </TableRow>
                            ))}
                            <TableRow className="bg-muted/40 font-medium">
                              <TableCell className="text-xs font-bold" colSpan={5}>Total Facturas</TableCell>
                              <TableCell className="text-right font-mono text-xs font-bold">
                                {fmt(allInvoices.reduce((s, i) => s + i.monto, 0))}
                              </TableCell>
                              <TableCell className="text-right font-mono text-xs font-bold">
                                {fmt(allInvoices.reduce((s, i) => s + i.retencion, 0))}
                              </TableCell>
                            </TableRow>
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </div>
                );
              })()}
            </CollapsibleContent>
          </div>
        </Collapsible>

        {/* ============ BLOQUE 4: Datos Adicionales (E_ Sheets) (Collapsible) ============ */}
        {contractSpecialized.length > 0 && (
          <Collapsible open={isBlockOpen(`${blockPrefix}specialized`)} onOpenChange={() => toggleBlock(`${blockPrefix}specialized`)}>
            <div className="border-t">
              <CollapsibleTrigger asChild>
                <button className="w-full px-4 py-2 bg-blue-50/50 flex items-center gap-2 hover:bg-blue-100/50 transition-colors cursor-pointer">
                  {isBlockOpen(`${blockPrefix}specialized`) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  <h4 className="text-sm font-medium text-foreground">Datos Adicionales</h4>
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div className="px-4 py-3 space-y-3">
                  {contractSpecialized.map((sheet) => (
                    <div key={sheet.sheetType}>
                      <Badge variant="secondary" className="text-[10px] mb-2">{sheet.label}</Badge>
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                        {sheet.fields.map((f) => (
                          <div key={f.label} className="text-center p-1.5 rounded bg-muted/40 border">
                            <div className="text-[9px] text-muted-foreground uppercase tracking-wide leading-tight">{f.label}</div>
                            <div className="text-xs font-mono font-bold mt-0.5">{fmtField(f)}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        )}
      </div>
    );
  };


  // Format aggregated field values for display
  const fmtField = (f: AggregatedField) => {
    if (f.format === 'text') return String(f.value);
    const num = Number(f.value);
    if (f.format === 'currency') return num.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: f.decimals, maximumFractionDigits: f.decimals });
    if (f.format === 'percent') return `${num.toFixed(f.decimals)}%`;
    return num.toLocaleString('es-PE', { minimumFractionDigits: f.decimals, maximumFractionDigits: f.decimals });
  };


  // Collapsible state for dialog blocks
  const [collapsedBlocks, setCollapsedBlocks] = useState<Record<string, boolean>>({});
  const toggleBlock = (blockId: string) => setCollapsedBlocks(prev => ({ ...prev, [blockId]: !prev[blockId] }));
  const isBlockOpen = (blockId: string) => !collapsedBlocks[blockId]; // open by default

  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  // Controles del gráfico "Pagos por Mes": agrupación temporal, rango de años
  // y escala logarítmica para que los picos grandes no aplasten los meses
  // pequeños.
  const [paymentsGrouping, setPaymentsGrouping] = useState<'month' | 'quarter' | 'year'>('month');
  const [paymentsFromYear, setPaymentsFromYear] = useState<string>('');
  const [paymentsToYear, setPaymentsToYear] = useState<string>('');
  const [paymentsLogScale, setPaymentsLogScale] = useState<boolean>(false);
  // Al cambiar la granularidad o el rango, la barra seleccionada deja de existir.
  useEffect(() => { setSelectedMonth(null); }, [paymentsGrouping, paymentsFromYear, paymentsToYear]);

  // Payments aggregation with contract-level detail.
  // Responds to class, state, AND category selection from pie chart, plus the
  // temporal grouping (mes/trimestre/año) and the year-range filter.
  const { monthlyPaymentsData, monthlyPaymentsDetail, paymentsYears } = useMemo(() => {
    const bucketMap: Record<string, { month: string; monto: number; sortKey: string }> = {};
    const detailMap: Record<string, { contractId: string; description: string; company: string; monto: number }[]> = {};
    const MONTH_NAMES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const yearsSeen = new Set<string>();

    let contractsToUse = selectedContractClasses.length > 0
      ? contracts.filter(c => selectedContractClasses.includes(c.contractClass || ''))
      : contracts;
    if (stateFilteredContractIds) {
      contractsToUse = contractsToUse.filter(c => stateFilteredContractIds.has(c.contractId));
    }
    // Filter by selected categories (group/type from pie chart)
    if (selectedCategories.length > 0) {
      const categoryContractIds = new Set(
        filteredByStateConsolidated
          .filter(c => c.items.some(item => {
            const key = viewMode === "type"
              ? catLabel(item.investmentType)
              : catLabel(item.investmentGroup);
            return selectedCategories.includes(key);
          }))
          .map(c => c.contractId)
      );
      contractsToUse = contractsToUse.filter(c => categoryContractIds.has(c.contractId));
    }

    const fromY = paymentsFromYear ? parseInt(paymentsFromYear, 10) : null;
    const toY = paymentsToYear ? parseInt(paymentsToYear, 10) : null;

    contractsToUse.forEach(c => {
      c.paymentsList.forEach(p => {
        if (!p.fechaContabilizacion || p.fechaContabilizacion === '-') return;
        const parts = p.fechaContabilizacion.split('/');
        if (parts.length !== 3) return;
        const monthIdx = parseInt(parts[1], 10) - 1;
        const year = parts[2];
        const yearNum = parseInt(year, 10);
        if (isNaN(monthIdx) || monthIdx < 0 || monthIdx > 11 || isNaN(yearNum)) return;
        yearsSeen.add(year);
        // Year-range filter (inclusive). Se aplica después de registrar el año
        // en yearsSeen para que los selectores del rango sigan ofreciéndolo.
        if (fromY !== null && yearNum < fromY) return;
        if (toY !== null && yearNum > toY) return;

        // Clave y etiqueta según la granularidad elegida.
        let key: string;
        let label: string;
        let sortKey: string;
        if (paymentsGrouping === 'year') {
          key = year;
          label = year;
          sortKey = year;
        } else if (paymentsGrouping === 'quarter') {
          const q = Math.floor(monthIdx / 3) + 1;
          key = `${year}-Q${q}`;
          label = `Q${q} ${year}`;
          sortKey = `${year}-${q}`;
        } else {
          key = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
          label = `${MONTH_NAMES[monthIdx]} ${year}`;
          sortKey = key;
        }

        if (!bucketMap[key]) bucketMap[key] = { month: label, monto: 0, sortKey };
        bucketMap[key].monto += p.monto;
        if (!detailMap[key]) detailMap[key] = [];
        detailMap[key].push({
          contractId: c.contractId,
          description: c.description || '-',
          company: c.company || '-',
          monto: p.monto,
        });
      });
    });

    const sorted = Object.entries(bucketMap).sort(([, a], [, b]) => a.sortKey.localeCompare(b.sortKey));
    return {
      monthlyPaymentsData: sorted.map(([key, v]) => ({ month: v.month, monto: v.monto, key })),
      monthlyPaymentsDetail: detailMap,
      paymentsYears: Array.from(yearsSeen).sort(),
    };
  }, [contracts, selectedContractClasses, stateFilteredContractIds, selectedCategories, viewMode, filteredByStateConsolidated, paymentsGrouping, paymentsFromYear, paymentsToYear]);

  // Aggregate detail by contract for selected month (enriched with cumulative progress)
  const selectedMonthDetail = useMemo(() => {
    if (!selectedMonth || !monthlyPaymentsDetail[selectedMonth]) return [];
    const byContract: Record<string, { contractId: string; description: string; company: string; monto: number; totalAmount: number; totalPaid: number }> = {};
    monthlyPaymentsDetail[selectedMonth].forEach(d => {
      if (!byContract[d.contractId]) {
        const cons = consolidated.find(c => c.contractId === d.contractId);
        byContract[d.contractId] = {
          ...d,
          totalAmount: cons?.totalAmount ?? 0,
          totalPaid: cons?.totalPaid ?? 0,
        };
      } else {
        byContract[d.contractId].monto += d.monto;
      }
    });
    return Object.values(byContract).sort((a, b) => b.monto - a.monto);
  }, [selectedMonth, monthlyPaymentsDetail, consolidated]);

  const COLORS = ['hsl(221, 83%, 53%)', 'hsl(215, 25%, 27%)', 'hsl(200, 90%, 70%)', 'hsl(210, 20%, 90%)', '#F59E0B', '#10B981', '#6366F1', '#EC4899'];

  const onPieClick = (data: any) => {
    if (data && data.name) {
      setSelectedCategories(prev => {
        if (prev.includes(data.name)) {
          return prev.filter(cat => cat !== data.name);
        } else {
          return [...prev, data.name];
        }
      });
      setSelectedContractId(null);
    }
  };

  const toggleCategory = (categoryName: string) => {
      setSelectedCategories(prev => {
        if (prev.includes(categoryName)) {
          return prev.filter(cat => cat !== categoryName);
        } else {
          return [...prev, categoryName];
        }
      });
      setSelectedContractId(null);
  };


  return (
    <Layout>
      {/* Two-column layout: KPIs left, Inversión chart right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 mb-4 print:grid-cols-1">
        {/* Left Column: Title, Filters, KPIs */}
        <div className="lg:col-span-7 space-y-3">
          {/* Cabecera: título a la izquierda, exportar a la derecha */}
          <div className="flex items-start justify-between gap-3 print:mb-2">
            <div className="flex flex-col">
              <h2 className="text-2xl font-heading font-bold text-foreground leading-tight">Reporte Ejecutivo</h2>
              <span className="text-xs text-muted-foreground print:hidden">Visión estratégica de la cartera de contratos</span>
              {lastUpdated && (
                <span className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Clock className="h-3 w-3" />
                  Datos actualizados: {lastUpdated.toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })}
                </span>
              )}
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-2 shrink-0 print:hidden"
              onClick={() => window.print()}
            >
              <Printer className="h-3 w-3" />
              Exportar PDF
            </Button>
          </div>

          {/* Barra de filtros agrupada: rápida ubicación y segmentación */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-2.5 py-2 print:hidden">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground pr-1">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filtros
            </span>

            <SlicerFilter
              label="Clase:"
              options={availableContractClasses}
              selected={selectedContractClasses}
              onSelectionChange={setSelectedContractClasses}
            />

            <SlicerFilter
              label="Estado:"
              options={availableStates}
              selected={selectedStates}
              onSelectionChange={setSelectedStates}
            />

            <div className="flex items-center gap-1 bg-background border rounded-lg p-1 ml-auto shadow-sm">
              <Button
                variant={viewMode === "type" ? "default" : "ghost"}
                size="sm"
                onClick={() => { setViewMode("type"); setSelectedCategories([]); }}
                className="text-xs h-7"
              >
                Por Tipo Inversión
              </Button>
              <Button
                variant={viewMode === "group" ? "default" : "ghost"}
                size="sm"
                onClick={() => { setViewMode("group"); setSelectedCategories([]); }}
                className="text-xs h-7"
              >
                Por Grupo Inversión
              </Button>
            </div>
          </div>

          {/* Resumen de segmentación: cuántos contratos quedan visibles y un
              único botón para limpiar todos los filtros a la vez. */}
          <div className="flex flex-wrap items-center gap-2 text-xs print:hidden">
            <span className="text-muted-foreground">
              Mostrando <span className="font-semibold text-foreground">{kpiSource.length}</span> de {consolidated.length} contratos
            </span>
            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                onClick={() => { setSelectedContractClasses([]); setSelectedStates([]); setSelectedCategories([]); }}
              >
                <FilterX className="h-3 w-3 mr-1" /> Limpiar filtros
              </Button>
            )}
          </div>

          {selectedCategories.length > 0 && (
            <div className="flex items-center gap-2 text-xs print:text-lg text-primary font-medium print:font-bold">
              <Activity className="h-3.5 w-3.5 print:h-5 print:w-5" />
              Mostrando datos de: {selectedCategories.length > 3 ? `${selectedCategories.length} categorías` : selectedCategories.join(', ')}
              <span className="text-muted-foreground">({kpiSource.length} contratos)</span>
            </div>
          )}

          {/* KPI Cards 2x2 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <Card className="border-l-4 border-l-blue-500">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">Inversión Total</CardTitle>
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-blue-100 text-blue-600">
                  <DollarSign className="h-4 w-4" />
                </span>
              </CardHeader>
              <CardContent className="p-3 pt-0">
                <div className="text-2xl font-bold font-mono tracking-tight">
                  {usd(totalInvestment)}
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">Monto contratado (Sin IGV)</p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-green-500">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">Pagado a la Fecha</CardTitle>
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-green-100 text-green-600">
                  <Activity className="h-4 w-4" />
                </span>
              </CardHeader>
              <CardContent className="p-3 pt-0">
                <div className="text-2xl font-bold font-mono tracking-tight text-green-600">
                  {usd(totalPaid)}
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1.5">
                  <span>Pagado (Sin IGV)</span>
                  {totalInvestment > 0 && (
                    <span className="inline-flex items-center rounded-full bg-green-100 px-1.5 py-0.5 text-[10px] font-semibold text-green-700">
                      {percentExecuted.toFixed(1)}% del presupuesto
                    </span>
                  )}
                </p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-orange-500">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">Custodia Total (Ret. + Garantías)</CardTitle>
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-orange-100 text-orange-600">
                  <Lock className="h-4 w-4" />
                </span>
              </CardHeader>
              <CardContent className="p-3 pt-0">
                <div className="text-2xl font-bold font-mono tracking-tight text-orange-600">
                  {usd(totalRetentionAndGuarantees)}
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">Retenciones + Cartas Fianza</p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-slate-400">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  Estado ({filteredByClassConsolidated.length})
                  {selectedStates.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-5 ml-2 text-[10px] px-1.5 text-muted-foreground hover:text-foreground"
                      onClick={() => setSelectedStates([])}
                    >
                      <FilterX className="h-3 w-3 mr-1" /> Limpiar
                    </Button>
                  )}
                </CardTitle>
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                  <FileText className="h-4 w-4" />
                </span>
              </CardHeader>
              <CardContent className="p-3 pt-0">
                <div className="grid grid-cols-3 gap-1 text-center">
                  {(['EJECUCION', 'FINIQUITO', 'CERRADOS'] as const).map(mainState => {
                    const count = statusHierarchy.mainCounts[mainState] || 0;
                    const isActive = selectedStates.includes(mainState);
                    return (
                      <div
                        key={mainState}
                        onClick={() => setSelectedStates(prev =>
                          isActive ? prev.filter(s => s !== mainState) : [...prev, mainState]
                        )}
                        className={cn(
                          "cursor-pointer rounded-md p-2 transition-all border",
                          isActive
                            ? "bg-primary/10 border-primary shadow-sm"
                            : "border-transparent hover:bg-muted"
                        )}
                      >
                        <div className="text-2xl font-bold">{count}</div>
                        <div className="text-[10px] text-muted-foreground leading-tight">{mainState}</div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Executive KPIs — indicadores adicionales */}
          {executiveKpis.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Indicadores adicionales</p>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
                {executiveKpis.map((kpi) => (
                  <div key={kpi.label} className="rounded-lg border bg-card px-3 py-2 shadow-sm">
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide truncate" title={kpi.label}>{kpi.label}</p>
                    <p className="text-base font-bold font-mono tracking-tight mt-0.5">
                      {kpi.format === 'currency'
                        ? usd(kpi.value as number, kpi.decimals)
                        : kpi.format === 'percent'
                        ? `${(kpi.value as number).toFixed(kpi.decimals)}%`
                        : (kpi.value as number).toLocaleString('es-PE', { minimumFractionDigits: kpi.decimals, maximumFractionDigits: kpi.decimals })}
                    </p>
                  </div>
                ))}
              </div>

              {!hasAnySpecializedData && contracts.length > 0 && (
                <div className="p-2 border border-dashed border-muted-foreground/20 rounded-lg text-[11px] text-muted-foreground text-center">
                  KPIs especializados (ej. área, USD/ha, M2) disponibles al incluir hojas <span className="font-mono font-medium">E_arrendamiento</span>, <span className="font-mono font-medium">E_obras</span>, etc. en el Excel
                </div>
              )}
              {hasAnySpecializedData && executiveKpis.length === 0 && contracts.length > 0 && (
                <div className="p-2 border border-dashed border-yellow-300 bg-yellow-50/30 rounded-lg text-[11px] text-muted-foreground text-center">
                  Se detectaron hojas E_ pero ningún KPI configurado coincide con las columnas disponibles.{' '}
                  <a href="/kpis" className="text-primary underline hover:no-underline font-medium">
                    Verifique la configuración de KPIs
                  </a>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Inversión por Tipo chart */}
        <div className="lg:col-span-5">
          <Card className="relative overflow-hidden h-full">
            {selectedCategories.length > 0 && (
              <div className="absolute top-2 right-2 z-10">
                <Button size="sm" variant="secondary" onClick={() => setSelectedCategories([])} className="h-6 text-xs gap-1">
                  <FilterX className="h-3 w-3" /> Limpiar ({selectedCategories.length})
                </Button>
              </div>
            )}
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-base">Inversión por {viewMode === 'type' ? 'Tipo' : 'Grupo'}</CardTitle>
              <CardDescription className="text-xs">
                {selectedCategories.length > 0
                  ? <span className="text-primary font-medium">Filtrado por: {selectedCategories.join(', ')}</span>
                  : "Selecciona una o más categorías para ver detalles"}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <div className="flex flex-col gap-3">
                <div className="h-[230px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={investmentChartData}
                        cx="50%"
                        cy="50%"
                        innerRadius={55}
                        outerRadius={85}
                        paddingAngle={2}
                        dataKey="value"
                        onClick={onPieClick}
                        cursor="pointer"
                      >
                        {investmentChartData.map((entry, index) => (
                          <Cell
                            key={`cell-${index}`}
                            fill={COLORS[index % COLORS.length]}
                            stroke={selectedCategories.includes(entry.name) ? "black" : "none"}
                            strokeWidth={2}
                            className="transition-all duration-300 hover:opacity-80"
                          />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value) => Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' })} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>

                <div className="max-h-[250px] overflow-y-auto pr-2 space-y-2">
                  {investmentChartData.sort((a,b) => b.value - a.value).map((entry, index) => {
                    const color = COLORS[index % COLORS.length];
                    const isSelected = selectedCategories.includes(entry.name);
                    const total = investmentChartData.reduce((acc, curr) => acc + curr.value, 0);
                    const percent = total > 0 ? ((entry.value / total) * 100).toFixed(1) : "0.0";

                    return (
                      <div
                        key={entry.name}
                        onClick={(e) => {
                          if (e.ctrlKey || e.metaKey) {
                            toggleCategory(entry.name);
                          } else {
                            setSelectedCategories(
                              selectedCategories.length === 1 && selectedCategories[0] === entry.name ? [] : [entry.name]
                            );
                          }
                        }}
                        className={cn(
                          "flex items-center justify-between p-2 rounded-lg cursor-pointer transition-all border",
                          isSelected ? "bg-primary/10 border-primary shadow-sm" : "bg-background hover:bg-muted border-transparent"
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <div className="relative">
                            <div className="w-3 h-3 rounded-full" style={{ backgroundColor: color }} />
                            {isSelected && (
                              <div className="absolute -top-1 -right-1 w-2 h-2 bg-primary rounded-full ring-1 ring-white" />
                            )}
                          </div>
                          <span className="text-xs font-medium truncate max-w-[120px]" title={entry.name}>
                            {entry.name}
                          </span>
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-mono font-bold">
                            {entry.value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}
                          </div>
                          <div className="text-[10px] text-muted-foreground">{percent}%</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Estado Operativo (Control Doc): documentos, RFI/RNC, claims y OC por
          contrato, desde la base de datos. Complementa las cifras financieras
          del Excel de arriba. */}
      {operationalError && (
        <Card className="mb-4 border-l-4 border-l-red-500 print:hidden">
          <CardContent className="py-3 text-sm text-red-700">
            No se pudo cargar el Estado Operativo (Control Doc): {operationalError}
          </CardContent>
        </Card>
      )}
      {operational && (
        <Card className="mb-4 border-l-4 border-l-blue-500">
          <CardHeader className="p-4 pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileCheck className="h-4 w-4 text-blue-600" />
              Estado Operativo (Control Doc)
            </CardTitle>
            <CardDescription className="text-xs">
              Documentos, RFI/RNC, claims y órdenes de cambio consolidados por contrato (llave normalizada).
              {hasActiveFilters ? (
                <span className="ml-1 text-primary font-medium">
                  Filtrado — {kpiSource.length} contrato(s) según la segmentación activa.
                </span>
              ) : (
                opNum(operational.sin_contrato?.docs_total) + opNum(operational.sin_contrato?.claims_total) + opNum(operational.sin_contrato?.co_total) > 0 && (
                  <span className="ml-1 text-amber-600">
                    Hay registros sin contrato vinculado — resuélvelos en Proyectos → Vínculos.
                  </span>
                )
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2">
              {(() => { const t = operationalTotals ?? operational.totals; return [
                { label: 'Docs pendientes', value: opNum(t.docs_pend), hint: `${opNum(t.docs_atrasados)} atrasados`, danger: opNum(t.docs_atrasados) > 0 },
                { label: 'RFI', value: `${opNum(t.rfi_pend)}/${opNum(t.rfi_total)}`, hint: `pend. · ${opNum(t.rfi_atrasados)} atrasados`, danger: opNum(t.rfi_atrasados) > 0 },
                { label: 'RNC', value: `${opNum(t.rnc_pend)}/${opNum(t.rnc_total)}`, hint: `pend. · ${opNum(t.rnc_atrasados)} atrasados`, danger: opNum(t.rnc_atrasados) > 0 },
                { label: 'Claims abiertos', value: opNum(t.claims_abiertos), hint: `${opNum(t.claims_total)} en total` },
                { label: 'Órd. de cambio', value: opNum(t.co_total), hint: `${opNum(t.co_aprobadas)} aprobadas` },
                { label: 'OC solicitado', value: opNum(t.co_monto_solicitado).toLocaleString('es-PE'), hint: '' },
                { label: 'OC aprobado', value: opNum(t.co_monto_aprobado).toLocaleString('es-PE'), hint: '' },
              ]; })().map((k) => (
                <div key={k.label} className="border rounded-lg p-3 bg-blue-50/20">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wide">{k.label}</p>
                  <p className={cn('text-lg font-bold font-mono mt-1', k.danger ? 'text-red-600' : '')}>{k.value}</p>
                  {k.hint && <p className="text-[10px] text-muted-foreground">{k.hint}</p>}
                </div>
              ))}
            </div>
            {/* Advertencia de fiabilidad: si el 100% de los documentos
                pendientes figura como atrasado, es probable que se trate de
                registros históricos (FECHA anterior al SLA de {sla} días) más
                que de un atraso operativo real. Se señala en vez de mostrar la
                cifra alarmante sin contexto. */}
            {(() => {
              const t = operationalTotals ?? operational.totals;
              const pend = opNum(t.docs_pend);
              const atras = opNum(t.docs_atrasados);
              if (pend > 0 && atras === pend) {
                return (
                  <div className="mt-2 flex items-start gap-1.5 rounded-md border border-amber-300 bg-amber-50/60 px-2.5 py-1.5 text-[11px] text-amber-700">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span>
                      El 100% de los documentos pendientes aparece como atrasado. Suele deberse a
                      registros históricos (con FECHA anterior al SLA de {opNum(operational.sla_days)} días),
                      no necesariamente a un atraso real. Verifica el mapeo de fechas antes de accionar sobre esta cifra.
                    </span>
                  </div>
                );
              }
              return null;
            })()}
            <p className="text-[11px] text-muted-foreground mt-2">
              Haz clic en un contrato (tablas de abajo) para ver su estado operativo en la ficha.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Saldo de Provisiones Collapsible */}
      {totalProvisions > 0 && (
        <Collapsible open={isBlockOpen('saldo-provisiones')} onOpenChange={() => toggleBlock('saldo-provisiones')}>
          <Card className="mb-4">
            <CardHeader className="flex flex-row items-center justify-between">
              <CollapsibleTrigger asChild>
                <button className="flex items-center gap-2 cursor-pointer hover:opacity-80 transition-opacity">
                  {isBlockOpen('saldo-provisiones') ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <TrendingUp className="h-5 w-5 text-purple-600" />
                      Saldo de Provisiones (Sin IGV US$)
                    </CardTitle>
                    <CardDescription className="text-left">
                      Total: <span className="font-mono font-bold text-purple-700">{totalProvisions.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}</span>
                      <span className="ml-2">({provisionsDetail.length} contratos)</span>
                    </CardDescription>
                  </div>
                </button>
              </CollapsibleTrigger>
            </CardHeader>
            <CollapsibleContent>
              <CardContent>
                <div className="max-h-[400px] overflow-auto border rounded-lg">
                  <Table>
                    <TableHeader className="sticky top-0 bg-background z-10 shadow-sm">
                      <TableRow>
                        <TableHead>Nro Contrato</TableHead>
                        <TableHead>Descripción</TableHead>
                        <TableHead>Proveedor</TableHead>
                        <TableHead className="text-right">Saldo Provisiones</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {provisionsDetail.map((row) => (
                        <TableRow key={row.contractId} className="hover:bg-muted/50">
                          <TableCell className="font-mono text-xs">{row.contractId}</TableCell>
                          <TableCell className="text-xs max-w-[160px] truncate" title={row.description}>{row.description}</TableCell>
                          <TableCell className="text-xs">{row.company}</TableCell>
                          <TableCell className="text-right font-mono text-xs font-medium text-purple-700">
                            {row.provisions.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow className="bg-muted/50 font-bold">
                        <TableCell colSpan={3}>Total Saldo de Provisiones</TableCell>
                        <TableCell className="text-right font-mono text-purple-700">
                          {totalProvisions.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                        </TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                </div>
              </CardContent>
            </CollapsibleContent>
          </Card>
        </Collapsible>
      )}


      {/* Monthly Payments Chart */}
      {monthlyPaymentsData.length > 0 && (
        <Collapsible open={isBlockOpen('pagos-mes-chart')} onOpenChange={() => toggleBlock('pagos-mes-chart')}>
        <Card className="mb-4">
          <CardHeader className="flex flex-row items-center justify-between">
            <CollapsibleTrigger asChild>
              <button className="flex items-center gap-2 cursor-pointer hover:opacity-80 transition-opacity">
                {isBlockOpen('pagos-mes-chart') ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Banknote className="h-5 w-5 text-green-600" />
                    Pagos por Mes
                  </CardTitle>
                  <CardDescription className="text-left">Selecciona una barra para ver el detalle de pagos del periodo</CardDescription>
                </div>
              </button>
            </CollapsibleTrigger>
            {selectedMonth && (
              <Button size="sm" variant="secondary" onClick={() => setSelectedMonth(null)} className="h-6 text-xs gap-1">
                <FilterX className="h-3 w-3" /> Limpiar
              </Button>
            )}
          </CardHeader>
          <CollapsibleContent>
          <CardContent>
            {/* Controles: granularidad temporal, rango de años y escala log
                para que los meses pequeños sean legibles frente a los picos. */}
            <div className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
              <div className="flex items-center gap-1 rounded-lg border bg-background p-1 shadow-sm">
                {([
                  { id: 'month', label: 'Mes' },
                  { id: 'quarter', label: 'Trimestre' },
                  { id: 'year', label: 'Año' },
                ] as const).map(opt => (
                  <Button
                    key={opt.id}
                    variant={paymentsGrouping === opt.id ? 'default' : 'ghost'}
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => setPaymentsGrouping(opt.id)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>

              {paymentsYears.length > 0 && (
                <div className="flex items-center gap-1.5 text-xs">
                  <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                  <label className="sr-only" htmlFor="pagos-desde">Año desde</label>
                  <select
                    id="pagos-desde"
                    aria-label="Año desde"
                    value={paymentsFromYear}
                    onChange={(e) => setPaymentsFromYear(e.target.value)}
                    className="h-7 rounded-md border bg-background px-1.5 text-xs"
                  >
                    <option value="">Desde</option>
                    {paymentsYears.map(y => <option key={y} value={y}>{y}</option>)}
                  </select>
                  <span className="text-muted-foreground">—</span>
                  <label className="sr-only" htmlFor="pagos-hasta">Año hasta</label>
                  <select
                    id="pagos-hasta"
                    aria-label="Año hasta"
                    value={paymentsToYear}
                    onChange={(e) => setPaymentsToYear(e.target.value)}
                    className="h-7 rounded-md border bg-background px-1.5 text-xs"
                  >
                    <option value="">Hasta</option>
                    {paymentsYears.map(y => <option key={y} value={y}>{y}</option>)}
                  </select>
                  {(paymentsFromYear || paymentsToYear) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-1.5 text-[11px] text-muted-foreground"
                      onClick={() => { setPaymentsFromYear(''); setPaymentsToYear(''); }}
                    >
                      <FilterX className="h-3 w-3 mr-1" /> Rango
                    </Button>
                  )}
                </div>
              )}

              <Button
                variant={paymentsLogScale ? 'default' : 'outline'}
                size="sm"
                className="h-7 text-xs ml-auto"
                aria-pressed={paymentsLogScale}
                onClick={() => setPaymentsLogScale(v => !v)}
                title="Escala logarítmica: comprime los picos para que los montos pequeños sean visibles"
              >
                Escala log
              </Button>
            </div>
            <div className="h-[300px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyPaymentsData} margin={{ top: 10, right: 30, left: 20, bottom: 40 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                  <XAxis
                    dataKey="month"
                    tick={{ fontSize: 11 }}
                    angle={-45}
                    textAnchor="end"
                    height={60}
                  />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => `$${(v / 1000).toFixed(0)}k`}
                    scale={paymentsLogScale ? 'log' : 'auto'}
                    domain={paymentsLogScale ? [1, 'dataMax'] : [0, 'dataMax']}
                    allowDataOverflow={paymentsLogScale}
                  />
                  <Tooltip
                    contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                    formatter={(value: any) => [
                      Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' }),
                      'Pagado'
                    ]}
                    labelFormatter={(label) => `Periodo: ${label}`}
                  />
                  <Bar
                    dataKey="monto"
                    radius={[4, 4, 0, 0]}
                    cursor="pointer"
                    onClick={(data: any) => data && setSelectedMonth(data.key)}
                  >
                    {monthlyPaymentsData.map((entry) => (
                      <Cell
                        key={entry.key}
                        fill={selectedMonth === entry.key ? 'hsl(221, 83%, 53%)' : 'hsl(142, 71%, 45%)'}
                        strokeWidth={selectedMonth === entry.key ? 2 : 0}
                        stroke="hsl(221, 83%, 40%)"
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Detail table for selected month */}
            {selectedMonth && selectedMonthDetail.length > 0 && (
              <div className="mt-4 animate-in fade-in slide-in-from-bottom-5 duration-300">
                <h4 className="text-sm font-medium mb-2">
                  Detalle: <span className="text-primary">{monthlyPaymentsData.find(m => m.key === selectedMonth)?.month}</span>
                  <span className="text-muted-foreground ml-2 text-xs">({selectedMonthDetail.length} contratos)</span>
                </h4>
                <div className="max-h-[300px] overflow-auto border rounded-lg">
                  <Table>
                    <TableHeader className="sticky top-0 bg-background z-10 shadow-sm">
                      <TableRow>
                        <TableHead>Nro Contrato</TableHead>
                        <TableHead>Descripción</TableHead>
                        <TableHead>Proveedor</TableHead>
                        <TableHead className="text-right">Monto Pagado</TableHead>
                        <TableHead className="text-center">% Acumulado</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selectedMonthDetail.map((d) => {
                        const pctAcum = d.totalAmount > 0 ? (d.totalPaid / d.totalAmount) * 100 : 0;
                        return (
                        <TableRow key={d.contractId} className="cursor-pointer hover:bg-muted/50" onClick={() => setSelectedContractId(d.contractId)}>
                          <TableCell className="font-mono text-xs font-bold">{d.contractId}</TableCell>
                          <TableCell className="text-xs text-muted-foreground max-w-[160px] truncate" title={d.description}>{d.description}</TableCell>
                          <TableCell className="text-xs">{d.company}</TableCell>
                          <TableCell className="text-right font-mono text-xs text-green-600">
                            {d.monto.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                          </TableCell>
                          <TableCell className="text-center">
                            <div className="flex items-center justify-center gap-2">
                              <div className="w-16 h-2 bg-secondary rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-blue-500 transition-all duration-500"
                                  style={{ width: `${Math.min(pctAcum, 100)}%` }}
                                />
                              </div>
                              <span className="font-mono text-xs text-blue-600 font-medium">{pctAcum.toFixed(1)}%</span>
                            </div>
                          </TableCell>
                        </TableRow>
                        );
                      })}
                    </TableBody>
                    <TableFooter className="bg-primary/5 font-bold">
                      <TableRow>
                        <TableCell colSpan={3}>Total</TableCell>
                        <TableCell className="text-right font-mono text-green-700">
                          {selectedMonthDetail.reduce((a, b) => a + b.monto, 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                        </TableCell>
                        <TableCell></TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                </div>
              </div>
            )}
          </CardContent>
          </CollapsibleContent>
        </Card>
        </Collapsible>
      )}

      {/* Filtered Contracts Detail Section */}
      {selectedCategories.length > 0 && (
        <div ref={scrollRef} className="animate-in fade-in slide-in-from-bottom-10 duration-700">
          <div className="flex items-center gap-2 mb-4">
             <ChevronDown className="h-5 w-5 text-primary animate-bounce" />
             <h3 className="text-2xl font-heading font-bold">
               Contratos Padre en: <span className="text-primary">{selectedCategories.length > 3 ? `${selectedCategories.length} categorías seleccionadas` : selectedCategories.join(', ')}</span>
             </h3>
          </div>

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[500px] overflow-auto">
                <Table>
                  <TableHeader className="sticky top-0 bg-background z-10 shadow-sm">
                    <TableRow>
                      <TableHead>Contrato Padre</TableHead>
                      <TableHead>Descripción (Primigenio)</TableHead>
                      <TableHead>Clase</TableHead>
                      <TableHead className="text-right">Monto Total</TableHead>
                      <TableHead className="text-right">Pagado Total</TableHead>
                      <TableHead className="text-center">% Pagado</TableHead>
                      <TableHead className="text-right">Custodia Total</TableHead>
                      <TableHead>Estado</TableHead>
                      <TableHead></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredConsolidatedContracts.map((c) => {
                       const mainContract = c.items.find(i => i.addendumId === '0') || c.items[0];
                       // Find which class triggered the inclusion if needed, but let's just show main class
                       const contractClass = mainContract?.contractClass || 'Sin Clase';
                       const percentPaid = c.totalAmount > 0 ? (c.totalPaid / c.totalAmount) * 100 : 0;
                       
                       return (
                      <TableRow 
                        key={c.contractId} 
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => setSelectedContractId(c.contractId)}
                      >
                        <TableCell className="font-mono text-xs font-bold">{c.contractId}</TableCell>
                        <TableCell className="text-xs text-muted-foreground max-w-[160px] truncate" title={mainContract?.description}>
                          {mainContract?.description || 'Sin descripción'}
                        </TableCell>
                         <TableCell>
                          <Badge variant="secondary" className="text-[10px] whitespace-nowrap">{contractClass}</Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs">
                          {c.totalAmount.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-green-600">
                          {c.totalPaid.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                        </TableCell>
                        <TableCell className="text-center">
                          <div className="flex items-center justify-center gap-2">
                            <div className="w-16 h-2 bg-secondary rounded-full overflow-hidden">
                              <div
                                className="h-full bg-blue-500 transition-all duration-500"
                                style={{ width: `${Math.min(percentPaid, 100)}%` }}
                              />
                            </div>
                            <span className="font-mono text-xs text-blue-600 font-medium">{percentPaid.toFixed(1)}%</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-orange-600">
                          {(c.totalRetention + c.totalGuarantees).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">{c.state}</Badge>
                        </TableCell>
                        <TableCell>
                           <Button size="icon" variant="ghost" className="h-6 w-6">
                             <ArrowRight className="h-4 w-4" />
                           </Button>
                        </TableCell>
                      </TableRow>
                    )})}
                    {filteredConsolidatedContracts.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={9} className="text-center h-24 text-muted-foreground">
                          No se encontraron contratos para estas categorías.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                  {filteredConsolidatedContracts.length > 0 && (
                    <TableFooter className="bg-primary/5 font-bold">
                      <TableRow>
                        <TableCell colSpan={3}>Total ({filteredConsolidatedContracts.length} contratos)</TableCell>
                        <TableCell className="text-right font-mono">
                          {filteredConsolidatedContracts.reduce((a, b) => a + b.totalAmount, 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                        </TableCell>
                        <TableCell className="text-right font-mono text-green-700">
                          {filteredConsolidatedContracts.reduce((a, b) => a + b.totalPaid, 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                        </TableCell>
                        <TableCell className="text-center">
                          {(() => {
                            const totalAmt = filteredConsolidatedContracts.reduce((a, b) => a + b.totalAmount, 0);
                            const totalPaidAmt = filteredConsolidatedContracts.reduce((a, b) => a + b.totalPaid, 0);
                            const pct = totalAmt > 0 ? (totalPaidAmt / totalAmt) * 100 : 0;
                            return (
                              <div className="flex items-center justify-center gap-2">
                                <div className="w-16 h-2 bg-secondary rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-blue-600 transition-all duration-500"
                                    style={{ width: `${Math.min(pct, 100)}%` }}
                                  />
                                </div>
                                <span className="font-mono text-blue-700">{pct.toFixed(1)}%</span>
                              </div>
                            );
                          })()}
                        </TableCell>
                        <TableCell className="text-right font-mono text-orange-700">
                          {filteredConsolidatedContracts.reduce((a, b) => a + b.totalRetention + b.totalGuarantees, 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}
                        </TableCell>
                        <TableCell colSpan={2}></TableCell>
                      </TableRow>
                    </TableFooter>
                  )}
                </Table>
              </div>
            </CardContent>
          </Card>

          {/* Inline Contract Detail Cards for Group Printing */}
          {filteredConsolidatedContracts.length > 0 && (
            <Collapsible open={isBlockOpen('inline-details-section')} onOpenChange={() => toggleBlock('inline-details-section')}>
              <div className="mt-6">
                <CollapsibleTrigger asChild>
                  <button className="flex items-center gap-2 mb-4 cursor-pointer hover:opacity-80 transition-opacity print:hidden">
                    {isBlockOpen('inline-details-section') ? <ChevronDown className="h-5 w-5" /> : <ChevronRight className="h-5 w-5" />}
                    <h3 className="text-xl font-heading font-bold">
                      Detalle Completo de Contratos ({filteredConsolidatedContracts.length})
                    </h3>
                    <Badge variant="secondary" className="ml-2">
                      <Printer className="h-3 w-3 mr-1" /> Para impresion
                    </Badge>
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="space-y-6 print:space-y-4">
                    {filteredConsolidatedContracts.map((contract) => (
                      <Card key={contract.contractId} className="print:break-inside-avoid print:shadow-none print:border overflow-hidden">
                        <CardContent className="p-0">
                          {renderContractDetailCard(contract, `inline-${contract.contractId}-`)}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </CollapsibleContent>
              </div>
            </Collapsible>
          )}

        </div>
      )}

      {/* Detailed Contract Modal/Dialog */}
      <Dialog open={!!selectedContractId} onOpenChange={(open) => !open && setSelectedContractId(null)}>
        <DialogContent className="max-w-7xl max-h-[90vh] overflow-y-auto print:max-w-full print:max-h-full print:h-auto print:overflow-visible">
          <DialogHeader className="print:hidden">
            <DialogTitle className="text-2xl font-heading flex items-center gap-2">
              <FileText className="h-6 w-6 text-primary" />
              Detalle Contrato Padre: {selectedContractId}
            </DialogTitle>
            <DialogDescription>
               Vista consolidada y desglose por adendas
            </DialogDescription>
          </DialogHeader>

          {selectedContractDetails && renderContractDetailCard(selectedContractDetails)}
        </DialogContent>
      </Dialog>
    </Layout>
  );
}
