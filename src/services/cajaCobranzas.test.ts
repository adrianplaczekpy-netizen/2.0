/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { db } from './database';
import { AuthProvider } from '../context/AuthContext';
import { CajaCobranzasView } from '../components/CajaCobranzasView';

const CLIENTE_ID = '11111111-1111-4111-8111-111111111111';
const MEDIDOR_ID = '22222222-2222-4222-8222-222222222222';
const CAJERO_ID = '33333333-3333-4333-8333-333333333333';
const FACTURA_ID = '44444444-4444-4444-8444-444444444444';

function createCajaSupabaseMock(options?: {
  failPagoInsert?: string | null;
  failDetalleRls?: boolean;
  medidorEstadoInicial?: 'activo' | 'moroso' | 'pendiente_corte' | 'cortado';
  facturaEstadoInicial?: 'pendiente' | 'vencida';
  facturaTotal?: number;
}) {
  const totalInicial = options?.facturaTotal ?? 55080;
  let failPagoInsert = options?.failPagoInsert ?? null;
  const failDetalleRls = Boolean(options?.failDetalleRls);
  const rpcCalls: { fn: string; args: any }[] = [];

  const tables: Record<string, any[]> = {
    tarifas: [
      {
        id: 'tar-1',
        precio_m3: 4000,
        consumo_minimo_m3: 9,
        monto_minimo_consumo: 36000,
        monto_mora_fijo: 3000,
        monto_reconexion: 60000,
        erssan_porcentaje: 2,
        dia_vencimiento_boletas_normales: 'ultimo_dia_mes',
        dia_vencimiento_tercera_boleta: 11,
        umbral_alerta_consumo: 3,
        texto_alerta_consumo: 'CONSUMO ELEVADO',
        max_numero_medidor: 1000,
        vigente_desde: '2026-01-01',
      },
    ],
    clientes: [
      {
        id: CLIENTE_ID,
        nombre_completo: 'María González',
        documento: '4567890',
        direccion: 'Av. Mariscal López 450',
        telefono: '0981222333',
        email: 'maria@example.com',
        fecha_alta: '2026-01-05',
      },
    ],
    medidores: [
      {
        id: MEDIDOR_ID,
        numero_medidor: 1,
        cliente_id: CLIENTE_ID,
        direccion: 'Av. Mariscal López 450',
        zona: 'Centro',
        estado: options?.medidorEstadoInicial ?? 'moroso',
        lectura_inicial: 0,
        fecha_instalacion: '2026-01-05',
      },
    ],
    contratos: [],
    lecturas: [],
    facturas: [
      {
        id: FACTURA_ID,
        medidor_id: MEDIDOR_ID,
        cliente_id: CLIENTE_ID,
        periodo_consumo: '2026-10',
        periodo_facturado: '2026-11',
        fecha_emision: '2026-11-01',
        fecha_vencimiento: '2026-11-30',
        estado: options?.facturaEstadoInicial ?? 'vencida',
        total: totalInicial,
        saldo_pendiente: totalInicial,
        monto_pagado: 0,
        es_tercera_boleta: false,
        alerta_consumo_elevado: false,
        numero_boleta_medidor: 1,
        lectura_anterior: 0,
        lectura_actual: 12,
        consumo_m3: 12,
      },
    ],
    detalle_factura: [],
    pagos: [],
    cargos_pendientes: [],
    planes_financiamiento: [],
    usuarios: [
      {
        id: CAJERO_ID,
        nombre_completo: 'Lic. Ramona Benítez',
        email: 'cobrador@aguateria.py',
        rol: 'cobrador',
      },
    ],
  };

  // Simula el trigger PostgreSQL procesar_pago_factura()
  const aplicarTriggerProcesarPago = (facturaId: string, fechaPago: string) => {
    const factura = tables.facturas.find((f) => f.id === facturaId);
    if (!factura) return;

    const totalPagado = tables.pagos
      .filter((p) => p.factura_id === facturaId)
      .reduce((acc, p) => acc + Number(p.monto), 0);

    const saldoRestante = Math.max(0, Number(factura.total) - totalPagado);
    factura.monto_pagado = totalPagado;
    factura.saldo_pendiente = saldoRestante;

    if (saldoRestante === 0) {
      factura.estado = 'pagada';
      factura.fecha_pago = fechaPago;
    } else if (factura.estado === 'vencida' || factura.estado === 'pendiente') {
      factura.estado = 'pendiente';
    }

    const medidor = tables.medidores.find((m) => m.id === factura.medidor_id);
    if (medidor && medidor.estado !== 'cortado' && medidor.estado !== 'retirado') {
      const vencidas = tables.facturas.filter(
        (f) => f.medidor_id === medidor.id && f.estado === 'vencida'
      ).length;
      medidor.estado = vencidas === 0 ? 'activo' : vencidas >= 3 ? 'pendiente_corte' : 'moroso';
    }
  };

  const makeBuilder = (tableName: string) => {
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    let isSingle = false;
    const filters: { col: string; val: any }[] = [];

    const execute = async () => {
      if (op === 'insert') {
        if (tableName === 'detalle_factura' && failDetalleRls) {
          return {
            data: null,
            error: {
              code: '42501',
              message: 'new row violates row-level security policy for table "detalle_factura"',
            },
          };
        }
        if (tableName === 'pagos' && failPagoInsert) {
          return { data: null, error: { message: failPagoInsert } };
        }
        const rows = Array.isArray(payload) ? payload : [payload];
        for (const r of rows) {
          tables[tableName].push({ ...r });
          if (tableName === 'pagos') {
            aplicarTriggerProcesarPago(r.factura_id, r.fecha_pago);
          }
        }
        return { data: isSingle ? rows[0] : rows, error: null };
      }

      if (op === 'update') {
        const matched = tables[tableName].filter((row) =>
          filters.every((f) => row[f.col] === f.val)
        );
        for (const row of matched) {
          Object.assign(row, payload);
        }
        return { data: isSingle ? matched[0] ?? null : matched, error: null };
      }

      if (op === 'delete') {
        tables[tableName] = tables[tableName].filter(
          (row) => !filters.every((f) => row[f.col] === f.val)
        );
        return { data: null, error: null };
      }

      let rows = [...(tables[tableName] || [])];
      if (filters.length > 0) {
        rows = rows.filter((row) => filters.every((f) => row[f.col] === f.val));
      }
      return { data: isSingle ? rows[0] ?? null : rows, error: null };
    };

    const builder: any = {
      select() {
        return builder;
      },
      insert(data: any) {
        op = 'insert';
        payload = data;
        return builder;
      },
      update(data: any) {
        op = 'update';
        payload = data;
        return builder;
      },
      delete() {
        op = 'delete';
        return builder;
      },
      eq(col: string, val: any) {
        filters.push({ col, val });
        return builder;
      },
      order() {
        return builder;
      },
      limit() {
        return builder;
      },
      maybeSingle() {
        isSingle = true;
        return builder;
      },
      then(resolve: (val: any) => void, reject?: (err: any) => void) {
        return execute().then(resolve, reject);
      },
    };
    return builder;
  };

  return {
    tables,
    rpcCalls,
    setFailPagoInsert(msg: string | null) {
      failPagoInsert = msg;
    },
    client: {
      auth: {
        async getSession() {
          return {
            data: {
              session: { user: { id: CAJERO_ID, email: 'cobrador@aguateria.py' } },
            },
            error: null,
          };
        },
      },
      from(tableName: string) {
        return makeBuilder(tableName);
      },
      async rpc(fnName: string, args: any) {
        rpcCalls.push({ fn: fnName, args });
        if (fnName === 'aplicar_mora_dinamica_factura') {
          const factura = tables.facturas.find((f) => f.id === args.p_factura_id);
          if (!factura) {
            return { data: null, error: { message: 'Factura no encontrada' } };
          }
          const detsFactura = tables.detalle_factura.filter((d) => d.factura_id === factura.id);
          const tieneDeudaAnt = detsFactura.some(
            (d) => d.concepto === 'deuda_anterior' && Number(d.monto) > 0
          );
          const yaTiene = detsFactura.some((d) => {
            if (d.concepto !== 'mora' || Number(d.monto) <= 0) return false;
            const desc = String(d.descripcion || '');
            if (/vencimiento|pago fuera de t[eé]rmino/i.test(desc)) return true;
            if (/\bboletas?\b|acumulada/i.test(desc)) return false;
            return !tieneDeudaAnt;
          });
          if (!yaTiene) {
            tables.detalle_factura.push({
              id: `rpc-det-${tables.detalle_factura.length + 1}`,
              factura_id: factura.id,
              concepto: 'mora',
              descripcion: args.p_descripcion || 'Recargo por mora (pago fuera de término)',
              monto: args.p_monto_mora,
            });
            factura.total = Number(factura.total) + Number(args.p_monto_mora);
            factura.saldo_pendiente = Number(factura.saldo_pendiente) + Number(args.p_monto_mora);
          }
          return { data: null, error: null };
        }
        return { data: null, error: null };
      },
    },
  };
}

