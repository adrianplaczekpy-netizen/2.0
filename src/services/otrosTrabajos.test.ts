/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './database';
import { calcularPlanOtrosTrabajos } from './facturacionHelpers';
import { calcularFacturaIndividual } from './billingEngine';
import { TARIFAS_DEFAULT } from './billingRules';
import { limpiarDescripcionConceptoPDF } from './pdfService';
import { SCHEMA_SQL } from './schemaSql';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const COLUMNAS_CARGOS_PENDIENTES = new Set([
  'id',
  'medidor_id',
  'cliente_id',
  'fecha_trabajo',
  'descripcion',
  'monto',
  'periodo_facturacion',
  'estado',
  'factura_id',
  'comprobante_url',
  'registrado_por',
  'fecha_registro',
  'motivo_anulacion',
]);

const CLIENTE_ID = '11111111-1111-4111-8111-111111111111';
const MEDIDOR_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_USER_ID = '33333333-3333-4333-8333-333333333333';
const FACTURA_EMITIDA_ID = '44444444-4444-4444-8444-444444444444';

function createStatefulSupabaseMock(options?: {
  failInsertError?: string | null;
  failUpdateError?: string | null;
  sessionUser?: { id: string; email: string } | null;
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
        nombre_completo: 'Carlos Benítez',
        documento: '3456789',
        direccion: 'Calle Palma 123',
        telefono: '0981123456',
        email: 'carlos@example.com',
        fecha_alta: '2026-01-05',
      },
    ],
    medidores: [
      {
        id: MEDIDOR_ID,
        numero_medidor: 3,
        cliente_id: CLIENTE_ID,
        direccion: 'Calle Palma 123',
        zona: 'Centro',
        estado: 'activo',
        lectura_inicial: 0,
        fecha_instalacion: '2026-01-05',
      },
    ],
    contratos: [],
    lecturas: [],
    facturas: [
      {
        id: FACTURA_EMITIDA_ID,
        medidor_id: MEDIDOR_ID,
        cliente_id: CLIENTE_ID,
        periodo_consumo: '2026-09',
        periodo_facturado: '2026-10',
        fecha_emision: '2026-10-01',
        fecha_vencimiento: '2026-10-31',
        estado: 'pagada',
        total: 36720,
        saldo_pendiente: 0,
        monto_pagado: 36720,
        es_tercera_boleta: false,
        alerta_consumo_elevado: false,
        numero_boleta_medidor: 1,
        lectura_anterior: 0,
        lectura_actual: 5,
        consumo_m3: 5,
      },
    ],
    detalle_factura: [],
    pagos: [],
    cargos_pendientes: [],
    planes_financiamiento: [],
    usuarios: [
      {
        id: ADMIN_USER_ID,
        nombre_completo: 'Administrador Principal',
        email: 'admin@aguasanjacinto.py',
        rol: 'admin',
      },
    ],
  };

  let mutableFailInsert = options?.failInsertError ?? null;
  let mutableFailUpdate = options?.failUpdateError ?? null;

  const validateCargoRow = (payload: Record<string, any>, isInsert: boolean) => {
    for (const key of Object.keys(payload)) {
      if (!COLUMNAS_CARGOS_PENDIENTES.has(key)) {
        return `Could not find the '${key}' column of 'cargos_pendientes' in the schema cache`;
      }
    }
    if (isInsert) {
      const notNullCols = [
        'id',
        'medidor_id',
        'cliente_id',
        'fecha_trabajo',
        'descripcion',
        'monto',
        'periodo_facturacion',
        'estado',
      ];
      for (const col of notNullCols) {
        if (payload[col] === undefined || payload[col] === null || payload[col] === '') {
          return `null value in column '${col}' of relation 'cargos_pendientes' violates not-null constraint`;
        }
      }
      if (!UUID_REGEX.test(payload.id)) {
        return `invalid input syntax for type uuid: "${payload.id}"`;
      }
      if (!UUID_REGEX.test(payload.medidor_id) || !UUID_REGEX.test(payload.cliente_id)) {
        return 'invalid input syntax for type uuid in foreign key';
      }
      if (payload.registrado_por && !UUID_REGEX.test(payload.registrado_por)) {
        return `invalid input syntax for type uuid: "${payload.registrado_por}"`;
      }
    }
    if (payload.monto !== undefined && Number(payload.monto) <= 0) {
      return 'new row for relation "cargos_pendientes" violates check constraint "cargos_pendientes_monto_check"';
    }
    return null;
  };

  const makeBuilder = (tableName: string) => {
    let op: 'select' | 'insert' | 'update' = 'select';
    let payload: any = null;
    const filters: { col: string; val: any }[] = [];

    const execute = async () => {
      if (op === 'insert') {
        if (mutableFailInsert) {
          return { data: null, error: { message: mutableFailInsert } };
        }
        const rows = Array.isArray(payload) ? payload : [payload];
        for (const r of rows) {
          if (tableName === 'cargos_pendientes') {
            const schemaErr = validateCargoRow(r, true);
            if (schemaErr) return { data: null, error: { message: schemaErr } };
          }
          tables[tableName].push({ ...r });
        }
        return { data: rows, error: null };
      }

      if (op === 'update') {
        if (mutableFailUpdate) {
          return { data: null, error: { message: mutableFailUpdate } };
        }
        if (tableName === 'cargos_pendientes') {
          const schemaErr = validateCargoRow(payload, false);
          if (schemaErr) return { data: null, error: { message: schemaErr } };
        }
        const matched = tables[tableName].filter((row) =>
          filters.every((f) => row[f.col] === f.val)
        );
        for (const row of matched) {
          Object.assign(row, payload);
        }
        return { data: matched, error: null };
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
    setFailInsert(msg: string | null) {
      mutableFailInsert = msg;
    },
    setFailUpdate(msg: string | null) {
      mutableFailUpdate = msg;
    },
    client: {
      auth: {
        async getSession() {
          const user =
            options && 'sessionUser' in options
              ? options.sessionUser
              : { id: ADMIN_USER_ID, email: 'admin@aguasanjacinto.py' };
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

test('1. agregarCargoPendienteAsync inserta en public.cargos_pendientes con UUID válido y persiste tras recargar desde Supabase', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();

  const cargaInicial = await db.loadFromSupabase({
    clientOverride: mock.client,
    force: true,
    silentIfUnauthenticated: false,
  });
  assert.equal(cargaInicial.ok, true);

  const creado = await db.agregarCargoPendienteAsync(
    {
      medidor_id: MEDIDOR_ID,
      cliente_id: CLIENTE_ID,
      fecha_trabajo: '2026-11-10',
      descripcion: 'Cambio de llave de paso 3/4',
      monto: 45000,
      periodo_facturacion: '2026-11',
      registrado_por: 'Administración Técnica',
    },
    { clientOverride: mock.client }
  );

  assert.match(creado.id, UUID_REGEX);
  assert.equal(creado.estado, 'pendiente');
  assert.equal(creado.registrado_por, ADMIN_USER_ID);
  assert.equal(mock.tables.cargos_pendientes.length, 1);
  assert.equal(mock.tables.cargos_pendientes[0].id, creado.id);
  assert.equal(mock.tables.cargos_pendientes[0].registrado_por, ADMIN_USER_ID);

  // Simular F5 / recarga completa desde Supabase
  db.clearData();
  assert.equal(db.getCargos().total, 0);

  const recarga = await db.loadFromSupabase({
    clientOverride: mock.client,
    force: true,
    silentIfUnauthenticated: false,
  });
  assert.equal(recarga.ok, true);

  const listado = db.getCargos();
  assert.equal(listado.total, 1);
  assert.equal(listado.cargos[0].id, creado.id);
  assert.equal(listado.cargos[0].descripcion, 'Cambio de llave de paso 3/4');
  assert.equal(listado.cargos[0].monto, 45000);
  assert.equal(listado.cargos[0].periodo_facturacion, '2026-11');
  assert.equal(listado.cargos[0].registradoPorNombre, 'Administrador Principal');
});

test('2. actualizarCargoPendienteAsync actualiza el cargo en Supabase sin enviar columnas inexistentes y persiste tras recarga', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const creado = await db.agregarCargoPendienteAsync(
    {
      medidor_id: MEDIDOR_ID,
      cliente_id: CLIENTE_ID,
      fecha_trabajo: '2026-11-10',
      descripcion: 'Reparación caño vereda',
      monto: 35000,
      periodo_facturacion: '2026-11',
      registrado_por: ADMIN_USER_ID,
    },
    { clientOverride: mock.client }
  );

  const actualizado = await db.actualizarCargoPendienteAsync(
    creado.id,
    {
      descripcion: 'Reparación caño vereda + codo PVC',
      monto: 52000,
      periodo_facturacion: '2026-12',
      fecha_trabajo: '2026-11-12',
    },
    'Administrador Principal',
    { clientOverride: mock.client }
  );

  assert.equal(actualizado.monto, 52000);
  assert.equal(actualizado.periodo_facturacion, '2026-12');
  assert.equal(mock.tables.cargos_pendientes[0].descripcion, 'Reparación caño vereda + codo PVC');
  assert.equal(mock.tables.cargos_pendientes[0].monto, 52000);

  // Intentar mover a período 2026-10 que ya tiene factura emitida debe fallar
  await assert.rejects(
    () =>
      db.actualizarCargoPendienteAsync(
        creado.id,
        { periodo_facturacion: '2026-10' },
        'Administrador Principal',
        { clientOverride: mock.client }
      ),
    /NUNCA se puede mover un cargo/
  );

  // Recargar desde Supabase y verificar que persiste la edición válida
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  const listado = db.getCargos();
  assert.equal(listado.total, 1);
  assert.equal(listado.cargos[0].monto, 52000);
  assert.equal(listado.cargos[0].periodo_facturacion, '2026-12');
});

test('3. anularCargoPendienteAsync actualiza estado=anulado y motivo_anulacion en Supabase y persiste tras recarga', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const creado = await db.agregarCargoPendienteAsync(
    {
      medidor_id: MEDIDOR_ID,
      cliente_id: CLIENTE_ID,
      fecha_trabajo: '2026-11-10',
      descripcion: 'Instalación caja protectora',
      monto: 80000,
      periodo_facturacion: '2026-11',
      registrado_por: ADMIN_USER_ID,
    },
    { clientOverride: mock.client }
  );

  const anulado = await db.anularCargoPendienteAsync(
    creado.id,
    'Trabajo cancelado por solicitud del cliente',
    'Administrador Principal',
    { clientOverride: mock.client }
  );

  assert.equal(anulado.estado, 'anulado');
  assert.ok(anulado.motivo_anulacion?.includes('Trabajo cancelado por solicitud del cliente'));
  assert.equal(mock.tables.cargos_pendientes[0].estado, 'anulado');

  // Recargar desde Supabase
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });
  const listado = db.getCargos();
  assert.equal(listado.cargos[0].estado, 'anulado');
  assert.ok(listado.cargos[0].motivo_anulacion?.includes('Administrador Principal'));
});

test('4. Si Supabase falla en INSERT o UPDATE, lanza error y NO modifica el estado local en memoria', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // Falla INSERT
  mock.setFailInsert('new row violates row-level security policy for table "cargos_pendientes"');
  await assert.rejects(
    () =>
      db.agregarCargoPendienteAsync(
        {
          medidor_id: MEDIDOR_ID,
          cliente_id: CLIENTE_ID,
          fecha_trabajo: '2026-11-10',
          descripcion: 'Cargo que debe fallar',
          monto: 25000,
          periodo_facturacion: '2026-11',
          registrado_por: ADMIN_USER_ID,
        },
        { clientOverride: mock.client }
      ),
    /Error al registrar cargo en Supabase/
  );
  assert.equal(db.getCargos().total, 0, 'No debe agregar el cargo en memoria si Supabase falla');

  // Insert exitoso para probar fallo de UPDATE y ANULAR
  mock.setFailInsert(null);
  const creado = await db.agregarCargoPendienteAsync(
    {
      medidor_id: MEDIDOR_ID,
      cliente_id: CLIENTE_ID,
      fecha_trabajo: '2026-11-10',
      descripcion: 'Cargo válido inicial',
      monto: 30000,
      periodo_facturacion: '2026-11',
      registrado_por: ADMIN_USER_ID,
    },
    { clientOverride: mock.client }
  );

  mock.setFailUpdate('permission denied for table cargos_pendientes');
  await assert.rejects(
    () =>
      db.actualizarCargoPendienteAsync(
        creado.id,
        { monto: 99000, descripcion: 'No debe aplicarse localmente' },
        'admin',
        { clientOverride: mock.client }
      ),
    /Error al actualizar cargo en Supabase/
  );
  assert.equal(db.getCargos().cargos[0].monto, 30000);
  assert.equal(db.getCargos().cargos[0].descripcion, 'Cargo válido inicial');

  await assert.rejects(
    () =>
      db.anularCargoPendienteAsync(creado.id, 'Motivo cualquiera válido', 'admin', {
        clientOverride: mock.client,
      }),
    /Error al anular cargo en Supabase/
  );
  assert.equal(db.getCargos().cargos[0].estado, 'pendiente');
});

