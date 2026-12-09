/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { DetalleFactura, Factura, Lectura, Pago, TipoComprobantePago, UserRole } from '../types';
import type { MedidorOmitidoFacturacion } from './billingEngine';

export const ORDEN_CONCEPTOS_FACTURA: Record<DetalleFactura['concepto'], number> = {
  consumo_agua: 1,
  deuda_anterior: 2,
  mora: 3,
  otros_trabajos: 4,
  cuota_conexion: 5,
  perdida_financiada: 6,
  reconexion: 7,
  erssan: 8,
};

export const ETIQUETAS_CONCEPTO_FACTURA: Record<DetalleFactura['concepto'], string> = {
  consumo_agua: 'Consumo de agua',
  deuda_anterior: 'Deuda anterior',
  mora: 'Recargo por mora',
  otros_trabajos: 'Otros trabajos',
  cuota_conexion: 'Cuota de conexión',
  perdida_financiada: 'Pérdida financiada',
  reconexion: 'Reconexión',
  erssan: 'ERSSAN 2%',
};

export const ETIQUETAS_MOTIVO_OMISION: Record<string, string> = {
  cortado: 'Medidor cortado',
  retirado: 'Medidor retirado',
  pendiente_corte: 'Pendiente de corte',
  ya_facturado: 'Ya facturado en este período',
  sin_lectura_confirmada: 'Sin lectura confirmada',
};

/**
 * Ordena los conceptos en el orden estricto 1..8 y excluye cualquier concepto con monto <= 0.
 */
export function ordenarYFiltrarDetalles(detalles?: DetalleFactura[] | null): DetalleFactura[] {
  if (!detalles || detalles.length === 0) return [];
  return detalles
    .map((d, index) => ({ d, index }))
    .filter(({ d }) => Number(d.monto) > 0)
    .sort((a, b) => {
      const ordenA = ORDEN_CONCEPTOS_FACTURA[a.d.concepto] ?? 99;
      const ordenB = ORDEN_CONCEPTOS_FACTURA[b.d.concepto] ?? 99;
      if (ordenA !== ordenB) return ordenA - ordenB;
      return a.index - b.index;
    })
    .map(({ d }) => d);
}

/**
 * Resuelve el período por defecto (YYYY-MM) para la pantalla de generación mensual:
 * - Si existen lecturas confirmadas, usa el último período con lecturas confirmadas.
 * - Caso contrario, usa el mes/año actual.
 */
export function resolverPeriodoPorDefecto(
  lecturas: Pick<Lectura, 'periodo' | 'estado'>[],
  now: Date = new Date()
): string {
  const periodosConfirmados = lecturas
    .filter((l) => l.estado === 'confirmada' && /^\d{4}-(0[1-9]|1[0-2])$/.test(l.periodo || ''))
    .map((l) => l.periodo)
    .sort((a, b) => b.localeCompare(a));

  if (periodosConfirmados.length > 0) {
    return periodosConfirmados[0];
  }

  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export const EMPRESA_LEGAL = {
  nombre: 'SERVICIO DE AGUA POTABLE - POZO ARTESIANO SAN GABRIEL',
  titular: 'de LEO PLACZEK e HIJA',
  ubicacion: "Fracción San Gabriel • Mboi'y - Itauguá",
  ruc: '3950638-0',
  timbrado: '19148339',
  inicioVigencia: '01/10/2026',
  finVigencia: '31/10/2027',
  prefijoFactura: '001-002-',
  whatsapp: '0986 977 631',
} as const;

/**
 * Normaliza una fecha de vigencia del timbrado al formato DD/MM/AAAA.
 * Acepta tanto DD/MM/YYYY como YYYY-MM-DD y verifica que sea una fecha calendario real.
 * Retorna null si la fecha es inválida.
 */
export function normalizarFechaTimbradoDDMMYYYY(valor?: string | null): string | null {
  const raw = String(valor || '').trim();
  if (!raw) return null;

  let dia: number;
  let mes: number;
  let anio: number;

  const matchDMY = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(raw);
  const matchYMD = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);

  if (matchDMY) {
    dia = Number(matchDMY[1]);
    mes = Number(matchDMY[2]);
    anio = Number(matchDMY[3]);
  } else if (matchYMD) {
    anio = Number(matchYMD[1]);
    mes = Number(matchYMD[2]);
    dia = Number(matchYMD[3]);
  } else {
    return null;
  }

  if (anio < 1900 || anio > 2199 || mes < 1 || mes > 12 || dia < 1 || dia > 31) {
    return null;
  }

  const dt = new Date(Date.UTC(anio, mes - 1, dia));
  if (
    dt.getUTCFullYear() !== anio ||
    dt.getUTCMonth() !== mes - 1 ||
    dt.getUTCDate() !== dia
  ) {
    return null;
  }

  return `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}/${String(anio)}`;
}

/**
 * Convierte DD/MM/AAAA a YYYYMMDD numérico para comparar rangos de vigencia.
 */
export function fechaTimbradoASortKey(ddmmyyyy?: string | null): string | null {
  const norm = normalizarFechaTimbradoDDMMYYYY(ddmmyyyy);
  if (!norm) return null;
  const [dd, mm, yyyy] = norm.split('/');
  return `${yyyy}${mm}${dd}`;
}

