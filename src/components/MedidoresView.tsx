/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { db } from '../services/database';
import { isSupabaseConfigured } from '../services/supabaseClient';
import { EstadoMedidor, Medidor, PlanFinanciamiento } from '../types';
import { formatGs, validarNumeroMedidor } from '../services/billingRules';
import {
  obtenerMesSiguienteYYYYMM,
  calcularPlanCuotaConexion,
  extraerAnticipoDePlan,
} from '../services/facturacionHelpers';
import {
  ZONAS_AGUATERIA_SECTOR,
  ZONA_AGUATERIA_DEFAULT,
  resolverZonaParaEdicion,
} from '../config/aguateriaConfig';
import {
  Droplets,
  Search,
  Filter,
  ChevronLeft,
  ChevronRight,
  Eye,
  Camera,
  CreditCard,
  X,
  AlertTriangle,
  Scissors,
  CheckCircle2,
  Plus,
  Edit2,
  Trash2,
  AlertCircle,
  MapPin,
  User,
  RotateCcw,
  Loader2,
  FileText,
} from 'lucide-react';
import { ModalRegistrarReconexion } from './ModalRegistrarReconexion';
import { descargarContratoServer } from '../services/apiPdfService';

interface MedidoresViewProps {
  onGoToLectura?: (medidorNum: number) => void;
  onGoToCaja?: (medidorId: string) => void;
  initialClienteIdFiltro?: string | null;
}