test('5. calcularPlanOtrosTrabajos valida entradas y calcula montoCuota automáticamente', () => {
  const ok = calcularPlanOtrosTrabajos({
    descripcion: 'Extensión de cañería principal 15m',
    montoTotal: 150000,
    cantidadCuotas: 3,
    periodoInicio: '2026-12',
  });
  assert.equal(ok.valido, true);
  assert.equal(ok.montoTotal, 150000);
  assert.equal(ok.cantidadCuotas, 3);
  assert.equal(ok.montoCuota, 50000);
  assert.equal(ok.periodoInicio, '2026-12');

  const descCorta = calcularPlanOtrosTrabajos({
    descripcion: 'ab',
    montoTotal: 100000,
    cantidadCuotas: 2,
    periodoInicio: '2026-12',
  });
  assert.equal(descCorta.valido, false);

  const montoCero = calcularPlanOtrosTrabajos({
    descripcion: 'Cambio de llave maestra',
    montoTotal: 0,
    cantidadCuotas: 2,
    periodoInicio: '2026-12',
  });
  assert.equal(montoCero.valido, false);

  const cuotasInvalidas = calcularPlanOtrosTrabajos({
    descripcion: 'Cambio de llave maestra',
    montoTotal: 90000,
    cantidadCuotas: 0,
    periodoInicio: '2026-12',
  });
  assert.equal(cuotasInvalidas.valido, false);
});