/**
 * Resuelve los datos fiscales del Timbrado (número, inicio y fin de vigencia)
 * desde una configuración tarifaria, con fallback seguro a EMPRESA_LEGAL.
 */
export function resolverDatosTimbrado(tarifa?: {
  timbrado?: string | null;
  timbrado_inicio_vigencia?: string | null;
  timbrado_fin_vigencia?: string | null;
} | null): {
  timbrado: string;
  inicioVigencia: string;
  finVigencia: string;
} {
  const timbrado = String(tarifa?.timbrado || '').trim() || EMPRESA_LEGAL.timbrado;
  const inicioVigencia =
    normalizarFechaTimbradoDDMMYYYY(tarifa?.timbrado_inicio_vigencia) ||
    String(tarifa?.timbrado_inicio_vigencia || '').trim() ||
    EMPRESA_LEGAL.inicioVigencia;
  const finVigencia =
    normalizarFechaTimbradoDDMMYYYY(tarifa?.timbrado_fin_vigencia) ||
    String(tarifa?.timbrado_fin_vigencia || '').trim() ||
    EMPRESA_LEGAL.finVigencia;

  return {
    timbrado,
    inicioVigencia,
    finVigencia,
  };
}

/**
 * Formatea un número secuencial al formato oficial SET de Paraguay: 001-002-0000001.
 */
export function formatearNumeroFacturaSET(secuencial: number): string {
  const n = Math.max(1, Math.floor(Number(secuencial) || 1));
  return `${EMPRESA_LEGAL.prefijoFactura}${String(n).padStart(7, '0')}`;
}

/**
 * Extrae el contador numérico de un número de factura SET (ej: '001-002-0000042' -> 42).
 */
