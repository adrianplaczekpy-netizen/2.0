/**
 * Supabase Edge Function: contrato-pdf
 * Genera el PDF del contrato de servicio en el entorno serverless Deno de Supabase.
 * Despliegue: supabase functions deploy contrato-pdf
 */

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.118.0";
import { jsPDF } from "https://esm.sh/jspdf@4.2.1";
import { LOGO_PNG_DATA_URL, LOGO_ASPECT_RATIO } from "./logoData.ts";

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

    const formatGs = (monto: number) =>
      `${Math.round(monto || 0).toLocaleString("es-PY").replace(/,/g, ".")} Gs.`;

    const montoMinimo = Number(tarifaVigente?.monto_minimo_consumo ?? 36000);
    const consumoMinM3 = Number(tarifaVigente?.consumo_minimo_m3 ?? 9);
    const precioM3 = Number(tarifaVigente?.precio_m3 ?? 4000);
    const montoMoraFijo = Number(tarifaVigente?.monto_mora_fijo ?? 3000);
    const montoReconexion = Number(tarifaVigente?.monto_reconexion ?? 60000);
    const erssanPct = Number(tarifaVigente?.erssan_porcentaje ?? 2);
    const diaTercera = Number(tarifaVigente?.dia_vencimiento_tercera_boleta ?? 11);

    const timbradoActual = String(tarifaVigente?.timbrado || "").trim() || "19148339";
    const inicioVigActual = String(tarifaVigente?.timbrado_inicio_vigencia || "").trim() || "01/10/2026";
    const finVigActual = String(tarifaVigente?.timbrado_fin_vigencia || "").trim() || "31/10/2027";

    const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
    const pageWidth = 210;
    const pageHeight = 297;
    const margin = 20;
    const contentWidth = pageWidth - margin * 2;
    let y = 14;

    const asegurarEspacio = (altoNecesario: number) => {
      if (y + altoNecesario > pageHeight - 16) {
        doc.addPage();
        y = 18;
      }
    };

    const logoW = 42;
    const logoH = Number((logoW / LOGO_ASPECT_RATIO).toFixed(2));
    doc.addImage(LOGO_PNG_DATA_URL, "PNG", margin, y, logoW, logoH);

    const xLeg = margin + logoW + 4;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.text(`RUC: 3950638-0 — TIMBRADO N°: ${timbradoActual}`, xLeg, y + 3.5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(`Inicio Vigencia: ${inicioVigActual} • Fin Vigencia: ${finVigActual}`, xLeg, y + 7.8);
    doc.text("Fracción San Gabriel • Mboi'y - Itauguá — Regulado por ERSSAN", xLeg, y + 12.1);

    y += logoH + 4;
    doc.setLineWidth(0.4);
    doc.line(margin, y, pageWidth - margin, y);
    y += 7;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text("CONTRATO DE PRESTACIÓN DE SERVICIO DE AGUA POTABLE", pageWidth / 2, y, { align: "center" });
    y += 5;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const fecha = cliente.fecha_alta || new Date().toISOString().split("T")[0];
    doc.text(`Fecha de Emisión: ${fecha} • Contrato N°: CON-${cliente.documento}`, pageWidth / 2, y, { align: "center" });

    y += 8;
    const medidorIdParam = url.searchParams.get("medidorId");
    const medidoresList = cliente.medidores || [];
    const med = medidorIdParam
      ? medidoresList.find((m: any) => m.id === medidorIdParam) || medidoresList[0]
      : medidoresList[0];

    const lote = String(med?.lote || "").trim();
    const manzana = String(med?.manzana || "").trim();
    const cedulaCatastral = String(med?.cedula_catastral || "").trim();

    let segmentoLoteManzana = "";
    if (lote && manzana) {
      segmentoLoteManzana = `, en el Lote N° ${lote} Manzana ${manzana}`;
    } else if (lote) {
      segmentoLoteManzana = `, en el Lote N° ${lote}`;
    } else if (manzana) {
      segmentoLoteManzana = `, en la Manzana ${manzana}`;
    }
    const segmentoCatastral = cedulaCatastral
      ? ` con cuenta corriente catastral N° ${cedulaCatastral}`
      : "";

    const intro = `El señor Leo Placzek e Hija con C.I. N° 1.977.724, en carácter de propietarios y administradores de la empresa abastecedora de agua potable, Pozo Artesiano San Gabriel, Mboi'y - Itauguá, y por la otra parte el usuario señor(a) ${cliente.nombre_completo} con C.I. N° ${cliente.documento}, domiciliado en ${cliente.direccion}${segmentoLoteManzana}${segmentoCatastral}, convienen en celebrar el presente contrato a efecto de contraer responsabilidades civiles.`;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    const introLines = doc.splitTextToSize(intro, contentWidth);
    doc.text(introLines, margin, y);
    y += introLines.length * 4.2 + 4.5;

    const escribirClausula = (titulo: string, parrafos: string[]) => {
      asegurarEspacio(12);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.8);
      doc.text(titulo, margin, y);
      y += 4.2;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.3);
      for (const p of parrafos) {
        const lp = doc.splitTextToSize(p, contentWidth);
        asegurarEspacio(lp.length * 4 + 2);
        doc.text(lp, margin, y);
        y += lp.length * 4 + 1;
      }
      y += 2;
    };

    escribirClausula("CLÁUSULA 1. OBJETO DEL CONTRATO", [
      `Prestación continua del servicio de agua potable en el medidor N° ${med?.numero_medidor || "a ser asignado"} ubicado en ${med?.direccion || cliente.direccion}, bajo normas ERSSAN.`,
    ]);
    escribirClausula("CLÁUSULA 2. CUSTODIA DEL MEDIDOR", [
      "El usuario se obliga a custodiar el medidor instalado y abstenerse de manipular o alterar las conexiones de la red.",
    ]);
    escribirClausula("CLÁUSULA 3. TARIFAS", [
      `• CERO CONSUMO A 0,99 M³: ${formatGs(montoMinimo)} mensuales.`,
      `• CONSUMO DE 1 M³ A ${consumoMinM3} M³: ${formatGs(montoMinimo)} mensuales.`,
      `• M³ EXCEDENTES (desde ${consumoMinM3 + 1} m³): ${formatGs(precioM3)} por cada m³ adicional.`,
      `• Canon ERSSAN: ${erssanPct}% sobre los conceptos facturados.`,
    ]);
    escribirClausula("CLÁUSULA 4. LECTURA Y FACTURACIÓN", [
      "La lectura del consumo se realizará mensualmente con emisión de boleta detallada.",
    ]);
    escribirClausula("CLÁUSULA 5. VENCIMIENTO DE PAGO", [
      `1ra y 2da boleta vencen el último día del mes; la 3ra boleta vence el día ${diaTercera} del mes.`,
    ]);
    escribirClausula("CLÁUSULA 6. MORA", [
      `El atraso en el pago generará un recargo fijo de ${formatGs(montoMoraFijo)} por boleta vencida impaga.`,
    ]);
    escribirClausula("CLÁUSULA 7. PÉRDIDAS INTERNAS", [
      "Las instalaciones posteriores al medidor son responsabilidad exclusiva del usuario.",
    ]);
    escribirClausula("CLÁUSULA 8. SUSPENSIÓN Y RECONEXIÓN", [
      `3 boletas impagas tras el día ${diaTercera} facultan el corte del servicio con mora congelada. Costo de reconexión: ${formatGs(montoReconexion)}.`,
    ]);

    asegurarEspacio(42);
    y += 6;
    doc.text(`Lugar y Fecha: Mboi'y, Itauguá, Paraguay — ${fecha}`, margin, y);
    y += 20;

    const anchoFirma = 65;
    doc.setLineWidth(0.3);
    doc.line(margin + 5, y, margin + 5 + anchoFirma, y);
    doc.line(pageWidth - margin - anchoFirma - 5, y, pageWidth - margin - 5, y);
    y += 4.5;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("POR EL PRESTADOR", margin + 5 + anchoFirma / 2, y, { align: "center" });
    doc.text("POR EL USUARIO", pageWidth - margin - anchoFirma / 2 - 5, y, { align: "center" });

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
