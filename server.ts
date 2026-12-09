/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from 'express';
import path from 'path';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const disableHmr = process.env.DISABLE_HMR === 'true';

app.use(express.json({ limit: '15mb' }));

let dbModulePromise: Promise<typeof import('./src/services/database.js')> | null = null;
function getDbModule() {
  if (!dbModulePromise) {
    dbModulePromise = import('./src/services/database.js');
  }
  return dbModulePromise;
}

let pdfModulePromise: Promise<typeof import('./src/services/pdfService.js')> | null = null;
function getPdfModule() {
  if (!pdfModulePromise) {
    pdfModulePromise = import('./src/services/pdfService.js');
  }
  return pdfModulePromise;
}

// Sincronización de estado desde el frontend (opcional pero asegura paridad total con localStorage)
app.post('/api/sync-db', async (req, res) => {
  try {
    if (req.body && typeof req.body === 'object') {
      const { db } = await getDbModule();
      db.importFullData(req.body);
      return res.json({
        success: true,
        totalFacturas: db.getFullData().facturas.length,
        totalClientes: db.getFullData().clientes.length,
      });
    }
    return res.status(400).json({ error: 'Payload inválido' });
  } catch (error: any) {
    console.error('Error sincronizando DB:', error);
    return res.status(500).json({ error: error.message || 'Error interno' });
  }
});

// Endpoint Server-Side: GET /facturas/:id/pdf (y /api/facturas/:id/pdf)
const handleFacturaPdf = async (req: express.Request, res: express.Response) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ error: 'ID de factura requerido' });
    }

    const [{ db }, { generarBoletaPDF, sanitizarNombreArchivoPdf }] = await Promise.all([
      getDbModule(),
      getPdfModule(),
    ]);

    const data = db.getFacturaPorId(id);
    if (!data) {
      return res.status(404).json({ error: `Factura ${id} no encontrada` });
    }

    const doc = generarBoletaPDF(data);
    const arrayBuffer = doc.output('arraybuffer');
    const buffer = Buffer.from(arrayBuffer);

    const numTag = data.factura.numero_factura || `${data.factura.numero_boleta_medidor || 1}`;
    const filename = sanitizarNombreArchivoPdf(
      `Factura_${numTag}_${data.factura.periodo_facturado}.pdf`
    );

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length.toString());
    res.setHeader('Cache-Control', 'no-store');

    return res.end(buffer);
  } catch (error: any) {
    console.error('Error generando PDF de factura:', error);
    return res.status(500).json({ error: 'No se pudo generar el PDF. Intentá de nuevo.' });
  }
};

app.get('/facturas/:id/pdf', handleFacturaPdf);
app.get('/api/facturas/:id/pdf', handleFacturaPdf);

// Endpoint Server-Side: GET /clientes/:id/contrato/pdf (y /api/clientes/:id/contrato/pdf)
const handleContratoPdf = async (req: express.Request, res: express.Response) => {
  try {
    const { id } = req.params;
    const medidorId = typeof req.query.medidorId === 'string' ? req.query.medidorId : undefined;
    if (!id) {
      return res.status(400).json({ error: 'ID de cliente requerido' });
    }

    const [{ db }, { generarContratoPDF, sanitizarNombreArchivoPdf }] = await Promise.all([
      getDbModule(),
      getPdfModule(),
    ]);

    const data = db.getClienteContratoParaPdf(id, medidorId);
    if (!data) {
      return res.status(404).json({ error: `Cliente o contrato no encontrado para ${id}` });
    }

    const doc = generarContratoPDF(data);
    const arrayBuffer = doc.output('arraybuffer');
    const buffer = Buffer.from(arrayBuffer);

    const filename = sanitizarNombreArchivoPdf(`Contrato_${data.cliente.documento}.pdf`);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length.toString());
    res.setHeader('Cache-Control', 'no-store');

    return res.end(buffer);
  } catch (error: any) {
    console.error('Error generando PDF de contrato:', error);
    return res.status(500).json({ error: 'No se pudo generar el PDF. Intentá de nuevo.' });
  }
};

app.get('/clientes/:id/contrato/pdf', handleContratoPdf);
app.get('/api/clientes/:id/contrato/pdf', handleContratoPdf);

// Health check inmediato sin bloquear en inicialización pesada
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

async function startServer() {
  let viteMiddleware: any = null;
  let viteReadyPromise: Promise<void> | null = null;

  if (process.env.NODE_ENV === 'production') {
    app.use(express.static('dist'));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  } else {
    viteReadyPromise = (async () => {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: !disableHmr,
          ws: disableHmr ? false : undefined,
          watch: disableHmr ? null : {},
        },
        appType: 'spa',
      });
      viteMiddleware = vite.middlewares;
    })();

    viteReadyPromise.catch((err) => {
      console.error('Failed to initialize Vite middleware:', err);
      process.exit(1);
    });

    app.use(async (req, res, next) => {
      if (!viteMiddleware && viteReadyPromise) {
        await viteReadyPromise;
      }
      if (viteMiddleware) {
        return viteMiddleware(req, res, next);
      }
      return next();
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[AguateríaPY Server] Running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