export function extraerSecuencialFacturaSET(numeroFactura?: string | null): number {
  if (!numeroFactura) return 0;
  const match = /^001-002-(\d+)$/.exec(numeroFactura.trim());
  if (!match) return 0;
  const parsed = parseInt(match[1], 10);
  return isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

/**
 * Calcula el próximo número secuencial global único e incremental a partir de todas las facturas emitidas.
 */
export function calcularSiguienteSecuencialFactura(
  facturasExistentes: Array<Pick<Factura, 'numero_factura'>>
): number {
  let maxSec = 0;
  for (const f of facturasExistentes) {
    const sec = extraerSecuencialFacturaSET(f.numero_factura);
    if (sec > maxSec) maxSec = sec;
  }
  return maxSec + 1;
}

/**
 * Resuelve el número oficial de factura para PDFs y vistas (siempre en formato 001-002-XXXXXXX).
 */
export function resolverNumeroFacturaParaMostrar(
  factura: Pick<Factura, 'numero_factura' | 'numero_boleta_medidor'>
): string {
  if (factura.numero_factura && factura.numero_factura.trim()) {
    return factura.numero_factura.trim();
  }
  return formatearNumeroFacturaSET(Number(factura.numero_boleta_medidor) || 1);
}

/**
 * Formatea un número secuencial de 4 dígitos para Recibos sin valor fiscal: 001-002-0001.
 */
export function formatearNumeroRecibo4Digitos(secuencial: number): string {
  const n = Math.max(1, Math.floor(Number(secuencial) || 1));
  return `${EMPRESA_LEGAL.prefijoFactura}${String(n).padStart(4, '0')}`;
}

/**
 * Extrae el contador numérico de un recibo sin valor fiscal (formato estricto de 4 dígitos: 001-002-0001 -> 1).
 * No colisiona con las facturas legales de 7 dígitos (001-002-0000001).
 */
export function extraerSecuencialRecibo4Digitos(numeroRecibo?: string | null): number {
  if (!numeroRecibo) return 0;
  const match = /^001-002-(\d{4})$/.exec(numeroRecibo.trim());
  if (!match) return 0;
  const parsed = parseInt(match[1], 10);
  return isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

/**
 * Calcula el siguiente número secuencial para recibos sin valor fiscal (4 dígitos).
 */
export function calcularSiguienteSecuencialRecibo4Digitos(
  pagosExistentes: Array<Pick<Pago, 'numero_recibo' | 'tipo_comprobante'>>
): number {
  let maxSec = 0;
  for (const p of pagosExistentes) {
    const sec = extraerSecuencialRecibo4Digitos(p.numero_recibo);
    if (sec > maxSec) maxSec = sec;
  }
  return maxSec + 1;
}

/**
 * Genera el próximo número de recibo de 4 dígitos único (001-002-XXXX).
 */
export function generarSiguienteNumeroRecibo4Digitos(
  pagosExistentes: Array<Pick<Pago, 'numero_recibo' | 'tipo_comprobante'>>
): string {
  const existingSet = new Set(
    pagosExistentes.map((p) => (p.numero_recibo || '').trim().toUpperCase()).filter(Boolean)
  );
  let seq = calcularSiguienteSecuencialRecibo4Digitos(pagosExistentes);
  let candidate = formatearNumeroRecibo4Digitos(seq);
  while (existingSet.has(candidate.toUpperCase())) {
    seq += 1;
    candidate = formatearNumeroRecibo4Digitos(seq);
  }
  return candidate;
}

/**
 * Extrae el contador numérico de 7 dígitos (formato estricto: 001-002-0000001 -> 1).
 */
export function extraerSecuencial7Digitos(numero?: string | null): number {
  if (!numero) return 0;
  const match = /^001-002-(\d{7})(?:-P\d+)?$/.exec(numero.trim());
  if (!match) return 0;
  const parsed = parseInt(match[1], 10);
  return isNaN(parsed) || parsed < 0 ? 0 : parsed;
}

/**
 * Genera el próximo número de Factura Legal de 7 dígitos (001-002-XXXXXXX)
 * considerando tanto facturas emitidas como pagos independientes previos para evitar colisiones.
 */
export function generarSiguienteNumeroFacturaLegal7Digitos(
  facturasExistentes: Array<Pick<Factura, 'numero_factura'>>,
  pagosExistentes: Array<Pick<Pago, 'numero_recibo'>> = []
): string {
  const existingSet = new Set<string>();
  let maxSec = 0;

  for (const f of facturasExistentes) {
    const raw = (f.numero_factura || '').trim();
    if (raw) existingSet.add(raw.toUpperCase());
    const sec = extraerSecuencialFacturaSET(raw);
    if (sec > maxSec) maxSec = sec;
  }

  for (const p of pagosExistentes) {
    const raw = (p.numero_recibo || '').trim();
    if (raw) existingSet.add(raw.toUpperCase());
    const sec = extraerSecuencial7Digitos(raw);
    if (sec > maxSec) maxSec = sec;
  }

  let seq = maxSec + 1;
  let candidate = formatearNumeroFacturaSET(seq);
  while (existingSet.has(candidate.toUpperCase())) {
    seq += 1;
    candidate = formatearNumeroFacturaSET(seq);
  }
  return candidate;
}

/**
 * Resuelve el número a imprimir en el comprobante según tipo:
 * - factura_legal -> 7 dígitos (001-002-XXXXXXX)
 * - recibo_sin_valor_fiscal -> 4 dígitos (001-002-XXXX)
 */
export function resolverNumeroComprobantePago(params: {
  tipoComprobante: TipoComprobantePago;
  factura?: Pick<Factura, 'numero_factura' | 'numero_boleta_medidor'> | null;
  facturasExistentes?: Array<Pick<Factura, 'numero_factura'>>;
  pagosExistentes?: Array<Pick<Pago, 'numero_recibo' | 'tipo_comprobante'>>;
  numeroReciboActual?: string | null;
  esConceptoPersonalizado?: boolean;
}): string {
  if (params.tipoComprobante === 'recibo_sin_valor_fiscal') {
    if (params.numeroReciboActual && /^001-002-\d{4}$/.test(params.numeroReciboActual.trim())) {
      return params.numeroReciboActual.trim();
    }
    return generarSiguienteNumeroRecibo4Digitos(params.pagosExistentes || []);
  }
  if (params.numeroReciboActual && /^001-002-\d{7}/.test(params.numeroReciboActual.trim())) {
    return params.numeroReciboActual.trim();
  }
  if (params.esConceptoPersonalizado || !params.factura) {
    return generarSiguienteNumeroFacturaLegal7Digitos(
      params.facturasExistentes || [],
      params.pagosExistentes || []
    );
  }
  return resolverNumeroFacturaParaMostrar(params.factura);
}

/**
 * Calcula el IVA 10% incluido en un monto total (Total / 11 redondeado a guaraníes enteros).
 */
export function calcularIva10Incluido(totalGs: number): number {
  const val = Number(totalGs) || 0;
  if (val <= 0) return 0;
  return Math.round(val / 11);
}

/**
 * Formatea el identificador legible de la factura para listados, fichas y exportación.
 */
export function formatearNumeroFactura(
  factura: Pick<Factura, 'id' | 'numero_boleta_medidor' | 'periodo_facturado' | 'numero_factura'>
): string {
  if (factura.numero_factura && factura.numero_factura.trim()) {
    return factura.numero_factura.trim();
  }
  const corr = Number(factura.numero_boleta_medidor);
  if (!isNaN(corr) && corr > 0 && factura.periodo_facturado) {
    return `N° ${corr}-${factura.periodo_facturado}`;
  }
  return factura.id.slice(0, 12).toUpperCase();
}

/**
 * Genera un número de recibo sugerido único (máx 30 caracteres para schema PostgreSQL).
 */
export function generarNumeroReciboSugerido(
  now: Date = new Date(),
  recibosExistentes: string[] = []
): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const existingSet = new Set(recibosExistentes.map((r) => r.trim().toUpperCase()));

  const baseSeq =
    String(now.getHours()).padStart(2, '0') +
    String(now.getMinutes()).padStart(2, '0') +
    String(now.getSeconds()).padStart(2, '0');

  let candidate = `REC-${y}${m}${d}-${baseSeq}`;
  let counter = 1;
  while (existingSet.has(candidate.toUpperCase()) && counter < 999) {
    candidate = `REC-${y}${m}${d}-${baseSeq}-${counter}`;
    counter++;
  }
  return candidate.slice(0, 30);
}

/**
 * Agrupa medidores omitidos por motivo para mostrar el resumen estructurado de la corrida mensual.
 */
export function agruparOmitidosPorMotivo(omitidos: MedidorOmitidoFacturacion[]): Array<{
  motivo: string;
  etiqueta: string;
  cantidad: number;
  items: MedidorOmitidoFacturacion[];
}> {
  const mapa = new Map<string, MedidorOmitidoFacturacion[]>();
  const ordenPrioritario = ['cortado', 'retirado', 'pendiente_corte', 'ya_facturado', 'sin_lectura_confirmada'];

  for (const item of omitidos) {
    const lista = mapa.get(item.motivo) || [];
    lista.push(item);
    mapa.set(item.motivo, lista);
  }

  const keys = Array.from(mapa.keys()).sort((a, b) => {
    const idxA = ordenPrioritario.indexOf(a);
    const idxB = ordenPrioritario.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
  });

  return keys.map((motivo) => ({
    motivo,
    etiqueta: ETIQUETAS_MOTIVO_OMISION[motivo] || motivo,
    cantidad: mapa.get(motivo)!.length,
    items: [...mapa.get(motivo)!].sort((a, b) => a.numero_medidor - b.numero_medidor),
  }));
}

/**
 * Formatea el mensaje de aviso de desconexión para 3ra boleta.
 */
export function formatearAvisoDesconexion(fechaVencimiento: string): string {
  if (!fechaVencimiento) return 'DESCONEXIÓN';
  return `DESCONEXIÓN: ${fechaVencimiento}`;
}

/**
 * Reglas de control de acceso (RBAC) del módulo de Facturación.
 */
export function puedeAccederFacturacion(rol?: UserRole): boolean {
  return rol === 'admin' || rol === 'cobrador';
}

export function puedeGenerarFacturacionMensual(rol?: UserRole): boolean {
  return rol === 'admin';
}

export function puedeAnularFactura(rol?: UserRole): boolean {
  return rol === 'admin';
}

export function puedeRegistrarPago(rol?: UserRole): boolean {
  return rol === 'admin' || rol === 'cobrador';
}

/**
 * Calcula mensaje de feedback tras registrar un pago.
 */
export function formatearMensajePagoExitoso(
  saldoRestante: number,
  formatMonto: (monto: number) => string
): { titulo: string; pagadaCompletamente: boolean } {
  if (saldoRestante <= 0) {
    return {
      titulo: 'Factura pagada completamente',
      pagadaCompletamente: true,
    };
  }
  return {
    titulo: `Pago registrado. Saldo restante: ${formatMonto(saldoRestante)}`,
    pagadaCompletamente: false,
  };
}

/**
 * Dado un período de consumo YYYY-MM (ej: '2026-09'), devuelve el mes siguiente (ej: '2026-10')
 * como período de facturación sugerido.
 */
export function calcularPeriodoFacturadoSugerido(periodoConsumo: string): string {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec((periodoConsumo || '').trim());
  if (!match) return '';
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  if (month === 12) {
    return `${year + 1}-01`;
  }
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

/**
 * Valida parámetros de entrada para emitir una factura individual para un medidor y período de consumo.
 */
export function validarSolicitudFacturaIndividual(params: {
  numeroMedidor: number | string;
  periodoConsumo: string;
  periodoFacturado?: string;
}): { valido: boolean; numeroMedidor?: number; periodoConsumo?: string; periodoFacturado?: string; error?: string } {
  const numStr = String(params.numeroMedidor ?? '').trim();
  if (!/^\d+$/.test(numStr)) {
    return { valido: false, error: 'Ingresá un número de medidor entero válido.' };
  }
  const numero = parseInt(numStr, 10);
  if (numero < 1) {
    return { valido: false, error: 'El número de medidor debe ser mayor o igual a 1.' };
  }

  const periodoConsumo = (params.periodoConsumo || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoConsumo)) {
    return { valido: false, error: 'El período de consumo debe tener formato YYYY-MM (ej: 2026-09).' };
  }

  const periodoFacturado = (params.periodoFacturado || calcularPeriodoFacturadoSugerido(periodoConsumo)).trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoFacturado)) {
    return { valido: false, error: 'El período de facturación debe tener formato YYYY-MM.' };
  }

  return {
    valido: true,
    numeroMedidor: numero,
    periodoConsumo,
    periodoFacturado,
  };
}

