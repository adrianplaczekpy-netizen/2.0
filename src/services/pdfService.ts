/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { jsPDF } from 'jspdf';
import {
  Factura,
  Cliente,
  Medidor,
  DetalleFactura,
  Contrato,
  TarifaConfig,
  Pago,
  MetodoPago,
  TipoComprobantePago,
} from '../types';
import { formatGs } from './billingRules';
import {
  EMPRESA_LEGAL,
  calcularIva10Incluido,
  contarBoletasVencidasAnteriores,
  resolverDatosTimbrado,
  resolverNumeroComprobantePago,
  resolverNumeroFacturaParaMostrar,
} from './facturacionHelpers';
import { LOGO_PNG_DATA_URL, LOGO_ASPECT_RATIO } from '../assets/logoData';
import {
  LOGO_CONTRATO_PNG_DATA_URL,
  LOGO_CONTRATO_ASPECT_RATIO,
} from '../assets/contratoLogoData';

/**
 * Dibuja un ícono vectorial estilo WhatsApp (burbuja verde + auricular blanco)
 * seguido del número de teléfono (ej. "0986 977 631") en Factura Legal y Recibo.
 */
function dibujarWhatsAppYTelefono(
  doc: jsPDF,
  x: number,
  y: number,
  options?: {
    align?: 'left' | 'right' | 'center';
    fontSize?: number;
    telefono?: string;
  }
): void {
  const align = options?.align ?? 'left';
  const fontSize = options?.fontSize ?? 7.8;
  const telefono = options?.telefono ?? EMPRESA_LEGAL.whatsapp;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(fontSize);
  const textW = doc.getTextWidth(telefono);

  const r = 1.9;
  const gap = 1.4;
  const totalW = r * 2 + gap + textW;
  const iconCx =
    align === 'right'
      ? x - textW - gap - r
      : align === 'center'
        ? x - totalW / 2 + r
        : x + r;
  const iconCy = y - fontSize * 0.11;

  // Burbuja circular verde WhatsApp (#25D366) + cola inferior izquierda
  doc.setFillColor(37, 211, 102);
  doc.setDrawColor(37, 211, 102);
  doc.setLineWidth(0.15);
  doc.circle(iconCx, iconCy, r, 'F');
  doc.triangle(
    iconCx - r * 0.85,
    iconCy + r * 0.35,
    iconCx - r * 1.12,
    iconCy + r * 1.05,
    iconCx - r * 0.18,
    iconCy + r * 0.82,
    'F'
  );

  // Auricular telefónico blanco vectorial dentro del círculo
  doc.setDrawColor(255, 255, 255);
  doc.setFillColor(255, 255, 255);
  doc.setLineWidth(0.46);
  doc.setLineCap('round');
  doc.setLineJoin('round');
  doc.lines(
    [[0.15, 0.82, 0.55, 1.22, 1.28, 1.38]],
    iconCx - 0.58,
    iconCy - 0.72,
    [1, 1],
    'S'
  );
  doc.circle(iconCx - 0.48, iconCy - 0.66, 0.31, 'F');
  doc.circle(iconCx + 0.66, iconCy + 0.62, 0.31, 'F');

  // Número de teléfono
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(fontSize);
  const textX = align === 'right' ? x : iconCx + r + gap;
  doc.text(telefono, textX, y, align === 'right' ? { align: 'right' } : undefined);
  doc.setLineCap('butt');
  doc.setLineJoin('miter');
}

/**
 * Limpia la descripción de un concepto eliminando paréntesis y su contenido
 * (ej. "Consumo de agua (12 m³)" -> "CONSUMO DE AGUA") y normaliza a MAYÚSCULAS.
 * Excepción: para `cuota_conexion` y `perdida_financiada` conserva el número de cuota entre paréntesis.
 */
export function limpiarDescripcionConceptoPDF(
  texto: string,
  concepto?: string
): string {
  if (
    concepto === 'cuota_conexion' ||
    concepto === 'perdida_financiada' ||
    (concepto === 'otros_trabajos' && /\(\s*cuota\s+\d+\s+de\s+\d+\s*\)/i.test(texto || ''))
  ) {
    return (texto || '')
      .replace(/\(\s*cuota\s+(\d+\s+de\s+\d+)\s*\)/gi, '($1)')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .toUpperCase();
  }
  return (texto || '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .toUpperCase();
}

/**
 * Verifica que un ArrayBuffer o Uint8Array corresponda a un documento PDF binario válido
 * (encabezado mágico `%PDF-` al inicio y marca `%%EOF` en el tramo final).
 */
export function esBufferPdfValido(buffer: ArrayBuffer | Uint8Array): boolean {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.byteLength < 64) return false;

  // Encabezado mágico "%PDF-" (0x25, 0x50, 0x44, 0x46, 0x2D)
  const hasHeader =
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d;
  if (!hasHeader) return false;

  // Verificar marca de cierre %%EOF dentro de los últimos 1024 bytes
  const tailStart = Math.max(0, bytes.byteLength - 1024);
  let tailStr = '';
  for (let i = tailStart; i < bytes.byteLength; i++) {
    tailStr += String.fromCharCode(bytes[i]);
  }
  return tailStr.includes('%%EOF');
}

/**
 * Sanitiza nombres de archivo para descarga segura en Windows/macOS/Linux
 * garantizando extensión `.pdf` y eliminando caracteres no permitidos.
 */
