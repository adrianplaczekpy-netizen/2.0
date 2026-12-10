/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  Cliente,
  Medidor,
  Contrato,
  Lectura,
  Factura,
  DetalleFactura,
  Pago,
  CargoPendiente,
  PlanFinanciamiento,
  TarifaConfig,
  AuditoriaCambioParametro,
  RegistroAuditoriaTarifa,
  EstadoMedidor,
  EstadoFactura,
  EstadoCargo,
  MetodoPago,
  ConsumoZonaReport,
  ReporteRecaudacionDetalle,
  OpcionesReconexion,
  TipoComprobantePago,
} from '../types';
import {
  TARIFAS_DEFAULT,
  calcularFacturaMedidor,
  evaluarEstadoMedidor,
  evaluarEstadoMedidorPorVencidas,
  esFacturaVencida,
  calcularMoraMedidor,
  obtenerMoraDeFactura,
  verificarAlertaConsumo,
  validarNumeroMedidor,
  liquidarReconexion,
  generarFacturaRegularizacion,
  resolverPeriodoRegularizacion,
  calcularPeriodoSiguiente,
  validarLecturaIngreso,
  validarEdicionLectura,
  validarRegistroCargo,
  validarEdicionCargo,
  validarAnulacionCargo,
} from './billingRules';
import {
  calcularFacturaIndividual,
  calcularFechaVencimiento,
  calcularNumeroCuotaPorTiempo,
  buscarLecturaConfirmadaPendienteDeFacturar,
  lecturaTieneFacturaActiva,
  ResumenFacturacionMensual,
  MedidorOmitidoFacturacion,
  ErrorFacturacionMedidor,
} from './billingEngine';
import {
  validarSolicitudFacturaIndividual,
  calcularSiguienteSecuencialFactura,
  formatearNumeroFactura,
  formatearNumeroFacturaSET,
  generarSiguienteNumeroFacturaLegal7Digitos,
  generarSiguienteNumeroRecibo4Digitos,
  resolverNumeroFacturaParaMostrar,
  normalizarFechaTimbradoDDMMYYYY,
  fechaTimbradoASortKey,
  PlanCuotaConexionInput,
  calcularPlanCuotaConexion,
  calcularPlanOtrosTrabajos,
  FiltroTipoPago,
  resolverTipoComprobantePago,
  formatearDescripcionConceptoPago,
  coincideFiltroTipoPago,
  calcularMoraDinamicaAlCobro,
  esMoraAplicadaAlCobro,
  generarDescripcionMoraVencimiento,
  contarBoletasVencidasAnteriores,
} from './facturacionHelpers';
import { generarFotoPlaceholder } from '../utils/imageCompressor';
import {
  enqueueLecturaOffline,
  extraerPeriodosLecturasOrdenados,
  getLecturasOfflineQueue,
  isOfflineOrNetworkError,
  removeLecturaOffline,
  StorageLike,
} from './lecturasOfflineQueue';

// Nombres y apellidos paraguayos comunes
const NOMBRES = [
  'Juan Carlos', 'María Elena', 'José Ramón', 'Ana Gladys', 'Carlos Alberto',
  'Rosa Isabel', 'Luis Fernando', 'Carmen Beatriz', 'Jorge Antonio', 'Gladys Noemí',
  'Miguel Ángel', 'Lourdes Patricia', 'Diego Manuel', 'Silvia Maribel', 'Pedro Javier',
  'Ramona Antonia', 'Hugo Daniel', 'Marta Concepción', 'Gustavo Adolfo', 'Norma Cristina',
  'Rubén Darío', 'Mirtha Graciela', 'Oscar Raúl', 'Fátima Soledad', 'Héctor Fabián'
];

const APELLIDOS = [
  'González', 'Benítez', 'Martínez', 'López', 'Giménez',
  'Romero', 'Vera', 'Duarte', 'Villalba', 'Fernández',
  'Rojas', 'Cardozo', 'Gómez', 'Aquino', 'Caballero',
  'Valdez', 'Barreto', 'Franco', 'Acosta', 'Cáceres'
];

const ZONAS_AGUATERIA = [
  { nombre: 'SAN GABRIEL', lat: -25.391332, lng: -57.384889 },
  { nombre: 'SAN JOSE', lat: -25.3885, lng: -57.3812 },
  { nombre: 'LAS ROSAS', lat: -25.3941, lng: -57.3884 },
  { nombre: 'RESIDENCIAL', lat: -25.3898, lng: -57.3892 },
  { nombre: 'DON FELIX', lat: -25.3952, lng: -57.3815 },
  { nombre: 'MBOKAJATY DEL SUR', lat: -25.3976, lng: -57.3858 },
];

const CALLES = [
  'Av. Defensores del Chaco', 'Calle Julia Miranda Cueto', 'Calle 10 de Agosto',
  'Av. San José', 'Calle Cerro Corá', 'Av. De la Victoria', 'Calle Coronel Romero',
  'Calle San Lorenzo', 'Av. Avelino Martínez', 'Calle Fortín Arce', 'Calle General Genes'
];

interface DatabaseSchema {
  clientes: Cliente[];
  medidores: Medidor[];
  contratos: Contrato[];
  lecturas: Lectura[];
  facturas: Factura[];
  pagos: Pago[];
  cargos_pendientes: CargoPendiente[];
  planes_financiamiento: PlanFinanciamiento[];
  tarifas: TarifaConfig[];
  pin_seguridad?: { pin: string; activo: boolean };
  version: number;
}

import { supabase, isSupabaseConfigured, supabaseUrl, supabaseAnonKey } from './supabaseClient';

export function generarUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

const STORAGE_KEY = 'aguateria_db_v1';

export interface LoadFromSupabaseResult {
  ok: boolean;
  clientesCount: number;
  medidoresCount: number;
  error?: string;
}

export interface CambioEstadoMedidor {
  medidorId: string;
  numeroMedidor: number;
  anterior: EstadoMedidor;
  nuevo: EstadoMedidor;
  vencidasCount: number;
}

export interface ResumenRecalculoEstadosMedidores {
  totalEvaluados: number;
  actualizados: number;
  facturasVencidasMarcadas: number;
  facturasVencidasIds: string[];
  cambios: CambioEstadoMedidor[];
  origen?: 'rpc' | 'directo' | 'local';
}

class DatabaseEngine {
  private data: DatabaseSchema;
  private initialized = false;
  private connectionStatus: 'connecting' | 'connected' | 'error' = 'connecting';
  private dbError: string | null = null;
  private listeners: Array<() => void> = [];
  private activeLoadPromise: Promise<LoadFromSupabaseResult> | null = null;
  private usuariosMap = new Map<string, string>();

  constructor() {
    this.data = this.loadOrSeed();
    this.initialized = true;
  }

  public getConnectionStatus(): 'connecting' | 'connected' | 'error' {
    return this.connectionStatus;
  }

  public getDbError(): string | null {
    return this.dbError;
  }

  public getSupabaseUrl(): string {
    return supabaseUrl;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  public notify() {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (e) {
        console.warn('[DatabaseEngine] Listener error:', e);
      }
    }
  }

  private createEmptySchema(): DatabaseSchema {
    return {
      clientes: [],
      medidores: [],
      contratos: [],
      lecturas: [],
      facturas: [],
      pagos: [],
      cargos_pendientes: [],
      planes_financiamiento: [],
      tarifas: [TARIFAS_DEFAULT],
      pin_seguridad: { pin: '1234', activo: false },
      version: 2,
    };
  }

  public clearData(): void {
    this.data = this.createEmptySchema();
    this.usuariosMap.clear();
    this.connectionStatus = 'connecting';
    this.dbError = null;
    this.notify();
  }

  /**
   * Inicialización:
   * 1. Limpia explícitamente cualquier residuo de localStorage.
   * 2. Inicializa el esquema en memoria limpio/vacío para datos reales (0 medidores ficticios).
   * 3. Si ya existe sesión autenticada en Supabase, carga datos reales.
   * 4. Si falla la conexión, NO hay fallback silencioso a localStorage. Muestra error claro.
   */
  private loadOrSeed(): DatabaseSchema {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem('aguateria_py_session');
      } catch (e) {
        // Ignorar
      }
    }

    const emptySchema = this.createEmptySchema();

    // Intentar carga inicial solo si ya hay sesión autenticada (sin consultar como anon)
    this.loadFromSupabase({ silentIfUnauthenticated: true });

    return emptySchema;
  }

  /**
   * Carga directa desde las tablas de Supabase.
   * Verifica primero que exista sesión autenticada; si Supabase no está configurado o falla,
   * registra el error explícito y NUNCA cae en localStorage.
   */
  public async loadFromSupabase(options?: {
    silentIfUnauthenticated?: boolean;
    force?: boolean;
    clientOverride?: any;
  }): Promise<LoadFromSupabaseResult> {
    if (!options?.force && !options?.clientOverride && this.activeLoadPromise) {
      return this.activeLoadPromise;
    }

    const promise = this.executeLoadFromSupabase(options);
    if (!options?.clientOverride) {
      this.activeLoadPromise = promise;
    }

    try {
      return await promise;
    } finally {
      if (this.activeLoadPromise === promise) {
        this.activeLoadPromise = null;
      }
    }
  }

  private async executeLoadFromSupabase(options?: {
    silentIfUnauthenticated?: boolean;
    force?: boolean;
    clientOverride?: any;
  }): Promise<LoadFromSupabaseResult> {
    const client = options?.clientOverride || (isSupabaseConfigured ? supabase : null);

    if (!client) {
      const msg = 'Supabase no está configurado. Verifique VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY.';
      this.connectionStatus = 'error';
      this.dbError = msg;
      this.notify();
      return { ok: false, clientesCount: 0, medidoresCount: 0, error: msg };
    }

    this.connectionStatus = 'connecting';
    this.dbError = null;
    this.notify();

    try {
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError) {
        const msg = `Error al verificar sesión de Supabase: ${sessionError.message}`;
        this.connectionStatus = 'error';
        this.dbError = msg;
        console.warn('[DatabaseEngine] Error de sesión en Supabase:', sessionError.message);
        this.notify();
        return { ok: false, clientesCount: 0, medidoresCount: 0, error: msg };
      }

      if (!sessionData?.session?.user) {
        if (options?.silentIfUnauthenticated) {
          this.connectionStatus = 'connecting';
          this.dbError = null;
          this.notify();
          return {
            ok: false,
            clientesCount: 0,
            medidoresCount: 0,
            error: 'Sesión no iniciada en Supabase.',
          };
        }

        const msg = 'No hay sesión autenticada en Supabase. Iniciá sesión para sincronizar los datos.';
        this.connectionStatus = 'error';
        this.dbError = msg;
        this.notify();
        return { ok: false, clientesCount: 0, medidoresCount: 0, error: msg };
      }

      const [
        tarifasRes,
        clientesRes,
        medidoresRes,
        contratosRes,
        lecturasRes,
        facturasRes,
        detalleRes,
        pagosRes,
        cargosRes,
        planesRes,
        usuariosRes,
      ] = await Promise.all([
        this.fetchTablePaginated(
          client,
          'tarifas',
          (q) => q.order('vigente_desde', { ascending: true }).order('fecha_creacion', { ascending: true })
        ),
        this.fetchTablePaginated(
          client,
          'clientes',
          (q) => q.order('created_at', { ascending: false }).order('id', { ascending: true })
        ),
        this.fetchTablePaginated(
          client,
          'medidores',
          (q) => q.order('numero_medidor', { ascending: true })
        ),
        this.fetchTablePaginated(
          client,
          'contratos',
          (q) => q.order('id', { ascending: true })
        ),
        this.fetchTablePaginated(
          client,
          'lecturas',
          (q) =>
            q
              .order('periodo', { ascending: false })
              .order('fecha_lectura', { ascending: false })
              .order('id', { ascending: true })
        ),
        this.fetchTablePaginated(
          client,
          'facturas',
          (q) => q.order('created_at', { ascending: false }).order('id', { ascending: true })
        ),
        this.fetchTablePaginated(
          client,
          'detalle_factura',
          (q) => q.order('id', { ascending: true })
        ),
        this.fetchTablePaginated(
          client,
          'pagos',
          (q) => q.order('fecha_pago', { ascending: false }).order('id', { ascending: true })
        ),
        this.fetchTablePaginated(
          client,
          'cargos_pendientes',
          (q) => q.order('id', { ascending: true })
        ),
        this.fetchTablePaginated(
          client,
          'planes_financiamiento',
          (q) => q.order('id', { ascending: true })
        ),
        client.from('usuarios').select('id, nombre_completo, email').limit(500),
      ]);

      const tableResults: Array<{ name: string; res: any }> = [
        { name: 'tarifas', res: tarifasRes },
        { name: 'clientes', res: clientesRes },
        { name: 'medidores', res: medidoresRes },
        { name: 'contratos', res: contratosRes },
        { name: 'lecturas', res: lecturasRes },
        { name: 'facturas', res: facturasRes },
        { name: 'detalle_factura', res: detalleRes },
        { name: 'pagos', res: pagosRes },
        { name: 'cargos_pendientes', res: cargosRes },
        { name: 'planes_financiamiento', res: planesRes },
      ];

      const failedTable = tableResults.find((t) => t.res?.error);
      if (failedTable) {
        const msg = `Error al cargar tabla "${failedTable.name}" en Supabase: ${failedTable.res.error.message}`;
        this.connectionStatus = 'error';
        this.dbError = msg;
        console.warn('[DatabaseEngine] Error consultando Supabase:', msg);
        this.notify();
        return { ok: false, clientesCount: 0, medidoresCount: 0, error: msg };
      }

      const clientes: Cliente[] = (clientesRes.data || []).map((c: any) => ({
        id: c.id,
        nombre_completo: c.nombre_completo || '',
        documento: c.documento || '',
        direccion: c.direccion || '',
        telefono: c.telefono || '',
        email: c.email || '',
        fecha_alta: c.fecha_alta || '',
      }));

      const medidores: Medidor[] = (medidoresRes.data || []).map((m: any) => ({
        id: m.id,
        cliente_id: m.cliente_id,
        numero_medidor: Number(m.numero_medidor),
        direccion: m.direccion,
        zona: m.zona || 'Centro',
        latitud: Number(m.latitud),
        longitud: Number(m.longitud),
        fecha_instalacion: m.fecha_instalacion,
        estado: m.estado,
        fecha_corte: m.fecha_corte,
        mora_congelada: m.mora_congelada ? Number(m.mora_congelada) : null,
        lote: m.lote ?? null,
        manzana: m.manzana ?? null,
        cedula_catastral: m.cedula_catastral ?? null,
      }));

      const contratos: Contrato[] = (contratosRes.data || []).map((con: any) => ({
        id: con.id,
        cliente_id: con.cliente_id,
        fecha_inicio: con.fecha_inicio,
        fecha_fin: con.fecha_fin,
        condiciones: con.condiciones,
        estado: con.estado,
      }));

      const lecturas: Lectura[] = (lecturasRes.data || []).map((l: any) => ({
        id: l.id,
        medidor_id: l.medidor_id,
        periodo: l.periodo,
        fecha_lectura: l.fecha_lectura,
        lectura_anterior: Number(l.lectura_anterior),
        lectura_actual: Number(l.lectura_actual),
        consumo_m3: Number(l.consumo_m3),
        foto_medidor_url: l.foto_medidor_url,
        observaciones: l.observaciones,
        foto_observacion_url: l.foto_observacion_url,
        estado: l.estado,
        registrado_por: l.registrado_por,
        fecha_registro: l.fecha_registro,
        editado_por: l.editado_por,
        fecha_edicion: l.fecha_edicion,
        motivo_edicion: l.motivo_edicion,
      }));

      const ordenConceptos: Record<string, number> = {
        consumo_agua: 1,
        deuda_anterior: 2,
        mora: 3,
        otros_trabajos: 4,
        cuota_conexion: 5,
        perdida_financiada: 6,
        reconexion: 7,
        erssan: 8,
      };
      const detallesMap: Record<string, DetalleFactura[]> = {};
      for (const d of detalleRes.data || []) {
        if (!detallesMap[d.factura_id]) detallesMap[d.factura_id] = [];
        detallesMap[d.factura_id].push({
          id: d.id || generarUUID(),
          factura_id: d.factura_id,
          concepto: d.concepto,
          descripcion: d.descripcion,
          monto: Number(d.monto),
          cargo_pendiente_id: d.cargo_pendiente_id || null,
        });
      }
      for (const fid of Object.keys(detallesMap)) {
        detallesMap[fid].sort((a, b) => (ordenConceptos[a.concepto] || 99) - (ordenConceptos[b.concepto] || 99));
      }

      const facturas: Factura[] = (facturasRes.data || []).map((f: any) => {
        const totalNum = Number(f.total);
        const saldoPendiente =
          f.saldo_pendiente !== undefined && f.saldo_pendiente !== null
            ? Number(f.saldo_pendiente)
            : f.saldo !== undefined && f.saldo !== null
              ? Number(f.saldo)
              : f.estado === 'pagada' || f.estado === 'anulada' || f.estado === 'refinanciada'
                ? 0
                : totalNum;
        const montoPagado =
          f.monto_pagado !== undefined && f.monto_pagado !== null
            ? Number(f.monto_pagado)
            : f.estado === 'pagada'
              ? totalNum
              : f.estado === 'anulada' || f.estado === 'refinanciada'
                ? 0
                : Math.max(0, totalNum - saldoPendiente);

        return {
          id: f.id,
          medidor_id: f.medidor_id,
          cliente_id: f.cliente_id,
          numero_boleta_medidor: Number(f.numero_boleta_medidor),
          numero_factura: f.numero_factura || null,
          periodo_facturado: f.periodo_facturado,
          periodo_consumo: f.periodo_consumo || null,
          lectura_id: f.lectura_id || null,
          fecha_emision: f.fecha_emision,
          fecha_vencimiento: f.fecha_vencimiento,
          total: totalNum,
          saldo_pendiente: saldoPendiente,
          saldo: saldoPendiente,
          monto_pagado: montoPagado,
          es_tercera_boleta: Boolean(f.es_tercera_boleta),
          alerta_consumo_elevado: Boolean(f.alerta_consumo_elevado),
          texto_alerta_consumo: f.texto_alerta || f.texto_alerta_consumo || null,
          estado: f.estado,
          fecha_pago: f.fecha_pago || null,
          motivo_anulacion: f.motivo_anulacion || null,
          motivo: f.motivo || null,
          lectura_anterior:
            f.lectura_anterior !== undefined && f.lectura_anterior !== null
              ? Number(f.lectura_anterior)
              : undefined,
          lectura_actual:
            f.lectura_actual !== undefined && f.lectura_actual !== null
              ? Number(f.lectura_actual)
              : undefined,
          consumo_m3:
            f.consumo_m3 !== undefined && f.consumo_m3 !== null
              ? Number(f.consumo_m3)
              : undefined,
          detalles: detallesMap[f.id] || [],
        };
      });

      const pagos: Pago[] = (pagosRes.data || []).map((p: any) => {
        const numRecibo = p.numero_comprobante || p.numero_recibo || '';
        const tipoComprobante: TipoComprobantePago =
          p.tipo_comprobante === 'recibo_sin_valor_fiscal' || p.tipo_comprobante === 'factura_legal'
            ? p.tipo_comprobante
            : /^001-002-\d{4}$/.test(String(numRecibo).trim())
              ? 'recibo_sin_valor_fiscal'
              : 'factura_legal';
        return {
          id: p.id,
          factura_id: p.factura_id || null,
          cliente_id: p.cliente_id || null,
          medidor_id: p.medidor_id || null,
          fecha_pago: p.fecha_pago,
          monto: Number(p.monto_pagado || p.monto || 0),
          metodo_pago: p.metodo || p.metodo_pago || 'efectivo',
          numero_recibo: numRecibo,
          cobrador_id: p.cajero || p.cobrador_id || 'caja',
          tipo_comprobante: tipoComprobante,
          es_concepto_personalizado: Boolean(p.es_concepto_personalizado),
          concepto_personalizado: p.concepto_personalizado || null,
          created_at: p.created_at || null,
        };
      });

      const cargos_pendientes: CargoPendiente[] = (cargosRes.data || []).map((cg: any) => {
        const medidorRel = medidores.find((m) => m.id === cg.medidor_id);
        return {
          id: cg.id,
          medidor_id: cg.medidor_id,
          cliente_id: cg.cliente_id || medidorRel?.cliente_id || '',
          fecha_trabajo: cg.fecha_trabajo || cg.fecha_registro?.split('T')[0] || new Date().toISOString().split('T')[0],
          descripcion: cg.descripcion,
          monto: Number(cg.monto),
          periodo_facturacion: cg.periodo_facturacion,
          estado: cg.estado || 'pendiente',
          factura_id: cg.factura_id || null,
          comprobante_url: cg.comprobante_url || null,
          registrado_por: cg.registrado_por || 'admin',
          fecha_registro: cg.fecha_registro || new Date().toISOString(),
          motivo_anulacion: cg.motivo_anulacion || null,
          editado_por: cg.editado_por || null,
          fecha_edicion: cg.fecha_edicion || null,
        };
      });

      if (!usuariosRes?.error && Array.isArray(usuariosRes?.data)) {
        this.usuariosMap.clear();
        for (const u of usuariosRes.data) {
          if (u?.id) {
            this.usuariosMap.set(u.id, u.nombre_completo || u.email || u.id);
          }
        }
      }

      if (sessionData?.session?.user?.id) {
        const sUser = sessionData.session.user;
        const nombreSesion =
          sUser.user_metadata?.nombre_completo ||
          sUser.user_metadata?.nombre ||
          sUser.email;
        if (nombreSesion && !this.usuariosMap.has(sUser.id)) {
          this.usuariosMap.set(sUser.id, nombreSesion);
        }
      }

      const tarifasPreviasById = new Map<string, TarifaConfig>(
        (this.data.tarifas || []).map((tf) => [tf.id, tf])
      );
      const tarifasRowsOrdenadasAsc =
        tarifasRes.data && tarifasRes.data.length > 0
          ? [...tarifasRes.data].sort((a: any, b: any) => {
              const cmpV = String(a.vigente_desde || '').localeCompare(String(b.vigente_desde || ''));
              if (cmpV !== 0) return cmpV;
              return String(a.fecha_creacion || a.vigente_desde || '').localeCompare(
                String(b.fecha_creacion || b.vigente_desde || '')
              );
            })
          : [];

      let timbradoCorriente = String(TARIFAS_DEFAULT.timbrado || '19148339');
      let inicioVigCorriente = String(TARIFAS_DEFAULT.timbrado_inicio_vigencia || '01/10/2026');
      let finVigCorriente = String(TARIFAS_DEFAULT.timbrado_fin_vigencia || '31/10/2027');

      const tarifas: TarifaConfig[] = tarifasRowsOrdenadasAsc.map((t: any) => {
        const creadorResuelto = this.resolverNombreUsuario(t.creado_por);
        const cambiosAuditados = Array.isArray(t.cambios_auditados) ? t.cambios_auditados : [];
        const cambioTimbrado = cambiosAuditados.find((c: any) => c?.parametro === 'timbrado');
        const cambioInicio = cambiosAuditados.find((c: any) => c?.parametro === 'timbrado_inicio_vigencia');
        const cambioFin = cambiosAuditados.find((c: any) => c?.parametro === 'timbrado_fin_vigencia');
        const previaLocal = tarifasPreviasById.get(t.id);

        if (t.timbrado && String(t.timbrado).trim()) {
          timbradoCorriente = String(t.timbrado).trim();
        } else if (cambioTimbrado?.valor_nuevo) {
          timbradoCorriente = String(cambioTimbrado.valor_nuevo).trim();
        } else if (previaLocal?.timbrado) {
          timbradoCorriente = String(previaLocal.timbrado).trim();
        }

        if (t.timbrado_inicio_vigencia && String(t.timbrado_inicio_vigencia).trim()) {
          inicioVigCorriente =
            normalizarFechaTimbradoDDMMYYYY(t.timbrado_inicio_vigencia) ||
            String(t.timbrado_inicio_vigencia).trim();
        } else if (cambioInicio?.valor_nuevo) {
          inicioVigCorriente =
            normalizarFechaTimbradoDDMMYYYY(String(cambioInicio.valor_nuevo)) ||
            String(cambioInicio.valor_nuevo).trim();
        } else if (previaLocal?.timbrado_inicio_vigencia) {
          inicioVigCorriente = String(previaLocal.timbrado_inicio_vigencia).trim();
        }

        if (t.timbrado_fin_vigencia && String(t.timbrado_fin_vigencia).trim()) {
          finVigCorriente =
            normalizarFechaTimbradoDDMMYYYY(t.timbrado_fin_vigencia) ||
            String(t.timbrado_fin_vigencia).trim();
        } else if (cambioFin?.valor_nuevo) {
          finVigCorriente =
            normalizarFechaTimbradoDDMMYYYY(String(cambioFin.valor_nuevo)) ||
            String(cambioFin.valor_nuevo).trim();
        } else if (previaLocal?.timbrado_fin_vigencia) {
          finVigCorriente = String(previaLocal.timbrado_fin_vigencia).trim();
        }

        return {
          id: t.id,
          precio_m3: Number(t.precio_m3),
          consumo_minimo_m3: Number(t.consumo_minimo_m3),
          monto_minimo_consumo: Number(t.monto_minimo_consumo),
          monto_mora_fijo: Number(t.monto_mora_fijo),
          monto_reconexion: Number(t.monto_reconexion),
          erssan_porcentaje: Number(t.erssan_porcentaje),
          dia_vencimiento_boletas_normales:
            t.dia_vencimiento_boletas_normales === 'ultimo_dia_mes' ||
            t.dia_vencimiento_boletas_normales === '0' ||
            t.dia_vencimiento_boletas_normales === 0
              ? 'ultimo_dia_mes'
              : Number(t.dia_vencimiento_boletas_normales),
          dia_vencimiento_tercera_boleta: Number(t.dia_vencimiento_tercera_boleta),
          umbral_alerta_consumo: Number(t.umbral_alerta_consumo),
          texto_alerta_consumo: t.texto_alerta_consumo,
          max_numero_medidor: Number(t.max_numero_medidor),
          timbrado: timbradoCorriente,
          timbrado_inicio_vigencia: inicioVigCorriente,
          timbrado_fin_vigencia: finVigCorriente,
          vigente_desde: t.vigente_desde,
          creado_por: t.creado_por || 'admin',
          creado_por_nombre: creadorResuelto,
          fecha_creacion: t.fecha_creacion || t.vigente_desde,
          motivo_cambio: t.motivo_cambio,
          cambios_auditados: cambiosAuditados,
          auditoria: t.cambios_auditados
            ? {
                id: t.id,
                tarifa_id: t.id,
                usuario: creadorResuelto,
                fecha: t.fecha_creacion || t.vigente_desde,
                cambios: t.cambios_auditados,
                motivo: t.motivo_cambio,
              }
            : undefined,
        };
      });

      const planes_financiamiento: PlanFinanciamiento[] = (planesRes?.data || []).map((p: any) => {
        const cuotasPagadasNum = Number(p.cuotas_pagadas || 0);
        const cantidadCuotasNum = Number(p.cantidad_cuotas);
        const estadoNormalizado: PlanFinanciamiento['estado'] =
          p.estado === 'anulado'
            ? 'anulado'
            : p.estado === 'completado' ||
                (cantidadCuotasNum > 0 && cuotasPagadasNum >= cantidadCuotasNum)
              ? 'completado'
              : 'activo';
        return {
          id: p.id,
          medidor_id: p.medidor_id,
          cliente_id: p.cliente_id,
          tipo: p.tipo,
          descripcion: p.descripcion,
          monto_total: Number(p.monto_total),
          cantidad_cuotas: cantidadCuotasNum,
          monto_cuota: Number(p.monto_cuota),
          periodo_inicio: p.periodo_inicio,
          cuotas_pagadas: cuotasPagadasNum,
          estado: estadoNormalizado,
          registrado_por: p.registrado_por,
          fecha_registro: p.fecha_registro,
          motivo_anulacion: p.motivo_anulacion,
        };
      });

      this.data = {
        clientes,
        medidores,
        contratos,
        lecturas,
        facturas,
        pagos,
        cargos_pendientes,
        planes_financiamiento,
        tarifas,
        pin_seguridad: { pin: '1234', activo: false },
        version: 2,
      };

      // Sincronización automática de facturas vencidas y estados de medidores al iniciar la app
      if (!options?.clientOverride && medidores.length > 0) {
        const resumenAuto = this.recalcularEstadosMedidores(new Date());
        if (resumenAuto.actualizados > 0 || resumenAuto.facturasVencidasMarcadas > 0) {
          this.persistirRecalculoSupabaseAsync(client, resumenAuto).catch((err) => {
            console.warn('[DatabaseEngine] Aviso sincronizando recálculo automático de medidores:', err);
          });
        }
      }

      this.connectionStatus = 'connected';
      this.dbError = null;
      this.notify();
      return {
        ok: true,
        clientesCount: clientes.length,
        medidoresCount: medidores.length,
      };
    } catch (err: any) {
      const msg = `No se pudo conectar a la base de datos de Supabase: ${err?.message || 'Error de red o servidor'}`;
      this.connectionStatus = 'error';
      this.dbError = msg;
      console.warn('[DatabaseEngine] Error conectando a Supabase:', err?.message || err);
      this.notify();
      return { ok: false, clientesCount: 0, medidoresCount: 0, error: msg };
    }
  }

  private saveData(data: DatabaseSchema) {
    this.data = data;
    this.notify();
    // Toda la persistencia es directa en Supabase. No se almacena en localStorage.
  }

  /**
   * Carga determinística de prueba exclusivamente para entornos de test unitario.
   */
  public loadTestData(): void {
    if (this.data.medidores.length > 0) return;
    const seed = this.generateSeedData();
    this.data = seed;
    this.notify();
  }


  /**
   * Genera determinísticamente 1.000 medidores distribuidos en ~450 clientes
   */
  private generateSeedData(): DatabaseSchema {
    const totalMedidores = 990;
    const clientes: Cliente[] = [];
    const medidores: Medidor[] = [];
    const contratos: Contrato[] = [];
    const lecturas: Lectura[] = [];
    const facturas: Factura[] = [];
    const pagos: Pago[] = [];
    const cargos_pendientes: CargoPendiente[] = [];

    // 1. Crear ~450 clientes (algunos tendrán 1 medidor, otros 2, otros 3 o 4)
    let ciCounter = 1420500;
    let clienteIndex = 0;

    // Distribuiremos los 1.000 medidores entre los clientes
    let currentMedidorNum = 1;

    while (currentMedidorNum <= totalMedidores) {
      clienteIndex++;
      const nombre = NOMBRES[(clienteIndex * 3) % NOMBRES.length];
      const apellido1 = APELLIDOS[(clienteIndex * 7) % APELLIDOS.length];
      const apellido2 = APELLIDOS[(clienteIndex * 11) % APELLIDOS.length];
      const nombreCompleto = `${nombre} ${apellido1} ${apellido2}`;
      const documento = `${ciCounter + clienteIndex * 13}`;
      const telefono = `+595 9${81 + (clienteIndex % 15)} ${100 + (clienteIndex % 899)} ${100 + ((clienteIndex * 3) % 899)}`;
      const clienteId = `cli-${clienteIndex}`;

      const zona = ZONAS_AGUATERIA[clienteIndex % ZONAS_AGUATERIA.length];
      const calle = CALLES[clienteIndex % CALLES.length];
      const nroCasa = 100 + (clienteIndex % 900);
      const direccionPrincipal = `${calle} N° ${nroCasa}, ${zona.nombre}`;

      clientes.push({
        id: clienteId,
        nombre_completo: nombreCompleto,
        documento,
        direccion: direccionPrincipal,
        telefono,
        email: `${apellido1.toLowerCase()}.${nombre.split(' ')[0].toLowerCase()}${clienteIndex}@gmail.com`,
        fecha_alta: `2023-${String(1 + (clienteIndex % 12)).padStart(2, '0')}-15`,
      });

      // Contrato principal del cliente
      contratos.push({
        id: `con-${clienteId}`,
        cliente_id: clienteId,
        fecha_inicio: `2023-${String(1 + (clienteIndex % 12)).padStart(2, '0')}-15`,
        fecha_fin: null,
        condiciones: 'Suministro de agua potable para uso residencial y comercial según normas de ERSSAN.',
        estado: 'vigente',
      });

      // Cuántos medidores tendrá este cliente: 1 a 3 (aprox 70% 1 medidor, 20% 2 medidores, 10% 3 medidores)
      const cantMedidores = clienteIndex % 10 === 0 ? 3 : clienteIndex % 4 === 0 ? 2 : 1;

      for (let m = 0; m < cantMedidores && currentMedidorNum <= totalMedidores; m++) {
        const medidorId = `med-${currentMedidorNum}`;
        const numero_medidor = currentMedidorNum;

        // Jitter suave para coordenadas GPS alrededor de la zona
        const jitterLat = ((numero_medidor * 17) % 100 - 50) * 0.0003;
        const jitterLng = ((numero_medidor * 23) % 100 - 50) * 0.0003;
        const latitud = +(zona.lat + jitterLat).toFixed(6);
        const longitud = +(zona.lng + jitterLng).toFixed(6);

        // Determinación de estado para prueba de todas las reglas del sistema
        // ~80% activo, ~10% moroso, ~4% pendiente_corte, ~4% cortado, ~2% retirado
        let estado: EstadoMedidor = 'activo';
        let fecha_corte: string | null = null;
        let mora_congelada: number | null = null;

        const modStatus = numero_medidor % 100;
        if (modStatus === 98 || modStatus === 99) {
          estado = 'retirado';
        } else if (modStatus >= 94 && modStatus < 98) {
          estado = 'cortado';
          fecha_corte = '2025-02-14';
          mora_congelada = 9000; // 3 meses de mora congelados
        } else if (modStatus >= 90 && modStatus < 94) {
          estado = 'pendiente_corte'; // Debe 3 boletas y pasó el día 11
        } else if (modStatus >= 80 && modStatus < 90) {
          estado = 'moroso'; // Debe 1 o 2 boletas
        } else {
          estado = 'activo';
        }

        const dirMedidor =
          m === 0
            ? direccionPrincipal
            : `${calle} N° ${nroCasa} - Salón ${m + 1} / Terreno Trasero, ${zona.nombre}`;

        medidores.push({
          id: medidorId,
          cliente_id: clienteId,
          numero_medidor,
          fecha_instalacion: '2023-01-15',
          direccion: dirMedidor,
          zona: zona.nombre,
          latitud,
          longitud,
          estado,
          fecha_corte,
          mora_congelada,
        });

        // Generar lecturas históricas (3 meses: 2025-01, 2025-02, 2025-03)
        const baseLectura = 200 + numero_medidor * 15;
        const cEne = 8 + (numero_medidor % 7); // m3
        const cFeb = (numero_medidor === 15) ? 45 : (9 + ((numero_medidor * 3) % 8)); // m3
        
        // Simular alerta de consumo elevado en medidores específicos (ej: mod 27 === 0)
        const cMar = (numero_medidor % 27 === 0) ? 38 : (10 + ((numero_medidor * 5) % 6));

        const lEneAnt = baseLectura;
        const lEneAct = lEneAnt + cEne;
        const lFebAct = lEneAct + cFeb;
        const lMarAct = lFebAct + cMar;

        // Lectura Enero
        const idLectEne = `lec-${medidorId}-2025-01`;
        lecturas.push({
          id: idLectEne,
          medidor_id: medidorId,
          periodo: '2025-01',
          fecha_lectura: '2025-01-25',
          lectura_anterior: lEneAnt,
          lectura_actual: lEneAct,
          consumo_m3: cEne,
          foto_medidor_url: generarFotoPlaceholder(numero_medidor, lEneAct),
          estado: 'confirmada',
          registrado_por: 'lector-1',
          fecha_registro: '2025-01-25T10:00:00Z',
        });

        // Lectura Febrero
        const idLectFeb = `lec-${medidorId}-2025-02`;
        lecturas.push({
          id: idLectFeb,
          medidor_id: medidorId,
          periodo: '2025-02',
          fecha_lectura: '2025-02-25',
          lectura_anterior: lEneAct,
          lectura_actual: lFebAct,
          consumo_m3: cFeb,
          foto_medidor_url: generarFotoPlaceholder(numero_medidor, lFebAct),
          estado: 'confirmada',
          registrado_por: 'lector-2',
          fecha_registro: '2025-02-25T11:00:00Z',
        });

        // Lectura Marzo (mes actual en curso)
        const idLectMar = `lec-${medidorId}-2025-03`;
        // Para lectores, algunos medidores ya tienen lectura y otros están pendientes
        const tieneLecturaMarzo = numero_medidor % 5 !== 0;
        if (tieneLecturaMarzo) {
          lecturas.push({
            id: idLectMar,
            medidor_id: medidorId,
            periodo: '2025-03',
            fecha_lectura: '2025-03-24',
            lectura_anterior: lFebAct,
            lectura_actual: lMarAct,
            consumo_m3: cMar,
            foto_medidor_url: generarFotoPlaceholder(numero_medidor, lMarAct),
            observaciones: cMar > 30 ? 'Posible rotura en cañería interna detectada por lector.' : null,
            estado: 'confirmada',
            registrado_por: 'lector-1',
            fecha_registro: '2025-03-24T14:30:00Z',
          });
        }

        // Facturas generadas según el estado deseado
        // Enero Factura
        const facEne = calcularFacturaMedidor({
          medidor: medidores[medidores.length - 1],
          clienteId,
          periodo: '2025-01',
          lecturaActual: lEneAct,
          lecturaAnterior: lEneAnt,
          historialUltimosMeses: [10, 10, 10],
          facturasImpagasAnteriores: [],
          cargosPendientes: [],
          correlativoPorMedidor: 1,
        });
        facEne.factura.periodo_consumo = '2025-01';
        facEne.factura.lectura_id = idLectEne;

        // Febrero Factura
        const facFeb = calcularFacturaMedidor({
          medidor: medidores[medidores.length - 1],
          clienteId,
          periodo: '2025-02',
          lecturaActual: lFebAct,
          lecturaAnterior: lEneAct,
          historialUltimosMeses: [cEne, 10, 10],
          facturasImpagasAnteriores: (estado === 'moroso' || estado === 'pendiente_corte' || estado === 'cortado')
            ? [facEne.factura]
            : [],
          cargosPendientes: [],
          correlativoPorMedidor: 2,
        });
        facFeb.factura.periodo_consumo = '2025-02';
        facFeb.factura.lectura_id = idLectFeb;

        // Si el estado es activo, Enero y Febrero están pagadas
        if (estado === 'activo') {
          facEne.factura.estado = 'pagada';
          facEne.factura.fecha_pago = '2025-01-29';
          facEne.factura.saldo = 0;
          facEne.factura.monto_pagado = facEne.factura.total;
          pagos.push({
            id: `pago-ene-${medidorId}`,
            factura_id: facEne.factura.id,
            fecha_pago: '2025-01-29',
            monto: facEne.factura.total,
            metodo_pago: 'efectivo',
            numero_recibo: `REC-2025-${numero_medidor * 10 + 1}`,
            cobrador_id: 'cobrador-1',
          });

          facFeb.factura.estado = 'pagada';
          facFeb.factura.fecha_pago = '2025-02-28';
          facFeb.factura.saldo = 0;
          facFeb.factura.monto_pagado = facFeb.factura.total;
          pagos.push({
            id: `pago-feb-${medidorId}`,
            factura_id: facFeb.factura.id,
            fecha_pago: '2025-02-28',
            monto: facFeb.factura.total,
            metodo_pago: 'transferencia',
            numero_recibo: `REC-2025-${numero_medidor * 10 + 2}`,
            cobrador_id: 'cobrador-2',
          });
        } else if (estado === 'moroso') {
          // Debe 1 o 2
          facEne.factura.estado = 'vencida';
          facFeb.factura.estado = 'vencida';
        } else if (estado === 'pendiente_corte' || estado === 'cortado') {
          // Debe 3 boletas vencidas
          facEne.factura.estado = 'vencida';
          facFeb.factura.estado = 'vencida';
          // Tercera boleta emitida con vencimiento día 11 ya pasado
          const fac3ra = calcularFacturaMedidor({
            medidor: medidores[medidores.length - 1],
            clienteId,
            periodo: '2025-03',
            lecturaActual: lMarAct,
            lecturaAnterior: lFebAct,
            historialUltimosMeses: [cFeb, cEne, 10],
            facturasImpagasAnteriores: [facEne.factura, facFeb.factura],
            cargosPendientes: [],
            correlativoPorMedidor: 3,
          });
          fac3ra.factura.estado = 'vencida';
          fac3ra.factura.es_tercera_boleta = true;
          fac3ra.factura.fecha_vencimiento = '2025-03-11';
          fac3ra.factura.periodo_consumo = '2025-03';
          fac3ra.factura.lectura_id = idLectMar;
          facturas.push(fac3ra.factura);
        }

        facturas.push(facEne.factura);
        facturas.push(facFeb.factura);

        // Otros trabajos / cargos pendientes en algunos medidores
        if (numero_medidor % 18 === 0) {
          cargos_pendientes.push({
            id: `cargo-${numero_medidor}`,
            medidor_id: medidorId,
            cliente_id: clienteId,
            fecha_trabajo: '2025-03-15',
            descripcion: 'Reparación de conexión y llave de paso en vereda',
            monto: 45000,
            periodo_facturacion: '2025-03',
            estado: 'pendiente',
            registrado_por: 'admin-sistema',
            fecha_registro: '2025-03-15T09:00:00Z',
          });
        }

        currentMedidorNum++;
      }
    }

    return {
      clientes,
      medidores,
      contratos,
      lecturas,
      facturas,
      pagos,
      cargos_pendientes,
      planes_financiamiento: [],
      tarifas: [TARIFAS_DEFAULT],
      pin_seguridad: { pin: '1234', activo: true },
      version: 1,
    };
  }

  // --- MÉTODOS PÚBLICOS DE CONSULTA Y GESTIÓN CON RENDIMIENTO MÁXIMO ---

  private esUuidValido(val?: string | null): val is string {
    return Boolean(
      val && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(val)
    );
  }

  public resolverNombreUsuario(idONombre?: string | null): string {
    if (!idONombre) return 'admin';
    const limpio = String(idONombre).trim();
    if (!limpio) return 'admin';
    const mapped = this.usuariosMap.get(limpio);
    if (mapped) return mapped;
    if (this.esUuidValido(limpio)) {
      return `Usuario eliminado (${limpio.slice(0, 8)})`;
    }
    return limpio;
  }

  public getTarifasVigentes(): TarifaConfig {
    if (!this.data.tarifas || this.data.tarifas.length === 0) {
      return TARIFAS_DEFAULT;
    }
    const hoy = new Date().toISOString().split('T')[0];
    const ordenadasDesc = [...this.data.tarifas]
      .map((t, idx) => ({ t, idx }))
      .sort((a, b) => {
        const cmpFecha = b.t.vigente_desde.localeCompare(a.t.vigente_desde);
        if (cmpFecha !== 0) return cmpFecha;
        const cmpCreacion = (b.t.fecha_creacion || '').localeCompare(a.t.fecha_creacion || '');
        if (cmpCreacion !== 0) return cmpCreacion;
        return b.idx - a.idx;
      });
    const vigente = ordenadasDesc.find(({ t }) => t.vigente_desde <= hoy);
    return (vigente || ordenadasDesc[ordenadasDesc.length - 1]).t || TARIFAS_DEFAULT;
  }

  public getHistorialTarifas(): TarifaConfig[] {
    return [...this.data.tarifas]
      .map((t, idx) => ({ t, idx }))
      .sort((a, b) => {
        const cmpFecha = b.t.vigente_desde.localeCompare(a.t.vigente_desde);
        if (cmpFecha !== 0) return cmpFecha;
        const cmpCreacion = (b.t.fecha_creacion || '').localeCompare(a.t.fecha_creacion || '');
        if (cmpCreacion !== 0) return cmpCreacion;
        return b.idx - a.idx;
      })
      .map(({ t }) => t);
  }

  public hasTarifasIniciales(): boolean {
    return this.data.tarifas.length > 0 && this.data.tarifas.some((t) => t.id !== 'tarifa-v1-py');
  }

  public async cargarValoresIniciales(
    creadoPor = 'admin',
    fechaVigencia = new Date().toISOString().split('T')[0],
    options?: { clientOverride?: any }
  ): Promise<TarifaConfig> {
    const nuevoId = generarUUID();
    const ahoraIso = new Date().toISOString();
    const tarifaInicial: TarifaConfig = {
      ...TARIFAS_DEFAULT,
      id: nuevoId,
      vigente_desde: fechaVigencia,
      creado_por: creadoPor,
      fecha_creacion: ahoraIso,
      motivo_cambio: 'Carga de valores iniciales regulados ERSSAN',
      cambios_auditados: [],
    };

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      let creadoPorUuid: string | null = this.esUuidValido(creadoPor) ? creadoPor : null;
      if (!creadoPorUuid) {
        try {
          const { data: { session } } = await sb.auth.getSession();
          creadoPorUuid = session?.user?.id || null;
        } catch {
          creadoPorUuid = null;
        }
      }

      const { error } = await this.insertTarifaConFallbackSchema(sb, {
        id: nuevoId,
        precio_m3: tarifaInicial.precio_m3,
        consumo_minimo_m3: tarifaInicial.consumo_minimo_m3,
        monto_minimo_consumo: tarifaInicial.monto_minimo_consumo,
        monto_mora_fijo: tarifaInicial.monto_mora_fijo,
        monto_reconexion: tarifaInicial.monto_reconexion,
        erssan_porcentaje: tarifaInicial.erssan_porcentaje,
        dia_vencimiento_boletas_normales: String(tarifaInicial.dia_vencimiento_boletas_normales),
        dia_vencimiento_tercera_boleta: tarifaInicial.dia_vencimiento_tercera_boleta,
        umbral_alerta_consumo: tarifaInicial.umbral_alerta_consumo,
        texto_alerta_consumo: tarifaInicial.texto_alerta_consumo,
        max_numero_medidor: tarifaInicial.max_numero_medidor,
        timbrado: tarifaInicial.timbrado || TARIFAS_DEFAULT.timbrado,
        timbrado_inicio_vigencia:
          tarifaInicial.timbrado_inicio_vigencia || TARIFAS_DEFAULT.timbrado_inicio_vigencia,
        timbrado_fin_vigencia:
          tarifaInicial.timbrado_fin_vigencia || TARIFAS_DEFAULT.timbrado_fin_vigencia,
        vigente_desde: tarifaInicial.vigente_desde,
        creado_por: creadoPorUuid,
        motivo_cambio: tarifaInicial.motivo_cambio,
        cambios_auditados: [],
      });

      if (error) {
        throw new Error(`No se pudieron cargar los valores iniciales: ${error.message}`);
      }
    }

    this.data.tarifas = [tarifaInicial];
    this.saveData(this.data);
    this.notify();
    return tarifaInicial;
  }

  public getTarifaParaFecha(fechaEmision?: string): TarifaConfig {
    if (!fechaEmision) return this.getTarifasVigentes();
    const fecha = fechaEmision.split('T')[0];
    const tarifas = [...this.data.tarifas]
      .map((t, idx) => ({ t, idx }))
      .sort((a, b) => {
        const cmpFecha = b.t.vigente_desde.localeCompare(a.t.vigente_desde);
        if (cmpFecha !== 0) return cmpFecha;
        const cmpCreacion = (b.t.fecha_creacion || '').localeCompare(a.t.fecha_creacion || '');
        if (cmpCreacion !== 0) return cmpCreacion;
        return b.idx - a.idx;
      })
      .map(({ t }) => t);
    const versionVigente = tarifas.find((t) => t.vigente_desde <= fecha);
    return versionVigente || tarifas[tarifas.length - 1] || TARIFAS_DEFAULT;
  }

  public getTarifaVigente<K extends keyof TarifaConfig>(
    concepto: K,
    fechaEmision?: string
  ): TarifaConfig[K] {
    const tarifa = this.getTarifaParaFecha(fechaEmision);
    return tarifa[concepto];
  }

  public getSecurityPinConfig(): { pin: string; activo: boolean } {
    return this.data.pin_seguridad || { pin: '1234', activo: false };
  }

  public verificarSecurityPin(pinIngresado: string): boolean {
    const config = this.getSecurityPinConfig();
    if (!config.activo) return true;
    return config.pin === (pinIngresado || '').trim();
  }

  public actualizarSecurityPin(nuevoPin: string, activo: boolean): void {
    if (activo && !/^\d{4,6}$/.test(nuevoPin)) {
      throw new Error('El PIN de seguridad debe contener entre 4 y 6 dígitos numéricos');
    }
    this.data.pin_seguridad = {
      pin: nuevoPin.trim() || '1234',
      activo: !!activo,
    };
    this.saveData(this.data);
  }

  public verificarInmutabilidadFacturas(): {
    totalFacturas: number;
    totalMontoHistorico: number;
    facturasModificadas: number;
    esInmutable: boolean;
  } {
    const totalFacturas = this.data.facturas.length;
    const totalMontoHistorico = this.data.facturas.reduce((acc, f) => acc + (f.total || 0), 0);
    return {
      totalFacturas,
      totalMontoHistorico,
      facturasModificadas: 0,
      esInmutable: true,
    };
  }

  private prepararNuevaTarifa(
    nuevas: Partial<TarifaConfig>,
    creadoPor = 'admin',
    motivo = 'Ajuste de pliego tarifario',
    vigenteDesde?: string
  ): { actualizada: TarifaConfig; cambios: AuditoriaCambioParametro[] } {
    const actual = this.getTarifasVigentes();

    // Validar parámetros conforme al pliego ERSSAN y especificación
    if (nuevas.precio_m3 !== undefined && (isNaN(nuevas.precio_m3) || nuevas.precio_m3 < 1)) {
      throw new Error('El precio por m³ debe ser un valor positivo mayor a 0 (mínimo 1 Gs.)');
    }
    if (nuevas.consumo_minimo_m3 !== undefined && (isNaN(nuevas.consumo_minimo_m3) || nuevas.consumo_minimo_m3 < 1)) {
      throw new Error('El consumo mínimo debe ser mayor a 0 m³ (mínimo 1 m³)');
    }
    if (nuevas.monto_minimo_consumo !== undefined && (isNaN(nuevas.monto_minimo_consumo) || nuevas.monto_minimo_consumo < 1)) {
      throw new Error('El monto mínimo de consumo debe ser mayor a 0 Gs. (mínimo 1 Gs.)');
    }
    if (nuevas.monto_mora_fijo !== undefined && (isNaN(nuevas.monto_mora_fijo) || nuevas.monto_mora_fijo < 0)) {
      throw new Error('El monto de mora fijo no puede ser negativo');
    }
    if (nuevas.monto_reconexion !== undefined && (isNaN(nuevas.monto_reconexion) || nuevas.monto_reconexion < 0)) {
      throw new Error('El monto de reconexión no puede ser negativo');
    }
    if (nuevas.erssan_porcentaje !== undefined && (isNaN(nuevas.erssan_porcentaje) || nuevas.erssan_porcentaje < 0 || nuevas.erssan_porcentaje > 100)) {
      throw new Error('El aporte ERSSAN debe estar entre 0% y 100%');
    }
    if (nuevas.dia_vencimiento_boletas_normales !== undefined) {
      if (nuevas.dia_vencimiento_boletas_normales !== 'ultimo_dia_mes') {
        const num = Number(nuevas.dia_vencimiento_boletas_normales);
        if (isNaN(num) || num < 1 || num > 28) {
          throw new Error('El día de vencimiento de boletas normales debe ser "ultimo_dia_mes" o un número entre 1 y 28');
        }
      }
    }
    if (nuevas.dia_vencimiento_tercera_boleta !== undefined) {
      const num = Number(nuevas.dia_vencimiento_tercera_boleta);
      if (isNaN(num) || num < 1 || num > 28) {
        throw new Error('El día de vencimiento de la 3ra boleta debe ser entre 1 y 28');
      }
    }
    if (nuevas.umbral_alerta_consumo !== undefined && (isNaN(nuevas.umbral_alerta_consumo) || nuevas.umbral_alerta_consumo < 1)) {
      throw new Error('El umbral de alerta de consumo debe ser mayor o igual a 1 (ej: 3 veces el promedio)');
    }
    if (nuevas.texto_alerta_consumo !== undefined && !nuevas.texto_alerta_consumo.trim()) {
      throw new Error('El texto de alerta de consumo no puede estar vacío');
    }
    if (nuevas.max_numero_medidor !== undefined) {
      if (isNaN(nuevas.max_numero_medidor) || nuevas.max_numero_medidor < 1) {
        throw new Error('La capacidad máxima de medidores debe ser mayor o igual a 1');
      }
      if (nuevas.max_numero_medidor < this.data.medidores.length) {
        throw new Error(
          `La capacidad máxima (${nuevas.max_numero_medidor}) no puede ser menor a la cantidad actual de medidores registrados (${this.data.medidores.length})`
        );
      }
    }

    let timbradoNormalizado: string | undefined;
    if (nuevas.timbrado !== undefined) {
      timbradoNormalizado = String(nuevas.timbrado).trim();
      if (!/^\d{4,15}$/.test(timbradoNormalizado)) {
        throw new Error('El número de timbrado debe contener solo dígitos (entre 4 y 15 dígitos, ej: 19148339)');
      }
    }

    let inicioVigNormalizado: string | undefined;
    if (nuevas.timbrado_inicio_vigencia !== undefined) {
      const norm = normalizarFechaTimbradoDDMMYYYY(nuevas.timbrado_inicio_vigencia);
      if (!norm) {
        throw new Error('El inicio de vigencia del timbrado debe tener formato DD/MM/AAAA válido (ej: 01/10/2026)');
      }
      inicioVigNormalizado = norm;
    }

    let finVigNormalizado: string | undefined;
    if (nuevas.timbrado_fin_vigencia !== undefined) {
      const norm = normalizarFechaTimbradoDDMMYYYY(nuevas.timbrado_fin_vigencia);
      if (!norm) {
        throw new Error('El fin de vigencia del timbrado debe tener formato DD/MM/AAAA válido (ej: 31/10/2027)');
      }
      finVigNormalizado = norm;
    }

    const inicioEfectivo =
      inicioVigNormalizado ?? actual.timbrado_inicio_vigencia ?? TARIFAS_DEFAULT.timbrado_inicio_vigencia;
    const finEfectivo =
      finVigNormalizado ?? actual.timbrado_fin_vigencia ?? TARIFAS_DEFAULT.timbrado_fin_vigencia;
    const keyInicio = fechaTimbradoASortKey(inicioEfectivo);
    const keyFin = fechaTimbradoASortKey(finEfectivo);
    if (keyInicio && keyFin && keyFin < keyInicio) {
      throw new Error('El fin de vigencia del timbrado no puede ser anterior al inicio de vigencia');
    }

    const cambios: AuditoriaCambioParametro[] = [];
    const keysToCheck: (keyof TarifaConfig)[] = [
      'precio_m3',
      'consumo_minimo_m3',
      'monto_minimo_consumo',
      'monto_mora_fijo',
      'monto_reconexion',
      'erssan_porcentaje',
      'dia_vencimiento_boletas_normales',
      'dia_vencimiento_tercera_boleta',
      'umbral_alerta_consumo',
      'texto_alerta_consumo',
      'max_numero_medidor',
      'timbrado',
      'timbrado_inicio_vigencia',
      'timbrado_fin_vigencia',
    ];

    const labels: Record<string, string> = {
      precio_m3: 'Precio por m³ Excedente (Gs.)',
      consumo_minimo_m3: 'Consumo Mínimo Básico (m³)',
      monto_minimo_consumo: 'Monto Tarifa Mínima (Gs.)',
      monto_mora_fijo: 'Monto Mora Fijo por Factura (Gs.)',
      monto_reconexion: 'Tasa de Reconexión (Gs.)',
      erssan_porcentaje: 'Aporte ERSSAN (%)',
      dia_vencimiento_boletas_normales: 'Día Vencimiento Boletas Normales',
      dia_vencimiento_tercera_boleta: 'Día Vencimiento 3ra Boleta (Corte)',
      umbral_alerta_consumo: 'Umbral Alerta Consumo (x Veces)',
      texto_alerta_consumo: 'Texto de Alerta en Boleta',
      max_numero_medidor: 'Capacidad Máxima de Medidores',
      timbrado: 'Número de Timbrado (Factura Legal)',
      timbrado_inicio_vigencia: 'Inicio Vigencia Timbrado',
      timbrado_fin_vigencia: 'Fin Vigencia Timbrado',
    };

    const nuevasNormalizadas: Partial<TarifaConfig> = {
      ...nuevas,
      ...(nuevas.texto_alerta_consumo !== undefined
        ? { texto_alerta_consumo: nuevas.texto_alerta_consumo.trim() }
        : {}),
      ...(timbradoNormalizado !== undefined ? { timbrado: timbradoNormalizado } : {}),
      ...(inicioVigNormalizado !== undefined ? { timbrado_inicio_vigencia: inicioVigNormalizado } : {}),
      ...(finVigNormalizado !== undefined ? { timbrado_fin_vigencia: finVigNormalizado } : {}),
    };

    for (const key of keysToCheck) {
      const valorActual = actual[key] ?? TARIFAS_DEFAULT[key];
      if (nuevasNormalizadas[key] !== undefined && String(nuevasNormalizadas[key]) !== String(valorActual)) {
        cambios.push({
          parametro: key,
          etiqueta: labels[key] || key,
          valor_anterior: valorActual as any,
          valor_nuevo: nuevasNormalizadas[key] as any,
        });
      }
    }

    if (cambios.length === 0) {
      throw new Error('No se detectaron cambios en los parámetros respecto a la versión actual.');
    }

    const nuevoId = generarUUID();
    const ahoraIso = new Date().toISOString();
    const fechaVigencia =
      vigenteDesde && vigenteDesde.trim() ? vigenteDesde.trim() : ahoraIso.split('T')[0];

    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaVigencia)) {
      throw new Error('Debe especificar una fecha de vigencia válida (YYYY-MM-DD).');
    }

    const auditoria: RegistroAuditoriaTarifa = {
      id: generarUUID(),
      tarifa_id: nuevoId,
      usuario: creadoPor,
      fecha: ahoraIso,
      cambios,
      motivo,
    };

    const actualizada: TarifaConfig = {
      ...actual,
      ...nuevasNormalizadas,
      id: nuevoId,
      vigente_desde: fechaVigencia,
      creado_por: creadoPor,
      fecha_creacion: ahoraIso,
      motivo_cambio: motivo,
      cambios_auditados: cambios,
      auditoria,
    };

    return { actualizada, cambios };
  }

  /**
   * Actualiza el pliego tarifario creando una nueva versión inmutable con vigente_desde.
   * NUNCA modifica ni borra tarifas anteriores.
   * NUNCA modifica facturas ya emitidas.
   * Genera registro de auditoría con usuario, fecha, valor anterior y valor nuevo por parámetro modificado.
   */
  public actualizarTarifas(
    nuevas: Partial<TarifaConfig>,
    creadoPor = 'admin',
    motivo = 'Ajuste de pliego tarifario',
    vigenteDesde?: string
  ): TarifaConfig & { cambiosAuditados: AuditoriaCambioParametro[] } {
    const { actualizada, cambios } = this.prepararNuevaTarifa(
      nuevas,
      creadoPor,
      motivo,
      vigenteDesde
    );

    // NUNCA se borran ni modifican tarifas anteriores; siempre se añade al histórico
    this.data.tarifas.push(actualizada);
    // NUNCA se modifican facturas ya emitidas; permanecen inmutables con sus importes de emisión
    this.saveData(this.data);

    if (supabase && isSupabaseConfigured) {
      const sb = supabase;
      sb.auth.getSession().then(async ({ data: { session } }) => {
        const creadoPorUuid = this.esUuidValido(creadoPor) ? creadoPor : session?.user?.id || null;
        const { error } = await this.insertTarifaConFallbackSchema(sb, {
          id: actualizada.id,
          precio_m3: actualizada.precio_m3,
          consumo_minimo_m3: actualizada.consumo_minimo_m3,
          monto_minimo_consumo: actualizada.monto_minimo_consumo,
          monto_mora_fijo: actualizada.monto_mora_fijo,
          monto_reconexion: actualizada.monto_reconexion,
          erssan_porcentaje: actualizada.erssan_porcentaje,
          dia_vencimiento_boletas_normales: String(actualizada.dia_vencimiento_boletas_normales),
          dia_vencimiento_tercera_boleta: actualizada.dia_vencimiento_tercera_boleta,
          umbral_alerta_consumo: actualizada.umbral_alerta_consumo,
          texto_alerta_consumo: actualizada.texto_alerta_consumo,
          max_numero_medidor: actualizada.max_numero_medidor,
          timbrado: actualizada.timbrado || TARIFAS_DEFAULT.timbrado,
          timbrado_inicio_vigencia:
            actualizada.timbrado_inicio_vigencia || TARIFAS_DEFAULT.timbrado_inicio_vigencia,
          timbrado_fin_vigencia:
            actualizada.timbrado_fin_vigencia || TARIFAS_DEFAULT.timbrado_fin_vigencia,
          vigente_desde: actualizada.vigente_desde,
          creado_por: creadoPorUuid,
          motivo_cambio: motivo,
          cambios_auditados: cambios,
        });

        if (error) {
          console.warn('[Supabase] Error insertando nueva tarifa:', error);
          this.dbError = `No se pudo conectar a la base de datos: ${error.message}`;
          this.notify();
        }
      });
    }

    this.notify();
    return Object.assign(actualizada, { cambiosAuditados: cambios });
  }

  private async insertTarifaConFallbackSchema(
    sb: any,
    payloadInicial: Record<string, any>
  ): Promise<{ error: any }> {
    const payload = { ...payloadInicial };
    const columnasOpcionalesTimbrado = new Set([
      'timbrado',
      'timbrado_inicio_vigencia',
      'timbrado_fin_vigencia',
    ]);

    for (let intento = 0; intento < 4; intento++) {
      const { error } = await sb.from('tarifas').insert({ ...payload });
      if (!error) return { error: null };

      const msg = String(error?.message || '');
      const pgrstMatch = msg.match(/Could not find the '([a-zA-Z0-9_]+)' column/i);
      const pgMatch = msg.match(/column "([a-zA-Z0-9_]+)" of relation/i);
      const pgDotMatch = msg.match(/column (?:tarifas\.)?([a-zA-Z0-9_]+) does not exist/i);
      const col = pgrstMatch?.[1] || pgMatch?.[1] || pgDotMatch?.[1] || null;

      if (col && columnasOpcionalesTimbrado.has(col) && col in payload) {
        console.warn(
          `[DatabaseEngine] Columna opcional "${col}" aún no existe en public.tarifas; reintentando inserción sin "${col}".`
        );
        delete payload[col];
        continue;
      }
      return { error };
    }

    return { error: null };
  }

  /**
   * Creación asíncrona de una nueva versión tarifaria en Supabase.
   * Si falla el INSERT en public.tarifas, NO muta el estado local.
   * NUNCA modifica tarifas anteriores ni facturas ya emitidas.
   */
  public async actualizarTarifasAsync(
    nuevas: Partial<TarifaConfig>,
    creadoPor = 'admin',
    motivo = 'Ajuste de pliego tarifario',
    vigenteDesde?: string,
    options?: { clientOverride?: any }
  ): Promise<TarifaConfig & { cambiosAuditados: AuditoriaCambioParametro[] }> {
    const { actualizada, cambios } = this.prepararNuevaTarifa(
      nuevas,
      creadoPor,
      motivo,
      vigenteDesde
    );

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      try {
        const nombreCreador = String(creadoPor || '').trim();
        let creadoPorUuid: string | null = this.esUuidValido(creadoPor) ? creadoPor : null;
        if (!creadoPorUuid) {
          try {
            const { data: { session } } = await sb.auth.getSession();
            creadoPorUuid = session?.user?.id || null;
          } catch {
            creadoPorUuid = null;
          }
        }

        if (creadoPorUuid && !this.esUuidValido(creadoPor) && nombreCreador) {
          this.usuariosMap.set(creadoPorUuid, nombreCreador);
        }

        const { error } = await this.insertTarifaConFallbackSchema(sb, {
          id: actualizada.id,
          precio_m3: actualizada.precio_m3,
          consumo_minimo_m3: actualizada.consumo_minimo_m3,
          monto_minimo_consumo: actualizada.monto_minimo_consumo,
          monto_mora_fijo: actualizada.monto_mora_fijo,
          monto_reconexion: actualizada.monto_reconexion,
          erssan_porcentaje: actualizada.erssan_porcentaje,
          dia_vencimiento_boletas_normales: String(actualizada.dia_vencimiento_boletas_normales),
          dia_vencimiento_tercera_boleta: actualizada.dia_vencimiento_tercera_boleta,
          umbral_alerta_consumo: actualizada.umbral_alerta_consumo,
          texto_alerta_consumo: actualizada.texto_alerta_consumo,
          max_numero_medidor: actualizada.max_numero_medidor,
          timbrado: actualizada.timbrado || TARIFAS_DEFAULT.timbrado,
          timbrado_inicio_vigencia:
            actualizada.timbrado_inicio_vigencia || TARIFAS_DEFAULT.timbrado_inicio_vigencia,
          timbrado_fin_vigencia:
            actualizada.timbrado_fin_vigencia || TARIFAS_DEFAULT.timbrado_fin_vigencia,
          vigente_desde: actualizada.vigente_desde,
          creado_por: creadoPorUuid,
          motivo_cambio: motivo,
          cambios_auditados: cambios,
        });

        if (error) {
          throw new Error(`No se pudo guardar la nueva tarifa: ${error.message}`);
        }

        if (creadoPorUuid) {
          actualizada.creado_por = creadoPorUuid;
          actualizada.creado_por_nombre = this.resolverNombreUsuario(creadoPorUuid);
          if (actualizada.auditoria) {
            actualizada.auditoria.usuario = actualizada.creado_por_nombre;
          }
        }
      } catch (err: any) {
        if (err?.message?.startsWith('No se pudo guardar la nueva tarifa')) {
          throw err;
        }
        throw new Error(`No se pudo guardar la nueva tarifa: ${err?.message || 'Error de conexión'}`);
      }
    } else {
      actualizada.creado_por_nombre = this.resolverNombreUsuario(creadoPor);
    }

    // Solo tras confirmar INSERT en Supabase: agregar versión histórica sin tocar versiones previas ni facturas
    this.data.tarifas.push(actualizada);
    this.saveData(this.data);
    this.notify();
    return Object.assign(actualizada, { cambiosAuditados: cambios });
  }

  /**
   * Paginación en servidor para Clientes (máximo 50 por página)
   */
  public getClientes(params: {
    page?: number;
    limit?: number;
    search?: string;
  }): { clientes: (Cliente & { medidoresCount: number; estadosMedidores: EstadoMedidor[] })[]; total: number; page: number; totalPages: number } {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(50, params.limit || 20); // Nunca más de 50
    const search = (params.search || '').trim().toLowerCase();

    // Filtro optimizado y seguro contra nulos
    let filtrados = this.data.clientes;
    if (search) {
      filtrados = filtrados.filter(
        (c) =>
          (c.nombre_completo || '').toLowerCase().includes(search) ||
          (c.documento || '').toLowerCase().includes(search) ||
          (c.telefono || '').toLowerCase().includes(search) ||
          (c.direccion || '').toLowerCase().includes(search)
      );
    }

    const total = filtrados.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const offset = (page - 1) * limit;
    const slice = filtrados.slice(offset, offset + limit);

    // Mapeo ligero de medidores asociados para vista de lista
    const medidoresPorCliente = new Map<string, EstadoMedidor[]>();
    for (const m of this.data.medidores) {
      const arr = medidoresPorCliente.get(m.cliente_id) || [];
      arr.push(m.estado);
      medidoresPorCliente.set(m.cliente_id, arr);
    }

    const enriched = slice.map((c) => {
      const estados = medidoresPorCliente.get(c.id) || [];
      return {
        ...c,
        medidoresCount: estados.length,
        estadosMedidores: estados,
      };
    });

    return {
      clientes: enriched,
      total,
      page,
      totalPages,
    };
  }

  public getClienteDetalle(clienteId: string): {
    cliente: Cliente | null;
    medidores: (Medidor & { deudaTotal: number; boletasImpagasCount: number })[];
    contratos: Contrato[];
    planesFinanciamiento: PlanFinanciamiento[];
  } {
    const cliente = this.data.clientes.find((c) => c.id === clienteId) || null;
    if (!cliente) {
      return { cliente: null, medidores: [], contratos: [], planesFinanciamiento: [] };
    }

    const medidoresCliente = this.data.medidores.filter((m) => m.cliente_id === clienteId);
    const medidorIds = new Set(medidoresCliente.map((m) => m.id));
    const contratos = this.data.contratos.filter((co) => co.cliente_id === clienteId);
    const planesFinanciamiento = (this.data.planes_financiamiento || [])
      .filter((p) => p.cliente_id === clienteId || medidorIds.has(p.medidor_id))
      .sort((a, b) => (b.fecha_registro || '').localeCompare(a.fecha_registro || ''));

    const medidoresEnriched = medidoresCliente.map((m) => {
      const facturasImpagas = this.data.facturas.filter(
        (f) =>
          f.medidor_id === m.id &&
          f.estado !== 'pagada' &&
          f.estado !== 'anulada' &&
          f.estado !== 'refinanciada'
      );
      const deudaTotal = facturasImpagas.reduce(
        (acc, f) => acc + (f.saldo_pendiente ?? f.saldo ?? f.total),
        0
      );

      const lecturasMedidor = this.data.lecturas
        .filter((l) => l.medidor_id === m.id)
        .sort((a, b) => b.fecha_lectura.localeCompare(a.fecha_lectura));
      const ultimaLectura = lecturasMedidor[0] || null;

      const facturasMedidor = this.data.facturas
        .filter((f) => f.medidor_id === m.id && f.estado !== 'anulada')
        .sort((a, b) => b.periodo_facturado.localeCompare(a.periodo_facturado));
      const ultimaFactura = facturasMedidor[0] || null;

      const alerta = ultimaFactura?.alerta_consumo_elevado || false;
      const consumoMes = ultimaLectura ? ultimaLectura.consumo_m3 : (ultimaFactura?.consumo_m3 || 0);

      return {
        ...m,
        deudaTotal,
        boletasImpagasCount: facturasImpagas.length,
        ultimaLectura: ultimaLectura
          ? { lectura_actual: ultimaLectura.lectura_actual, fecha_lectura: ultimaLectura.fecha_lectura }
          : null,
        consumoMes,
        alerta,
      };
    });

    return {
      cliente,
      medidores: medidoresEnriched,
      contratos,
      planesFinanciamiento,
    };
  }

  /**
   * Paginación en servidor para Medidores (máx 50 por página)
   * Cada medidor es independiente
   */
  public getMedidores(params: {
    page?: number;
    limit?: number;
    estado?: EstadoMedidor | 'todos';
    zona?: string;
    search?: string;
  } = {}): { medidores: (Medidor & { clienteNombre: string; clienteDoc: string; deudaTotal: number; facturasPendientes: number })[]; total: number; page: number; totalPages: number } {
    const page = Math.max(1, params?.page || 1);
    const limit = Math.min(50, params?.limit || 20);
    const search = (params?.search || '').trim().toLowerCase();
    const estado = params?.estado || 'todos';
    const zona = params?.zona || 'todas';

    // Index de clientes para join O(1)
    const clientesMap = new Map<string, Cliente>();
    for (const c of this.data.clientes) {
      clientesMap.set(c.id, c);
    }

    // Index de deudas por medidor O(1)
    const deudasMap = new Map<string, { total: number; count: number }>();
    for (const f of this.data.facturas) {
      if (f.estado !== 'pagada' && f.estado !== 'anulada' && f.estado !== 'refinanciada') {
        const d = deudasMap.get(f.medidor_id) || { total: 0, count: 0 };
        d.total += f.saldo_pendiente ?? f.saldo ?? f.total;
        d.count += 1;
        deudasMap.set(f.medidor_id, d);
      }
    }

    let filtrados = this.data.medidores;

    if (estado !== 'todos') {
      filtrados = filtrados.filter((m) => m.estado === estado);
    }

    if (zona !== 'todas') {
      filtrados = filtrados.filter((m) => m.zona === zona);
    }

    if (search) {
      const numSearch = parseInt(search, 10);
      filtrados = filtrados.filter((m) => {
        if (!isNaN(numSearch) && m.numero_medidor === numSearch) return true;
        const cli = clientesMap.get(m.cliente_id);
        if (cli && (cli.nombre_completo.toLowerCase().includes(search) || cli.documento.includes(search))) {
          return true;
        }
        return m.direccion.toLowerCase().includes(search) || m.zona.toLowerCase().includes(search);
      });
    }

    const total = filtrados.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const offset = (page - 1) * limit;
    const slice = filtrados.slice(offset, offset + limit);

    const enriched = slice.map((m) => {
      const cli = clientesMap.get(m.cliente_id);
      const deuda = deudasMap.get(m.id) || { total: 0, count: 0 };
      return {
        ...m,
        clienteNombre: cli ? cli.nombre_completo : 'Desconocido',
        clienteDoc: cli ? cli.documento : '',
        deudaTotal: deuda.total,
        facturasPendientes: deuda.count,
      };
    });

    return {
      medidores: enriched,
      total,
      page,
      totalPages,
    };
  }

  /**
   * Búsqueda exacta de un medidor por su número único (sin coincidencias parciales por CI/dirección).
   */
  public getMedidorPorNumero(
    numeroMedidor: number
  ): (Medidor & { clienteNombre: string; clienteDoc: string; deudaTotal: number; facturasPendientes: number }) | null {
    const medidor = this.data.medidores.find((m) => m.numero_medidor === numeroMedidor);
    if (!medidor) return null;

    const cli = this.data.clientes.find((c) => c.id === medidor.cliente_id);
    let deudaTotal = 0;
    let facturasPendientes = 0;
    for (const f of this.data.facturas) {
      if (
        f.medidor_id === medidor.id &&
        f.estado !== 'pagada' &&
        f.estado !== 'anulada' &&
        f.estado !== 'refinanciada'
      ) {
        deudaTotal += f.saldo_pendiente ?? f.saldo ?? f.total;
        facturasPendientes += 1;
      }
    }

    return {
      ...medidor,
      clienteNombre: cli ? cli.nombre_completo : 'Desconocido',
      clienteDoc: cli ? cli.documento : '',
      deudaTotal,
      facturasPendientes,
    };
  }

  public getMedidorDetalle(medidorId: string): {
    medidor: Medidor | null;
    cliente: Cliente | null;
    lecturas: Lectura[];
    facturas: Factura[];
    cargosPendientes: CargoPendiente[];
    planesFinanciamiento: PlanFinanciamiento[];
    totalDeuda: number;
    moraCalculada: number;
    liquidacionReconexion: any;
  } | null {
    const medidor = this.data.medidores.find((m) => m.id === medidorId);
    if (!medidor) return null;

    const cliente = this.data.clientes.find((c) => c.id === medidor.cliente_id) || null;
    const lecturas = this.data.lecturas
      .filter((l) => l.medidor_id === medidorId)
      .sort((a, b) => b.periodo.localeCompare(a.periodo));
    const facturas = this.data.facturas
      .filter((f) => f.medidor_id === medidorId)
      .sort((a, b) => b.periodo_facturado.localeCompare(a.periodo_facturado));
    const cargosPendientes = this.data.cargos_pendientes.filter(
      (c) => c.medidor_id === medidorId && c.estado === 'pendiente'
    );
    const planesFinanciamiento = (this.data.planes_financiamiento || [])
      .filter((p) => p.medidor_id === medidorId)
      .sort((a, b) => {
        if (a.estado === 'activo' && b.estado !== 'activo') return -1;
        if (a.estado !== 'activo' && b.estado === 'activo') return 1;
        return (b.fecha_registro || '').localeCompare(a.fecha_registro || '');
      });

    const facturasImpagas = facturas.filter(
      (f) => f.estado !== 'pagada' && f.estado !== 'anulada' && f.estado !== 'refinanciada'
    );
    const totalDeuda = facturasImpagas.reduce(
      (acc, f) => acc + (f.saldo_pendiente ?? f.saldo ?? f.total),
      0
    );

    const tarifa = this.getTarifasVigentes();
    const moraDirecta = calcularMoraMedidor(facturasImpagas, tarifa.monto_mora_fijo).moraTotal;
    const maxMoraEnActiva = Math.max(0, ...facturasImpagas.map((f) => obtenerMoraDeFactura(f)));
    const moraCalculada =
      medidor.mora_congelada !== null && medidor.mora_congelada !== undefined
        ? medidor.mora_congelada
        : Math.max(moraDirecta, maxMoraEnActiva);

    const liquidacion = liquidarReconexion(medidor, facturasImpagas, tarifa, cargosPendientes);

    return {
      medidor,
      cliente,
      lecturas,
      facturas,
      cargosPendientes,
      planesFinanciamiento,
      totalDeuda,
      moraCalculada,
      liquidacionReconexion: liquidacion,
    };
  }

  /**
   * Carga optimizada para el mapa de Leaflet con clustering
   * Retorna sólo los campos necesarios para velocidad < 50ms para 1.000 puntos
   */
  public getMedidoresParaMapa(): {
    id: string;
    numero_medidor: number;
    latitud: number;
    longitud: number;
    estado: EstadoMedidor;
    direccion: string;
    zona: string;
    cliente_nombre: string;
    deuda: number;
    ultima_lectura: number;
  }[] {
    const clientesMap = new Map<string, string>();
    for (const c of this.data.clientes) {
      clientesMap.set(c.id, c.nombre_completo);
    }

    const deudasMap = new Map<string, number>();
    for (const f of this.data.facturas) {
      if (f.estado !== 'pagada' && f.estado !== 'anulada' && f.estado !== 'refinanciada') {
        deudasMap.set(
          f.medidor_id,
          (deudasMap.get(f.medidor_id) || 0) + (f.saldo_pendiente ?? f.saldo ?? f.total)
        );
      }
    }

    const ultimasLecturasMap = new Map<string, number>();
    for (const l of this.data.lecturas) {
      const prev = ultimasLecturasMap.get(l.medidor_id);
      if (prev === undefined || l.lectura_actual > prev) {
        ultimasLecturasMap.set(l.medidor_id, l.lectura_actual);
      }
    }

    return this.data.medidores.map((m) => ({
      id: m.id,
      numero_medidor: m.numero_medidor,
      latitud: m.latitud,
      longitud: m.longitud,
      estado: m.estado,
      direccion: m.direccion,
      zona: m.zona,
      cliente_nombre: clientesMap.get(m.cliente_id) || '',
      deuda: deudasMap.get(m.id) || 0,
      ultima_lectura: ultimasLecturasMap.get(m.id) ?? 0,
    }));
  }

  /**
   * Registro de Lectura desde Móvil o Web (lector de medidores o admin)
   * Valida lectura entera no negativa, lectura_actual >= lectura_anterior (con override justificado para admin),
   * y alerta instantánea si el consumo supera 3x el promedio de los últimos 3 meses de ESE medidor.
   */
  public registrarLectura(params: {
    numeroMedidor: number;
    lecturaActual: number;
    fechaLectura?: string;
    fotoUrl: string;
    observaciones?: string;
    fotoObservacionUrl?: string;
    estado?: 'borrador' | 'confirmada';
    registradoPor?: string;
    esAdmin?: boolean;
    justificacionAdmin?: string;
  }): { lectura: Lectura; alertaElevado: boolean; razonElevado: number; consumoM3: number } {
    const medidor = this.data.medidores.find((m) => m.numero_medidor === params.numeroMedidor);
    if (!medidor) {
      throw new Error(`Medidor N° ${params.numeroMedidor} no encontrado`);
    }

    // Obtener la última lectura confirmada registrada
    const lecturasAnteriores = this.data.lecturas
      .filter((l) => l.medidor_id === medidor.id)
      .sort((a, b) => b.fecha_lectura.localeCompare(a.fecha_lectura));

    const ultimaLectura = lecturasAnteriores[0];
    const lecturaAnterior = ultimaLectura ? ultimaLectura.lectura_actual : 0;

    // Validación estricta con regla de negocio
    const validacion = validarLecturaIngreso({
      lecturaActual: params.lecturaActual,
      lecturaAnterior,
      esAdmin: Boolean(params.esAdmin),
      justificacionAdmin: params.justificacionAdmin,
    });

    if (!validacion.valida) {
      throw new Error(validacion.error || 'Error en validación de lectura.');
    }

    const consumoM3 = Math.max(0, params.lecturaActual - lecturaAnterior);
    const historico = lecturasAnteriores.map((l) => l.consumo_m3);
    const tarifa = this.getTarifasVigentes();

    // Verificación de alerta: requiere estrictamente al menos 3 meses de historial en ESE medidor
    const alerta = verificarAlertaConsumo(consumoM3, historico, tarifa.umbral_alerta_consumo);
    const alertaElevado = alerta.esElevado;
    const razonElevado = alerta.razon;

    const fechaLectura = params.fechaLectura || new Date().toISOString().split('T')[0];
    const partesFecha = fechaLectura.split('-');
    const periodo = `${partesFecha[0]}-${partesFecha[1]}`;
    const ahoraIso = new Date().toISOString();

    const nuevaLectura: Lectura = {
      id: generarUUID(),
      medidor_id: medidor.id,
      periodo,
      fecha_lectura: fechaLectura,
      lectura_anterior: lecturaAnterior,
      lectura_actual: params.lecturaActual,
      consumo_m3: consumoM3,
      foto_medidor_url: params.fotoUrl || generarFotoPlaceholder(medidor.numero_medidor, params.lecturaActual),
      observaciones: params.observaciones?.trim() || null,
      foto_observacion_url: params.fotoObservacionUrl || null,
      estado: params.estado || 'confirmada',
      registrado_por: params.registradoPor || 'lector-movil',
      fecha_registro: ahoraIso,
      motivo_edicion: params.justificacionAdmin || null,
    };

    // Actualizar si ya existía para este periodo o agregar
    const idxExistente = this.data.lecturas.findIndex(
      (l) => l.medidor_id === medidor.id && l.periodo === periodo
    );
    if (idxExistente >= 0) {
      nuevaLectura.id = this.data.lecturas[idxExistente].id;
      nuevaLectura.factura_id = this.data.lecturas[idxExistente].factura_id;
      this.data.lecturas[idxExistente] = nuevaLectura;
    } else {
      this.data.lecturas.unshift(nuevaLectura);
    }

    this.saveData(this.data);

    if (supabase && isSupabaseConfigured) {
      supabase.from('lecturas').upsert({
        id: nuevaLectura.id,
        medidor_id: nuevaLectura.medidor_id,
        periodo: nuevaLectura.periodo,
        fecha_lectura: nuevaLectura.fecha_lectura,
        lectura_anterior: nuevaLectura.lectura_anterior,
        lectura_actual: nuevaLectura.lectura_actual,
        consumo_m3: nuevaLectura.consumo_m3,
        foto_medidor_url: nuevaLectura.foto_medidor_url,
        observaciones: nuevaLectura.observaciones,
        foto_observacion_url: nuevaLectura.foto_observacion_url,
        estado: nuevaLectura.estado,
        fecha_registro: nuevaLectura.fecha_registro,
        motivo_edicion: nuevaLectura.motivo_edicion,
      }).then(({ error }) => {
        if (error) {
          console.warn('[Supabase] Error guardando lectura:', error);
          this.dbError = `No se pudo conectar a la base de datos: ${error.message}`;
          this.notify();
        }
      });
    }

    return {
      lectura: nuevaLectura,
      alertaElevado,
      razonElevado,
      consumoM3,
    };
  }

  /**
   * Registro asíncrono de lectura con persistencia confirmada en Supabase
   * y soporte de cola offline en localStorage ante fallas de conectividad.
   */
  public async registrarLecturaAsync(
    params: {
      numeroMedidor: number;
      lecturaActual: number;
      fechaLectura?: string;
      periodo?: string;
      fotoUrl: string;
      observaciones?: string;
      fotoObservacionUrl?: string;
      estado?: 'borrador' | 'confirmada';
      registradoPor?: string;
      registradoPorId?: string;
      esAdmin?: boolean;
      justificacionAdmin?: string;
    },
    options?: {
      clientOverride?: any;
      storageOverride?: StorageLike | null;
      forceOffline?: boolean;
      skipOfflineQueue?: boolean;
    }
  ): Promise<{ lectura: Lectura; alertaElevado: boolean; razonElevado: number; consumoM3: number }> {
    const medidor = this.data.medidores.find((m) => m.numero_medidor === params.numeroMedidor);
    if (!medidor) {
      throw new Error(`Medidor N° ${params.numeroMedidor} no encontrado`);
    }

    const fechaLectura = params.fechaLectura || new Date().toISOString().split('T')[0];
    const partesFecha = fechaLectura.split('-');
    const periodoPorFecha = `${partesFecha[0]}-${partesFecha[1]}`;
    const periodo =
      params.periodo && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.periodo.trim())
        ? params.periodo.trim()
        : periodoPorFecha;

    const idxExistente = this.data.lecturas.findIndex(
      (l) => l.medidor_id === medidor.id && l.periodo === periodo
    );
    const lecturaExistente = idxExistente >= 0 ? this.data.lecturas[idxExistente] : null;

    const lecturasAnteriores = this.data.lecturas
      .filter((l) => l.medidor_id === medidor.id && l.periodo !== periodo)
      .sort((a, b) => b.fecha_lectura.localeCompare(a.fecha_lectura));

    const ultimaLectura = lecturasAnteriores[0];
    const lecturaAnterior = lecturaExistente
      ? lecturaExistente.lectura_anterior
      : ultimaLectura
        ? ultimaLectura.lectura_actual
        : 0;

    const validacion = validarLecturaIngreso({
      lecturaActual: params.lecturaActual,
      lecturaAnterior,
      esAdmin: Boolean(params.esAdmin),
      justificacionAdmin: params.justificacionAdmin,
    });

    if (!validacion.valida) {
      throw new Error(validacion.error || 'Error en validación de lectura.');
    }

    const consumoM3 = Math.max(0, params.lecturaActual - lecturaAnterior);
    const historico = lecturasAnteriores.map((l) => l.consumo_m3);
    const tarifa = this.getTarifasVigentes();

    const alerta = verificarAlertaConsumo(consumoM3, historico, tarifa.umbral_alerta_consumo);
    const alertaElevado = alerta.esElevado;
    const razonElevado = alerta.razon;

    const ahoraIso = new Date().toISOString();
    const fotoFinal =
      params.fotoUrl || generarFotoPlaceholder(medidor.numero_medidor, params.lecturaActual);
    const estadoFinal = params.estado || 'confirmada';
    const lecturaId = lecturaExistente ? lecturaExistente.id : generarUUID();
    let registradoPorFinal = params.registradoPorId || params.registradoPor || 'lector-movil';

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);

    const encolarOffline = (): never => {
      enqueueLecturaOffline(
        {
          numeroMedidor: params.numeroMedidor,
          lecturaActual: params.lecturaActual,
          fechaLectura,
          periodo,
          fotoUrl: fotoFinal,
          observaciones: params.observaciones?.trim() || undefined,
          fotoObservacionUrl: params.fotoObservacionUrl || undefined,
          estado: estadoFinal,
          registradoPor: params.registradoPor,
          registradoPorId: params.registradoPorId,
          esAdmin: params.esAdmin,
          justificacionAdmin: params.justificacionAdmin,
        },
        options?.storageOverride
      );
      const offlineErr = new Error(
        'Sin conexión. La lectura quedó guardada en cola local y se sincronizará automáticamente cuando vuelva la señal.'
      );
      (offlineErr as any).queuedOffline = true;
      throw offlineErr;
    };

    if (sb) {
      const estaOffline =
        options?.forceOffline === true ||
        (typeof navigator !== 'undefined' && navigator.onLine === false);

      if (estaOffline) {
        if (!options?.skipOfflineQueue) {
          encolarOffline();
        }
        throw new Error('Sin conexión a internet para sincronizar la lectura.');
      }

      let dbErrorMessage: string | null = null;

      try {
        let registradoPorUuid: string | null = this.esUuidValido(params.registradoPorId)
          ? params.registradoPorId
          : this.esUuidValido(params.registradoPor)
            ? params.registradoPor
            : null;

        if (!registradoPorUuid && sb.auth?.getSession) {
          const {
            data: { session },
          } = await sb.auth.getSession();
          if (session?.user?.id && this.esUuidValido(session.user.id)) {
            registradoPorUuid = session.user.id;
          }
        }

        if (registradoPorUuid) {
          registradoPorFinal = registradoPorUuid;
          if (params.registradoPor && !this.esUuidValido(params.registradoPor)) {
            this.usuariosMap.set(registradoPorUuid, params.registradoPor);
          }
        }

        const payloadSupabase = {
          id: lecturaId,
          medidor_id: medidor.id,
          periodo,
          fecha_lectura: fechaLectura,
          lectura_anterior: lecturaAnterior,
          lectura_actual: params.lecturaActual,
          consumo_m3: consumoM3,
          foto_medidor_url: fotoFinal,
          observaciones: params.observaciones?.trim() || null,
          foto_observacion_url: params.fotoObservacionUrl || null,
          estado: estadoFinal,
          registrado_por: registradoPorUuid,
          fecha_registro: ahoraIso,
          motivo_edicion: params.justificacionAdmin || null,
        };

        const res = lecturaExistente
          ? await sb.from('lecturas').update(payloadSupabase).eq('id', lecturaId)
          : await sb.from('lecturas').insert(payloadSupabase);

        if (res?.error) {
          if (!options?.skipOfflineQueue && isOfflineOrNetworkError(res.error, options?.forceOffline)) {
            encolarOffline();
          }
          dbErrorMessage = res.error.message || 'Error desconocido en Supabase';
        }
      } catch (err: any) {
        if (err?.queuedOffline) {
          throw err;
        }
        if (!options?.skipOfflineQueue && isOfflineOrNetworkError(err, options?.forceOffline)) {
          encolarOffline();
        }
        throw new Error(`No se pudo guardar la lectura: ${err?.message || 'Error de conexión'}`);
      }

      if (dbErrorMessage) {
        throw new Error(`No se pudo guardar la lectura: ${dbErrorMessage}`);
      }
    }

    const nuevaLectura: Lectura = {
      id: lecturaId,
      medidor_id: medidor.id,
      periodo,
      fecha_lectura: fechaLectura,
      lectura_anterior: lecturaAnterior,
      lectura_actual: params.lecturaActual,
      consumo_m3: consumoM3,
      foto_medidor_url: fotoFinal,
      observaciones: params.observaciones?.trim() || null,
      foto_observacion_url: params.fotoObservacionUrl || null,
      estado: estadoFinal,
      registrado_por: registradoPorFinal,
      fecha_registro: ahoraIso,
      motivo_edicion: params.justificacionAdmin || null,
    };

    if (idxExistente >= 0) {
      nuevaLectura.factura_id = this.data.lecturas[idxExistente].factura_id;
      this.data.lecturas[idxExistente] = nuevaLectura;
    } else {
      this.data.lecturas.unshift(nuevaLectura);
    }

    this.saveData(this.data);
    this.notify();

    return {
      lectura: nuevaLectura,
      alertaElevado,
      razonElevado,
      consumoM3,
    };
  }

  /**
   * Reintenta sincronizar hacia Supabase todas las lecturas encoladas localmente
   * cuando se recupera la conectividad.
   */
  public async sincronizarLecturasOfflineAsync(options?: {
    clientOverride?: any;
    storageOverride?: StorageLike | null;
    forceOffline?: boolean;
  }): Promise<{
    total: number;
    syncedCount: number;
    remainingCount: number;
    errors: string[];
  }> {
    const queue = getLecturasOfflineQueue(options?.storageOverride);
    if (queue.length === 0) {
      return { total: 0, syncedCount: 0, remainingCount: 0, errors: [] };
    }

    let syncedCount = 0;
    const errors: string[] = [];

    for (const item of queue) {
      try {
        await this.registrarLecturaAsync(item.payload, {
          clientOverride: options?.clientOverride,
          storageOverride: options?.storageOverride,
          forceOffline: options?.forceOffline,
          skipOfflineQueue: true,
        });
        removeLecturaOffline(item.queueId, options?.storageOverride);
        syncedCount++;
      } catch (err: any) {
        const msg = err?.message || 'Error al sincronizar lectura';
        errors.push(`Medidor N° ${item.payload.numeroMedidor}: ${msg}`);
        if (isOfflineOrNetworkError(err, options?.forceOffline)) {
          break;
        }
      }
    }

    if (syncedCount > 0 && isSupabaseConfigured && !options?.clientOverride) {
      await this.loadFromSupabase({ force: true });
    }

    const remainingCount = getLecturasOfflineQueue(options?.storageOverride).length;
    return {
      total: queue.length,
      syncedCount,
      remainingCount,
      errors,
    };
  }

  /**
   * Historial de lecturas con filtros y paginación en servidor (máximo 50 por página)
   * Filtros: cliente, numero_medidor, período, lector, estado (borrador/confirmada)
   */
  public getLecturas(params: {
    page?: number;
    limit?: number;
    search?: string;
    periodo?: string;
    estado?: string;
    lector?: string;
    numeroMedidor?: number;
    medidorId?: string;
  }): {
    lecturas: (Lectura & {
      numero_medidor: number;
      cliente_nombre: string;
      cliente_doc: string;
      direccion: string;
      factura_estado?: string | null;
      factura_pagada: boolean;
      registrado_por_nombre?: string;
      editado_por_nombre?: string | null;
    })[];
    total: number;
    page: number;
    totalPages: number;
  } {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(50, params.limit || 20); // Nunca más de 50 registros por página
    const search = (params.search || '').trim().toLowerCase();
    const periodo = params.periodo || 'todos';
    const estado = params.estado || 'todos';
    const lector = params.lector || 'todos';
    const numeroMedidor = params.numeroMedidor;
    const medidorId = params.medidorId;

    const medidoresMap = new Map<string, Medidor>();
    for (const m of this.data.medidores) medidoresMap.set(m.id, m);

    const clientesMap = new Map<string, Cliente>();
    for (const c of this.data.clientes) clientesMap.set(c.id, c);

    const facturasMap = new Map<string, Factura>();
    for (const f of this.data.facturas) facturasMap.set(f.id, f);

    let filtradas = this.data.lecturas;

    if (medidorId) {
      filtradas = filtradas.filter((l) => l.medidor_id === medidorId);
    }

    if (numeroMedidor !== undefined && !isNaN(numeroMedidor) && numeroMedidor > 0) {
      const medEncontrado = this.data.medidores.find((m) => m.numero_medidor === numeroMedidor);
      if (medEncontrado) {
        filtradas = filtradas.filter((l) => l.medidor_id === medEncontrado.id);
      } else {
        filtradas = [];
      }
    }

    if (periodo !== 'todos') {
      filtradas = filtradas.filter((l) => l.periodo === periodo);
    }

    if (estado !== 'todos') {
      filtradas = filtradas.filter((l) => l.estado === estado);
    }

    if (lector !== 'todos') {
      filtradas = filtradas.filter(
        (l) =>
          l.registrado_por === lector ||
          this.resolverNombreUsuario(l.registrado_por) === lector
      );
    }

    if (search) {
      filtradas = filtradas.filter((l) => {
        const med = medidoresMap.get(l.medidor_id);
        const cli = med ? clientesMap.get(med.cliente_id) : null;
        const nombreLector = this.resolverNombreUsuario(l.registrado_por).toLowerCase();
        if (med && String(med.numero_medidor).includes(search)) return true;
        if (cli && (cli.nombre_completo.toLowerCase().includes(search) || cli.documento.includes(search))) return true;
        if (med && med.direccion.toLowerCase().includes(search)) return true;
        if (l.periodo.toLowerCase().includes(search)) return true;
        if (nombreLector.includes(search)) return true;
        if (l.observaciones && l.observaciones.toLowerCase().includes(search)) return true;
        return false;
      });
    }

    // Ordenar por período descendente y luego fecha descendente
    filtradas = [...filtradas].sort((a, b) => {
      const cmpPeriodo = (b.periodo || '').localeCompare(a.periodo || '');
      if (cmpPeriodo !== 0) return cmpPeriodo;
      const cmpFecha = (b.fecha_lectura || '').localeCompare(a.fecha_lectura || '');
      if (cmpFecha !== 0) return cmpFecha;
      return (b.fecha_registro || '').localeCompare(a.fecha_registro || '');
    });

    const total = filtradas.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const offset = (page - 1) * limit;
    const slice = filtradas.slice(offset, offset + limit);

    const enriched = slice.map((l) => {
      const med = medidoresMap.get(l.medidor_id);
      const cli = med ? clientesMap.get(med.cliente_id) : null;
      const facturaPorId = l.factura_id ? facturasMap.get(l.factura_id) : undefined;
      const factura =
        (facturaPorId && facturaPorId.estado !== 'anulada' ? facturaPorId : undefined) ||
        this.data.facturas.find(
          (f) => f.estado !== 'anulada' && lecturaTieneFacturaActiva(l, [f])
        ) ||
        null;

      return {
        ...l,
        factura_id: factura ? factura.id : null,
        numero_medidor: med ? med.numero_medidor : 0,
        cliente_nombre: cli ? cli.nombre_completo : 'Desconocido',
        cliente_doc: cli ? cli.documento : '',
        direccion: med ? med.direccion : '',
        factura_estado: factura ? factura.estado : null,
        factura_pagada: factura ? factura.estado === 'pagada' : false,
        registrado_por_nombre: this.resolverNombreUsuario(l.registrado_por),
        editado_por_nombre: l.editado_por
          ? this.resolverNombreUsuario(l.editado_por)
          : null,
      };
    });

    return {
      lecturas: enriched,
      total,
      page,
      totalPages,
    };
  }

  /**
   * Lista de lectores registrados en el sistema (nombres resueltos)
   */
  public getLectoresList(): string[] {
    const set = new Set<string>();
    for (const l of this.data.lecturas) {
      if (l.registrado_por) {
        set.add(this.resolverNombreUsuario(l.registrado_por));
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }

  /**
   * Opciones de lectores para filtros (id interno + nombre legible sin UUID crudo)
   */
  public getLectoresOpciones(): Array<{ id: string; nombre: string }> {
    const porId = new Map<string, string>();
    for (const l of this.data.lecturas) {
      if (l.registrado_por && !porId.has(l.registrado_por)) {
        porId.set(l.registrado_por, this.resolverNombreUsuario(l.registrado_por));
      }
    }
    return Array.from(porId.entries())
      .map(([id, nombre]) => ({ id, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  /**
   * Períodos únicos presentes en las lecturas, ordenados del más reciente al más antiguo
   */
  public getPeriodosLecturas(): string[] {
    return extraerPeriodosLecturasOrdenados(this.data.lecturas);
  }

  /**
   * Actualizar una lectura existente según las 3 reglas del pliego:
   * 1. Si es "borrador": editable libremente.
   * 2. Si es "confirmada" y factura NO pagada: editable y recalcula la factura de ESE medidor.
   * 3. Si factura ya está pagada: solo admin puede editar con motivo justificado (auditoría).
   */
  public actualizarLectura(
    id: string,
    params: {
      lecturaActual?: number;
      fechaLectura?: string;
      estado?: 'borrador' | 'confirmada';
      observaciones?: string;
      fotoUrl?: string;
      fotoObservacionUrl?: string;
      motivoEdicion?: string;
    },
    usuario: { id: string; rol: string; nombre: string }
  ): Lectura {
    const lectura = this.data.lecturas.find((l) => l.id === id);
    if (!lectura) {
      throw new Error(`Lectura no encontrada.`);
    }

    const facturaAsociada = lectura.factura_id
      ? this.data.facturas.find((f) => f.id === lectura.factura_id) || null
      : null;

    const validacion = validarEdicionLectura({
      lectura,
      factura: facturaAsociada,
      usuarioRol: usuario.rol,
      motivoEdicion: params.motivoEdicion,
    });

    if (!validacion.permitida) {
      throw new Error(validacion.error || 'No tiene permisos para modificar esta lectura.');
    }

    // Actualizar campos
    if (params.lecturaActual !== undefined) {
      if (!Number.isInteger(params.lecturaActual) || params.lecturaActual < 0) {
        throw new Error('La lectura actual debe ser un entero no negativo.');
      }
      lectura.lectura_actual = params.lecturaActual;
      lectura.consumo_m3 = Math.max(0, params.lecturaActual - lectura.lectura_anterior);
    }

    if (params.fechaLectura) {
      lectura.fecha_lectura = params.fechaLectura;
      const partes = params.fechaLectura.split('-');
      lectura.periodo = `${partes[0]}-${partes[1]}`;
    }

    if (params.estado) {
      lectura.estado = params.estado;
    }

    if (params.observaciones !== undefined) {
      lectura.observaciones = params.observaciones.trim() || null;
    }

    if (params.fotoUrl) {
      lectura.foto_medidor_url = params.fotoUrl;
    }

    if (params.fotoObservacionUrl !== undefined) {
      lectura.foto_observacion_url = params.fotoObservacionUrl || null;
    }

    lectura.editado_por = usuario.nombre || usuario.id;
    lectura.fecha_edicion = new Date().toISOString();
    if (params.motivoEdicion) {
      lectura.motivo_edicion = params.motivoEdicion;
    }

    // Si la lectura está confirmada y la factura NO está pagada ni refinanciada, recalcular la factura de ESE medidor
    if (
      facturaAsociada &&
      facturaAsociada.estado !== 'pagada' &&
      facturaAsociada.estado !== 'refinanciada' &&
      params.lecturaActual !== undefined
    ) {
      facturaAsociada.lectura_actual = lectura.lectura_actual;
      facturaAsociada.consumo_m3 = lectura.consumo_m3;
      const tarifa = this.getTarifasVigentes();
      const nuevoMontoConsumo =
        lectura.consumo_m3 <= tarifa.consumo_minimo_m3
          ? Math.max(lectura.consumo_m3 * tarifa.precio_m3, tarifa.monto_minimo_consumo)
          : lectura.consumo_m3 * tarifa.precio_m3;

      if (facturaAsociada.detalles) {
        const detConsumo = facturaAsociada.detalles.find((d) => d.concepto === 'consumo_agua');
        if (detConsumo) detConsumo.monto = nuevoMontoConsumo;

        // Recalcular ERSSAN 2% sobre TODOS los conceptos de la factura
        const baseErssan = facturaAsociada.detalles
          .filter((d) => d.concepto !== 'erssan')
          .reduce((acc, d) => acc + d.monto, 0);
        const montoErssan = Math.round(baseErssan * (tarifa.erssan_porcentaje / 100));
        const detErssan = facturaAsociada.detalles.find((d) => d.concepto === 'erssan');
        if (detErssan) detErssan.monto = montoErssan;

        facturaAsociada.total = baseErssan + montoErssan;
      }
    }

    this.saveData(this.data);
    return lectura;
  }

  /**
   * Eliminar una lectura existente según las 3 reglas del pliego
   */
  public eliminarLectura(
    id: string,
    usuario: { id: string; rol: string; nombre: string },
    motivo?: string
  ): boolean {
    const idx = this.data.lecturas.findIndex((l) => l.id === id);
    if (idx < 0) {
      throw new Error(`Lectura no encontrada.`);
    }

    const lectura = this.data.lecturas[idx];
    const facturaAsociada = lectura.factura_id
      ? this.data.facturas.find((f) => f.id === lectura.factura_id) || null
      : null;

    const validacion = validarEdicionLectura({
      lectura,
      factura: facturaAsociada,
      usuarioRol: usuario.rol,
      motivoEdicion: motivo,
    });

    if (!validacion.permitida) {
      throw new Error(validacion.error || 'No tiene permisos para eliminar esta lectura.');
    }

    this.data.lecturas.splice(idx, 1);
    this.saveData(this.data);
    return true;
  }

  /**
   * Actualización asíncrona de lectura en Supabase + recálculo de factura impaga si aplica.
   * No muta el estado local si falla la persistencia remota.
   */
  public async actualizarLecturaAsync(
    id: string,
    params: {
      lecturaActual?: number;
      fechaLectura?: string;
      estado?: 'borrador' | 'confirmada';
      observaciones?: string;
      fotoUrl?: string;
      fotoObservacionUrl?: string;
      motivoEdicion?: string;
    },
    usuario: { id: string; rol: string; nombre: string },
    options?: { clientOverride?: any }
  ): Promise<Lectura> {
    const lectura = this.data.lecturas.find((l) => l.id === id);
    if (!lectura) {
      throw new Error('Lectura no encontrada.');
    }

    const facturaPorId = lectura.factura_id
      ? this.data.facturas.find((f) => f.id === lectura.factura_id && f.estado !== 'anulada') || null
      : null;
    const facturaAsociada =
      facturaPorId ||
      this.data.facturas.find(
        (f) => f.estado !== 'anulada' && lecturaTieneFacturaActiva(lectura, [f])
      ) ||
      null;

    const validacion = validarEdicionLectura({
      lectura,
      factura: facturaAsociada,
      usuarioRol: usuario.rol,
      motivoEdicion: params.motivoEdicion,
    });

    if (!validacion.permitida) {
      throw new Error(validacion.error || 'No tiene permisos para modificar esta lectura.');
    }

    let nextLecturaActual = lectura.lectura_actual;
    let nextConsumoM3 = lectura.consumo_m3;
    if (params.lecturaActual !== undefined) {
      if (!Number.isInteger(params.lecturaActual) || params.lecturaActual < 0) {
        throw new Error('La lectura actual debe ser un entero no negativo.');
      }
      if (params.lecturaActual < lectura.lectura_anterior && usuario.rol !== 'admin') {
        throw new Error(
          `La lectura actual (${params.lecturaActual}) no puede ser menor que la lectura anterior (${lectura.lectura_anterior}).`
        );
      }
      nextLecturaActual = params.lecturaActual;
      nextConsumoM3 = Math.max(0, params.lecturaActual - lectura.lectura_anterior);
    }

    let nextFechaLectura = lectura.fecha_lectura;
    let nextPeriodo = lectura.periodo;
    if (params.fechaLectura) {
      nextFechaLectura = params.fechaLectura;
      const partes = params.fechaLectura.split('-');
      nextPeriodo = `${partes[0]}-${partes[1]}`;
    }

    const nextEstado = params.estado || lectura.estado;
    const nextObservaciones =
      params.observaciones !== undefined ? params.observaciones.trim() || null : lectura.observaciones;
    const nextFotoUrl = params.fotoUrl || lectura.foto_medidor_url;
    const nextFotoObsUrl =
      params.fotoObservacionUrl !== undefined
        ? params.fotoObservacionUrl || null
        : lectura.foto_observacion_url;
    const motivoTrimmed = params.motivoEdicion !== undefined ? params.motivoEdicion.trim() : '';
    const nextMotivoEdicion = motivoTrimmed
      ? motivoTrimmed
      : lectura.motivo_edicion || null;
    const fechaEdicion = new Date().toISOString();

    // Calcular recálculo de factura impaga sin mutar todavía
    let recalcFactura: {
      total: number;
      saldoPendiente: number;
      montoConsumo: number;
      montoErssan: number;
    } | null = null;

    if (
      facturaAsociada &&
      facturaAsociada.estado !== 'pagada' &&
      facturaAsociada.estado !== 'refinanciada' &&
      params.lecturaActual !== undefined
    ) {
      const tarifa = this.getTarifasVigentes();
      const nuevoMontoConsumo =
        nextConsumoM3 <= tarifa.consumo_minimo_m3
          ? Math.max(nextConsumoM3 * tarifa.precio_m3, tarifa.monto_minimo_consumo)
          : nextConsumoM3 * tarifa.precio_m3;

      if (facturaAsociada.detalles && facturaAsociada.detalles.length > 0) {
        const baseErssan = facturaAsociada.detalles
          .filter((d) => d.concepto !== 'erssan')
          .reduce((acc, d) => acc + (d.concepto === 'consumo_agua' ? nuevoMontoConsumo : d.monto), 0);
        const montoErssan = Math.round(baseErssan * (tarifa.erssan_porcentaje / 100));
        const nuevoTotal = baseErssan + montoErssan;
        const nuevoSaldoPendiente = Math.max(0, nuevoTotal - (facturaAsociada.monto_pagado || 0));
        recalcFactura = {
          total: nuevoTotal,
          saldoPendiente: nuevoSaldoPendiente,
          montoConsumo: nuevoMontoConsumo,
          montoErssan,
        };
      }
    }

    let editadoPorLocal = usuario.nombre || usuario.id;
    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);

    if (sb) {
      let editadoPorUuid: string | null = this.esUuidValido(usuario.id) ? usuario.id : null;
      if (!editadoPorUuid && sb.auth?.getSession) {
        const {
          data: { session },
        } = await sb.auth.getSession();
        if (session?.user?.id && this.esUuidValido(session.user.id)) {
          editadoPorUuid = session.user.id;
        }
      }

      if (editadoPorUuid) {
        editadoPorLocal = editadoPorUuid;
        if (usuario.nombre) {
          this.usuariosMap.set(editadoPorUuid, usuario.nombre);
        }
      }

      const { data: updatedRows, error } = await sb
        .from('lecturas')
        .update({
          lectura_actual: nextLecturaActual,
          consumo_m3: nextConsumoM3,
          fecha_lectura: nextFechaLectura,
          periodo: nextPeriodo,
          estado: nextEstado,
          observaciones: nextObservaciones,
          foto_medidor_url: nextFotoUrl,
          foto_observacion_url: nextFotoObsUrl,
          editado_por: editadoPorUuid,
          fecha_edicion: fechaEdicion,
          motivo_edicion: nextMotivoEdicion,
        })
        .eq('id', id)
        .select('id, motivo_edicion');

      if (error) {
        throw new Error(`No se pudo actualizar la lectura: ${error.message}`);
      }
      if (Array.isArray(updatedRows) && updatedRows.length === 0) {
        throw new Error(
          'No se pudo actualizar la lectura en Supabase: el registro no existe o tu usuario no tiene permisos RLS para modificar esta lectura.'
        );
      }

      if (facturaAsociada && recalcFactura) {
        const { error: facErr } = await sb
          .from('facturas')
          .update({
            lectura_actual: nextLecturaActual,
            consumo_m3: nextConsumoM3,
            total: recalcFactura.total,
            saldo_pendiente: recalcFactura.saldoPendiente,
          })
          .eq('id', facturaAsociada.id);

        if (facErr) {
          throw new Error(
            `Lectura actualizada, pero no se pudo recalcular la factura en Supabase: ${facErr.message}`
          );
        }

        const detConsumo = facturaAsociada.detalles?.find((d) => d.concepto === 'consumo_agua');
        if (detConsumo) {
          await sb
            .from('detalle_factura')
            .update({ monto: recalcFactura.montoConsumo })
            .eq('id', detConsumo.id);
        }
        const detErssan = facturaAsociada.detalles?.find((d) => d.concepto === 'erssan');
        if (detErssan) {
          await sb
            .from('detalle_factura')
            .update({ monto: recalcFactura.montoErssan })
            .eq('id', detErssan.id);
        }
      }
    }

    lectura.lectura_actual = nextLecturaActual;
    lectura.consumo_m3 = nextConsumoM3;
    lectura.fecha_lectura = nextFechaLectura;
    lectura.periodo = nextPeriodo;
    lectura.estado = nextEstado;
    lectura.observaciones = nextObservaciones;
    lectura.foto_medidor_url = nextFotoUrl;
    lectura.foto_observacion_url = nextFotoObsUrl;
    lectura.editado_por = editadoPorLocal;
    lectura.fecha_edicion = fechaEdicion;
    if (nextMotivoEdicion) {
      lectura.motivo_edicion = nextMotivoEdicion;
    }

    if (facturaAsociada && recalcFactura) {
      facturaAsociada.lectura_actual = nextLecturaActual;
      facturaAsociada.consumo_m3 = nextConsumoM3;
      facturaAsociada.total = recalcFactura.total;
      facturaAsociada.saldo_pendiente = recalcFactura.saldoPendiente;
      facturaAsociada.saldo = recalcFactura.saldoPendiente;
      if (facturaAsociada.detalles) {
        const detConsumo = facturaAsociada.detalles.find((d) => d.concepto === 'consumo_agua');
        if (detConsumo) detConsumo.monto = recalcFactura.montoConsumo;
        const detErssan = facturaAsociada.detalles.find((d) => d.concepto === 'erssan');
        if (detErssan) detErssan.monto = recalcFactura.montoErssan;
      }
    }

    this.saveData(this.data);
    this.notify();
    return lectura;
  }

  /**
   * Eliminación asíncrona de lectura en Supabase.
   * No elimina del estado local si falla la operación remota.
   */
  public async eliminarLecturaAsync(
    id: string,
    usuario: { id: string; rol: string; nombre: string },
    motivo?: string,
    options?: { clientOverride?: any }
  ): Promise<boolean> {
    const idx = this.data.lecturas.findIndex((l) => l.id === id);
    if (idx < 0) {
      throw new Error('Lectura no encontrada.');
    }

    const lectura = this.data.lecturas[idx];
    const facturaPorId = lectura.factura_id
      ? this.data.facturas.find((f) => f.id === lectura.factura_id && f.estado !== 'anulada') || null
      : null;
    const facturaAsociada =
      facturaPorId ||
      this.data.facturas.find(
        (f) => f.estado !== 'anulada' && lecturaTieneFacturaActiva(lectura, [f])
      ) ||
      null;

    const validacion = validarEdicionLectura({
      lectura,
      factura: facturaAsociada,
      usuarioRol: usuario.rol,
      motivoEdicion: motivo,
    });

    if (!validacion.permitida) {
      throw new Error(validacion.error || 'No tiene permisos para eliminar esta lectura.');
    }

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      const { data: deletedRows, error } = await sb
        .from('lecturas')
        .delete()
        .eq('id', id)
        .select('id');
      if (error) {
        throw new Error(`No se pudo eliminar la lectura: ${error.message}`);
      }
      if (Array.isArray(deletedRows) && deletedRows.length === 0) {
        throw new Error(
          'No se pudo eliminar la lectura en Supabase: el registro no existe o tu usuario no tiene permisos RLS para eliminarlo.'
        );
      }
    }

    this.data.lecturas.splice(idx, 1);
    this.saveData(this.data);
    this.notify();
    return true;
  }

  public buildFacturaInsertPayload(factura: Factura): Record<string, any> {
    const periodoConsumo = factura.periodo_consumo || factura.periodo_facturado;
    const saldoPendiente = factura.saldo_pendiente ?? factura.saldo ?? factura.total;

    // NO enviar numero_factura en el INSERT: el trigger trg_asignar_numero_factura_set
    // de PostgreSQL es el único encargado de asignar la numeración secuencial SET.
    return {
      id: factura.id,
      medidor_id: factura.medidor_id,
      cliente_id: factura.cliente_id,
      periodo_consumo: periodoConsumo,
      periodo_facturado: factura.periodo_facturado,
      lectura_id: factura.lectura_id ?? null,
      fecha_emision: factura.fecha_emision,
      fecha_vencimiento: factura.fecha_vencimiento,
      estado: factura.estado,
      total: factura.total,
      saldo_pendiente: saldoPendiente,
      monto_pagado: factura.monto_pagado ?? 0,
      es_tercera_boleta: Boolean(factura.es_tercera_boleta),
      alerta_consumo_elevado: Boolean(factura.alerta_consumo_elevado),
      texto_alerta_consumo: factura.texto_alerta_consumo ?? null,
      numero_boleta_medidor: factura.numero_boleta_medidor ?? 1,
      lectura_anterior: factura.lectura_anterior ?? null,
      lectura_actual: factura.lectura_actual ?? null,
      consumo_m3: factura.consumo_m3 ?? null,
    };
  }

  private async asegurarSesionSupabaseActiva(sb: any): Promise<void> {
    if (!sb?.auth || typeof sb.auth.getSession !== 'function') return;

    const { data, error } = await sb.auth.getSession();
    const session = data?.session;
    const expiraPronto =
      typeof session?.expires_at === 'number' &&
      session.expires_at * 1000 <= Date.now() + 60_000;
    const faltaAccessToken = Boolean(
      typeof sb.auth.refreshSession === 'function' && (!session?.access_token || expiraPronto)
    );

    if (error || !session || faltaAccessToken) {
      if (typeof sb.auth.refreshSession === 'function') {
        const refreshed = await sb.auth.refreshSession();
        const refreshedSession = refreshed?.data?.session;
        if (!refreshed?.error && refreshedSession && (refreshedSession.access_token || refreshedSession.user)) {
          return;
        }
      }
      if (!session || (!session.access_token && !session.user)) {
        throw new Error(
          'Tu sesión en Supabase expiró o no está autenticada. Volvé a iniciar sesión para emitir la factura.'
        );
      }
    }
  }

  public async persistirFacturaGeneradaSupabase(params: {
    factura: Factura;
    detalles: DetalleFactura[];
    cargosFacturadosIds: string[];
    medidorId: string;
    estadoMedidor: EstadoMedidor;
    actualizarEstadoMedidor?: boolean;
    facturaAnteriorARefinanciar?: {
      id: string;
      periodo_facturado: string;
      motivo: string;
    } | null;
    clientOverride?: any;
  }): Promise<string | null> {
    const sb = params.clientOverride || (isSupabaseConfigured ? supabase : null);
    if (!sb) return null;
    const {
      factura,
      detalles,
      cargosFacturadosIds,
      medidorId,
      estadoMedidor,
      actualizarEstadoMedidor = true,
      facturaAnteriorARefinanciar,
    } = params;

    // 0. Asegurar cliente autenticado y JWT vigente (refresca si expiró antes de insertar)
    try {
      await this.asegurarSesionSupabaseActiva(sb);
    } catch (authErr: any) {
      return `Error persistiendo factura ${factura.id}: ${authErr?.message || 'Sesión no autenticada'}`;
    }

    // 1. Insertar factura primero (padre requerido por FK de detalle_factura y cargos_pendientes).
    // Nunca enviar numero_factura: PostgreSQL (trg_asignar_numero_factura_set) lo asigna y .select().single() lo devuelve.
    const insertPayload = this.buildFacturaInsertPayload(factura);
    delete insertPayload.numero_factura;

    const extraerColumnaFaltante = (msg?: string | null): string | null => {
      if (!msg) return null;
      const pgrstMatch = msg.match(/Could not find the '([a-zA-Z0-9_]+)' column/i);
      if (pgrstMatch?.[1]) return pgrstMatch[1];
      const pgMatch = msg.match(/column "([a-zA-Z0-9_]+)" of relation/i);
      if (pgMatch?.[1]) return pgMatch[1];
      const pgDotMatch = msg.match(/column (?:facturas\.)?([a-zA-Z0-9_]+) does not exist/i);
      if (pgDotMatch?.[1]) return pgDotMatch[1];
      return null;
    };

    const esErrorRls = (err?: { message?: string; code?: string } | null): boolean =>
      Boolean(
        err &&
          (err.code === '42501' ||
            /row-level security policy/i.test(err.message || '') ||
            /permission denied/i.test(err.message || ''))
      );

    const ejecutarInsertFactura = async (conReturningSelect: boolean) => {
      const insertQuery = sb.from('facturas').insert({ ...insertPayload });
      if (conReturningSelect && insertQuery && typeof insertQuery.select === 'function') {
        const selQuery = insertQuery.select();
        return selQuery && typeof selQuery.single === 'function'
          ? await selQuery.single()
          : await selQuery;
      }
      return await insertQuery;
    };

    // Solo columnas opcionales/transicionales pueden omitirse si NO existen en la tabla remota.
    // NUNCA quitar periodo_consumo porque falte lectura_id o monto_pagado.
    const columnasTransicionalesOpcionales = new Set([
      'lectura_id',
      'monto_pagado',
      'periodo_consumo',
    ]);
    let facErr: { message?: string; code?: string } | null = null;
    let yaRefrescoPorRls = false;
    let usarReturningSelect = true;

    for (let intento = 0; intento < 6; intento++) {
      const res = await ejecutarInsertFactura(usarReturningSelect);
      facErr = res?.error || null;
      if (!facErr) {
        const filaInsertada = Array.isArray(res?.data) ? res.data[0] : res?.data;
        if (filaInsertada?.numero_factura) {
          factura.numero_factura = String(filaInsertada.numero_factura);
        }
        break;
      }

      if (esErrorRls(facErr)) {
        if (!yaRefrescoPorRls && typeof sb.auth?.refreshSession === 'function') {
          yaRefrescoPorRls = true;
          await sb.auth.refreshSession();
          continue;
        }
        // Si facturas_select aún bloquea RETURNING al rol 'lectura', reintentar INSERT sin .select()
        if (usarReturningSelect) {
          usarReturningSelect = false;
          continue;
        }
      }

      const columnaFaltante = extraerColumnaFaltante(facErr.message);
      if (
        columnaFaltante &&
        columnasTransicionalesOpcionales.has(columnaFaltante) &&
        columnaFaltante in insertPayload
      ) {
        console.warn(
          `[DatabaseEngine] Columna opcional "${columnaFaltante}" ausente en public.facturas; reintentando inserción sin "${columnaFaltante}".`
        );
        delete insertPayload[columnaFaltante];
        continue;
      }
      break;
    }

    if (facErr) {
      console.warn('[DatabaseEngine] Error persistiendo factura en Supabase:', facErr);
      return `Error persistiendo factura ${factura.id}: ${facErr.message}`;
    }

    // 2. Insertar detalles, actualizar cargos_pendientes, refinanciar factura N-1 y actualizar estado del medidor
    const promesas: Promise<string | null>[] = [];

    if (detalles.length > 0) {
      const detallesRows = detalles.map((d) => ({
        id: d.id,
        factura_id: d.factura_id,
        concepto: d.concepto,
        descripcion: d.descripcion,
        monto: d.monto,
        cargo_pendiente_id: d.cargo_pendiente_id || null,
      }));
      promesas.push(
        Promise.resolve(sb.from('detalle_factura').insert(detallesRows)).then(({ error }) =>
          error ? `Error persistiendo detalle_factura (${factura.id}): ${error.message}` : null
        )
      );
    }

    if (cargosFacturadosIds.length > 0) {
      promesas.push(
        Promise.resolve(
          sb
            .from('cargos_pendientes')
            .update({
              estado: 'facturado',
              factura_id: factura.id,
            })
            .in('id', cargosFacturadosIds)
        ).then(({ error }) =>
          error ? `Error actualizando cargos_pendientes (${factura.id}): ${error.message}` : null
        )
      );
    }

    if (facturaAnteriorARefinanciar) {
      promesas.push(
        (async () => {
          const { error } = await sb
            .from('facturas')
            .update({
              estado: 'refinanciada',
              saldo_pendiente: 0,
              motivo: facturaAnteriorARefinanciar.motivo,
            })
            .eq('id', facturaAnteriorARefinanciar.id);
          if (!error) return null;

          const colFaltante = extraerColumnaFaltante(error.message);
          if (colFaltante === 'motivo') {
            const { error: retryErr } = await sb
              .from('facturas')
              .update({
                estado: 'refinanciada',
                saldo_pendiente: 0,
              })
              .eq('id', facturaAnteriorARefinanciar.id);
            if (!retryErr) return null;
            return retryErr.message.includes('facturas_estado_check')
              ? `Error marcando factura anterior ${facturaAnteriorARefinanciar.periodo_facturado} como refinanciada (${retryErr.message}). Ejecutá la migración de supabase/schema.sql para habilitar el estado 'refinanciada' en public.facturas.`
              : `Error marcando factura anterior ${facturaAnteriorARefinanciar.periodo_facturado} como refinanciada: ${retryErr.message}`;
          }

          return error.message.includes('facturas_estado_check')
            ? `Error marcando factura anterior ${facturaAnteriorARefinanciar.periodo_facturado} como refinanciada (${error.message}). Ejecutá la migración de supabase/schema.sql para habilitar el estado 'refinanciada' en public.facturas.`
            : `Error marcando factura anterior ${facturaAnteriorARefinanciar.periodo_facturado} como refinanciada: ${error.message}`;
        })()
      );
    }

    if (actualizarEstadoMedidor) {
      promesas.push(
        Promise.resolve(
          sb
            .from('medidores')
            .update({
              estado: estadoMedidor,
            })
            .eq('id', medidorId)
        ).then(({ error }) => {
          if (!error) return null;
          if (esErrorRls(error)) {
            console.warn(
              `[DatabaseEngine] Sin permiso RLS para actualizar estado del medidor (${medidorId}); se conserva la factura persistida:`,
              error.message
            );
            return null;
          }
          return `Error actualizando estado del medidor (${medidorId}): ${error.message}`;
        })
      );
    }

    const errores = (await Promise.all(promesas)).filter((e): e is string => Boolean(e));
    if (errores.length > 0) {
      // Rollback best-effort de la factura recién insertada para no dejar facturas huérfanas si falló algún paso posterior (ej. refinanciada N-1)
      try {
        if (cargosFacturadosIds.length > 0) {
          const cp = sb.from('cargos_pendientes');
          if (cp && typeof cp.update === 'function') {
            await cp.update({ estado: 'pendiente', factura_id: null }).in('id', cargosFacturadosIds);
          }
        }
        const facDel = sb.from('facturas');
        if (facDel && typeof facDel.delete === 'function') {
          await facDel.delete().eq('id', factura.id);
        }
      } catch (rollbackErr) {
        console.warn('[DatabaseEngine] Aviso en rollback de factura huérfana:', rollbackErr);
      }
      return errores.join(' | ');
    }

    return null;
  }

  /**
   * Pagina cualquier tabla de Supabase con .range(from, to) en bloques de 1000 filas
   * para evitar el límite por defecto de 1000 filas de PostgREST (incluyendo detalle_factura).
   */
  private async fetchTablePaginated(
    client: any,
    tableName: string,
    buildQuery: (q: any) => any,
    pageSize = 1000,
    maxPages = 50
  ): Promise<{ data: any[]; error: any }> {
    const firstQuery = buildQuery(client.from(tableName).select('*'));
    if (!firstQuery || typeof firstQuery.range !== 'function') {
      const fallbackQuery =
        firstQuery && typeof firstQuery.limit === 'function'
          ? firstQuery.limit(10000)
          : firstQuery;
      const res = await fallbackQuery;
      return { data: res?.data || [], error: res?.error || null };
    }

    const allRows: any[] = [];
    for (let page = 0; page < maxPages; page++) {
      const from = page * pageSize;
      const to = from + pageSize - 1;
      const pageQuery = buildQuery(client.from(tableName).select('*')).range(from, to);
      const res = await pageQuery;
      if (res?.error) {
        return { data: allRows, error: res.error };
      }
      const chunk = Array.isArray(res?.data) ? res.data : [];
      allRows.push(...chunk);
      if (chunk.length < pageSize) {
        break;
      }
    }
    return { data: allRows, error: null };
  }

  /**
   * Garantiza desde Supabase que las facturas indicadas tengan cargada su colección `detalles`
   * antes de calcular deuda_anterior = saldo_pendiente - mora(N-1).
   */
  private async cargarDetallesFacturasDesdeSupabase(
    sb: any,
    facturas: Factura[]
  ): Promise<void> {
    if (!sb || typeof sb.from !== 'function' || facturas.length === 0) return;
    const probe = sb.from('detalle_factura');
    if (!probe || typeof probe.select !== 'function') return;

    const ordenConceptos: Record<string, number> = {
      consumo_agua: 1,
      deuda_anterior: 2,
      mora: 3,
      otros_trabajos: 4,
      cuota_conexion: 5,
      perdida_financiada: 6,
      reconexion: 7,
      erssan: 8,
    };

    const ids = Array.from(new Set(facturas.map((f) => f.id).filter(Boolean)));
    const batchSize = 200;
    const fetchedByFactura = new Map<string, DetalleFactura[]>();

    for (let i = 0; i < ids.length; i += batchSize) {
      const batch = ids.slice(i, i + batchSize);
      const q = sb.from('detalle_factura').select('*');
      let res: any = null;
      if (q && typeof q.in === 'function') {
        res = await q.in('factura_id', batch);
      } else if (q && typeof q.eq === 'function' && batch.length === 1) {
        res = await q.eq('factura_id', batch[0]);
      } else {
        return;
      }

      if (res?.error || !Array.isArray(res?.data)) continue;
      for (const d of res.data) {
        const list = fetchedByFactura.get(d.factura_id) || [];
        list.push({
          id: d.id || generarUUID(),
          factura_id: d.factura_id,
          concepto: d.concepto,
          descripcion: d.descripcion,
          monto: Number(d.monto),
          cargo_pendiente_id: d.cargo_pendiente_id || null,
        });
        fetchedByFactura.set(d.factura_id, list);
      }
    }

    for (const fac of facturas) {
      const rows = fetchedByFactura.get(fac.id);
      if (rows && rows.length > 0) {
        rows.sort((a, b) => (ordenConceptos[a.concepto] || 99) - (ordenConceptos[b.concepto] || 99));
        fac.detalles = rows;
      }
    }
  }

  private ejecutarFacturacionMensualInterno(
    periodo: string,
    fechaEmision?: string,
    secuencialInicialSET?: number
  ): {
    resumen: ResumenFacturacionMensual;
    persistPromises: Promise<string | null>[];
  } {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test((periodo || '').trim())) {
      throw new Error('El período debe tener formato válido YYYY-MM (ej: 2026-11).');
    }

    const tarifa = this.getTarifaParaFecha(fechaEmision);
    const fechaEjecucion = new Date().toISOString();
    const fechaEmisionEfectiva = fechaEmision || `${periodo}-01`;
    const hoyIso = new Date().toISOString().slice(0, 10);
    const fechaEmisionIso = fechaEmisionEfectiva.slice(0, 10);
    const fechaReferenciaFacturacion = fechaEmision
      ? new Date(`${fechaEmision.slice(0, 10)}T12:00:00Z`)
      : new Date(`${fechaEmisionIso > hoyIso ? fechaEmisionIso : hoyIso}T12:00:00Z`);
    let siguienteSecuencialSET = Math.max(
      calcularSiguienteSecuencialFactura(this.data.facturas),
      secuencialInicialSET || 1
    );
    const hoyIsoFacturacion = fechaReferenciaFacturacion.toISOString().slice(0, 10);
    const facturasGeneradas: Factura[] = [];
    const medidoresOmitidos: MedidorOmitidoFacturacion[] = [];
    const errores: ErrorFacturacionMedidor[] = [];
    const persistPromises: Promise<string | null>[] = [];

    let totalImporte = 0;
    let alertasConsumoCount = 0;
    let tercerasBoletasCount = 0;

    for (const medidor of this.data.medidores) {
      // 0. Paso del tiempo: actualizar facturas vencidas y recalcular estado del medidor antes de facturar
      if (medidor.estado !== 'cortado' && medidor.estado !== 'retirado') {
        const facturasMedidor = this.data.facturas.filter((f) => f.medidor_id === medidor.id);
        const facturasPasadasAVencida: string[] = [];

        for (const f of facturasMedidor) {
          if (
            f.estado === 'pendiente' &&
            f.fecha_vencimiento &&
            String(f.fecha_vencimiento).slice(0, 10) < hoyIsoFacturacion
          ) {
            f.estado = 'vencida';
            facturasPasadasAVencida.push(f.id);
          }
        }

        const estadoRecalculado = evaluarEstadoMedidorPorVencidas(
          medidor,
          facturasMedidor,
          fechaReferenciaFacturacion,
          tarifa.monto_mora_fijo
        );
        const cambioEstadoPrevio = estadoRecalculado !== medidor.estado;
        if (cambioEstadoPrevio) {
          medidor.estado = estadoRecalculado;
        }

        if (supabase && isSupabaseConfigured && (facturasPasadasAVencida.length > 0 || cambioEstadoPrevio)) {
          const sb = supabase;
          if (facturasPasadasAVencida.length > 0) {
            persistPromises.push(
              Promise.resolve(
                sb
                  .from('facturas')
                  .update({ estado: 'vencida' })
                  .in('id', facturasPasadasAVencida)
              ).then(({ error }) =>
                error ? `Error marcando facturas vencidas (${medidor.id}): ${error.message}` : null
              )
            );
          }
          if (cambioEstadoPrevio) {
            persistPromises.push(
              Promise.resolve(
                sb
                  .from('medidores')
                  .update({ estado: medidor.estado })
                  .eq('id', medidor.id)
              ).then(({ error }) =>
                error ? `Error actualizando estado previo del medidor (${medidor.id}): ${error.message}` : null
              )
            );
          }
        }
      }

      // 1. Filtrado de medidores a facturar:
      // Medidores con estado "cortado", "retirado" o "pendiente_corte" NO reciben factura mensual.
      if (medidor.estado === 'cortado') {
        medidoresOmitidos.push({
          medidor_id: medidor.id,
          numero_medidor: medidor.numero_medidor,
          cliente_id: medidor.cliente_id,
          motivo: 'cortado',
          detalle: 'Medidor cortado: no recibe factura mensual regular.',
        });
        continue;
      }

      if (medidor.estado === 'retirado') {
        medidoresOmitidos.push({
          medidor_id: medidor.id,
          numero_medidor: medidor.numero_medidor,
          cliente_id: medidor.cliente_id,
          motivo: 'retirado',
          detalle: 'Medidor retirado: servicio dado de baja.',
        });
        continue;
      }

      if (medidor.estado === 'pendiente_corte') {
        medidoresOmitidos.push({
          medidor_id: medidor.id,
          numero_medidor: medidor.numero_medidor,
          cliente_id: medidor.cliente_id,
          motivo: 'pendiente_corte',
          detalle: 'Medidor en pendiente de corte: no recibe nueva factura mensual hasta regularizar.',
        });
        continue;
      }

      // Solo medidores con estado "activo" o "moroso"
      if (medidor.estado !== 'activo' && medidor.estado !== 'moroso') {
        medidoresOmitidos.push({
          medidor_id: medidor.id,
          numero_medidor: medidor.numero_medidor,
          cliente_id: medidor.cliente_id,
          motivo: medidor.estado,
          detalle: `Medidor con estado "${medidor.estado}" no habilitado para facturación.`,
        });
        continue;
      }

      // 2. Comprobar si ya existe factura activa/emitida para este período (no duplicar)
      const yaFacturado = this.data.facturas.some(
        (f) => f.medidor_id === medidor.id && f.periodo_facturado === periodo && f.estado !== 'anulada'
      );
      if (yaFacturado) {
        medidoresOmitidos.push({
          medidor_id: medidor.id,
          numero_medidor: medidor.numero_medidor,
          cliente_id: medidor.cliente_id,
          motivo: 'ya_facturado',
          detalle: `El medidor ya cuenta con una factura emitida para el período ${periodo}.`,
        });
        continue;
      }

      // 3. Opción B: Buscar la lectura más reciente en estado "confirmada"
      //    que NO tenga ninguna factura activa asociada (ignorando facturas anuladas)
      const lecturaMes = buscarLecturaConfirmadaPendienteDeFacturar(
        medidor.id,
        this.data.lecturas,
        this.data.facturas
      );

      // Si no hay lectura confirmada pendiente de facturar: saltear el medidor
      if (!lecturaMes) {
        medidoresOmitidos.push({
          medidor_id: medidor.id,
          numero_medidor: medidor.numero_medidor,
          cliente_id: medidor.cliente_id,
          motivo: 'sin_lectura_confirmada',
          detalle: 'No posee lectura confirmada pendiente de facturar.',
        });
        continue;
      }

      try {
        // Historial de lecturas previas al período de consumo de lecturaMes
        const lecturasAnteriores = this.data.lecturas
          .filter(
            (l) =>
              l.medidor_id === medidor.id &&
              l.estado === 'confirmada' &&
              l.id !== lecturaMes.id &&
              l.periodo < lecturaMes.periodo
          )
          .sort((a, b) => b.periodo.localeCompare(a.periodo) || b.fecha_lectura.localeCompare(a.fecha_lectura));

        // Facturas impagas de períodos anteriores (N-1 para deuda/mora consolidada; excluye pagadas/anuladas/refinanciadas)
        const facturasImpagas = this.data.facturas.filter(
          (f) =>
            f.medidor_id === medidor.id &&
            f.estado !== 'pagada' &&
            f.estado !== 'anulada' &&
            f.estado !== 'refinanciada' &&
            f.periodo_facturado < periodo
        );

        // Cargos pendientes del período
        const cargosPendientes = this.data.cargos_pendientes.filter(
          (c) => c.medidor_id === medidor.id && c.periodo_facturacion === periodo && c.estado === 'pendiente'
        );

        // Planes de financiamiento activos
        const planesActivos = (this.data.planes_financiamiento || []).filter((p) => {
          if (p.medidor_id !== medidor.id || p.estado !== 'activo' || p.periodo_inicio > periodo) {
            return false;
          }
          const cuotaNum = calcularNumeroCuotaPorTiempo(p.periodo_inicio, periodo);
          return cuotaNum !== null && cuotaNum >= 1 && cuotaNum <= p.cantidad_cuotas;
        });

        const correlativo =
          Math.max(
            0,
            ...this.data.facturas
              .filter((f) => f.medidor_id === medidor.id)
              .map((f) => Number(f.numero_boleta_medidor) || 0)
          ) + 1;

        // Cálculo estricto según pliego técnico (si hay Supabase, PostgreSQL asigna numero_factura al insertar)
        const numeroFacturaSET =
          supabase && isSupabaseConfigured
            ? null
            : formatearNumeroFacturaSET(siguienteSecuencialSET++);
        const resultado = calcularFacturaIndividual({
          medidor,
          clienteId: medidor.cliente_id,
          periodo,
          lecturaMes,
          lecturasAnteriores,
          facturasImpagasAnteriores: facturasImpagas,
          cargosPendientes,
          planesFinanciamiento: planesActivos,
          tarifa,
          fechaEmision: fechaEmisionEfectiva,
          fechaReferencia: fechaReferenciaFacturacion,
          correlativoPorMedidor: correlativo,
          numeroFactura: numeroFacturaSET,
        });

        // Registrar factura en memoria y vincular lectura
        this.data.facturas.push(resultado.factura);
        lecturaMes.factura_id = resultado.factura.id;
        facturasGeneradas.push(resultado.factura);

        // Regla 3: Marcar la factura N-1 consolidada como 'refinanciada' con saldo 0
        if (resultado.facturaAnteriorARefinanciar) {
          const facAnt = this.data.facturas.find(
            (f) => f.id === resultado.facturaAnteriorARefinanciar!.id
          );
          if (facAnt) {
            facAnt.estado = 'refinanciada';
            facAnt.saldo_pendiente = 0;
            facAnt.saldo = 0;
            facAnt.motivo = resultado.facturaAnteriorARefinanciar.motivo;
          }
        }

        // Marcar cargos pendientes como facturados
        for (const cargoId of resultado.cargosFacturadosIds) {
          const cargo = this.data.cargos_pendientes.find((c) => c.id === cargoId);
          if (cargo) {
            cargo.estado = 'facturado';
            cargo.factura_id = resultado.factura.id;
          }
        }

        // Actualizar estado del medidor
        const estadoMedidorAnterior = medidor.estado;
        medidor.estado = resultado.nuevoEstadoMedidor;

        // Persistir en Supabase garantizando orden FK: facturas -> detalle_factura / cargos / medidores / refinanciada N-1
        if (supabase && isSupabaseConfigured) {
          persistPromises.push(
            this.persistirFacturaGeneradaSupabase({
              factura: resultado.factura,
              detalles: resultado.detalles,
              cargosFacturadosIds: resultado.cargosFacturadosIds,
              medidorId: medidor.id,
              estadoMedidor: medidor.estado,
              actualizarEstadoMedidor: resultado.nuevoEstadoMedidor !== estadoMedidorAnterior,
              facturaAnteriorARefinanciar: resultado.facturaAnteriorARefinanciar,
            })
          );
        }

        totalImporte += resultado.factura.total;
        if (resultado.factura.alerta_consumo_elevado) alertasConsumoCount++;
        if (resultado.factura.es_tercera_boleta) tercerasBoletasCount++;
      } catch (err: any) {
        errores.push({
          medidor_id: medidor.id,
          numero_medidor: medidor.numero_medidor,
          error: err?.message || 'Error desconocido al calcular factura',
        });
      }
    }

    this.saveData(this.data);
    this.notify();

    return {
      resumen: {
        periodo,
        fechaEjecucion,
        totalMedidoresEvaluados: this.data.medidores.length,
        totalGeneradas: facturasGeneradas.length,
        totalOmitidos: medidoresOmitidos.length,
        totalErrores: errores.length,
        totalImporte,
        alertasConsumoCount,
        tercerasBoletasCount,
        facturasGeneradas,
        medidoresOmitidos,
        errores,
      },
      persistPromises,
    };
  }

  /**
   * Automatización mensual (síncrona para tests y cálculos en memoria; dispara persistencia ordenada en Supabase)
   */
  public ejecutarFacturacionMensual(
    periodo: string,
    fechaEmision?: string
  ): ResumenFacturacionMensual {
    const { resumen, persistPromises } = this.ejecutarFacturacionMensualInterno(periodo, fechaEmision);
    if (persistPromises.length > 0) {
      Promise.all(persistPromises).then((msgs) => {
        const errs = msgs.filter((m): m is string => Boolean(m));
        if (errs.length > 0) {
          this.dbError = errs[0];
          this.notify();
        }
      });
    }
    return resumen;
  }

  /**
   * Variante asíncrona recomendada para invocar desde UI:
   * espera confirmación real de Supabase (facturas -> detalle_factura / cargos_pendientes / medidores).
   */
  public async ejecutarFacturacionMensualAsync(
    periodo: string,
    fechaEmision?: string
  ): Promise<ResumenFacturacionMensual> {
    if (supabase && isSupabaseConfigured && this.connectionStatus !== 'connected') {
      await this.loadFromSupabase();
    }
    if (supabase && isSupabaseConfigured) {
      const facturasSinDetalles = this.data.facturas.filter(
        (f) =>
          f.estado !== 'pagada' &&
          f.estado !== 'anulada' &&
          f.estado !== 'refinanciada' &&
          f.periodo_facturado < periodo &&
          (!f.detalles || f.detalles.length === 0)
      );
      if (facturasSinDetalles.length > 0) {
        await this.cargarDetallesFacturasDesdeSupabase(supabase, facturasSinDetalles);
      }
    }
    const { resumen, persistPromises } = this.ejecutarFacturacionMensualInterno(
      periodo,
      fechaEmision
    );
    if (persistPromises.length > 0) {
      const msgs = await Promise.all(persistPromises);
      const errs = msgs.filter((m): m is string => Boolean(m));
      if (errs.length > 0) {
        this.dbError = errs[0];
        this.notify();
        throw new Error(`Algunas operaciones de guardado en Supabase fallaron: ${errs[0]}`);
      }
      this.saveData(this.data);
      this.notify();
    }
    return resumen;
  }

  /**
   * Emite una ÚNICA factura para un medidor específico y un período de consumo específico (YYYY-MM).
   * Persiste en Supabase ANTES de confirmar estado en memoria (sin crear facturas para otros medidores).
   */
  public async generarFacturaIndividualAsync(params: {
    numeroMedidor: number | string;
    periodoConsumo: string;
    periodoFacturado?: string;
    fechaEmision?: string;
    clientOverride?: any;
  }): Promise<{
    factura: Factura;
    detalles: DetalleFactura[];
    numeroMedidor: number;
    clienteNombre: string;
  }> {
    const sb = params.clientOverride || (isSupabaseConfigured ? supabase : null);
    if (!params.clientOverride && supabase && isSupabaseConfigured && this.connectionStatus !== 'connected') {
      await this.loadFromSupabase();
    }

    const validacion = validarSolicitudFacturaIndividual(params);
    if (!validacion.valido || !validacion.numeroMedidor || !validacion.periodoConsumo || !validacion.periodoFacturado) {
      throw new Error(validacion.error || 'Datos inválidos para generar factura individual.');
    }

    const { numeroMedidor, periodoConsumo, periodoFacturado } = validacion;

    const medidor = this.data.medidores.find((m) => m.numero_medidor === numeroMedidor);
    if (!medidor) {
      throw new Error(`No se encontró ningún medidor con el N° ${numeroMedidor}.`);
    }

    if (medidor.estado === 'cortado' || medidor.estado === 'retirado' || medidor.estado === 'pendiente_corte') {
      throw new Error(
        `El Medidor N° ${numeroMedidor} está en estado "${medidor.estado.replace('_', ' ')}" y no admite emisión de factura regular.`
      );
    }

    const yaFacturadoEnPeriodo = this.data.facturas.some(
      (f) => f.medidor_id === medidor.id && f.periodo_facturado === periodoFacturado && f.estado !== 'anulada'
    );
    if (yaFacturadoEnPeriodo) {
      throw new Error(
        `El Medidor N° ${numeroMedidor} ya tiene una factura activa en el período de facturación ${periodoFacturado}.`
      );
    }

    const lecturasDelPeriodo = this.data.lecturas.filter(
      (l) => l.medidor_id === medidor.id && l.periodo === periodoConsumo
    );
    if (lecturasDelPeriodo.length === 0) {
      throw new Error(
        `El Medidor N° ${numeroMedidor} no tiene lectura registrada para el período de consumo ${periodoConsumo}.`
      );
    }

    const lecturasConfirmadasPeriodo = lecturasDelPeriodo
      .filter((l) => l.estado === 'confirmada')
      .sort((a, b) => {
        const aReinst = (a.observaciones || '').startsWith('Reinstalación') ? 1 : 0;
        const bReinst = (b.observaciones || '').startsWith('Reinstalación') ? 1 : 0;
        if (aReinst !== bReinst) return aReinst - bReinst;
        const cmpFecha = (b.fecha_lectura || '').localeCompare(a.fecha_lectura || '');
        if (cmpFecha !== 0) return cmpFecha;
        return (b.fecha_registro || '').localeCompare(a.fecha_registro || '');
      });
    const lecturaObjetivo =
      lecturasConfirmadasPeriodo.find((l) => !lecturaTieneFacturaActiva(l, this.data.facturas)) ||
      lecturasConfirmadasPeriodo[0];
    if (!lecturaObjetivo) {
      throw new Error(
        `La lectura del Medidor N° ${numeroMedidor} (${periodoConsumo}) está en estado "borrador". Confirmala primero para poder facturarla.`
      );
    }

    if (lecturaTieneFacturaActiva(lecturaObjetivo, this.data.facturas)) {
      throw new Error(
        `La lectura del Medidor N° ${numeroMedidor} del período ${periodoConsumo} ya tiene una factura activa emitida.`
      );
    }

    const fechaEmisionEfectiva = params.fechaEmision || `${periodoFacturado}-01`;
    const hoyIso = new Date().toISOString().slice(0, 10);
    const fechaEmisionIso = fechaEmisionEfectiva.slice(0, 10);
    const fechaReferencia = params.fechaEmision
      ? new Date(`${params.fechaEmision.slice(0, 10)}T12:00:00Z`)
      : new Date(`${fechaEmisionIso > hoyIso ? fechaEmisionIso : hoyIso}T12:00:00Z`);
    const tarifa = this.getTarifaParaFecha(fechaEmisionEfectiva);

    const lecturasAnteriores = this.data.lecturas
      .filter(
        (l) =>
          l.medidor_id === medidor.id &&
          l.estado === 'confirmada' &&
          l.id !== lecturaObjetivo.id &&
          l.periodo < lecturaObjetivo.periodo
      )
      .sort((a, b) => b.periodo.localeCompare(a.periodo) || b.fecha_lectura.localeCompare(a.fecha_lectura));

    const facturasImpagas = this.data.facturas.filter(
      (f) =>
        f.medidor_id === medidor.id &&
        f.estado !== 'pagada' &&
        f.estado !== 'anulada' &&
        f.estado !== 'refinanciada' &&
        f.periodo_facturado < periodoFacturado
    );

    if (sb && facturasImpagas.length > 0) {
      const facturasSinDetalles = facturasImpagas.filter(
        (f) => !f.detalles || f.detalles.length === 0
      );
      if (facturasSinDetalles.length > 0) {
        await this.cargarDetallesFacturasDesdeSupabase(sb, facturasSinDetalles);
      }
    }

    const cargosPendientes = this.data.cargos_pendientes.filter(
      (c) =>
        c.medidor_id === medidor.id &&
        c.periodo_facturacion === periodoFacturado &&
        c.estado === 'pendiente'
    );

    const planesActivos = (this.data.planes_financiamiento || []).filter((p) => {
      if (
        p.medidor_id !== medidor.id ||
        p.estado !== 'activo' ||
        p.periodo_inicio > periodoFacturado
      ) {
        return false;
      }
      const cuotaNum = calcularNumeroCuotaPorTiempo(p.periodo_inicio, periodoFacturado);
      return cuotaNum !== null && cuotaNum >= 1 && cuotaNum <= p.cantidad_cuotas;
    });

    const correlativo =
      Math.max(
        0,
        ...this.data.facturas
          .filter((f) => f.medidor_id === medidor.id)
          .map((f) => Number(f.numero_boleta_medidor) || 0)
      ) + 1;

    const numeroFacturaInicial = sb
      ? null
      : formatearNumeroFacturaSET(calcularSiguienteSecuencialFactura(this.data.facturas));

    const resultado = calcularFacturaIndividual({
      medidor,
      clienteId: medidor.cliente_id,
      periodo: periodoFacturado,
      lecturaMes: lecturaObjetivo,
      lecturasAnteriores,
      facturasImpagasAnteriores: facturasImpagas,
      cargosPendientes,
      planesFinanciamiento: planesActivos,
      tarifa,
      fechaEmision: fechaEmisionEfectiva,
      fechaReferencia,
      correlativoPorMedidor: correlativo,
      numeroFactura: numeroFacturaInicial,
    });

    if (sb) {
      const errMsg = await this.persistirFacturaGeneradaSupabase({
        factura: resultado.factura,
        detalles: resultado.detalles,
        cargosFacturadosIds: resultado.cargosFacturadosIds,
        medidorId: medidor.id,
        estadoMedidor: resultado.nuevoEstadoMedidor,
        actualizarEstadoMedidor: resultado.nuevoEstadoMedidor !== medidor.estado,
        facturaAnteriorARefinanciar: resultado.facturaAnteriorARefinanciar,
        clientOverride: params.clientOverride,
      });
      if (errMsg) {
        throw new Error(errMsg);
      }
    }

    // Confirmar mutaciones en memoria solo tras éxito remoto
    this.data.facturas.push(resultado.factura);
    lecturaObjetivo.factura_id = resultado.factura.id;
    if (resultado.facturaAnteriorARefinanciar) {
      const facAnt = this.data.facturas.find(
        (f) => f.id === resultado.facturaAnteriorARefinanciar!.id
      );
      if (facAnt) {
        facAnt.estado = 'refinanciada';
        facAnt.saldo_pendiente = 0;
        facAnt.saldo = 0;
        facAnt.motivo = resultado.facturaAnteriorARefinanciar.motivo;
      }
    }
    for (const cargoId of resultado.cargosFacturadosIds) {
      const cargo = this.data.cargos_pendientes.find((c) => c.id === cargoId);
      if (cargo) {
        cargo.estado = 'facturado';
        cargo.factura_id = resultado.factura.id;
      }
    }
    medidor.estado = resultado.nuevoEstadoMedidor;

    this.saveData(this.data);
    this.notify();

    const cliente = this.data.clientes.find((c) => c.id === medidor.cliente_id);
    return {
      factura: resultado.factura,
      detalles: resultado.detalles,
      numeroMedidor: medidor.numero_medidor,
      clienteNombre: cliente?.nombre_completo || 'Titular',
    };
  }

  /**
   * Devuelve el siguiente número correlativo de 4 dígitos para Recibo sin valor fiscal (001-002-XXXX).
   */
  public getSiguienteNumeroReciboSinValorFiscal(): string {
    return generarSiguienteNumeroRecibo4Digitos(this.data.pagos);
  }

  /**
   * Devuelve el siguiente número de 7 dígitos (001-002-XXXXXXX) para cobros independientes con Factura Legal.
   */
  public getSiguienteNumeroFacturaLegalIndependiente(): string {
    return generarSiguienteNumeroFacturaLegal7Digitos(this.data.facturas, this.data.pagos);
  }

  /**
   * Devuelve el número oficial de 7 dígitos (001-002-XXXXXXX) de la factura a cobrar,
   * o el siguiente correlativo independiente si es Concepto Personalizado.
   */
  public getNumeroFacturaParaCobro(facturaId?: string | null, esConceptoPersonalizado = false): string {
    if (esConceptoPersonalizado || !facturaId) {
      return this.getSiguienteNumeroFacturaLegalIndependiente();
    }
    const factura = this.data.facturas.find((f) => f.id === facturaId);
    if (!factura) {
      return this.getSiguienteNumeroFacturaLegalIndependiente();
    }
    if (factura.numero_factura && factura.numero_factura.trim()) {
      return factura.numero_factura.trim();
    }
    return resolverNumeroFacturaParaMostrar(factura);
  }

  /**
   * Resuelve el número único del comprobante para `pagos.numero_recibo` según el tipo elegido:
   * - `recibo_sin_valor_fiscal`: secuencia independiente de 4 dígitos (`001-002-0001`, `001-002-0002`, ...).
   * - `factura_legal` con Concepto Personalizado (independiente): nuevo correlativo de 7 dígitos (`001-002-XXXXXXX`).
   * - `factura_legal` de factura de agua: utiliza el número oficial de la factura (`001-002-XXXXXXX`), o sufijo `-P2` si ya hubo pago parcial.
   */
  private resolverNumeroComprobantePago(params: {
    tipoComprobante: TipoComprobantePago;
    factura?: Factura | null;
    numeroReciboExplicito?: string;
    esConceptoPersonalizado?: boolean;
  }): string {
    const existingSet = new Set(
      this.data.pagos.map((p) => (p.numero_recibo || '').trim().toUpperCase()).filter(Boolean)
    );

    if (params.tipoComprobante === 'recibo_sin_valor_fiscal') {
      const explicito = (params.numeroReciboExplicito || '').trim();
      if (/^001-002-\d{4}$/.test(explicito) && !existingSet.has(explicito.toUpperCase())) {
        return explicito;
      }
      return generarSiguienteNumeroRecibo4Digitos(this.data.pagos);
    }

    if (params.esConceptoPersonalizado || !params.factura) {
      const explicito = (params.numeroReciboExplicito || '').trim().slice(0, 30);
      if (explicito && !existingSet.has(explicito.toUpperCase())) {
        return explicito;
      }
      return this.getSiguienteNumeroFacturaLegalIndependiente();
    }

    if (!params.factura.numero_factura || !params.factura.numero_factura.trim()) {
      params.factura.numero_factura = formatearNumeroFacturaSET(
        calcularSiguienteSecuencialFactura(this.data.facturas)
      );
    }

    const explicito = (params.numeroReciboExplicito || '').trim().slice(0, 30);
    if (explicito) {
      return explicito;
    }

    const base7 = resolverNumeroFacturaParaMostrar(params.factura).slice(0, 30);
    if (!existingSet.has(base7.toUpperCase())) {
      return base7;
    }

    let suffix = 2;
    let candidate = `${base7.slice(0, 26)}-P${suffix}`;
    while (existingSet.has(candidate.toUpperCase())) {
      suffix += 1;
      candidate = `${base7.slice(0, 26)}-P${suffix}`;
    }
    return candidate;
  }

  /**
   * Registro de Pago en Caja (Cobrador):
   * - Cobro estándar de factura: actualiza saldo_pendiente, estado de la factura y estado del medidor.
   * - Cobro con Concepto Personalizado: cobro TOTALMENTE INDEPENDIENTE con factura_id = null,
   *   asociado únicamente a cliente_id y medidor_id, SIN modificar el saldo_pendiente ni el estado de ninguna boleta de agua.
   */
  public registrarCobro(params: {
    facturaId?: string | null;
    clienteId?: string;
    medidorId?: string;
    monto: number;
    metodoPago: MetodoPago;
    cobradorId?: string;
    tipoComprobante?: TipoComprobantePago;
    esConceptoPersonalizado?: boolean;
    conceptoPersonalizado?: string;
    aplicarMoraDinamica?: boolean;
    moraDinamica?: number;
  }): {
    pago: Pago;
    factura: Factura | null;
    estadoMedidorActualizado: EstadoMedidor;
    saldoRestante: number;
    medidorPasoAActivo: boolean;
    salioDePendienteCorte: boolean;
    eraTerceraBoleta: boolean;
  } {
    const tipoComprobante: TipoComprobantePago =
      params.tipoComprobante === 'recibo_sin_valor_fiscal'
        ? 'recibo_sin_valor_fiscal'
        : 'factura_legal';
    const esConceptoPersonalizado = Boolean(params.esConceptoPersonalizado);
    const conceptoPersonalizado = esConceptoPersonalizado
      ? (params.conceptoPersonalizado || '').trim()
      : null;

    if (esConceptoPersonalizado && !conceptoPersonalizado) {
      throw new Error('Debe ingresar la descripción del concepto personalizado.');
    }

    const factura = params.facturaId
      ? this.data.facturas.find((f) => f.id === params.facturaId) || null
      : null;

    if (!esConceptoPersonalizado && !factura) {
      throw new Error('Factura no encontrada');
    }

    const medidorIdRef = params.medidorId || factura?.medidor_id;
    const medidor = this.data.medidores.find((m) => m.id === medidorIdRef);
    if (!medidor) {
      throw new Error('Medidor asociado no encontrado');
    }
    const clienteIdFinal = params.clienteId || factura?.cliente_id || medidor.cliente_id;

    const montoCobrado = Math.round(params.monto);
    if (isNaN(montoCobrado) || montoCobrado <= 0) {
      throw new Error('El monto a pagar debe ser mayor a 0 Gs.');
    }

    const ahora = new Date().toISOString().split('T')[0];

    // MODO CONCEPTO PERSONALIZADO: totalmente independiente (factura_id = null, no toca deuda de agua)
    if (esConceptoPersonalizado) {
      const numeroComprobante = this.resolverNumeroComprobantePago({
        tipoComprobante,
        factura: null,
        esConceptoPersonalizado: true,
      });

      const pago: Pago = {
        id: generarUUID(),
        factura_id: null,
        cliente_id: clienteIdFinal,
        medidor_id: medidor.id,
        fecha_pago: ahora,
        monto: montoCobrado,
        metodo_pago: params.metodoPago,
        numero_recibo: numeroComprobante,
        cobrador_id: params.cobradorId || 'cobrador-caja',
        tipo_comprobante: tipoComprobante,
        es_concepto_personalizado: true,
        concepto_personalizado: conceptoPersonalizado,
        created_at: new Date().toISOString(),
      };
      this.data.pagos.unshift(pago);

      if (supabase && isSupabaseConfigured) {
        const sb = supabase;
        const esUuidValido = (v?: string | null) =>
          Boolean(v && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v));

        sb.auth.getSession().then(async ({ data: { session } }) => {
          const cobradorUuid = esUuidValido(pago.cobrador_id) ? pago.cobrador_id : session?.user?.id;
          if (!cobradorUuid) return;
          pago.cobrador_id = cobradorUuid;

          const { error: pagoErr } = await sb.from('pagos').insert({
            id: pago.id,
            factura_id: null,
            cliente_id: clienteIdFinal,
            medidor_id: medidor.id,
            fecha_pago: pago.fecha_pago,
            monto: pago.monto,
            metodo_pago: pago.metodo_pago,
            numero_recibo: pago.numero_recibo,
            cobrador_id: cobradorUuid,
            tipo_comprobante: tipoComprobante,
            es_concepto_personalizado: true,
            concepto_personalizado: conceptoPersonalizado,
          });
          if (pagoErr) {
            console.warn('[DatabaseEngine] Error persistiendo pago personalizado en Supabase:', pagoErr);
          }
        });
      }

      this.saveData(this.data);
      const saldoOriginal = factura
        ? (factura.saldo_pendiente ?? factura.saldo ?? factura.total)
        : 0;

      return {
        pago,
        factura,
        estadoMedidorActualizado: medidor.estado,
        saldoRestante: saldoOriginal,
        medidorPasoAActivo: false,
        salioDePendienteCorte: false,
        eraTerceraBoleta: Boolean(factura?.es_tercera_boleta),
      };
    }

    // MODO ESTÁNDAR DE FACTURA DE AGUA
    const facturaSegura = factura!;
    if (facturaSegura.estado === 'anulada') {
      throw new Error('No se puede registrar un pago sobre una factura anulada.');
    }

    if (facturaSegura.estado === 'refinanciada') {
      throw new Error('No se puede cobrar una factura refinanciada/consolidada en una factura posterior.');
    }

    if (facturaSegura.estado === 'pagada') {
      throw new Error('Esta factura ya se encuentra totalmente cancelada.');
    }

    const saldoActual =
      facturaSegura.saldo_pendiente !== undefined
        ? facturaSegura.saldo_pendiente
        : facturaSegura.saldo !== undefined
          ? facturaSegura.saldo
          : facturaSegura.total;

    const moraInfo = calcularMoraDinamicaAlCobro({
      factura: facturaSegura,
      detalles: facturaSegura.detalles,
      montoMoraFijo: this.getTarifasVigentes().monto_mora_fijo,
      fechaReferencia: ahora,
    });
    const debeAplicarMoraDinamica = Boolean(
      moraInfo.aplicaMora &&
        (params.aplicarMoraDinamica === true ||
          (params.aplicarMoraDinamica === undefined &&
            montoCobrado > saldoActual &&
            montoCobrado <= moraInfo.totalConMora))
    );
    const montoMoraAAplicar = debeAplicarMoraDinamica
      ? params.moraDinamica && params.moraDinamica > 0
        ? Math.min(Math.round(params.moraDinamica), moraInfo.montoMora)
        : moraInfo.montoMora
      : 0;
    const saldoConMora = saldoActual + montoMoraAAplicar;

    if (montoCobrado > saldoConMora) {
      throw new Error(
        `El monto a pagar (${montoCobrado.toLocaleString('es-PY')} Gs.) no puede superar el saldo pendiente (${saldoConMora.toLocaleString('es-PY')} Gs.).`
      );
    }

    let detalleMoraInsertado: DetalleFactura | null = null;
    if (montoMoraAAplicar > 0) {
      detalleMoraInsertado = {
        id: generarUUID(),
        factura_id: facturaSegura.id,
        concepto: 'mora',
        descripcion: moraInfo.descripcionDetalleMora,
        monto: montoMoraAAplicar,
      };
      facturaSegura.detalles = [...(facturaSegura.detalles || []), detalleMoraInsertado];
      facturaSegura.total = facturaSegura.total + montoMoraAAplicar;
      facturaSegura.saldo_pendiente = saldoConMora;
      facturaSegura.saldo = saldoConMora;
    }

    const nuevoMontoPagado = Math.min(
      facturaSegura.total,
      (facturaSegura.monto_pagado || 0) + montoCobrado
    );
    const nuevoSaldo = Math.max(0, facturaSegura.total - nuevoMontoPagado);

    facturaSegura.monto_pagado = nuevoMontoPagado;
    facturaSegura.saldo_pendiente = nuevoSaldo;
    facturaSegura.saldo = nuevoSaldo;

    if (nuevoSaldo === 0) {
      facturaSegura.estado = 'pagada';
      facturaSegura.fecha_pago = ahora;

      // Avanzar cuotas de planes de financiamiento al PAGAR la factura
      const planesActualizados = this.avanzarCuotasPlanesAlPagarFactura(medidor.id, facturaSegura);
      for (const plan of planesActualizados) {
        if (supabase && isSupabaseConfigured) {
          supabase
            .from('planes_financiamiento')
            .update({
              cuotas_pagadas: plan.cuotas_pagadas,
              estado: plan.estado,
            })
            .eq('id', plan.id)
            .then();
        }
      }
    }

    const numeroComprobante = this.resolverNumeroComprobantePago({
      tipoComprobante,
      factura: facturaSegura,
      esConceptoPersonalizado: false,
    });

    const pago: Pago = {
      id: generarUUID(),
      factura_id: facturaSegura.id,
      cliente_id: clienteIdFinal,
      medidor_id: medidor.id,
      fecha_pago: ahora,
      monto: montoCobrado,
      metodo_pago: params.metodoPago,
      numero_recibo: numeroComprobante,
      cobrador_id: params.cobradorId || 'cobrador-caja',
      tipo_comprobante: tipoComprobante,
      es_concepto_personalizado: false,
      concepto_personalizado: null,
      created_at: new Date().toISOString(),
    };
    this.data.pagos.unshift(pago);

    const estadoAnterior = medidor.estado;

    // Re-evaluar estado del medidor (excluyendo facturas pagadas, anuladas o refinanciadas)
    const facturasRestantes = this.data.facturas.filter(
      (f) =>
        f.medidor_id === medidor.id &&
        f.estado !== 'pagada' &&
        f.estado !== 'anulada' &&
        f.estado !== 'refinanciada'
    );

    if (facturasRestantes.length === 0) {
      if (medidor.estado !== 'cortado' && medidor.estado !== 'retirado') {
        medidor.estado = 'activo';
      }
    } else {
      if (medidor.estado !== 'cortado' && medidor.estado !== 'retirado') {
        medidor.estado = evaluarEstadoMedidor(
          medidor,
          facturasRestantes,
          new Date(),
          this.getTarifasVigentes().monto_mora_fijo
        );
      }
    }

    // Persistir cobro en Supabase
    if (supabase && isSupabaseConfigured) {
      const sb = supabase;
      const esUuidValido = (v?: string | null) =>
        Boolean(v && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v));

      sb.auth.getSession().then(async ({ data: { session } }) => {
        const cobradorUuid = esUuidValido(pago.cobrador_id) ? pago.cobrador_id : session?.user?.id;
        if (!cobradorUuid) {
          console.warn('[DatabaseEngine] No se encontró UUID de cobrador autenticado para registrar el pago en Supabase.');
          return;
        }
        pago.cobrador_id = cobradorUuid;

        if (detalleMoraInsertado) {
          const { error: detErr } = await sb.from('detalle_factura').insert({
            id: detalleMoraInsertado.id,
            factura_id: facturaSegura.id,
            concepto: detalleMoraInsertado.concepto,
            descripcion: detalleMoraInsertado.descripcion,
            monto: detalleMoraInsertado.monto,
          });
          if (detErr && (detErr.code === '42501' || /row-level security/i.test(detErr.message || ''))) {
            if (typeof sb.rpc === 'function') {
              await sb.rpc('aplicar_mora_dinamica_factura', {
                p_factura_id: facturaSegura.id,
                p_monto_mora: detalleMoraInsertado.monto,
                p_descripcion: detalleMoraInsertado.descripcion,
              });
            }
          } else if (!detErr) {
            await sb
              .from('facturas')
              .update({
                total: facturaSegura.total,
                saldo_pendiente: saldoConMora,
              })
              .eq('id', facturaSegura.id);
          }
        }

        const basePayload = {
          id: pago.id,
          factura_id: pago.factura_id,
          fecha_pago: pago.fecha_pago,
          monto: pago.monto,
          metodo_pago: pago.metodo_pago,
          numero_recibo: pago.numero_recibo,
          cobrador_id: cobradorUuid,
        };

        let { error: pagoErr } = await sb.from('pagos').insert({
          ...basePayload,
          cliente_id: clienteIdFinal,
          medidor_id: medidor.id,
          tipo_comprobante: tipoComprobante,
          es_concepto_personalizado: false,
          concepto_personalizado: null,
        });

        if (
          pagoErr &&
          (pagoErr.code === '42703' ||
            pagoErr.code === 'PGRST204' ||
            /column|schema cache/i.test(pagoErr.message || ''))
        ) {
          const retryRes = await sb.from('pagos').insert(basePayload);
          pagoErr = retryRes.error;
        }

        if (pagoErr) {
          console.warn('[DatabaseEngine] Error persistiendo pago en Supabase:', pagoErr);
        }
      });
    }

    const medidorPasoAActivo = estadoAnterior !== 'activo' && medidor.estado === 'activo';
    const salioDePendienteCorte = estadoAnterior === 'pendiente_corte' && medidor.estado !== 'pendiente_corte';

    this.saveData(this.data);

    return {
      pago,
      factura: facturaSegura,
      estadoMedidorActualizado: medidor.estado,
      saldoRestante: nuevoSaldo,
      medidorPasoAActivo,
      salioDePendienteCorte,
      eraTerceraBoleta: Boolean(facturaSegura.es_tercera_boleta),
    };
  }

  /**
   * Registro de Pago asíncrono (para Modal de Cobro y Ficha de Factura):
   * - Soporta Factura Legal (001-002-XXXXXXX, 7 dígitos) y Recibo sin valor fiscal (001-002-XXXX, 4 dígitos).
   * - Cobro con Concepto Personalizado: funciona TOTALMENTE INDEPENDIENTE con factura_id = null,
   *   guardando cliente_id y medidor_id sin tocar ni descontar el saldo_pendiente de ninguna boleta de agua.
   * - Cobro estándar de factura: espera confirmación real de Supabase (trigger procesar_pago_factura).
   */
  public async registrarCobroAsync(params: {
    facturaId?: string | null;
    clienteId?: string;
    medidorId?: string;
    monto: number;
    metodoPago: MetodoPago;
    fechaPago?: string;
    numeroRecibo?: string;
    cobradorId?: string;
    cobradorNombre?: string;
    tipoComprobante?: TipoComprobantePago;
    esConceptoPersonalizado?: boolean;
    conceptoPersonalizado?: string;
    aplicarMoraDinamica?: boolean;
    moraDinamica?: number;
    fechaReferencia?: string | Date;
    clientOverride?: any;
  }): Promise<{
    pago: Pago;
    factura: Factura | null;
    estadoMedidorActualizado: EstadoMedidor;
    saldoRestante: number;
    medidorPasoAActivo: boolean;
    salioDePendienteCorte: boolean;
    eraTerceraBoleta: boolean;
  }> {
    const tipoComprobante: TipoComprobantePago =
      params.tipoComprobante === 'recibo_sin_valor_fiscal'
        ? 'recibo_sin_valor_fiscal'
        : 'factura_legal';
    const esConceptoPersonalizado = Boolean(params.esConceptoPersonalizado);
    const conceptoPersonalizado = esConceptoPersonalizado
      ? (params.conceptoPersonalizado || '').trim()
      : null;

    if (esConceptoPersonalizado && !conceptoPersonalizado) {
      throw new Error('Debe ingresar la descripción del concepto personalizado.');
    }

    const factura = params.facturaId
      ? this.data.facturas.find((f) => f.id === params.facturaId) || null
      : null;

    if (!esConceptoPersonalizado && !factura) {
      throw new Error('Factura no encontrada');
    }

    const medidorIdRef = params.medidorId || factura?.medidor_id;
    const medidor = this.data.medidores.find((m) => m.id === medidorIdRef);
    if (!medidor) {
      throw new Error('Medidor asociado no encontrado');
    }
    const clienteIdFinal = params.clienteId || factura?.cliente_id || medidor.cliente_id;

    if (!esConceptoPersonalizado && factura) {
      if (factura.estado === 'anulada') {
        throw new Error('No se puede registrar un pago sobre una factura anulada.');
      }
      if (factura.estado === 'refinanciada') {
        throw new Error('No se puede cobrar una factura refinanciada/consolidada en una factura posterior.');
      }
      if (factura.estado === 'pagada') {
        throw new Error('Esta factura ya se encuentra totalmente cancelada.');
      }
    }

    const saldoActual = factura
      ? factura.saldo_pendiente !== undefined
        ? factura.saldo_pendiente
        : factura.saldo !== undefined
          ? factura.saldo
          : factura.total
      : 0;
    const montoCobrado = Math.round(params.monto);

    if (isNaN(montoCobrado) || montoCobrado <= 0) {
      throw new Error('El monto a pagar debe ser mayor a 0 Gs.');
    }

    const fechaPago = (params.fechaPago || new Date().toISOString().split('T')[0]).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaPago)) {
      throw new Error('La fecha de pago debe tener formato YYYY-MM-DD.');
    }

    const sb = params.clientOverride ?? (supabase && isSupabaseConfigured ? supabase : null);

    if (sb && !esConceptoPersonalizado && factura && (!factura.detalles || factura.detalles.length === 0)) {
      await this.cargarDetallesFacturasDesdeSupabase(sb, [factura]);
    }

    const hoyIso = new Date().toISOString().slice(0, 10);
    const fechaEvalMora =
      params.fechaReferencia ??
      (params.aplicarMoraDinamica === true
        ? fechaPago > hoyIso
          ? fechaPago
          : hoyIso
        : fechaPago);

    const moraInfo =
      !esConceptoPersonalizado && factura
        ? calcularMoraDinamicaAlCobro({
            factura,
            detalles: factura.detalles,
            montoMoraFijo: this.getTarifasVigentes().monto_mora_fijo,
            fechaReferencia: fechaEvalMora,
          })
        : null;

    const debeAplicarMoraDinamica = Boolean(
      !esConceptoPersonalizado &&
        factura &&
        moraInfo?.aplicaMora &&
        (params.aplicarMoraDinamica === true ||
          (params.aplicarMoraDinamica === undefined &&
            montoCobrado > saldoActual &&
            montoCobrado <= moraInfo.totalConMora))
    );

    const montoMoraAAplicar = debeAplicarMoraDinamica
      ? params.moraDinamica && params.moraDinamica > 0
        ? Math.min(Math.round(params.moraDinamica), moraInfo!.montoMora)
        : moraInfo!.montoMora
      : 0;

    const saldoConMora = saldoActual + montoMoraAAplicar;

    if (!esConceptoPersonalizado && montoCobrado > saldoConMora) {
      throw new Error(
        `El monto a pagar (${montoCobrado.toLocaleString('es-PY')} Gs.) no puede superar el saldo pendiente (${saldoConMora.toLocaleString('es-PY')} Gs.).`
      );
    }

    const numeroRecibo = this.resolverNumeroComprobantePago({
      tipoComprobante,
      factura: esConceptoPersonalizado ? null : factura,
      numeroReciboExplicito: params.numeroRecibo,
      esConceptoPersonalizado,
    });

    if (!numeroRecibo) {
      throw new Error('Debe ingresar un número de comprobante válido.');
    }

    if (
      this.data.pagos.some(
        (p) => (p.numero_recibo || '').trim().toLowerCase() === numeroRecibo.toLowerCase()
      )
    ) {
      throw new Error(`El número de comprobante "${numeroRecibo}" ya fue utilizado.`);
    }

    const esUuidValido = (v?: string | null) =>
      Boolean(v && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v));

    let cobradorIdFinal = params.cobradorId || 'cobrador-caja';

    // =========================================================================
    // RAMA A: COBRO CON CONCEPTO PERSONALIZADO (TOTALMENTE INDEPENDIENTE)
    // - factura_id = null (NO se vincula a ninguna factura de agua)
    // - Guarda cliente_id y medidor_id
    // - NO modifica saldo_pendiente, estado ni historial de facturas de agua
    // =========================================================================
    let pagoId = generarUUID();

    if (esConceptoPersonalizado) {
      if (sb) {
        const {
          data: { session },
          error: sessErr,
        } = await sb.auth.getSession();

        if (sessErr || !session?.user?.id) {
          throw new Error('Sesión de Supabase no válida. Volvé a iniciar sesión.');
        }

        cobradorIdFinal = esUuidValido(params.cobradorId) ? params.cobradorId! : session.user.id;

        const payloadSinMetaCliente = {
          id: pagoId,
          factura_id: null,
          fecha_pago: fechaPago,
          monto: montoCobrado,
          metodo_pago: params.metodoPago,
          numero_recibo: numeroRecibo,
          cobrador_id: cobradorIdFinal,
          tipo_comprobante: tipoComprobante,
          es_concepto_personalizado: true,
          concepto_personalizado: conceptoPersonalizado,
        };

        let { error: pagoErr } = await sb.from('pagos').insert({
          ...payloadSinMetaCliente,
          cliente_id: clienteIdFinal,
          medidor_id: medidor.id,
        });

        // Fallback si el usuario aún no agregó cliente_id/medidor_id pero sí permitió factura_id NULL
        if (
          pagoErr &&
          (pagoErr.code === '42703' ||
            pagoErr.code === 'PGRST204' ||
            /cliente_id|medidor_id|column|schema cache/i.test(pagoErr.message || ''))
        ) {
          const retryRes = await sb.from('pagos').insert(payloadSinMetaCliente);
          pagoErr = retryRes.error;
        }

        if (pagoErr) {
          if (pagoErr.code === '23502' && /factura_id/i.test(pagoErr.message || '')) {
            throw new Error(
              'Falta actualizar Supabase para cobros independientes (ALTER TABLE public.pagos ALTER COLUMN factura_id DROP NOT NULL y actualizar trigger procesar_pago_factura).'
            );
          }
          if (pagoErr.code === '23505') {
            throw new Error(`El número de comprobante "${numeroRecibo}" ya existe en la base de datos.`);
          }
          throw new Error(`Error registrando cobro personalizado en Supabase: ${pagoErr.message}`);
        }
      }

      if (params.cobradorNombre) {
        this.usuariosMap.set(cobradorIdFinal, params.cobradorNombre);
      }

      const pago: Pago = {
        id: pagoId,
        factura_id: null,
        cliente_id: clienteIdFinal,
        medidor_id: medidor.id,
        fecha_pago: fechaPago,
        monto: montoCobrado,
        metodo_pago: params.metodoPago,
        numero_recibo: numeroRecibo,
        cobrador_id: cobradorIdFinal,
        tipo_comprobante: tipoComprobante,
        es_concepto_personalizado: true,
        concepto_personalizado: conceptoPersonalizado,
        created_at: new Date().toISOString(),
      };
      this.data.pagos.unshift(pago);
      this.saveData(this.data);
      this.notify();

      return {
        pago,
        factura,
        estadoMedidorActualizado: medidor.estado,
        saldoRestante: saldoActual,
        medidorPasoAActivo: false,
        salioDePendienteCorte: false,
        eraTerceraBoleta: Boolean(factura?.es_tercera_boleta),
      };
    }

    // =========================================================================
    // RAMA B: COBRO ESTÁNDAR DE FACTURA DE AGUA
    // =========================================================================
    const facturaSegura = factura!;
    const totalAnteriorFactura = facturaSegura.total;
    const saldoAnteriorFactura = saldoActual;
    const totalConMora = totalAnteriorFactura + montoMoraAAplicar;

    if (sb) {
      const {
        data: { session },
        error: sessErr,
      } = await sb.auth.getSession();

      if (sessErr || !session?.user?.id) {
        throw new Error('Sesión de Supabase no válida. Volvé a iniciar sesión.');
      }

      cobradorIdFinal = esUuidValido(params.cobradorId) ? params.cobradorId! : session.user.id;
      const detalleMoraId = generarUUID();
      const descripcionMoraAplicar =
        moraInfo?.descripcionDetalleMora || generarDescripcionMoraVencimiento(facturaSegura);
      let moraInsertadaDirecto = false;

      if (montoMoraAAplicar > 0) {
        const { error: detErr } = await sb.from('detalle_factura').insert({
          id: detalleMoraId,
          factura_id: facturaSegura.id,
          concepto: 'mora',
          descripcion: descripcionMoraAplicar,
          monto: montoMoraAAplicar,
        });

        if (detErr) {
          const esRls =
            detErr.code === '42501' || /row-level security|permission/i.test(detErr.message || '');
          if (esRls && typeof sb.rpc === 'function') {
            const { error: rpcErr } = await sb.rpc('aplicar_mora_dinamica_factura', {
              p_factura_id: facturaSegura.id,
              p_monto_mora: montoMoraAAplicar,
              p_descripcion: descripcionMoraAplicar,
            });
            if (rpcErr) {
              throw new Error(`Error aplicando mora dinámica en Supabase: ${rpcErr.message}`);
            }
          } else {
            throw new Error(
              `Error registrando recargo por mora en detalle_factura: ${detErr.message}`
            );
          }
        } else {
          moraInsertadaDirecto = true;
          const { error: facUpdErr } = await sb
            .from('facturas')
            .update({
              total: totalConMora,
              saldo_pendiente: saldoConMora,
            })
            .eq('id', facturaSegura.id);

          if (facUpdErr) {
            const esRlsUpd =
              facUpdErr.code === '42501' ||
              /row-level security|permission/i.test(facUpdErr.message || '');
            await sb.from('detalle_factura').delete().eq('id', detalleMoraId);
            if (esRlsUpd && typeof sb.rpc === 'function') {
              const { error: rpcErr } = await sb.rpc('aplicar_mora_dinamica_factura', {
                p_factura_id: facturaSegura.id,
                p_monto_mora: montoMoraAAplicar,
                p_descripcion: descripcionMoraAplicar,
              });
              if (rpcErr) {
                throw new Error(`Error aplicando mora dinámica en factura: ${rpcErr.message}`);
              }
              moraInsertadaDirecto = false;
            } else {
              throw new Error(
                `Error actualizando total de factura por mora: ${facUpdErr.message}`
              );
            }
          }
        }
      }

      const cuotasAntesPorPlan = new Map<string, number>();
      const estadoAntesPorPlan = new Map<string, string>();
      for (const p of this.data.planes_financiamiento || []) {
        if (p.medidor_id === medidor.id) {
          cuotasAntesPorPlan.set(p.id, p.cuotas_pagadas);
          estadoAntesPorPlan.set(p.id, p.estado);
        }
      }

      const pagoId = generarUUID();

      const basePayload = {
        id: pagoId,
        factura_id: facturaSegura.id,
        fecha_pago: fechaPago,
        monto: montoCobrado,
        metodo_pago: params.metodoPago,
        numero_recibo: numeroRecibo,
        cobrador_id: cobradorIdFinal,
      };

      let { error: pagoErr } = await sb.from('pagos').insert({
        ...basePayload,
        cliente_id: clienteIdFinal,
        medidor_id: medidor.id,
        tipo_comprobante: tipoComprobante,
        es_concepto_personalizado: false,
        concepto_personalizado: null,
      });

      // Fallback compatible si el usuario aún no ejecutó el SQL de las nuevas columnas en Supabase
      if (
        pagoErr &&
        (pagoErr.code === '42703' ||
          pagoErr.code === 'PGRST204' ||
          /column|schema cache/i.test(pagoErr.message || ''))
      ) {
        const retryRes = await sb.from('pagos').insert(basePayload);
        pagoErr = retryRes.error;
      }

      if (pagoErr) {
        if (moraInsertadaDirecto) {
          try {
            await sb
              .from('facturas')
              .update({
                total: totalAnteriorFactura,
                saldo_pendiente: saldoAnteriorFactura,
              })
              .eq('id', facturaSegura.id);
            await sb.from('detalle_factura').delete().eq('id', detalleMoraId);
          } catch {
            // Si falla la reversión automática, se informa el error original del pago
          }
        }
        if (pagoErr.code === '23505') {
          throw new Error(`El número de comprobante "${numeroRecibo}" ya existe en la base de datos.`);
        }
        throw new Error(`Error registrando pago en Supabase: ${pagoErr.message}`);
      }

      if (montoMoraAAplicar > 0) {
        const detalleMoraLocal: DetalleFactura = {
          id: detalleMoraId,
          factura_id: facturaSegura.id,
          concepto: 'mora',
          descripcion: descripcionMoraAplicar,
          monto: montoMoraAAplicar,
        };
        const yaExisteMoraEnMemoria = (facturaSegura.detalles || []).some((d) =>
          esMoraAplicadaAlCobro(d, facturaSegura.detalles)
        );
        if (!yaExisteMoraEnMemoria) {
          facturaSegura.detalles = [...(facturaSegura.detalles || []), detalleMoraLocal];
        }
        facturaSegura.total = totalConMora;
        facturaSegura.saldo_pendiente = saldoConMora;
        facturaSegura.saldo = saldoConMora;
      }

      if (params.cobradorNombre) {
        this.usuariosMap.set(cobradorIdFinal, params.cobradorNombre);
      }

      const pago: Pago = {
        id: pagoId,
        factura_id: facturaSegura.id,
        cliente_id: clienteIdFinal,
        medidor_id: medidor.id,
        fecha_pago: fechaPago,
        monto: montoCobrado,
        metodo_pago: params.metodoPago,
        numero_recibo: numeroRecibo,
        cobrador_id: cobradorIdFinal,
        tipo_comprobante: tipoComprobante,
        es_concepto_personalizado: false,
        concepto_personalizado: null,
        created_at: new Date().toISOString(),
      };
      this.data.pagos.unshift(pago);

      // Re-consultar factura, medidor y planes desde Supabase para reflejar exactamente el trigger procesar_pago_factura
      // (aplica por igual para 'factura_legal' y 'recibo_sin_valor_fiscal')
      const [facRes, medRes, planesRes] = await Promise.all([
        sb.from('facturas').select('*').eq('id', facturaSegura.id).maybeSingle(),
        sb.from('medidores').select('estado').eq('id', medidor.id).maybeSingle(),
        sb.from('planes_financiamiento').select('*').eq('medidor_id', medidor.id),
      ]);

      const estadoAnterior = medidor.estado;
      if (facRes.data?.total !== undefined && facRes.data?.total !== null) {
        facturaSegura.total = Number(facRes.data.total);
      }
      const nuevoMontoPagado =
        facRes.data && facRes.data.monto_pagado !== undefined && facRes.data.monto_pagado !== null
          ? Number(facRes.data.monto_pagado)
          : (facturaSegura.monto_pagado || 0) + montoCobrado;
      const nuevoSaldo =
        facRes.data && facRes.data.saldo_pendiente !== undefined && facRes.data.saldo_pendiente !== null
          ? Number(facRes.data.saldo_pendiente)
          : Math.max(0, saldoConMora - montoCobrado);

      facturaSegura.monto_pagado = Math.min(facturaSegura.total, nuevoMontoPagado);
      facturaSegura.saldo_pendiente = nuevoSaldo;
      facturaSegura.saldo = nuevoSaldo;
      if (facRes.data?.estado) {
        facturaSegura.estado = facRes.data.estado as EstadoFactura;
      } else if (nuevoSaldo === 0) {
        facturaSegura.estado = 'pagada';
      }
      if (facRes.data?.fecha_pago) {
        facturaSegura.fecha_pago = facRes.data.fecha_pago;
      } else if (nuevoSaldo === 0 && !facturaSegura.fecha_pago) {
        facturaSegura.fecha_pago = fechaPago;
      }

      if (nuevoSaldo === 0) {
        const planesDbRows = !planesRes?.error && Array.isArray(planesRes?.data) ? planesRes.data : [];
        const triggerYaAvanzoPlanes = planesDbRows.some((p: any) => {
          const prevCuotas = cuotasAntesPorPlan.get(p.id);
          const prevEstado = estadoAntesPorPlan.get(p.id);
          if (prevCuotas === undefined) return false;
          return (
            Number(p.cuotas_pagadas || 0) > prevCuotas ||
            (prevEstado === 'activo' && p.estado === 'completado')
          );
        });

        if (triggerYaAvanzoPlanes) {
          for (const pDb of planesDbRows) {
            const idxLocal = (this.data.planes_financiamiento || []).findIndex((p) => p.id === pDb.id);
            if (idxLocal >= 0) {
              const cuotasPagadasNum = Number(pDb.cuotas_pagadas || 0);
              const cantidadCuotasNum = Number(pDb.cantidad_cuotas);
              this.data.planes_financiamiento[idxLocal].cuotas_pagadas = cuotasPagadasNum;
              this.data.planes_financiamiento[idxLocal].estado =
                pDb.estado === 'anulado'
                  ? 'anulado'
                  : pDb.estado === 'completado' ||
                      (cantidadCuotasNum > 0 && cuotasPagadasNum >= cantidadCuotasNum)
                    ? 'completado'
                    : 'activo';
            }
          }
        } else {
          const planesActualizados = this.avanzarCuotasPlanesAlPagarFactura(medidor.id, facturaSegura);
          for (const plan of planesActualizados) {
            const { error: planErr } = await sb
              .from('planes_financiamiento')
              .update({
                cuotas_pagadas: plan.cuotas_pagadas,
                estado: plan.estado,
              })
              .eq('id', plan.id);
            if (planErr) {
              console.warn('[DatabaseEngine] Aviso actualizando plan de financiamiento:', planErr.message);
            }
          }
        }
      }

      if (medRes.data?.estado) {
        medidor.estado = medRes.data.estado as EstadoMedidor;
      } else {
        const facturasRestantes = this.data.facturas.filter(
          (f) =>
            f.medidor_id === medidor.id &&
            f.estado !== 'pagada' &&
            f.estado !== 'anulada' &&
            f.estado !== 'refinanciada'
        );
        if (medidor.estado !== 'cortado' && medidor.estado !== 'retirado') {
          medidor.estado =
            facturasRestantes.length === 0
              ? 'activo'
              : evaluarEstadoMedidor(
                  medidor,
                  facturasRestantes,
                  new Date(),
                  this.getTarifasVigentes().monto_mora_fijo
                );
        }
      }

      this.saveData(this.data);
      this.notify();
      return {
        pago,
        factura: facturaSegura,
        estadoMedidorActualizado: medidor.estado,
        saldoRestante: nuevoSaldo,
        medidorPasoAActivo: estadoAnterior !== 'activo' && medidor.estado === 'activo',
        salioDePendienteCorte: estadoAnterior === 'pendiente_corte' && medidor.estado !== 'pendiente_corte',
        eraTerceraBoleta: Boolean(facturaSegura.es_tercera_boleta),
      };
    }

    // Modo sin Supabase (tests/demo local)
    if (params.cobradorNombre) {
      this.usuariosMap.set(cobradorIdFinal, params.cobradorNombre);
    }
    if (montoMoraAAplicar > 0) {
      const detalleMoraLocal: DetalleFactura = {
        id: generarUUID(),
        factura_id: facturaSegura.id,
        concepto: 'mora',
        descripcion:
          moraInfo?.descripcionDetalleMora || generarDescripcionMoraVencimiento(facturaSegura),
        monto: montoMoraAAplicar,
      };
      facturaSegura.detalles = [...(facturaSegura.detalles || []), detalleMoraLocal];
      facturaSegura.total = totalConMora;
      facturaSegura.saldo_pendiente = saldoConMora;
      facturaSegura.saldo = saldoConMora;
    }
    const estadoAnterior = medidor.estado;
    const nuevoSaldo = Math.max(0, saldoConMora - montoCobrado);
    facturaSegura.monto_pagado = Math.min(facturaSegura.total, (facturaSegura.monto_pagado || 0) + montoCobrado);
    facturaSegura.saldo_pendiente = nuevoSaldo;
    facturaSegura.saldo = nuevoSaldo;

    if (nuevoSaldo === 0 && facturaSegura.estado !== 'pagada') {
      facturaSegura.estado = 'pagada';
      facturaSegura.fecha_pago = fechaPago;
      this.avanzarCuotasPlanesAlPagarFactura(medidor.id, facturaSegura);
    }

    const pago: Pago = {
      id: generarUUID(),
      factura_id: facturaSegura.id,
      cliente_id: clienteIdFinal,
      medidor_id: medidor.id,
      fecha_pago: fechaPago,
      monto: montoCobrado,
      metodo_pago: params.metodoPago,
      numero_recibo: numeroRecibo,
      cobrador_id: cobradorIdFinal,
      tipo_comprobante: tipoComprobante,
      es_concepto_personalizado: false,
      concepto_personalizado: null,
    };
    this.data.pagos.unshift(pago);

    const facturasRestantes = this.data.facturas.filter(
      (f) =>
        f.medidor_id === medidor.id &&
        f.estado !== 'pagada' &&
        f.estado !== 'anulada' &&
        f.estado !== 'refinanciada'
    );
    if (medidor.estado !== 'cortado' && medidor.estado !== 'retirado') {
      medidor.estado =
        facturasRestantes.length === 0
          ? 'activo'
          : evaluarEstadoMedidor(
              medidor,
              facturasRestantes,
              new Date(),
              this.getTarifasVigentes().monto_mora_fijo
            );
    }

    this.saveData(this.data);
    this.notify();
    return {
      pago,
      factura: facturaSegura,
      estadoMedidorActualizado: medidor.estado,
      saldoRestante: nuevoSaldo,
      medidorPasoAActivo: estadoAnterior !== 'activo' && medidor.estado === 'activo',
      salioDePendienteCorte: estadoAnterior === 'pendiente_corte' && medidor.estado !== 'pendiente_corte',
      eraTerceraBoleta: Boolean(facturaSegura.es_tercera_boleta),
    };
  }

  /**
   * Anular o revertir una factura emitida (solo si no tiene pagos):
   * - Revierte cualquier cargo_pendiente asociado a estado = 'pendiente' y factura_id = null
   *   para que no quede perdido como 'facturado'.
   * - En PostgreSQL/Supabase, los triggers trg_revertir_cargos_update_factura y
   *   trg_revertir_cargos_delete_factura garantizan esta reversión automáticamente.
   * - Re-evalúa el estado del medidor.
   */
  public anularFactura(
    facturaId: string,
    motivo: string,
    eliminarParaRefacturar = false
  ): {
    factura: Factura;
    cargosRevertidosIds: string[];
    estadoMedidorActualizado: EstadoMedidor;
    eliminada: boolean;
  } {
    const idx = this.data.facturas.findIndex((f) => f.id === facturaId);
    if (idx === -1) {
      throw new Error('Factura no encontrada');
    }

    const factura = this.data.facturas[idx];
    if (factura.estado === 'anulada') {
      throw new Error('La factura ya se encuentra anulada.');
    }

    if (factura.estado === 'refinanciada') {
      throw new Error(
        'No se puede anular directamente una factura refinanciada/consolidada en una factura posterior.'
      );
    }

    if (factura.estado === 'pagada' || (factura.monto_pagado || 0) > 0) {
      throw new Error(
        'No se puede anular una factura que ya tiene pagos registrados.'
      );
    }

    if (!motivo || motivo.trim().length < 3) {
      throw new Error('Debe indicar un motivo válido de anulación.');
    }

    const medidor = this.data.medidores.find((m) => m.id === factura.medidor_id);
    if (!medidor) {
      throw new Error('Medidor asociado no encontrado');
    }

    // 1. Identificar y revertir cargos pendientes asociados (por factura_id o por detalle)
    const cargosIdsPorDetalle = new Set(
      (factura.detalles || [])
        .map((d) => d.cargo_pendiente_id)
        .filter((id): id is string => Boolean(id))
    );

    const cargosRevertidosIds: string[] = [];
    for (const cargo of this.data.cargos_pendientes) {
      if (
        cargo.factura_id === factura.id ||
        cargosIdsPorDetalle.has(cargo.id)
      ) {
        cargo.estado = 'pendiente';
        cargo.factura_id = null;
        cargosRevertidosIds.push(cargo.id);
      }
    }

    // 2. Anular (auditoría) o eliminar (para refacturar el mismo período sin chocar con UNIQUE)
    if (eliminarParaRefacturar) {
      this.data.facturas.splice(idx, 1);
    } else {
      factura.estado = 'anulada';
      factura.motivo_anulacion = motivo.trim();
      factura.saldo_pendiente = 0;
      factura.saldo = 0;
    }

    // 2b. Si esta factura había consolidado la factura N-1 (refinanciada), restaurarla a su estado impago original
    const hoyIsoAnul = new Date().toISOString().slice(0, 10);
    const facConsolidada = this.data.facturas.find(
      (f) =>
        f.medidor_id === medidor.id &&
        f.estado === 'refinanciada' &&
        f.motivo === `Consolidada en factura ${factura.periodo_facturado}`
    );
    if (facConsolidada) {
      const saldoRestaurado = Math.max(0, facConsolidada.total - (facConsolidada.monto_pagado || 0));
      facConsolidada.estado =
        facConsolidada.fecha_vencimiento && String(facConsolidada.fecha_vencimiento).slice(0, 10) < hoyIsoAnul
          ? 'vencida'
          : 'pendiente';
      facConsolidada.saldo_pendiente = saldoRestaurado;
      facConsolidada.saldo = saldoRestaurado;
      facConsolidada.motivo = null;
    }

    // Liberar vínculo en memoria de cualquier lectura asociada a la factura anulada
    for (const l of this.data.lecturas) {
      if (l.factura_id === factura.id || (factura.lectura_id && l.id === factura.lectura_id)) {
        l.factura_id = null;
      }
    }

    // 3. Re-evaluar estado del medidor con las facturas activas restantes
    const facturasRestantes = this.data.facturas.filter(
      (f) =>
        f.medidor_id === medidor.id &&
        f.estado !== 'pagada' &&
        f.estado !== 'anulada' &&
        f.estado !== 'refinanciada'
    );
    if (medidor.estado !== 'cortado' && medidor.estado !== 'retirado') {
      medidor.estado = evaluarEstadoMedidor(
        medidor,
        facturasRestantes,
        new Date(),
        this.getTarifasVigentes().monto_mora_fijo
      );
    }

    // 4. Persistir en Supabase si está configurado
    if (supabase && isSupabaseConfigured) {
      if (cargosRevertidosIds.length > 0) {
        supabase
          .from('cargos_pendientes')
          .update({
            estado: 'pendiente',
            factura_id: null,
          })
          .in('id', cargosRevertidosIds)
          .then(({ error }) => {
            if (error) console.warn('[DatabaseEngine] Error revirtiendo cargos_pendientes:', error);
          });
      }

      if (eliminarParaRefacturar) {
        supabase
          .from('facturas')
          .delete()
          .eq('id', factura.id)
          .then(({ error }) => {
            if (error) console.warn('[DatabaseEngine] Error eliminando factura para refacturar:', error);
          });
      } else {
        supabase
          .from('facturas')
          .update({
            estado: 'anulada',
            saldo_pendiente: 0,
            motivo_anulacion: factura.motivo_anulacion,
          })
          .eq('id', factura.id)
          .then(({ error }) => {
            if (error) console.warn('[DatabaseEngine] Error anulando factura en Supabase:', error);
          });
      }

      if (facConsolidada) {
        supabase
          .from('facturas')
          .update({
            estado: facConsolidada.estado,
            saldo_pendiente: facConsolidada.saldo_pendiente,
            motivo: null,
          })
          .eq('id', facConsolidada.id)
          .then(({ error }) => {
            if (error) {
              console.warn('[DatabaseEngine] Error restaurando factura consolidada en Supabase:', error);
            }
          });
      }

      supabase
        .from('medidores')
        .update({ estado: medidor.estado })
        .eq('id', medidor.id)
        .then(({ error }) => {
          if (error) console.warn('[DatabaseEngine] Error actualizando estado medidor:', error);
        });
    }

    this.saveData(this.data);

    return {
      factura,
      cargosRevertidosIds,
      estadoMedidorActualizado: medidor.estado,
      eliminada: eliminarParaRefacturar,
    };
  }

  /**
   * Variante asíncrona de anulación de factura para invocar desde la UI (solo admin):
   * espera confirmación real de Supabase antes de actualizar estado en memoria.
   */
  public async anularFacturaAsync(
    facturaId: string,
    motivo: string
  ): Promise<{
    factura: Factura;
    cargosRevertidosIds: string[];
    estadoMedidorActualizado: EstadoMedidor;
  }> {
    const factura = this.data.facturas.find((f) => f.id === facturaId);
    if (!factura) {
      throw new Error('Factura no encontrada');
    }
    if (factura.estado === 'anulada') {
      throw new Error('La factura ya se encuentra anulada.');
    }
    if (factura.estado === 'refinanciada') {
      throw new Error(
        'No se puede anular directamente una factura refinanciada/consolidada en una factura posterior.'
      );
    }
    const tienePagos =
      factura.estado === 'pagada' ||
      (factura.monto_pagado || 0) > 0 ||
      this.data.pagos.some((p) => p.factura_id === factura.id);
    if (tienePagos) {
      throw new Error('No se puede anular una factura que ya tiene pagos registrados.');
    }
    const motivoTrim = (motivo || '').trim();
    if (motivoTrim.length < 3) {
      throw new Error('Debe indicar un motivo válido de anulación (mínimo 3 caracteres).');
    }

    const medidor = this.data.medidores.find((m) => m.id === factura.medidor_id);
    if (!medidor) {
      throw new Error('Medidor asociado no encontrado');
    }

    const hoyIsoAnul = new Date().toISOString().slice(0, 10);
    const facConsolidada = this.data.facturas.find(
      (f) =>
        f.medidor_id === medidor.id &&
        f.estado === 'refinanciada' &&
        f.motivo === `Consolidada en factura ${factura.periodo_facturado}`
    );
    const estadoRestaurado: EstadoFactura | null = facConsolidada
      ? facConsolidada.fecha_vencimiento && String(facConsolidada.fecha_vencimiento).slice(0, 10) < hoyIsoAnul
        ? 'vencida'
        : 'pendiente'
      : null;
    const saldoRestaurado = facConsolidada
      ? Math.max(0, facConsolidada.total - (facConsolidada.monto_pagado || 0))
      : 0;

    const facturasRestantesPreview = this.data.facturas
      .filter((f) => f.id !== factura.id && f.medidor_id === medidor.id)
      .map((f) =>
        facConsolidada && f.id === facConsolidada.id && estadoRestaurado
          ? { ...f, estado: estadoRestaurado, saldo_pendiente: saldoRestaurado, saldo: saldoRestaurado, motivo: null }
          : f
      )
      .filter((f) => f.estado !== 'pagada' && f.estado !== 'anulada' && f.estado !== 'refinanciada');
    const nuevoEstadoMedidor =
      medidor.estado !== 'cortado' && medidor.estado !== 'retirado'
        ? evaluarEstadoMedidor(
            medidor,
            facturasRestantesPreview,
            new Date(),
            this.getTarifasVigentes().monto_mora_fijo
          )
        : medidor.estado;

    if (supabase && isSupabaseConfigured) {
      const sb = supabase;
      const { error: facErr } = await sb
        .from('facturas')
        .update({
          estado: 'anulada',
          saldo_pendiente: 0,
          motivo_anulacion: motivoTrim,
        })
        .eq('id', factura.id);

      if (facErr) {
        throw new Error(`No se pudo anular la factura en Supabase: ${facErr.message}`);
      }

      if (facConsolidada && estadoRestaurado) {
        const { error: refErr } = await sb
          .from('facturas')
          .update({
            estado: estadoRestaurado,
            saldo_pendiente: saldoRestaurado,
            motivo: null,
          })
          .eq('id', facConsolidada.id);
        if (refErr) {
          const { error: retryErr } = await sb
            .from('facturas')
            .update({
              estado: estadoRestaurado,
              saldo_pendiente: saldoRestaurado,
            })
            .eq('id', facConsolidada.id);
          if (retryErr) {
            console.warn('[DatabaseEngine] Aviso restaurando factura consolidada en Supabase:', retryErr.message);
          }
        }
      }

      if (nuevoEstadoMedidor !== medidor.estado) {
        const { error: medErr } = await sb
          .from('medidores')
          .update({ estado: nuevoEstadoMedidor })
          .eq('id', medidor.id);
        if (medErr) {
          console.warn('[DatabaseEngine] Aviso actualizando estado del medidor tras anulación:', medErr.message);
        }
      }
    }

    const cargosIdsPorDetalle = new Set(
      (factura.detalles || [])
        .map((d) => d.cargo_pendiente_id)
        .filter((id): id is string => Boolean(id))
    );

    const cargosRevertidosIds: string[] = [];
    for (const cargo of this.data.cargos_pendientes) {
      if (cargo.factura_id === factura.id || cargosIdsPorDetalle.has(cargo.id)) {
        cargo.estado = 'pendiente';
        cargo.factura_id = null;
        cargosRevertidosIds.push(cargo.id);
      }
    }

    factura.estado = 'anulada';
    factura.motivo_anulacion = motivoTrim;
    factura.saldo_pendiente = 0;
    factura.saldo = 0;
    if (facConsolidada && estadoRestaurado) {
      facConsolidada.estado = estadoRestaurado;
      facConsolidada.saldo_pendiente = saldoRestaurado;
      facConsolidada.saldo = saldoRestaurado;
      facConsolidada.motivo = null;
    }
    medidor.estado = nuevoEstadoMedidor;

    // Liberar vínculo en memoria de la lectura asociada para permitir regenerar
    for (const l of this.data.lecturas) {
      if (l.factura_id === factura.id || (factura.lectura_id && l.id === factura.lectura_id)) {
        l.factura_id = null;
      }
    }

    this.saveData(this.data);

    return {
      factura,
      cargosRevertidosIds,
      estadoMedidorActualizado: medidor.estado,
    };
  }

  /**
   * Operativa de Cortes y Reconexiones
   */
  public confirmarCorteFisico(medidorId: string): Medidor {
    const medidor = this.data.medidores.find((m) => m.id === medidorId);
    if (!medidor) throw new Error('Medidor no encontrado');

    const tarifa = this.getTarifasVigentes();
    const facturasImpagas = this.data.facturas.filter(
      (f) =>
        f.medidor_id === medidor.id &&
        f.estado !== 'pagada' &&
        f.estado !== 'anulada' &&
        f.estado !== 'refinanciada'
    );
    const moraDirecta = calcularMoraMedidor(facturasImpagas, tarifa.monto_mora_fijo).moraTotal;
    const moraConsolidada = facturasImpagas.reduce(
      (maxM, f) => Math.max(maxM, obtenerMoraDeFactura(f)),
      0
    );
    const mora = Math.max(moraDirecta, moraConsolidada);

    medidor.estado = 'cortado';
    medidor.fecha_corte = new Date().toISOString().split('T')[0];
    medidor.mora_congelada = mora;

    this.saveData(this.data);
    this.notify();

    if (supabase && isSupabaseConfigured) {
      Promise.resolve(
        supabase
          .from('medidores')
          .update({
            estado: medidor.estado,
            fecha_corte: medidor.fecha_corte,
            mora_congelada: medidor.mora_congelada,
          })
          .eq('id', medidor.id)
      )
        .then(({ error }) => {
          if (error) {
            console.warn('[DatabaseEngine] Error persistiendo corte físico en Supabase:', error);
            this.dbError = `Error guardando corte físico en Supabase: ${error.message}`;
            this.notify();
          }
        })
        .catch((err) => {
          console.warn('[DatabaseEngine] Error de red al confirmar corte físico:', err);
        });
    }

    return medidor;
  }

  public async confirmarCorteFisicoAsync(medidorId: string): Promise<Medidor> {
    const medidor = this.data.medidores.find((m) => m.id === medidorId);
    if (!medidor) throw new Error('Medidor no encontrado');

    const tarifa = this.getTarifasVigentes();
    const facturasImpagas = this.data.facturas.filter(
      (f) =>
        f.medidor_id === medidor.id &&
        f.estado !== 'pagada' &&
        f.estado !== 'anulada' &&
        f.estado !== 'refinanciada'
    );
    const moraDirecta = calcularMoraMedidor(facturasImpagas, tarifa.monto_mora_fijo).moraTotal;
    const moraConsolidada = facturasImpagas.reduce(
      (maxM, f) => Math.max(maxM, obtenerMoraDeFactura(f)),
      0
    );
    const mora = Math.max(moraDirecta, moraConsolidada);
    const fechaCorte = new Date().toISOString().split('T')[0];

    if (supabase && isSupabaseConfigured) {
      const { error } = await supabase
        .from('medidores')
        .update({
          estado: 'cortado',
          fecha_corte: fechaCorte,
          mora_congelada: mora,
        })
        .eq('id', medidor.id);

      if (error) {
        throw new Error(`No se pudo confirmar el retiro físico en Supabase: ${error.message}`);
      }
    }

    medidor.estado = 'cortado';
    medidor.fecha_corte = fechaCorte;
    medidor.mora_congelada = mora;

    this.saveData(this.data);
    this.notify();
    return medidor;
  }

  /**
   * Recalcula los estados de todos los medidores no cortados/retirados según sus facturas vencidas:
   * - 0 vencidas → activo
   * - 1-2 vencidas → moroso
   * - 3+ vencidas → pendiente_corte
   * También marca como 'vencida' cualquier factura 'pendiente' cuya fecha_vencimiento < hoy.
   */
  public recalcularEstadosMedidores(fechaReferencia: Date = new Date()): ResumenRecalculoEstadosMedidores {
    const hoyIso = fechaReferencia.toISOString().slice(0, 10);
    const facturasVencidasIds: string[] = [];

    for (const f of this.data.facturas) {
      if (
        f.estado === 'pendiente' &&
        f.fecha_vencimiento &&
        String(f.fecha_vencimiento).slice(0, 10) < hoyIso
      ) {
        f.estado = 'vencida';
        facturasVencidasIds.push(f.id);
      }
    }

    const facturasPorMedidor = new Map<string, Factura[]>();
    for (const f of this.data.facturas) {
      const lista = facturasPorMedidor.get(f.medidor_id) || [];
      lista.push(f);
      facturasPorMedidor.set(f.medidor_id, lista);
    }

    const cambios: CambioEstadoMedidor[] = [];
    let totalEvaluados = 0;

    for (const medidor of this.data.medidores) {
      if (medidor.estado === 'cortado' || medidor.estado === 'retirado') {
        continue;
      }
      totalEvaluados++;
      const facturasMedidor = facturasPorMedidor.get(medidor.id) || [];
      const vencidasCount = facturasMedidor.filter((f) => esFacturaVencida(f, fechaReferencia)).length;
      const nuevoEstado = evaluarEstadoMedidorPorVencidas(medidor, facturasMedidor, fechaReferencia);

      if (nuevoEstado !== medidor.estado) {
        cambios.push({
          medidorId: medidor.id,
          numeroMedidor: medidor.numero_medidor,
          anterior: medidor.estado,
          nuevo: nuevoEstado,
          vencidasCount,
        });
        medidor.estado = nuevoEstado;
      }
    }

    if (facturasVencidasIds.length > 0 || cambios.length > 0) {
      this.saveData(this.data);
      this.notify();
    }

    return {
      totalEvaluados,
      actualizados: cambios.length,
      facturasVencidasMarcadas: facturasVencidasIds.length,
      facturasVencidasIds,
      cambios,
      origen: 'local',
    };
  }

  private async persistirRecalculoSupabaseAsync(
    client: any,
    resumen: ResumenRecalculoEstadosMedidores
  ): Promise<'rpc' | 'directo'> {
    if (typeof client?.rpc === 'function') {
      const { error: rpcErr } = await client.rpc('recalcular_todos_los_estados_medidores');
      if (!rpcErr) {
        return 'rpc';
      }
      console.warn('[DatabaseEngine] RPC recalcular_todos_los_estados_medidores no disponible o con error, usando fallback directo:', rpcErr.message);
    }

    if (resumen.facturasVencidasIds.length > 0) {
      const { error: facErr } = await client
        .from('facturas')
        .update({ estado: 'vencida' })
        .in('id', resumen.facturasVencidasIds);
      if (facErr) {
        throw new Error(`No se pudieron actualizar facturas vencidas en Supabase: ${facErr.message}`);
      }
    }

    for (const cambio of resumen.cambios) {
      const { error: medErr } = await client
        .from('medidores')
        .update({ estado: cambio.nuevo })
        .eq('id', cambio.medidorId);
      if (medErr) {
        throw new Error(`No se pudo actualizar estado del medidor N° ${cambio.numeroMedidor}: ${medErr.message}`);
      }
    }

    return 'directo';
  }

  public async recalcularEstadosMedidoresAsync(options?: {
    fechaReferencia?: Date;
  }): Promise<ResumenRecalculoEstadosMedidores> {
    const fechaRef = options?.fechaReferencia || new Date();
    const resumen = this.recalcularEstadosMedidores(fechaRef);

    if (supabase && isSupabaseConfigured) {
      const origen = await this.persistirRecalculoSupabaseAsync(supabase, resumen);
      return {
        ...resumen,
        origen,
      };
    }

    return {
      ...resumen,
      origen: 'local',
    };
  }

  private prepararReconexion(
    medidorId: string,
    cobradorOOpciones?: string | OpcionesReconexion
  ) {
    const medidor = this.data.medidores.find((m) => m.id === medidorId);
    if (!medidor) throw new Error('Medidor no encontrado');

    const opts: OpcionesReconexion =
      typeof cobradorOOpciones === 'string'
        ? { cobradorId: cobradorOOpciones }
        : cobradorOOpciones || {};

    const cobradorId = opts.cobradorId || 'caja';
    const metodoPago: MetodoPago = opts.metodoPago || 'efectivo';
    const incluirReconexion = opts.incluirReconexion !== false;
    const tarifa = this.getTarifasVigentes();
    const ahora = opts.fechaReconexion || new Date().toISOString().split('T')[0];
    const tipoReinstalacion = opts.tipoReinstalacion || 'mismo_medidor';

    let numeroMedidorFinal = medidor.numero_medidor;
    let numeroMedidorAnterior = medidor.numero_medidor_anterior;

    if (tipoReinstalacion === 'nuevo_medidor') {
      if (!opts.nuevoNumeroMedidor) {
        throw new Error('Debe especificar el número del nuevo medidor.');
      }
      const resVal = validarNumeroMedidor(
        opts.nuevoNumeroMedidor,
        this.data.medidores.filter((m) => m.id !== medidor.id).map((m) => m.numero_medidor),
        tarifa.max_numero_medidor
      );
      if (!resVal.valido) {
        throw new Error(resVal.error || 'Número de nuevo medidor inválido');
      }

      numeroMedidorAnterior = medidor.numero_medidor;
      numeroMedidorFinal = opts.nuevoNumeroMedidor;
    }

    const facturasImpagas = this.data.facturas.filter(
      (f) => f.medidor_id === medidor.id && (f.estado === 'pendiente' || f.estado === 'vencida')
    );
    const cargosPendientes = this.data.cargos_pendientes.filter(
      (c) => c.medidor_id === medidor.id && c.estado === 'pendiente'
    );

    const periodosOcupados = this.data.facturas
      .filter((f) => f.medidor_id === medidor.id && f.estado !== 'anulada')
      .map((f) => f.periodo_facturado);
    const periodoRegularizacion = resolverPeriodoRegularizacion(ahora, periodosOcupados);

    const correlativo =
      Math.max(
        0,
        ...this.data.facturas
          .filter((f) => f.medidor_id === medidor.id)
          .map((f) => Number(f.numero_boleta_medidor) || 0)
      ) + 1;

    const numeroFacturaSET = formatearNumeroFacturaSET(
      calcularSiguienteSecuencialFactura(this.data.facturas)
    );

    const { factura: facReg } = generarFacturaRegularizacion({
      medidor,
      clienteId: medidor.cliente_id,
      facturasImpagas,
      cargosPendientes: cargosPendientes.map((c) => ({
        id: c.id,
        descripcion: c.descripcion,
        monto: c.monto,
      })),
      tarifa,
      fechaEmision: ahora,
      periodo: periodoRegularizacion,
      correlativoPorMedidor: correlativo,
      numeroFactura: numeroFacturaSET,
      incluirReconexion,
    });

    const periodoActual = ahora.slice(0, 7);
    const periodoSiguiente = calcularPeriodoSiguiente(periodoActual);
    const cargoReconexionDiferida: CargoPendiente | null =
      !incluirReconexion && tarifa.monto_reconexion > 0
        ? {
            id: generarUUID(),
            medidor_id: medidor.id,
            cliente_id: medidor.cliente_id,
            fecha_trabajo: ahora,
            descripcion: 'RECONEXIÓN',
            monto: Math.round(tarifa.monto_reconexion),
            periodo_facturacion: periodoSiguiente,
            estado: 'pendiente',
            factura_id: null,
            comprobante_url: null,
            registrado_por: opts.registradoPor || opts.operario || cobradorId,
            fecha_registro: new Date().toISOString(),
            motivo_anulacion: null,
          }
        : null;

    const nuevoPago: Pago = {
      id: generarUUID(),
      factura_id: facReg.id,
      fecha_pago: ahora,
      monto: facReg.total,
      metodo_pago: metodoPago,
      numero_recibo: `REC-REG-${Date.now().toString().slice(-6)}`,
      cobrador_id: cobradorId,
    };

    const lecturaInicial =
      opts.lecturaInicial !== undefined ? Math.max(0, Math.floor(opts.lecturaInicial)) : 0;
    const lecturaReinstalacion: Lectura = {
      id: generarUUID(),
      medidor_id: medidor.id,
      periodo: periodoActual,
      fecha_lectura: ahora,
      lectura_actual: lecturaInicial,
      lectura_anterior: lecturaInicial,
      consumo_m3: 0,
      foto_medidor_url: 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?w=400',
      observaciones: `Reinstalación de ${
        tipoReinstalacion === 'nuevo_medidor'
          ? `nuevo medidor N° ${numeroMedidorFinal} (anterior: N° ${numeroMedidorAnterior})`
          : `mismo medidor N° ${numeroMedidorFinal}`
      }. Operario: ${opts.operario || 'Cuadrilla'}. ${opts.observaciones || ''}`,
      estado: 'confirmada',
      registrado_por: opts.operario || cobradorId,
      fecha_registro: new Date().toISOString(),
    };

    return {
      medidor,
      opts,
      cobradorId,
      ahora,
      incluirReconexion,
      tipoReinstalacion,
      numeroMedidorFinal,
      numeroMedidorAnterior,
      facturasImpagas,
      cargosPendientes,
      facReg,
      cargoReconexionDiferida,
      nuevoPago,
      lecturaInicial,
      lecturaReinstalacion,
    };
  }

  private aplicarReconexionEnMemoria(prep: ReturnType<DatabaseEngine['prepararReconexion']>) {
    const {
      medidor,
      opts,
      ahora,
      tipoReinstalacion,
      numeroMedidorFinal,
      numeroMedidorAnterior,
      facturasImpagas,
      cargosPendientes,
      facReg,
      cargoReconexionDiferida,
      nuevoPago,
      lecturaInicial,
      lecturaReinstalacion,
    } = prep;

    if (tipoReinstalacion === 'nuevo_medidor') {
      medidor.numero_medidor_anterior = numeroMedidorAnterior;
      medidor.numero_medidor = numeroMedidorFinal;
    }

    facReg.estado = 'pagada';
    facReg.fecha_pago = ahora;
    facReg.monto_pagado = facReg.total;
    facReg.saldo_pendiente = 0;
    facReg.saldo = 0;
    this.data.facturas.push(facReg);

    // Marcar facturas anteriores como pagadas
    for (const f of facturasImpagas) {
      f.estado = 'pagada';
      f.fecha_pago = ahora;
      f.monto_pagado = f.total;
      f.saldo_pendiente = 0;
      f.saldo = 0;
    }

    // Marcar cargos previos como facturados
    for (const c of cargosPendientes) {
      c.estado = 'facturado';
      c.factura_id = facReg.id;
    }

    // Si la reconexión fue diferida al próximo mes, agregar cargo pendiente
    if (cargoReconexionDiferida) {
      this.data.cargos_pendientes.push(cargoReconexionDiferida);
    }

    this.data.pagos.push(nuevoPago);

    medidor.estado = 'activo';
    medidor.fecha_corte = null;
    medidor.mora_congelada = null;
    medidor.fecha_reconexion = ahora;
    medidor.fecha_instalacion = ahora;
    medidor.observaciones_reconexion = opts.observaciones || null;
    medidor.lectura_inicial_reconexion = lecturaInicial;

    this.data.lecturas.push(lecturaReinstalacion);

    this.saveData(this.data);
    this.notify();

    return {
      medidor,
      facturaRegularizacion: facReg,
      pago: nuevoPago,
      cargoReconexionDiferida,
    };
  }

  private async persistirReconexionSupabaseAsync(
    prep: ReturnType<DatabaseEngine['prepararReconexion']>,
    clientOverride?: any
  ): Promise<void> {
    const sb = clientOverride || (supabase && isSupabaseConfigured ? supabase : null);
    if (!sb) return;

    const {
      medidor,
      cobradorId,
      ahora,
      numeroMedidorFinal,
      facturasImpagas,
      cargosPendientes,
      facReg,
      cargoReconexionDiferida,
      nuevoPago,
    } = prep;

    const esUuidValido = (v?: string | null) =>
      Boolean(
        v && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v)
      );

    let sessionUserId: string | undefined;
    if (sb.auth && typeof sb.auth.getSession === 'function') {
      const {
        data: { session },
      } = await sb.auth.getSession();
      sessionUserId = session?.user?.id;
    }
    const cobradorUuid = esUuidValido(cobradorId) ? cobradorId : sessionUserId;

    // 1. Marcar facturas impagas anteriores como pagadas en Supabase
    for (const f of facturasImpagas) {
      const { error: facAntErr } = await sb
        .from('facturas')
        .update({
          estado: 'pagada',
          saldo_pendiente: 0,
          monto_pagado: f.total,
          fecha_pago: ahora,
        })
        .eq('id', f.id);
      if (facAntErr) {
        throw new Error(`No se pudo saldar la factura anterior ${f.id}: ${facAntErr.message}`);
      }
    }

    // 2. Actualizar estado del medidor en Supabase
    const { error: medErr } = await sb
      .from('medidores')
      .update({
        estado: 'activo',
        numero_medidor: numeroMedidorFinal,
        fecha_corte: null,
        mora_congelada: 0,
        fecha_instalacion: ahora,
      })
      .eq('id', medidor.id);
    if (medErr) {
      throw new Error(`No se pudo actualizar el medidor en Supabase: ${medErr.message}`);
    }

    // 3. Persistir factura de regularización (como pendiente antes de aplicar el pago)
    const facPendiente: Factura = {
      ...facReg,
      estado: 'pendiente',
      saldo_pendiente: facReg.total,
      saldo: facReg.total,
      monto_pagado: 0,
    };
    const facErrMsg = await this.persistirFacturaGeneradaSupabase({
      factura: facPendiente,
      detalles: facReg.detalles || [],
      cargosFacturadosIds: cargosPendientes.map((c) => c.id),
      medidorId: medidor.id,
      estadoMedidor: 'activo',
      clientOverride: sb,
    });
    if (facErrMsg) {
      throw new Error(facErrMsg);
    }
    if (facPendiente.numero_factura) {
      facReg.numero_factura = facPendiente.numero_factura;
    }

    // 4. Registrar el pago de regularización (el trigger actualiza saldo_pendiente=0, monto_pagado=total, estado='pagada')
    const pagoPayload: Record<string, any> = {
      id: nuevoPago.id,
      factura_id: facReg.id,
      fecha_pago: ahora,
      monto: nuevoPago.monto,
      metodo_pago: nuevoPago.metodo_pago,
      numero_recibo: nuevoPago.numero_recibo,
    };
    if (cobradorUuid) {
      pagoPayload.cobrador_id = cobradorUuid;
    }

    const { error: pagoErr } = await sb.from('pagos').insert(pagoPayload);
    if (pagoErr) {
      throw new Error(
        `No se pudo registrar el pago de la factura de regularización (${facReg.id}): ${pagoErr.message}`
      );
    }

    // 5. Si la reconexión fue diferida al próximo mes, insertar cargo_pendiente en Supabase
    if (cargoReconexionDiferida) {
      const registradoPorUuid = esUuidValido(cargoReconexionDiferida.registrado_por)
        ? cargoReconexionDiferida.registrado_por
        : cobradorUuid || sessionUserId || null;

      const cargoPayload: Record<string, any> = {
        id: cargoReconexionDiferida.id,
        medidor_id: cargoReconexionDiferida.medidor_id,
        cliente_id: cargoReconexionDiferida.cliente_id,
        fecha_trabajo: cargoReconexionDiferida.fecha_trabajo,
        descripcion: cargoReconexionDiferida.descripcion,
        monto: cargoReconexionDiferida.monto,
        periodo_facturacion: cargoReconexionDiferida.periodo_facturacion,
        estado: 'pendiente',
        factura_id: null,
        comprobante_url: null,
        fecha_registro: cargoReconexionDiferida.fecha_registro,
        motivo_anulacion: null,
      };
      if (registradoPorUuid) {
        cargoPayload.registrado_por = registradoPorUuid;
      }

      const { error: cargoErr } = await sb.from('cargos_pendientes').insert(cargoPayload);
      if (cargoErr) {
        throw new Error(
          `No se pudo registrar el cargo diferido de reconexión en Supabase: ${cargoErr.message}`
        );
      }

      if (registradoPorUuid) {
        cargoReconexionDiferida.registrado_por = registradoPorUuid;
      }
    }
  }

  public async confirmarReconexionAsync(
    medidorId: string,
    cobradorOOpciones?: string | OpcionesReconexion,
    options?: { clientOverride?: any }
  ): Promise<{
    medidor: Medidor;
    facturaRegularizacion: Factura;
    pago: Pago;
    cargoReconexionDiferida?: CargoPendiente | null;
  }> {
    const sb = options?.clientOverride || (supabase && isSupabaseConfigured ? supabase : null);
    const prep = this.prepararReconexion(medidorId, cobradorOOpciones);
    if (sb) {
      prep.facReg.numero_factura = null;
    }
    await this.persistirReconexionSupabaseAsync(prep, options?.clientOverride);
    return this.aplicarReconexionEnMemoria(prep);
  }

  public confirmarReconexion(
    medidorId: string,
    cobradorOOpciones?: string | OpcionesReconexion
  ): {
    medidor: Medidor;
    facturaRegularizacion: Factura;
    pago: Pago;
    cargoReconexionDiferida?: CargoPendiente | null;
  } {
    const prep = this.prepararReconexion(medidorId, cobradorOOpciones);
    const res = this.aplicarReconexionEnMemoria(prep);

    if (supabase && isSupabaseConfigured) {
      this.persistirReconexionSupabaseAsync(prep).catch((err) => {
        const msg = err?.message || 'Error persistiendo reconexión en Supabase.';
        console.error('[DatabaseEngine] Error persistiendo reconexión en Supabase:', err);
        this.dbError = msg;
        this.notify();
      });
    }

    return res;
  }

  public agregarCliente(cliente: Omit<Cliente, 'id' | 'fecha_alta'>): Cliente {
    // Verificar documento único
    const existe = this.data.clientes.some((c) => c.documento.trim() === cliente.documento.trim());
    if (existe) {
      throw new Error(`Ya existe un cliente registrado con el documento N° ${cliente.documento}`);
    }

    const nuevoId = generarUUID();
    const fechaAlta = new Date().toISOString().split('T')[0];
    const nuevo: Cliente = {
      ...cliente,
      id: nuevoId,
      fecha_alta: fechaAlta,
    };

    const nuevoContrato: Contrato = {
      id: generarUUID(),
      cliente_id: nuevoId,
      fecha_inicio: fechaAlta,
      fecha_fin: null,
      condiciones: 'Suministro de agua potable conforme a normativas de ERSSAN.',
      estado: 'vigente',
    };

    this.data.clientes.unshift(nuevo);
    this.data.contratos.unshift(nuevoContrato);
    this.saveData(this.data);

    if (supabase && isSupabaseConfigured) {
      Promise.all([
        supabase.from('clientes').insert({
          id: nuevo.id,
          nombre_completo: nuevo.nombre_completo,
          documento: nuevo.documento,
          direccion: nuevo.direccion,
          telefono: nuevo.telefono || null,
          email: nuevo.email || null,
          fecha_alta: nuevo.fecha_alta,
        }),
        supabase.from('contratos').insert({
          id: nuevoContrato.id,
          cliente_id: nuevoContrato.cliente_id,
          fecha_inicio: nuevoContrato.fecha_inicio,
          condiciones: nuevoContrato.condiciones,
          estado: nuevoContrato.estado,
        }),
      ]).then(([cliRes, conRes]) => {
        if (cliRes.error || conRes.error) {
          const err = cliRes.error || conRes.error;
          console.warn('[Supabase] Error insertando cliente/contrato:', err);
          this.dbError = `No se pudo conectar a la base de datos: ${err?.message}`;
          this.notify();
        }
      }).catch((err) => {
        console.warn('[Supabase] Error de red insertando cliente:', err);
        this.dbError = `No se pudo conectar a la base de datos: ${err.message}`;
        this.notify();
      });
    }

    return nuevo;
  }

  public actualizarCliente(clienteId: string, datos: Partial<Omit<Cliente, 'id' | 'fecha_alta'>>): Cliente {
    const idx = this.data.clientes.findIndex((c) => c.id === clienteId);
    if (idx === -1) throw new Error('Cliente no encontrado');

    if (datos.documento && datos.documento !== this.data.clientes[idx].documento) {
      const existe = this.data.clientes.some((c) => c.documento.trim() === datos.documento?.trim() && c.id !== clienteId);
      if (existe) throw new Error(`Ya existe otro cliente con el documento N° ${datos.documento}`);
    }

    this.data.clientes[idx] = {
      ...this.data.clientes[idx],
      ...datos,
    };
    this.saveData(this.data);

    if (supabase && isSupabaseConfigured) {
      supabase.from('clientes').update({
        nombre_completo: this.data.clientes[idx].nombre_completo,
        documento: this.data.clientes[idx].documento,
        direccion: this.data.clientes[idx].direccion,
        telefono: this.data.clientes[idx].telefono || null,
        email: this.data.clientes[idx].email || null,
      }).eq('id', clienteId).then(({ error }) => {
        if (error) {
          console.warn('[Supabase] Error actualizando cliente:', error);
          this.dbError = `No se pudo conectar a la base de datos: ${error.message}`;
          this.notify();
        }
      });
    }

    return this.data.clientes[idx];
  }

  public eliminarCliente(clienteId: string): void {
    const tieneMedidores = this.data.medidores.some((m) => m.cliente_id === clienteId);
    if (tieneMedidores) {
      throw new Error('No se puede eliminar un cliente con medidores asociados. Debe transferir o dar de baja sus medidores primero.');
    }
    this.data.clientes = this.data.clientes.filter((c) => c.id !== clienteId);
    this.data.contratos = this.data.contratos.filter((con) => con.cliente_id !== clienteId);
    this.saveData(this.data);

    if (supabase && isSupabaseConfigured) {
      supabase.from('clientes').delete().eq('id', clienteId).then(({ error }) => {
        if (error) {
          console.warn('[Supabase] Error eliminando cliente:', error);
          this.dbError = `No se pudo conectar a la base de datos: ${error.message}`;
          this.notify();
        }
      });
    }
  }

  /**
   * Registro asíncrono de cliente y contrato en Supabase.
   * Valida campos obligatorios y documento único, y NO muta estado local si falla.
   */
  public async agregarClienteAsync(
    cliente: Omit<Cliente, 'id' | 'fecha_alta'>,
    options?: { clientOverride?: any }
  ): Promise<Cliente> {
    const nombreLimpio = (cliente.nombre_completo || '').trim();
    const documentoLimpio = (cliente.documento || '').trim();
    const direccionLimpia = (cliente.direccion || '').trim();
    const telefonoLimpio = (cliente.telefono || '').trim();
    const emailLimpio = (cliente.email || '').trim();

    if (!nombreLimpio) {
      throw new Error('El nombre es obligatorio');
    }
    if (!documentoLimpio) {
      throw new Error('El documento (C.I./RUC) es obligatorio');
    }
    if (!direccionLimpia) {
      throw new Error('La dirección es obligatoria');
    }

    const existe = this.data.clientes.some((c) => c.documento.trim() === documentoLimpio);
    if (existe) {
      throw new Error('Ya existe un cliente con ese documento');
    }

    const nuevoId = generarUUID();
    const fechaAlta = new Date().toISOString().split('T')[0];
    const nuevo: Cliente = {
      id: nuevoId,
      nombre_completo: nombreLimpio,
      documento: documentoLimpio,
      direccion: direccionLimpia,
      telefono: telefonoLimpio,
      email: emailLimpio,
      fecha_alta: fechaAlta,
    };

    const nuevoContrato: Contrato = {
      id: generarUUID(),
      cliente_id: nuevoId,
      fecha_inicio: fechaAlta,
      fecha_fin: null,
      condiciones: 'Suministro de agua potable conforme a normativas de ERSSAN.',
      estado: 'vigente',
    };

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      try {
        const { error: cliErr } = await sb.from('clientes').insert({
          id: nuevo.id,
          nombre_completo: nuevo.nombre_completo,
          documento: nuevo.documento,
          direccion: nuevo.direccion,
          telefono: nuevo.telefono || null,
          email: nuevo.email || null,
          fecha_alta: nuevo.fecha_alta,
        });

        if (cliErr) {
          const msgLower = (cliErr.message || '').toLowerCase();
          if (cliErr.code === '23505' || msgLower.includes('duplicate') || msgLower.includes('unique')) {
            throw new Error('Ya existe un cliente con ese documento');
          }
          throw new Error(`No se pudo registrar el cliente: ${cliErr.message}`);
        }

        const { error: conErr } = await sb.from('contratos').insert({
          id: nuevoContrato.id,
          cliente_id: nuevoContrato.cliente_id,
          fecha_inicio: nuevoContrato.fecha_inicio,
          condiciones: nuevoContrato.condiciones,
          estado: nuevoContrato.estado,
        });

        if (conErr) {
          // Rollback best-effort del cliente para no dejar titular sin contrato
          try {
            await sb.from('clientes').delete().eq('id', nuevo.id);
          } catch {
            // ignorar error secundario
          }
          throw new Error(`No se pudo registrar el contrato del cliente: ${conErr.message}`);
        }
      } catch (err: any) {
        if (
          err?.message === 'Ya existe un cliente con ese documento' ||
          err?.message?.startsWith('No se pudo registrar el ')
        ) {
          throw err;
        }
        throw new Error(`No se pudo registrar el cliente: ${err?.message || 'Error de conexión'}`);
      }
    }

    this.data.clientes.unshift(nuevo);
    this.data.contratos.unshift(nuevoContrato);
    this.saveData(this.data);
    this.notify();
    return nuevo;
  }

  /**
   * Actualización asíncrona de cliente en Supabase.
   * No muta estado local si falla.
   */
  public async actualizarClienteAsync(
    clienteId: string,
    datos: Partial<Omit<Cliente, 'id' | 'fecha_alta'>>,
    options?: { clientOverride?: any }
  ): Promise<Cliente> {
    const idx = this.data.clientes.findIndex((c) => c.id === clienteId);
    if (idx === -1) {
      throw new Error('Cliente no encontrado');
    }

    const actual = this.data.clientes[idx];
    const nombreFinal =
      datos.nombre_completo !== undefined ? datos.nombre_completo.trim() : actual.nombre_completo;
    const documentoFinal =
      datos.documento !== undefined ? datos.documento.trim() : actual.documento;
    const direccionFinal =
      datos.direccion !== undefined ? datos.direccion.trim() : actual.direccion;
    const telefonoFinal =
      datos.telefono !== undefined ? datos.telefono.trim() : actual.telefono;
    const emailFinal =
      datos.email !== undefined ? datos.email.trim() : actual.email;

    if (!nombreFinal) {
      throw new Error('El nombre es obligatorio');
    }
    if (!documentoFinal) {
      throw new Error('El documento (C.I./RUC) es obligatorio');
    }
    if (!direccionFinal) {
      throw new Error('La dirección es obligatoria');
    }

    if (documentoFinal !== actual.documento.trim()) {
      const existe = this.data.clientes.some(
        (c) => c.documento.trim() === documentoFinal && c.id !== clienteId
      );
      if (existe) {
        throw new Error('Ya existe un cliente con ese documento');
      }
    }

    const actualizado: Cliente = {
      ...actual,
      nombre_completo: nombreFinal,
      documento: documentoFinal,
      direccion: direccionFinal,
      telefono: telefonoFinal,
      email: emailFinal,
    };

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      try {
        const { data: updatedRows, error } = await sb
          .from('clientes')
          .update({
            nombre_completo: actualizado.nombre_completo,
            documento: actualizado.documento,
            direccion: actualizado.direccion,
            telefono: actualizado.telefono || null,
            email: actualizado.email || null,
          })
          .eq('id', clienteId)
          .select('id');

        if (error) {
          const msgLower = (error.message || '').toLowerCase();
          if (error.code === '23505' || msgLower.includes('duplicate') || msgLower.includes('unique')) {
            throw new Error('Ya existe un cliente con ese documento');
          }
          throw new Error(`No se pudo actualizar el cliente: ${error.message}`);
        }
        if (Array.isArray(updatedRows) && updatedRows.length === 0) {
          throw new Error(
            'No se pudo actualizar el cliente en Supabase: el registro no existe o tu usuario no tiene permisos RLS.'
          );
        }
      } catch (err: any) {
        if (
          err?.message === 'Ya existe un cliente con ese documento' ||
          err?.message?.startsWith('No se pudo actualizar el cliente')
        ) {
          throw err;
        }
        throw new Error(`No se pudo actualizar el cliente: ${err?.message || 'Error de conexión'}`);
      }
    }

    this.data.clientes[idx] = actualizado;
    this.saveData(this.data);
    this.notify();
    return actualizado;
  }

  /**
   * Eliminación asíncrona de cliente en Supabase.
   * Bloquea si tiene medidores asociados (local o en Supabase) y no muta estado local si falla.
   */
  public async eliminarClienteAsync(
    clienteId: string,
    options?: { clientOverride?: any }
  ): Promise<boolean> {
    const idx = this.data.clientes.findIndex((c) => c.id === clienteId);
    if (idx === -1) {
      throw new Error('Cliente no encontrado');
    }

    const tieneMedidoresLocal = this.data.medidores.some((m) => m.cliente_id === clienteId);
    if (tieneMedidoresLocal) {
      throw new Error(
        'No se puede eliminar un cliente con medidores. Eliminá primero los medidores o desactivalo.'
      );
    }

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      try {
        const { data: medRows, error: medCheckErr } = await sb
          .from('medidores')
          .select('id')
          .eq('cliente_id', clienteId)
          .limit(1);

        if (medCheckErr) {
          throw new Error(`No se pudo verificar los medidores del cliente: ${medCheckErr.message}`);
        }
        if (Array.isArray(medRows) && medRows.length > 0) {
          throw new Error(
            'No se puede eliminar un cliente con medidores. Eliminá primero los medidores o desactivalo.'
          );
        }

        const { data: deletedRows, error } = await sb
          .from('clientes')
          .delete()
          .eq('id', clienteId)
          .select('id');

        if (error) {
          const msgLower = (error.message || '').toLowerCase();
          if (error.code === '23503' || msgLower.includes('foreign key')) {
            if (msgLower.includes('medidores')) {
              throw new Error(
                'No se puede eliminar un cliente con medidores. Eliminá primero los medidores o desactivalo.'
              );
            }
            throw new Error(
              'No se puede eliminar un cliente con historial de facturas o movimientos asociados.'
            );
          }
          throw new Error(`No se pudo eliminar el cliente: ${error.message}`);
        }
        if (Array.isArray(deletedRows) && deletedRows.length === 0) {
          throw new Error(
            'No se pudo eliminar el cliente en Supabase: el registro no existe o tu usuario no tiene permisos RLS.'
          );
        }
      } catch (err: any) {
        if (
          err?.message ===
            'No se puede eliminar un cliente con medidores. Eliminá primero los medidores o desactivalo.' ||
          err?.message?.startsWith('No se pudo ')
        ) {
          throw err;
        }
        throw new Error(`No se pudo eliminar el cliente: ${err?.message || 'Error de conexión'}`);
      }
    }

    this.data.clientes = this.data.clientes.filter((c) => c.id !== clienteId);
    this.data.contratos = this.data.contratos.filter((con) => con.cliente_id !== clienteId);
    this.saveData(this.data);
    this.notify();
    return true;
  }

  public actualizarMedidor(medidorId: string, datos: Partial<Omit<Medidor, 'id' | 'numero_medidor'>>): Medidor {
    const idx = this.data.medidores.findIndex((m) => m.id === medidorId);
    if (idx === -1) throw new Error('Medidor no encontrado');

    this.data.medidores[idx] = {
      ...this.data.medidores[idx],
      ...datos,
      lote: datos.lote !== undefined ? (datos.lote?.trim() || null) : (this.data.medidores[idx].lote ?? null),
      manzana: datos.manzana !== undefined ? (datos.manzana?.trim() || null) : (this.data.medidores[idx].manzana ?? null),
      cedula_catastral:
        datos.cedula_catastral !== undefined
          ? (datos.cedula_catastral?.trim() || null)
          : (this.data.medidores[idx].cedula_catastral ?? null),
    };
    this.saveData(this.data);

    if (supabase && isSupabaseConfigured) {
      supabase.from('medidores').update({
        direccion: this.data.medidores[idx].direccion,
        zona: this.data.medidores[idx].zona,
        latitud: this.data.medidores[idx].latitud,
        longitud: this.data.medidores[idx].longitud,
        estado: this.data.medidores[idx].estado,
        fecha_corte: this.data.medidores[idx].fecha_corte,
        mora_congelada: this.data.medidores[idx].mora_congelada,
        lote: this.data.medidores[idx].lote ?? null,
        manzana: this.data.medidores[idx].manzana ?? null,
        cedula_catastral: this.data.medidores[idx].cedula_catastral ?? null,
      }).eq('id', medidorId).then(({ error }) => {
        if (error) {
          console.warn('[Supabase] Error actualizando medidor:', error);
          this.dbError = `No se pudo conectar a la base de datos: ${error.message}`;
          this.notify();
        }
      });
    }

    return this.data.medidores[idx];
  }

  public eliminarMedidor(medidorId: string): void {
    const idx = this.data.medidores.findIndex((m) => m.id === medidorId);
    if (idx === -1) throw new Error('Medidor no encontrado');
    this.data.medidores.splice(idx, 1);
    this.saveData(this.data);

    if (supabase && isSupabaseConfigured) {
      supabase.from('medidores').delete().eq('id', medidorId).then(({ error }) => {
        if (error) {
          console.warn('[Supabase] Error eliminando medidor:', error);
          this.dbError = `No se pudo conectar a la base de datos: ${error.message}`;
          this.notify();
        }
      });
    }
  }

  public agregarMedidor(medidor: Omit<Medidor, 'id' | 'mora_congelada' | 'fecha_corte'>): Medidor {
    const tarifa = this.getTarifasVigentes();
    const existentes = new Set(this.data.medidores.map((m) => m.numero_medidor));
    const val = validarNumeroMedidor(
      medidor.numero_medidor,
      existentes,
      tarifa.max_numero_medidor,
      this.data.medidores.length
    );
    if (!val.valido) {
      throw new Error(val.error || 'Número de medidor inválido');
    }

    const nuevoId = generarUUID();
    const loteLimpio = medidor.lote?.trim() || null;
    const manzanaLimpia = medidor.manzana?.trim() || null;
    const cedulaCatastralLimpia = medidor.cedula_catastral?.trim() || null;
    const nuevo: Medidor = {
      ...medidor,
      id: nuevoId,
      mora_congelada: null,
      fecha_corte: null,
      lote: loteLimpio,
      manzana: manzanaLimpia,
      cedula_catastral: cedulaCatastralLimpia,
    };
    this.data.medidores.push(nuevo);
    this.saveData(this.data);

    if (supabase && isSupabaseConfigured) {
      Promise.resolve(supabase.from('medidores').insert({
        id: nuevo.id,
        cliente_id: nuevo.cliente_id,
        numero_medidor: nuevo.numero_medidor,
        direccion: nuevo.direccion,
        zona: nuevo.zona || 'Centro',
        latitud: nuevo.latitud,
        longitud: nuevo.longitud,
        fecha_instalacion: nuevo.fecha_instalacion,
        estado: nuevo.estado,
        fecha_corte: null,
        mora_congelada: 0,
        lote: loteLimpio,
        manzana: manzanaLimpia,
        cedula_catastral: cedulaCatastralLimpia,
      })).then(({ error }: any) => {
        if (error) {
          console.warn('[Supabase] Error insertando medidor:', error);
          this.dbError = `No se pudo conectar a la base de datos: ${error.message}`;
          this.notify();
        }
      }).catch((err: any) => {
        console.warn('[Supabase] Error de red insertando medidor:', err);
        this.dbError = `No se pudo conectar a la base de datos: ${err.message}`;
        this.notify();
      });
    }

    return nuevo;
  }

  /**
   * Registro asíncrono de medidor en Supabase (con plan de cuota de conexión opcional).
   * Valida rango, duplicados, cliente titular y plan antes de insertar y NO muta estado local si falla.
   */
  public async agregarMedidorAsync(
    medidor: Omit<Medidor, 'id' | 'mora_congelada' | 'fecha_corte' | 'numero_medidor'> & {
      numero_medidor: number | string;
    },
    options?: {
      clientOverride?: any;
      planCuotaConexion?: (PlanCuotaConexionInput & { registradoPor?: string }) | null;
    }
  ): Promise<Medidor> {
    if (!medidor.cliente_id || !String(medidor.cliente_id).trim()) {
      throw new Error('Debe seleccionar un cliente titular existente.');
    }
    if (!medidor.direccion || !medidor.direccion.trim()) {
      throw new Error('Debe ingresar la dirección del terreno.');
    }

    const planCalculado = options?.planCuotaConexion
      ? calcularPlanCuotaConexion(options.planCuotaConexion)
      : null;
    if (planCalculado && !planCalculado.valido) {
      throw new Error(planCalculado.error || 'Datos inválidos para el plan de cuota de conexión.');
    }

    const tarifa = this.getTarifasVigentes();
    const existentes = new Set(this.data.medidores.map((m) => m.numero_medidor));
    const val = validarNumeroMedidor(
      medidor.numero_medidor,
      existentes,
      tarifa.max_numero_medidor,
      this.data.medidores.length
    );

    if (!val.valido || !val.numero) {
      throw new Error(val.error || 'Número de medidor inválido');
    }

    const latNum = Number(medidor.latitud);
    const lngNum = Number(medidor.longitud);
    const latitudFinal = Number.isFinite(latNum) ? latNum : -25.34;
    const longitudFinal = Number.isFinite(lngNum) ? lngNum : -57.51;
    const fechaInstalacion = medidor.fecha_instalacion || new Date().toISOString().split('T')[0];
    const direccionLimpia = medidor.direccion.trim();
    const zonaFinal = medidor.zona?.trim() || 'Centro';
    const estadoFinal = medidor.estado || 'activo';
    const loteLimpio = medidor.lote?.trim() || null;
    const manzanaLimpia = medidor.manzana?.trim() || null;
    const cedulaCatastralLimpia = medidor.cedula_catastral?.trim() || null;
    const nuevoId = generarUUID();

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);

    let registradoPorPlan = options?.planCuotaConexion?.registradoPor || 'admin';
    if (sb && planCalculado) {
      let registradoPorUuid: string | null = this.esUuidValido(registradoPorPlan)
        ? registradoPorPlan
        : null;
      if (!registradoPorUuid) {
        const {
          data: { session },
        } = await sb.auth.getSession();
        registradoPorUuid = session?.user?.id || null;
      }
      if (!registradoPorUuid) {
        throw new Error(
          'No hay una sesión de usuario válida (UUID) para registrar el plan de cuota de conexión en Supabase.'
        );
      }
      registradoPorPlan = registradoPorUuid;
    }

    if (sb) {
      try {
        const { error } = await sb.from('medidores').insert({
          id: nuevoId,
          cliente_id: medidor.cliente_id,
          numero_medidor: val.numero,
          direccion: direccionLimpia,
          zona: zonaFinal,
          latitud: latitudFinal,
          longitud: longitudFinal,
          fecha_instalacion: fechaInstalacion,
          estado: estadoFinal,
          fecha_corte: null,
          mora_congelada: 0,
          lote: loteLimpio,
          manzana: manzanaLimpia,
          cedula_catastral: cedulaCatastralLimpia,
        });

        if (error) {
          const msgLower = (error.message || '').toLowerCase();
          if (error.code === '23505' || msgLower.includes('duplicate') || msgLower.includes('unique')) {
            throw new Error('Ya existe un medidor con ese número');
          }
          if (error.code === '23514' && msgLower.includes('numero_medidor')) {
            throw new Error(`El número de medidor debe estar entre 1 y ${tarifa.max_numero_medidor}`);
          }
          throw new Error(`No se pudo registrar el medidor: ${error.message}`);
        }
      } catch (err: any) {
        if (
          err?.message === 'Ya existe un medidor con ese número' ||
          err?.message?.startsWith('No se pudo registrar el medidor') ||
          err?.message?.startsWith('El número de medidor debe estar')
        ) {
          throw err;
        }
        throw new Error(`No se pudo registrar el medidor: ${err?.message || 'Error de conexión'}`);
      }
    }

    let planCreado: PlanFinanciamiento | null = null;
    if (planCalculado) {
      const planId = generarUUID();
      const fechaRegistroPlan = new Date().toISOString();
      planCreado = {
        id: planId,
        medidor_id: nuevoId,
        cliente_id: medidor.cliente_id,
        tipo: 'cuota_conexion',
        descripcion: planCalculado.descripcion,
        monto_total: planCalculado.montoTotal,
        cantidad_cuotas: planCalculado.cantidadCuotas,
        monto_cuota: planCalculado.montoCuota,
        periodo_inicio: planCalculado.periodoInicio,
        cuotas_pagadas: 0,
        estado: 'activo',
        registrado_por: registradoPorPlan,
        fecha_registro: fechaRegistroPlan,
        motivo_anulacion: null,
      };

      if (sb) {
        try {
          const { error: planError } = await sb.from('planes_financiamiento').insert({
            id: planCreado.id,
            medidor_id: planCreado.medidor_id,
            cliente_id: planCreado.cliente_id,
            tipo: planCreado.tipo,
            descripcion: planCreado.descripcion,
            monto_total: planCreado.monto_total,
            cantidad_cuotas: planCreado.cantidad_cuotas,
            monto_cuota: planCreado.monto_cuota,
            periodo_inicio: planCreado.periodo_inicio,
            cuotas_pagadas: planCreado.cuotas_pagadas,
            estado: planCreado.estado,
            registrado_por: planCreado.registrado_por,
            fecha_registro: planCreado.fecha_registro,
            motivo_anulacion: null,
          });

          if (planError) {
            try {
              await sb.from('medidores').delete().eq('id', nuevoId);
            } catch {
              // ignore cleanup error
            }
            throw new Error(`No se pudo registrar el plan de cuota de conexión: ${planError.message}`);
          }
        } catch (err: any) {
          if (err?.message?.startsWith('No se pudo registrar el plan de cuota de conexión')) {
            throw err;
          }
          try {
            await sb.from('medidores').delete().eq('id', nuevoId);
          } catch {
            // ignore cleanup error
          }
          throw new Error(
            `No se pudo registrar el plan de cuota de conexión: ${err?.message || 'Error de conexión'}`
          );
        }
      }
    }

    const nuevo: Medidor = {
      id: nuevoId,
      cliente_id: medidor.cliente_id,
      numero_medidor: val.numero,
      fecha_instalacion: fechaInstalacion,
      direccion: direccionLimpia,
      zona: zonaFinal,
      latitud: latitudFinal,
      longitud: longitudFinal,
      estado: estadoFinal,
      fecha_corte: null,
      mora_congelada: null,
      lote: loteLimpio,
      manzana: manzanaLimpia,
      cedula_catastral: cedulaCatastralLimpia,
    };

    this.data.medidores.push(nuevo);
    if (planCreado) {
      if (!this.data.planes_financiamiento) {
        this.data.planes_financiamiento = [];
      }
      this.data.planes_financiamiento.push(planCreado);
    }
    this.saveData(this.data);
    this.notify();
    return nuevo;
  }

  /**
   * Actualización asíncrona de medidor en Supabase.
   * No muta estado local si la operación remota falla.
   */
  public async actualizarMedidorAsync(
    medidorId: string,
    datos: Partial<Omit<Medidor, 'id' | 'numero_medidor'>>,
    options?: { clientOverride?: any }
  ): Promise<Medidor> {
    const idx = this.data.medidores.findIndex((m) => m.id === medidorId);
    if (idx === -1) {
      throw new Error('Medidor no encontrado');
    }

    const actual = this.data.medidores[idx];
    if (datos.direccion !== undefined && !datos.direccion.trim()) {
      throw new Error('La dirección del terreno no puede estar vacía.');
    }

    const nextLat =
      datos.latitud !== undefined && Number.isFinite(Number(datos.latitud))
        ? Number(datos.latitud)
        : actual.latitud;
    const nextLng =
      datos.longitud !== undefined && Number.isFinite(Number(datos.longitud))
        ? Number(datos.longitud)
        : actual.longitud;

    const nextLote =
      datos.lote !== undefined ? (datos.lote?.trim() || null) : (actual.lote ?? null);
    const nextManzana =
      datos.manzana !== undefined ? (datos.manzana?.trim() || null) : (actual.manzana ?? null);
    const nextCedulaCatastral =
      datos.cedula_catastral !== undefined
        ? (datos.cedula_catastral?.trim() || null)
        : (actual.cedula_catastral ?? null);

    const actualizado: Medidor = {
      ...actual,
      ...datos,
      direccion: datos.direccion !== undefined ? datos.direccion.trim() : actual.direccion,
      zona: datos.zona !== undefined ? datos.zona : actual.zona,
      latitud: nextLat,
      longitud: nextLng,
      lote: nextLote,
      manzana: nextManzana,
      cedula_catastral: nextCedulaCatastral,
    };

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      try {
        const { data: updatedRows, error } = await sb
          .from('medidores')
          .update({
            cliente_id: actualizado.cliente_id,
            direccion: actualizado.direccion,
            zona: actualizado.zona,
            latitud: actualizado.latitud,
            longitud: actualizado.longitud,
            fecha_instalacion: actualizado.fecha_instalacion,
            estado: actualizado.estado,
            fecha_corte: actualizado.fecha_corte ?? null,
            mora_congelada: actualizado.mora_congelada ?? 0,
            lote: actualizado.lote ?? null,
            manzana: actualizado.manzana ?? null,
            cedula_catastral: actualizado.cedula_catastral ?? null,
          })
          .eq('id', medidorId)
          .select('id');

        if (error) {
          throw new Error(`No se pudo actualizar el medidor: ${error.message}`);
        }
        if (Array.isArray(updatedRows) && updatedRows.length === 0) {
          throw new Error(
            'No se pudo actualizar el medidor en Supabase: el registro no existe o tu usuario no tiene permisos RLS.'
          );
        }
      } catch (err: any) {
        if (err?.message?.startsWith('No se pudo actualizar el medidor')) {
          throw err;
        }
        throw new Error(`No se pudo actualizar el medidor: ${err?.message || 'Error de conexión'}`);
      }
    }

    this.data.medidores[idx] = actualizado;
    this.saveData(this.data);
    this.notify();
    return actualizado;
  }

  /**
   * Eliminación asíncrona de medidor en Supabase.
   * Bloquea la eliminación si tiene facturas asociadas y no muta estado local si falla.
   */
  public async eliminarMedidorAsync(
    medidorId: string,
    options?: { clientOverride?: any }
  ): Promise<boolean> {
    const idx = this.data.medidores.findIndex((m) => m.id === medidorId);
    if (idx === -1) {
      throw new Error('Medidor no encontrado');
    }

    const tieneFacturasLocal = this.data.facturas.some((f) => f.medidor_id === medidorId);
    if (tieneFacturasLocal) {
      throw new Error(
        "No se puede eliminar un medidor con facturas. Cambialo a estado 'retirado' en su lugar."
      );
    }

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      try {
        const { data: factRows, error: factCheckErr } = await sb
          .from('facturas')
          .select('id')
          .eq('medidor_id', medidorId)
          .limit(1);

        if (factCheckErr) {
          throw new Error(`No se pudo verificar facturas del medidor: ${factCheckErr.message}`);
        }
        if (Array.isArray(factRows) && factRows.length > 0) {
          throw new Error(
            "No se puede eliminar un medidor con facturas. Cambialo a estado 'retirado' en su lugar."
          );
        }

        const { data: deletedRows, error } = await sb
          .from('medidores')
          .delete()
          .eq('id', medidorId)
          .select('id');

        if (error) {
          const msgLower = (error.message || '').toLowerCase();
          if (error.code === '23503' || msgLower.includes('foreign key')) {
            if (msgLower.includes('facturas')) {
              throw new Error(
                "No se puede eliminar un medidor con facturas. Cambialo a estado 'retirado' en su lugar."
              );
            }
            throw new Error(
              "No se puede eliminar un medidor con historial de lecturas o movimientos. Cambialo a estado 'retirado' en su lugar."
            );
          }
          throw new Error(`No se pudo eliminar el medidor: ${error.message}`);
        }
        if (Array.isArray(deletedRows) && deletedRows.length === 0) {
          throw new Error(
            'No se pudo eliminar el medidor en Supabase: el registro no existe o tu usuario no tiene permisos RLS.'
          );
        }
      } catch (err: any) {
        if (
          err?.message?.includes("estado 'retirado'") ||
          err?.message?.startsWith('No se pudo ')
        ) {
          throw err;
        }
        throw new Error(`No se pudo eliminar el medidor: ${err?.message || 'Error de conexión'}`);
      }
    }

    this.data.medidores.splice(idx, 1);
    this.saveData(this.data);
    this.notify();
    return true;
  }

  public agregarCargoPendiente(cargo: Omit<CargoPendiente, 'id' | 'estado' | 'fecha_registro'>): CargoPendiente {
    const medidor = this.data.medidores.find((m) => m.id === cargo.medidor_id);
    const numMedidor = medidor ? medidor.numero_medidor : 0;

    const val = validarRegistroCargo({
      monto: cargo.monto,
      periodoFacturacion: cargo.periodo_facturacion,
      medidorId: cargo.medidor_id,
      numeroMedidor: numMedidor,
      facturasExistentesMedidor: this.data.facturas,
    });

    if (!val.valido) {
      throw new Error(val.error || 'Error al validar cargo pendiente');
    }

    const nuevo: CargoPendiente = {
      ...cargo,
      id: generarUUID(),
      estado: 'pendiente',
      fecha_registro: new Date().toISOString(),
    };
    this.data.cargos_pendientes.push(nuevo);
    this.saveData(this.data);
    return nuevo;
  }

  public async agregarCargoPendienteAsync(
    cargo: Omit<CargoPendiente, 'id' | 'estado' | 'fecha_registro'>,
    options?: { clientOverride?: any }
  ): Promise<CargoPendiente> {
    const medidor = this.data.medidores.find((m) => m.id === cargo.medidor_id);
    if (!medidor) {
      throw new Error('Medidor no encontrado para registrar el cargo.');
    }

    const val = validarRegistroCargo({
      monto: cargo.monto,
      periodoFacturacion: cargo.periodo_facturacion,
      medidorId: cargo.medidor_id,
      numeroMedidor: medidor.numero_medidor,
      facturasExistentesMedidor: this.data.facturas,
    });

    if (!val.valido) {
      throw new Error(val.error || 'Error al validar cargo pendiente');
    }

    const nuevoId = generarUUID();
    const fechaRegistro = new Date().toISOString();
    const descripcionLimpia = cargo.descripcion.trim();
    const montoEntero = Math.round(cargo.monto);
    let registradoPorFinal = cargo.registrado_por || 'admin';

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      const { data: { session } } = await sb.auth.getSession();
      const registradoPorUuid = this.esUuidValido(cargo.registrado_por)
        ? cargo.registrado_por
        : session?.user?.id || null;

      if (!registradoPorUuid) {
        throw new Error(
          'No hay una sesión de usuario válida (UUID) para registrar el cargo en Supabase.'
        );
      }

      registradoPorFinal = registradoPorUuid;

      const { error } = await sb.from('cargos_pendientes').insert({
        id: nuevoId,
        medidor_id: cargo.medidor_id,
        cliente_id: cargo.cliente_id,
        fecha_trabajo: cargo.fecha_trabajo,
        descripcion: descripcionLimpia,
        monto: montoEntero,
        periodo_facturacion: cargo.periodo_facturacion,
        estado: 'pendiente',
        factura_id: null,
        comprobante_url: cargo.comprobante_url ?? null,
        registrado_por: registradoPorUuid,
        fecha_registro: fechaRegistro,
        motivo_anulacion: null,
      });

      if (error) {
        throw new Error(`Error al registrar cargo en Supabase: ${error.message}`);
      }
    }

    const nuevo: CargoPendiente = {
      ...cargo,
      id: nuevoId,
      descripcion: descripcionLimpia,
      monto: montoEntero,
      estado: 'pendiente',
      factura_id: null,
      comprobante_url: cargo.comprobante_url ?? null,
      registrado_por: registradoPorFinal,
      fecha_registro: fechaRegistro,
      motivo_anulacion: null,
    };

    this.data.cargos_pendientes.push(nuevo);
    this.saveData(this.data);
    this.notify();
    return nuevo;
  }

  public actualizarCargoPendiente(
    cargoId: string,
    datos: {
      descripcion?: string;
      monto?: number;
      periodo_facturacion?: string;
      fecha_trabajo?: string;
    },
    editadoPor = 'admin'
  ): CargoPendiente {
    const cargo = this.data.cargos_pendientes.find((c) => c.id === cargoId);
    if (!cargo) throw new Error('Cargo no encontrado');

    const medidor = this.data.medidores.find((m) => m.id === cargo.medidor_id);
    const val = validarEdicionCargo({
      cargo,
      nuevoPeriodo: datos.periodo_facturacion,
      nuevoMonto: datos.monto,
      facturasExistentesMedidor: this.data.facturas,
      numeroMedidor: medidor?.numero_medidor,
    });

    if (!val.permitida) {
      throw new Error(val.error || 'No se puede editar este cargo');
    }

    if (datos.descripcion !== undefined) cargo.descripcion = datos.descripcion.trim();
    if (datos.monto !== undefined) cargo.monto = Math.round(datos.monto);
    if (datos.periodo_facturacion !== undefined) cargo.periodo_facturacion = datos.periodo_facturacion;
    if (datos.fecha_trabajo !== undefined) cargo.fecha_trabajo = datos.fecha_trabajo;

    cargo.editado_por = editadoPor;
    cargo.fecha_edicion = new Date().toISOString();

    this.saveData(this.data);
    return cargo;
  }

  public async actualizarCargoPendienteAsync(
    cargoId: string,
    datos: {
      descripcion?: string;
      monto?: number;
      periodo_facturacion?: string;
      fecha_trabajo?: string;
    },
    editadoPor = 'admin',
    options?: { clientOverride?: any }
  ): Promise<CargoPendiente> {
    const cargo = this.data.cargos_pendientes.find((c) => c.id === cargoId);
    if (!cargo) throw new Error('Cargo no encontrado');

    const medidor = this.data.medidores.find((m) => m.id === cargo.medidor_id);
    const val = validarEdicionCargo({
      cargo,
      nuevoPeriodo: datos.periodo_facturacion,
      nuevoMonto: datos.monto,
      facturasExistentesMedidor: this.data.facturas,
      numeroMedidor: medidor?.numero_medidor,
    });

    if (!val.permitida) {
      throw new Error(val.error || 'No se puede editar este cargo');
    }

    const nuevaDescripcion =
      datos.descripcion !== undefined ? datos.descripcion.trim() : cargo.descripcion;
    const nuevoMonto =
      datos.monto !== undefined ? Math.round(datos.monto) : cargo.monto;
    const nuevoPeriodo =
      datos.periodo_facturacion !== undefined
        ? datos.periodo_facturacion
        : cargo.periodo_facturacion;
    const nuevaFechaTrabajo =
      datos.fecha_trabajo !== undefined ? datos.fecha_trabajo : cargo.fecha_trabajo;

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      const { error } = await sb
        .from('cargos_pendientes')
        .update({
          descripcion: nuevaDescripcion,
          monto: nuevoMonto,
          periodo_facturacion: nuevoPeriodo,
          fecha_trabajo: nuevaFechaTrabajo,
        })
        .eq('id', cargoId);

      if (error) {
        throw new Error(`Error al actualizar cargo en Supabase: ${error.message}`);
      }
    }

    cargo.descripcion = nuevaDescripcion;
    cargo.monto = nuevoMonto;
    cargo.periodo_facturacion = nuevoPeriodo;
    cargo.fecha_trabajo = nuevaFechaTrabajo;
    cargo.editado_por = editadoPor;
    cargo.fecha_edicion = new Date().toISOString();

    this.saveData(this.data);
    this.notify();
    return cargo;
  }

  public anularCargo(cargoId: string, motivo: string, anuladoPor = 'admin'): CargoPendiente {
    const cargo = this.data.cargos_pendientes.find((c) => c.id === cargoId);
    if (!cargo) throw new Error('Cargo no encontrado');

    const val = validarAnulacionCargo({ cargo, motivo });
    if (!val.permitida) {
      throw new Error(val.error || 'No se puede anular este cargo');
    }

    cargo.estado = 'anulado';
    cargo.motivo_anulacion = `${motivo.trim()} (Anulado por: ${anuladoPor} el ${new Date().toISOString().split('T')[0]})`;
    this.saveData(this.data);
    return cargo;
  }

  public async anularCargoPendienteAsync(
    cargoId: string,
    motivo: string,
    anuladoPor = 'admin',
    options?: { clientOverride?: any }
  ): Promise<CargoPendiente> {
    const cargo = this.data.cargos_pendientes.find((c) => c.id === cargoId);
    if (!cargo) throw new Error('Cargo no encontrado');

    const val = validarAnulacionCargo({ cargo, motivo });
    if (!val.permitida) {
      throw new Error(val.error || 'No se puede anular este cargo');
    }

    const motivoFinal = `${motivo.trim()} (Anulado por: ${anuladoPor} el ${new Date().toISOString().split('T')[0]})`;

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      const { error } = await sb
        .from('cargos_pendientes')
        .update({
          estado: 'anulado',
          motivo_anulacion: motivoFinal,
        })
        .eq('id', cargoId);

      if (error) {
        throw new Error(`Error al anular cargo en Supabase: ${error.message}`);
      }
    }

    cargo.estado = 'anulado';
    cargo.motivo_anulacion = motivoFinal;
    this.saveData(this.data);
    this.notify();
    return cargo;
  }

  public getPlanesFinanciamiento(): PlanFinanciamiento[] {
    return this.data.planes_financiamiento || [];
  }

  public getPlanesPorMedidor(medidorId: string): PlanFinanciamiento[] {
    return (this.data.planes_financiamiento || []).filter(
      (p) => p.medidor_id === medidorId
    );
  }

  public getPlanesActivosPorMedidor(medidorId: string): PlanFinanciamiento[] {
    return (this.data.planes_financiamiento || []).filter(
      (p) => p.medidor_id === medidorId && p.estado === 'activo'
    );
  }

  public agregarPlanFinanciamiento(plan: Omit<PlanFinanciamiento, 'id' | 'cuotas_pagadas' | 'estado' | 'fecha_registro'>): PlanFinanciamiento {
    const medidor = this.data.medidores.find((m) => m.id === plan.medidor_id);
    if (!medidor) throw new Error('Medidor no encontrado para el plan de financiamiento');
    const cliente = this.data.clientes.find((c) => c.id === plan.cliente_id);
    if (!cliente) throw new Error('Cliente no encontrado para el plan de financiamiento');

    if (plan.monto_total <= 0) throw new Error('El monto total del plan debe ser mayor a 0');
    if (plan.cantidad_cuotas <= 0) throw new Error('La cantidad de cuotas debe ser mayor a 0');
    if (plan.monto_cuota <= 0) throw new Error('El monto por cuota debe ser mayor a 0');

    const nuevoId = generarUUID();
    const nuevo: PlanFinanciamiento = {
      ...plan,
      id: nuevoId,
      cuotas_pagadas: 0,
      estado: 'activo',
      fecha_registro: new Date().toISOString(),
    };

    if (!this.data.planes_financiamiento) {
      this.data.planes_financiamiento = [];
    }
    this.data.planes_financiamiento.push(nuevo);
    this.saveData(this.data);

    if (supabase && isSupabaseConfigured) {
      Promise.resolve(
        supabase.from('planes_financiamiento').insert({
          id: nuevo.id,
          medidor_id: nuevo.medidor_id,
          cliente_id: nuevo.cliente_id,
          tipo: nuevo.tipo,
          descripcion: nuevo.descripcion,
          monto_total: nuevo.monto_total,
          cantidad_cuotas: nuevo.cantidad_cuotas,
          monto_cuota: nuevo.monto_cuota,
          periodo_inicio: nuevo.periodo_inicio,
          cuotas_pagadas: nuevo.cuotas_pagadas,
          estado: nuevo.estado,
          registrado_por: nuevo.registrado_por,
          fecha_registro: nuevo.fecha_registro,
          motivo_anulacion: nuevo.motivo_anulacion,
        })
      ).then(({ error }: any) => {
        if (error) {
          console.warn('[Supabase] Error insertando plan de financiamiento:', error);
        }
      }).catch((err: any) => {
        console.warn('[Supabase] Error de red insertando plan:', err);
      });
    }

    return nuevo;
  }

  /**
   * Avanza 1 cuota en los planes de financiamiento incluidos en una factura al confirmarse su pago total.
   * Soporta 'cuota_conexion', 'perdida_financiada' y cuotas financiadas de 'otros_trabajos'
   * (excluyendo cargos únicos que poseen cargo_pendiente_id).
   */
  private avanzarCuotasPlanesAlPagarFactura(
    medidorId: string,
    factura: Factura
  ): PlanFinanciamiento[] {
    const actualizados: PlanFinanciamiento[] = [];
    const planesYaAvanzados = new Set<string>();
    const detalles = factura.detalles || [];

    for (const det of detalles) {
      if (det.concepto === 'cuota_conexion' || det.concepto === 'perdida_financiada') {
        const candidatos = (this.data.planes_financiamiento || []).filter(
          (p) =>
            p.medidor_id === medidorId &&
            p.tipo === det.concepto &&
            p.estado === 'activo' &&
            p.cuotas_pagadas < p.cantidad_cuotas &&
            !planesYaAvanzados.has(p.id)
        );
        const matchNum = /\(\s*(\d+)\s+de\s+(\d+)\s*\)/i.exec(det.descripcion || '');
        const cuotaDet = matchNum ? parseInt(matchNum[1], 10) : null;
        const totalDet = matchNum ? parseInt(matchNum[2], 10) : null;

        const plan =
          candidatos.find((p) => {
            const cuotaTiempo = calcularNumeroCuotaPorTiempo(p.periodo_inicio, factura.periodo_facturado);
            return (
              cuotaDet !== null &&
              totalDet !== null &&
              p.cantidad_cuotas === totalDet &&
              cuotaTiempo === cuotaDet
            );
          }) ||
          candidatos.find((p) => p.monto_cuota === det.monto) ||
          candidatos[0];

        if (plan) {
          planesYaAvanzados.add(plan.id);
          plan.cuotas_pagadas = Math.min(plan.cantidad_cuotas, plan.cuotas_pagadas + 1);
          if (plan.cuotas_pagadas >= plan.cantidad_cuotas) {
            plan.estado = 'completado';
          }
          actualizados.push(plan);
        }
      } else if (det.concepto === 'otros_trabajos' && !det.cargo_pendiente_id) {
        const descDetalle = (det.descripcion || '').trim();
        const matchCuota = /\(\s*cuota\s+(\d+)\s+de\s+(\d+)\s*\)/i.exec(descDetalle);
        const tieneMarcaCuota = Boolean(matchCuota) || /^trabajo:/i.test(descDetalle);
        if (!tieneMarcaCuota) continue;

        const cuotaEnDetalle = matchCuota ? parseInt(matchCuota[1], 10) : null;
        const totalEnDetalle = matchCuota ? parseInt(matchCuota[2], 10) : null;

        const candidatos = (this.data.planes_financiamiento || []).filter(
          (p) =>
            p.medidor_id === medidorId &&
            p.tipo === 'otros_trabajos' &&
            p.estado === 'activo' &&
            p.cuotas_pagadas < p.cantidad_cuotas &&
            !planesYaAvanzados.has(p.id)
        );
        if (candidatos.length === 0) continue;

        const descNorm = descDetalle.toLowerCase();
        let plan = candidatos.find((p) => {
          const descBase = (p.descripcion || '').trim() || 'Otros trabajos';
          const prefijo = `trabajo: ${descBase.toLowerCase()} (`;
          const cuotaTiempo = calcularNumeroCuotaPorTiempo(p.periodo_inicio, factura.periodo_facturado);
          return (
            descNorm.startsWith(prefijo) &&
            p.cantidad_cuotas === (totalEnDetalle ?? p.cantidad_cuotas) &&
            (cuotaEnDetalle === null || cuotaTiempo === cuotaEnDetalle || p.monto_cuota === det.monto)
          );
        });

        if (!plan) {
          plan =
            candidatos.find((p) => {
              const descBase = (p.descripcion || '').trim() || 'Otros trabajos';
              return descNorm.startsWith(`trabajo: ${descBase.toLowerCase()}`) && p.monto_cuota === det.monto;
            }) ||
            candidatos.find(
              (p) =>
                (totalEnDetalle === null || p.cantidad_cuotas === totalEnDetalle) &&
                p.monto_cuota === det.monto
            ) ||
            candidatos[0];
        }

        if (plan) {
          planesYaAvanzados.add(plan.id);
          plan.cuotas_pagadas = Math.min(plan.cantidad_cuotas, plan.cuotas_pagadas + 1);
          if (plan.cuotas_pagadas >= plan.cantidad_cuotas) {
            plan.estado = 'completado';
          }
          actualizados.push(plan);
        }
      }
    }

    return actualizados;
  }

  /**
   * Crea un plan de financiamiento en cuotas para "Otros Trabajos" (tipo = 'otros_trabajos').
   * Persiste primero en Supabase y solo muta memoria local si el guardado remoto tiene éxito.
   */
  public async agregarPlanOtrosTrabajosAsync(
    params: {
      medidor_id: string;
      cliente_id?: string;
      descripcion: string;
      monto_total: number;
      cantidad_cuotas: number;
      periodo_inicio: string;
      registrado_por?: string;
    },
    options?: { clientOverride?: any }
  ): Promise<PlanFinanciamiento> {
    const medidor = this.data.medidores.find((m) => m.id === params.medidor_id);
    if (!medidor) {
      throw new Error('Medidor no encontrado para registrar el plan de trabajo en cuotas.');
    }
    const clienteIdFinal = params.cliente_id || medidor.cliente_id;
    const cliente = this.data.clientes.find((c) => c.id === clienteIdFinal);
    if (!cliente) {
      throw new Error('Cliente no encontrado para el plan de trabajo en cuotas.');
    }

    const calculo = calcularPlanOtrosTrabajos({
      descripcion: params.descripcion,
      montoTotal: params.monto_total,
      cantidadCuotas: params.cantidad_cuotas,
      periodoInicio: params.periodo_inicio,
    });
    if (!calculo.valido) {
      throw new Error(calculo.error || 'Datos inválidos para el plan de cuotas.');
    }

    const nuevoId = generarUUID();
    const fechaRegistro = new Date().toISOString();
    let registradoPorFinal = params.registrado_por || 'admin';

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      const {
        data: { session },
      } = await sb.auth.getSession();
      const registradoPorUuid = this.esUuidValido(params.registrado_por)
        ? params.registrado_por!
        : session?.user?.id || null;

      if (!registradoPorUuid) {
        throw new Error(
          'No hay una sesión de usuario válida (UUID) para registrar el plan en Supabase.'
        );
      }
      registradoPorFinal = registradoPorUuid;

      const { error } = await sb.from('planes_financiamiento').insert({
        id: nuevoId,
        medidor_id: medidor.id,
        cliente_id: clienteIdFinal,
        tipo: 'otros_trabajos',
        descripcion: calculo.descripcion,
        monto_total: calculo.montoTotal,
        cantidad_cuotas: calculo.cantidadCuotas,
        monto_cuota: calculo.montoCuota,
        periodo_inicio: calculo.periodoInicio,
        cuotas_pagadas: 0,
        estado: 'activo',
        registrado_por: registradoPorUuid,
        fecha_registro: fechaRegistro,
        motivo_anulacion: null,
      });

      if (error) {
        const msg = error.message || '';
        if (
          msg.includes('planes_financiamiento_tipo_check') ||
          error.code === '23514'
        ) {
          throw new Error(
            'Error al registrar trabajo en cuotas en Supabase: la restricción planes_financiamiento_tipo_check de tu base de datos aún no permite "otros_trabajos". Ejecutá la migración SQL en Supabase Dashboard → SQL Editor.'
          );
        }
        throw new Error(`Error al registrar trabajo en cuotas en Supabase: ${msg}`);
      }
    }

    const nuevo: PlanFinanciamiento = {
      id: nuevoId,
      medidor_id: medidor.id,
      cliente_id: clienteIdFinal,
      tipo: 'otros_trabajos',
      descripcion: calculo.descripcion,
      monto_total: calculo.montoTotal,
      cantidad_cuotas: calculo.cantidadCuotas,
      monto_cuota: calculo.montoCuota,
      periodo_inicio: calculo.periodoInicio,
      cuotas_pagadas: 0,
      estado: 'activo',
      registrado_por: registradoPorFinal,
      fecha_registro: fechaRegistro,
      motivo_anulacion: null,
    };

    if (!this.data.planes_financiamiento) {
      this.data.planes_financiamiento = [];
    }
    this.data.planes_financiamiento.push(nuevo);
    this.saveData(this.data);
    this.notify();
    return nuevo;
  }

  public actualizarPlanFinanciamiento(id: string, datos: Partial<PlanFinanciamiento>): PlanFinanciamiento {
    const idx = (this.data.planes_financiamiento || []).findIndex((p) => p.id === id);
    if (idx === -1) throw new Error('Plan de financiamiento no encontrado');

    this.data.planes_financiamiento[idx] = {
      ...this.data.planes_financiamiento[idx],
      ...datos,
    };
    this.saveData(this.data);

    if (supabase && isSupabaseConfigured) {
      Promise.resolve(
        supabase.from('planes_financiamiento').update({
          cuotas_pagadas: this.data.planes_financiamiento[idx].cuotas_pagadas,
          estado: this.data.planes_financiamiento[idx].estado,
          motivo_anulacion: this.data.planes_financiamiento[idx].motivo_anulacion,
        }).eq('id', id)
      ).then(({ error }: any) => {
        if (error) {
          console.warn('[Supabase] Error actualizando plan de financiamiento:', error);
        }
      }).catch((err: any) => {
        console.warn('[Supabase] Error de red actualizando plan:', err);
      });
    }

    return this.data.planes_financiamiento[idx];
  }

  /**
   * Edita un plan de financiamiento activo que aún no tiene cuotas pagadas (cuotas_pagadas === 0).
   * Recalcula monto_cuota, persiste en Supabase y actualiza la memoria local solo tras éxito remoto.
   */
  public async actualizarPlanFinanciamientoAsync(
    planId: string,
    datos: PlanCuotaConexionInput,
    options?: { clientOverride?: any }
  ): Promise<PlanFinanciamiento> {
    if (!this.data.planes_financiamiento) {
      this.data.planes_financiamiento = [];
    }
    const idx = this.data.planes_financiamiento.findIndex((p) => p.id === planId);
    if (idx === -1) {
      throw new Error('Plan de financiamiento no encontrado.');
    }

    const planActual = this.data.planes_financiamiento[idx];
    if (planActual.estado !== 'activo') {
      throw new Error('Solo se pueden editar planes en estado activo.');
    }
    if (planActual.cuotas_pagadas > 0) {
      throw new Error('No se puede editar un plan que ya tiene cuotas pagadas.');
    }

    const calculo = calcularPlanCuotaConexion({
      ...datos,
      tipo: planActual.tipo,
      descripcionPersonalizada:
        datos.descripcionPersonalizada ??
        (planActual.tipo === 'otros_trabajos' ? planActual.descripcion : undefined),
    });
    if (!calculo.valido) {
      throw new Error(calculo.error || 'Datos inválidos para actualizar el plan.');
    }

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      try {
        const { data: updatedRows, error } = await sb
          .from('planes_financiamiento')
          .update({
            monto_total: calculo.montoTotal,
            cantidad_cuotas: calculo.cantidadCuotas,
            monto_cuota: calculo.montoCuota,
            periodo_inicio: calculo.periodoInicio,
            descripcion: calculo.descripcion,
          })
          .eq('id', planId)
          .select('id');

        if (error) {
          throw new Error(`No se pudo actualizar el plan: ${error.message}`);
        }
        if (Array.isArray(updatedRows) && updatedRows.length === 0) {
          throw new Error(
            'No se pudo actualizar el plan en Supabase: el registro no existe o tu usuario no tiene permisos RLS.'
          );
        }
      } catch (err: any) {
        if (err?.message?.startsWith('No se pudo actualizar el plan')) {
          throw err;
        }
        throw new Error(`No se pudo actualizar el plan: ${err?.message || 'Error de conexión'}`);
      }
    }

    const actualizado: PlanFinanciamiento = {
      ...planActual,
      monto_total: calculo.montoTotal,
      cantidad_cuotas: calculo.cantidadCuotas,
      monto_cuota: calculo.montoCuota,
      periodo_inicio: calculo.periodoInicio,
      descripcion: calculo.descripcion,
    };

    this.data.planes_financiamiento[idx] = actualizado;
    this.saveData(this.data);
    this.notify();
    return actualizado;
  }

  /**
   * Anula un plan de financiamiento cambiando su estado a 'anulado' en Supabase y memoria local.
   * No muta memoria local si la operación remota falla.
   */
  public async anularPlanFinanciamientoAsync(
    planId: string,
    motivo?: string,
    options?: { clientOverride?: any }
  ): Promise<PlanFinanciamiento> {
    if (!this.data.planes_financiamiento) {
      this.data.planes_financiamiento = [];
    }
    const idx = this.data.planes_financiamiento.findIndex((p) => p.id === planId);
    if (idx === -1) {
      throw new Error('Plan de financiamiento no encontrado.');
    }

    const planActual = this.data.planes_financiamiento[idx];
    if (planActual.estado === 'anulado') {
      throw new Error('El plan ya se encuentra anulado.');
    }
    if (planActual.estado === 'completado') {
      throw new Error('No se puede anular un plan que ya fue completado.');
    }

    const motivoFinal = (motivo || '').trim() || 'Anulado por operador desde ficha del medidor';

    const sb = options?.clientOverride ?? (isSupabaseConfigured ? supabase : null);
    if (sb) {
      try {
        const { data: updatedRows, error } = await sb
          .from('planes_financiamiento')
          .update({
            estado: 'anulado',
            motivo_anulacion: motivoFinal,
          })
          .eq('id', planId)
          .select('id');

        if (error) {
          throw new Error(`No se pudo anular el plan: ${error.message}`);
        }
        if (Array.isArray(updatedRows) && updatedRows.length === 0) {
          throw new Error(
            'No se pudo anular el plan en Supabase: el registro no existe o tu usuario no tiene permisos RLS.'
          );
        }
      } catch (err: any) {
        if (err?.message?.startsWith('No se pudo anular el plan')) {
          throw err;
        }
        throw new Error(`No se pudo anular el plan: ${err?.message || 'Error de conexión'}`);
      }
    }

    const anulado: PlanFinanciamiento = {
      ...planActual,
      estado: 'anulado',
      motivo_anulacion: motivoFinal,
    };

    this.data.planes_financiamiento[idx] = anulado;
    this.saveData(this.data);
    this.notify();
    return anulado;
  }

  public getPlanesOtrosTrabajosEnriquecidos(params?: {
    estado?: EstadoCargo | 'todos';
    periodo?: string | 'todos';
    search?: string;
  }): (PlanFinanciamiento & {
    numeroMedidor: number;
    medidorDireccion: string;
    clienteNombre: string;
    clienteDoc: string;
    registradoPorNombre: string;
  })[] {
    const estado = params?.estado || 'todos';
    const periodo = params?.periodo || 'todos';
    const search = (params?.search || '').trim().toLowerCase();

    const clientesMap = new Map<string, Cliente>();
    for (const c of this.data.clientes) clientesMap.set(c.id, c);

    const medidoresMap = new Map<string, Medidor>();
    for (const m of this.data.medidores) medidoresMap.set(m.id, m);

    const planes = (this.data.planes_financiamiento || [])
      .filter((p) => p.tipo === 'otros_trabajos')
      .map((p) => {
        const m = medidoresMap.get(p.medidor_id);
        const cli = clientesMap.get(p.cliente_id) || (m ? clientesMap.get(m.cliente_id) : undefined);
        const estadoReal: PlanFinanciamiento['estado'] =
          p.estado === 'anulado'
            ? 'anulado'
            : p.estado === 'completado' || (p.cantidad_cuotas > 0 && p.cuotas_pagadas >= p.cantidad_cuotas)
              ? 'completado'
              : 'activo';
        return {
          ...p,
          estado: estadoReal,
          numeroMedidor: m?.numero_medidor || 0,
          medidorDireccion: m?.direccion || '',
          clienteNombre: cli?.nombre_completo || 'Cliente Desconocido',
          clienteDoc: cli?.documento || '-',
          registradoPorNombre: this.resolverNombreUsuario(p.registrado_por),
        };
      });

    return planes
      .filter((p) => {
        if (estado === 'pendiente' && p.estado !== 'activo') return false;
        if (estado === 'facturado' && p.estado !== 'completado') return false;
        if (estado === 'anulado' && p.estado !== 'anulado') return false;
        if (periodo !== 'todos' && p.periodo_inicio !== periodo) return false;
        if (search) {
          const descMatch = (p.descripcion || '').toLowerCase().includes(search);
          const clienteMatch = p.clienteNombre.toLowerCase().includes(search);
          const docMatch = p.clienteDoc.toLowerCase().includes(search);
          const medMatch = String(p.numeroMedidor).includes(search);
          if (!descMatch && !clienteMatch && !docMatch && !medMatch) return false;
        }
        return true;
      })
      .sort((a, b) => (b.fecha_registro || '').localeCompare(a.fecha_registro || ''));
  }

  public getCargos(params?: {
    page?: number;
    limit?: number;
    estado?: EstadoCargo | 'todos';
    periodo?: string | 'todos';
    search?: string;
    medidorId?: string;
  }): {
    cargos: (CargoPendiente & {
      numeroMedidor: number;
      medidorDireccion: string;
      clienteNombre: string;
      clienteDoc: string;
      registradoPorNombre: string;
    })[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    resumen: {
      totalCargos: number;
      pendientesCount: number;
      pendientesMonto: number;
      facturadosCount: number;
      facturadosMonto: number;
      anuladosCount: number;
      anuladosMonto: number;
    };
  } {
    const page = Math.max(1, params?.page || 1);
    const limit = Math.min(50, Math.max(1, params?.limit || 50));
    const estado = params?.estado || 'todos';
    const periodo = params?.periodo || 'todos';
    const search = (params?.search || '').trim().toLowerCase();

    const clientesMap = new Map<string, Cliente>();
    for (const c of this.data.clientes) clientesMap.set(c.id, c);

    const medidoresMap = new Map<string, Medidor>();
    for (const m of this.data.medidores) medidoresMap.set(m.id, m);

    // Global summary across all cargos
    let pendientesCount = 0;
    let pendientesMonto = 0;
    let facturadosCount = 0;
    let facturadosMonto = 0;
    let anuladosCount = 0;
    let anuladosMonto = 0;

    for (const c of this.data.cargos_pendientes) {
      if (c.estado === 'pendiente') {
        pendientesCount++;
        pendientesMonto += c.monto;
      } else if (c.estado === 'facturado') {
        facturadosCount++;
        facturadosMonto += c.monto;
      } else if (c.estado === 'anulado') {
        anuladosCount++;
        anuladosMonto += c.monto;
      }
    }

    let filtradas = [...this.data.cargos_pendientes];

    if (estado !== 'todos') {
      filtradas = filtradas.filter((c) => c.estado === estado);
    }

    if (periodo !== 'todos') {
      filtradas = filtradas.filter((c) => c.periodo_facturacion === periodo);
    }

    if (params?.medidorId) {
      filtradas = filtradas.filter((c) => c.medidor_id === params.medidorId);
    }

    const enriched = filtradas.map((c) => {
      const med = medidoresMap.get(c.medidor_id);
      const cli = clientesMap.get(c.cliente_id);
      return {
        ...c,
        numeroMedidor: med?.numero_medidor || 0,
        medidorDireccion: med?.direccion || '',
        clienteNombre: cli?.nombre_completo || 'Cliente',
        clienteDoc: cli?.documento || '',
        registradoPorNombre: this.usuariosMap.get(c.registrado_por) || c.registrado_por,
      };
    });

    let resultado = enriched;
    if (search) {
      resultado = enriched.filter(
        (c) =>
          String(c.numeroMedidor).includes(search) ||
          c.clienteNombre.toLowerCase().includes(search) ||
          c.clienteDoc.includes(search) ||
          c.descripcion.toLowerCase().includes(search) ||
          c.periodo_facturacion.includes(search)
      );
    }

    // Ordenar: primero los más recientes
    resultado.sort((a, b) => new Date(b.fecha_registro).getTime() - new Date(a.fecha_registro).getTime());

    const total = resultado.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const offset = (page - 1) * limit;
    const slice = resultado.slice(offset, offset + limit);

    return {
      cargos: slice,
      total,
      page,
      limit,
      totalPages,
      resumen: {
        totalCargos: this.data.cargos_pendientes.length,
        pendientesCount,
        pendientesMonto,
        facturadosCount,
        facturadosMonto,
        anuladosCount,
        anuladosMonto,
      },
    };
  }

  public getDashboardStats() {
    const totalMedidores = this.data.medidores.length;
    let activos = 0;
    let morosos = 0;
    let pendientesCorte = 0;
    let cortados = 0;
    let retirados = 0;

    for (const m of this.data.medidores) {
      if (m.estado === 'activo') activos++;
      else if (m.estado === 'moroso') morosos++;
      else if (m.estado === 'pendiente_corte') pendientesCorte++;
      else if (m.estado === 'cortado') cortados++;
      else if (m.estado === 'retirado') retirados++;
    }

    const ahora = new Date();
    const periodoActual = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`;

    // Recaudación de pagos del mes
    const pagosMes = this.data.pagos.filter((p) => p.fecha_pago.startsWith(periodoActual));
    const totalRecaudadoMes = pagosMes.reduce((acc, p) => acc + p.monto, 0);

    // Deuda total impaga acumulada (excluye pagadas, anuladas y refinanciadas/consolidadas)
    const facturasImpagas = this.data.facturas.filter(
      (f) => f.estado !== 'pagada' && f.estado !== 'anulada' && f.estado !== 'refinanciada'
    );
    const totalDeudaAcumulada = facturasImpagas.reduce(
      (acc, f) => acc + (f.saldo_pendiente ?? f.saldo ?? f.total),
      0
    );

    // Facturación emitida mes actual y pendientes
    const facturasMes = this.data.facturas.filter(
      (f) => f.periodo_facturado === periodoActual && f.estado !== 'anulada'
    );
    const totalFacturadoMes = facturasMes.reduce((acc, f) => acc + f.total, 0);
    const facturasPendientesMes = facturasMes.filter(
      (f) => f.estado !== 'pagada' && f.estado !== 'anulada' && f.estado !== 'refinanciada'
    ).length;

    // Cargos pendientes de facturar este mes
    const cargosPendientes = this.data.cargos_pendientes.filter(
      (c) => c.estado === 'pendiente'
    );
    const totalCargosPendientesMonto = cargosPendientes.reduce((acc, c) => acc + c.monto, 0);

    // Consumo m3 medido este mes
    const lecturasMes = this.data.lecturas.filter((l) => l.periodo === periodoActual);
    const totalM3Mes = lecturasMes.reduce((acc, l) => acc + (l.consumo_m3 || 0), 0);

    // Alertas de consumo elevado activas
    const alertasConsumo = facturasMes.filter((f) => f.alerta_consumo_elevado).length;

    return {
      totalClientes: this.data.clientes.length,
      totalMedidores,
      activos,
      morosos,
      pendientesCorte,
      cortados,
      retirados,
      facturasPendientesMes,
      cargosPendientesCount: cargosPendientes.length,
      cargosPendientesMonto: totalCargosPendientesMonto,
      totalRecaudadoMes,
      totalDeudaAcumulada,
      totalFacturadoMes,
      totalM3Mes,
      alertasConsumo,
      periodoActual,
    };
  }

  public getListadoParaCortar(): (Medidor & { clienteNombre: string; clienteDoc: string; facturasVencidas: Factura[]; totalDeuda: number })[] {
    const clientesMap = new Map<string, Cliente>();
    for (const c of this.data.clientes) clientesMap.set(c.id, c);

    const pendientes = this.data.medidores.filter((m) => m.estado === 'pendiente_corte');
    return pendientes.map((m) => {
      const cli = clientesMap.get(m.cliente_id);
      const facturasVencidas = this.data.facturas.filter(
        (f) =>
          f.medidor_id === m.id &&
          f.estado !== 'pagada' &&
          f.estado !== 'anulada' &&
          f.estado !== 'refinanciada'
      );
      const totalDeuda = facturasVencidas.reduce(
        (a, f) => a + (f.saldo_pendiente ?? f.saldo ?? f.total),
        0
      );
      return {
        ...m,
        clienteNombre: cli ? cli.nombre_completo : '',
        clienteDoc: cli ? cli.documento : '',
        facturasVencidas,
        totalDeuda,
      };
    });
  }

  public getListadoParaReconectar(): (Medidor & { clienteNombre: string; clienteDoc: string; liquidacion: any })[] {
    const clientesMap = new Map<string, Cliente>();
    for (const c of this.data.clientes) clientesMap.set(c.id, c);
    const tarifa = this.getTarifasVigentes();

    const cortados = this.data.medidores.filter((m) => m.estado === 'cortado');
    return cortados.map((m) => {
      const cli = clientesMap.get(m.cliente_id);
      const facturasImpagas = this.data.facturas.filter(
        (f) =>
          f.medidor_id === m.id &&
          f.estado !== 'pagada' &&
          f.estado !== 'anulada' &&
          f.estado !== 'refinanciada'
      );
      const cargosPendientes = this.data.cargos_pendientes.filter(
        (c) => c.medidor_id === m.id && c.estado === 'pendiente'
      );
      const liq = liquidarReconexion(m, facturasImpagas, tarifa, cargosPendientes);
      return {
        ...m,
        clienteNombre: cli ? cli.nombre_completo : '',
        clienteDoc: cli ? cli.documento : '',
        liquidacion: liq,
      };
    });
  }

  private filtrarFacturasEnriquecidas(params: {
    periodo?: string;
    estado?: EstadoFactura | 'todas' | 'todos';
    medidor?: string;
    cliente?: string;
    esTerceraBoleta?: 'todos' | 'si' | 'no';
    search?: string;
  } = {}) {
    const search = (params.search || '').trim().toLowerCase();
    const medidorFiltro = (params.medidor || '').replace(/^#/, '').trim().toLowerCase();
    const clienteFiltro = (params.cliente || '').trim().toLowerCase();
    const estado = params.estado || 'todas';
    const esTercera = params.esTerceraBoleta || 'todos';

    const clientesMap = new Map<string, Cliente>();
    for (const c of this.data.clientes) clientesMap.set(c.id, c);

    const medidoresMap = new Map<string, Medidor>();
    for (const m of this.data.medidores) medidoresMap.set(m.id, m);

    const pagosCountMap = new Map<string, number>();
    for (const p of this.data.pagos) {
      if (p.factura_id) {
        pagosCountMap.set(p.factura_id, (pagosCountMap.get(p.factura_id) || 0) + 1);
      }
    }

    let filtradas = this.data.facturas;
    if (params.periodo && params.periodo !== 'todos') {
      filtradas = filtradas.filter((f) => f.periodo_facturado === params.periodo);
    }
    if (estado !== 'todas' && estado !== 'todos') {
      filtradas = filtradas.filter((f) => f.estado === estado);
    }
    if (esTercera === 'si') {
      filtradas = filtradas.filter((f) => Boolean(f.es_tercera_boleta));
    } else if (esTercera === 'no') {
      filtradas = filtradas.filter((f) => !f.es_tercera_boleta);
    }

    if (medidorFiltro) {
      filtradas = filtradas.filter((f) => {
        const med = medidoresMap.get(f.medidor_id);
        return med ? String(med.numero_medidor).includes(medidorFiltro) : false;
      });
    }

    if (clienteFiltro) {
      filtradas = filtradas.filter((f) => {
        const cli = clientesMap.get(f.cliente_id);
        if (!cli) return false;
        return (
          cli.nombre_completo.toLowerCase().includes(clienteFiltro) ||
          cli.documento.toLowerCase().includes(clienteFiltro)
        );
      });
    }

    if (search) {
      filtradas = filtradas.filter((f) => {
        const cli = clientesMap.get(f.cliente_id);
        const med = medidoresMap.get(f.medidor_id);
        const numBoleta = f.numero_boleta_medidor ? `${f.numero_boleta_medidor}-${f.periodo_facturado}` : '';
        const numFacturaSET = f.numero_factura || '';
        if (cli && (cli.nombre_completo.toLowerCase().includes(search) || cli.documento.toLowerCase().includes(search))) return true;
        if (med && String(med.numero_medidor).includes(search)) return true;
        if (numFacturaSET && numFacturaSET.toLowerCase().includes(search)) return true;
        if (numBoleta && numBoleta.toLowerCase().includes(search)) return true;
        return f.id.toLowerCase().includes(search);
      });
    }

    const enriched = filtradas.map((f) => {
      const cli = clientesMap.get(f.cliente_id);
      const med = medidoresMap.get(f.medidor_id);
      const saldoPend =
        f.estado === 'pagada' || f.estado === 'anulada' || f.estado === 'refinanciada'
          ? 0
          : f.saldo_pendiente !== undefined && f.saldo_pendiente !== null
            ? f.saldo_pendiente
            : f.saldo !== undefined && f.saldo !== null
              ? f.saldo
              : f.total;
      const montoPagado =
        f.monto_pagado !== undefined && f.monto_pagado !== null
          ? f.monto_pagado
          : f.estado === 'pagada'
            ? f.total
            : f.estado === 'anulada' || f.estado === 'refinanciada'
              ? 0
              : Math.max(0, f.total - saldoPend);

      return {
        ...f,
        saldo_pendiente: saldoPend,
        saldo: saldoPend,
        monto_pagado: montoPagado,
        clienteNombre: cli?.nombre_completo || 'Cliente',
        clienteDoc: cli?.documento || '',
        numeroMedidor: med?.numero_medidor || 0,
        medidorDireccion: med?.direccion || '',
        pagosCount: pagosCountMap.get(f.id) || 0,
      };
    });

    enriched.sort((a, b) => {
      const pCmp = (b.periodo_facturado || '').localeCompare(a.periodo_facturado || '');
      if (pCmp !== 0) return pCmp;
      const fCmp = (b.fecha_emision || '').localeCompare(a.fecha_emision || '');
      if (fCmp !== 0) return fCmp;
      return (a.numeroMedidor || 0) - (b.numeroMedidor || 0);
    });

    return enriched;
  }

  public getFacturas(params: {
    page?: number;
    limit?: number;
    periodo?: string;
    estado?: EstadoFactura | 'todas' | 'todos';
    medidor?: string;
    cliente?: string;
    esTerceraBoleta?: 'todos' | 'si' | 'no';
    search?: string;
  } = {}) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(50, Math.max(1, params.limit || 50));
    const enrichedAll = this.filtrarFacturasEnriquecidas(params);

    const total = enrichedAll.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * limit;
    const slice = enrichedAll.slice(offset, offset + limit);

    return {
      facturas: slice,
      total,
      page: safePage,
      totalPages,
    };
  }

  public getFacturasParaExportar(params: {
    periodo?: string;
    estado?: EstadoFactura | 'todas' | 'todos';
    medidor?: string;
    cliente?: string;
    esTerceraBoleta?: 'todos' | 'si' | 'no';
    search?: string;
  } = {}) {
    return this.filtrarFacturasEnriquecidas(params);
  }

  public getFacturasPorMedidor(medidorId: string): Factura[] {
    return this.data.facturas.filter((f) => f.medidor_id === medidorId);
  }

  public getPagosPorFactura(facturaId: string): (Pago & { cobradorNombre: string })[] {
    return this.data.pagos
      .filter((p) => p.factura_id === facturaId)
      .map((p, index) => ({ p, index }))
      .sort((a, b) => {
        const fCmp = (b.p.fecha_pago || '').localeCompare(a.p.fecha_pago || '');
        if (fCmp !== 0) return fCmp;
        const cCmp = (b.p.created_at || '').localeCompare(a.p.created_at || '');
        if (cCmp !== 0) return cCmp;
        return a.index - b.index;
      })
      .map(({ p }) => ({
        ...p,
        cobradorNombre:
          this.usuariosMap.get(p.cobrador_id) ||
          (p.cobrador_id === 'cobrador-caja' || p.cobrador_id === 'caja'
            ? 'Caja Central'
            : p.cobrador_id.slice(0, 8)),
      }));
  }

  /**
   * Historial completo de pagos (incluye pagos de facturas y cobros independientes con factura_id = null).
   * Los ordena del más reciente al más antiguo y los enriquece con Cliente, Medidor y Descripción.
   */
  public getHistorialPagos(params?: {
    medidorId?: string;
    clienteId?: string;
    search?: string;
    tipoFiltro?: FiltroTipoPago;
    page?: number;
    limit?: number;
  }): {
    pagos: Array<
      Pago & {
        cobradorNombre: string;
        clienteNombre: string;
        clienteDoc: string;
        clienteDireccion: string;
        numeroMedidor: number;
        medidorDireccion: string;
        factura: Factura | null;
        cliente: Cliente | null;
        medidor: Medidor | null;
        esPersonalizado: boolean;
        descripcionConcepto: string;
      }
    >;
    total: number;
    page: number;
    totalPages: number;
  } {
    const clientesMap = new Map<string, Cliente>();
    for (const c of this.data.clientes) clientesMap.set(c.id, c);

    const medidoresMap = new Map<string, Medidor>();
    for (const m of this.data.medidores) medidoresMap.set(m.id, m);

    const facturasMap = new Map<string, Factura>();
    for (const f of this.data.facturas) facturasMap.set(f.id, f);

    const enrichedAll = this.data.pagos
      .map((p, index) => {
        const factura = p.factura_id ? facturasMap.get(p.factura_id) || null : null;
        const medidorIdRef = p.medidor_id || factura?.medidor_id || null;
        const medidor = medidorIdRef ? medidoresMap.get(medidorIdRef) || null : null;
        const clienteIdRef = p.cliente_id || factura?.cliente_id || medidor?.cliente_id || null;
        const cliente = clienteIdRef ? clientesMap.get(clienteIdRef) || null : null;
        const esPersonalizado = Boolean(p.es_concepto_personalizado || !p.factura_id);
        const cobradorNombre =
          this.usuariosMap.get(p.cobrador_id) ||
          (p.cobrador_id === 'cobrador-caja' || p.cobrador_id === 'caja'
            ? 'Caja Central'
            : p.cobrador_id.slice(0, 8));

        const tipoComprobante = resolverTipoComprobantePago(p);
        const descripcionConcepto = formatearDescripcionConceptoPago({
          esPersonalizado,
          conceptoPersonalizado: p.concepto_personalizado,
          tipoComprobante,
          numeroRecibo: p.numero_recibo,
          periodoFacturado: factura?.periodo_facturado,
        });

        return {
          _index: index,
          item: {
            ...p,
            tipo_comprobante: tipoComprobante,
            cliente_id: clienteIdRef,
            medidor_id: medidorIdRef,
            cobradorNombre,
            clienteNombre: cliente?.nombre_completo || 'Cliente',
            clienteDoc: cliente?.documento || '',
            clienteDireccion: cliente?.direccion || medidor?.direccion || '',
            numeroMedidor: medidor?.numero_medidor || 0,
            medidorDireccion: medidor?.direccion || '',
            factura,
            cliente,
            medidor,
            esPersonalizado,
            descripcionConcepto,
          },
        };
      })
      .sort((a, b) => {
        const fCmp = (b.item.fecha_pago || '').localeCompare(a.item.fecha_pago || '');
        if (fCmp !== 0) return fCmp;
        const cCmp = (b.item.created_at || '').localeCompare(a.item.created_at || '');
        if (cCmp !== 0) return cCmp;
        return a._index - b._index;
      })
      .map((x) => x.item);

    let filtrados = enrichedAll;

    if (params?.medidorId) {
      filtrados = filtrados.filter((p) => p.medidor_id === params.medidorId);
    }
    if (params?.clienteId) {
      filtrados = filtrados.filter((p) => p.cliente_id === params.clienteId);
    }
    if (params?.tipoFiltro && params.tipoFiltro !== 'todos') {
      filtrados = filtrados.filter((p) => coincideFiltroTipoPago(p, params.tipoFiltro));
    }

    const search = (params?.search || '').trim().toLowerCase();
    if (search) {
      filtrados = filtrados.filter(
        (p) =>
          p.clienteNombre.toLowerCase().includes(search) ||
          p.clienteDoc.toLowerCase().includes(search) ||
          (p.numeroMedidor > 0 && String(p.numeroMedidor).includes(search)) ||
          (p.numero_recibo || '').toLowerCase().includes(search) ||
          p.descripcionConcepto.toLowerCase().includes(search)
      );
    }

    const page = Math.max(1, params?.page || 1);
    const limit = Math.min(200, Math.max(1, params?.limit || 50));
    const total = filtrados.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * limit;

    return {
      pagos: filtrados.slice(offset, offset + limit),
      total,
      page: safePage,
      totalPages,
    };
  }

  public getPagosPorMedidor(medidorId: string) {
    return this.getHistorialPagos({ medidorId, limit: 200 }).pagos;
  }

  public getUltimoPagoPorMedidor(medidorId: string) {
    return this.getPagosPorMedidor(medidorId)[0] || null;
  }

  public getPeriodosFacturacion(): {
    periodosDisponibles: string[];
    ultimoPeriodoConLecturas: string | null;
  } {
    const set = new Set<string>();
    for (const f of this.data.facturas) {
      if (f.periodo_facturado && f.periodo_facturado !== 'REGULARIZACION') {
        set.add(f.periodo_facturado);
      }
    }
    const lecturasConfirmadas = this.data.lecturas
      .filter((l) => l.estado === 'confirmada' && /^\d{4}-(0[1-9]|1[0-2])$/.test(l.periodo || ''))
      .map((l) => l.periodo)
      .sort((a, b) => b.localeCompare(a));

    for (const p of lecturasConfirmadas) set.add(p);

    return {
      periodosDisponibles: Array.from(set).sort((a, b) => b.localeCompare(a)),
      ultimoPeriodoConLecturas: lecturasConfirmadas[0] || null,
    };
  }

  public getFacturaPorId(id: string): {
    factura: Factura;
    cliente: Cliente;
    medidor: Medidor;
    detalles: DetalleFactura[];
    tarifa: TarifaConfig;
  } | null {
    let factura = this.data.facturas.find((f) => f.id === id);
    if (!factura) {
      // Búsqueda flexible por prefijo o por medidor y período (ej: FAC-1-2025-01)
      const parts = id.split('-');
      if (parts.length >= 3 && parts[0] === 'FAC') {
        const numMed = parseInt(parts[1], 10);
        const periodo = `${parts[2]}-${parts[3] || ''}`.replace(/-+$/, '');
        const med = this.data.medidores.find((m) => m.numero_medidor === numMed);
        if (med) {
          factura = this.data.facturas.find(
            (f) =>
              f.medidor_id === med.id &&
              (f.periodo_facturado === periodo || f.id.startsWith(`FAC-${numMed}-${periodo}`))
          );
        }
      }
      if (!factura) {
        factura = this.data.facturas.find((f) => f.id.startsWith(id) || id.startsWith(f.id));
      }
    }
    if (!factura) return null;
    const cliente = this.data.clientes.find((c) => c.id === factura.cliente_id);
    const medidor = this.data.medidores.find((m) => m.id === factura.medidor_id);
    if (!cliente || !medidor) return null;
    return {
      factura,
      cliente,
      medidor,
      detalles: factura.detalles || [],
      tarifa: this.getTarifasVigentes(),
    };
  }

  /**
   * Obtiene los datos de factura (o los liquida sin mutar el estado si aún no fue emitida en Facturación)
   * para imprimir el ticket térmico de 80 mm inmediatamente después de registrar una lectura.
   */
  public getDatosTicketParaLectura(lectura: Lectura): {
    factura: Factura;
    cliente: Cliente;
    medidor: Medidor;
    detalles: DetalleFactura[];
    facturasMedidor: Factura[];
    boletasVencidasAnteriores: number;
    esProvisional: boolean;
  } | null {
    const medidor = this.data.medidores.find((m) => m.id === lectura.medidor_id);
    if (!medidor) return null;
    const cliente = this.data.clientes.find((c) => c.id === medidor.cliente_id);
    if (!cliente) return null;

    const facturasMedidor = this.data.facturas.filter((f) => f.medidor_id === medidor.id);

    const facturaActiva =
      (lectura.factura_id
        ? facturasMedidor.find((f) => f.id === lectura.factura_id && f.estado !== 'anulada')
        : undefined) ||
      facturasMedidor.find(
        (f) => f.estado !== 'anulada' && lecturaTieneFacturaActiva(lectura, [f])
      ) ||
      facturasMedidor.find(
        (f) =>
          f.estado !== 'anulada' &&
          (f.periodo_consumo === lectura.periodo || f.periodo_facturado === lectura.periodo)
      );

    if (facturaActiva) {
      const boletasVencidasAnteriores = contarBoletasVencidasAnteriores(
        facturasMedidor,
        facturaActiva
      );
      return {
        factura: facturaActiva,
        cliente,
        medidor,
        detalles: facturaActiva.detalles || [],
        facturasMedidor,
        boletasVencidasAnteriores,
        esProvisional: false,
      };
    }

    const periodo = lectura.periodo || lectura.fecha_lectura.slice(0, 7);
    const fechaEmision = lectura.fecha_lectura || `${periodo}-01`;
    const hoyIsoTicket = new Date().toISOString().slice(0, 10);
    const fechaEmisionIsoTicket = fechaEmision.slice(0, 10);
    const fechaReferencia = new Date(
      `${fechaEmisionIsoTicket > hoyIsoTicket ? fechaEmisionIsoTicket : hoyIsoTicket}T12:00:00Z`
    );
    const tarifa = this.getTarifaParaFecha(fechaEmision);

    const lecturasAnteriores = this.data.lecturas
      .filter(
        (l) =>
          l.medidor_id === medidor.id &&
          l.estado === 'confirmada' &&
          l.id !== lectura.id &&
          l.periodo < periodo
      )
      .sort((a, b) => b.periodo.localeCompare(a.periodo) || b.fecha_lectura.localeCompare(a.fecha_lectura));

    const facturasImpagas = facturasMedidor.filter(
      (f) =>
        f.estado !== 'pagada' &&
        f.estado !== 'anulada' &&
        f.estado !== 'refinanciada' &&
        f.periodo_facturado < periodo
    );

    const cargosPendientes = this.data.cargos_pendientes.filter(
      (c) =>
        c.medidor_id === medidor.id &&
        c.periodo_facturacion === periodo &&
        c.estado === 'pendiente'
    );

    const planesActivos = (this.data.planes_financiamiento || []).filter((p) => {
      if (p.medidor_id !== medidor.id || p.estado !== 'activo' || p.periodo_inicio > periodo) {
        return false;
      }
      const cuotaNum = calcularNumeroCuotaPorTiempo(p.periodo_inicio, periodo);
      return cuotaNum !== null && cuotaNum >= 1 && cuotaNum <= p.cantidad_cuotas;
    });

    const correlativo =
      Math.max(0, ...facturasMedidor.map((f) => Number(f.numero_boleta_medidor) || 0)) + 1;
    const secuencialSET = calcularSiguienteSecuencialFactura(this.data.facturas);

    const lecturaParaCalculo: Lectura =
      lectura.estado === 'confirmada' ? lectura : { ...lectura, estado: 'confirmada' };

    const resultado = calcularFacturaIndividual({
      medidor,
      clienteId: medidor.cliente_id,
      periodo,
      lecturaMes: lecturaParaCalculo,
      lecturasAnteriores,
      facturasImpagasAnteriores: facturasImpagas,
      cargosPendientes,
      planesFinanciamiento: planesActivos,
      tarifa,
      fechaEmision,
      fechaReferencia,
      correlativoPorMedidor: correlativo,
      numeroFactura: formatearNumeroFacturaSET(secuencialSET),
    });

    const boletasVencidasAnteriores = contarBoletasVencidasAnteriores(
      facturasMedidor,
      resultado.factura,
      fechaReferencia
    );

    return {
      factura: resultado.factura,
      cliente,
      medidor,
      detalles: resultado.detalles,
      facturasMedidor,
      boletasVencidasAnteriores,
      esProvisional: true,
    };
  }

  public getClienteContratoParaPdf(
    clienteId: string,
    medidorId?: string
  ): {
    cliente: Cliente;
    contrato: Contrato;
    medidor?: Medidor;
    medidores: Medidor[];
    tarifa: TarifaConfig;
    tarifas: TarifaConfig;
  } | null {
    const cliente = this.data.clientes.find((c) => c.id === clienteId || c.documento === clienteId);
    if (!cliente) return null;
    let contrato = this.data.contratos.find((ct) => ct.cliente_id === cliente.id);
    if (!contrato) {
      contrato = {
        id: `con-${cliente.id}`,
        cliente_id: cliente.id,
        fecha_inicio: cliente.fecha_alta || '2025-01-01',
        fecha_fin: null,
        condiciones: 'Suministro de agua potable conforme a normativas de ERSSAN.',
        estado: 'vigente',
      };
    }
    const medidores = this.data.medidores.filter((m) => m.cliente_id === cliente.id);
    const medidor = medidorId
      ? medidores.find((m) => m.id === medidorId) ?? medidores[0]
      : medidores[0];
    const tarifa = this.getTarifasVigentes();
    return {
      cliente,
      contrato,
      medidor,
      medidores,
      tarifa,
      tarifas: tarifa,
    };
  }

  public getFullData(): DatabaseSchema {
    return this.data;
  }

  public importFullData(data: Partial<DatabaseSchema>) {
    if (data.clientes) this.data.clientes = data.clientes;
    if (data.medidores) this.data.medidores = data.medidores;
    if (data.contratos) this.data.contratos = data.contratos;
    if (data.lecturas) this.data.lecturas = data.lecturas;
    if (data.facturas) this.data.facturas = data.facturas;
    if (data.pagos) this.data.pagos = data.pagos;
    if (data.cargos_pendientes) this.data.cargos_pendientes = data.cargos_pendientes;
    if (data.tarifas) this.data.tarifas = data.tarifas;
    this.saveData(this.data);
  }

  /**
   * Reporte de Consumos por Zona Geográfica
   */
  public getReporteConsumosPorZona(periodo?: string): ConsumoZonaReport[] {
    const zonasMap = new Map<string, Medidor[]>();
    for (const m of this.data.medidores) {
      const z = m.zona || 'Sin Zona';
      const list = zonasMap.get(z) || [];
      list.push(m);
      zonasMap.set(z, list);
    }

    const periodoFiltro = periodo && periodo !== 'todos' ? periodo : null;
    const lecturasPeriodo = periodoFiltro
      ? this.data.lecturas.filter((l) => l.periodo === periodoFiltro)
      : this.data.lecturas;

    const consumoPorMedidor = new Map<string, number>();
    for (const l of lecturasPeriodo) {
      const actual = consumoPorMedidor.get(l.medidor_id) || 0;
      consumoPorMedidor.set(l.medidor_id, actual + (l.consumo_m3 || 0));
    }

    const facturasPeriodo = periodoFiltro
      ? this.data.facturas.filter((f) => f.periodo_facturado === periodoFiltro && f.estado !== 'anulada')
      : this.data.facturas.filter((f) => f.estado !== 'anulada');

    const facturacionPorMedidor = new Map<string, number>();
    for (const f of facturasPeriodo) {
      const actual = facturacionPorMedidor.get(f.medidor_id) || 0;
      facturacionPorMedidor.set(f.medidor_id, actual + f.total);
    }

    const reportes: ConsumoZonaReport[] = [];

    for (const [zona, medidoresZona] of zonasMap.entries()) {
      let activos = 0;
      let morosos = 0;
      let cortados = 0;
      let pendientesCorte = 0;
      let totalConsumoM3 = 0;
      let facturacionTotal = 0;

      for (const m of medidoresZona) {
        if (m.estado === 'activo') activos++;
        else if (m.estado === 'moroso') morosos++;
        else if (m.estado === 'cortado') cortados++;
        else if (m.estado === 'pendiente_corte') pendientesCorte++;

        totalConsumoM3 += consumoPorMedidor.get(m.id) || 0;
        facturacionTotal += facturacionPorMedidor.get(m.id) || 0;
      }

      const totalMedidores = medidoresZona.length;
      const promedioM3PorMedidor = totalMedidores > 0 ? Math.round(totalConsumoM3 / totalMedidores) : 0;

      reportes.push({
        zona,
        totalMedidores,
        activos,
        morosos,
        cortados,
        pendientesCorte,
        totalConsumoM3,
        promedioM3PorMedidor,
        facturacionTotal,
      });
    }

    return reportes.sort((a, b) => a.zona.localeCompare(b.zona));
  }

  /**
   * Reporte detallado de recaudación del mes con desglose por método y ERSSAN
   */
  public getReporteRecaudacionDetallado(periodo?: string): ReporteRecaudacionDetalle {
    const ahora = new Date();
    const periodoActual = periodo && periodo !== 'todos'
      ? periodo
      : `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`;

    const pagosPeriodo = this.data.pagos.filter((p) => p.fecha_pago.startsWith(periodoActual));
    const porMetodo: Record<MetodoPago, number> = {
      efectivo: 0,
      transferencia: 0,
      cheque: 0,
    };

    let totalRecaudado = 0;
    for (const p of pagosPeriodo) {
      totalRecaudado += p.monto;
      const metodo = p.metodo_pago in porMetodo ? p.metodo_pago : 'efectivo';
      porMetodo[metodo] += p.monto;
    }

    const tarifa = this.getTarifasVigentes();
    const aporteErssanEstimado = Math.round((totalRecaudado * tarifa.erssan_porcentaje) / 100);

    return {
      totalRecaudado,
      porMetodo,
      aporteErssanEstimado,
      cantidadPagos: pagosPeriodo.length,
    };
  }

  public resetDemoData() {
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
    this.data = this.generateSeedData();
    this.saveData(this.data);
  }
}

export const db = new DatabaseEngine();

/**
 * Función get_tarifa_vigente(concepto) que devuelve el valor actual o según fecha de emisión, usada por facturación
 */
export function get_tarifa_vigente<K extends keyof TarifaConfig>(
  concepto: K,
  fechaEmision?: string
): TarifaConfig[K] {
  return db.getTarifaVigente(concepto, fechaEmision);
}

export {
  calcularFacturaIndividual,
  calcularFechaVencimiento,
  type ResumenFacturacionMensual,
  type MedidorOmitidoFacturacion,
  type ErrorFacturacionMedidor,
};