/**
 * Cuenta cuántas boletas anteriores consecutivas adeuda el medidor retrocediendo desde el
 * período inmediatamente anterior al de `facturaActual`:
 * - Ordena las facturas anteriores por `periodo_facturado` descendente.
 * - Si encuentra `'anulada'`, la ignora (`continue`) y sigue buscando hacia atrás.
 * - Si encuentra `'pagada'`, detiene el bucle (`break`) porque el cliente se puso al día.
 * - Si encuentra `'vencida'`, `'pendiente'` o `'refinanciada'`, suma 1 y continúa hacia atrás.
 */
export function contarBoletasVencidasAnteriores(
  facturasDelMedidor:
    | Pick<Factura, 'id' | 'estado' | 'periodo_facturado' | 'fecha_vencimiento' | 'saldo_pendiente' | 'saldo'>[]
    | null
    | undefined,
  facturaActual: Pick<Factura, 'id' | 'periodo_facturado'>,
  _fechaReferencia: Date = new Date()
): number {
  if (!facturasDelMedidor || facturasDelMedidor.length === 0) return 0;
  const periodoActual = (facturaActual.periodo_facturado || '').trim();
  if (!periodoActual) return 0;

  const facturasOrdenadas = [...facturasDelMedidor]
    .filter((f) => {
      if (f.id === facturaActual.id) return false;
      const periodoF = (f.periodo_facturado || '').trim();
      return Boolean(periodoF) && periodoF < periodoActual;
    })
    .sort((a, b) =>
      (b.periodo_facturado || '').trim().localeCompare((a.periodo_facturado || '').trim())
    );

  let contador = 0;
  for (const f of facturasOrdenadas) {
    if (f.estado === 'anulada') {
      continue; // Ignorar anuladas y seguir buscando hacia atrás
    }
    if (f.estado === 'pagada') {
      break; // Si encontramos una pagada real, el cliente se puso al día
    }
    if (f.estado === 'vencida' || f.estado === 'pendiente' || f.estado === 'refinanciada') {
      contador += 1;
    }
  }

  return contador;
}

