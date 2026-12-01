/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { db } from './database';
import {
  obtenerMesSiguienteYYYYMM,
  calcularPlanCuotaConexion,
  extraerAnticipoDePlan,
} from './facturacionHelpers';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const COLUMNAS_MEDIDORES = new Set([
  'id',
  'cliente_id',
  'numero_medidor',
  'direccion',
  'zona',
  'latitud',
  'longitud',
  'fecha_instalacion',
  'estado',
  'fecha_corte',
  'mora_congelada',
  'lote',
  'manzana',
  'cedula_catastral',
  'created_at',
]);

const CLIENTE_ID = '11111111-1111-4111-8111-111111111111';
const MEDIDOR_1_ID = '22222222-2222-4222-8222-222222222221';
const FACTURA_1_ID = '33333333-3333-4333-8333-333333333331';

function createStatefulSupabaseMock(options?: { withFacturaForMedidor1?: boolean }) {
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
        nombre_completo: 'Carlos Benítez',
        documento: '4567890',
        direccion: 'Calle San José 123',
        telefono: '0981444555',
        email: 'carlos@example.com',
        fecha_alta: '2026-01-01',
      },
    ],
    medidores: [
      {
        id: MEDIDOR_1_ID,
        cliente_id: CLIENTE_ID,
        numero_medidor: 1,
        direccion: 'Calle San José 123',
        zona: 'San José',
        latitud: -25.34,
        longitud: -57.51,
        fecha_instalacion: '2026-01-05',
        estado: 'activo',
        fecha_corte: null,
        mora_congelada: 0,
      },
    ],
    contratos: [],
    lecturas: [],
    facturas: options?.withFacturaForMedidor1
      ? [
          {
            id: FACTURA_1_ID,
            medidor_id: MEDIDOR_1_ID,
            cliente_id: CLIENTE_ID,
            periodo_consumo: '2026-10',
            periodo_facturado: '2026-11',
            fecha_emision: '2026-11-01',
            fecha_vencimiento: '2026-11-30',
            estado: 'pendiente',
            total: 40800,
            saldo_pendiente: 40800,
            monto_pagado: 0,
            es_tercera_boleta: false,
            alerta_consumo_elevado: false,
            numero_boleta_medidor: 1,
            lectura_anterior: 0,
            lectura_actual: 10,
            consumo_m3: 10,
          },
        ]
      : [],
    detalle_factura: [],
    pagos: [],
    cargos_pendientes: [],
    planes_financiamiento: [],
    usuarios: [],
  };

  let failInsert: { message: string; code?: string } | null = null;
  let failUpdate: { message: string; code?: string } | null = null;
  let failDelete: { message: string; code?: string } | null = null;
  let throwNetworkOnInsert: Error | null = null;
  let throwNetworkOnDelete: Error | null = null;
  let rlsZeroRowsOnUpdate = false;

  const validateMedidorRow = (payload: Record<string, any>, isInsert: boolean) => {
    for (const key of Object.keys(payload)) {
      if (!COLUMNAS_MEDIDORES.has(key)) {
        return { message: `Could not find the '${key}' column of 'medidores'`, code: 'PGRST204' };
      }
    }
    if (isInsert) {
      if (!UUID_REGEX.test(payload.id) || !UUID_REGEX.test(payload.cliente_id)) {
        return { message: 'invalid input syntax for type uuid', code: '22P02' };
      }
      if (payload.numero_medidor < 1 || payload.numero_medidor > 1000) {
        return {
          message: 'new row for relation "medidores" violates check constraint "medidores_numero_medidor_check"',
          code: '23514',
        };
      }
      if (tables.medidores.some((m) => m.numero_medidor === payload.numero_medidor)) {
        return {
          message: 'duplicate key value violates unique constraint "medidores_numero_medidor_key"',
          code: '23505',
        };
      }
    }
    return null;
  };

  const makeBuilder = (tableName: string) => {
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    const filters: { col: string; val: any }[] = [];
    let limitCount: number | null = null;

    const execute = async () => {
      if (op === 'insert') {
        if (throwNetworkOnInsert) throw throwNetworkOnInsert;
        if (failInsert) return { data: null, error: failInsert };
        const rows = Array.isArray(payload) ? payload : [payload];
        for (const r of rows) {
          if (tableName === 'medidores') {
            const err = validateMedidorRow(r, true);
            if (err) return { data: null, error: err };
          }
          tables[tableName].push({ ...r });
        }
        return { data: rows, error: null };
      }

      if (op === 'update') {
        if (failUpdate) return { data: null, error: failUpdate };
        if (rlsZeroRowsOnUpdate) return { data: [], error: null };
        if (tableName === 'medidores') {
          const err = validateMedidorRow(payload, false);
          if (err) return { data: null, error: err };
        }
        const matched = tables[tableName].filter((row) =>
          filters.every((f) => row[f.col] === f.val)
        );
        for (const row of matched) {
          Object.assign(row, payload);
        }
        return { data: matched, error: null };
      }

      if (op === 'delete') {
        if (throwNetworkOnDelete) throw throwNetworkOnDelete;
        if (failDelete) return { data: null, error: failDelete };
        const matched = tables[tableName].filter((row) =>
          filters.every((f) => row[f.col] === f.val)
        );
        tables[tableName] = tables[tableName].filter(
          (row) => !filters.every((f) => row[f.col] === f.val)
        );
        return { data: matched, error: null };
      }

      let rows = [...(tables[tableName] || [])];
      if (filters.length > 0) {
        rows = rows.filter((row) => filters.every((f) => row[f.col] === f.val));
      }
      if (limitCount !== null) {
        rows = rows.slice(0, limitCount);
      }
      return { data: rows, error: null };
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
      limit(n: number) {
        limitCount = n;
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
    setFailInsert(err: { message: string; code?: string } | null) {
      failInsert = err;
    },
    setFailUpdate(err: { message: string; code?: string } | null) {
      failUpdate = err;
    },
    setFailDelete(err: { message: string; code?: string } | null) {
      failDelete = err;
    },
    setThrowNetworkOnInsert(err: Error | null) {
      throwNetworkOnInsert = err;
    },
    setThrowNetworkOnDelete(err: Error | null) {
      throwNetworkOnDelete = err;
    },
    setRlsZeroRowsOnUpdate(v: boolean) {
      rlsZeroRowsOnUpdate = v;
    },
    client: {
      auth: {
        async getSession() {
          return {
            data: { session: { user: { id: 'admin-user-1', email: 'admin@example.com' } } },
            error: null,
          };
        },
      },
      from(tableName: string) {
        return makeBuilder(tableName);
      },
    },
  };
}

test('1. Crear medidor exitoso espera INSERT en Supabase y persiste tras recargar', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const nuevo = await db.agregarMedidorAsync(
    {
      cliente_id: CLIENTE_ID,
      numero_medidor: 85,
      fecha_instalacion: '2026-11-21',
      direccion: 'Calle Palma 450',
      zona: 'Centro',
      latitud: -25.3412,
      longitud: -57.5123,
      estado: 'activo',
    },
    { clientOverride: mock.client }
  );

  assert.match(nuevo.id, UUID_REGEX);
  assert.equal(nuevo.numero_medidor, 85);
  assert.equal(mock.tables.medidores.length, 2);

  // Recarga completa desde Supabase
  db.clearData();
  assert.equal(db.getMedidoresParaMapa().length, 0);
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const medidorRecargado = db.getMedidorPorNumero(85);
  assert.ok(medidorRecargado);
  assert.equal(medidorRecargado!.id, nuevo.id);
  assert.equal(medidorRecargado!.direccion, 'Calle Palma 450');
  assert.equal(medidorRecargado!.zona, 'Centro');
});