export const MedidoresView: React.FC<MedidoresViewProps> = ({
  onGoToLectura,
  onGoToCaja,
  initialClienteIdFiltro = null,
}) => {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [estadoFiltro, setEstadoFiltro] = useState<EstadoMedidor | 'todos'>('todos');
  const [zonaFiltro, setZonaFiltro] = useState<string>('todas');
  const [clienteFiltroId, setClienteFiltroId] = useState<string>(initialClienteIdFiltro || 'todos');
  const [selectedMedidorId, setSelectedMedidorId] = useState<string | null>(null);

  // Modales
  const [showAddModal, setShowAddModal] = useState(false);
  const [medidorParaEditar, setMedidorParaEditar] = useState<Medidor | null>(null);
  const [medidorParaEliminar, setMedidorParaEliminar] = useState<
    (Medidor & { clienteNombre?: string }) | null
  >(null);

  // Formulario nuevo medidor
  const [nuevoNumero, setNuevoNumero] = useState('');
  const [nuevoClienteId, setNuevoClienteId] = useState('');
  const [nuevaDireccion, setNuevaDireccion] = useState('');
  const [nuevaZona, setNuevaZona] = useState<string>(ZONA_AGUATERIA_DEFAULT);
  const [nuevaLat, setNuevaLat] = useState('-25.3400');
  const [nuevaLng, setNuevaLng] = useState('-57.5100');
  const [nuevaFechaInst, setNuevaFechaInst] = useState(new Date().toISOString().split('T')[0]);
  const [nuevoLote, setNuevoLote] = useState('');
  const [nuevaManzana, setNuevaManzana] = useState('');
  const [nuevaCedulaCatastral, setNuevaCedulaCatastral] = useState('');
  const [generarPlanConexion, setGenerarPlanConexion] = useState(false);
  const [montoTotalConexion, setMontoTotalConexion] = useState('');
  const [anticipoConexion, setAnticipoConexion] = useState('');
  const [cantidadCuotasConexion, setCantidadCuotasConexion] = useState('6');
  const [periodoInicioConexion, setPeriodoInicioConexion] = useState(() =>
    obtenerMesSiguienteYYYYMM()
  );

  // Formulario editar medidor
  const [editDireccion, setEditDireccion] = useState('');
  const [editZona, setEditZona] = useState('');
  const [editLat, setEditLat] = useState('');
  const [editLng, setEditLng] = useState('');
  const [editEstado, setEditEstado] = useState<EstadoMedidor>('activo');
  const [editLote, setEditLote] = useState('');
  const [editManzana, setEditManzana] = useState('');
  const [editCedulaCatastral, setEditCedulaCatastral] = useState('');
  const [generandoContratoDetalle, setGenerandoContratoDetalle] = useState(false);

  const [errorModal, setErrorModal] = useState<string | null>(null);
  const [errorEliminarModal, setErrorEliminarModal] = useState<string | null>(null);
  const [errorVista, setErrorVista] = useState<string | null>(null);
  const [mensajeExito, setMensajeExito] = useState<string | null>(null);
  const [guardando, setGuardando] = useState<boolean>(false);
  const [eliminando, setEliminando] = useState<boolean>(false);
  const [toast, setToast] = useState<{ tipo: 'success' | 'error'; texto: string } | null>(null);
  const [, setRefreshTrigger] = useState<number>(0);
  const [confirmandoRetiroDetalle, setConfirmandoRetiroDetalle] = useState(false);
  const [procesandoRetiroDetalle, setProcesandoRetiroDetalle] = useState(false);
  const [medidorReconexionId, setMedidorReconexionId] = useState<string | null>(null);

  // Editar / Anular plan de financiamiento desde Detalle
  const [planParaEditar, setPlanParaEditar] = useState<PlanFinanciamiento | null>(null);
  const [editPlanMontoTotal, setEditPlanMontoTotal] = useState('');
  const [editPlanAnticipo, setEditPlanAnticipo] = useState('');
  const [editPlanCuotas, setEditPlanCuotas] = useState('');
  const [editPlanPeriodoInicio, setEditPlanPeriodoInicio] = useState('');
  const [errorEditPlan, setErrorEditPlan] = useState<string | null>(null);
  const [guardandoPlan, setGuardandoPlan] = useState(false);

  const [planParaAnular, setPlanParaAnular] = useState<PlanFinanciamiento | null>(null);
  const [motivoAnulacionPlan, setMotivoAnulacionPlan] = useState('');
  const [errorAnularPlan, setErrorAnularPlan] = useState<string | null>(null);
  const [anulandoPlan, setAnulandoPlan] = useState(false);

  useEffect(() => {
    const unsubscribe = db.subscribe(() => {
      setRefreshTrigger((k) => k + 1);
    });
    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const mostrarToast = (tipo: 'success' | 'error', texto: string) => {
    setToast({ tipo, texto });
  };

  // 50 registros por página
  const limit = 50;

  // Obtener clientes para filtros y asignaciones
  const clientesList = db.getClientes({ limit: 50 }).clientes;

  // Filtrado
  const data = db.getMedidores({
    page,
    limit,
    estado: estadoFiltro,
    zona: zonaFiltro,
    search: clienteFiltroId !== 'todos' ? '' : search,
  });

  // Si hay filtro por cliente específico, filtrar sobre los medidores
  let medidoresDisplay = data.medidores;
  let totalDisplay = data.total;
  let totalPagesDisplay = data.totalPages;

  if (clienteFiltroId !== 'todos') {
    const medidoresCliente = db.getMedidoresParaMapa().filter((m) => m.id && db.getMedidorDetalle(m.id)?.cliente?.id === clienteFiltroId);
    medidoresDisplay = data.medidores.filter((m) => m.cliente_id === clienteFiltroId);
    totalDisplay = medidoresCliente.length;
    totalPagesDisplay = Math.ceil(totalDisplay / limit) || 1;
  }

  const medidorDetalle = selectedMedidorId ? db.getMedidorDetalle(selectedMedidorId) : null;

  const handleAbrirCrear = () => {
    setNuevoNumero('');
    setNuevaDireccion('');
    setNuevaZona(ZONA_AGUATERIA_DEFAULT);
    setNuevaLat('-25.3400');
    setNuevaLng('-57.5100');
    setNuevaFechaInst(new Date().toISOString().split('T')[0]);
    setNuevoLote('');
    setNuevaManzana('');
    setNuevaCedulaCatastral('');
    setGenerarPlanConexion(false);
    setMontoTotalConexion('');
    setAnticipoConexion('');
    setCantidadCuotasConexion('6');
    setPeriodoInicioConexion(obtenerMesSiguienteYYYYMM());
    if (clientesList.length > 0) {
      setNuevoClienteId(clienteFiltroId !== 'todos' ? clienteFiltroId : clientesList[0].id);
    }
    setErrorModal(null);
    setShowAddModal(true);
  };

  const calculoPlanConexion = generarPlanConexion
    ? calcularPlanCuotaConexion({
        montoTotal: montoTotalConexion,
        anticipo: anticipoConexion,
        cantidadCuotas: cantidadCuotasConexion,
        periodoInicio: periodoInicioConexion,
      })
    : null;

  const calculoEditPlan = planParaEditar
    ? calcularPlanCuotaConexion({
        montoTotal: editPlanMontoTotal,
        anticipo: editPlanAnticipo,
        cantidadCuotas: editPlanCuotas,
        periodoInicio: editPlanPeriodoInicio,
        tipo: planParaEditar.tipo,
      })
    : null;

  const handleAbrirEditarPlan = (plan: PlanFinanciamiento) => {
    setPlanParaEditar(plan);
    setEditPlanMontoTotal(String(plan.monto_total));
    const anticipoDetectado = extraerAnticipoDePlan(plan);
    setEditPlanAnticipo(anticipoDetectado > 0 ? String(anticipoDetectado) : '');
    setEditPlanCuotas(String(plan.cantidad_cuotas));
    setEditPlanPeriodoInicio(plan.periodo_inicio);
    setErrorEditPlan(null);
  };

  const handleGuardarEdicionPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planParaEditar || guardandoPlan) return;
    setErrorEditPlan(null);

    if (!calculoEditPlan || !calculoEditPlan.valido) {
      setErrorEditPlan(
        calculoEditPlan?.error || 'Revisá los datos del plan de financiamiento.'
      );
      return;
    }

    setGuardandoPlan(true);
    try {
      const actualizado = await db.actualizarPlanFinanciamientoAsync(planParaEditar.id, {
        montoTotal: editPlanMontoTotal,
        anticipo: editPlanAnticipo,
        cantidadCuotas: editPlanCuotas,
        periodoInicio: editPlanPeriodoInicio,
        tipo: planParaEditar.tipo,
      });

      if (isSupabaseConfigured) {
        await db.loadFromSupabase({ force: true });
      }

      const okMsg = `Plan actualizado: ${actualizado.cantidad_cuotas} cuotas de ${formatGs(actualizado.monto_cuota)}.`;
      setMensajeExito(okMsg);
      mostrarToast('success', okMsg);
      setPlanParaEditar(null);
    } catch (err: any) {
      setErrorEditPlan(err?.message || 'Error al actualizar el plan.');
    } finally {
      setGuardandoPlan(false);
    }
  };

  const handleAbrirAnularPlan = (plan: PlanFinanciamiento) => {
    setPlanParaAnular(plan);
    setMotivoAnulacionPlan('');
    setErrorAnularPlan(null);
  };

  const handleConfirmarAnularPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planParaAnular || anulandoPlan) return;
    setErrorAnularPlan(null);

    setAnulandoPlan(true);
    try {
      await db.anularPlanFinanciamientoAsync(planParaAnular.id, motivoAnulacionPlan);

      if (isSupabaseConfigured) {
        await db.loadFromSupabase({ force: true });
      }

      const okMsg = 'Plan de financiamiento anulado correctamente. No se incluirá en próximas boletas.';
      setMensajeExito(okMsg);
      mostrarToast('success', okMsg);
      setPlanParaAnular(null);
    } catch (err: any) {
      setErrorAnularPlan(err?.message || 'Error al anular el plan.');
    } finally {
      setAnulandoPlan(false);
    }
  };

  const handleAbrirEditar = (m: Medidor) => {
    setMedidorParaEditar(m);
    setEditDireccion(m.direccion);
    setEditZona(resolverZonaParaEdicion(m.zona));
    setEditLat(String(m.latitud));
    setEditLng(String(m.longitud));
    setEditEstado(m.estado);
    setEditLote(m.lote || '');
    setEditManzana(m.manzana || '');
    setEditCedulaCatastral(m.cedula_catastral || '');
    setErrorModal(null);
  };

  const handleCrearMedidor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardando) return;
    setErrorModal(null);

    const tarifa = db.getTarifasVigentes();
    const medidoresTotal = db.getMedidoresParaMapa();
    const numerosExistentes = new Set(medidoresTotal.map((m) => m.numero_medidor));

    // Validación estricta con pure logic
    const validacion = validarNumeroMedidor(
      nuevoNumero,
      numerosExistentes,
      tarifa.max_numero_medidor,
      medidoresTotal.length
    );

    if (!validacion.valido || !validacion.numero) {
      setErrorModal(validacion.error || 'Número de medidor inválido');
      return;
    }

    if (!nuevoClienteId) {
      setErrorModal('El cliente debe estar creado previamente. Seleccione un cliente titular.');
      return;
    }

    if (!nuevaDireccion.trim()) {
      setErrorModal('Debe ingresar la dirección del terreno.');
      return;
    }

    if (generarPlanConexion && (!calculoPlanConexion || !calculoPlanConexion.valido)) {
      setErrorModal(
        calculoPlanConexion?.error || 'Revisá los datos del plan de cuota de conexión.'
      );
      return;
    }

    setGuardando(true);
    try {
      await db.agregarMedidorAsync(
        {
          cliente_id: nuevoClienteId,
          numero_medidor: validacion.numero,
          fecha_instalacion: nuevaFechaInst || new Date().toISOString().split('T')[0],
          direccion: nuevaDireccion.trim(),
          zona: nuevaZona,
          latitud: parseFloat(nuevaLat) || -25.34,
          longitud: parseFloat(nuevaLng) || -57.51,
          estado: 'activo',
          lote: nuevoLote.trim() || null,
          manzana: nuevaManzana.trim() || null,
          cedula_catastral: nuevaCedulaCatastral.trim() || null,
        },
        generarPlanConexion
          ? {
              planCuotaConexion: {
                montoTotal: montoTotalConexion,
                anticipo: anticipoConexion,
                cantidadCuotas: cantidadCuotasConexion,
                periodoInicio: periodoInicioConexion,
              },
            }
          : undefined
      );

      if (isSupabaseConfigured) {
        await db.loadFromSupabase({ force: true });
      }

      const okMsg =
        generarPlanConexion && calculoPlanConexion?.valido
          ? `Medidor N° ${validacion.numero} asignado con plan de ${calculoPlanConexion.cantidadCuotas} cuotas de ${formatGs(calculoPlanConexion.montoCuota)}.`
          : `Medidor N° ${validacion.numero} asignado y registrado correctamente.`;
      setMensajeExito(okMsg);
      mostrarToast('success', okMsg);
      setShowAddModal(false);
    } catch (err: any) {
      setErrorModal(err?.message || 'Error al guardar el medidor.');
    } finally {
      setGuardando(false);
    }
  };

  const handleGuardarEdicion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!medidorParaEditar || guardando) return;
    setErrorModal(null);

    if (!editDireccion.trim()) {
      setErrorModal('Debe ingresar la dirección del terreno.');
      return;
    }

    setGuardando(true);
    try {
      await db.actualizarMedidorAsync(medidorParaEditar.id, {
        direccion: editDireccion.trim(),
        zona: editZona,
        latitud: parseFloat(editLat) || medidorParaEditar.latitud,
        longitud: parseFloat(editLng) || medidorParaEditar.longitud,
        estado: editEstado,
        lote: editLote.trim() || null,
        manzana: editManzana.trim() || null,
        cedula_catastral: editCedulaCatastral.trim() || null,
      });

      if (isSupabaseConfigured) {
        await db.loadFromSupabase({ force: true });
      }

      const okMsg = `Medidor N° ${medidorParaEditar.numero_medidor} actualizado correctamente.`;
      setMensajeExito(okMsg);
      mostrarToast('success', okMsg);
      setMedidorParaEditar(null);
    } catch (err: any) {
      setErrorModal(err?.message || 'Error al actualizar el medidor.');
    } finally {
      setGuardando(false);
    }
  };

  const handleConfirmarEliminar = async () => {
    if (!medidorParaEliminar || eliminando) return;
    setErrorEliminarModal(null);
    setErrorVista(null);
    setEliminando(true);

    try {
      await db.eliminarMedidorAsync(medidorParaEliminar.id);

      if (isSupabaseConfigured) {
        await db.loadFromSupabase({ force: true });
      }

      const numEliminado = medidorParaEliminar.numero_medidor;
      if (selectedMedidorId === medidorParaEliminar.id) {
        setSelectedMedidorId(null);
      }
      setMedidorParaEliminar(null);
      const okMsg = `Medidor N° ${numEliminado} eliminado del padrón.`;
      setMensajeExito(okMsg);
      mostrarToast('success', okMsg);
    } catch (err: any) {
      setErrorEliminarModal(err?.message || 'Error al eliminar el medidor.');
    } finally {
      setEliminando(false);
    }
  };

  const handleConfirmarRetiroDetalle = async (medidor: Medidor) => {
    setErrorVista(null);
    setProcesandoRetiroDetalle(true);
    try {
      await db.confirmarCorteFisicoAsync(medidor.id);
      setConfirmandoRetiroDetalle(false);
      setMensajeExito(`Retiro físico registrado para Medidor N° ${medidor.numero_medidor}. Estado actualizado a CORTADO.`);
    } catch (err: any) {
      setErrorVista(err?.message || 'Error al registrar retiro físico del medidor.');
    } finally {
      setProcesandoRetiroDetalle(false);
    }
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl shadow-lg border text-xs font-bold flex items-center gap-2.5 ${
            toast.tipo === 'success'
              ? 'bg-emerald-900 text-white border-emerald-700'
              : 'bg-red-900 text-white border-red-700'
          }`}
        >
          {toast.tipo === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-300 shrink-0" />
          )}
          <span className="flex-1">{toast.texto}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Cerrar notificación"
            className="opacity-75 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-stone-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-stone-900">Listado de Medidores</h1>
          <p className="text-sm text-stone-600">
            {totalDisplay.toLocaleString('es-PY')} medidores registrados. Cada medidor es una unidad de negocio independiente con su propio ciclo y deuda.
          </p>
        </div>
        <button
          type="button"
          onClick={handleAbrirCrear}
          className="px-4 py-2 bg-stone-900 hover:bg-stone-800 text-white font-bold text-xs rounded-lg shadow-xs flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Registrar Nuevo Medidor</span>
        </button>
      </div>

      {mensajeExito && (
        <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-900 text-sm font-semibold flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>{mensajeExito}</span>
          </div>
          <button
            type="button"
            onClick={() => setMensajeExito(null)}
            className="text-xs text-emerald-800 hover:underline"
          >
            Cerrar
          </button>
        </div>
      )}

      {errorVista && (
        <div className="p-4 bg-red-50 border border-red-300 rounded-xl text-red-900 text-sm font-semibold flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
            <span>{errorVista}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorVista(null)}
            className="text-xs text-red-800 hover:underline"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Barra de Filtros y Búsqueda */}
      <div className="bg-white p-4 rounded-xl border border-stone-200 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar por N° Medidor, Titular o Terreno..."
              className="w-full pl-10 pr-4 py-2 bg-stone-50 border border-stone-300 rounded-lg text-sm text-stone-900 focus:outline-hidden focus:border-blue-600 focus:bg-white"
            />
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
          </div>

          {/* Filtros por Cliente y Zona */}
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="flex items-center gap-1.5 text-xs">
              <span className="font-bold text-stone-500">Cliente:</span>
              <select
                value={clienteFiltroId}
                onChange={(e) => {
                  setClienteFiltroId(e.target.value);
                  setPage(1);
                }}
                className="p-1.5 bg-stone-50 border border-stone-300 rounded-md text-xs font-semibold max-w-[160px] truncate"
              >
                <option value="todos">Todos los clientes</option>
                {clientesList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre_completo}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <span className="font-bold text-stone-500">Zona:</span>
              <select
                value={zonaFiltro}
                onChange={(e) => {
                  setZonaFiltro(e.target.value);
                  setPage(1);
                }}
                className="p-1.5 bg-stone-50 border border-stone-300 rounded-md text-xs font-semibold"
              >
                <option value="todas">Todas las zonas</option>
                {ZONAS_AGUATERIA_SECTOR.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-stone-600">
            <span>
              Pág. <b>{page}</b> de <b>{totalPagesDisplay}</b> ({totalDisplay} medidores)
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="p-1.5 bg-stone-100 hover:bg-stone-200 rounded-md disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPagesDisplay, p + 1))}
              disabled={page >= totalPagesDisplay}
              className="p-1.5 bg-stone-100 hover:bg-stone-200 rounded-md disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Botones de Filtro por Estado */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-stone-100 text-xs">
          <span className="font-semibold text-stone-500 mr-1 flex items-center gap-1">
            <Filter className="w-3.5 h-3.5" /> Estado:
          </span>
          {(['todos', 'activo', 'moroso', 'pendiente_corte', 'cortado', 'retirado'] as const).map(
            (est) => (
              <button
                key={est}
                type="button"
                onClick={() => {
                  setEstadoFiltro(est);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-md font-semibold capitalize transition-all ${
                  estadoFiltro === est
                    ? est === 'activo'
                      ? 'bg-emerald-600 text-white'
                      : est === 'moroso'
                      ? 'bg-amber-600 text-white'
                      : est === 'pendiente_corte' || est === 'cortado'
                      ? 'bg-red-600 text-white'
                      : 'bg-stone-900 text-white'
                    : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                }`}
              >
                {est.replace('_', ' ')}
              </button>
            )
          )}
        </div>
      </div>

      {/* Tabla de Medidores */}
      <div className="bg-white rounded-xl border border-stone-200 overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-stone-50 border-b border-stone-200 text-stone-600 font-bold uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">N° Medidor</th>
                <th className="px-4 py-3">Titular / Cliente</th>
                <th className="px-4 py-3">Dirección del Terreno</th>
                <th className="px-4 py-3">Zona</th>
                <th className="px-4 py-3">Estado</th>
                <th className="px-4 py-3 text-right">Deuda Pendiente</th>
                <th className="px-4 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {medidoresDisplay.map((m) => (
                <tr key={m.id} className="hover:bg-stone-50 transition-colors">
                  <td className="px-4 py-3 font-mono font-bold text-stone-900 text-sm">
                    #{m.numero_medidor}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-semibold text-stone-900 block">{m.clienteNombre}</span>
                    <span className="text-[10px] text-stone-500">CI: {m.clienteDoc}</span>
                  </td>
                  <td className="px-4 py-3 text-stone-600 max-w-xs truncate">{m.direccion}</td>
                  <td className="px-4 py-3 text-stone-600">{m.zona}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full font-bold uppercase text-[10px] ${
                        m.estado === 'activo'
                          ? 'bg-emerald-100 text-emerald-800'
                          : m.estado === 'moroso'
                          ? 'bg-amber-100 text-amber-800'
                          : m.estado === 'pendiente_corte'
                          ? 'bg-red-100 text-red-800 border border-red-300'
                          : m.estado === 'cortado'
                          ? 'bg-red-50 text-red-700'
                          : 'bg-stone-100 text-stone-600'
                      }`}
                    >
                      {m.estado.replace('_', ' ')}
                    </span>
                    {m.mora_congelada !== null && m.mora_congelada > 0 && (
                      <span className="block text-[9px] text-red-600 mt-0.5">Mora congelada</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <span
                      className={`font-black ${
                        m.deudaTotal > 0 ? 'text-red-600' : 'text-emerald-700'
                      }`}
                    >
                      {formatGs(m.deudaTotal)}
                    </span>
                    {m.facturasPendientes > 0 && (
                      <span className="block text-[10px] text-stone-500">
                        {m.facturasPendientes} {m.facturasPendientes === 1 ? 'boleta' : 'boletas'}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedMedidorId(m.id)}
                        className="p-1.5 bg-stone-100 hover:bg-stone-200 text-stone-800 rounded-md"
                        title="Ver detalle del medidor"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleAbrirEditar(m)}
                        className="p-1.5 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-md"
                        title="Editar datos del medidor"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setErrorEliminarModal(null);
                          setMedidorParaEliminar(m);
                        }}
                        className="p-1.5 bg-stone-100 hover:bg-red-50 text-stone-500 hover:text-red-700 rounded-md"
                        title="Dar de baja / eliminar medidor"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>

                      {onGoToLectura && (
                        <button
                          type="button"
                          onClick={() => onGoToLectura(m.numero_medidor)}
                          className="p-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-md"
                          title="Cargar lectura a este medidor"
                        >
                          <Camera className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {onGoToCaja && (
                        <button
                          type="button"
                          onClick={() => onGoToCaja(m.id)}
                          className="p-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-md"
                          title="Cobrar en caja"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Registrar Nuevo Medidor */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form
            noValidate
            onSubmit={handleCrearMedidor}
            className="bg-white rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-stone-200 pb-3">
              <div>
                <span className="text-xs uppercase font-bold text-stone-500">Nueva Unidad</span>
                <h3 className="font-bold text-stone-900 text-base">Registrar Nuevo Medidor</h3>
              </div>
              <button
                type="button"
                disabled={guardando}
                onClick={() => setShowAddModal(false)}
                className="text-stone-400 hover:text-stone-700 disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorModal && (
              <div className="p-3 bg-red-50 border border-red-300 rounded-xl text-red-900 text-xs font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{errorModal}</span>
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-stone-700 block mb-1">
                  N° de Medidor (1 a 1000) *
                </label>
                <input
                  type="text"
                  required
                  value={nuevoNumero}
                  onChange={(e) => setNuevoNumero(e.target.value)}
                  placeholder="Ej: 850 (sin ceros adelante, sin decimales)"
                  className="w-full p-2.5 bg-stone-50 border border-stone-300 rounded-lg text-sm font-bold text-stone-900"
                />
                <span className="text-[10px] text-stone-500 block mt-0.5">
                  Entero único entre 1 y {db.getTarifasVigentes().max_numero_medidor}. No acepta '05' ni '12.5'.
                </span>
              </div>

              <div>
                <label className="font-bold text-stone-700 block mb-1">Cliente Titular Asignado *</label>
                <select
                  required
                  value={nuevoClienteId}
                  onChange={(e) => setNuevoClienteId(e.target.value)}
                  className="w-full p-2.5 bg-stone-50 border border-stone-300 rounded-lg text-xs font-semibold text-stone-900"
                >
                  <option value="">-- Seleccione un cliente registrado --</option>
                  {clientesList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre_completo} (CI: {c.documento})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-bold text-stone-700 block mb-1">Dirección del Terreno / Inmueble *</label>
                <input
                  type="text"
                  required
                  value={nuevaDireccion}
                  onChange={(e) => setNuevaDireccion(e.target.value)}
                  placeholder="Ej: SAN GABRIEL, Calle Principal - Lote 14"
                  className="w-full p-2.5 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label htmlFor="nuevo-lote" className="font-bold text-stone-700 block mb-1">
                    Lote
                  </label>
                  <input
                    id="nuevo-lote"
                    type="text"
                    value={nuevoLote}
                    onChange={(e) => setNuevoLote(e.target.value)}
                    placeholder="Ej: 14"
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="nueva-manzana" className="font-bold text-stone-700 block mb-1">
                    Manzana
                  </label>
                  <input
                    id="nueva-manzana"
                    type="text"
                    value={nuevaManzana}
                    onChange={(e) => setNuevaManzana(e.target.value)}
                    placeholder="Ej: 3"
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="nueva-cedula-catastral" className="font-bold text-stone-700 block mb-1">
                    Cédula Catastral
                  </label>
                  <input
                    id="nueva-cedula-catastral"
                    type="text"
                    value={nuevaCedulaCatastral}
                    onChange={(e) => setNuevaCedulaCatastral(e.target.value)}
                    placeholder="Ej: 27-0155-04"
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="font-bold text-stone-700 block mb-1">Zona</label>
                  <select
                    value={nuevaZona}
                    onChange={(e) => setNuevaZona(e.target.value)}
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                  >
                    {ZONAS_AGUATERIA_SECTOR.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="font-bold text-stone-700 block mb-1">Latitud</label>
                  <input
                    type="text"
                    value={nuevaLat}
                    onChange={(e) => setNuevaLat(e.target.value)}
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="font-bold text-stone-700 block mb-1">Longitud</label>
                  <input
                    type="text"
                    value={nuevaLng}
                    onChange={(e) => setNuevaLng(e.target.value)}
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-stone-700 block mb-1">Fecha Instalación</label>
                <input
                  type="date"
                  value={nuevaFechaInst}
                  onChange={(e) => setNuevaFechaInst(e.target.value)}
                  className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                />
              </div>

              {/* Cuota de Conexión / Financiamiento */}
              <div className="pt-2 border-t border-stone-200 space-y-3">
                <span className="text-[11px] font-bold uppercase tracking-wide text-stone-500 block">
                  Cuota de Conexión / Financiamiento
                </span>
                <label className="flex items-center gap-2.5 cursor-pointer select-none p-2.5 bg-stone-50 hover:bg-stone-100 border border-stone-200 rounded-lg">
                  <input
                    type="checkbox"
                    checked={generarPlanConexion}
                    onChange={(e) => setGenerarPlanConexion(e.target.checked)}
                    className="w-4 h-4 rounded border-stone-300 text-stone-900 focus:ring-stone-900"
                  />
                  <span className="font-bold text-stone-800 text-xs">
                    Generar plan de cuota de conexión
                  </span>
                </label>

                {generarPlanConexion && (
                  <div className="p-3.5 bg-stone-50 border border-stone-200 rounded-xl space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label
                          htmlFor="monto-total-conexion"
                          className="font-bold text-stone-700 block mb-1"
                        >
                          Monto Total de Conexión (Gs.) *
                        </label>
                        <input
                          id="monto-total-conexion"
                          type="number"
                          min="1"
                          step="1000"
                          value={montoTotalConexion}
                          onChange={(e) => setMontoTotalConexion(e.target.value)}
                          placeholder="Ej: 200000"
                          className="w-full p-2 bg-white border border-stone-300 rounded-lg text-xs font-semibold text-stone-900"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="anticipo-conexion"
                          className="font-bold text-stone-700 block mb-1"
                        >
                          Pago Inicial / Anticipo (opcional)
                        </label>
                        <input
                          id="anticipo-conexion"
                          type="number"
                          min="0"
                          step="1000"
                          value={anticipoConexion}
                          onChange={(e) => setAnticipoConexion(e.target.value)}
                          placeholder="Ej: 50000"
                          className="w-full p-2 bg-white border border-stone-300 rounded-lg text-xs font-semibold text-stone-900"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label
                          htmlFor="cuotas-conexion"
                          className="font-bold text-stone-700 block mb-1"
                        >
                          Cantidad de Cuotas Restantes *
                        </label>
                        <input
                          id="cuotas-conexion"
                          type="number"
                          min="1"
                          step="1"
                          value={cantidadCuotasConexion}
                          onChange={(e) => setCantidadCuotasConexion(e.target.value)}
                          placeholder="Ej: 6"
                          className="w-full p-2 bg-white border border-stone-300 rounded-lg text-xs font-semibold text-stone-900"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="inicio-plan-conexion"
                          className="font-bold text-stone-700 block mb-1"
                        >
                          Fecha de Inicio (1ra cuota) *
                        </label>
                        <input
                          id="inicio-plan-conexion"
                          type="month"
                          value={periodoInicioConexion}
                          onChange={(e) => setPeriodoInicioConexion(e.target.value)}
                          className="w-full p-2 bg-white border border-stone-300 rounded-lg text-xs font-semibold text-stone-900"
                        />
                      </div>
                    </div>

                    <div
                      className={`p-2.5 rounded-lg border text-xs ${
                        calculoPlanConexion?.valido
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      {calculoPlanConexion?.valido ? (
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center justify-between font-bold">
                            <span>Valor de cada cuota:</span>
                            <span className="text-sm font-black text-emerald-800">
                              {formatGs(calculoPlanConexion.montoCuota)}
                            </span>
                          </div>
                          {calculoPlanConexion.anticipo > 0 && (
                            <div className="flex items-center justify-between text-[11px] text-emerald-800">
                              <span>Saldo a financiar ({calculoPlanConexion.cantidadCuotas} cuotas):</span>
                              <span className="font-semibold">
                                {formatGs(calculoPlanConexion.saldoFinanciado)}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="font-medium">
                          {calculoPlanConexion?.error ||
                            'Completá los montos para calcular el valor de cada cuota.'}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-stone-200 flex justify-end gap-2">
              <button
                type="button"
                disabled={guardando}
                onClick={() => setShowAddModal(false)}
                className="px-3 py-2 bg-stone-100 hover:bg-stone-200 disabled:opacity-40 text-stone-800 rounded-lg font-semibold text-xs"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardando}
                className="px-4 py-2 bg-stone-900 hover:bg-stone-800 disabled:opacity-40 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5"
              >
                {guardando && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{guardando ? 'Guardando...' : 'Guardar Medidor'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Editar Medidor */}
      {medidorParaEditar && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <form
            noValidate
            onSubmit={handleGuardarEdicion}
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-stone-200 pb-3">
              <div>
                <span className="text-xs uppercase font-bold text-stone-500">Edición</span>
                <h3 className="font-bold text-stone-900 text-base">
                  Editar Medidor N° {medidorParaEditar.numero_medidor}
                </h3>
              </div>
              <button
                type="button"
                disabled={guardando}
                onClick={() => setMedidorParaEditar(null)}
                className="text-stone-400 hover:text-stone-700 disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorModal && (
              <div className="p-3 bg-red-50 border border-red-300 rounded-xl text-red-900 text-xs font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{errorModal}</span>
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-stone-700 block mb-1">Dirección del Terreno *</label>
                <input
                  type="text"
                  required
                  value={editDireccion}
                  onChange={(e) => setEditDireccion(e.target.value)}
                  className="w-full p-2.5 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label htmlFor="edit-lote" className="font-bold text-stone-700 block mb-1">
                    Lote
                  </label>
                  <input
                    id="edit-lote"
                    type="text"
                    value={editLote}
                    onChange={(e) => setEditLote(e.target.value)}
                    placeholder="Ej: 14"
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="edit-manzana" className="font-bold text-stone-700 block mb-1">
                    Manzana
                  </label>
                  <input
                    id="edit-manzana"
                    type="text"
                    value={editManzana}
                    onChange={(e) => setEditManzana(e.target.value)}
                    placeholder="Ej: 3"
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="edit-cedula-catastral" className="font-bold text-stone-700 block mb-1">
                    Cédula Catastral
                  </label>
                  <input
                    id="edit-cedula-catastral"
                    type="text"
                    value={editCedulaCatastral}
                    onChange={(e) => setEditCedulaCatastral(e.target.value)}
                    placeholder="Ej: 27-0155-04"
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-stone-700 block mb-1">Zona</label>
                  <select
                    value={editZona}
                    onChange={(e) => setEditZona(e.target.value)}
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs"
                  >
                    {ZONAS_AGUATERIA_SECTOR.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="font-bold text-stone-700 block mb-1">Estado</label>
                  <select
                    value={editEstado}
                    onChange={(e) => setEditEstado(e.target.value as EstadoMedidor)}
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs font-bold"
                  >
                    <option value="activo">Activo</option>
                    <option value="moroso">Moroso</option>
                    <option value="pendiente_corte">Pendiente de corte</option>
                    <option value="cortado">Cortado</option>
                    <option value="retirado">Retirado</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-stone-700 block mb-1">Latitud</label>
                  <input
                    type="text"
                    value={editLat}
                    onChange={(e) => setEditLat(e.target.value)}
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="font-bold text-stone-700 block mb-1">Longitud</label>
                  <input
                    type="text"
                    value={editLng}
                    onChange={(e) => setEditLng(e.target.value)}
                    className="w-full p-2 bg-stone-50 border border-stone-300 rounded-lg text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-stone-200 flex justify-end gap-2">
              <button
                type="button"
                disabled={guardando}
                onClick={() => setMedidorParaEditar(null)}
                className="px-3 py-2 bg-stone-100 hover:bg-stone-200 disabled:opacity-40 text-stone-800 rounded-lg font-semibold text-xs"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardando}
                className="px-4 py-2 bg-stone-900 hover:bg-stone-800 disabled:opacity-40 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5"
              >
                {guardando && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{guardando ? 'Guardando...' : 'Guardar Cambios'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Confirmar Eliminar Medidor */}
      {medidorParaEliminar && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-2.5 text-red-600">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="font-bold text-stone-900 text-base">Dar de Baja Medidor</h3>
            </div>

            <p className="text-xs text-stone-600">
              ¿Está seguro de dar de baja o eliminar el <b>Medidor N° {medidorParaEliminar.numero_medidor}</b>?
              Esta unidad pertenece a <b>{medidorParaEliminar.clienteNombre}</b>.
            </p>

            {errorEliminarModal && (
              <div className="p-3 bg-red-50 border border-red-300 rounded-xl text-red-900 text-xs font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{errorEliminarModal}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
              <button
                type="button"
                disabled={eliminando}
                onClick={() => {
                  setErrorEliminarModal(null);
                  setMedidorParaEliminar(null);
                }}
                className="px-3 py-2 bg-stone-100 hover:bg-stone-200 disabled:opacity-40 text-stone-800 rounded-lg font-semibold text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={eliminando}
                onClick={() => void handleConfirmarEliminar()}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5"
              >
                {eliminando && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{eliminando ? 'Eliminando...' : 'Confirmar Baja'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Ficha Detallada del Medidor */}
      {medidorDetalle && medidorDetalle.medidor && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between border-b border-stone-200 pb-3">
              <div>
                <span className="text-xs uppercase font-bold text-stone-500">Detalle de Unidad</span>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-black text-stone-900">
                    Medidor N° {medidorDetalle.medidor.numero_medidor}
                  </h2>
                  <span
                    className={`px-2.5 py-0.5 rounded-sm text-xs font-bold uppercase ${
                      medidorDetalle.medidor.estado === 'pendiente_corte' ||
                      medidorDetalle.medidor.estado === 'cortado'
                        ? 'bg-red-100 text-red-800 border border-red-300'
                        : medidorDetalle.medidor.estado === 'moroso'
                        ? 'bg-amber-100 text-amber-800 border border-amber-300'
                        : medidorDetalle.medidor.estado === 'activo'
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                        : 'bg-stone-200 text-stone-700 border border-stone-300'
                    }`}
                  >
                    {medidorDetalle.medidor.estado === 'pendiente_corte'
                      ? 'Pendiente de corte'
                      : medidorDetalle.medidor.estado === 'cortado'
                      ? 'Cortado'
                      : medidorDetalle.medidor.estado === 'moroso'
                      ? 'Moroso'
                      : medidorDetalle.medidor.estado === 'activo'
                      ? 'Activo'
                      : 'Retirado'}
                  </span>
                </div>
                <p className="text-xs text-stone-600 mt-1">
                  Titular: <b>{medidorDetalle.cliente?.nombre_completo}</b> | C.I.: {medidorDetalle.cliente?.documento}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedMedidorId(null);
                  setConfirmandoRetiroDetalle(false);
                }}
                className="p-1.5 text-stone-400 hover:text-stone-700 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(medidorDetalle.medidor.estado === 'pendiente_corte' ||
              medidorDetalle.medidor.estado === 'cortado') && (
              <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="text-xs text-red-900">
                    <span className="font-bold block">
                      {medidorDetalle.medidor.estado === 'pendiente_corte'
                        ? 'Unidad con orden de corte pendiente'
                        : 'Unidad actualmente cortada / retirada físicamente'}
                    </span>
                    <span>
                      {medidorDetalle.medidor.estado === 'pendiente_corte'
                        ? 'Debe registrarse el retiro físico del medidor para congelar la mora.'
                        : `Corte registrado el ${medidorDetalle.medidor.fecha_corte || 'N/D'} • Mora congelada: ${formatGs(medidorDetalle.medidor.mora_congelada || 0)}`}
                    </span>
                  </div>

                  {medidorDetalle.medidor.estado === 'pendiente_corte' && !confirmandoRetiroDetalle && (
                    <button
                      type="button"
                      onClick={() => setConfirmandoRetiroDetalle(true)}
                      className="px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Scissors className="w-4 h-4" />
                      <span>Registrar retiro</span>
                    </button>
                  )}

                  {medidorDetalle.medidor.estado === 'cortado' && (
                    <button
                      type="button"
                      onClick={() => setMedidorReconexionId(medidorDetalle.medidor!.id)}
                      className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Registrar reconexión</span>
                    </button>
                  )}
                </div>

                {medidorDetalle.medidor.estado === 'pendiente_corte' && confirmandoRetiroDetalle && (
                  <div className="pt-2 border-t border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <span className="text-red-900 font-semibold">
                      ¿Confirmar retiro físico del Medidor N° {medidorDetalle.medidor.numero_medidor}?
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmandoRetiroDetalle(false)}
                        disabled={procesandoRetiroDetalle}
                        className="px-3 py-1.5 bg-white hover:bg-stone-100 text-stone-700 border border-stone-300 rounded-md font-semibold cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleConfirmarRetiroDetalle(medidorDetalle.medidor!)}
                        disabled={procesandoRetiroDetalle}
                        className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-md font-bold cursor-pointer disabled:opacity-60"
                      >
                        {procesandoRetiroDetalle ? 'Registrando...' : 'Confirmar retiro'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Ficha técnica */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-stone-50 p-3.5 rounded-xl border border-stone-200">
              <div>
                <span className="text-stone-500 block">Dirección Terreno:</span>
                <span className="font-semibold text-stone-800">{medidorDetalle.medidor.direccion}</span>
              </div>
              <div>
                <span className="text-stone-500 block">Zona de Red:</span>
                <span className="font-semibold text-stone-800">{medidorDetalle.medidor.zona}</span>
              </div>
              <div>
                <span className="text-stone-500 block">Fecha Instalación:</span>
                <span className="font-semibold text-stone-800">
                  {medidorDetalle.medidor.fecha_instalacion}
                </span>
              </div>
              <div>
                <span className="text-stone-500 block">Lote:</span>
                <span className="font-semibold text-stone-800">
                  {medidorDetalle.medidor.lote || '--'}
                </span>
              </div>
              <div>
                <span className="text-stone-500 block">Manzana:</span>
                <span className="font-semibold text-stone-800">
                  {medidorDetalle.medidor.manzana || '--'}
                </span>
              </div>
              <div>
                <span className="text-stone-500 block">Cta. Cte. / Cédula Catastral:</span>
                <span className="font-semibold text-stone-800">
                  {medidorDetalle.medidor.cedula_catastral || '--'}
                </span>
              </div>
              <div className="col-span-2 sm:col-span-3">
                <span className="text-stone-500 block">Coordenadas GPS:</span>
                <span className="font-mono text-stone-700">
                  {medidorDetalle.medidor.latitud}, {medidorDetalle.medidor.longitud}
                </span>
              </div>
            </div>

            {/* Plan de Financiamiento / Cuota de Conexión */}
            {medidorDetalle.planesFinanciamiento &&
              medidorDetalle.planesFinanciamiento.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-bold text-stone-900 text-sm">
                    Planes de Financiamiento y Cuota de Conexión
                  </h3>
                  <div className="space-y-2">
                    {medidorDetalle.planesFinanciamiento.map((plan) => (
                      <div
                        key={plan.id}
                        className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/70 text-xs space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-stone-900 text-sm">
                            {plan.tipo === 'cuota_conexion'
                              ? `Cuota de Conexión: ${formatGs(plan.monto_total)}`
                              : plan.tipo === 'otros_trabajos'
                              ? `Financiamiento de Trabajo: ${plan.descripcion || 'Trabajo'} (${formatGs(plan.monto_total)})`
                              : `Pérdida Financiada: ${formatGs(plan.monto_total)}`}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-sm font-bold uppercase text-[10px] ${
                              plan.estado === 'activo'
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                : plan.estado === 'completado'
                                ? 'bg-blue-100 text-blue-800 border border-blue-300'
                                : 'bg-stone-200 text-stone-700 border border-stone-300'
                            }`}
                          >
                            Estado:{' '}
                            {plan.estado === 'activo'
                              ? 'Activo'
                              : plan.estado === 'completado'
                              ? 'Completado'
                              : 'Anulado'}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-stone-700">
                          <div>
                            <span className="text-stone-500 block">Cuotas pagadas:</span>
                            <span className="font-bold text-stone-900">
                              {plan.cuotas_pagadas} de {plan.cantidad_cuotas}
                            </span>
                          </div>
                          <div>
                            <span className="text-stone-500 block">Valor de cada cuota:</span>
                            <span className="font-bold text-stone-900">
                              {formatGs(plan.monto_cuota)}
                            </span>
                          </div>
                          <div>
                            <span className="text-stone-500 block">Inicio de cobro:</span>
                            <span className="font-semibold text-stone-800">
                              {plan.periodo_inicio}
                            </span>
                          </div>
                        </div>

                        {plan.descripcion && (
                          <p className="text-[11px] text-stone-600 pt-1 border-t border-blue-200/70">
                            {plan.descripcion}
                          </p>
                        )}

                        {plan.estado === 'anulado' && plan.motivo_anulacion && (
                          <p className="text-[11px] text-red-700 font-medium">
                            Motivo de anulación: {plan.motivo_anulacion}
                          </p>
                        )}

                        {plan.estado === 'activo' && (
                          <div className="pt-2 border-t border-blue-200/80 flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={plan.cuotas_pagadas > 0}
                              onClick={() => handleAbrirEditarPlan(plan)}
                              title={
                                plan.cuotas_pagadas > 0
                                  ? 'No se puede editar un plan que ya tiene cuotas pagadas'
                                  : 'Editar monto, cuotas o inicio del plan'
                              }
                              className="px-2.5 py-1.5 bg-white hover:bg-blue-100 disabled:opacity-50 disabled:cursor-not-allowed text-blue-900 border border-blue-300 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>
                                {plan.cuotas_pagadas > 0 ? 'Editar Plan (con pagos)' : 'Editar Plan'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleAbrirAnularPlan(plan)}
                              className="px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-300 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Anular Plan</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

            {/* Lecturas Históricas */}
            <div className="space-y-2">
              <h3 className="font-bold text-stone-900 text-sm">Historial de Lecturas Registradas</h3>
              <div className="bg-stone-50 rounded-xl border border-stone-200 overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-stone-100 text-stone-600 font-bold uppercase">
                    <tr>
                      <th className="px-3 py-2">Periodo</th>
                      <th className="px-3 py-2">Fecha</th>
                      <th className="px-3 py-2">Lectura Ant.</th>
                      <th className="px-3 py-2">Lectura Act.</th>
                      <th className="px-3 py-2">Consumo</th>
                      <th className="px-3 py-2 text-right">Foto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {medidorDetalle.lecturas.map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-2 font-bold">{l.periodo}</td>
                        <td className="px-3 py-2 text-stone-600">{l.fecha_lectura}</td>
                        <td className="px-3 py-2">{l.lectura_anterior} m³</td>
                        <td className="px-3 py-2 font-bold">{l.lectura_actual} m³</td>
                        <td className="px-3 py-2 font-black text-blue-700">{l.consumo_m3} m³</td>
                        <td className="px-3 py-2 text-right">
                          <a
                            href={l.foto_medidor_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-blue-600 hover:underline font-semibold"
                          >
                            Ver Foto
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Facturas */}
            <div className="space-y-2">
              <h3 className="font-bold text-stone-900 text-sm">Facturas del Medidor</h3>
              <div className="bg-stone-50 rounded-xl border border-stone-200 overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-stone-100 text-stone-600 font-bold uppercase">
                    <tr>
                      <th className="px-3 py-2">Periodo</th>
                      <th className="px-3 py-2">Vencimiento</th>
                      <th className="px-3 py-2">Estado</th>
                      <th className="px-3 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {medidorDetalle.facturas.map((f) => (
                      <tr key={f.id}>
                        <td className="px-3 py-2 font-bold">{f.periodo_facturado}</td>
                        <td className="px-3 py-2 text-stone-600">{f.fecha_vencimiento}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`px-1.5 py-0.5 rounded-sm font-bold uppercase text-[9px] ${
                              f.estado === 'pagada'
                                ? 'bg-emerald-100 text-emerald-800'
                                : f.estado === 'refinanciada'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : f.estado === 'anulada'
                                    ? 'bg-stone-200 text-stone-700'
                                    : 'bg-red-100 text-red-800'
                            }`}
                          >
                            {f.estado}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-black">{formatGs(f.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="pt-3 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2">
              {medidorDetalle.cliente ? (
                <button
                  type="button"
                  disabled={generandoContratoDetalle}
                  onClick={async () => {
                    if (!medidorDetalle.cliente || !medidorDetalle.medidor) return;
                    setGenerandoContratoDetalle(true);
                    try {
                      const docCli = medidorDetalle.cliente.documento || medidorDetalle.cliente.id;
                      await descargarContratoServer(
                        medidorDetalle.cliente.id,
                        `Contrato_Medidor_${medidorDetalle.medidor.numero_medidor}_${docCli}.pdf`,
                        medidorDetalle.medidor.id
                      );
                    } catch (err: any) {
                      mostrarToast('error', err?.message || 'No se pudo generar el Contrato PDF.');
                    } finally {
                      setGenerandoContratoDetalle(false);
                    }
                  }}
                  className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {generandoContratoDetalle ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileText className="w-3.5 h-3.5" />
                  )}
                  <span>{generandoContratoDetalle ? 'Generando...' : 'Generar Contrato PDF'}</span>
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                {onGoToCaja && medidorDetalle.medidor && (
                  <button
                    type="button"
                    onClick={() => {
                      const id = medidorDetalle.medidor!.id;
                      setSelectedMedidorId(null);
                      onGoToCaja(id);
                    }}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>Cobrar en Caja</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedMedidorId(null)}
                  className="px-4 py-2 bg-stone-900 text-white font-semibold rounded-lg text-xs cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {medidorReconexionId && (
        <ModalRegistrarReconexion
          medidorId={medidorReconexionId}
          isOpen={Boolean(medidorReconexionId)}
          onClose={() => setMedidorReconexionId(null)}
          onSuccess={(resultado) => {
            setMensajeExito(
              `Medidor N° ${resultado.medidor.numero_medidor} reconectado y restituido a ACTIVO.`
            );
          }}
        />
      )}

      {/* Modal Editar Plan de Financiamiento */}
      {planParaEditar && (
        <div className="fixed inset-0 bg-black/55 z-[60] flex items-center justify-center p-4">
          <form
            noValidate
            onSubmit={handleGuardarEdicionPlan}
            className="bg-white rounded-2xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-stone-200 pb-3">
              <div>
                <span className="text-xs uppercase font-bold text-stone-500">
                  Financiamiento
                </span>
                <h3 className="font-bold text-stone-900 text-base">
                  {planParaEditar.tipo === 'otros_trabajos'
                    ? 'Editar Plan de Trabajo en Cuotas'
                    : planParaEditar.tipo === 'perdida_financiada'
                    ? 'Editar Plan de Pérdida Financiada'
                    : 'Editar Plan de Cuota de Conexión'}
                </h3>
              </div>
              <button
                type="button"
                disabled={guardandoPlan}
                onClick={() => setPlanParaEditar(null)}
                className="text-stone-400 hover:text-stone-700 disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorEditPlan && (
              <div className="p-3 bg-red-50 border border-red-300 rounded-xl text-red-900 text-xs font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{errorEditPlan}</span>
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="edit-plan-monto-total"
                    className="font-bold text-stone-700 block mb-1"
                  >
                    Monto Total (Gs.) *
                  </label>
                  <input
                    id="edit-plan-monto-total"
                    type="number"
                    min="1"
                    step="1000"
                    value={editPlanMontoTotal}
                    onChange={(e) => setEditPlanMontoTotal(e.target.value)}
                    className="w-full p-2.5 bg-stone-50 border border-stone-300 rounded-lg text-xs font-semibold text-stone-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-plan-anticipo"
                    className="font-bold text-stone-700 block mb-1"
                  >
                    Pago Inicial / Anticipo (opcional)
                  </label>
                  <input
                    id="edit-plan-anticipo"
                    type="number"
                    min="0"
                    step="1000"
                    value={editPlanAnticipo}
                    onChange={(e) => setEditPlanAnticipo(e.target.value)}
                    placeholder="0"
                    className="w-full p-2.5 bg-stone-50 border border-stone-300 rounded-lg text-xs font-semibold text-stone-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="edit-plan-cuotas"
                    className="font-bold text-stone-700 block mb-1"
                  >
                    Cantidad de Cuotas *
                  </label>
                  <input
                    id="edit-plan-cuotas"
                    type="number"
                    min="1"
                    step="1"
                    value={editPlanCuotas}
                    onChange={(e) => setEditPlanCuotas(e.target.value)}
                    className="w-full p-2.5 bg-stone-50 border border-stone-300 rounded-lg text-xs font-semibold text-stone-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="edit-plan-inicio"
                    className="font-bold text-stone-700 block mb-1"
                  >
                    Período de Inicio *
                  </label>
                  <input
                    id="edit-plan-inicio"
                    type="month"
                    value={editPlanPeriodoInicio}
                    onChange={(e) => setEditPlanPeriodoInicio(e.target.value)}
                    className="w-full p-2.5 bg-stone-50 border border-stone-300 rounded-lg text-xs font-semibold text-stone-900"
                  />
                </div>
              </div>

              <div
                className={`p-3 rounded-lg border text-xs ${
                  calculoEditPlan?.valido
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                {calculoEditPlan?.valido ? (
                  <div className="flex flex-col gap-0.5">
                    <div className="flex items-center justify-between font-bold">
                      <span>Nuevo valor de cada cuota:</span>
                      <span className="text-sm font-black text-emerald-800">
                        {formatGs(calculoEditPlan.montoCuota)}
                      </span>
                    </div>
                    {calculoEditPlan.anticipo > 0 && (
                      <div className="flex items-center justify-between text-[11px] text-emerald-800">
                        <span>Saldo a financiar ({calculoEditPlan.cantidadCuotas} cuotas):</span>
                        <span className="font-semibold">
                          {formatGs(calculoEditPlan.saldoFinanciado)}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <span className="font-medium">
                    {calculoEditPlan?.error || 'Completá los montos para recalcular la cuota.'}
                  </span>
                )}
              </div>
            </div>

            <div className="pt-2 border-t border-stone-200 flex justify-end gap-2">
              <button
                type="button"
                disabled={guardandoPlan}
                onClick={() => setPlanParaEditar(null)}
                className="px-3 py-2 bg-stone-100 hover:bg-stone-200 disabled:opacity-40 text-stone-800 rounded-lg font-semibold text-xs"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoPlan}
                className="px-4 py-2 bg-stone-900 hover:bg-stone-800 disabled:opacity-40 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5"
              >
                {guardandoPlan && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{guardandoPlan ? 'Guardando...' : 'Guardar Cambios'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Confirmar Anular Plan */}
      {planParaAnular && (
        <div className="fixed inset-0 bg-black/55 z-[60] flex items-center justify-center p-4">
          <form
            noValidate
            onSubmit={handleConfirmarAnularPlan}
            className="bg-white rounded-2xl max-w-sm w-full p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center gap-2.5 text-red-600">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="font-bold text-stone-900 text-base">Anular Plan de Financiamiento</h3>
            </div>

            <div className="p-3 bg-stone-50 border border-stone-200 rounded-xl text-xs space-y-1 text-stone-700">
              <p className="font-bold text-stone-900">
                Monto Total: {formatGs(planParaAnular.monto_total)}
              </p>
              <p>
                Cuotas pagadas: <b>{planParaAnular.cuotas_pagadas} de {planParaAnular.cantidad_cuotas}</b> ({formatGs(planParaAnular.monto_cuota)} c/u)
              </p>
              <p className="text-stone-500">
                Al anular este plan, dejará de cobrarse en las próximas facturas mensuales.
              </p>
            </div>

            <div className="text-xs">
              <label
                htmlFor="motivo-anulacion-plan"
                className="font-bold text-stone-700 block mb-1"
              >
                Motivo de anulación (opcional)
              </label>
              <input
                id="motivo-anulacion-plan"
                type="text"
                value={motivoAnulacionPlan}
                onChange={(e) => setMotivoAnulacionPlan(e.target.value)}
                placeholder="Ej: Error de carga inicial / Cambio de acuerdo"
                className="w-full p-2.5 bg-stone-50 border border-stone-300 rounded-lg text-xs"
              />
            </div>

            {errorAnularPlan && (
              <div className="p-3 bg-red-50 border border-red-300 rounded-xl text-red-900 text-xs font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{errorAnularPlan}</span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
              <button
                type="button"
                disabled={anulandoPlan}
                onClick={() => setPlanParaAnular(null)}
                className="px-3 py-2 bg-stone-100 hover:bg-stone-200 disabled:opacity-40 text-stone-800 rounded-lg font-semibold text-xs"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={anulandoPlan}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5"
              >
                {anulandoPlan && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{anulandoPlan ? 'Anulando...' : 'Confirmar Anulación'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