export interface PlanCuotaConexionInput {
  montoTotal: number | string;
  anticipo?: number | string;
  cantidadCuotas: number | string;
  periodoInicio: string;
  tipo?: 'cuota_conexion' | 'perdida_financiada' | 'otros_trabajos';
  descripcionPersonalizada?: string | null;
}

export interface PlanCuotaConexionCalculo {
  valido: boolean;
  montoTotal: number;
  anticipo: number;
  saldoFinanciado: number;
  cantidadCuotas: number;
  montoCuota: number;
  periodoInicio: string;
  descripcion: string;
  error?: string;
}

/**
 * Devuelve el mes siguiente en formato YYYY-MM para usar como inicio por defecto de un plan.
 */
export function obtenerMesSiguienteYYYYMM(baseDate: Date = new Date()): string {
  const year = baseDate.getFullYear();
  const month = baseDate.getMonth() + 1; // 1..12
  if (month === 12) {
    return `${year + 1}-01`;
  }
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

/**
 * Valida y calcula automáticamente el valor de cada cuota del plan de cuota de conexión.
 */
export function calcularPlanCuotaConexion(
  input: PlanCuotaConexionInput
): PlanCuotaConexionCalculo {
  const montoTotalRaw = Number(String(input.montoTotal ?? '').trim());
  const anticipoStr = String(input.anticipo ?? '').trim();
  const anticipoRaw = anticipoStr === '' ? 0 : Number(anticipoStr);
  const cuotasRaw = Number(String(input.cantidadCuotas ?? '').trim());
  const periodoInicio = String(input.periodoInicio ?? '').trim();

  const montoTotal = Number.isFinite(montoTotalRaw) ? Math.round(montoTotalRaw) : 0;
  const anticipo = Number.isFinite(anticipoRaw) ? Math.round(anticipoRaw) : NaN;
  const cantidadCuotas = Number.isFinite(cuotasRaw) ? cuotasRaw : 0;

  if (!Number.isFinite(montoTotalRaw) || montoTotal <= 0) {
    return {
      valido: false,
      montoTotal: 0,
      anticipo: 0,
      saldoFinanciado: 0,
      cantidadCuotas: 0,
      montoCuota: 0,
      periodoInicio,
      descripcion: '',
      error: 'Ingresá un monto total de conexión válido mayor a 0 Gs.',
    };
  }

  if (!Number.isFinite(anticipo) || anticipo < 0) {
    return {
      valido: false,
      montoTotal,
      anticipo: 0,
      saldoFinanciado: montoTotal,
      cantidadCuotas: 0,
      montoCuota: 0,
      periodoInicio,
      descripcion: '',
      error: 'El pago inicial / anticipo no puede ser negativo.',
    };
  }

  if (anticipo >= montoTotal) {
    return {
      valido: false,
      montoTotal,
      anticipo,
      saldoFinanciado: 0,
      cantidadCuotas: 0,
      montoCuota: 0,
      periodoInicio,
      descripcion: '',
      error:
        'El pago inicial debe ser menor al monto total de conexión para financiar cuotas restantes.',
    };
  }

  if (!Number.isInteger(cantidadCuotas) || cantidadCuotas < 1) {
    return {
      valido: false,
      montoTotal,
      anticipo,
      saldoFinanciado: montoTotal - anticipo,
      cantidadCuotas: 0,
      montoCuota: 0,
      periodoInicio,
      descripcion: '',
      error: 'La cantidad de cuotas restantes debe ser un número entero mayor o igual a 1.',
    };
  }

  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoInicio)) {
    return {
      valido: false,
      montoTotal,
      anticipo,
      saldoFinanciado: montoTotal - anticipo,
      cantidadCuotas,
      montoCuota: Math.round((montoTotal - anticipo) / cantidadCuotas),
      periodoInicio,
      descripcion: '',
      error: 'Seleccioná un mes y año de inicio válido (YYYY-MM).',
    };
  }

  const saldoFinanciado = montoTotal - anticipo;
  const montoCuota = Math.round(saldoFinanciado / cantidadCuotas);
  if (montoCuota <= 0) {
    return {
      valido: false,
      montoTotal,
      anticipo,
      saldoFinanciado,
      cantidadCuotas,
      montoCuota: 0,
      periodoInicio,
      descripcion: '',
      error: 'El valor calculado de cada cuota debe ser mayor a 0 Gs.',
    };
  }

  const etiquetaTipo =
    input.tipo === 'perdida_financiada'
      ? 'Pérdida financiada'
      : input.tipo === 'otros_trabajos'
      ? 'Otros trabajos'
      : 'Cuota de conexión';
  const descPersonalizada = (input.descripcionPersonalizada || '').trim();
  const descripcion =
    input.tipo === 'otros_trabajos' && descPersonalizada
      ? descPersonalizada
      : anticipo > 0
      ? `${etiquetaTipo} (Total: ${montoTotal.toLocaleString('es-PY')} Gs. • Anticipo: ${anticipo.toLocaleString('es-PY')} Gs. • Financiado: ${saldoFinanciado.toLocaleString('es-PY')} Gs.)`
      : `Plan de ${etiquetaTipo.toLowerCase()} (${cantidadCuotas} cuota${cantidadCuotas > 1 ? 's' : ''})`;

  return {
    valido: true,
    montoTotal,
    anticipo,
    saldoFinanciado,
    cantidadCuotas,
    montoCuota,
    periodoInicio,
    descripcion,
  };
}