test('6. agregarPlanOtrosTrabajosAsync persiste plan en Supabase y aparece en ficha de cliente y listado', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const plan = await db.agregarPlanOtrosTrabajosAsync(
    {
      medidor_id: MEDIDOR_ID,
      cliente_id: CLIENTE_ID,
      descripcion: 'Reparación de acometida domiciliaria',
      monto_total: 180000,
      cantidad_cuotas: 3,
      periodo_inicio: '2026-11',
      registrado_por: ADMIN_USER_ID,
    },
    { clientOverride: mock.client }
  );

  assert.equal(plan.tipo, 'otros_trabajos');
  assert.equal(plan.monto_total, 180000);
  assert.equal(plan.cantidad_cuotas, 3);
  assert.equal(plan.monto_cuota, 60000);
  assert.equal(plan.cuotas_pagadas, 0);
  assert.equal(plan.estado, 'activo');
  assert.equal(mock.tables.planes_financiamiento.length, 1);

  // Verificar no mutación y mensaje accionable si falla Supabase por constraint desactualizado
  mock.setFailInsert('new row for relation "planes_financiamiento" violates check constraint "planes_financiamiento_tipo_check"');
  await assert.rejects(
    () =>
      db.agregarPlanOtrosTrabajosAsync(
        {
          medidor_id: MEDIDOR_ID,
          cliente_id: CLIENTE_ID,
          descripcion: 'Trabajo fallido',
          monto_total: 90000,
          cantidad_cuotas: 3,
          periodo_inicio: '2026-11',
          registrado_por: ADMIN_USER_ID,
        },
        { clientOverride: mock.client }
      ),
    (err: any) => {
      assert.match(err.message, /Error al registrar trabajo en cuotas/);
      assert.match(err.message, /planes_financiamiento_tipo_check/);
      assert.match(err.message, /SQL Editor/);
      return true;
    }
  );
  assert.equal(db.getPlanesOtrosTrabajosEnriquecidos().length, 1);
  assert.ok(SCHEMA_SQL.includes("'otros_trabajos'"));
  assert.ok(SCHEMA_SQL.includes('DROP CONSTRAINT IF EXISTS planes_financiamiento_tipo_check'));

  // Recargar desde Supabase y verificar enriquecimiento y ficha del cliente
  mock.setFailInsert(null);
  db.clearData();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const planesEnriquecidos = db.getPlanesOtrosTrabajosEnriquecidos();
  assert.equal(planesEnriquecidos.length, 1);
  assert.equal(planesEnriquecidos[0].descripcion, 'Reparación de acometida domiciliaria');
  assert.equal(planesEnriquecidos[0].numeroMedidor, 3);

  const detalleCliente = db.getClienteDetalle(CLIENTE_ID);
  assert.equal(detalleCliente.planesFinanciamiento.length, 1);
  assert.equal(detalleCliente.planesFinanciamiento[0].tipo, 'otros_trabajos');
});