export function sanitizarNombreArchivoPdf(
  nombreArchivo: string,
  fallback = 'Comprobante_Aguateria.pdf'
): string {
  const baseRaw = (nombreArchivo || fallback).trim() || fallback;
  const sinExtension = baseRaw.replace(/\.pdf$/i, '');
  const limpio = sinExtension
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${limpio || 'Comprobante_Aguateria'}.pdf`;
}

/**
 * Convierte un jsPDF a Blob binario `application/pdf` verificando encabezado `%PDF-` y cierre `%%EOF`.
 */
export function pdfDocToValidBlob(doc: jsPDF): Blob {
  const arrayBuffer = doc.output('arraybuffer');
  if (!esBufferPdfValido(arrayBuffer)) {
    throw new Error('La codificación binaria del PDF generado no es válida.');
  }
  return new Blob([arrayBuffer], { type: 'application/pdf' });
}

/**
 * Descarga un documento jsPDF en el navegador usando Blob binario `application/pdf`
 * con nombre sanitizado y liberación diferida del ObjectURL para evitar truncamientos en PC.
 */
export function descargarPdfDocumento(doc: jsPDF, nombreArchivo: string): void {
  const blob = pdfDocToValidBlob(doc);
  const safeName = sanitizarNombreArchivoPdf(nombreArchivo);
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = safeName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => window.URL.revokeObjectURL(url), 15000);
}

/**
 * Genera el documento PDF de la Boleta Oficial de Aguatería (Server-Side y Client-Side)
 * Estructura estricta según pliego:
 * - Una página (A4), blanco y negro con avisos en ROJO.
 * - Encabezado: Nombre de la aguatería, RUC, Boleta N° [numero_boleta_medidor]-[periodo_facturado], Fecha de emisión.
 * - Datos del cliente y medidor: nombre_completo, documento, numero_medidor, dirección del terreno, período facturado, fecha de vencimiento.
 * - Detalle de conceptos (solo los que tienen monto > 0):
 *   Orden: consumo de agua, deuda anterior, recargo por mora, otros trabajos (uno por línea si hay varios),
 *          cuota de conexión, pérdida financiada, reconexión.
 *   Subtotal, ERSSAN 2%, TOTAL A PAGAR (destacado en negrita, tamaño más grande).
 * - Avisos destacados (en ROJO, en bloque separado, negrita):
 *   1) Si es_tercera_boleta = true: "DESCONEXIÓN: [fecha_vencimiento]" + "Si no abona antes de esta fecha, se procederá al retiro del medidor."
 *   2) Si alerta_consumo_elevado = true: "CONSUMO ELEVADO" + "Su consumo de este mes es superior al habitual. Puede deberse a una pérdida en su propiedad. Por favor verifique."
 *   3) Si ambos aplican, mostrar ambos bloques uno debajo del otro, ambos visibles.
 * - Pie: Datos de pago + "Gracias por su pago."
 * - NUNCA incluye observaciones internas del lector.
 */
export function generarBoletaPDF(params: {
  factura: Factura;
  cliente: Cliente;
  medidor: Medidor;
  detalles?: DetalleFactura[];
  tarifa?: Partial<TarifaConfig> | null;
  tipoComprobante?: TipoComprobantePago;
  numeroRecibo?: string;
  esConceptoPersonalizado?: boolean;
  conceptoPersonalizado?: string;
  montoPersonalizado?: number;
}): jsPDF {
  const { factura, cliente, medidor } = params;
  const datosTimbrado = resolverDatosTimbrado(params.tarifa);
  const tipoComprobante: TipoComprobantePago =
    params.tipoComprobante === 'recibo_sin_valor_fiscal'
      ? 'recibo_sin_valor_fiscal'
      : 'factura_legal';
  const esFacturaLegal = tipoComprobante === 'factura_legal';
  const conceptoPersonalizado = (params.conceptoPersonalizado || '').trim();
  const esConceptoPersonalizado = Boolean(params.esConceptoPersonalizado && conceptoPersonalizado);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = 210;
  const margin = 18;
  const contentWidth = pageWidth - margin * 2;
  let y = 13;

  // Encabezado institucional con Logo (src/assets/logo.png)
  const logoW = 44; // ~4.4 cm de ancho (proporción original 725x251 -> ~15.23 mm alto)
  const logoH = Number((logoW / LOGO_ASPECT_RATIO).toFixed(2));
  doc.addImage(LOGO_PNG_DATA_URL, 'PNG', margin, y, logoW, logoH);

  // Solo Factura Legal muestra RUC, Timbrado y Vigencias; ambos incluyen WhatsApp + teléfono
  if (esFacturaLegal) {
    const xDatosLegales = margin + logoW + 3.5;
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(`RUC: ${EMPRESA_LEGAL.ruc}`, xDatosLegales, y + 2.2);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(`TIMBRADO N°: ${datosTimbrado.timbrado}`, xDatosLegales, y + 5.8);
    doc.text(`Inicio Vigencia: ${datosTimbrado.inicioVigencia}`, xDatosLegales, y + 9.4);
    doc.text(`Fin Vigencia: ${datosTimbrado.finVigencia}`, xDatosLegales, y + 13.0);
    dibujarWhatsAppYTelefono(doc, xDatosLegales, y + 17.5, { align: 'left', fontSize: 7.8 });
  } else {
    dibujarWhatsAppYTelefono(doc, margin + logoW + 4, y + 8.8, { align: 'left', fontSize: 8.5 });
  }

  // Recuadro derecho: 7 dígitos (Factura Legal) vs 4 dígitos (Recibo sin valor fiscal)
  const numeroComprobante = resolverNumeroComprobantePago({
    tipoComprobante,
    factura,
    numeroReciboActual: params.numeroRecibo,
  });
  const boxW = 74;
  const boxH = 21.5;
  const boxX = pageWidth - margin - boxW;
  const boxY = y - 1;

  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.35);
  doc.rect(boxX, boxY, boxW, boxH);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(
    `${esFacturaLegal ? 'Factura N°' : 'Recibo N°'}: ${numeroComprobante}`,
    boxX + 3.5,
    boxY + 5
  );

  if (!esConceptoPersonalizado) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(`Emisión: ${factura.fecha_emision}`, boxX + 3.5, boxY + 9.8);
    doc.text(`Período Facturado: ${factura.periodo_facturado}`, boxX + 3.5, boxY + 14.1);
    doc.setFont('helvetica', 'bold');
    doc.text(`Vencimiento: ${factura.fecha_vencimiento}`, boxX + 3.5, boxY + 18.4);
    doc.setFont('helvetica', 'normal');
  }

  y = boxY + boxH + 3.5;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.line(margin, y, pageWidth - margin, y);
  y += 6;

  // Datos del Cliente y Medidor
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('DATOS DEL CLIENTE', margin, y);
  doc.text('DATOS DEL SUMINISTRO / MEDIDOR', margin + 95, y);

  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Cliente: ${cliente.nombre_completo}`, margin, y);
  doc.text(`N° Medidor: ${medidor.numero_medidor}`, margin + 95, y);

  y += 4.5;
  doc.text(`Documento (C.I. / RUC): ${cliente.documento}`, margin, y);
  doc.text(`Zona: ${medidor.zona}`, margin + 95, y);

  y += 4.5;
  const direccionClienteBoleta = (cliente.direccion || medidor.direccion || '--').trim();
  const dirClienteLines = doc.splitTextToSize(`Dirección: ${direccionClienteBoleta}`, 88);
  doc.text(dirClienteLines, margin, y);
  const textoPeriodo =
    factura.periodo_consumo && factura.periodo_consumo !== factura.periodo_facturado
      ? `Facturado: ${factura.periodo_facturado} (Consumo: ${factura.periodo_consumo})`
      : `Período facturado: ${factura.periodo_facturado}`;
  doc.text(textoPeriodo, margin + 95, y);

  y += Math.max(4.5, dirClienteLines.length * 4.2);
  if (medidor.direccion && medidor.direccion.trim() !== direccionClienteBoleta) {
    doc.text(`Terreno: ${medidor.direccion}`, margin, y, { maxWidth: 88 });
  }
  doc.setFont('helvetica', 'bold');
  doc.text(`Fecha de vencimiento: ${factura.fecha_vencimiento}`, margin + 95, y);
  doc.setFont('helvetica', 'normal');

  y += 7;
  doc.line(margin, y, pageWidth - margin, y);
  y += 6;

  // Cuadro de Lectura y Consumo (sin observaciones internas del lector)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('MEDICIÓN DE CONSUMO DE AGUA', margin, y);
  y += 3.5;

  doc.rect(margin, y, contentWidth, 11);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text('Lectura Anterior:', margin + 4, y + 4.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`${factura.lectura_anterior ?? '--'} m³`, margin + 33, y + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.text('Lectura Actual:', margin + 65, y + 4.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`${factura.lectura_actual ?? '--'} m³`, margin + 95, y + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.text('Consumo Facturado:', margin + 125, y + 4.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`${factura.consumo_m3 ?? 0} m³`, margin + 162, y + 4.5);

  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.text('(Consumo regulado por ERSSAN. Mínimo 9 m³. Excedente a 4.000 Gs./m³)', margin + 4, y + 8.5);

  y += 15;

  // AVISOS DESTACADOS EN ROJO (en bloque separado, negrita)
  // 1) Si es_tercera_boleta: bloque con "DESCONEXIÓN: [fecha_vencimiento]" + texto
  if (factura.es_tercera_boleta) {
    doc.setDrawColor(220, 38, 38); // Rojo
    doc.setLineWidth(0.6);
    doc.rect(margin, y, contentWidth, 13);

    doc.setTextColor(220, 38, 38); // Rojo
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text(`DESCONEXIÓN: ${factura.fecha_vencimiento}`, margin + 4, y + 4.8);

    doc.setFontSize(8);
    doc.text(
      'Si no abona antes de esta fecha, se procederá al retiro del medidor.',
      margin + 4,
      y + 9
    );
    doc.setTextColor(0, 0, 0);
    y += 16;
  }

  // 2) Si alerta_consumo_elevado: bloque con "CONSUMO ELEVADO" + texto
  if (factura.alerta_consumo_elevado) {
    doc.setDrawColor(220, 38, 38); // Rojo
    doc.setLineWidth(0.6);
    doc.rect(margin, y, contentWidth, 13);

    doc.setTextColor(220, 38, 38); // Rojo
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('CONSUMO ELEVADO', margin + 4, y + 4.8);

    doc.setFontSize(8);
    doc.text(
      'Su consumo de este mes es superior al habitual. Puede deberse a una pérdida en su propiedad. Por favor verifique.',
      margin + 4,
      y + 9
    );
    doc.setTextColor(0, 0, 0);
    y += 16;
  }

  // DETALLE DE CONCEPTOS (solo los que tienen monto > 0)
  // - Concepto Personalizado: sin título arriba de la tabla
  // - Factura Legal o Recibo de Consumo de Agua: muestra únicamente "PERÍODO DE CONSUMO: [mes]"
  const periodoConsumoBoleta = factura.periodo_consumo || factura.periodo_facturado;
  if (!esConceptoPersonalizado && periodoConsumoBoleta) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(0, 0, 0);
    doc.text(`PERÍODO DE CONSUMO: ${periodoConsumoBoleta}`, margin, y);
    y += 4;
  }

  // Cabecera de la tabla de dos columnas: CONCEPTO | MONTO
  doc.setFillColor(245, 245, 245);
  doc.rect(margin, y, contentWidth, 6, 'FD');
  doc.setFontSize(8);
  doc.text('CONCEPTO', margin + 3, y + 4.2);
  doc.text('MONTO', pageWidth - margin - 3, y + 4.2, { align: 'right' });
  y += 10.5;

  const totalBoletaMostrar =
    esConceptoPersonalizado && params.montoPersonalizado !== undefined
      ? Math.round(params.montoPersonalizado)
      : factura.total;

  if (esConceptoPersonalizado) {
    // Concepto personalizado único (< 3 conceptos): sin líneas separadoras, sin ERSSAN 2% ni IVA 10%
    const descMayus = limpiarDescripcionConceptoPDF(conceptoPersonalizado);
    const descLines = doc.splitTextToSize(descMayus, contentWidth - 40);
    const extraH = Math.max(0, descLines.length - 1) * 4.5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(descLines, margin + 3, y);
    doc.text(formatGs(totalBoletaMostrar), pageWidth - margin - 3, y, { align: 'right' });

    y += extraH + 6.5;
  } else {
    const ordenJerarquia: Record<string, number> = {
      consumo_agua: 1,
      deuda_anterior: 2,
      mora: 3,
      otros_trabajos: 4,
      cuota_conexion: 5,
      perdida_financiada: 6,
      reconexion: 7,
    };

    const detalles =
      params.detalles && params.detalles.length > 0
        ? params.detalles
        : factura.detalles && factura.detalles.length > 0
          ? factura.detalles
          : [
              {
                id: '1',
                factura_id: factura.id,
                concepto: 'consumo_agua' as const,
                descripcion: `Consumo de agua potable (${factura.consumo_m3 || 0} m³)`,
                monto: Math.round(factura.total * 0.98),
              },
              {
                id: '2',
                factura_id: factura.id,
                concepto: 'erssan' as const,
                descripcion: 'Aporte Ley ERSSAN (2%)',
                monto: Math.round(factura.total * 0.02),
              },
            ];

    // Separar conceptos del detalle respetando el orden y filtrando monto > 0
    const conceptosSinErssan = detalles
      .filter((d) => d.concepto !== 'erssan' && d.monto > 0)
      .sort((a, b) => (ordenJerarquia[a.concepto] || 99) - (ordenJerarquia[b.concepto] || 99));

    const detalleErssan = detalles.find((d) => d.concepto === 'erssan' && d.monto > 0);

    // Imprimir cada concepto uno por línea (limpiando paréntesis salvo cuota_conexion / perdida_financiada)
    doc.setFontSize(8.5);
    for (const item of conceptosSinErssan) {
      doc.setFont('helvetica', 'normal');
      doc.text(limpiarDescripcionConceptoPDF(item.descripcion, item.concepto), margin + 3, y);
      doc.setFont('helvetica', 'bold');
      doc.text(formatGs(item.monto), pageWidth - margin - 3, y, { align: 'right' });
      y += 5;
    }

    // Subtotal (suma de conceptos sin ERSSAN)
    const subtotal = conceptosSinErssan.reduce((acc, curr) => acc + curr.monto, 0);
    y += 1;
    doc.setLineWidth(0.2);
    doc.line(margin, y, pageWidth - margin, y);
    y += 4.5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('Subtotal:', margin + 3, y);
    doc.text(formatGs(subtotal), pageWidth - margin - 3, y, { align: 'right' });
    y += 5;

    // ERSSAN 2%
    const baseErssanFallback = subtotal;
    const montoErssan = detalleErssan ? detalleErssan.monto : Math.round(baseErssanFallback * 0.02);
    if (montoErssan > 0) {
      doc.setFont('helvetica', 'normal');
      doc.text('APORTE ERSSAN:', margin + 3, y);
      doc.setFont('helvetica', 'bold');
      doc.text(formatGs(montoErssan), pageWidth - margin - 3, y, { align: 'right' });
      y += 5.5;
    }
  }

  // Línea gruesa antes de Total
  doc.setLineWidth(0.4);
  doc.line(margin, y, pageWidth - margin, y);
  y += 5.5;

  // TOTAL A PAGAR (destacado en negrita, tamaño más grande)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('TOTAL A PAGAR:', margin + 3, y);
  doc.setFontSize(13);
  doc.text(formatGs(totalBoletaMostrar), pageWidth - margin - 3, y, { align: 'right' });

  // Concepto informativo IVA 10% solo en Factura Legal estándar
  if (esFacturaLegal && !esConceptoPersonalizado) {
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text('IVA 10%', margin + 3, y);
    doc.setFont('helvetica', 'bold');
    doc.text(formatGs(calcularIva10Incluido(totalBoletaMostrar)), pageWidth - margin - 3, y, {
      align: 'right',
    });
    doc.setTextColor(0, 0, 0);
  }

  y += 10;

  // Pie: Datos de pago + "Gracias por su pago."
  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.2);
  doc.line(margin, y, pageWidth - margin, y);
  y += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(90, 90, 90);
  doc.text(
    'Bocas de Pago: Ventanilla Central de la Aguatería, Bocas Infonet, Pago Express y Transferencias Bancarias (SIPAP / QR).',
    margin + 3,
    y
  );
  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.text('¡Gracias por su pago!', margin + 3, y);

  return doc;
}