export interface PlanOtrosTrabajosInput {
  descripcion: string;
  montoTotal: number | string;
  cantidadCuotas: number | string;
  periodoInicio: string;
}

export interface PlanOtrosTrabajosCalculo {
  valido: boolean;
  descripcion: string;
  montoTotal: number;
  cantidadCuotas: number;
  montoCuota: number;
  periodoInicio: string;
  error?: string;
}

/**
 * Valida y calcula automáticamente el valor de cada cuota para un trabajo financiado ("Pago en Cuotas").
 */
export function calcularPlanOtrosTrabajos(
  input: PlanOtrosTrabajosInput
): PlanOtrosTrabajosCalculo {
  const descripcion = String(input.descripcion ?? '').trim();
  const montoTotalRaw = Number(String(input.montoTotal ?? '').trim());
  const cuotasRaw = Number(String(input.cantidadCuotas ?? '').trim());
  const periodoInicio = String(input.periodoInicio ?? '').trim();

  const montoTotal = Number.isFinite(montoTotalRaw) ? Math.round(montoTotalRaw) : 0;
  const cantidadCuotas = Number.isFinite(cuotasRaw) ? cuotasRaw : 0;

  if (descripcion.length < 3) {
    return {
      valido: false,
      descripcion,
      montoTotal: montoTotal > 0 ? montoTotal : 0,
      cantidadCuotas: Number.isInteger(cantidadCuotas) && cantidadCuotas > 0 ? cantidadCuotas : 0,
      montoCuota: 0,
      periodoInicio,
      error: 'Ingresá una descripción del trabajo (mínimo 3 caracteres).',
    };
  }

  if (!Number.isFinite(montoTotalRaw) || montoTotal <= 0) {
    return {
      valido: false,
      descripcion,
      montoTotal: 0,
      cantidadCuotas: Number.isInteger(cantidadCuotas) && cantidadCuotas > 0 ? cantidadCuotas : 0,
      montoCuota: 0,
      periodoInicio,
      error: 'El monto total del trabajo debe ser un valor válido mayor a 0 Gs.',
    };
  }

  if (!Number.isInteger(cantidadCuotas) || cantidadCuotas < 1) {
    return {
      valido: false,
      descripcion,
      montoTotal,
      cantidadCuotas: 0,
      montoCuota: 0,
      periodoInicio,
      error: 'La cantidad de cuotas debe ser un número entero mayor o igual a 1.',
    };
  }

  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoInicio)) {
    return {
      valido: false,
      descripcion,
      montoTotal,
      cantidadCuotas,
      montoCuota: Math.round(montoTotal / cantidadCuotas),
      periodoInicio,
      error: 'Seleccioná un mes y año de inicio válido (YYYY-MM).',
    };
  }

  const montoCuota = Math.round(montoTotal / cantidadCuotas);
  if (montoCuota <= 0) {
    return {
      valido: false,
      descripcion,
      montoTotal,
      cantidadCuotas,
      montoCuota: 0,
      periodoInicio,
      error: 'El valor calculado de cada cuota debe ser mayor a 0 Gs.',
    };
  }

  return {
    valido: true,
    descripcion,
    montoTotal,
    cantidadCuotas,
    montoCuota,
    periodoInicio,
  };
}

/**
 * Extrae el anticipo registrado en un plan de financiamiento (desde su descripción o diferencia de cuotas).
 */