test('7. calcularFacturaIndividual incluye planes activos de otros_trabajos según periodo_inicio, suma a ERSSAN y no avanza cuotas al emitir', () => {
  const medidor = {
    id: MEDIDOR_ID,
    numero_medidor: 3,
    cliente_id: CLIENTE_ID,
    direccion: 'Calle Palma 123',
    zona: 'Centro',
    latitud: -25.4,
    longitud: -57.3,
    estado: 'activo' as const,
    lectura_inicial: 0,
    fecha_instalacion: '2026-01-05',
    fecha_corte: null,
    mora_congelada: null,
  };

  const planActivo = {
    id: '55555555-5555-4555-8555-555555555555',
    medidor_id: MEDIDOR_ID,
    cliente_id: CLIENTE_ID,
    tipo: 'otros_trabajos' as const,
    descripcion: 'Cambio de caño maestro',
    monto_total: 150000,
    cantidad_cuotas: 3,
    monto_cuota: 50000,
    periodo_inicio: '2026-11',
    cuotas_pagadas: 0,
    estado: 'activo' as const,
    registrado_por: ADMIN_USER_ID,
    fecha_registro: '2026-11-01T10:00:00.000Z',
  };

  const planFuturo = {
    ...planActivo,
    id: '66666666-6666-4666-8666-666666666666',
    descripcion: 'Trabajo futuro',
    periodo_inicio: '2026-12',
  };

  const lectura = {
    id: '77777777-7777-4777-8777-777777777777',
    medidor_id: MEDIDOR_ID,
    periodo: '2026-10',
    lectura_anterior: 0,
    lectura_actual: 5,
    consumo_m3: 5,
    fecha_lectura: '2026-10-30',
    foto_medidor_url: 'data:image/png;base64,iVBORw0KGgo=',
    lector_id: ADMIN_USER_ID,
    registrado_por: ADMIN_USER_ID,
    fecha_registro: '2026-10-30T10:00:00.000Z',
    estado: 'confirmada' as const,
  };

  const res = calcularFacturaIndividual({
    medidor,
    clienteId: CLIENTE_ID,
    periodo: '2026-11',
    tarifa: TARIFAS_DEFAULT,
    lecturaMes: lectura,
    facturasImpagasAnteriores: [],
    cargosPendientes: [],
    planesFinanciamiento: [planActivo, planFuturo],
    correlativoPorMedidor: 2,
  });

  const detTrabajo = res.detalles.find((d) => d.concepto === 'otros_trabajos');
  assert.ok(detTrabajo);
  assert.equal(detTrabajo.descripcion, 'Trabajo: Cambio de caño maestro (Cuota 1 de 3)');
  assert.equal(detTrabajo.monto, 50000);
  // No debe haber otro trabajo del plan futuro
  assert.equal(res.detalles.filter((d) => d.concepto === 'otros_trabajos').length, 1);

  // Base ERSSAN = consumo mínimo (36.000) + cuota otros_trabajos (50.000) = 86.000 -> ERSSAN 2% = 1.720 -> Total = 87.720
  const detErssan = res.detalles.find((d) => d.concepto === 'erssan');
  assert.ok(detErssan);
  assert.equal(detErssan.monto, Math.round((36000 + 50000) * 0.02));
  assert.equal(res.factura.total, 86000 + detErssan.monto);

  // Emisión NO avanza cuotas_pagadas
  assert.equal(planActivo.cuotas_pagadas, 0);

  // PDF limpia conservando número de cuota para trabajo financiado, pero mantiene comportamiento previo en cargo común
  assert.equal(
    limpiarDescripcionConceptoPDF(detTrabajo.descripcion, 'otros_trabajos'),
    'TRABAJO: CAMBIO DE CAÑO MAESTRO (1 DE 3)'
  );
  assert.equal(
    limpiarDescripcionConceptoPDF('Cambio de caño (vereda)', 'otros_trabajos'),
    'CAMBIO DE CAÑO'
  );
});