/**
 * Parámetros de entrada para generar el Contrato Privado en PDF.
 */
export interface GenerarContratoPDFParams {
  cliente: Cliente;
  contrato?: Contrato;
  medidor?: Medidor | null;
  medidores?: Medidor[];
  tarifa?: TarifaConfig;
  tarifas?: TarifaConfig;
}

/**
 * Genera el documento PDF de CONTRATO PRIVADO en formato Oficio (8.5 x 13 pulgadas = 215.9 x 330.2 mm)
 * - Logo exclusivo: src/assets/icono_contrato.png arriba (28 mm) y también como sello bajo "Sello:" con el mismo tamaño (28 mm)
 * - Márgenes: superior compacto (4 mm), laterales estándar 20 mm, inferior compacto (~14-18 mm)
 * - Todo el contrato (reglamentos 1° a 16°, fecha, sello y firmas) integrado en 1 sola hoja Oficio aprovechando el espacio vertical
 * - Todos los datos dinámicos (incluyendo el C.I.P. del usuario en la firma) en negrita
 */
export function generarContratoPDF(params: GenerarContratoPDFParams): jsPDF {
  const { cliente, medidores = [] } = params;
  const tarifas: TarifaConfig = (params.tarifas ?? params.tarifa)!;
  const medidorPrincipal: Medidor | undefined = params.medidor ?? medidores[0];

  // Oficio 8.5 x 13 pulgadas (215.9 x 330.2 mm)
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [215.9, 330.2],
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginLeft = 20;
  const marginRight = 20;
  const marginTop = 4; // Margen superior compacto para balancear con el inferior
  const marginBottom = 10;
  const contentWidth = pageWidth - marginLeft - marginRight;
  const contentCenterX = marginLeft + contentWidth / 2;
  const maxY = pageHeight - marginBottom;
  let y = marginTop;

  const asegurarEspacio = (altoNecesario: number) => {
    if (y + altoNecesario > maxY) {
      doc.addPage();
      y = marginTop;
    }
  };

  // Tamaño unificado para el logo superior y el sello inferior (idénticos)
  const logoContratoW = 28;
  const logoContratoH = Number((logoContratoW / LOGO_CONTRATO_ASPECT_RATIO).toFixed(2));

  // 1. Logo exclusivo del contrato (icono_contrato.png), centrado (28 mm)
  const logoX = contentCenterX - logoContratoW / 2;
  doc.addImage(LOGO_CONTRATO_PNG_DATA_URL, 'PNG', logoX, y, logoContratoW, logoContratoH);
  y += logoContratoH + 5;

  // 2. Título y subtítulo centrados
  doc.setTextColor(0, 0, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17.5);
  doc.text('CONTRATO PRIVADO', contentCenterX, y, { align: 'center' });
  y += 6.8;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.3);
  const subtitleLines = doc.splitTextToSize(
    'Contrato Privado entre una Empresa Abastecedora de Agua Potable y un Usuario.',
    contentWidth - 8
  ) as string[];
  for (const sLine of subtitleLines) {
    doc.text(sLine, contentCenterX, y, { align: 'center' });
    y += 5;
  }
  y += 3;

  // Helpers de formato numérico y escritura justificada con negritas inline y salto de página automático
  const fmtMonto = (monto: number) =>
    Math.round(Number(monto) || 0)
      .toLocaleString('es-PY')
      .replace(/,/g, '.');

  interface SegmentoTexto {
    text: string;
    bold?: boolean;
  }

  interface TokenPalabra {
    text: string;
    bold: boolean;
    width: number;
  }

  const bodyFontSize = 10.55;
  const bodyLineHeightFactor = 1.23;

  const escribirParrafoSegmentos = (
    segmentos: SegmentoTexto[],
    options?: {
      fontSize?: number;
      gapAfter?: number;
      justify?: boolean;
      lineHeightFactor?: number;
    }
  ) => {
    const fontSize = options?.fontSize ?? bodyFontSize;
    const gapAfter = options?.gapAfter ?? 2.3;
    const justify = options?.justify ?? true;
    const lineHeightFactor = options?.lineHeightFactor ?? bodyLineHeightFactor;
    const lineHeight = Number(((fontSize * lineHeightFactor * 25.4) / 72).toFixed(2));

    doc.setFontSize(fontSize);
    doc.setFont('helvetica', 'normal');
    const spaceWidth = doc.getTextWidth(' ');

    const palabras: TokenPalabra[] = [];
    let pegadoAlAnterior = false;

    for (const seg of segmentos) {
      const bold = Boolean(seg.bold);
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      const partes = seg.text.split(/(\s+)/);
      for (const parte of partes) {
        if (!parte) continue;
        if (/^\s+$/.test(parte)) {
          pegadoAlAnterior = false;
          continue;
        }
        if (pegadoAlAnterior && palabras.length > 0 && /^[,.;:)\]]+$/.test(parte)) {
          palabras[palabras.length - 1] = {
            ...palabras[palabras.length - 1],
            text: palabras[palabras.length - 1].text + parte,
            width: palabras[palabras.length - 1].width + doc.getTextWidth(parte),
          };
        } else {
          palabras.push({
            text: parte,
            bold,
            width: doc.getTextWidth(parte),
          });
        }
        pegadoAlAnterior = true;
      }
      if (seg.text.length > 0 && /\s$/.test(seg.text)) {
        pegadoAlAnterior = false;
      }
    }

    if (palabras.length === 0) return;

    const lines: TokenPalabra[][] = [];
    let currentLine: TokenPalabra[] = [];
    let currentWidth = 0;

    for (const word of palabras) {
      const neededWidth =
        currentLine.length === 0 ? word.width : currentWidth + spaceWidth + word.width;
      if (currentLine.length > 0 && neededWidth > contentWidth) {
        lines.push(currentLine);
        currentLine = [word];
        currentWidth = word.width;
      } else {
        currentLine.push(word);
        currentWidth = neededWidth;
      }
    }
    if (currentLine.length > 0) {
      lines.push(currentLine);
    }

    for (let i = 0; i < lines.length; i++) {
      if (y + lineHeight > maxY) {
        doc.addPage();
        y = marginTop;
      }
      const lineWords = lines[i];
      const isLastLine = i === lines.length - 1;
      const totalWordsWidth = lineWords.reduce((acc, w) => acc + w.width, 0);
      const wordGap =
        justify && !isLastLine && lineWords.length > 1
          ? (contentWidth - totalWordsWidth) / (lineWords.length - 1)
          : spaceWidth;

      let cursorX = marginLeft;
      for (let k = 0; k < lineWords.length; k++) {
        const w = lineWords[k];
        doc.setFont('helvetica', w.bold ? 'bold' : 'normal');
        doc.setFontSize(fontSize);
        doc.text(w.text, cursorX, y);
        cursorX += w.width + (k < lineWords.length - 1 ? wordGap : 0);
      }
      y += lineHeight;
    }

    y += gapAfter;
  };

  // 3. Párrafo de introducción con datos dinámicos del cliente y medidor en negrita
  const nombreCliente = (cliente.nombre_completo || '--').trim();
  const documentoCliente = (cliente.documento || '--').trim();
  const direccionCliente = (cliente.direccion || medidorPrincipal?.direccion || '--').trim();
  const lote = (medidorPrincipal?.lote || '').trim();
  const manzana = (medidorPrincipal?.manzana || '').trim();
  const cedulaCatastral = (medidorPrincipal?.cedula_catastral || '').trim();

  const segmentosIntro: SegmentoTexto[] = [
    {
      text: "El señor Leo Placzek e Hija con C.I. N° 1.977.724, en carácter de propietarios y administradores de la empresa abastecedora de agua potable, Pozo Artesiano San Gabriel, Mboi'y- Itauguá, y por la otra parte el usuario señor(a) ",
    },
    { text: nombreCliente, bold: true },
    { text: ' con C.I. N° ' },
    { text: documentoCliente, bold: true },
    { text: ', domiciliado ' },
    { text: direccionCliente, bold: true },
  ];

  if (lote && manzana) {
    segmentosIntro.push({ text: ' en lote N° ' });
    segmentosIntro.push({ text: lote, bold: true });
    segmentosIntro.push({ text: ' manzana ' });
    segmentosIntro.push({ text: manzana, bold: true });
  } else if (lote) {
    segmentosIntro.push({ text: ' en lote N° ' });
    segmentosIntro.push({ text: lote, bold: true });
  } else if (manzana) {
    segmentosIntro.push({ text: ' en manzana ' });
    segmentosIntro.push({ text: manzana, bold: true });
  }

  if (cedulaCatastral) {
    segmentosIntro.push({ text: ' con cuenta corriente catastral N° ' });
    segmentosIntro.push({ text: cedulaCatastral, bold: true });
  }

  segmentosIntro.push({
    text: ' convienen en celebrar el presente contrato a efecto de contraer responsabilidades civiles.',
  });

  escribirParrafoSegmentos(segmentosIntro, { fontSize: bodyFontSize, gapAfter: 3.4 });

  // 4. Los Reglamentos (texto fijo exacto + negritas en números y datos dinámicos)
  asegurarEspacio(7);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.9);
  doc.text('LOS REGLAMENTOS:', marginLeft, y);
  y += 5.4;

  const montoMinimoTxt = fmtMonto(tarifas.monto_minimo_consumo);
  const consumoMinimoM3 = Math.round(Number(tarifas.consumo_minimo_m3) || 0);
  const precioM3Txt = fmtMonto(tarifas.precio_m3);
  const montoMoraTxt = fmtMonto(tarifas.monto_mora_fijo);
  const montoReconexionTxt = fmtMonto(tarifas.monto_reconexion);

  escribirParrafoSegmentos([
    { text: '1°)', bold: true },
    {
      text: ' La Aguateria San Gabriel se compromete a garantizar que el usuario reciba agua potable de forma permanente y sin cortes en su domicilio. Este compromiso solo cesará si la propiedad es abandonada o no registra consumo durante más de un año a partir de la fecha de suscripción del contrato.',
    },
  ]);

  escribirParrafoSegmentos([
    { text: '2°)', bold: true },
    { text: ' La conexión a la red de agua potable costará: al contado Gs ' },
    { text: '1.600.000', bold: true },
    { text: ' o entrega Gs. ' },
    { text: '300.000', bold: true },
    { text: ' y ' },
    { text: '20', bold: true },
    { text: ' cuotas mensuales de Gs ' },
    { text: '80.000.', bold: true },
  ]);

  // 3°) LAS TARIFAS con saltos de línea respetados y líneas en negrita con puntos guía
  asegurarEspacio(21);
  const lineH = Number(((bodyFontSize * bodyLineHeightFactor * 25.4) / 72).toFixed(2));
  doc.setFontSize(bodyFontSize);
  doc.setFont('helvetica', 'bold');
  doc.text('3°)', marginLeft, y);
  const ancho3 = doc.getTextWidth('3°) ');
  doc.setFont('helvetica', 'normal');
  doc.text('LAS TARIFAS:', marginLeft + ancho3, y);
  y += lineH;

  doc.setFont('helvetica', 'bold');
  const lineasTarifas = [
    `“CERO CONSUMO A 0,99 M³ ........................ ${montoMinimoTxt} GS. (MANTENIMIENTO)”`,
    `“CONSUMO DE 1 M³ A ${consumoMinimoM3} M³ ................... ${montoMinimoTxt} GS.”`,
    `“M³ EXCEDENTES ....................... ${precioM3Txt} GS.”`,
  ];
  for (const lineaTarifa of lineasTarifas) {
    const subLines = doc.splitTextToSize(lineaTarifa, contentWidth) as string[];
    asegurarEspacio(subLines.length * lineH);
    doc.text(subLines, marginLeft, y);
    y += subLines.length * lineH;
  }
  y += 2.3;

  escribirParrafoSegmentos([
    { text: '4°)', bold: true },
    {
      text: ' De acuerdo a los reajustes económicos nacionales, se produzcan nuestros reajustes también.',
    },
  ]);

  escribirParrafoSegmentos([
    { text: '5°)', bold: true },
    {
      text: " El pago por el consumo mensual será abonado desde el 1 al 10 de cada mes en oficina de aguateria San Gabriel, Mboi'y-Itauguá, previa entrega de las facturas a domicilio de los usuarios.",
    },
  ]);

  escribirParrafoSegmentos([
    { text: '6°)', bold: true },
    { text: ' Por atraso en el pago hay recargo de ' },
    { text: montoMoraTxt, bold: true },
    { text: ' Gs.' },
  ]);

  escribirParrafoSegmentos([
    { text: '7°)', bold: true },
    { text: ' No se permite suministrar agua a propiedades que no pertenezcan a esta instalación.' },
  ]);

  escribirParrafoSegmentos([
    { text: '8°)', bold: true },
    {
      text: ' La aguateria optará por suspensión del suministro de agua a los usuarios morosos con un atraso en el pago de ',
    },
    { text: '100', bold: true },
    { text: ' (cien) días, con previo aviso de ' },
    { text: '7', bold: true },
    { text: ' (siete) días por escrito. Costo de suspensión Gs. ' },
    { text: '30.000', bold: true },
    { text: ' Costo de reconexión ' },
    { text: montoReconexionTxt, bold: true },
    { text: ' Gs.' },
  ]);

  escribirParrafoSegmentos([
    { text: '9°)', bold: true },
    {
      text: ' La empresa aguatera bajo ningún concepto devolverá el monto abonado por conexión a la red de agua potable, a usuarios que abandonara su predio.',
    },
  ]);

  escribirParrafoSegmentos([
    { text: '10°)', bold: true },
    {
      text: ' La empresa aguatera a fin de garantizar su conducta a los usuarios pone en aval: su trabajo y equipos instalados quedando sobre entendidos por averias, tempestades climáticas, sin suministro de corriente eléctrica proveniente de ANDE etc.. que para un buen suministro de agua potable el propietario del predio debe contar con un tanque de agua de reserva.',
    },
  ]);

  escribirParrafoSegmentos([
    { text: '11°)', bold: true },
    { text: ' La instalación del agua ("nicho") debe ser fuera del terreno y tener libre acceso para trabajos.' },
  ]);

  escribirParrafoSegmentos([
    { text: '12°)', bold: true },
    { text: ' El nicho solo lo manipula personal autorizado por la aguateria, de no respetar se cobrará multa.' },
  ]);

  escribirParrafoSegmentos([
    { text: '13°)', bold: true },
    { text: ' Instalación clandestina o robo del agua tendrá inmediata suspensión y multa.' },
  ]);

  escribirParrafoSegmentos([
    { text: '14°)', bold: true },
    {
      text: ' Circunstancias ajenas a la aguateria que comprometan la integridad del suministro tal y como se instalaron serán remunerados por el propietario o inquilinato del terreno.',
    },
  ]);

  escribirParrafoSegmentos([
    { text: '15°)', bold: true },
    {
      text: ' Abonar el agua corresponde pagar el total de la boleta, siendo así quede un remanente se cobrará dicho monto al siguiente período de facturación más recargo por mora.',
    },
  ]);

  escribirParrafoSegmentos(
    [
      { text: '16°)', bold: true },
      {
        text: ' Cualquier causa, razón o circunstancia no prevista en el presente contrato-documento, las partes se comprometen a solucionarlo en forma pacífica y amistosa. En prueba de conformidad y aceptación de ambas partes, se firma en dos ejemplares el presente documento.',
      },
    ],
    { gapAfter: 3.4 }
  );

  // 5. Fecha dinámica (en negrita)
  const mesesMayus = [
    'ENERO',
    'FEBRERO',
    'MARZO',
    'ABRIL',
    'MAYO',
    'JUNIO',
    'JULIO',
    'AGOSTO',
    'SEPTIEMBRE',
    'OCTUBRE',
    'NOVIEMBRE',
    'DICIEMBRE',
  ];
  const ahora = new Date();
  const diaActual = String(ahora.getDate());
  const mesActualMayus = mesesMayus[ahora.getMonth()];
  const anioActual = String(ahora.getFullYear());

  escribirParrafoSegmentos(
    [
      { text: 'Itauguá, a los ' },
      { text: diaActual, bold: true },
      { text: ' días de ' },
      { text: mesActualMayus, bold: true },
      { text: ' del ' },
      { text: `${anioActual}.`, bold: true },
    ],
    { fontSize: bodyFontSize, justify: false, gapAfter: 3.5 }
  );

  // 6. Bloque de firmas y sello integrado en la misma hoja (sello exactamente del mismo tamaño que el logo superior)
  asegurarEspacio(35);
  const yInicioFirmas = y + 2.5;
  const anchoLineaFirma = 55;
  const xCentroIzq = marginLeft + anchoLineaFirma / 2;
  const xCentroMedio = contentCenterX;
  const xCentroDer = pageWidth - marginRight - anchoLineaFirma / 2;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.6);
  doc.text('Firma:', xCentroIzq, yInicioFirmas, { align: 'center' });
  doc.text('Sello:', xCentroMedio, yInicioFirmas, { align: 'center' });
  doc.text('Firma:', xCentroDer, yInicioFirmas, { align: 'center' });

  // Sello circular de la aguatería debajo de "Sello:" con el mismo tamaño que arriba
  doc.addImage(
    LOGO_CONTRATO_PNG_DATA_URL,
    'PNG',
    xCentroMedio - logoContratoW / 2,
    yInicioFirmas + 2.8,
    logoContratoW,
    logoContratoH
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.4);
  doc.text('Administración de Aguatería', xCentroIzq, yInicioFirmas + 4.6, { align: 'center' });
  doc.text('Usuario – Propietario de Predio', xCentroDer, yInicioFirmas + 4.6, { align: 'center' });

  const yLineaFirma = y + 28.5;
  doc.setLineWidth(0.35);
  doc.line(marginLeft, yLineaFirma, marginLeft + anchoLineaFirma, yLineaFirma);
  doc.line(
    pageWidth - marginRight - anchoLineaFirma,
    yLineaFirma,
    pageWidth - marginRight,
    yLineaFirma
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.4);
  doc.text('C.I.P. N° 1.977.724', xCentroIzq, yLineaFirma + 4.4, { align: 'center' });

  // C.I.P. del usuario con número dinámico en negrita y espaciado limpio
  const prefijoCip = 'C.I.P. N°';
  doc.setFont('helvetica', 'normal');
  const anchoPrefijoCip = doc.getTextWidth(prefijoCip);
  const espacioCip = Math.max(doc.getTextWidth(' '), 1.2);
  doc.setFont('helvetica', 'bold');
  const anchoDocUsuario = doc.getTextWidth(documentoCliente);
  const xCipUsuario = xCentroDer - (anchoPrefijoCip + espacioCip + anchoDocUsuario) / 2;
  doc.setFont('helvetica', 'normal');
  doc.text(prefijoCip, xCipUsuario, yLineaFirma + 4.4);
  doc.setFont('helvetica', 'bold');
  doc.text(documentoCliente, xCipUsuario + anchoPrefijoCip + espacioCip, yLineaFirma + 4.4);

  return doc;
}