export function extraerAnticipoDePlan(plan: {
  monto_total: number;
  cantidad_cuotas: number;
  monto_cuota: number;
  descripcion?: string | null;
}): number {
  const desc = plan.descripcion || '';
  const match = /Anticipo:\s*([\d.]+)\s*Gs\./i.exec(desc);
  if (match) {
    const parsed = parseInt(match[1].replace(/\./g, ''), 10);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed < plan.monto_total) {
      return parsed;
    }
  }
  const diff = Math.round(plan.monto_total - plan.cantidad_cuotas * plan.monto_cuota);
  if (diff > plan.cantidad_cuotas && diff < plan.monto_total) {
    return diff;
  }
  return 0;
}

export type FiltroTipoPago = 'todos' | 'facturas' | 'recibos' | 'personalizados';

/**
 * Resuelve el tipo de comprobante de un pago ('factura_legal' o 'recibo_sin_valor_fiscal'),
 * usando el campo explícito y, si faltara en datos antiguos, inferencia por formato de numeración.
 */
export function resolverTipoComprobantePago(pago: {
  tipo_comprobante?: TipoComprobantePago;
  numero_recibo?: string | null;
}): TipoComprobantePago {
  if (
    pago.tipo_comprobante === 'recibo_sin_valor_fiscal' ||
    pago.tipo_comprobante === 'factura_legal'
  ) {
    return pago.tipo_comprobante;
  }
  return /^001-002-\d{4}$/.test(String(pago.numero_recibo || '').trim())
    ? 'recibo_sin_valor_fiscal'
    : 'factura_legal';
}

/**
 * Construye la descripción/concepto visible en Historial de Pagos:
 * - Personalizado: mantiene el concepto personalizado en mayúsculas (o 'COBRO PERSONALIZADO').
 * - Recibo sin valor fiscal: "Recibo de agua ([periodo])".
 * - Factura legal: "Factura de agua ([periodo])".
 */
export function formatearDescripcionConceptoPago(params: {
  esPersonalizado: boolean;
  conceptoPersonalizado?: string | null;
  tipoComprobante?: TipoComprobantePago;
  numeroRecibo?: string | null;
  periodoFacturado?: string | null;
}): string {
  if (params.esPersonalizado) {
    return (params.conceptoPersonalizado || 'COBRO PERSONALIZADO').trim().toUpperCase();
  }
  const tipoComprobante = resolverTipoComprobantePago({
    tipo_comprobante: params.tipoComprobante,
    numero_recibo: params.numeroRecibo,
  });
  const periodo = (params.periodoFacturado || '').trim();
  if (tipoComprobante === 'recibo_sin_valor_fiscal') {
    return periodo ? `Recibo de agua (${periodo})` : 'Recibo de agua';
  }
  return periodo ? `Factura de agua (${periodo})` : 'Factura de agua';
}

/**
 * Evalúa si un pago coincide con el filtro de tipo de cobro del historial.
 */
export function coincideFiltroTipoPago(
  pago: {
    esPersonalizado: boolean;
    tipo_comprobante?: TipoComprobantePago;
    numero_recibo?: string | null;
  },
  tipoFiltro?: FiltroTipoPago
): boolean {
  if (!tipoFiltro || tipoFiltro === 'todos') return true;
  if (tipoFiltro === 'personalizados') return pago.esPersonalizado;
  const tipoComprobante = resolverTipoComprobantePago({
    tipo_comprobante: pago.tipo_comprobante,
    numero_recibo: pago.numero_recibo,
  });
  if (tipoFiltro === 'recibos') {
    return !pago.esPersonalizado && tipoComprobante === 'recibo_sin_valor_fiscal';
  }
  if (tipoFiltro === 'facturas') {
    return !pago.esPersonalizado && tipoComprobante !== 'recibo_sin_valor_fiscal';
  }
  return true;
}

export const DESCRIPCION_MORA_PAGO_FUERA_TERMINO = 'Recargo por mora (pago fuera de término)';

const MESES_NOMBRE_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
] as const;

export function generarDescripcionMoraVencimiento(
  factura?: Pick<Factura, 'fecha_vencimiento'> & Partial<Pick<Factura, 'periodo_facturado'>> | null
): string {
  const periodo =
    (factura?.periodo_facturado || '').trim() ||
    (factura?.fecha_vencimiento ? String(factura.fecha_vencimiento).slice(0, 7) : '');
  return periodo
    ? `Recargo por mora (vencimiento ${periodo})`
    : DESCRIPCION_MORA_PAGO_FUERA_TERMINO;
}

/**
 * Determina si una línea de detalle_factura corresponde a la mora dinámica por atraso propio
 * de ESTA factura (aplicada al cobro), distinguiéndola de moras heredadas/consolidadas
 * de boletas anteriores (ej. "Recargo por mora (1 boleta × 3.000)").
 */
export function esMoraAplicadaAlCobro(
  detalle: Pick<DetalleFactura, 'concepto' | 'descripcion' | 'monto'>,
  detallesFactura?: Pick<DetalleFactura, 'concepto' | 'descripcion' | 'monto'>[]
): boolean {
  if (detalle.concepto !== 'mora' || Number(detalle.monto) <= 0) return false;
  const desc = (detalle.descripcion || '').trim();
  if (/vencimiento|pago fuera de t[eé]rmino/i.test(desc)) return true;
  if (/\bboletas?\b|acumulada/i.test(desc)) return false;
  const tieneDeudaAnterior = (detallesFactura || []).some(
    (d) => d.concepto === 'deuda_anterior' && Number(d.monto) > 0
  );
  return !tieneDeudaAnterior;
}