test('2. Número de medidor duplicado rechaza con error claro y no muta estado local', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // Caso A: duplicado detectado localmente
  await assert.rejects(
    () =>
      db.agregarMedidorAsync(
        {
          cliente_id: CLIENTE_ID,
          numero_medidor: 1,
          fecha_instalacion: '2026-11-21',
          direccion: 'Otra calle 999',
          zona: 'Centro',
          latitud: -25.34,
          longitud: -57.51,
          estado: 'activo',
        },
        { clientOverride: mock.client }
      ),
    /Ya existe un medidor con ese número/
  );
  assert.equal(db.getMedidoresParaMapa().length, 1);

  // Caso B: unique constraint 23505 devuelto por Supabase
  mock.setFailInsert({
    message: 'duplicate key value violates unique constraint "medidores_numero_medidor_key"',
    code: '23505',
  });
  await assert.rejects(
    () =>
      db.agregarMedidorAsync(
        {
          cliente_id: CLIENTE_ID,
          numero_medidor: 22,
          fecha_instalacion: '2026-11-21',
          direccion: 'Otra calle 999',
          zona: 'Centro',
          latitud: -25.34,
          longitud: -57.51,
          estado: 'activo',
        },
        { clientOverride: mock.client }
      ),
    /Ya existe un medidor con ese número/
  );
  assert.equal(db.getMedidoresParaMapa().length, 1);
});