export interface ComprobantePagoPDFParams {
  factura?: Partial<Factura> | null;
  cliente: Cliente;
  medidor: Medidor;
  pago?: Partial<Pago> & { cobradorNombre?: string };
  detalles?: DetalleFactura[];
  numeroRecibo?: string;
  fechaPago?: string;
  horaPago?: string;
  montoAbonado?: number;
  metodoPago?: MetodoPago | string;
  cobradorNombre?: string;
  saldoRestante?: number;
  tipoComprobante?: TipoComprobantePago;
  esConceptoPersonalizado?: boolean;
  conceptoPersonalizado?: string;
  tarifa?: Partial<TarifaConfig> | null;
}

/**
 * Genera el Comprobante de Pago en formato A5 vertical (148mm x 210mm).
 * Soporta:
 * - Factura Legal: Logo + RUC, Timbrado, Vigencias y WhatsApp; número 001-002-XXXXXXX (7 dígitos); IVA 10%.
 * - Recibo sin valor fiscal: Logo + WhatsApp (SIN RUC, Timbrado, Vigencias ni texto "SIN VALOR FISCAL"); número 001-002-XXXX (4 dígitos); SIN IVA 10%.
 * - Concepto Personalizado: muestra únicamente el concepto manual en MAYÚSCULAS con línea sólida/lisa,
 *   SIN ERSSAN 2% y SIN IVA 10%, siendo el total exacto el monto abonado e independiente de la boleta de agua.
 */
