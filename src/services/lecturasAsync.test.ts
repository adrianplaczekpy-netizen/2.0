/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './database';
import {
  clearLecturasOfflineQueue,
  extraerPeriodosLecturasOrdenados,
  formatearPeriodoLabel,
  getDeleteMotivoFieldConfig,
  getLecturasOfflineQueue,
  resolveOfflineStatusUi,
  StorageLike,
} from './lecturasOfflineQueue';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthProvider } from '../context/AuthContext';
import { LecturasMobileView } from '../components/LecturasMobileView';
import {
  buildCameraConstraints,
  CAMERA_OPEN_ERROR_MESSAGE,
  requestRearFirstCameraStream,
  toggleCameraFacingMode,
  triggerNativeCameraInput,
} from '../utils/cameraHelper';
import { generarBoletaTermica80mm } from './pdfService';
import { SCHEMA_SQL } from './schemaSql';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const COLUMNAS_LECTURAS = new Set([
  'id',
  'medidor_id',
  'periodo',
  'fecha_lectura',
  'lectura_anterior',
  'lectura_actual',
  'consumo_m3',
  'foto_medidor_url',
  'observaciones',
  'foto_observacion_url',
  'estado',
  'registrado_por',
  'fecha_registro',
  'editado_por',
  'fecha_edicion',
  'motivo_edicion',
]);

const CLIENTE_ID = '11111111-1111-4111-8111-111111111111';
const MEDIDOR_ID = '22222222-2222-4222-8222-222222222222';
const LECTOR_USER_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_USER_ID = '44444444-4444-4444-8444-444444444444';
const FACTURA_ID = '55555555-5555-4555-8555-555555555555';
const DET_CONSUMO_ID = '66666666-6666-4666-8666-666666666666';
const DET_ERSSAN_ID = '77777777-7777-4777-8777-777777777777';

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