test('3. Número fuera de rango (0 o 1001) rechaza con error de rango y no muta estado', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  for (const numInvalido of [0, 1001, -5]) {
    await assert.rejects(
      () =>
        db.agregarMedidorAsync(
          {
            cliente_id: CLIENTE_ID,
            numero_medidor: numInvalido,
            fecha_instalacion: '2026-11-21',
            direccion: 'Calle Sin Nombre',
            zona: 'Centro',
            latitud: -25.34,
            longitud: -57.51,
            estado: 'activo',
          },
          { clientOverride: mock.client }
        ),
      /El número de medidor debe estar entre 1 y 1000/
    );
  }
  assert.equal(mock.tables.medidores.length, 1);
  assert.equal(db.getMedidoresParaMapa().length, 1);
});

test('4. Número con decimales, letras o ceros a la izquierda rechaza y no muta estado', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  for (const entradaInvalida of ['12.5', 'MED-10', '05', 'abc']) {
    await assert.rejects(
      () =>
        db.agregarMedidorAsync(
          {
            cliente_id: CLIENTE_ID,
            numero_medidor: entradaInvalida,
            fecha_instalacion: '2026-11-21',
            direccion: 'Calle Prueba',
            zona: 'Centro',
            latitud: -25.34,
            longitud: -57.51,
            estado: 'activo',
          },
          { clientOverride: mock.client }
        ),
      /número entero|ceros a la izquierda/i
    );
  }
  assert.equal(mock.tables.medidores.length, 1);
  assert.equal(db.getMedidoresParaMapa().length, 1);
});

test('5. Editar medidor (actualizarMedidorAsync) persiste en Supabase y no muta estado si falla', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // Fallo RLS o de red -> mantiene valores anteriores
  mock.setRlsZeroRowsOnUpdate(true);
  await assert.rejects(
    () =>
      db.actualizarMedidorAsync(
        MEDIDOR_1_ID,
        { direccion: 'Cambio rechazado', zona: 'Reducto', estado: 'retirado' },
        { clientOverride: mock.client }
      ),
    /No se pudo actualizar el medidor/
  );
  assert.equal(db.getMedidorPorNumero(1)?.direccion, 'Calle San José 123');
  assert.equal(db.getMedidorPorNumero(1)?.estado, 'activo');

  // Actualización exitosa -> persiste tras recargar
  mock.setRlsZeroRowsOnUpdate(false);
  const actualizado = await db.actualizarMedidorAsync(
    MEDIDOR_1_ID,
    {
      direccion: 'Av. Mcal. López 880',
      zona: 'Centro',
      latitud: -25.3455,
      longitud: -57.5188,
      estado: 'retirado',
    },
    { clientOverride: mock.client }
  );

  assert.equal(actualizado.direccion, 'Av. Mcal. López 880');
  assert.equal(actualizado.estado, 'retirado');

  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  const recargado = db.getMedidorPorNumero(1);
  assert.equal(recargado?.direccion, 'Av. Mcal. López 880');
  assert.equal(recargado?.zona, 'Centro');
  assert.equal(recargado?.estado, 'retirado');
});

test('6. Eliminar medidor SIN facturas persiste en Supabase y falla limpio si cae la red', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock({ withFacturaForMedidor1: false });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // Red caída -> error y NO elimina localmente
  mock.setThrowNetworkOnDelete(new TypeError('Failed to fetch'));
  await assert.rejects(
    () => db.eliminarMedidorAsync(MEDIDOR_1_ID, { clientOverride: mock.client }),
    /No se pudo eliminar el medidor: .*Failed to fetch/
  );
  assert.equal(db.getMedidoresParaMapa().length, 1);
  assert.equal(mock.tables.medidores.length, 1);

  // Red OK -> elimina en Supabase y tras recarga sigue eliminado
  mock.setThrowNetworkOnDelete(null);
  const ok = await db.eliminarMedidorAsync(MEDIDOR_1_ID, { clientOverride: mock.client });
  assert.equal(ok, true);
  assert.equal(db.getMedidoresParaMapa().length, 0);
  assert.equal(mock.tables.medidores.length, 0);

  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  assert.equal(db.getMedidoresParaMapa().length, 0);
});