export function generarComprobantePagoPDF(params: ComprobantePagoPDFParams): jsPDF {
  const { factura, cliente, medidor, pago } = params;
  const datosTimbrado = resolverDatosTimbrado(params.tarifa);
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a5',
  });

  const pageWidth = 148;
  const pageHeight = 210;
  const margin = 12;
  const bottomMargin = 10;
  const maxY = pageHeight - bottomMargin; // 200 mm máximo (margen inferior 10 mm)
  const contentWidth = pageWidth - margin * 2; // 124mm
  const xRight = pageWidth - margin;

  const numeroReciboRef = (params.numeroRecibo || pago?.numero_recibo || '').trim();
  const tipoComprobante: TipoComprobantePago =
    params.tipoComprobante ||
    pago?.tipo_comprobante ||
    (/^001-002-\d{4}$/.test(numeroReciboRef) ? 'recibo_sin_valor_fiscal' : 'factura_legal');
  const esFacturaLegal = tipoComprobante === 'factura_legal';

  const conceptoPersonalizadoTexto = (
    params.conceptoPersonalizado ??
    pago?.concepto_personalizado ??
    ''
  ).trim();
  const esConceptoPersonalizado = Boolean(
    (params.esConceptoPersonalizado ?? pago?.es_concepto_personalizado) &&
      conceptoPersonalizadoTexto
  );

  const rawFecha =
    params.fechaPago ||
    pago?.fecha_pago ||
    factura?.fecha_pago ||
    new Date().toISOString().split('T')[0];
  const fechaBase = rawFecha.includes('T')
    ? rawFecha.split('T')[0]
    : rawFecha.split(' ')[0];
  const horaExtraida = rawFecha.includes('T')
    ? rawFecha.split('T')[1]?.slice(0, 5)
    : rawFecha.includes(' ')
      ? rawFecha.split(' ')[1]?.slice(0, 5)
      : '';
  const horaTexto =
    params.horaPago || horaExtraida || new Date().toTimeString().slice(0, 5);
  const fechaHoraTexto = `${fechaBase} ${horaTexto}`.trim();

  const totalFacturaRef = Number(factura?.total ?? 0);
  const montoAbonado =
    params.montoAbonado !== undefined
      ? params.montoAbonado
      : pago?.monto !== undefined
        ? pago.monto
        : factura?.monto_pagado && factura.monto_pagado > 0
          ? factura.monto_pagado
          : totalFacturaRef;

  const saldoActual =
    esConceptoPersonalizado
      ? 0
      : params.saldoRestante !== undefined
        ? params.saldoRestante
        : factura?.saldo_pendiente !== undefined
          ? factura.saldo_pendiente
          : Math.max(0, totalFacturaRef - montoAbonado);

  const esPagoParcial = !esConceptoPersonalizado && saldoActual > 0;

  const metodoRaw = (params.metodoPago || pago?.metodo_pago || 'efectivo').toLowerCase();
  const metodoLabels: Record<string, string> = {
    efectivo: 'Efectivo',
    transferencia: 'Transferencia Bancaria',
    cheque: 'Cheque',
  };
  const metodoTexto = metodoLabels[metodoRaw] || metodoRaw.toUpperCase();

  const cobradorTexto =
    params.cobradorNombre ||
    pago?.cobradorNombre ||
    pago?.cobrador_id ||
    'Caja Central';

  const numeroComprobante = resolverNumeroComprobantePago({
    tipoComprobante,
    factura: factura
      ? {
          numero_factura: factura.numero_factura,
          numero_boleta_medidor: factura.numero_boleta_medidor,
        }
      : null,
    numeroReciboActual: numeroReciboRef,
    esConceptoPersonalizado,
  });
  const periodoConsumoTexto = factura?.periodo_consumo || factura?.periodo_facturado;
  const direccionClienteMostrar = (cliente.direccion || medidor.direccion || '--').trim();

  // Preparar filas de conceptos antes de renderizar para decidir espaciado y garantizar 1 sola hoja A5
  const conceptoMaxWidth = contentWidth - 34; // Reserva espacio para montos alineados a la derecha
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

  let conceptosFilas: Array<{ descripcion: string; monto: number; esInformativoIva?: boolean }> = [];
  if (!esConceptoPersonalizado) {
    const detallesFuente = (
      params.detalles && params.detalles.length > 0
        ? params.detalles
        : factura?.detalles && factura.detalles.length > 0
          ? factura.detalles
          : [
              {
                id: '1',
                factura_id: factura?.id || 'sin-factura',
                concepto: 'consumo_agua' as const,
                descripcion: `Consumo de agua potable (${factura?.consumo_m3 ?? 0} m³)`,
                monto: totalFacturaRef,
              },
            ]
    )
      .filter((d) => d.monto > 0)
      .sort((a, b) => (ordenConceptos[a.concepto] || 99) - (ordenConceptos[b.concepto] || 99));

    conceptosFilas = detallesFuente.map((d) => ({
      descripcion: limpiarDescripcionConceptoPDF(d.descripcion || '', d.concepto),
      monto: d.monto,
    }));

    // Factura Legal estándar incluye al final el concepto informativo "IVA 10%" = Total / 11
    if (esFacturaLegal) {
      const totalBaseIva = montoAbonado > 0 ? montoAbonado : totalFacturaRef;
      conceptosFilas.push({
        descripcion: 'IVA 10%',
        monto: calcularIva10Incluido(totalBaseIva),
        esInformativoIva: true,
      });
    }
  }

  // Medir líneas envueltas en ancho normal para detectar si conviene modo compacto
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const clienteLinesBase = doc.splitTextToSize(cliente.nombre_completo, contentWidth - 22);
  const direccionLinesBase = doc.splitTextToSize(direccionClienteMostrar, contentWidth - 24);
  const cobradorLinesBase = doc.splitTextToSize(cobradorTexto, contentWidth - 38);

  const filasExtraBase = esConceptoPersonalizado
    ? Math.max(
        0,
        doc.splitTextToSize(
          limpiarDescripcionConceptoPDF(conceptoPersonalizadoTexto),
          conceptoMaxWidth
        ).length - 1
      )
    : conceptosFilas.reduce((acc, item) => {
        doc.setFontSize(item.esInformativoIva ? 9.0 : 9.8);
        return acc + Math.max(0, doc.splitTextToSize(item.descripcion, conceptoMaxWidth).length - 1);
      }, 0);

  const alturaEstimadaNormal =
    90.6 +
    (!esConceptoPersonalizado && periodoConsumoTexto ? 3.8 : 0) +
    10.5 +
    (esConceptoPersonalizado ? 7.5 : conceptosFilas.length * 6.8) +
    filasExtraBase * 4.8 +
    Math.max(0, clienteLinesBase.length - 1) * 4.8 +
    Math.max(0, direccionLinesBase.length - 1) * 4.8 +
    (esPagoParcial ? 14.5 : 0) +
    3.0 +
    13.5 +
    5.0 +
    5.4 +
    Math.max(6.4, cobradorLinesBase.length * 4.6 + 2.4) +
    5.0 +
    4.8 +
    4.3 +
    1.2;

  // Activar modo compacto SOLO cuando el diseño normal superaría y = 199mm (deja el pago parcial legible igual que pago total)
  const esCompacto = alturaEstimadaNormal > maxY - 1;

  let y = esCompacto ? 7.5 : 9.5;

  // 1) Logo centrado en la parte superior
  const logoW = esCompacto ? 48 : 54;
  const logoH = Number((logoW / LOGO_ASPECT_RATIO).toFixed(2));
  const logoX = Number(((pageWidth - logoW) / 2).toFixed(2));
  doc.addImage(LOGO_PNG_DATA_URL, 'PNG', logoX, y, logoW, logoH);

  // 2) Sello compacto verde "PAGADO" o ámbar "PAGO PARCIAL" en esquina superior izquierda
  const badgeW = esPagoParcial ? (esCompacto ? 28 : 29) : 25;
  const badgeH = esCompacto ? 8.0 : 8.5;
  const badgeX = margin;
  const badgeY = y + Number(((logoH - badgeH) / 2).toFixed(2));

  if (esPagoParcial) {
    doc.setFillColor(254, 243, 199); // Ámbar suave
    doc.setDrawColor(217, 119, 6);
  } else {
    doc.setFillColor(240, 253, 244); // Verde suave
    doc.setDrawColor(22, 163, 74);
  }
  doc.setLineWidth(0.5);
  doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(esCompacto ? 9.2 : 9.5);
  doc.setTextColor(esPagoParcial ? 180 : 21, esPagoParcial ? 83 : 128, esPagoParcial ? 9 : 61);
  doc.text(esPagoParcial ? 'PAGO PARCIAL' : 'PAGADO', badgeX + badgeW / 2, badgeY + badgeH / 2 + 1.1, {
    align: 'center',
  });

  // Datos legales alineados a la derecha SOLO en Factura Legal; WhatsApp + teléfono en AMBOS
  if (esFacturaLegal) {
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(esCompacto ? 7.0 : 7.2);
    doc.text(`RUC: ${EMPRESA_LEGAL.ruc}`, xRight, y + (esCompacto ? 2.2 : 2.6), { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(esCompacto ? 6.5 : 6.8);
    doc.setTextColor(51, 65, 85);
    const stepLegal = esCompacto ? 3.2 : 3.6;
    doc.text(`TIMBRADO N°: ${datosTimbrado.timbrado}`, xRight, y + (esCompacto ? 5.4 : 6.2), {
      align: 'right',
    });
    doc.text(`Inicio Vigencia: ${datosTimbrado.inicioVigencia}`, xRight, y + (esCompacto ? 5.4 : 6.2) + stepLegal, {
      align: 'right',
    });
    doc.text(`Fin Vigencia: ${datosTimbrado.finVigencia}`, xRight, y + (esCompacto ? 5.4 : 6.2) + stepLegal * 2, {
      align: 'right',
    });
    dibujarWhatsAppYTelefono(doc, xRight, y + (esCompacto ? 15.8 : 17.8), {
      align: 'right',
      fontSize: esCompacto ? 7.1 : 7.4,
    });
  } else {
    dibujarWhatsAppYTelefono(doc, xRight, y + (esCompacto ? 8.2 : 9.4), {
      align: 'right',
      fontSize: esCompacto ? 7.7 : 8.1,
    });
  }

  y += Math.max(logoH, badgeH + 1.5, esCompacto ? 17.5 : 19.5) + (esCompacto ? 2.2 : 3.0);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.4);
  doc.line(margin, y, xRight, y);
  y += esCompacto ? 4.5 : 5.5;

  // 3) Título destacado
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(esCompacto ? 12.5 : 13);
  doc.text(
    esFacturaLegal ? 'COMPROBANTE OFICIAL DE PAGO' : 'COMPROBANTE DE PAGO',
    pageWidth / 2,
    y,
    { align: 'center' }
  );

  y += esCompacto ? 3.5 : 4.2;

  // 4) Recuadro estructurado:
  //    - Concepto Personalizado (esConceptoPersonalizado): lado derecho TOTALMENTE VACÍO
  //    - Factura Legal o Recibo de Consumo de Agua (else): Emisión arriba y Vencimiento abajo a la derecha
  const fechaEmisionMostrar = factura?.fecha_emision ? factura.fecha_emision : fechaBase;
  const metaBoxH = esCompacto ? 12.0 : 13.5;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, y, contentWidth, metaBoxH, 1.5, 1.5, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(esCompacto ? 9.3 : 9.5);
  doc.text(
    `${esFacturaLegal ? 'Factura N°' : 'Recibo N°'}: ${numeroComprobante}`,
    margin + 3.5,
    y + (esCompacto ? 4.6 : 5.2)
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(esCompacto ? 8.6 : 8.8);
  doc.text(`Fecha y hora: ${fechaHoraTexto}`, margin + 3.5, y + (esCompacto ? 9.4 : 10.2));

  if (!esConceptoPersonalizado) {
    doc.setFontSize(esCompacto ? 8.6 : 8.8);
    doc.setTextColor(51, 65, 85);
    doc.text(`Emisión: ${fechaEmisionMostrar}`, xRight - 3.5, y + (esCompacto ? 4.6 : 5.2), {
      align: 'right',
    });
    if (factura?.fecha_vencimiento) {
      doc.text(
        `Vencimiento: ${factura.fecha_vencimiento}`,
        xRight - 3.5,
        y + (esCompacto ? 9.4 : 10.2),
        { align: 'right' }
      );
    }
  }

  y += metaBoxH + (esCompacto ? 4.0 : 5.0);

  // 5) Datos del Cliente y Medidor (dirección únicamente aquí; lado derecho del medidor libre)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(esCompacto ? 10.0 : 10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('DATOS DEL CLIENTE Y MEDIDOR', margin, y);
  y += esCompacto ? 4.5 : 5.0;

  const clientFontSize = esCompacto ? 9.8 : 10;
  const clientLineH = esCompacto ? 4.2 : 4.6;
  const clientRowMin = esCompacto ? 4.6 : 5.0;

  doc.setFontSize(clientFontSize);
  doc.setFont('helvetica', 'bold');
  doc.text('Cliente:', margin, y);
  doc.setFont('helvetica', 'normal');
  const clienteLines = doc.splitTextToSize(cliente.nombre_completo, contentWidth - 22);
  doc.text(clienteLines, margin + 22, y);
  y += Math.max(clientRowMin, clienteLines.length * clientLineH + 0.6);

  doc.setFont('helvetica', 'bold');
  doc.text('Documento:', margin, y);
  doc.setFont('helvetica', 'normal');
  doc.text(cliente.documento || '--', margin + 26, y);
  y += clientRowMin;

  doc.setFont('helvetica', 'bold');
  doc.text('Dirección:', margin, y);
  doc.setFont('helvetica', 'normal');
  const direccionLines = doc.splitTextToSize(direccionClienteMostrar, contentWidth - 24);
  doc.text(direccionLines, margin + 24, y);
  y += Math.max(clientRowMin, direccionLines.length * clientLineH + 0.6);

  doc.setFont('helvetica', 'bold');
  doc.text(`Medidor N°: ${medidor.numero_medidor}`, margin, y);
  y += esCompacto ? 4.8 : 5.2;

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(margin, y, xRight, y);
  y += esCompacto ? 4.5 : 5.2;

  // 6) Título de tabla de conceptos:
  //    - Concepto Personalizado (esConceptoPersonalizado): sin título arriba de la tabla
  //    - Factura Legal o Recibo de Consumo de Agua (else): únicamente "PERÍODO DE CONSUMO: [mes]"
  if (!esConceptoPersonalizado && periodoConsumoTexto) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(esCompacto ? 9.3 : 9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`PERÍODO DE CONSUMO: ${periodoConsumoTexto}`, margin, y);
    y += esCompacto ? 3.2 : 3.8;
  }

  // Cabecera de tabla
  const tableHeaderH = esCompacto ? 6.2 : 6.6;
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.rect(margin, y, contentWidth, tableHeaderH, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(esCompacto ? 9.8 : 10);
  doc.setTextColor(15, 23, 42);
  doc.text('CONCEPTO', margin + 3, y + (esCompacto ? 4.4 : 4.7));
  doc.text('MONTO', xRight - 3, y + (esCompacto ? 4.4 : 4.7), { align: 'right' });
  y += esCompacto ? 9.2 : 10.5;

  // Calcular altura exacta del bloque inferior (cobro parcial + TOTAL ABONADO + método + cobrador + pie)
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(esCompacto ? 9.8 : 10);
  const cobradorLines = doc.splitTextToSize(cobradorTexto, contentWidth - 38);

  const partialSummaryH = esPagoParcial ? (esCompacto ? 12.8 : 14.5) : 0;
  const gapBeforeTotalBox = esCompacto ? 2.4 : 3.0;
  const totalBoxH = esCompacto ? 12.6 : 13.5;
  const gapAfterTotalBox = esCompacto ? 4.4 : 5.0; // Separación hasta Método de pago
  const metodoGap = esCompacto ? 5.0 : 5.4;
  const cobradorGap = Math.max(
    esCompacto ? 5.8 : 6.4,
    cobradorLines.length * (esCompacto ? 4.2 : 4.6) + (esCompacto ? 2.0 : 2.4)
  );
  const footerDividerGap = esCompacto ? 4.4 : 5.0;
  const footerThanksGap = esCompacto ? 4.5 : 4.8;
  const footerCompanyGap = esCompacto ? 4.1 : 4.3;
  const footerBottomAllowance = 1.2; // Descendentes última línea antes de maxY = 200mm

  const alturaBloqueInferior =
    partialSummaryH +
    gapBeforeTotalBox +
    totalBoxH +
    gapAfterTotalBox +
    metodoGap +
    cobradorGap +
    footerDividerGap +
    footerThanksGap +
    footerCompanyGap +
    footerBottomAllowance;

  if (esConceptoPersonalizado) {
    // MODO CONCEPTO PERSONALIZADO (1 solo concepto -> sin líneas divisorias):
    // Limpia paréntesis con regex y muestra en MAYÚSCULAS; NO calcula ERSSAN 2% ni IVA 10%.
    const conceptoMayuscula = limpiarDescripcionConceptoPDF(conceptoPersonalizadoTexto);
    const descLines = doc.splitTextToSize(conceptoMayuscula, conceptoMaxWidth);
    const extraLinesHeight = Math.max(0, descLines.length - 1) * (esCompacto ? 4.2 : 4.8);
    const rowAdvance = extraLinesHeight + (esCompacto ? 6.4 : 7.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(esCompacto ? 9.6 : 9.8);
    doc.setTextColor(30, 41, 59);
    doc.text(descLines, margin + 3, y);
    doc.text(formatGs(montoAbonado), xRight - 3, y, { align: 'right' });

    y += rowAdvance;
  } else {
    // Solo dibujar líneas divisorias cuando existan 3 o más conceptos
    const debeDibujarLineas = conceptosFilas.length >= 3;

    // Ajustar dinámicamente el paso vertical de filas si hay muchos conceptos para nunca exceder 1 hoja A5
    const espacioDisponibleFilas = Math.max(24, maxY - y - alturaBloqueInferior);
    let baseRowAdvance = esCompacto ? 5.8 : 6.8;
    let extraLineStep = esCompacto ? 4.2 : 4.8;
    let conceptFontScale = 1;

    const medirAlturaFilas = (rowStep: number, wrapStep: number) =>
      conceptosFilas.reduce((acc, item) => {
        doc.setFontSize((item.esInformativoIva ? 9.0 : 9.8) * (esCompacto ? 0.96 : 1));
        const lines = doc.splitTextToSize(item.descripcion, conceptoMaxWidth);
        return acc + Math.max(0, lines.length - 1) * wrapStep + rowStep;
      }, 0);

    const alturaFilasInicial = medirAlturaFilas(baseRowAdvance, extraLineStep);
    if (alturaFilasInicial > espacioDisponibleFilas) {
      const factor = Math.max(0.66, espacioDisponibleFilas / alturaFilasInicial);
      baseRowAdvance = Number(Math.max(3.8, baseRowAdvance * factor).toFixed(2));
      extraLineStep = Number(Math.max(3.1, extraLineStep * factor).toFixed(2));
      conceptFontScale = Math.max(0.90, Math.min(1, factor + 0.12));
    }

    for (let idx = 0; idx < conceptosFilas.length; idx++) {
      const item = conceptosFilas[idx];
      const baseFs = (item.esInformativoIva ? 9.0 : 9.8) * (esCompacto ? 0.96 : 1) * conceptFontScale;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(Number(baseFs.toFixed(2)));

      const descLines = doc.splitTextToSize(item.descripcion, conceptoMaxWidth);
      const extraLinesHeight = Math.max(0, descLines.length - 1) * extraLineStep;
      const borderY = y + extraLinesHeight + (esCompacto ? 1.6 : 2.0);
      const rowAdvance = extraLinesHeight + baseRowAdvance;

      if (item.esInformativoIva) {
        doc.setTextColor(71, 85, 105);
      } else {
        doc.setTextColor(30, 41, 59);
      }
      doc.text(descLines, margin + 3, y);

      doc.setFont('helvetica', 'bold');
      doc.text(formatGs(item.monto), xRight - 3, y, { align: 'right' });

      // Líneas inferiores intercaladas tipo Excel: solo si hay 3 o más conceptos
      if (debeDibujarLineas && idx % 2 === 1) {
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.3);
        doc.line(margin, borderY, xRight, borderY);
      }

      y += rowAdvance;
    }

    if (esPagoParcial) {
      y += esCompacto ? 1.6 : 2.0;
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y, xRight, y);
      y += esCompacto ? 4.3 : 4.8;
      doc.setFontSize(esCompacto ? 9.8 : 10);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text('Total factura:', margin + 3, y);
      doc.text(formatGs(totalFacturaRef), xRight - 3, y, { align: 'right' });
      y += esCompacto ? 4.7 : 5.2;
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(180, 83, 9);
      doc.text('Saldo pendiente:', margin + 3, y);
      doc.text(formatGs(saldoActual), xRight - 3, y, { align: 'right' });
      y += esCompacto ? 2.2 : 2.5;
    }
  }

  y += gapBeforeTotalBox;

  // Bloque destacado: TOTAL ABONADO (monto en 15pt, legible tanto en pago total como parcial)
  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(22, 163, 74);
  doc.setLineWidth(0.5);
  doc.roundedRect(margin, y, contentWidth, totalBoxH, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(esCompacto ? 11.0 : 11.5);
  doc.setTextColor(20, 83, 45);
  doc.text('TOTAL ABONADO:', margin + 4, y + (esCompacto ? 8.1 : 8.8));

  doc.setFontSize(15);
  doc.setTextColor(21, 128, 61);
  doc.text(formatGs(montoAbonado), xRight - 4, y + (esCompacto ? 8.4 : 9.0), { align: 'right' });

  y += totalBoxH + gapAfterTotalBox;

  // Método de pago y Cobrador / Cajero
  doc.setFontSize(esCompacto ? 9.8 : 10);
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text('Método de pago:', margin, y);
  doc.setFont('helvetica', 'normal');
  doc.text(metodoTexto, margin + 35, y);

  y += metodoGap;
  doc.setFont('helvetica', 'bold');
  doc.text('Cobrador / Cajero:', margin, y);
  doc.setFont('helvetica', 'normal');
  doc.text(cobradorLines, margin + 38, y);
  y += cobradorGap;

  // Pie del comprobante (omite RUC cuando es Recibo sin valor fiscal)
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(margin, y, xRight, y);
  y += footerDividerGap;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(esCompacto ? 10.5 : 11);
  doc.setTextColor(15, 23, 42);
  doc.text('¡Gracias por su pago!', pageWidth / 2, y, { align: 'center' });

  y += footerThanksGap;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(esCompacto ? 8.5 : 8.8);
  doc.setTextColor(71, 85, 105);
  const lineaPieEmpresa = esFacturaLegal
    ? `Pozo Artesiano San Gabriel (${EMPRESA_LEGAL.titular}) • RUC: ${EMPRESA_LEGAL.ruc}`
    : `Pozo Artesiano San Gabriel (${EMPRESA_LEGAL.titular})`;
  doc.text(lineaPieEmpresa, pageWidth / 2, y, {
    align: 'center',
  });

  y += footerCompanyGap;
  doc.text(`${EMPRESA_LEGAL.ubicacion} • Regulado por ERSSAN`, pageWidth / 2, y, {
    align: 'center',
  });

  return doc;
}

/**
 * Renderiza o mide el contenido de la Boleta de Facturación en formato ticket térmico de 80 mm.
 * Retorna la posición vertical final (`y`) para dimensionar dinámicamente el rollo en una sola página.
 */
function renderizarContenidoBoletaTermica80mm(
  doc: jsPDF,
  params: {
    factura: Factura;
    cliente: Cliente;
    medidor: Medidor;
    detalles?: DetalleFactura[];
    facturasMedidor?: Factura[];
    boletasVencidasAnteriores?: number;
  },
  soloMedir: boolean
): number {
  const { factura, cliente, medidor } = params;
  const pageWidth = 80;
  const margin = 5;
  const contentWidth = pageWidth - margin * 2; // 70 mm útiles
  const xRight = pageWidth - margin; // 75 mm
  let y = 6;

  const dibujarSeparador = (grosor = 0.25) => {
    if (!soloMedir) {
      doc.setDrawColor(60, 60, 60);
      doc.setLineWidth(grosor);
      doc.line(margin, y, xRight, y);
    }
  };

  // 1. Logo centrado en la parte superior (~46 mm de ancho)
  const logoW = 46;
  const logoH = Number((logoW / LOGO_ASPECT_RATIO).toFixed(2));
  if (!soloMedir) {
    doc.addImage(LOGO_PNG_DATA_URL, 'PNG', (pageWidth - logoW) / 2, y, logoW, logoH);
  }
  y += logoH + 3.5;

  dibujarSeparador(0.3);
  y += 4;

  // Helper para líneas de etiqueta + valor con ajuste de texto dentro de 70 mm
  const escribirCampo = (etiqueta: string, valor: string, opts?: { boldValor?: boolean; fontSize?: number }) => {
    const fontSize = opts?.fontSize ?? 8.5;
    const lineHeight = 3.9;
    doc.setFont('helvetica', opts?.boldValor ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    const lines = doc.splitTextToSize(`${etiqueta} ${valor}`, contentWidth);
    if (!soloMedir) {
      doc.setTextColor(20, 20, 20);
      doc.text(lines, margin, y);
    }
    y += lines.length * lineHeight;
  };

  // 2. Datos del Cliente (Nombre, Documento y Dirección)
  escribirCampo('Cliente:', (cliente.nombre_completo || '--').trim(), { boldValor: true, fontSize: 9 });
  escribirCampo('Documento:', (cliente.documento || '--').trim(), { fontSize: 8.5 });
  const dirCliente = (cliente.direccion || medidor.direccion || '--').trim();
  escribirCampo('Dirección:', dirCliente, { fontSize: 8.5 });

  y += 1.5;

  // 3. Datos del Medidor (N° Medidor y Zona)
  escribirCampo('N° Medidor:', String(medidor.numero_medidor || '--'), { boldValor: true, fontSize: 8.5 });
  escribirCampo('Zona:', (medidor.zona || '--').trim(), { fontSize: 8.5 });

  y += 1.5;
  dibujarSeparador(0.25);
  y += 4;

  // 4. Fechas (Emisión y Vencimiento en dos líneas)
  escribirCampo('Emisión:', factura.fecha_emision || '--', { fontSize: 8.5 });
  escribirCampo('Vencimiento:', factura.fecha_vencimiento || '--', { fontSize: 8.5 });

  y += 1;

  // 5. Período: "PERÍODO DE CONSUMO: [mes]" en negrita
  const periodoConsumo = (factura.periodo_consumo || factura.periodo_facturado || '--').trim();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  const periodoLines = doc.splitTextToSize(`PERÍODO DE CONSUMO: ${periodoConsumo}`, contentWidth);
  if (!soloMedir) {
    doc.setTextColor(15, 15, 15);
    doc.text(periodoLines, margin, y);
  }
  y += periodoLines.length * 4.2 + 1;

  dibujarSeparador(0.25);
  y += 4;

  // 6. Lecturas
  escribirCampo('Lectura Anterior:', `${factura.lectura_anterior ?? '--'} m³`, { fontSize: 8.5 });
  escribirCampo('Lectura Actual:', `${factura.lectura_actual ?? '--'} m³`, { fontSize: 8.5 });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  if (!soloMedir) {
    doc.setTextColor(15, 15, 15);
    doc.text(`Consumo: ${factura.consumo_m3 ?? 0} m³`, margin, y);
  }
  y += 4.8;

  dibujarSeparador(0.3);
  y += 4;

  // 7. Tabla de Conceptos (sin IVA 10%)
  if (!soloMedir) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 15, 15);
    doc.text('CONCEPTO', margin, y);
    doc.text('MONTO', xRight, y, { align: 'right' });
  }
  y += 2;
  dibujarSeparador(0.3);
  y += 4;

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

  const detallesFuente = (
    params.detalles && params.detalles.length > 0
      ? params.detalles
      : factura.detalles && factura.detalles.length > 0
        ? factura.detalles
        : [
            {
              id: '1',
              factura_id: factura.id,
              concepto: 'consumo_agua' as const,
              descripcion: `Consumo de agua potable (${factura.consumo_m3 ?? 0} m³)`,
              monto: Math.round(factura.total * 0.98),
            },
            {
              id: '2',
              factura_id: factura.id,
              concepto: 'erssan' as const,
              descripcion: 'Aporte Ley ERSSAN (2%)',
              monto: Math.round(factura.total * 0.02),
            },
          ]
  )
    .filter((d) => d.monto > 0)
    .sort((a, b) => (ordenConceptos[a.concepto] || 99) - (ordenConceptos[b.concepto] || 99));

  const conceptosFilas = detallesFuente.map((d) => ({
    concepto: d.concepto,
    descripcion: limpiarDescripcionConceptoPDF(d.descripcion || '', d.concepto),
    monto: d.monto,
  }));

  const debeDibujarLineasEntreFilas = conceptosFilas.length >= 3;
  const conceptoMaxWidth = contentWidth - 25;

  for (let idx = 0; idx < conceptosFilas.length; idx++) {
    const item = conceptosFilas[idx];
    const esConceptoCuota =
      item.concepto === 'cuota_conexion' || item.concepto === 'perdida_financiada';

    let tituloCuota = item.descripcion;
    let detalleCuota = '';
    if (esConceptoCuota) {
      const matchConParen = item.descripcion.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
      if (matchConParen) {
        tituloCuota = matchConParen[1].trim();
        detalleCuota = matchConParen[2].replace(/^CUOTA\s+/i, '').trim();
      } else {
        const matchSinParen = item.descripcion.match(/^(.*?)\s+(\d+\s+DE\s+\d+)\s*$/i);
        if (matchSinParen) {
          tituloCuota = matchSinParen[1].trim();
          detalleCuota = matchSinParen[2].trim();
        }
      }
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);

    let baselineUltimaLinea = y;

    if (esConceptoCuota && detalleCuota) {
      const yInicioFila = y;
      if (!soloMedir) {
        doc.setTextColor(20, 20, 20);
        doc.text(tituloCuota, margin, y);
      }
      y += 4;
      if (!soloMedir) {
        doc.setTextColor(20, 20, 20);
        doc.text(detalleCuota, margin, y);
        doc.setFont('helvetica', 'bold');
        doc.text(formatGs(item.monto), xRight, yInicioFila + 2, { align: 'right' });
      }
      baselineUltimaLinea = y;
    } else {
      const descLines = doc.splitTextToSize(item.descripcion, conceptoMaxWidth);

      if (!soloMedir) {
        doc.setTextColor(20, 20, 20);
        doc.text(descLines, margin, y);
        doc.setFont('helvetica', 'bold');
        doc.text(formatGs(item.monto), xRight, y, { align: 'right' });
      }

      const extraLinesH = Math.max(0, descLines.length - 1) * 3.8;
      baselineUltimaLinea = y + extraLinesH;
    }

    if (debeDibujarLineasEntreFilas && idx < conceptosFilas.length - 1) {
      const lineY = baselineUltimaLinea + 2.4;
      if (!soloMedir) {
        doc.setDrawColor(90, 90, 90);
        doc.setLineWidth(0.18);
        doc.line(margin, lineY, xRight, lineY);
      }
      y = lineY + 4.6;
    } else {
      y = baselineUltimaLinea + 4.8;
    }
  }

  y -= 1.2;
  dibujarSeparador(0.45);
  y += 6;

  // TOTAL A PAGAR bien grande y en negrita
  if (!soloMedir) {
    doc.setTextColor(10, 10, 10);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('TOTAL A PAGAR', margin, y);
    doc.setFontSize(13);
    doc.text(formatGs(factura.total), xRight, y, { align: 'right' });
  }
  y += 4.8;

  // Bloque de avisos (SOLO en ticket térmico 80 mm) según boletas vencidas anteriores del medidor
  const vencidasAnteriores =
    typeof params.boletasVencidasAnteriores === 'number'
      ? params.boletasVencidasAnteriores
      : contarBoletasVencidasAnteriores(params.facturasMedidor, factura);

  let textoAviso: string | null = null;
  if (vencidasAnteriores === 1) {
    textoAviso = 'ÚLTIMO AVISO';
  } else if (vencidasAnteriores >= 2) {
    const fechaDesconexion = factura.periodo_facturado
      ? `${factura.periodo_facturado.trim()}-11`
      : factura.fecha_vencimiento || '--';
    textoAviso = `DESCONEXIÓN: ${fechaDesconexion}`;
  }

  if (textoAviso) {
    y += 1.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    const avisoLines = doc.splitTextToSize(textoAviso.toUpperCase(), contentWidth - 4);
    const boxH = avisoLines.length * 4.2 + 4.2;
    if (!soloMedir) {
      doc.setDrawColor(153, 27, 27);
      doc.setLineWidth(0.45);
      doc.rect(margin, y, contentWidth, boxH);
      doc.setTextColor(153, 27, 27);
      doc.text(avisoLines, pageWidth / 2, y + 5, { align: 'center' });
    }
    y += boxH + 3.5;
  }

  // Bloque de alerta por consumo elevado (si aplica)
  if (factura.alerta_consumo_elevado) {
    y += 1.5;
    const textoConsumoElevado = (
      factura.texto_alerta_consumo ||
      'CONSUMO ELEVADO — Su consumo de este mes es superior al habitual. Puede deberse a una pérdida en su propiedad. Por favor verifique.'
    )
      .trim()
      .toUpperCase();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    const consumoLines = doc.splitTextToSize(textoConsumoElevado, contentWidth - 4);
    const boxConsumoH = consumoLines.length * 3.6 + 4.2;
    if (!soloMedir) {
      doc.setDrawColor(153, 27, 27);
      doc.setLineWidth(0.45);
      doc.rect(margin, y, contentWidth, boxConsumoH);
      doc.setTextColor(153, 27, 27);
      doc.text(consumoLines, pageWidth / 2, y + 4.5, { align: 'center' });
    }
    y += boxConsumoH + 3.5;
  }

  dibujarSeparador(0.3);
  y += 5;

  // 8. Pie de página Institucional
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  const tituloInstLines = doc.splitTextToSize(
    'Pozo Artesiano San Gabriel (de LEO PLACZEK e HIJA)',
    contentWidth
  );
  if (!soloMedir) {
    doc.setTextColor(15, 15, 15);
    doc.text(tituloInstLines, pageWidth / 2, y, { align: 'center' });
  }
  y += tituloInstLines.length * 3.5;

  if (!soloMedir) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(40, 40, 40);
    doc.text("Fracción San Gabriel • Mboi'y - Itauguá", pageWidth / 2, y, { align: 'center' });
  }
  y += 4;

  if (!soloMedir) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(40, 40, 40);
    doc.text('Dudas y consultas:', pageWidth / 2, y, { align: 'center' });
  }
  y += 4.5;

  if (!soloMedir) {
    dibujarWhatsAppYTelefono(doc, pageWidth / 2, y, {
      align: 'center',
      fontSize: 8.5,
      telefono: EMPRESA_LEGAL.whatsapp,
    });
  }
  y += 6;

  return y;
}

/**
 * Genera la Boleta de Facturación en formato de ticket para impresora térmica de 80 mm.
 * Diseño vertical en cascada con alto dinámico en una sola página continua,
 * sin datos fiscales (RUC, Timbrado, Vigencias, Factura N°, IVA 10%, SIN VALOR FISCAL).
 */
export function generarBoletaTermica80mm(params: {
  factura: Factura;
  cliente: Cliente;
  medidor: Medidor;
  detalles?: DetalleFactura[];
  facturasMedidor?: Factura[];
  boletasVencidasAnteriores?: number;
}): jsPDF {
  const measureDoc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, 300],
  });
  const requiredHeight = renderizarContenidoBoletaTermica80mm(measureDoc, params, true);
  const dynamicHeight = Math.max(100, Math.ceil(requiredHeight));

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [80, dynamicHeight],
  });
  renderizarContenidoBoletaTermica80mm(doc, params, false);

  return doc;
}