test('8. registrarCobroAsync avanza cuotas_pagadas de otros_trabajos solo al cancelar factura y marca completado en la última cuota', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  const plan = await db.agregarPlanOtrosTrabajosAsync(
    {
      medidor_id: MEDIDOR_ID,
      cliente_id: CLIENTE_ID,
      descripcion: 'Instalación de caja protectora',
      monto_total: 100000,
      cantidad_cuotas: 2,
      periodo_inicio: '2026-11',
      registrado_por: ADMIN_USER_ID,
    },
    { clientOverride: mock.client }
  );

  // Emitir factura 1 (Cuota 1 de 2)
  db.registrarLectura({
    numeroMedidor: 3,
    lecturaActual: 5,
    fechaLectura: '2026-10-31',
    fotoUrl: 'data:image/png;base64,iVBORw0KGgo=',
    estado: 'confirmada',
  });
  const gen1 = await db.generarFacturaIndividualAsync({
    numeroMedidor: 3,
    periodoConsumo: '2026-10',
    periodoFacturado: '2026-11',
  });
  const fac1 = gen1.factura;
  const detPlan1 = gen1.detalles.find((d) => d.concepto === 'otros_trabajos');
  assert.equal(detPlan1?.descripcion, 'Trabajo: Instalación de caja protectora (Cuota 1 de 2)');

  // Pago parcial NO debe avanzar cuota
  await db.registrarCobroAsync({
    facturaId: fac1.id,
    monto: 20000,
    metodoPago: 'efectivo',
    numeroRecibo: '001-002-0000001',
    cobradorId: ADMIN_USER_ID,
  });
  assert.equal(db.getPlanesFinanciamiento().find((p) => p.id === plan.id)?.cuotas_pagadas, 0);

  // Saldo restante cancela factura 1 -> avanza a Cuota 1 pagada (estado sigue activo)
  await db.registrarCobroAsync({
    facturaId: fac1.id,
    monto: fac1.total - 20000,
    metodoPago: 'efectivo',
    numeroRecibo: '001-002-0000002',
    cobradorId: ADMIN_USER_ID,
  });
  let planActual = db.getPlanesFinanciamiento().find((p) => p.id === plan.id)!;
  assert.equal(planActual.cuotas_pagadas, 1);
  assert.equal(planActual.estado, 'activo');

  // Emitir y pagar factura 2 (Cuota 2 de 2) -> marca completado
  db.registrarLectura({
    numeroMedidor: 3,
    lecturaActual: 10,
    fechaLectura: '2026-11-30',
    fotoUrl: 'data:image/png;base64,iVBORw0KGgo=',
    estado: 'confirmada',
  });
  const gen2 = await db.generarFacturaIndividualAsync({
    numeroMedidor: 3,
    periodoConsumo: '2026-11',
    periodoFacturado: '2026-12',
  });
  const fac2 = gen2.factura;
  const detPlan2 = gen2.detalles.find((d) => d.concepto === 'otros_trabajos');
  assert.equal(detPlan2?.descripcion, 'Trabajo: Instalación de caja protectora (Cuota 2 de 2)');

  await db.registrarCobroAsync({
    facturaId: fac2.id,
    monto: fac2.total,
    metodoPago: 'efectivo',
    numeroRecibo: '001-002-0000003',
    cobradorId: ADMIN_USER_ID,
  });

  planActual = db.getPlanesFinanciamiento().find((p) => p.id === plan.id)!;
  assert.equal(planActual.cuotas_pagadas, 2);
  assert.equal(planActual.estado, 'completado');
});