export interface MoraDinamicaCobroInfo {
  aplicaMora: boolean;
  montoMora: number;
  saldoOriginal: number;
  totalConMora: number;
  estaVencidaPorFecha: boolean;
  yaTieneMoraEnDetalles: boolean;
  mesesAtraso: number;
  morasExistentes: number;
  totalMoras: number;
  mesCobroNombre: string;
  etiquetaMoraModal: string;
  descripcionDetalleMora: string;
}

/**
 * Calcula la mora dinámica al momento del cobro para facturas pendientes o vencidas
 * cuya fecha_vencimiento sea menor a la fecha actual.
 * - Si la factura ya incluye moras consolidadas de períodos anteriores (ej. Medidor 530 con
 *   mora de octubre dentro de la boleta de noviembre), suma la nueva mora correspondiente
 *   al atraso propio de esta boleta (Total Moras = moras_existentes + 1).
 * - Si ya se aplicó la mora por vencimiento de esta misma boleta en un cobro previo, no duplica.
 */
export function calcularMoraDinamicaAlCobro(params: {
  factura: Pick<
    Factura,
    'estado' | 'fecha_vencimiento' | 'total' | 'saldo_pendiente' | 'saldo' | 'monto_pagado' | 'detalles'
  > &
    Partial<Pick<Factura, 'periodo_facturado'>>;
  detalles?: DetalleFactura[] | null;
  montoMoraFijo?: number;
  fechaReferencia?: string | Date;
}): MoraDinamicaCobroInfo {
  const { factura } = params;
  const saldoOriginal =
    factura.estado === 'pagada' || factura.estado === 'anulada' || factura.estado === 'refinanciada'
      ? 0
      : Math.max(
          0,
          factura.saldo_pendiente !== undefined && factura.saldo_pendiente !== null
            ? Number(factura.saldo_pendiente)
            : factura.saldo !== undefined && factura.saldo !== null
              ? Number(factura.saldo)
              : Number(factura.total || 0)
        );

  const detallesLista = params.detalles ?? factura.detalles ?? [];
  const montoMoraFijo = Math.max(0, Math.round(Number(params.montoMoraFijo) || 0));

  const morasExistentes = detallesLista
    .filter((d) => d.concepto === 'mora' && Number(d.monto) > 0)
    .reduce(
      (acc, d) =>
        acc + (montoMoraFijo > 0 ? Math.max(1, Math.round(Number(d.monto) / montoMoraFijo)) : 1),
      0
    );

  const yaTieneMoraEnDetalles = detallesLista.some((d) =>
    esMoraAplicadaAlCobro(d, detallesLista)
  );

  const hoyIso =
    typeof params.fechaReferencia === 'string'
      ? params.fechaReferencia.slice(0, 10)
      : (params.fechaReferencia || new Date()).toISOString().slice(0, 10);

  const vencIso = factura.fecha_vencimiento
    ? String(factura.fecha_vencimiento).slice(0, 10)
    : '';
  const estadoElegible = factura.estado === 'pendiente' || factura.estado === 'vencida';
  const estaVencidaPorFecha = Boolean(vencIso) && vencIso < hoyIso;

  let mesesAtraso = 0;
  if (estaVencidaPorFecha && /^\d{4}-\d{2}/.test(hoyIso) && /^\d{4}-\d{2}/.test(vencIso)) {
    const [hoyY, hoyM] = hoyIso.split('-').map(Number);
    const [venY, venM] = vencIso.split('-').map(Number);
    mesesAtraso = Math.max(1, (hoyY - venY) * 12 + (hoyM - venM));
  } else if (estaVencidaPorFecha) {
    mesesAtraso = 1;
  }

  const mesIdx = /^\d{4}-\d{2}/.test(hoyIso) ? Number(hoyIso.slice(5, 7)) - 1 : -1;
  const mesCobroNombre = mesIdx >= 0 && mesIdx < MESES_NOMBRE_ES.length ? MESES_NOMBRE_ES[mesIdx] : '';
  const etiquetaMoraModal = mesCobroNombre
    ? `Recargo por Mora (vencida en ${mesCobroNombre}):`
    : 'Recargo por Mora (vencida):';
  const descripcionDetalleMora = generarDescripcionMoraVencimiento(factura);

  const aplicaMora =
    estadoElegible &&
    estaVencidaPorFecha &&
    saldoOriginal > 0 &&
    !yaTieneMoraEnDetalles &&
    montoMoraFijo > 0;

  const montoMora = aplicaMora ? montoMoraFijo : 0;
  const totalMoras = aplicaMora ? morasExistentes + 1 : morasExistentes;
  const totalConMora = saldoOriginal + montoMora;

  return {
    aplicaMora,
    montoMora,
    saldoOriginal,
    totalConMora,
    estaVencidaPorFecha,
    yaTieneMoraEnDetalles,
    mesesAtraso,
    morasExistentes,
    totalMoras,
    mesCobroNombre,
    etiquetaMoraModal,
    descripcionDetalleMora,
  };
}