test('1. Cobro total exitoso en Caja → factura pagada en Supabase, medidor activo y saldo 0', async () => {
  db.clearData();
  const mock = createCajaSupabaseMock({
    facturaTotal: 55080,
    facturaEstadoInicial: 'vencida',
    medidorEstadoInicial: 'moroso',
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const res = await db.registrarCobroAsync({
    facturaId: FACTURA_ID,
    monto: 55080,
    metodoPago: 'efectivo',
    cobradorId: CAJERO_ID,
    cobradorNombre: 'Lic. Ramona Benítez',
    clientOverride: mock.client,
  });

  assert.equal(res.saldoRestante, 0);
  assert.equal(res.factura?.estado, 'pagada');
  assert.equal(res.factura?.monto_pagado, 55080);
  assert.equal(res.medidorPasoAActivo, true);
  assert.equal(res.estadoMedidorActualizado, 'activo');

  // Verificar estado persistido en Supabase
  assert.equal(mock.tables.pagos.length, 1);
  assert.equal(mock.tables.pagos[0].monto, 55080);
  assert.equal(mock.tables.facturas[0].estado, 'pagada');
  assert.equal(mock.tables.facturas[0].saldo_pendiente, 0);
  assert.equal(mock.tables.facturas[0].monto_pagado, 55080);
  assert.equal(mock.tables.medidores[0].estado, 'activo');
});

test('2. Cobro parcial en Caja → factura pendiente con saldo_pendiente actualizado en Supabase', async () => {
  db.clearData();
  const mock = createCajaSupabaseMock({
    facturaTotal: 36720,
    facturaEstadoInicial: 'pendiente',
    medidorEstadoInicial: 'activo',
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const res = await db.registrarCobroAsync({
    facturaId: FACTURA_ID,
    monto: 20000,
    metodoPago: 'transferencia',
    cobradorId: CAJERO_ID,
    cobradorNombre: 'Lic. Ramona Benítez',
    clientOverride: mock.client,
  });

  assert.equal(res.saldoRestante, 16720);
  assert.equal(res.factura?.estado, 'pendiente');
  assert.equal(res.factura?.monto_pagado, 20000);
  assert.equal(mock.tables.facturas[0].estado, 'pendiente');
  assert.equal(mock.tables.facturas[0].saldo_pendiente, 16720);
  assert.equal(mock.tables.facturas[0].monto_pagado, 20000);
});

test('3. Fallo en registrarCobroAsync → lanza error y NO modifica factura, medidor ni pagos en memoria', async () => {
  db.clearData();
  const mock = createCajaSupabaseMock({
    facturaTotal: 55080,
    facturaEstadoInicial: 'vencida',
    medidorEstadoInicial: 'moroso',
    failPagoInsert: 'new row violates row-level security policy for table "pagos"',
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  await assert.rejects(
    () =>
      db.registrarCobroAsync({
        facturaId: FACTURA_ID,
        monto: 55080,
        metodoPago: 'efectivo',
        cobradorId: CAJERO_ID,
        clientOverride: mock.client,
      }),
    /Error registrando pago en Supabase/
  );

  // Estado local en memoria NO debe haberse tocado
  const detalle = db.getMedidorDetalle(MEDIDOR_ID);
  assert.ok(detalle && detalle.medidor);
  assert.equal(detalle.medidor.estado, 'moroso');
  assert.equal(detalle.facturas[0].estado, 'vencida');
  assert.equal(detalle.facturas[0].saldo_pendiente, 55080);
  assert.equal(detalle.facturas[0].monto_pagado, 0);
  assert.equal(db.getFullData().pagos.length, 0);
  assert.equal(mock.tables.pagos.length, 0);
});

test('4. Recargar la app después de un cobro (clearData + loadFromSupabase) → el cobro persiste', async () => {
  db.clearData();
  const mock = createCajaSupabaseMock({
    facturaTotal: 55080,
    facturaEstadoInicial: 'vencida',
    medidorEstadoInicial: 'moroso',
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  await db.registrarCobroAsync({
    facturaId: FACTURA_ID,
    monto: 25000,
    metodoPago: 'cheque',
    cobradorId: CAJERO_ID,
    cobradorNombre: 'Lic. Ramona Benítez',
    clientOverride: mock.client,
  });

  // Simular F5 / recarga completa desde Supabase
  db.clearData();
  assert.equal(db.getFullData().pagos.length, 0);

  const recarga = await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  assert.equal(recarga.ok, true);

  const detalle = db.getMedidorDetalle(MEDIDOR_ID);
  assert.ok(detalle);
  assert.equal(detalle.facturas[0].estado, 'pendiente');
  assert.equal(detalle.facturas[0].monto_pagado, 25000);
  assert.equal(detalle.facturas[0].saldo_pendiente, 30080);
  assert.equal(db.getPagosPorFactura(FACTURA_ID).length, 1);
  assert.equal(db.getPagosPorFactura(FACTURA_ID)[0].monto, 25000);
});

test('5. Cobro con mora dinámica → inserta concepto mora en detalle_factura, actualiza total y paga saldo completo', async () => {
  db.clearData();
  const mock = createCajaSupabaseMock({
    facturaTotal: 55080,
    facturaEstadoInicial: 'vencida',
    medidorEstadoInicial: 'moroso',
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const res = await db.registrarCobroAsync({
    facturaId: FACTURA_ID,
    monto: 58080,
    metodoPago: 'efectivo',
    fechaPago: '2026-12-05',
    cobradorId: CAJERO_ID,
    cobradorNombre: 'Lic. Ramona Benítez',
    aplicarMoraDinamica: true,
    moraDinamica: 3000,
    fechaReferencia: '2026-12-05',
    clientOverride: mock.client,
  });

  assert.equal(res.saldoRestante, 0);
  assert.equal(res.factura?.total, 58080);
  assert.equal(res.factura?.monto_pagado, 58080);
  assert.equal(res.factura?.estado, 'pagada');
  assert.equal(res.estadoMedidorActualizado, 'activo');

  // Persistencia en Supabase
  assert.equal(mock.tables.detalle_factura.length, 1);
  assert.equal(mock.tables.detalle_factura[0].concepto, 'mora');
  assert.equal(mock.tables.detalle_factura[0].descripcion, 'Recargo por mora (vencimiento 2026-11)');
  assert.equal(mock.tables.detalle_factura[0].monto, 3000);
  assert.equal(mock.tables.facturas[0].total, 58080);
  assert.equal(mock.tables.facturas[0].saldo_pendiente, 0);
  assert.equal(mock.tables.facturas[0].monto_pagado, 58080);
  assert.equal(mock.tables.pagos[0].monto, 58080);
});

test('6. Si falla el insert de pagos tras aplicar mora dinámica → revierte detalle_factura y total de factura', async () => {
  db.clearData();
  const mock = createCajaSupabaseMock({
    facturaTotal: 55080,
    facturaEstadoInicial: 'vencida',
    medidorEstadoInicial: 'moroso',
    failPagoInsert: 'duplicate key value violates unique constraint',
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  await assert.rejects(
    () =>
      db.registrarCobroAsync({
        facturaId: FACTURA_ID,
        monto: 58080,
        metodoPago: 'efectivo',
        fechaPago: '2026-12-05',
        cobradorId: CAJERO_ID,
        aplicarMoraDinamica: true,
        moraDinamica: 3000,
        fechaReferencia: '2026-12-05',
        clientOverride: mock.client,
      }),
    /Error registrando pago en Supabase/
  );

  assert.equal(mock.tables.detalle_factura.length, 0);
  assert.equal(mock.tables.facturas[0].total, 55080);
  assert.equal(mock.tables.facturas[0].saldo_pendiente, 55080);
  assert.equal(db.getFacturaPorId(FACTURA_ID)?.factura.total, 55080);
  assert.equal(db.getFacturaPorId(FACTURA_ID)?.detalles.length, 0);
});

test('7. Cobrador con RLS en detalle_factura usa fallback RPC aplicar_mora_dinamica_factura y completa el cobro', async () => {
  db.clearData();
  const mock = createCajaSupabaseMock({
    facturaTotal: 55080,
    facturaEstadoInicial: 'vencida',
    medidorEstadoInicial: 'moroso',
    failDetalleRls: true,
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const res = await db.registrarCobroAsync({
    facturaId: FACTURA_ID,
    monto: 58080,
    metodoPago: 'transferencia',
    fechaPago: '2026-12-05',
    cobradorId: CAJERO_ID,
    aplicarMoraDinamica: true,
    moraDinamica: 3000,
    fechaReferencia: '2026-12-05',
    clientOverride: mock.client,
  });

  assert.equal(mock.rpcCalls.length, 1);
  assert.equal(mock.rpcCalls[0].fn, 'aplicar_mora_dinamica_factura');
  assert.equal(res.factura?.total, 58080);
  assert.equal(res.saldoRestante, 0);
  assert.equal(mock.tables.detalle_factura.length, 1);
  assert.equal(mock.tables.facturas[0].estado, 'pagada');
});

test('8. Medidor 530 con mora de Octubre en boleta de Noviembre → RPC de cobrador aplica mora de Noviembre (+3.000 Gs.) en Diciembre', async () => {
  db.clearData();
  const mock = createCajaSupabaseMock({
    facturaTotal: 77234,
    facturaEstadoInicial: 'vencida',
    medidorEstadoInicial: 'moroso',
    failDetalleRls: true,
  });

  // Simular detalle consolidado de Noviembre que ya trae deuda y mora de Octubre
  mock.tables.detalle_factura.push(
    {
      id: 'det-cons',
      factura_id: FACTURA_ID,
      concepto: 'consumo_agua',
      descripcion: 'Consumo de agua (mínimo 9 m³)',
      monto: 36000,
    },
    {
      id: 'det-deuda-oct',
      factura_id: FACTURA_ID,
      concepto: 'deuda_anterior',
      descripcion: 'Deuda anterior (período 2026-10)',
      monto: 36720,
    },
    {
      id: 'det-mora-oct',
      factura_id: FACTURA_ID,
      concepto: 'mora',
      descripcion: 'Recargo por mora (1 boleta × 3.000)',
      monto: 3000,
    },
    {
      id: 'det-erssan',
      factura_id: FACTURA_ID,
      concepto: 'erssan',
      descripcion: 'ERSSAN 2%',
      monto: 1514,
    }
  );

  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const res = await db.registrarCobroAsync({
    facturaId: FACTURA_ID,
    monto: 80234,
    metodoPago: 'efectivo',
    fechaPago: '2026-12-09',
    cobradorId: CAJERO_ID,
    aplicarMoraDinamica: true,
    moraDinamica: 3000,
    fechaReferencia: '2026-12-09',
    clientOverride: mock.client,
  });

  assert.equal(mock.rpcCalls.length, 1);
  assert.equal(mock.rpcCalls[0].args.p_descripcion, 'Recargo por mora (vencimiento 2026-11)');
  assert.equal(res.factura?.total, 80234);
  assert.equal(res.saldoRestante, 0);
  assert.equal(mock.tables.facturas[0].estado, 'pagada');
  const morasPersistidas = mock.tables.detalle_factura.filter((d) => d.concepto === 'mora');
  assert.equal(morasPersistidas.length, 2);
  assert.ok(morasPersistidas.some((d) => d.descripcion === 'Recargo por mora (vencimiento 2026-11)'));
});

test('9. Navegación Medidores -> Cobrar -> CajaCobranzasView selecciona automáticamente el medidor indicado (ej. Medidor 157)', () => {
  db.clearData();

  const cli4 = db.agregarCliente({
    nombre_completo: 'Titular Medidor Cuatro',
    documento: '4004004',
    direccion: 'Zona Centro 4',
    telefono: '0981000004',
    email: 'm4@example.com',
  });
  db.agregarMedidor({
    cliente_id: cli4.id,
    numero_medidor: 4,
    fecha_instalacion: '2026-01-01',
    direccion: 'Zona Centro 4',
    zona: 'Centro',
    latitud: -25.39,
    longitud: -57.38,
    estado: 'activo',
  });

  const cli157 = db.agregarCliente({
    nombre_completo: 'Titular Medidor Ciento Cincuenta y Siete',
    documento: '1571571',
    direccion: 'Zona San Gabriel 157',
    telefono: '0981000157',
    email: 'm157@example.com',
  });
  const med157 = db.agregarMedidor({
    cliente_id: cli157.id,
    numero_medidor: 157,
    fecha_instalacion: '2026-01-01',
    direccion: 'Zona San Gabriel 157',
    zona: 'SAN GABRIEL',
    latitud: -25.391,
    longitud: -57.381,
    estado: 'moroso',
  });

  // Sin initialMedidorId: muestra el primero disponible (Medidor N° 4)
  const htmlSinId = renderToStaticMarkup(
    React.createElement(AuthProvider, null, React.createElement(CajaCobranzasView))
  );
  assert.ok(htmlSinId.includes('Medidor N° 4'));
  assert.ok(htmlSinId.includes('Titular Medidor Cuatro'));

  // Con initialMedidorId = med157.id: abre directamente en Medidor N° 157 y filtra buscador a "157"
  const htmlConId = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      null,
      React.createElement(CajaCobranzasView, {
        initialMedidorId: med157.id,
        onClearInitialMedidor: () => {},
      })
    )
  );
  assert.ok(htmlConId.includes('Medidor N° 157'));
  assert.ok(htmlConId.includes('Titular Medidor Ciento Cincuenta y Siete'));
  assert.ok(htmlConId.includes('value="157"'));
  assert.ok(!htmlConId.includes('Titular Medidor Cuatro'));

  // Verificar cableado completo en App.tsx, MedidoresView.tsx y CajaCobranzasView.tsx
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  const medSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MedidoresView.tsx'), 'utf8');
  const cajaSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CajaCobranzasView.tsx'), 'utf8');
  assert.match(appSrc, /medidorIdParaCobrar/);
  assert.match(appSrc, /setMedidorIdParaCobrar\(medidorId\)/);
  assert.match(appSrc, /initialMedidorId=\{medidorIdParaCobrar\}/);
  assert.match(appSrc, /onClearInitialMedidor=/);
  assert.match(medSrc, /onGoToCaja\(m\.id\)/);
  assert.match(cajaSrc, /onClearInitialMedidor\?\.\(\)/);
});

test('10. CajaCobranzasView ordena Datos del Medidor arriba -> Historial de Pagos en el medio -> Boletas abajo, y descarga Ticket 80mm en la lista de boletas', () => {
  db.clearData();

  const cli = db.agregarCliente({
    nombre_completo: 'Titular Orden Caja',
    documento: '9988776',
    direccion: 'Calle Principal 123',
    telefono: '0981998877',
    email: 'orden@example.com',
  });
  const med = db.agregarMedidor({
    cliente_id: cli.id,
    numero_medidor: 321,
    fecha_instalacion: '2026-01-01',
    direccion: 'Calle Principal 123',
    zona: 'Centro',
    latitud: -25.39,
    longitud: -57.38,
    estado: 'activo',
  });

  const html = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      null,
      React.createElement(CajaCobranzasView, {
        initialMedidorId: med.id,
        onClearInitialMedidor: () => {},
      })
    )
  );

  // 1) Datos del Medidor intactos (Titular, C.I., Dirección, Zona, Deuda Total)
  assert.ok(html.includes('Titular del Contrato'));
  assert.ok(html.includes('C.I. / RUC:'));
  assert.ok(html.includes('Dirección del Medidor'));
  assert.ok(html.includes('Zona: Centro'));
  assert.ok(html.includes('Deuda Total:'));

  // 2) Layout responsivo (1/3 izquierda Datos del Medidor, 2/3 derecha Historial arriba + Boletas abajo) y orden DOM para móvil
  assert.ok(html.includes('grid grid-cols-1 lg:grid-cols-3'), 'Debe usar grid responsivo 1 columna móvil / 3 columnas desktop');
  assert.ok(html.includes('lg:col-span-1'), 'Datos del Medidor debe ocupar 1/3 a la izquierda en desktop');
  assert.ok(html.includes('lg:col-span-2'), 'Historial de Pagos + Boletas deben ocupar 2/3 a la derecha en desktop');

  const idxDatos = html.indexOf('Unidad de Medición');
  const idxDeuda = html.indexOf('Deuda Total:');
  const idxHistorial = html.indexOf('Historial de Pagos — Medidor N° 321');
  const idxBoletas = html.indexOf('Boletas del Medidor N° 321');

  assert.ok(idxDatos > -1, 'Debe renderizar Datos del Medidor');
  assert.ok(idxDeuda > idxDatos, 'Deuda Total debe estar dentro de Datos del Medidor');
  assert.ok(idxHistorial > idxDeuda, 'Historial de Pagos debe ir después de Datos del Medidor');
  assert.ok(idxBoletas > idxHistorial, 'Lista de Boletas debe ir debajo del Historial de Pagos');

  // 3) Lista de boletas en CajaCobranzasView debe usar generarBoletaTermica80mm (no generarBoletaPDF)
  const cajaSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CajaCobranzasView.tsx'), 'utf8');
  assert.equal(cajaSrc.includes('generarBoletaPDF'), false, 'CajaCobranzasView no debe importar ni llamar a generarBoletaPDF (A4)');
  assert.ok(cajaSrc.includes('generarBoletaTermica80mm'), 'handleDescargarBoleta debe generar el Ticket de 80mm');
  assert.ok(cajaSrc.includes('Ticket_80mm_'), 'Nombre de descarga debe corresponder al ticket de 80mm');
});

test('11. CajaCobranzasView handleConfirmarCobro imprime SOLO el PDF generado en iframe oculto (normal y Concepto Personalizado) sin usar window.print()', async () => {
  const cajaSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CajaCobranzasView.tsx'), 'utf8');

  const confirmarMatch = cajaSrc.match(
    /const handleConfirmarCobro = async \(\) => \{[\s\S]*?\n  \};/
  );
  assert.ok(confirmarMatch, 'Debe existir handleConfirmarCobro en CajaCobranzasView.tsx');
  const confirmarBody = confirmarMatch![0];

  assert.equal(
    confirmarBody.includes('window.print'),
    false,
    'handleConfirmarCobro NO debe llamar a window.print() para evitar imprimir la pantalla'
  );
  assert.equal(
    confirmarBody.includes('descargarPdfDocumento'),
    false,
    'handleConfirmarCobro NO debe descargar el archivo PDF al confirmar con auto-impresión'
  );
  assert.match(confirmarBody, /construirDocComprobanteActual\s*\(\s*nuevoComprobante/);
  assert.match(confirmarBody, /doc\.output\(\s*['"]blob['"]\s*\)/);
  assert.match(confirmarBody, /URL\.createObjectURL\(\s*blob\s*\)/);
  assert.match(confirmarBody, /document\.createElement\(\s*['"]iframe['"]\s*\)/);
  assert.match(confirmarBody, /iframe\.contentWindow\?\.focus\(\)/);
  assert.match(confirmarBody, /iframe\.contentWindow\?\.print\(\)/);
  assert.match(confirmarBody, /removeChild\(\s*iframe\s*\)/);
  assert.match(confirmarBody, /URL\.revokeObjectURL\(\s*blobUrl\s*\)/);

  // Verificar que construirDocComprobanteActual soporta tanto cobro normal como Concepto Personalizado con generarComprobantePagoPDF
  const construirMatch = cajaSrc.match(
    /const construirDocComprobanteActual = \([\s\S]*?\n  \};/
  );
  assert.ok(construirMatch, 'Debe existir construirDocComprobanteActual');
  const construirBody = construirMatch![0];
  assert.match(construirBody, /generarComprobantePagoPDF\s*\(\{/);
  assert.match(construirBody, /esConceptoPersonalizado:\s*comp\.esConceptoPersonalizado/);
  assert.match(construirBody, /conceptoPersonalizado:\s*comp\.conceptoPersonalizado/);

  // Verificar generación real de Blob PDF A5 para cobro normal y concepto personalizado
  const { generarComprobantePagoPDF } = await import('./pdfService');
  const clienteDemo = {
    id: CLIENTE_ID,
    nombre_completo: 'María González',
    documento: '4567890',
    direccion: 'Av. Mariscal López 450',
    telefono: '0981222333',
    email: 'maria@example.com',
    fecha_alta: '2026-01-05',
  };
  const medidorDemo = {
    id: MEDIDOR_ID,
    numero_medidor: 12,
    cliente_id: CLIENTE_ID,
    direccion: 'Av. Mariscal López 450',
    zona: 'Centro',
    latitud: -25.39,
    longitud: -57.38,
    estado: 'activo' as const,
    fecha_instalacion: '2026-01-05',
    fecha_corte: null,
    mora_congelada: 0,
  };
  const facturaDemo = {
    id: FACTURA_ID,
    medidor_id: MEDIDOR_ID,
    cliente_id: CLIENTE_ID,
    periodo_consumo: '2026-10',
    periodo_facturado: '2026-11',
    fecha_emision: '2026-11-01',
    fecha_vencimiento: '2026-11-30',
    estado: 'pagada' as const,
    total: 55080,
    saldo_pendiente: 0,
    monto_pagado: 55080,
    es_tercera_boleta: false,
    alerta_consumo_elevado: false,
    numero_boleta_medidor: 1,
    lectura_anterior: 0,
    lectura_actual: 12,
    consumo_m3: 12,
    detalles: [],
  };

  const docNormal = generarComprobantePagoPDF({
    factura: facturaDemo,
    cliente: clienteDemo,
    medidor: medidorDemo,
    numeroRecibo: '001-002-0000123',
    montoAbonado: 55080,
    metodoPago: 'efectivo',
    cobradorNombre: 'Lic. Ramona Benítez',
    saldoRestante: 0,
    tipoComprobante: 'factura_legal',
    esConceptoPersonalizado: false,
  });
  const blobNormal = docNormal.output('blob');
  assert.ok(blobNormal.size > 500, 'PDF normal debe generar blob no vacío');

  const docPersonalizado = generarComprobantePagoPDF({
    factura: null,
    cliente: clienteDemo,
    medidor: medidorDemo,
    numeroRecibo: '001-002-0001',
    montoAbonado: 85000,
    metodoPago: 'efectivo',
    cobradorNombre: 'Lic. Ramona Benítez',
    saldoRestante: 0,
    tipoComprobante: 'recibo_sin_valor_fiscal',
    esConceptoPersonalizado: true,
    conceptoPersonalizado: 'Reparación de cañería',
  });
  const blobPersonalizado = docPersonalizado.output('blob');
  assert.ok(blobPersonalizado.size > 500, 'PDF concepto personalizado debe generar blob no vacío');
});

test('12. CajaCobranzasView unifica botón Cobrar de boletas con Registrar Reconexión cuando medidor.estado === cortado', () => {
  db.clearData();

  const cli = db.agregarCliente({
    nombre_completo: 'Cliente Medidor Cortado',
    documento: '7771112',
    direccion: 'Av. Principal 99',
    telefono: '0981777111',
    email: 'cortado@example.com',
  });
  const med = db.agregarMedidor({
    cliente_id: cli.id,
    numero_medidor: 615,
    fecha_instalacion: '2026-01-01',
    direccion: 'Av. Principal 99',
    zona: 'Centro',
    latitud: -25.39,
    longitud: -57.38,
    estado: 'cortado',
  });
  med.mora_congelada = 6000;

  db.getFullData().facturas.push({
    id: 'fac-cortado-615',
    medidor_id: med.id,
    cliente_id: cli.id,
    periodo_consumo: '2026-10',
    periodo_facturado: '2026-11',
    fecha_emision: '2026-11-01',
    fecha_vencimiento: '2026-11-30',
    estado: 'vencida',
    total: 139289,
    saldo_pendiente: 139289,
    saldo: 139289,
    monto_pagado: 0,
    es_tercera_boleta: true,
    alerta_consumo_elevado: false,
    numero_boleta_medidor: 1,
  });

  const html = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      null,
      React.createElement(CajaCobranzasView, {
        initialMedidorId: med.id,
        onClearInitialMedidor: () => {},
      })
    )
  );

  // Liquidación sin doble mora: 139.289 + 60.000 = 199.289 + ERSSAN 3.986 = 203.275 Gs.
  assert.ok(html.includes('MEDIDOR CORTADO'));
  assert.ok(html.includes('203.275 Gs.'), 'Total Liquidación debe ser 203.275 Gs. sin doble mora');
  assert.ok(html.includes('Registrar reconexión'));
  assert.ok(html.includes('Cobrar / Reconexión'));

  const cajaSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/CajaCobranzasView.tsx'), 'utf8');
  // Tanto abrirModalCobro como el botón de la lista de boletas deben abrir setModalReconexionOpen(true) si estado === 'cortado'
  assert.match(
    cajaSrc,
    /const abrirModalCobro = \(factura: Factura\) => \{[\s\S]*?if \(medidorActual\?\.medidor\?\.estado === 'cortado'\) \{[\s\S]*?setModalReconexionOpen\(true\);[\s\S]*?return;[\s\S]*?\}/
  );
  assert.match(
    cajaSrc,
    /if \(medidorActual\.medidor\?\.estado === 'cortado'\) \{[\s\S]*?setModalReconexionOpen\(true\);[\s\S]*?\} else \{[\s\S]*?abrirModalCobro\(f\);[\s\S]*?\}/
  );
});