test('9. Medidor 6: cobro de 3 cuotas con recibo_sin_valor_fiscal avanza cuotas_pagadas a 3/completado, trigger SQL no filtra tipo_comprobante y OtrosTrabajosView muestra Completado', async () => {
  db.clearData();
  const mock = createStatefulSupabaseMock();
  await db.loadFromSupabase({ clientOverride: mock.client, force: true });

  // A) Verificar que procesar_pago_factura en supabase/schema.sql actualiza planes_financiamiento sin condicionar a tipo_comprobante
  const fnMatch = SCHEMA_SQL.match(/CREATE OR REPLACE FUNCTION public\.procesar_pago_factura\(\)[\s\S]*?\$\$;/);
  assert.ok(fnMatch, 'Debe existir procesar_pago_factura en SCHEMA_SQL');
  assert.match(fnMatch![0], /UPDATE public\.planes_financiamiento/);
  assert.equal(/tipo_comprobante\s*=\s*'factura_legal'/.test(fnMatch![0]), false);

  // B) Caso Medidor 6: Plan de Otros Trabajos en 3 cuotas cobradas todas con recibo_sin_valor_fiscal
  const plan = await db.agregarPlanOtrosTrabajosAsync(
    {
      medidor_id: MEDIDOR_ID,
      cliente_id: CLIENTE_ID,
      descripcion: 'Reparación de cañería Medidor 6',
      monto_total: 150000,
      cantidad_cuotas: 3,
      periodo_inicio: '2026-11',
      registrado_por: ADMIN_USER_ID,
    },
    { clientOverride: mock.client }
  );

  const periodos = [
    { cons: '2026-10', fac: '2026-11', lec: 5, fecha: '2026-10-31', recibo: '001-002-0001' },
    { cons: '2026-11', fac: '2026-12', lec: 10, fecha: '2026-11-30', recibo: '001-002-0002' },
    { cons: '2026-12', fac: '2027-01', lec: 15, fecha: '2026-12-31', recibo: '001-002-0003' },
  ];

  for (let i = 0; i < periodos.length; i++) {
    const item = periodos[i];
    db.registrarLectura({
      numeroMedidor: 3,
      lecturaActual: item.lec,
      fechaLectura: item.fecha,
      fotoUrl: 'data:image/png;base64,iVBORw0KGgo=',
      estado: 'confirmada',
    });
    const gen = await db.generarFacturaIndividualAsync({
      numeroMedidor: 3,
      periodoConsumo: item.cons,
      periodoFacturado: item.fac,
    });
    const detTrab = gen.detalles.find((d) => d.concepto === 'otros_trabajos');
    assert.ok(detTrab, `Factura ${item.fac} debe incluir cuota ${i + 1} de 3`);

    const resCobro = await db.registrarCobroAsync({
      facturaId: gen.factura.id,
      monto: gen.factura.total,
      metodoPago: 'efectivo',
      tipoComprobante: 'recibo_sin_valor_fiscal',
      numeroRecibo: item.recibo,
      cobradorId: ADMIN_USER_ID,
    });
    assert.equal(resCobro.pago.tipo_comprobante, 'recibo_sin_valor_fiscal');
    assert.equal(resCobro.pago.factura_id, gen.factura.id);

    const planEnMemoria = db.getPlanesFinanciamiento().find((p) => p.id === plan.id)!;
    assert.equal(planEnMemoria.cuotas_pagadas, i + 1);
    assert.equal(planEnMemoria.estado, i === 2 ? 'completado' : 'activo');
  }

  // C) Si el plan en memoria/BD tuviera cuotas_pagadas >= cantidad_cuotas con estado aún en 'activo',
  // getPlanesOtrosTrabajosEnriquecidos debe devolver estado 'completado' y OtrosTrabajosView mostrarlo como Completado
  const planFinal = db.getPlanesFinanciamiento().find((p) => p.id === plan.id)!;
  planFinal.estado = 'activo';
  const enriquecidos = db.getPlanesOtrosTrabajosEnriquecidos({ estado: 'todos' });
  const itemEnriquecido = enriquecidos.find((p) => p.id === plan.id);
  assert.ok(itemEnriquecido);
  assert.equal(itemEnriquecido.estado, 'completado');
});