test('7. Eliminar medidor CON facturas asociadas bloquea con mensaje exacto y conserva el medidor', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock({ withFacturaForMedidor1: true });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  await assert.rejects(
    () => db.eliminarMedidorAsync(MEDIDOR_1_ID, { clientOverride: mock.client }),
    /No se puede eliminar un medidor con facturas\. Cambialo a estado 'retirado' en su lugar\./
  );
  assert.equal(db.getMedidoresParaMapa().length, 1);
  assert.equal(mock.tables.medidores.length, 1);

  // También si facturas no estuviera en memoria local pero sí en Supabase
  db.clearData();
  const mockSinFacturaLocal = createStatefulSupabaseMock({ withFacturaForMedidor1: false });
  await db.loadFromSupabase({ clientOverride: mockSinFacturaLocal.client, force: true });
  await assert.rejects(
    () => db.eliminarMedidorAsync(MEDIDOR_1_ID, { clientOverride: mock.client }),
    /No se puede eliminar un medidor con facturas\. Cambialo a estado 'retirado' en su lugar\./
  );
  assert.equal(mock.tables.medidores.length, 1);
});

test('8. Crear medidor desde Mapa con fallo de red NO agrega pin al mapa y mantiene modal abierto con error', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const pinsAntes = db.getMedidoresParaMapa().length;
  mock.setThrowNetworkOnInsert(new TypeError('Failed to fetch'));

  await assert.rejects(
    () =>
      db.agregarMedidorAsync(
        {
          cliente_id: CLIENTE_ID,
          numero_medidor: 99,
          fecha_instalacion: '2026-11-21',
          direccion: 'Lote 14 - Mapa',
          zona: 'San José',
          latitud: -25.342211,
          longitud: -57.511122,
          estado: 'activo',
        },
        { clientOverride: mock.client }
      ),
    /No se pudo registrar el medidor: .*Failed to fetch/
  );

  // El pin NO se agrega a getMedidoresParaMapa ni a la base
  assert.equal(db.getMedidoresParaMapa().length, pinsAntes);
  assert.equal(db.getMedidorPorNumero(99), null);
  assert.equal(mock.tables.medidores.length, pinsAntes);

  // Verificar que MapaMedidoresView y MedidoresView usan *Async y ClientesView ya no usa alert()
  const mapaSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MapaMedidoresView.tsx'), 'utf8');
  const medidoresSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MedidoresView.tsx'), 'utf8');
  const clientesSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ClientesView.tsx'), 'utf8');

  assert.match(mapaSrc, /await db\.agregarMedidorAsync\(/);
  assert.equal(/db\.agregarMedidor\(/.test(mapaSrc), false);
  assert.match(medidoresSrc, /await db\.agregarMedidorAsync\(/);
  assert.match(medidoresSrc, /await db\.actualizarMedidorAsync\(/);
  assert.match(medidoresSrc, /await db\.eliminarMedidorAsync\(/);
  assert.equal(/\balert\(/.test(clientesSrc), false);
});

test('9. Helpers puros: obtenerMesSiguienteYYYYMM y calcularPlanCuotaConexion calculan y validan cuotas', () => {
  assert.equal(obtenerMesSiguienteYYYYMM(new Date(2026, 10, 30)), '2026-12');
  assert.equal(obtenerMesSiguienteYYYYMM(new Date(2026, 11, 15)), '2027-01');

  const conAnticipo = calcularPlanCuotaConexion({
    montoTotal: '200000',
    anticipo: '50000',
    cantidadCuotas: '6',
    periodoInicio: '2026-12',
  });
  assert.equal(conAnticipo.valido, true);
  assert.equal(conAnticipo.montoTotal, 200000);
  assert.equal(conAnticipo.anticipo, 50000);
  assert.equal(conAnticipo.saldoFinanciado, 150000);
  assert.equal(conAnticipo.cantidadCuotas, 6);
  assert.equal(conAnticipo.montoCuota, 25000);
  assert.match(conAnticipo.descripcion, /Anticipo: 50\.000 Gs\./);

  const sinAnticipo = calcularPlanCuotaConexion({
    montoTotal: 180000,
    anticipo: '',
    cantidadCuotas: 3,
    periodoInicio: '2027-01',
  });
  assert.equal(sinAnticipo.valido, true);
  assert.equal(sinAnticipo.montoCuota, 60000);

  const anticipoMayorIgual = calcularPlanCuotaConexion({
    montoTotal: 200000,
    anticipo: 200000,
    cantidadCuotas: 6,
    periodoInicio: '2026-12',
  });
  assert.equal(anticipoMayorIgual.valido, false);
  assert.match(anticipoMayorIgual.error || '', /menor al monto total/i);

  const cuotasInvalidas = calcularPlanCuotaConexion({
    montoTotal: 200000,
    anticipo: 0,
    cantidadCuotas: 0,
    periodoInicio: '2026-12',
  });
  assert.equal(cuotasInvalidas.valido, false);
});

test('10. agregarMedidorAsync con planCuotaConexion persiste plan, expone en getMedidorDetalle y revierte si falla plan', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  const ADMIN_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  mock.client.auth.getSession = async () => ({
    data: { session: { user: { id: ADMIN_UUID, email: 'admin@example.com' } } },
    error: null,
  });

  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const nuevo = await db.agregarMedidorAsync(
    {
      cliente_id: CLIENTE_ID,
      numero_medidor: 50,
      fecha_instalacion: '2026-11-30',
      direccion: 'Lote 50 - Fracción San Gabriel',
      zona: 'San Gabriel',
      latitud: -25.35,
      longitud: -57.39,
      estado: 'activo',
    },
    {
      clientOverride: mock.client,
      planCuotaConexion: {
        montoTotal: 200000,
        anticipo: 50000,
        cantidadCuotas: 6,
        periodoInicio: '2026-12',
      },
    }
  );

  assert.equal(nuevo.numero_medidor, 50);
  assert.equal(mock.tables.planes_financiamiento.length, 1);
  const planDb = mock.tables.planes_financiamiento[0];
  assert.equal(planDb.medidor_id, nuevo.id);
  assert.equal(planDb.tipo, 'cuota_conexion');
  assert.equal(planDb.estado, 'activo');
  assert.equal(planDb.monto_total, 200000);
  assert.equal(planDb.cantidad_cuotas, 6);
  assert.equal(planDb.monto_cuota, 25000);
  assert.equal(planDb.cuotas_pagadas, 0);
  assert.equal(planDb.periodo_inicio, '2026-12');
  assert.equal(planDb.registrado_por, ADMIN_UUID);

  const detalle = db.getMedidorDetalle(nuevo.id);
  assert.equal(detalle?.planesFinanciamiento.length, 1);
  assert.equal(detalle?.planesFinanciamiento[0].monto_cuota, 25000);

  // Recarga desde Supabase conserva el plan
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  const detalleRecargado = db.getMedidorDetalle(nuevo.id);
  assert.equal(detalleRecargado?.planesFinanciamiento.length, 1);
  assert.equal(detalleRecargado?.planesFinanciamiento[0].estado, 'activo');

  // Si falla el insert del plan en Supabase, limpia el medidor insertado y no muta memoria local
  const origFrom = mock.client.from;
  mock.client.from = (tableName: string) => {
    const builder = origFrom(tableName);
    if (tableName === 'planes_financiamiento') {
      const origInsert = builder.insert.bind(builder);
      builder.insert = (data: any) => {
        origInsert(data);
        builder.then = (resolve: any) =>
          Promise.resolve({ data: null, error: { message: 'RLS plan denied' } }).then(resolve);
        return builder;
      };
    }
    return builder;
  };

  const countBefore = db.getMedidoresParaMapa().length;
  await assert.rejects(
    () =>
      db.agregarMedidorAsync(
        {
          cliente_id: CLIENTE_ID,
          numero_medidor: 51,
          fecha_instalacion: '2026-11-30',
          direccion: 'Lote 51',
          zona: 'San Gabriel',
          latitud: -25.35,
          longitud: -57.39,
          estado: 'activo',
        },
        {
          clientOverride: mock.client,
          planCuotaConexion: {
            montoTotal: 150000,
            anticipo: 0,
            cantidadCuotas: 3,
            periodoInicio: '2026-12',
          },
        }
      ),
    /No se pudo registrar el plan de cuota de conexión: RLS plan denied/
  );
  assert.equal(db.getMedidoresParaMapa().length, countBefore);
  assert.equal(mock.tables.medidores.some((m) => m.numero_medidor === 51), false);
});

test('11. Facturación mensual incluye cuota_conexion del plan y pagar cuotas incrementa hasta completado', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const medidor = await db.agregarMedidorAsync({
    cliente_id: CLIENTE_ID,
    numero_medidor: 77,
    fecha_instalacion: '2026-11-01',
    direccion: 'Lote 77',
    zona: 'San Gabriel',
    latitud: -25.34,
    longitud: -57.51,
    estado: 'activo',
  }, {
    planCuotaConexion: {
      montoTotal: 200000,
      anticipo: 50000,
      cantidadCuotas: 2,
      periodoInicio: '2026-12',
      registradoPor: 'admin',
    },
  });

  // Mes 1 (2026-12): Lectura confirmada -> factura incluye cuota 1 de 2 (75.000)
  db.registrarLectura({
    numeroMedidor: medidor.numero_medidor,
    lecturaActual: 5,
    fechaLectura: '2026-12-01',
    fotoUrl: 'data:image/png;base64,iVBORw0KGgo=',
    estado: 'confirmada',
    registradoPor: 'lector-1',
  });

  const res1 = db.ejecutarFacturacionMensual('2026-12', '2026-12-01');
  const fac1 = res1.facturasGeneradas.find((f) => f.medidor_id === medidor.id);
  assert.ok(fac1);
  const detCuota1 = (fac1.detalles || []).find((d) => d.concepto === 'cuota_conexion');
  assert.ok(detCuota1);
  assert.equal(detCuota1.monto, 75000);
  assert.match(detCuota1.descripcion, /Cuota de conexión \(1 de 2\)/i);

  // Pagar factura 1 -> cuotas_pagadas = 1, estado = 'activo'
  db.registrarCobro({
    facturaId: fac1.id,
    monto: fac1.total,
    metodoPago: 'efectivo',
    cobradorId: 'admin',
  });

  let detalle = db.getMedidorDetalle(medidor.id);
  assert.equal(detalle?.planesFinanciamiento[0].cuotas_pagadas, 1);
  assert.equal(detalle?.planesFinanciamiento[0].estado, 'activo');

  // Mes 2 (2027-01): Lectura confirmada -> factura incluye cuota 2 de 2 (75.000)
  db.registrarLectura({
    numeroMedidor: medidor.numero_medidor,
    lecturaActual: 12,
    fechaLectura: '2027-01-01',
    fotoUrl: 'data:image/png;base64,iVBORw0KGgo=',
    estado: 'confirmada',
    registradoPor: 'lector-1',
  });

  const res2 = db.ejecutarFacturacionMensual('2027-01', '2027-01-01');
  const fac2 = res2.facturasGeneradas.find((f) => f.medidor_id === medidor.id);
  assert.ok(fac2);
  const detCuota2 = (fac2.detalles || []).find((d) => d.concepto === 'cuota_conexion');
  assert.ok(detCuota2);
  assert.equal(detCuota2.monto, 75000);
  assert.match(detCuota2.descripcion, /Cuota de conexión \(2 de 2\)/i);

  // Pagar factura 2 -> cuotas_pagadas = 2, estado = 'completado'
  db.registrarCobro({
    facturaId: fac2.id,
    monto: fac2.total,
    metodoPago: 'efectivo',
    cobradorId: 'admin',
  });

  detalle = db.getMedidorDetalle(medidor.id);
  assert.equal(detalle?.planesFinanciamiento[0].cuotas_pagadas, 2);
  assert.equal(detalle?.planesFinanciamiento[0].estado, 'completado');

  // Mes 3 (2027-02): Plan ya completado -> NO vuelve a cobrar cuota_conexion
  db.registrarLectura({
    numeroMedidor: medidor.numero_medidor,
    lecturaActual: 20,
    fechaLectura: '2027-02-01',
    fotoUrl: 'data:image/png;base64,iVBORw0KGgo=',
    estado: 'confirmada',
    registradoPor: 'lector-1',
  });

  const res3 = db.ejecutarFacturacionMensual('2027-02', '2027-02-01');
  const fac3 = res3.facturasGeneradas.find((f) => f.medidor_id === medidor.id);
  assert.ok(fac3);
  assert.equal((fac3.detalles || []).some((d) => d.concepto === 'cuota_conexion'), false);
});

test('12. MedidoresView contiene el formulario y tarjeta de Cuota de Conexión', () => {
  const medidoresSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MedidoresView.tsx'), 'utf8');
  assert.match(medidoresSrc, /Generar plan de cuota de conexión/);
  assert.match(medidoresSrc, /Monto Total de Conexión/);
  assert.match(medidoresSrc, /Pago Inicial \/ Anticipo/);
  assert.match(medidoresSrc, /Cantidad de Cuotas Restantes/);
  assert.match(medidoresSrc, /Valor de cada cuota:/);
  assert.match(medidoresSrc, /Cuota de Conexión:/);
  assert.match(medidoresSrc, /Cuotas pagadas:/);
});

test('13. actualizarPlanFinanciamientoAsync edita cuando cuotas_pagadas === 0 y bloquea si ya tiene pagos o falla RLS', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  const ADMIN_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  mock.client.auth.getSession = async () => ({
    data: { session: { user: { id: ADMIN_UUID, email: 'admin@example.com' } } },
    error: null,
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const medidor = await db.agregarMedidorAsync(
    {
      cliente_id: CLIENTE_ID,
      numero_medidor: 88,
      fecha_instalacion: '2026-11-30',
      direccion: 'Lote 88',
      zona: 'San Gabriel',
      latitud: -25.35,
      longitud: -57.39,
      estado: 'activo',
    },
    {
      clientOverride: mock.client,
      planCuotaConexion: {
        montoTotal: 200000,
        anticipo: 50000,
        cantidadCuotas: 6,
        periodoInicio: '2026-12',
      },
    }
  );

  const planInicial = db.getMedidorDetalle(medidor.id)!.planesFinanciamiento[0];
  assert.equal(extraerAnticipoDePlan(planInicial), 50000);

  // Editar plan con cuotas_pagadas === 0 -> recalcula monto_cuota y persiste en Supabase
  const actualizado = await db.actualizarPlanFinanciamientoAsync(
    planInicial.id,
    {
      montoTotal: 300000,
      anticipo: 60000,
      cantidadCuotas: 4,
      periodoInicio: '2027-01',
    },
    { clientOverride: mock.client }
  );

  assert.equal(actualizado.monto_total, 300000);
  assert.equal(actualizado.cantidad_cuotas, 4);
  assert.equal(actualizado.monto_cuota, 60000);
  assert.equal(actualizado.periodo_inicio, '2027-01');
  assert.equal(mock.tables.planes_financiamiento[0].monto_cuota, 60000);
  assert.equal(extraerAnticipoDePlan(actualizado), 60000);

  // Recargar desde Supabase conserva la edición
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  const recargado = db.getMedidorDetalle(medidor.id)!.planesFinanciamiento[0];
  assert.equal(recargado.monto_total, 300000);
  assert.equal(recargado.monto_cuota, 60000);

  // Si falla RLS (0 filas actualizadas) rechaza sin mutar memoria
  mock.setRlsZeroRowsOnUpdate(true);
  await assert.rejects(
    () =>
      db.actualizarPlanFinanciamientoAsync(
        recargado.id,
        { montoTotal: 100000, anticipo: 0, cantidadCuotas: 2, periodoInicio: '2027-02' },
        { clientOverride: mock.client }
      ),
    /No se pudo actualizar el plan en Supabase/
  );
  mock.setRlsZeroRowsOnUpdate(false);
  assert.equal(db.getMedidorDetalle(medidor.id)!.planesFinanciamiento[0].monto_total, 300000);

  // Si ya tiene cuotas pagadas -> bloquea edición
  db.getPlanesFinanciamiento()[0].cuotas_pagadas = 1;
  await assert.rejects(
    () =>
      db.actualizarPlanFinanciamientoAsync(
        recargado.id,
        { montoTotal: 100000, anticipo: 0, cantidadCuotas: 2, periodoInicio: '2027-02' },
        { clientOverride: mock.client }
      ),
    /No se puede editar un plan que ya tiene cuotas pagadas/
  );
});

test('14. anularPlanFinanciamientoAsync cambia estado a anulado en Supabase y excluye el plan de futuras boletas', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  const ADMIN_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  mock.client.auth.getSession = async () => ({
    data: { session: { user: { id: ADMIN_UUID, email: 'admin@example.com' } } },
    error: null,
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const medidor = await db.agregarMedidorAsync(
    {
      cliente_id: CLIENTE_ID,
      numero_medidor: 89,
      fecha_instalacion: '2026-11-30',
      direccion: 'Lote 89',
      zona: 'San Gabriel',
      latitud: -25.35,
      longitud: -57.39,
      estado: 'activo',
    },
    {
      clientOverride: mock.client,
      planCuotaConexion: {
        montoTotal: 200000,
        anticipo: 0,
        cantidadCuotas: 4,
        periodoInicio: '2026-12',
      },
    }
  );

  const plan = db.getMedidorDetalle(medidor.id)!.planesFinanciamiento[0];

  // Si Supabase falla al anular, NO muta memoria local
  mock.setFailUpdate({ message: 'Update failed' });
  await assert.rejects(
    () =>
      db.anularPlanFinanciamientoAsync(plan.id, 'Carga errónea', {
        clientOverride: mock.client,
      }),
    /No se pudo anular el plan: Update failed/
  );
  mock.setFailUpdate(null);
  assert.equal(db.getMedidorDetalle(medidor.id)!.planesFinanciamiento[0].estado, 'activo');

  // Anular exitosamente
  const anulado = await db.anularPlanFinanciamientoAsync(plan.id, 'Carga errónea', {
    clientOverride: mock.client,
  });
  assert.equal(anulado.estado, 'anulado');
  assert.equal(anulado.motivo_anulacion, 'Carga errónea');
  assert.equal(mock.tables.planes_financiamiento[0].estado, 'anulado');

  // Recargar desde Supabase conserva estado 'anulado'
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  const recargado = db.getMedidorDetalle(medidor.id)!.planesFinanciamiento[0];
  assert.equal(recargado.estado, 'anulado');

  // Facturar 2026-12 NO debe incluir cuota_conexion del plan anulado
  db.registrarLectura({
    numeroMedidor: medidor.numero_medidor,
    lecturaActual: 5,
    fechaLectura: '2026-12-01',
    fotoUrl: 'data:image/png;base64,iVBORw0KGgo=',
    estado: 'confirmada',
    registradoPor: 'lector-1',
  });
  const res = db.ejecutarFacturacionMensual('2026-12', '2026-12-01');
  const fac = res.facturasGeneradas.find((f) => f.medidor_id === medidor.id);
  assert.ok(fac);
  assert.equal((fac.detalles || []).some((d) => d.concepto === 'cuota_conexion'), false);
});

test('15. MedidoresView expone botones y modales de Editar Plan y Anular Plan', () => {
  const medidoresSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MedidoresView.tsx'), 'utf8');
  assert.match(medidoresSrc, /Editar Plan/);
  assert.match(medidoresSrc, /Anular Plan/);
  assert.match(medidoresSrc, /plan\.cuotas_pagadas > 0/);
  assert.match(medidoresSrc, /Editar Plan de Cuota de Conexión/);
  assert.match(medidoresSrc, /Anular Plan de Financiamiento/);
  assert.match(medidoresSrc, /actualizarPlanFinanciamientoAsync/);
  assert.match(medidoresSrc, /anularPlanFinanciamientoAsync/);
});

test('16. Campos catastrales (lote, manzana, cedula_catastral) persisten en Supabase y se muestran en MedidoresView + contrato PDF', async () => {
  const mock = createStatefulSupabaseMock();
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const creado = await db.agregarMedidorAsync(
    {
      cliente_id: CLIENTE_ID,
      numero_medidor: 410,
      fecha_instalacion: '2026-11-30',
      direccion: 'Fracción San Gabriel, Calle 4',
      zona: 'Norte',
      latitud: -25.34,
      longitud: -57.51,
      estado: 'activo',
      lote: '14',
      manzana: '3',
      cedula_catastral: '27-0155-04',
    },
    { clientOverride: mock.client }
  );

  assert.equal(creado.lote, '14');
  assert.equal(creado.manzana, '3');
  assert.equal(creado.cedula_catastral, '27-0155-04');
  assert.equal(mock.tables.medidores.find((m: any) => m.id === creado.id)?.lote, '14');
  assert.equal(mock.tables.medidores.find((m: any) => m.id === creado.id)?.manzana, '3');
  assert.equal(mock.tables.medidores.find((m: any) => m.id === creado.id)?.cedula_catastral, '27-0155-04');

  const actualizado = await db.actualizarMedidorAsync(
    creado.id,
    {
      lote: '15',
      manzana: '4B',
      cedula_catastral: '27-0155-09',
    },
    { clientOverride: mock.client }
  );
  assert.equal(actualizado.lote, '15');
  assert.equal(actualizado.manzana, '4B');
  assert.equal(actualizado.cedula_catastral, '27-0155-09');

  // Recarga desde Supabase conserva los 3 campos
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  const recargado = db.getMedidorDetalle(creado.id)?.medidor;
  assert.equal(recargado?.lote, '15');
  assert.equal(recargado?.manzana, '4B');
  assert.equal(recargado?.cedula_catastral, '27-0155-09');

  const paraContrato = db.getClienteContratoParaPdf(CLIENTE_ID, creado.id);
  assert.equal(paraContrato?.medidor?.id, creado.id);
  assert.equal(paraContrato?.tarifas.precio_m3, db.getTarifasVigentes().precio_m3);

  const medidoresSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/MedidoresView.tsx'), 'utf8');
  assert.match(medidoresSrc, /id="nuevo-lote"/);
  assert.match(medidoresSrc, /id="nueva-manzana"/);
  assert.match(medidoresSrc, /id="nueva-cedula-catastral"/);
  assert.match(medidoresSrc, /id="edit-lote"/);
  assert.match(medidoresSrc, /id="edit-manzana"/);
  assert.match(medidoresSrc, /id="edit-cedula-catastral"/);
  assert.match(medidoresSrc, /Generar Contrato PDF/);
});
