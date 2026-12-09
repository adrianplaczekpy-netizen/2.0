/**
 * Supabase Edge Function: contrato-pdf
 * Genera el PDF del contrato de servicio en el entorno serverless Deno de Supabase.
 * Despliegue: supabase functions deploy contrato-pdf
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.118.0";
import { jsPDF } from "https://esm.sh/jspdf@4.2.1";
import {
  LOGO_CONTRATO_PNG_DATA_URL,
  LOGO_CONTRATO_ASPECT_RATIO,
} from "./contratoLogoData.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const clienteId = url.searchParams.get("id") || url.pathname.split("/").pop();

    if (!clienteId) {
      return new Response(JSON.stringify({ error: "Parámetro 'id' requerido" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabase = createClient(supabaseUrl, supabaseKey);

    const { data: cliente, error: errCli } = await supabase
      .from("clientes")
      .select("*, contratos(*), medidores(*)")
      .or(`id.eq.${clienteId},documento.eq.${clienteId}`)
      .single();

    if (errCli || !cliente) {
      return new Response(JSON.stringify({ error: `Cliente ${clienteId} no encontrado` }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: tarifaVigente } = await supabase
      .from("tarifas")
      .select("*")
      .order("vigente_desde", { ascending: false })
      .order("fecha_creacion", { ascending: false })
      .limit(1)
      .maybeSingle();

    const fmtMonto = (monto: number) =>
      Math.round(Number(monto) || 0).toLocaleString("es-PY").replace(/,/g, ".");

    const montoMinimoTxt = fmtMonto(Number(tarifaVigente?.monto_minimo_consumo ?? 36000));
    const consumoMinM3 = Math.round(Number(tarifaVigente?.consumo_minimo_m3 ?? 9));
    const precioM3Txt = fmtMonto(Number(tarifaVigente?.precio_m3 ?? 4000));
    const montoMoraTxt = fmtMonto(Number(tarifaVigente?.monto_mora_fijo ?? 3000));
    const montoReconexionTxt = fmtMonto(Number(tarifaVigente?.monto_reconexion ?? 60000));

    // Oficio 8.5 x 13 pulgadas (215.9 x 330.2 mm)
    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: [215.9, 330.2] });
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

    const logoContratoW = 28;
    const logoContratoH = Number((logoContratoW / LOGO_CONTRATO_ASPECT_RATIO).toFixed(2));
    doc.addImage(
      LOGO_CONTRATO_PNG_DATA_URL,
      "PNG",
      contentCenterX - logoContratoW / 2,
      y,
      logoContratoW,
      logoContratoH
    );
    y += logoContratoH + 5;

    doc.setTextColor(0, 0, 0);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(17.5);
    doc.text("CONTRATO PRIVADO", contentCenterX, y, { align: "center" });
    y += 6.8;

    doc.setFontSize(11.3);
    const subtitleLines = doc.splitTextToSize(
      "Contrato Privado entre una Empresa Abastecedora de Agua Potable y un Usuario.",
      contentWidth - 8
    ) as string[];
    for (const sLine of subtitleLines) {
      doc.text(sLine, contentCenterX, y, { align: "center" });
      y += 5;
    }
    y += 3;

    interface SegmentoTexto {
      text: string;
      bold?: boolean;
    }

    const bodyFontSize = 10.55;
    const bodyLineHeightFactor = 1.23;

    const escribirParrafoSegmentos = (
      segmentos: SegmentoTexto[],
      options?: { fontSize?: number; gapAfter?: number; justify?: boolean; lineHeightFactor?: number }
    ) => {
      const fontSize = options?.fontSize ?? bodyFontSize;
      const gapAfter = options?.gapAfter ?? 2.3;
      const justify = options?.justify ?? true;
      const lineHeightFactor = options?.lineHeightFactor ?? bodyLineHeightFactor;
      const lineHeight = Number(((fontSize * lineHeightFactor * 25.4) / 72).toFixed(2));

      doc.setFontSize(fontSize);
      doc.setFont("helvetica", "normal");
      const spaceWidth = doc.getTextWidth(" ");

      const palabras: Array<{ text: string; bold: boolean; width: number }> = [];
      let pegadoAlAnterior = false;

      for (const seg of segmentos) {
        const bold = Boolean(seg.bold);
        doc.setFont("helvetica", bold ? "bold" : "normal");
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
            palabras.push({ text: parte, bold, width: doc.getTextWidth(parte) });
          }
          pegadoAlAnterior = true;
        }
        if (seg.text.length > 0 && /\s$/.test(seg.text)) {
          pegadoAlAnterior = false;
        }
      }

      if (palabras.length === 0) return;

      const lines: Array<Array<{ text: string; bold: boolean; width: number }>> = [];
      let currentLine: Array<{ text: string; bold: boolean; width: number }> = [];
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
      if (currentLine.length > 0) lines.push(currentLine);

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
          doc.setFont("helvetica", w.bold ? "bold" : "normal");
          doc.setFontSize(fontSize);
          doc.text(w.text, cursorX, y);
          cursorX += w.width + (k < lineWords.length - 1 ? wordGap : 0);
        }
        y += lineHeight;
      }
      y += gapAfter;
    };

    const medidorIdParam = url.searchParams.get("medidorId");
    const medidoresList = cliente.medidores || [];
    const med = medidorIdParam
      ? medidoresList.find((m: any) => m.id === medidorIdParam) || medidoresList[0]
      : medidoresList[0];

    const documentoCliente = String(cliente.documento || "--").trim();
    const lote = String(med?.lote || "").trim();
    const manzana = String(med?.manzana || "").trim();
    const cedulaCatastral = String(med?.cedula_catastral || "").trim();

    const segmentosIntro: SegmentoTexto[] = [
      {
        text: "El señor Leo Placzek e Hija con C.I. N° 1.977.724, en carácter de propietarios y administradores de la empresa abastecedora de agua potable, Pozo Artesiano San Gabriel, Mboi'y- Itauguá, y por la otra parte el usuario señor(a) ",
      },
      { text: String(cliente.nombre_completo || "--").trim(), bold: true },
      { text: " con C.I. N° " },
      { text: documentoCliente, bold: true },
      { text: ", domiciliado " },
      { text: String(cliente.direccion || med?.direccion || "--").trim(), bold: true },
    ];
    if (lote && manzana) {
      segmentosIntro.push({ text: " en lote N° " });
      segmentosIntro.push({ text: lote, bold: true });
      segmentosIntro.push({ text: " manzana " });
      segmentosIntro.push({ text: manzana, bold: true });
    } else if (lote) {
      segmentosIntro.push({ text: " en lote N° " });
      segmentosIntro.push({ text: lote, bold: true });
    } else if (manzana) {
      segmentosIntro.push({ text: " en manzana " });
      segmentosIntro.push({ text: manzana, bold: true });
    }
    if (cedulaCatastral) {
      segmentosIntro.push({ text: " con cuenta corriente catastral N° " });
      segmentosIntro.push({ text: cedulaCatastral, bold: true });
    }
    segmentosIntro.push({
      text: " convienen en celebrar el presente contrato a efecto de contraer responsabilidades civiles.",
    });
    escribirParrafoSegmentos(segmentosIntro, { fontSize: bodyFontSize, gapAfter: 3.4 });

    asegurarEspacio(7);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.9);
    doc.text("LOS REGLAMENTOS:", marginLeft, y);
    y += 5.4;

    escribirParrafoSegmentos([
      { text: "1°)", bold: true },
      {
        text: " La Aguateria San Gabriel se compromete a garantizar que el usuario reciba agua potable de forma permanente y sin cortes en su domicilio. Este compromiso solo cesará si la propiedad es abandonada o no registra consumo durante más de un año a partir de la fecha de suscripción del contrato.",
      },
    ]);
    escribirParrafoSegmentos([
      { text: "2°)", bold: true },
      { text: " La conexión a la red de agua potable costará: al contado Gs " },
      { text: "1.600.000", bold: true },
      { text: " o entrega Gs. " },
      { text: "300.000", bold: true },
      { text: " y " },
      { text: "20", bold: true },
      { text: " cuotas mensuales de Gs " },
      { text: "80.000.", bold: true },
    ]);

    asegurarEspacio(21);
    const lineH = Number(((bodyFontSize * bodyLineHeightFactor * 25.4) / 72).toFixed(2));
    doc.setFontSize(bodyFontSize);
    doc.setFont("helvetica", "bold");
    doc.text("3°)", marginLeft, y);
    const ancho3 = doc.getTextWidth("3°) ");
    doc.setFont("helvetica", "normal");
    doc.text("LAS TARIFAS:", marginLeft + ancho3, y);
    y += lineH;

    doc.setFont("helvetica", "bold");
    for (const lt of [
      `“CERO CONSUMO A 0,99 M³ ........................ ${montoMinimoTxt} GS. (MANTENIMIENTO)”`,
      `“CONSUMO DE 1 M³ A ${consumoMinM3} M³ ................... ${montoMinimoTxt} GS.”`,
      `“M³ EXCEDENTES ....................... ${precioM3Txt} GS.”`,
    ]) {
      const sub = doc.splitTextToSize(lt, contentWidth) as string[];
      asegurarEspacio(sub.length * lineH);
      doc.text(sub, marginLeft, y);
      y += sub.length * lineH;
    }
    y += 2.3;

    escribirParrafoSegmentos([
      { text: "4°)", bold: true },
      { text: " De acuerdo a los reajustes económicos nacionales, se produzcan nuestros reajustes también." },
    ]);
    escribirParrafoSegmentos([
      { text: "5°)", bold: true },
      {
        text: " El pago por el consumo mensual será abonado desde el 1 al 10 de cada mes en oficina de aguateria San Gabriel, Mboi'y-Itauguá, previa entrega de las facturas a domicilio de los usuarios.",
      },
    ]);
    escribirParrafoSegmentos([
      { text: "6°)", bold: true },
      { text: " Por atraso en el pago hay recargo de " },
      { text: montoMoraTxt, bold: true },
      { text: " Gs." },
    ]);
    escribirParrafoSegmentos([
      { text: "7°)", bold: true },
      { text: " No se permite suministrar agua a propiedades que no pertenezcan a esta instalación." },
    ]);
    escribirParrafoSegmentos([
      { text: "8°)", bold: true },
      {
        text: " La aguateria optará por suspensión del suministro de agua a los usuarios morosos con un atraso en el pago de ",
      },
      { text: "100", bold: true },
      { text: " (cien) días, con previo aviso de " },
      { text: "7", bold: true },
      { text: " (siete) días por escrito. Costo de suspensión Gs. " },
      { text: "30.000", bold: true },
      { text: " Costo de reconexión " },
      { text: montoReconexionTxt, bold: true },
      { text: " Gs." },
    ]);
    escribirParrafoSegmentos([
      { text: "9°)", bold: true },
      {
        text: " La empresa aguatera bajo ningún concepto devolverá el monto abonado por conexión a la red de agua potable, a usuarios que abandonara su predio.",
      },
    ]);
    escribirParrafoSegmentos([
      { text: "10°)", bold: true },
      {
        text: " La empresa aguatera a fin de garantizar su conducta a los usuarios pone en aval: su trabajo y equipos instalados quedando sobre entendidos por averias, tempestades climáticas, sin suministro de corriente eléctrica proveniente de ANDE etc.. que para un buen suministro de agua potable el propietario del predio debe contar con un tanque de agua de reserva.",
      },
    ]);
    escribirParrafoSegmentos([
      { text: "11°)", bold: true },
      { text: ' La instalación del agua ("nicho") debe ser fuera del terreno y tener libre acceso para trabajos.' },
    ]);
    escribirParrafoSegmentos([
      { text: "12°)", bold: true },
      { text: " El nicho solo lo manipula personal autorizado por la aguateria, de no respetar se cobrará multa." },
    ]);
    escribirParrafoSegmentos([
      { text: "13°)", bold: true },
      { text: " Instalación clandestina o robo del agua tendrá inmediata suspensión y multa." },
    ]);
    escribirParrafoSegmentos([
      { text: "14°)", bold: true },
      {
        text: " Circunstancias ajenas a la aguateria que comprometan la integridad del suministro tal y como se instalaron serán remunerados por el propietario o inquilinato del terreno.",
      },
    ]);
    escribirParrafoSegmentos([
      { text: "15°)", bold: true },
      {
        text: " Abonar el agua corresponde pagar el total de la boleta, siendo así quede un remanente se cobrará dicho monto al siguiente período de facturación más recargo por mora.",
      },
    ]);
    escribirParrafoSegmentos(
      [
        { text: "16°)", bold: true },
        {
          text: " Cualquier causa, razón o circunstancia no prevista en el presente contrato-documento, las partes se comprometen a solucionarlo en forma pacífica y amistosa. En prueba de conformidad y aceptación de ambas partes, se firma en dos ejemplares el presente documento.",
        },
      ],
      { gapAfter: 3.4 }
    );

    const mesesMayus = [
      "ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO",
      "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE",
    ];
    const ahora = new Date();
    escribirParrafoSegmentos(
      [
        { text: "Itauguá, a los " },
        { text: String(ahora.getDate()), bold: true },
        { text: " días de " },
        { text: mesesMayus[ahora.getMonth()], bold: true },
        { text: " del " },
        { text: `${ahora.getFullYear()}.`, bold: true },
      ],
      { fontSize: bodyFontSize, justify: false, gapAfter: 3.5 }
    );

    asegurarEspacio(35);
    const yInicioFirmas = y + 2.5;
    const anchoLinea = 55;
    const xCentroIzq = marginLeft + anchoLinea / 2;
    const xCentroMedio = contentCenterX;
    const xCentroDer = pageWidth - marginRight - anchoLinea / 2;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.6);
    doc.text("Firma:", xCentroIzq, yInicioFirmas, { align: "center" });
    doc.text("Sello:", xCentroMedio, yInicioFirmas, { align: "center" });
    doc.text("Firma:", xCentroDer, yInicioFirmas, { align: "center" });

    doc.addImage(
      LOGO_CONTRATO_PNG_DATA_URL,
      "PNG",
      xCentroMedio - logoContratoW / 2,
      yInicioFirmas + 2.8,
      logoContratoW,
      logoContratoH
    );

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.4);
    doc.text("Administración de Aguatería", xCentroIzq, yInicioFirmas + 4.6, { align: "center" });
    doc.text("Usuario – Propietario de Predio", xCentroDer, yInicioFirmas + 4.6, { align: "center" });

    const yLinea = y + 28.5;
    doc.setLineWidth(0.35);
    doc.line(marginLeft, yLinea, marginLeft + anchoLinea, yLinea);
    doc.line(pageWidth - marginRight - anchoLinea, yLinea, pageWidth - marginRight, yLinea);
    doc.text("C.I.P. N° 1.977.724", xCentroIzq, yLinea + 4.4, { align: "center" });

    const prefijoCip = "C.I.P. N°";
    doc.setFont("helvetica", "normal");
    const anchoPrefijoCip = doc.getTextWidth(prefijoCip);
    const espacioCip = Math.max(doc.getTextWidth(" "), 1.2);
    doc.setFont("helvetica", "bold");
    const anchoDocUsuario = doc.getTextWidth(documentoCliente);
    const xCipUsuario = xCentroDer - (anchoPrefijoCip + espacioCip + anchoDocUsuario) / 2;
    doc.setFont("helvetica", "normal");
    doc.text(prefijoCip, xCipUsuario, yLinea + 4.4);
    doc.setFont("helvetica", "bold");
    doc.text(documentoCliente, xCipUsuario + anchoPrefijoCip + espacioCip, yLinea + 4.4);

    const pdfBuffer = doc.output("arraybuffer");
    return new Response(pdfBuffer, {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="Contrato_${cliente.documento}.pdf"`,
      },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || "Error interno generando contrato" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