function createStatefulSupabaseMock(options?: {
  sessionUser?: { id: string; email: string } | null;
  withUnpaidFactura?: boolean;
}) {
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
        nombre_completo: 'María Elena Gómez',
        documento: '4123456',
        direccion: 'Calle San José 450',
        telefono: '0981555444',
        email: 'maria@example.com',
        fecha_alta: '2026-01-05',
      },
    ],
    medidores: [
      {
        id: MEDIDOR_ID,
        numero_medidor: 12,
        cliente_id: CLIENTE_ID,
        direccion: 'Calle San José 450',
        zona: 'Centro',
        estado: 'activo',
        lectura_inicial: 0,
        fecha_instalacion: '2026-01-05',
      },
    ],
    contratos: [],
    lecturas: [],
    facturas: options?.withUnpaidFactura
      ? [
          {
            id: FACTURA_ID,
            medidor_id: MEDIDOR_ID,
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
            lectura_anterior: 100,
            lectura_actual: 110,
            consumo_m3: 10,
          },
        ]
      : [],
    detalle_factura: options?.withUnpaidFactura
      ? [
          {
            id: DET_CONSUMO_ID,
            factura_id: FACTURA_ID,
            concepto: 'consumo_agua',
            descripcion: 'Consumo de agua (10 m³)',
            monto: 40000,
          },
          {
            id: DET_ERSSAN_ID,
            factura_id: FACTURA_ID,
            concepto: 'erssan',
            descripcion: 'Tasa ERSSAN 2%',
            monto: 800,
          },
        ]
      : [],
    pagos: [],
    cargos_pendientes: [],
    planes_financiamiento: [],
    usuarios: [
      {
        id: LECTOR_USER_ID,
        nombre_completo: 'Lector de Campo',
        email: 'lector@aguasanjacinto.py',
        rol: 'lectura',
      },
      {
        id: ADMIN_USER_ID,
        nombre_completo: 'Administrador Principal',
        email: 'admin@aguasanjacinto.py',
        rol: 'admin',
      },
    ],
  };

  let failInsert: { message: string; code?: string } | null = null;
  let failUpdate: { message: string; code?: string } | null = null;
  let failDelete: { message: string; code?: string } | null = null;
  let throwNetworkOnInsert: Error | null = null;

  const validateLecturaRow = (payload: Record<string, any>, isInsert: boolean) => {
    for (const key of Object.keys(payload)) {
      if (!COLUMNAS_LECTURAS.has(key)) {
        return { message: `Could not find the '${key}' column of 'lecturas'`, code: 'PGRST204' };
      }
    }
    if (isInsert) {
      const notNullCols = [
        'id',
        'medidor_id',
        'periodo',
        'fecha_lectura',
        'lectura_anterior',
        'lectura_actual',
        'consumo_m3',
        'foto_medidor_url',
        'estado',
      ];
      for (const col of notNullCols) {
        if (payload[col] === undefined || payload[col] === null || payload[col] === '') {
          return {
            message: `null value in column '${col}' of relation 'lecturas' violates not-null constraint`,
            code: '23502',
          };
        }
      }
      if (!UUID_REGEX.test(payload.id) || !UUID_REGEX.test(payload.medidor_id)) {
        return { message: 'invalid input syntax for type uuid', code: '22P02' };
      }
      if (payload.registrado_por && !UUID_REGEX.test(payload.registrado_por)) {
        return {
          message: `invalid input syntax for type uuid: "${payload.registrado_por}"`,
          code: '22P02',
        };
      }
      const dup = tables.lecturas.find(
        (l) => l.medidor_id === payload.medidor_id && l.periodo === payload.periodo
      );
      if (dup) {
        return {
          message: 'duplicate key value violates unique constraint "uq_medidor_periodo"',
          code: '23505',
        };
      }
    }
    if (payload.editado_por && !UUID_REGEX.test(payload.editado_por)) {
      return {
        message: `invalid input syntax for type uuid: "${payload.editado_por}"`,
        code: '22P02',
      };
    }
    return null;
  };

  const makeBuilder = (tableName: string) => {
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    const filters: { col: string; val: any }[] = [];

    const execute = async () => {
      if (op === 'insert') {
        if (throwNetworkOnInsert) {
          throw throwNetworkOnInsert;
        }
        if (failInsert) {
          return { data: null, error: failInsert };
        }
        const rows = Array.isArray(payload) ? payload : [payload];
        for (const r of rows) {
          if (tableName === 'lecturas') {
            const err = validateLecturaRow(r, true);
            if (err) return { data: null, error: err };
          }
          tables[tableName].push({ ...r });
        }
        return { data: rows, error: null };
      }

      if (op === 'update') {
        if (failUpdate) {
          return { data: null, error: failUpdate };
        }
        if (tableName === 'lecturas') {
          const err = validateLecturaRow(payload, false);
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
        if (failDelete) {
          return { data: null, error: failDelete };
        }
        const matched = tables[tableName].filter((row) =>
          filters.every((f) => row[f.col] === f.val)
        );
        tables[tableName] = tables[tableName].filter(
          (row) => !filters.every((f) => row[f.col] === f.val)
        );
        return { data: matched, count: matched.length, error: null };
      }

      let rows = [...(tables[tableName] || [])];
      if (filters.length > 0) {
        rows = rows.filter((row) => filters.every((f) => row[f.col] === f.val));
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
      limit() {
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
    client: {
      auth: {
        async getSession() {
          const user =
            options && 'sessionUser' in options
              ? options.sessionUser
              : { id: LECTOR_USER_ID, email: 'lector@aguasanjacinto.py' };
          return {
            data: { session: user ? { user } : null },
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

test('1. Registro exitoso de lectura espera INSERT en Supabase, guarda UUID de registrado_por y persiste tras recargar', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const resultado = await db.registrarLecturaAsync(
    {
      numeroMedidor: 12,
      lecturaActual: 125,
      fechaLectura: '2026-10-15',
      fotoUrl: 'data:image/jpeg;base64,/9j/demo',
      observaciones: 'Lectura sin novedades',
      estado: 'confirmada',
      registradoPor: 'Lector de Campo',
      registradoPorId: LECTOR_USER_ID,
    },
    { clientOverride: mock.client }
  );

  assert.match(resultado.lectura.id, UUID_REGEX);
  assert.equal(resultado.consumoM3, 125);
  assert.equal(mock.tables.lecturas.length, 1);
  assert.equal(mock.tables.lecturas[0].registrado_por, LECTOR_USER_ID);
  assert.equal(mock.tables.lecturas[0].lectura_actual, 125);
  assert.equal(mock.tables.lecturas[0].periodo, '2026-10');

  // Simular recarga completa desde Supabase
  db.clearData();
  assert.equal(db.getLecturas({}).total, 0);
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const historial = db.getLecturas({ numeroMedidor: 12 });
  assert.equal(historial.total, 1);
  assert.equal(historial.lecturas[0].id, resultado.lectura.id);
  assert.equal(historial.lecturas[0].lectura_actual, 125);
  assert.equal(historial.lecturas[0].registrado_por_nombre, 'Lector de Campo');
});

test('2. Fallo en INSERT de Supabase lanza error claro, NO muta estado local y NO encola offline si es error RLS/DB', async () => {
  db.clearData();
  const storage = createMemoryStorage();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  mock.setFailInsert({
    message: 'new row violates row-level security policy for table "lecturas"',
    code: '42501',
  });

  await assert.rejects(
    () =>
      db.registrarLecturaAsync(
        {
          numeroMedidor: 12,
          lecturaActual: 140,
          fechaLectura: '2026-10-15',
          fotoUrl: 'data:image/jpeg;base64,/9j/demo',
          estado: 'confirmada',
          registradoPor: 'Lector de Campo',
          registradoPorId: LECTOR_USER_ID,
        },
        { clientOverride: mock.client, storageOverride: storage }
      ),
    /No se pudo guardar la lectura: .*row-level security/
  );

  assert.equal(db.getLecturas({}).total, 0, 'No debe guardar en memoria si falla Supabase');
  assert.equal(mock.tables.lecturas.length, 0);
  assert.equal(
    getLecturasOfflineQueue(storage).length,
    0,
    'Un error RLS/BD no debe disfrazarse en cola offline'
  );
});

test('3. actualizarLecturaAsync persiste cambios en Supabase, recalcula factura impaga y no muta estado si falla', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock({ withUnpaidFactura: true });
  mock.tables.lecturas.push({
    id: '88888888-8888-4888-8888-888888888888',
    medidor_id: MEDIDOR_ID,
    periodo: '2026-10',
    fecha_lectura: '2026-10-15',
    lectura_anterior: 100,
    lectura_actual: 110,
    consumo_m3: 10,
    foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
    observaciones: 'Inicial',
    foto_observacion_url: null,
    estado: 'confirmada',
    registrado_por: LECTOR_USER_ID,
    fecha_registro: '2026-10-15T12:00:00Z',
    editado_por: null,
    fecha_edicion: null,
    motivo_edicion: null,
  });

  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // Vincular lectura_id en factura para recálculo
  mock.tables.facturas[0].lectura_id = '88888888-8888-4888-8888-888888888888';
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // Si falla UPDATE, NO debe mutar estado local
  mock.setFailUpdate({ message: 'permission denied for table lecturas', code: '42501' });
  await assert.rejects(
    () =>
      db.actualizarLecturaAsync(
        '88888888-8888-4888-8888-888888888888',
        { lecturaActual: 120, observaciones: 'No debe aplicarse' },
        { id: ADMIN_USER_ID, rol: 'admin', nombre: 'Administrador Principal' },
        { clientOverride: mock.client }
      ),
    /No se pudo actualizar la lectura/
  );
  assert.equal(db.getLecturas({}).lecturas[0].lectura_actual, 110);

  // UPDATE exitoso (consumo pasa de 10 a 20 m³ -> 80.000 + 2% = 81.600 Gs.)
  mock.setFailUpdate(null);
  const editada = await db.actualizarLecturaAsync(
    '88888888-8888-4888-8888-888888888888',
    { lecturaActual: 120, observaciones: 'Corrección de dígito' },
    { id: ADMIN_USER_ID, rol: 'admin', nombre: 'Administrador Principal' },
    { clientOverride: mock.client }
  );

  assert.equal(editada.lectura_actual, 120);
  assert.equal(editada.consumo_m3, 20);
  assert.equal(mock.tables.lecturas[0].editado_por, ADMIN_USER_ID);
  assert.equal(mock.tables.facturas[0].total, 81600);
  assert.equal(mock.tables.facturas[0].saldo_pendiente, 81600);

  // Verificar tras recarga completa
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  const trasRecarga = db.getLecturas({}).lecturas[0];
  assert.equal(trasRecarga.lectura_actual, 120);
  assert.equal(trasRecarga.observaciones, 'Corrección de dígito');
  assert.equal(trasRecarga.editado_por_nombre, 'Administrador Principal');
});

test('4. eliminarLecturaAsync borra en Supabase, persiste tras recarga y no elimina localmente si falla', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  const lecturaId = '99999999-9999-4999-8999-999999999999';
  mock.tables.lecturas.push({
    id: lecturaId,
    medidor_id: MEDIDOR_ID,
    periodo: '2026-10',
    fecha_lectura: '2026-10-15',
    lectura_anterior: 0,
    lectura_actual: 15,
    consumo_m3: 15,
    foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
    observaciones: null,
    foto_observacion_url: null,
    estado: 'borrador',
    registrado_por: LECTOR_USER_ID,
    fecha_registro: '2026-10-15T12:00:00Z',
  });

  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  assert.equal(db.getLecturas({}).total, 1);

  // Fallo en DELETE -> mantiene lectura en memoria y en Supabase
  mock.setFailDelete({ message: 'violates foreign key constraint', code: '23503' });
  await assert.rejects(
    () =>
      db.eliminarLecturaAsync(
        lecturaId,
        { id: LECTOR_USER_ID, rol: 'lectura', nombre: 'Lector de Campo' },
        undefined,
        { clientOverride: mock.client }
      ),
    /No se pudo eliminar la lectura/
  );
  assert.equal(db.getLecturas({}).total, 1);

  // DELETE exitoso
  mock.setFailDelete(null);
  const ok = await db.eliminarLecturaAsync(
    lecturaId,
    { id: LECTOR_USER_ID, rol: 'lectura', nombre: 'Lector de Campo' },
    undefined,
    { clientOverride: mock.client }
  );
  assert.equal(ok, true);
  assert.equal(db.getLecturas({}).total, 0);
  assert.equal(mock.tables.lecturas.length, 0);

  // Recargar confirma que no vuelve a aparecer
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  assert.equal(db.getLecturas({}).total, 0);
});

test('5. Modo offline guarda la lectura en cola local (localStorage) y sincronizarLecturasOfflineAsync la envía cuando vuelve la señal', async () => {
  db.clearData();
  const storage = createMemoryStorage();
  clearLecturasOfflineQueue(storage);

  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // Simular falla de red (TypeError: Failed to fetch) durante toma de lectura
  mock.setThrowNetworkOnInsert(new TypeError('Failed to fetch'));

  await assert.rejects(
    () =>
      db.registrarLecturaAsync(
        {
          numeroMedidor: 12,
          lecturaActual: 55,
          fechaLectura: '2026-11-05',
          fotoUrl: 'data:image/jpeg;base64,/9j/demo',
          observaciones: 'Tomada sin señal en zona rural',
          estado: 'confirmada',
          registradoPor: 'Lector de Campo',
          registradoPorId: LECTOR_USER_ID,
        },
        { clientOverride: mock.client, storageOverride: storage }
      ),
    (err: any) => err?.queuedOffline === true && /cola local/.test(err.message)
  );

  // Debe quedar 1 en cola local y 0 en Supabase/estado confirmado
  assert.equal(getLecturasOfflineQueue(storage).length, 1);
  assert.equal(mock.tables.lecturas.length, 0);
  assert.equal(db.getLecturas({}).total, 0);

  // Vuelve la señal: sincronizar cola
  mock.setThrowNetworkOnInsert(null);
  const syncRes = await db.sincronizarLecturasOfflineAsync({
    clientOverride: mock.client,
    storageOverride: storage,
  });

  assert.equal(syncRes.total, 1);
  assert.equal(syncRes.syncedCount, 1);
  assert.equal(syncRes.remainingCount, 0);
  assert.equal(syncRes.errors.length, 0);
  assert.equal(getLecturasOfflineQueue(storage).length, 0);
  assert.equal(mock.tables.lecturas.length, 1);
  assert.equal(mock.tables.lecturas[0].lectura_actual, 55);
  assert.equal(mock.tables.lecturas[0].registrado_por, LECTOR_USER_ID);
});

test('6. Búsqueda exacta getMedidorPorNumero (1 -> 2) no confunde medidores y modo offline guarda numeroMedidor = 2', async () => {
  db.clearData();
  const storage = createMemoryStorage();
  clearLecturasOfflineQueue(storage);

  const mock = createStatefulSupabaseMock();
  const MEDIDOR_1_ID = 'aaaaaaaa-1111-4111-8111-111111111111';
  const MEDIDOR_2_ID = 'bbbbbbbb-2222-4222-8222-222222222222';
  const CLI_1_ID = 'cccccccc-1111-4111-8111-111111111111';
  const CLI_2_ID = 'dddddddd-2222-4222-8222-222222222222';

  // Medidor 1 tiene "2" en su documento y dirección (caso real que rompía getMedidores({ search: "2", limit: 1 }))
  mock.tables.clientes = [
    {
      id: CLI_1_ID,
      nombre_completo: 'Juan Carlos Pérez',
      documento: '2345678',
      direccion: 'Ruta 2 Km 15',
      telefono: '0981111111',
      email: 'juan@example.com',
      fecha_alta: '2026-01-01',
    },
    {
      id: CLI_2_ID,
      nombre_completo: 'Ana María López',
      documento: '5555555',
      direccion: 'Calle Palma 99',
      telefono: '0981222222',
      email: 'ana@example.com',
      fecha_alta: '2026-01-01',
    },
  ];
  mock.tables.medidores = [
    {
      id: MEDIDOR_1_ID,
      numero_medidor: 1,
      cliente_id: CLI_1_ID,
      direccion: 'Ruta 2 Km 15',
      zona: 'Centro',
      estado: 'activo',
      lectura_inicial: 0,
      fecha_instalacion: '2026-01-01',
    },
    {
      id: MEDIDOR_2_ID,
      numero_medidor: 2,
      cliente_id: CLI_2_ID,
      direccion: 'Calle Palma 99',
      zona: 'Norte',
      estado: 'activo',
      lectura_inicial: 0,
      fecha_instalacion: '2026-01-01',
    },
  ];

  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // El buscador antiguo con limit=1 devolvía Medidor 1 cuando se buscaba "2"; getMedidorPorNumero(2) debe devolver estrictamente Medidor 2
  const medidor2 = db.getMedidorPorNumero(2);
  assert.ok(medidor2);
  assert.equal(medidor2!.numero_medidor, 2);
  assert.equal(medidor2!.id, MEDIDOR_2_ID);
  assert.equal(medidor2!.clienteNombre, 'Ana María López');

  // Guardar lectura en modo offline para el medidor seleccionado (2)
  await assert.rejects(
    () =>
      db.registrarLecturaAsync(
        {
          numeroMedidor: medidor2!.numero_medidor,
          lecturaActual: 35,
          fechaLectura: '2026-11-21',
          fotoUrl: 'data:image/jpeg;base64,/9j/demo',
          estado: 'confirmada',
          registradoPor: 'Lector de Campo',
          registradoPorId: LECTOR_USER_ID,
        },
        { clientOverride: mock.client, storageOverride: storage, forceOffline: true }
      ),
    (err: any) => err?.queuedOffline === true
  );

  const cola = getLecturasOfflineQueue(storage);
  assert.equal(cola.length, 1);
  assert.equal(cola[0].payload.numeroMedidor, 2);

  // Sincronizar al volver la señal -> debe insertar en MEDIDOR_2_ID, nunca MEDIDOR_1_ID
  const syncRes = await db.sincronizarLecturasOfflineAsync({
    clientOverride: mock.client,
    storageOverride: storage,
  });
  assert.equal(syncRes.syncedCount, 1);
  assert.equal(mock.tables.lecturas.length, 1);
  assert.equal(mock.tables.lecturas[0].medidor_id, MEDIDOR_2_ID);
  assert.equal(mock.tables.lecturas[0].lectura_actual, 35);
});

test('7. editar lectura con motivo "prueba" guarda motivo_edicion="prueba" en Supabase y persiste tras recarga', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  const lecturaId = '77777777-7777-4777-8777-777777777771';
  mock.tables.lecturas.push({
    id: lecturaId,
    medidor_id: MEDIDOR_ID,
    periodo: '2026-11',
    fecha_lectura: '2026-11-10',
    lectura_anterior: 50,
    lectura_actual: 60,
    consumo_m3: 10,
    foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
    observaciones: null,
    foto_observacion_url: null,
    estado: 'confirmada',
    registrado_por: LECTOR_USER_ID,
    fecha_registro: '2026-11-10T12:00:00Z',
    editado_por: null,
    fecha_edicion: null,
    motivo_edicion: null,
  });

  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const editada = await db.actualizarLecturaAsync(
    lecturaId,
    {
      lecturaActual: 65,
      observaciones: 'Ajuste verificado',
      motivoEdicion: 'prueba',
    },
    { id: ADMIN_USER_ID, rol: 'admin', nombre: 'Administrador Principal' },
    { clientOverride: mock.client }
  );

  assert.equal(editada.motivo_edicion, 'prueba');
  assert.equal(mock.tables.lecturas[0].motivo_edicion, 'prueba');
  assert.equal(mock.tables.lecturas[0].lectura_actual, 65);

  // Recargar desde Supabase y verificar que motivo_edicion sigue siendo "prueba"
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  const historial = db.getLecturas({});
  assert.equal(historial.total, 1);
  assert.equal(historial.lecturas[0].motivo_edicion, 'prueba');
});

test('8. eliminarLecturaAsync borra la única lectura (count=0) y detecta bloqueo RLS de 0 filas', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  const lecturaId = '88888888-8888-4888-8888-888888888881';
  mock.tables.lecturas.push({
    id: lecturaId,
    medidor_id: MEDIDOR_ID,
    periodo: '2026-11',
    fecha_lectura: '2026-11-15',
    lectura_anterior: 0,
    lectura_actual: 22,
    consumo_m3: 22,
    foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
    observaciones: null,
    foto_observacion_url: null,
    estado: 'confirmada',
    registrado_por: LECTOR_USER_ID,
    fecha_registro: '2026-11-15T12:00:00Z',
  });

  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  assert.equal(mock.tables.lecturas.length, 1);

  // Si RLS devuelve 0 filas eliminadas (sin error explícito), debe lanzar error y NO quitar del estado local
  const clientRlsCeroFilas = {
    auth: mock.client.auth,
    from: () => ({
      delete: () => ({
        eq: () => ({
          select: async () => ({ data: [], error: null }),
        }),
      }),
    }),
  };

  await assert.rejects(
    () =>
      db.eliminarLecturaAsync(
        lecturaId,
        { id: LECTOR_USER_ID, rol: 'lectura', nombre: 'Lector' },
        'prueba',
        { clientOverride: clientRlsCeroFilas }
      ),
    /permisos RLS/
  );
  assert.equal(db.getLecturas({}).total, 1);

  // Eliminación válida por admin -> count = 0 en Supabase y tras recarga
  const ok = await db.eliminarLecturaAsync(
    lecturaId,
    { id: ADMIN_USER_ID, rol: 'admin', nombre: 'Administrador Principal' },
    'prueba',
    { clientOverride: mock.client }
  );
  assert.equal(ok, true);
  assert.equal(mock.tables.lecturas.length, 0);

  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  assert.equal(db.getLecturas({}).total, 0);
});

test('9. Cámara solicita lente TRASERA por defecto (facingMode: environment), permite fallback y cambio manual', async () => {
  const exactConstraints = buildCameraConstraints('environment', true) as any;
  assert.deepEqual(exactConstraints.video.facingMode, { exact: 'environment' });

  const calls: any[] = [];
  const fakeRearStream = {
    getVideoTracks: () => [{ getSettings: () => ({ facingMode: 'environment' }), stop: () => {} }],
    getTracks: () => [],
  } as unknown as MediaStream;

  const resRear = await requestRearFirstCameraStream({
    getUserMedia: async (constraints) => {
      calls.push(constraints);
      return fakeRearStream;
    },
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].video.facingMode, { exact: 'environment' });
  assert.equal(resRear.activeFacingMode, 'environment');
  assert.equal(resRear.usedFallback, false);

  // Dispositivo sin cámara trasera -> fallback progresivo a frontal disponible
  const fallbackCalls: any[] = [];
  const fakeFrontStream = {
    getVideoTracks: () => [{ getSettings: () => ({ facingMode: 'user' }), stop: () => {} }],
    getTracks: () => [],
  } as unknown as MediaStream;

  const resFallback = await requestRearFirstCameraStream({
    getUserMedia: async (constraints: any) => {
      fallbackCalls.push(constraints);
      if (constraints?.video?.facingMode) {
        const err = new Error('Overconstrained');
        err.name = 'OverconstrainedError';
        throw err;
      }
      return fakeFrontStream;
    },
  });
  assert.equal(fallbackCalls.length, 3);
  assert.equal(resFallback.usedFallback, true);
  assert.equal(resFallback.activeFacingMode, 'user');

  // Cambio manual Trasera <-> Frontal
  assert.equal(toggleCameraFacingMode('environment'), 'user');
  assert.equal(toggleCameraFacingMode('user'), 'environment');
});

test('10. Banners "Sin conexión" (superior e inferior) desaparecen por completo tras sincronizar la cola offline', async () => {
  db.clearData();
  const storage = createMemoryStorage();
  clearLecturasOfflineQueue(storage);
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // Guardar offline -> ambos avisos visibles
  let queuedMsg = '';
  await assert.rejects(
    () =>
      db.registrarLecturaAsync(
        {
          numeroMedidor: 12,
          lecturaActual: 88,
          fechaLectura: '2026-11-22',
          fotoUrl: 'data:image/jpeg;base64,/9j/demo',
          estado: 'confirmada',
          registradoPor: 'Lector de Campo',
          registradoPorId: LECTOR_USER_ID,
        },
        { clientOverride: mock.client, storageOverride: storage, forceOffline: true }
      ),
    (err: any) => {
      queuedMsg = err.message;
      return err?.queuedOffline === true;
    }
  );

  const uiOffline = resolveOfflineStatusUi({
    isOnline: false,
    colaOfflineCount: getLecturasOfflineQueue(storage).length,
    offlineQueuedMessage: queuedMsg,
  });
  assert.equal(uiOffline.showTopBanner, true);
  assert.equal(uiOffline.showQueuedNotice, true);

  // Vuelve internet y se sincroniza la cola
  const syncRes = await db.sincronizarLecturasOfflineAsync({
    clientOverride: mock.client,
    storageOverride: storage,
  });
  assert.equal(syncRes.remainingCount, 0);

  // Incluso si offlineQueuedMessage no se hubiera limpiado aparte, la fuente única (cola === 0) apaga el aviso inferior
  const uiOnlineSynced = resolveOfflineStatusUi({
    isOnline: true,
    colaOfflineCount: syncRes.remainingCount,
    offlineQueuedMessage: queuedMsg,
  });
  assert.equal(uiOnlineSynced.showTopBanner, false);
  assert.equal(uiOnlineSynced.showQueuedNotice, false);
  assert.equal(uiOnlineSynced.queuedNoticeText, null);
});

test('11. Eliminar lectura SIN factura pagada muestra campo de motivo como OPCIONAL', async () => {
  const config = getDeleteMotivoFieldConfig(false);
  assert.equal(config.visible, true);
  assert.equal(config.required, false);
  assert.match(config.label, /Opcional/i);

  db.clearData();
  const mock = createStatefulSupabaseMock();
  const lecturaId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  mock.tables.lecturas.push({
    id: lecturaId,
    medidor_id: MEDIDOR_ID,
    periodo: '2026-11',
    fecha_lectura: '2026-11-18',
    lectura_anterior: 0,
    lectura_actual: 12,
    consumo_m3: 12,
    foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
    observaciones: null,
    foto_observacion_url: null,
    estado: 'borrador',
    registrado_por: LECTOR_USER_ID,
    fecha_registro: '2026-11-18T10:00:00Z',
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // Debe permitir eliminar tanto sin motivo como con motivo opcional
  const ok = await db.eliminarLecturaAsync(
    lecturaId,
    { id: ADMIN_USER_ID, rol: 'admin', nombre: 'Admin' },
    'Lectura duplicada de prueba',
    { clientOverride: mock.client }
  );
  assert.equal(ok, true);
  assert.equal(mock.tables.lecturas.length, 0);
});

test('12. Eliminar lectura CON factura pagada muestra campo de motivo como OBLIGATORIO', async () => {
  const config = getDeleteMotivoFieldConfig(true);
  assert.equal(config.visible, true);
  assert.equal(config.required, true);
  assert.match(config.label, /Obligatorio/i);

  db.clearData();
  const mock = createStatefulSupabaseMock({ withUnpaidFactura: true });
  const lecturaId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
  mock.tables.facturas[0].estado = 'pagada';
  mock.tables.facturas[0].lectura_id = lecturaId;
  mock.tables.lecturas.push({
    id: lecturaId,
    medidor_id: MEDIDOR_ID,
    periodo: '2026-10',
    fecha_lectura: '2026-10-18',
    lectura_anterior: 100,
    lectura_actual: 110,
    consumo_m3: 10,
    foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
    observaciones: null,
    foto_observacion_url: null,
    estado: 'confirmada',
    registrado_por: LECTOR_USER_ID,
    fecha_registro: '2026-10-18T10:00:00Z',
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // Sin motivo -> rechaza
  await assert.rejects(
    () =>
      db.eliminarLecturaAsync(
        lecturaId,
        { id: ADMIN_USER_ID, rol: 'admin', nombre: 'Admin' },
        undefined,
        { clientOverride: mock.client }
      ),
    /justificación|motivo/i
  );

  // Con motivo válido (>= 5 chars) -> elimina
  const ok = await db.eliminarLecturaAsync(
    lecturaId,
    { id: ADMIN_USER_ID, rol: 'admin', nombre: 'Admin' },
    'Anulación autorizada por auditoría',
    { clientOverride: mock.client }
  );
  assert.equal(ok, true);
  assert.equal(mock.tables.lecturas.length, 0);
});

test('13. HTML generado incluye <input type="file" capture="environment"> para medidor y observación', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  // Asegurar que exista el Medidor N° 1 (seleccionado por defecto en Toma Móvil)
  mock.tables.medidores[0].numero_medidor = 1;
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const html = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      null,
      React.createElement(LecturasMobileView)
    )
  );

  // Ambos inputs nativos de cámara (medidor y observación) deben tener capture="environment"
  assert.match(
    html,
    /<input[^>]*type="file"[^>]*accept="image\/\*"[^>]*capture="environment"[^>]*data-camera-target="medidor"[^>]*>/
  );
  assert.match(
    html,
    /<input[^>]*type="file"[^>]*accept="image\/\*"[^>]*capture="environment"[^>]*data-camera-target="observacion"[^>]*>/
  );
  assert.match(html, /Tomar Foto Cámara/);
  assert.match(html, /Adjuntar foto de observación \(opcional\)/);
});

test('14. HTML generado mantiene botón e inputs "Subir desde galería" SIN atributo capture como alternativa', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  mock.tables.medidores[0].numero_medidor = 1;
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const html = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      null,
      React.createElement(LecturasMobileView)
    )
  );

  // Botón visible "Subir desde galería" (medidor y observación)
  const matches = html.match(/Subir desde galería/g) || [];
  assert.ok(matches.length >= 2, 'Debe mostrar Subir desde galería tanto para medidor como para observación');

  // Los inputs de galería NO deben forzar capture
  const medidorGalleryInput = html.match(/<input[^>]*data-gallery-target="medidor"[^>]*>/)?.[0];
  const obsGalleryInput = html.match(/<input[^>]*data-gallery-target="observacion"[^>]*>/)?.[0];
  assert.ok(medidorGalleryInput, 'Debe existir input de galería para medidor');
  assert.ok(obsGalleryInput, 'Debe existir input de galería para observación');
  assert.equal(/capture=/.test(medidorGalleryInput!), false);
  assert.equal(/capture=/.test(obsGalleryInput!), false);
});

test('15. Si el input nativo de cámara falla al abrir, retorna el mensaje claro para usar galería o revisar permisos', () => {
  // Caso 1: Input disponible ejecuta click() directo sin error
  let clicked = false;
  const okRes = triggerNativeCameraInput({
    click: () => {
      clicked = true;
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.errorMessage, null);
  assert.equal(clicked, true);

  // Caso 2: Input lanza excepción al intentar abrir cámara del sistema
  const throwRes = triggerNativeCameraInput({
    click: () => {
      throw new Error('Blocked by browser permissions policy');
    },
  });
  assert.equal(throwRes.ok, false);
  assert.equal(
    throwRes.errorMessage,
    'No se pudo abrir la cámara. Probá subir la foto desde la galería o verificar los permisos del navegador.'
  );
  assert.equal(throwRes.errorMessage, CAMERA_OPEN_ERROR_MESSAGE);

  // Caso 3: Ref nulo / deshabilitado
  const nullRes = triggerNativeCameraInput(null);
  assert.equal(nullRes.ok, false);
  assert.equal(nullRes.errorMessage, CAMERA_OPEN_ERROR_MESSAGE);
});

test('16. getLecturas y getLectoresOpciones resuelven nombres reales vía resolverNombreUsuario y nunca exponen UUID crudo', async () => {
  db.clearData();
  const UUID_ELIMINADO = '99999999-8888-4777-8666-555555555555';
  const UUID_SESION_SIN_TABLA = 'aaaaaaaa-1111-4222-8333-444444444444';

  const mock = createStatefulSupabaseMock({
    sessionUser: {
      id: UUID_SESION_SIN_TABLA,
      email: 'operador@aguasanjacinto.py',
      user_metadata: { nombre_completo: 'Operador Sesión' },
    } as any,
  });

  mock.tables.lecturas.push(
    {
      id: 'cccccccc-1111-4111-8111-111111111111',
      medidor_id: MEDIDOR_ID,
      periodo: '2026-10',
      fecha_lectura: '2026-10-28',
      lectura_anterior: 100,
      lectura_actual: 112,
      consumo_m3: 12,
      foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
      observaciones: null,
      foto_observacion_url: null,
      estado: 'confirmada',
      registrado_por: LECTOR_USER_ID,
      editado_por: ADMIN_USER_ID,
      fecha_registro: '2026-10-28T10:00:00Z',
    },
    {
      id: 'cccccccc-2222-4222-8222-222222222222',
      medidor_id: MEDIDOR_ID,
      periodo: '2026-11',
      fecha_lectura: '2026-11-28',
      lectura_anterior: 112,
      lectura_actual: 125,
      consumo_m3: 13,
      foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
      observaciones: null,
      foto_observacion_url: null,
      estado: 'confirmada',
      registrado_por: UUID_ELIMINADO,
      editado_por: null,
      fecha_registro: '2026-11-28T10:00:00Z',
    },
    {
      id: 'cccccccc-3333-4333-8333-333333333333',
      medidor_id: MEDIDOR_ID,
      periodo: '2026-12',
      fecha_lectura: '2026-12-05',
      lectura_anterior: 125,
      lectura_actual: 131,
      consumo_m3: 6,
      foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
      observaciones: null,
      foto_observacion_url: null,
      estado: 'confirmada',
      registrado_por: UUID_SESION_SIN_TABLA,
      editado_por: null,
      fecha_registro: '2026-12-05T10:00:00Z',
    }
  );

  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const res = db.getLecturas({});
  assert.equal(res.total, 3);
  // Ordenados de período más reciente a más antiguo
  assert.deepEqual(
    res.lecturas.map((l) => l.periodo),
    ['2026-12', '2026-11', '2026-10']
  );

  // Sesión sin fila en usuarios -> nombre desde metadata de sesión
  assert.equal(res.lecturas[0].registrado_por_nombre, 'Operador Sesión');
  // UUID inexistente -> texto legible "Usuario eliminado (...)", nunca UUID completo
  assert.equal(res.lecturas[1].registrado_por_nombre, 'Usuario eliminado (99999999)');
  assert.equal(UUID_REGEX.test(res.lecturas[1].registrado_por_nombre || ''), false);
  // Usuario existente en public.usuarios -> nombre_completo
  assert.equal(res.lecturas[2].registrado_por_nombre, 'Lector de Campo');
  assert.equal(res.lecturas[2].editado_por_nombre, 'Administrador Principal');

  // Opciones de filtro de lectores muestran nombres legibles, nunca UUID crudo
  const opciones = db.getLectoresOpciones();
  assert.equal(opciones.length, 3);
  for (const op of opciones) {
    assert.equal(UUID_REGEX.test(op.nombre), false);
  }
  assert.ok(opciones.some((o) => o.id === LECTOR_USER_ID && o.nombre === 'Lector de Campo'));
  assert.ok(opciones.some((o) => o.id === UUID_SESION_SIN_TABLA && o.nombre === 'Operador Sesión'));

  // Filtrar por UUID o por nombre resuelto funciona
  assert.equal(db.getLecturas({ lector: LECTOR_USER_ID }).total, 1);
  assert.equal(db.getLecturas({ lector: 'Lector de Campo' }).total, 1);
});

test('17. Períodos de historial son dinámicos ordenados descendentemente y sin opciones fijas obsoletas en LecturasMobileView', async () => {
  const periodosOrdenados = extraerPeriodosLecturasOrdenados([
    { periodo: '2025-03' },
    { periodo: '2026-11' },
    { periodo: '2026-10' },
    { periodo: '2026-11' },
    { periodo: '' },
  ]);
  assert.deepEqual(periodosOrdenados, ['2026-11', '2026-10', '2025-03']);
  assert.equal(formatearPeriodoLabel('2026-11'), '2026-11 (Noviembre)');
  assert.equal(formatearPeriodoLabel('2026-12'), '2026-12 (Diciembre)');

  // Verificar que loadFromSupabase solicita lecturas ordenadas por periodo DESC
  const orderCalls: Array<{ table: string; col: string; ascending: boolean }> = [];
  const mock = createStatefulSupabaseMock();
  const baseFrom = mock.client.from.bind(mock.client);
  mock.client.from = (tableName: string) => {
    const b = baseFrom(tableName);
    const origOrder = b.order.bind(b);
    b.order = (col: string, opts?: { ascending?: boolean }) => {
      orderCalls.push({ table: tableName, col, ascending: opts?.ascending ?? true });
      return origOrder(col, opts);
    };
    return b;
  };
  mock.tables.lecturas.push(
    {
      id: 'dddddddd-1111-4111-8111-111111111111',
      medidor_id: MEDIDOR_ID,
      periodo: '2026-10',
      fecha_lectura: '2026-10-25',
      lectura_anterior: 0,
      lectura_actual: 10,
      consumo_m3: 10,
      foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
      estado: 'confirmada',
      registrado_por: LECTOR_USER_ID,
      fecha_registro: '2026-10-25T10:00:00Z',
    },
    {
      id: 'dddddddd-2222-4222-8222-222222222222',
      medidor_id: MEDIDOR_ID,
      periodo: '2026-11',
      fecha_lectura: '2026-11-25',
      lectura_anterior: 10,
      lectura_actual: 20,
      consumo_m3: 10,
      foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
      estado: 'confirmada',
      registrado_por: LECTOR_USER_ID,
      fecha_registro: '2026-11-25T10:00:00Z',
    }
  );

  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  assert.ok(
    orderCalls.some(
      (c) => c.table === 'lecturas' && c.col === 'periodo' && c.ascending === false
    ),
    'loadFromSupabase debe ordenar lecturas por periodo DESC'
  );
  assert.deepEqual(db.getPeriodosLecturas(), ['2026-11', '2026-10']);

  // Verificar que LecturasMobileView.tsx no contiene períodos hardcodeados antiguos
  const viewPath = path.resolve(process.cwd(), 'src/components/LecturasMobileView.tsx');
  const viewSource = fs.readFileSync(viewPath, 'utf8');
  assert.equal(viewSource.includes('<option value="2025-03">'), false);
  assert.equal(viewSource.includes('<option value="2024-12">'), false);
  assert.match(viewSource, /periodosDisponibles\.map/);
  assert.match(viewSource, /listaLectoresOpciones\.map/);
});

test('18. Botón "Ver boleta" en LecturasMobileView genera SIEMPRE Ticket Térmico 80mm y FacturaDetalleModal limpia botonera A4/A5 a Ticket 80mm', () => {
  const lecturasViewPath = path.resolve(process.cwd(), 'src/components/LecturasMobileView.tsx');
  const lecturasSource = fs.readFileSync(lecturasViewPath, 'utf8');

  // Debe importar y llamar directamente a generarBoletaTermica80mm y descargarPdfDocumento
  assert.match(lecturasSource, /import\s*\{[^}]*generarBoletaTermica80mm[^}]*\}\s*from\s*['"]\.\.\/services\/pdfService['"]/);
  assert.match(lecturasSource, /import\s*\{[^}]*descargarPdfDocumento[^}]*\}\s*from\s*['"]\.\.\/services\/pdfService['"]/);
  assert.equal(lecturasSource.includes('descargarBoletaServer'), false);
  assert.equal(lecturasSource.includes('generarComprobantePagoPDF'), false);

  // Extraer función handleDescargarBoleta y confirmar ausencia de condicional por estado de factura
  const fnMatch = lecturasSource.match(
    /const handleDescargarBoleta =[\s\S]*?finally\s*\{[\s\S]*?\n\s*\};/
  );
  assert.ok(fnMatch, 'Debe existir handleDescargarBoleta en LecturasMobileView.tsx');
  const fnBody = fnMatch![0];
  assert.equal(/factura\.estado\s*===/.test(fnBody), false, 'No debe evaluar estado de factura');
  assert.match(fnBody, /generarBoletaTermica80mm\s*\(\{/);
  assert.match(fnBody, /factura,/);
  assert.match(fnBody, /cliente,/);
  assert.match(fnBody, /medidor,/);
  assert.match(fnBody, /detalles:/);
  assert.match(fnBody, /descargarPdfDocumento\s*\(/);

  // FacturaDetalleModal debe usar siempre Ticket 80mm en handleDescargarTicket (solo descarga) y handleImprimirTicket (solo iframe print) sin botón A4
  const modalPath = path.resolve(process.cwd(), 'src/components/FacturaDetalleModal.tsx');
  const modalSource = fs.readFileSync(modalPath, 'utf8');
  assert.equal(modalSource.includes('descargarBoletaServer'), false);
  assert.equal(modalSource.includes('imprimirBoletaServer'), false);
  assert.match(modalSource, /const handleDescargarTicket =/);
  assert.match(modalSource, /const handleImprimirTicket =/);
  const dlMatch = modalSource.match(/const handleDescargarTicket =[\s\S]*?\n\s*\};/);
  const prMatch = modalSource.match(/const handleImprimirTicket =[\s\S]*?\n\s*\};/);
  assert.ok(dlMatch && prMatch);
  assert.match(dlMatch![0], /descargarPdfDocumento/);
  assert.equal(dlMatch![0].includes('iframe'), false);
  assert.match(prMatch![0], /pdfDocToValidBlob/);
  assert.match(prMatch![0], /iframe\.contentWindow\?\.print\(\)/);
  assert.equal(prMatch![0].includes('descargarPdfDocumento'), false);

  // Verificar que generarBoletaTermica80mm produce siempre ticket de 80mm para pagada, pendiente y vencida
  const cliente = {
    id: CLIENTE_ID,
    nombre_completo: 'Cliente Prueba Ticket',
    documento: '1234567',
    direccion: 'Calle Principal 123',
    telefono: '0981111222',
    email: 'test@aguateria.py',
    fecha_alta: '2026-01-01',
  };
  const medidor = {
    id: MEDIDOR_ID,
    cliente_id: CLIENTE_ID,
    numero_medidor: 45,
    direccion: 'Calle Principal 123',
    zona: 'Centro',
    latitud: -25.401,
    longitud: -57.361,
    estado: 'activo' as const,
    fecha_instalacion: '2026-01-01',
    fecha_corte: null,
    mora_congelada: 0,
  };

  for (const estado of ['pagada', 'pendiente', 'vencida'] as const) {
    const factura = {
      id: `fac-${estado}`,
      cliente_id: CLIENTE_ID,
      medidor_id: MEDIDOR_ID,
      periodo_facturado: '2026-11',
      fecha_emision: '2026-12-01',
      fecha_vencimiento: '2026-12-10',
      lectura_anterior: 100,
      lectura_actual: 112,
      consumo_m3: 12,
      total: 35700,
      saldo: estado === 'pagada' ? 0 : 35700,
      estado,
      es_tercera_boleta: false,
      alerta_consumo_elevado: false,
      detalles: [
        {
          id: 'det-1',
          factura_id: `fac-${estado}`,
          concepto: 'consumo_agua' as const,
          descripcion: 'Consumo de agua potable (12 m³)',
          monto: 35000,
        },
        {
          id: 'det-2',
          factura_id: `fac-${estado}`,
          concepto: 'erssan' as const,
          descripcion: 'Aporte Ley ERSSAN (2%)',
          monto: 700,
        },
      ],
    };

    const doc = generarBoletaTermica80mm({
      factura,
      cliente,
      medidor,
      detalles: factura.detalles,
    });
    assert.equal(Math.round(doc.internal.pageSize.getWidth()), 80);
  }
});

test('19. Flujo post-guardado de lectura: elimina auto-avance 1.4s, resuelve datos de factura y permite Imprimir Ticket 80mm o Siguiente Medidor', async () => {
  const lecturasViewPath = path.resolve(process.cwd(), 'src/components/LecturasMobileView.tsx');
  const lecturasSource = fs.readFileSync(lecturasViewPath, 'utf8');

  // 1. Verificar eliminación del temporizador automático de 1.4 segundos
  assert.equal(lecturasSource.includes('autoAdvanceTimerRef'), false);
  assert.equal(/setTimeout\([^)]*1400/.test(lecturasSource), false);

  // 2. Verificar Modal de Éxito y sus dos botones principales + pregunta post-impresión
  assert.match(lecturasSource, /Lectura guardada \(\{lecturaConfirmadaExito\.consumoM3\} m³\)/);
  assert.match(lecturasSource, /Imprimir Ticket 80mm/);
  assert.match(lecturasSource, /Siguiente Medidor/);
  assert.match(lecturasSource, /mostrarConfirmacionSiguiente/);
  assert.match(lecturasSource, /handleImprimirTicketExito/);
  assert.match(lecturasSource, /handleAvanzarSiguienteMedidorDesdeExito/);

  // 3. Verificar db.getDatosTicketParaLectura tanto antes como después de emitir factura formal
  db.clearData();
  const mock = createStatefulSupabaseMock();
  mock.tables.lecturas.push({
    id: 'eeeeeeee-1111-4111-8111-111111111111',
    medidor_id: MEDIDOR_ID,
    periodo: '2026-11',
    fecha_lectura: '2026-11-15',
    lectura_anterior: 85,
    lectura_actual: 100,
    consumo_m3: 15,
    foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
    estado: 'confirmada',
    registrado_por: LECTOR_USER_ID,
    fecha_registro: '2026-11-15T10:00:00Z',
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const reg = await db.registrarLecturaAsync(
    {
      numeroMedidor: mock.tables.medidores[0].numero_medidor,
      lecturaActual: 115,
      fechaLectura: '2026-12-09',
      fotoUrl: 'data:image/jpeg;base64,/9j/demo',
      estado: 'confirmada',
      registradoPorId: LECTOR_USER_ID,
    },
    { clientOverride: mock.client }
  );

  // Caso A: Lectura recién guardada sin factura emitida aún -> calcula liquidación provisional sin mutar facturas
  const antesCount = db.getFullData().facturas.length;
  const datosProvisionales = db.getDatosTicketParaLectura(reg.lectura);
  assert.ok(datosProvisionales, 'Debe resolver datos de ticket incluso antes de emitir factura');
  assert.equal(datosProvisionales!.esProvisional, true);
  assert.equal(datosProvisionales!.factura.consumo_m3, reg.consumoM3);
  assert.equal(datosProvisionales!.factura.consumo_m3, 15);
  assert.ok(datosProvisionales!.detalles.length > 0);
  assert.equal(db.getFullData().facturas.length, antesCount);

  const docProv = generarBoletaTermica80mm({
    factura: datosProvisionales!.factura,
    cliente: datosProvisionales!.cliente,
    medidor: datosProvisionales!.medidor,
    detalles: datosProvisionales!.detalles,
    facturasMedidor: datosProvisionales!.facturasMedidor,
    boletasVencidasAnteriores: datosProvisionales!.boletasVencidasAnteriores,
  });
  assert.equal(Math.round(docProv.internal.pageSize.getWidth()), 80);

  // Caso B: Cuando ya existe una factura emitida para esa lectura/período -> usa la factura real
  const emitida = await db.generarFacturaIndividualAsync({
    numeroMedidor: mock.tables.medidores[0].numero_medidor,
    periodoConsumo: '2026-12',
    periodoFacturado: '2026-12',
    clientOverride: mock.client,
  });
  const datosReales = db.getDatosTicketParaLectura(reg.lectura);
  assert.ok(datosReales);
  assert.equal(datosReales!.esProvisional, false);
  assert.equal(datosReales!.factura.id, emitida.factura.id);
});

test('20. Confirmar lectura persiste factura real en Supabase con períodos editables y maneja errores RLS sin mostrar modal de éxito', async () => {
  const lecturasViewPath = path.resolve(process.cwd(), 'src/components/LecturasMobileView.tsx');
  const lecturasSource = fs.readFileSync(lecturasViewPath, 'utf8');

  // 1. Verificar inputs editables de Período de Consumo y Período Facturado en LecturasMobileView
  assert.match(lecturasSource, /id="periodo-consumo-input"[\s\S]*?type="month"/);
  assert.match(lecturasSource, /id="periodo-facturado-input"[\s\S]*?type="month"/);
  assert.match(lecturasSource, /Período de Consumo/);
  assert.match(lecturasSource, /Período Facturado/);

  // 2. Verificar que ejecutarRegistroFinal persiste con await db.generarFacturaIndividualAsync y limpia éxito ante error
  const fnMatch = lecturasSource.match(
    /const ejecutarRegistroFinal = async[\s\S]*?\n  \};/
  );
  assert.ok(fnMatch, 'Debe existir ejecutarRegistroFinal en LecturasMobileView.tsx');
  const fnBody = fnMatch![0];
  assert.match(fnBody, /periodo:\s*periodoConsumoFinal/);
  assert.match(fnBody, /await db\.generarFacturaIndividualAsync\s*\(\{/);
  assert.match(fnBody, /periodoConsumo:\s*periodoConsumoFinal/);
  assert.match(fnBody, /periodoFacturado:\s*periodoFacturadoFinal/);
  assert.match(fnBody, /db\.getFacturaPorId\(facturaRes\.factura\.id\)/);
  assert.match(fnBody, /catch\s*\(err:\s*any\)\s*\{[\s\S]*?setLecturaConfirmadaExito\(null\)[\s\S]*?mostrarToast\('error',\s*errMsg\)/);

  // Verificar que handleImprimirTicketExito imprime usando la factura persistida en DB y SOLO imprime (sin descargar PDF)
  const imprimirMatch = lecturasSource.match(
    /const handleImprimirTicketExito = \(\) => \{[\s\S]*?\n  \};/
  );
  assert.ok(imprimirMatch, 'Debe existir handleImprimirTicketExito');
  const imprimirBody = imprimirMatch![0];
  assert.match(imprimirBody, /db\.getFacturaPorId\(lecturaConfirmadaExito\.factura\.id\)/);
  assert.match(imprimirBody, /generarBoletaTermica80mm\s*\(\{/);
  assert.match(imprimirBody, /pdfDocToValidBlob\s*\(/);
  assert.match(imprimirBody, /URL\.createObjectURL\s*\(/);
  assert.match(imprimirBody, /document\.createElement\(\s*['"]iframe['"]\s*\)/);
  assert.match(imprimirBody, /iframe\.contentWindow\?\.print\(\)/);
  assert.equal(
    imprimirBody.includes('descargarPdfDocumento'),
    false,
    'handleImprimirTicketExito NO debe descargar el archivo PDF al presionar Imprimir Ticket'
  );
  assert.equal(
    /\.save\s*\(/.test(imprimirBody),
    false,
    'handleImprimirTicketExito NO debe llamar a doc.save()'
  );

  // 3. Prueba end-to-end contra Supabase mock: lectura en 2026-12-09 con períodos editados 2026-11 -> 2026-12
  db.clearData();
  const mock = createStatefulSupabaseMock();
  mock.tables.lecturas.push({
    id: 'ffffffff-1111-4111-8111-111111111111',
    medidor_id: MEDIDOR_ID,
    periodo: '2026-10',
    fecha_lectura: '2026-10-20',
    lectura_anterior: 50,
    lectura_actual: 60,
    consumo_m3: 10,
    foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
    estado: 'confirmada',
    registrado_por: LECTOR_USER_ID,
    fecha_registro: '2026-10-20T10:00:00Z',
  });
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const reg = await db.registrarLecturaAsync(
    {
      numeroMedidor: mock.tables.medidores[0].numero_medidor,
      lecturaActual: 75,
      fechaLectura: '2026-12-09',
      periodo: '2026-11',
      fotoUrl: 'data:image/jpeg;base64,/9j/demo',
      estado: 'confirmada',
      registradoPorId: LECTOR_USER_ID,
    },
    { clientOverride: mock.client }
  );

  assert.equal(reg.lectura.periodo, '2026-11');
  assert.equal(reg.consumoM3, 15);
  assert.equal(mock.tables.lecturas[1].periodo, '2026-11');

  const facRes = await db.generarFacturaIndividualAsync({
    numeroMedidor: mock.tables.medidores[0].numero_medidor,
    periodoConsumo: '2026-11',
    periodoFacturado: '2026-12',
    clientOverride: mock.client,
  });

  // Persistida en Supabase mock (tablas facturas y detalle_factura)
  assert.equal(mock.tables.facturas.length, 1);
  assert.equal(mock.tables.facturas[0].id, facRes.factura.id);
  assert.equal(mock.tables.facturas[0].periodo_consumo, '2026-11');
  assert.equal(mock.tables.facturas[0].periodo_facturado, '2026-12');
  assert.ok(mock.tables.detalle_factura.length >= 2);

  // Recarga desde Supabase confirma disponibilidad inmediata en Facturación y para el ticket 80mm
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  const facturaDb = db.getFacturaPorId(facRes.factura.id);
  assert.ok(facturaDb, 'La factura debe existir tras recargar desde Supabase');
  assert.equal(facturaDb!.factura.periodo_consumo, '2026-11');
  assert.equal(facturaDb!.factura.periodo_facturado, '2026-12');

  const docTicket = generarBoletaTermica80mm({
    factura: facturaDb!.factura,
    cliente: facturaDb!.cliente,
    medidor: facturaDb!.medidor,
    detalles: facturaDb!.detalles,
  });
  assert.equal(Math.round(docTicket.internal.pageSize.getWidth()), 80);

  // 4. Error RLS en facturas debe lanzar excepción y NO mutar facturas en memoria
  const mockRlsError = createStatefulSupabaseMock();
  mockRlsError.tables.lecturas.push({
    id: 'ffffffff-2222-4222-8222-222222222222',
    medidor_id: MEDIDOR_ID,
    periodo: '2026-11',
    fecha_lectura: '2026-12-09',
    lectura_anterior: 60,
    lectura_actual: 72,
    consumo_m3: 12,
    foto_medidor_url: 'data:image/jpeg;base64,/9j/demo',
    estado: 'confirmada',
    registrado_por: LECTOR_USER_ID,
    fecha_registro: '2026-12-09T10:00:00Z',
  });
  await db.loadFromSupabase({ clientOverride: mockRlsError.client, force: true });
  mockRlsError.setFailInsert({
    message: 'new row violates row-level security policy for table "facturas"',
    code: '42501',
  });
  const facturasAntesError = db.getFullData().facturas.length;

  await assert.rejects(
    async () => {
      await db.generarFacturaIndividualAsync({
        numeroMedidor: mockRlsError.tables.medidores[0].numero_medidor,
        periodoConsumo: '2026-11',
        periodoFacturado: '2026-12',
        clientOverride: mockRlsError.client,
      });
    },
    /Error persistiendo factura/
  );
  assert.equal(db.getFullData().facturas.length, facturasAntesError);
});

test('Test 21: schema.sql y SCHEMA_SQL permiten al rol lectura persistir facturas desde Lecturas (RLS)', () => {
  const schemaDisk = fs.readFileSync(path.resolve(process.cwd(), 'supabase/schema.sql'), 'utf8');
  assert.equal(SCHEMA_SQL, schemaDisk, 'src/services/schemaSql.ts debe estar sincronizado con supabase/schema.sql');

  // 1. Política INSERT en facturas reemplaza facturas_insert_admin por facturas_insert_roles con admin y lectura
  assert.match(SCHEMA_SQL, /DROP POLICY IF EXISTS "facturas_insert_admin" ON public\.facturas;/);
  assert.match(
    SCHEMA_SQL,
    /CREATE POLICY "facturas_insert_roles"\s+ON public\.facturas FOR INSERT TO authenticated\s+WITH CHECK \(\s*public\.get_user_rol\(auth\.uid\(\)\) IN \('admin', 'lectura'\)\s*\);/
  );
  assert.doesNotMatch(SCHEMA_SQL, /CREATE POLICY "facturas_insert_admin"/);

  // 2. Políticas complementarias para persistir detalle_factura, consolidar factura N-1 y marcar cargos_pendientes
  assert.match(
    SCHEMA_SQL,
    /CREATE POLICY "facturas_select"\s+ON public\.facturas FOR SELECT TO authenticated\s+USING \(public\.get_user_rol\(auth\.uid\(\)\) IN \('admin', 'cobrador', 'lectura'\)\);/
  );
  assert.match(
    SCHEMA_SQL,
    /CREATE POLICY "facturas_update_roles"\s+ON public\.facturas FOR UPDATE TO authenticated\s+USING \(public\.get_user_rol\(auth\.uid\(\)\) IN \('admin', 'lectura'\)\)\s+WITH CHECK \(\s*public\.is_admin\(\)\s+OR \(\s*public\.get_user_rol\(auth\.uid\(\)\) = 'lectura'\s+AND estado = 'refinanciada'\s+AND saldo_pendiente = 0\s*\)\s*\);/
  );
  assert.match(
    SCHEMA_SQL,
    /CREATE POLICY "detalle_factura_insert_roles"\s+ON public\.detalle_factura FOR INSERT TO authenticated\s+WITH CHECK \(\s*public\.get_user_rol\(auth\.uid\(\)\) IN \('admin', 'lectura'\)\s*\);/
  );
  assert.match(
    SCHEMA_SQL,
    /CREATE POLICY "cargos_pendientes_update_roles"\s+ON public\.cargos_pendientes FOR UPDATE TO authenticated\s+USING \(public\.get_user_rol\(auth\.uid\(\)\) IN \('admin', 'lectura'\)\)\s+WITH CHECK \(\s*public\.is_admin\(\)\s+OR \(\s*public\.get_user_rol\(auth\.uid\(\)\) = 'lectura'\s+AND estado = 'facturado'\s*\)\s*\);/
  );
});
