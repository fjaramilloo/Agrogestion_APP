import test from 'node:test';
import assert from 'node:assert/strict';
import { es } from 'date-fns/locale';

import { parseLocalDate, formatLocalDate, getGanadoDateError } from '../src/utils/dateUtils';
import { sanitizeDecimalInput, parseDecimalInput } from '../src/utils/decimalInput';
import { isStrongPassword, evaluatePasswordRequirements } from '../src/utils/passwordUtils';
import {
  toDisplayValue,
  toStorageValue,
  getGmpRgb,
  calcularDiasEntreFechas,
  esPesajePosteriorAIngreso,
  calcularGmpUltimoPeriodo,
  calcularPesoEstimadoHoy,
  resolverDatosIngresoCeba,
  calcularResumenGmpVenta,
  esToroEntero,
  esHembra,
  puedeMoverAnimalALote,
  resolverEtapaAlMoverALote,
  calcularMetricasMapaPotreradas,
  evaluarLotesParaDespacho,
} from '../src/utils/ganancia';
import { calculateWeighingHistoryChain } from '../src/utils/gananciaRecalculator';

test('Fechas UTC-5: parseLocalDate y formatLocalDate nunca desplazan al día anterior', () => {
  const d = parseLocalDate('2026-05-01');
  assert.ok(d);
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 4);
  assert.equal(d.getDate(), 1);

  assert.equal(formatLocalDate('2026-05-01', 'dd/MM/yyyy'), '01/05/2026');
  assert.equal(formatLocalDate('2026-05-01T00:00:00Z', 'dd/MM/yyyy'), '01/05/2026');
  assert.equal(formatLocalDate('2026-05-01', 'MMM yyyy', { locale: es }).toLowerCase(), 'may 2026');
  assert.equal(formatLocalDate(null, 'dd/MM/yyyy', { fallback: 'Sin fecha' }), 'Sin fecha');
});

test('Cálculo de días calendario exactos sin desfase de zona horaria', () => {
  assert.equal(calcularDiasEntreFechas('2026-05-01', '2026-05-31'), 30);
  assert.equal(calcularDiasEntreFechas('2026-05-01T00:00:00Z', '2026-05-01'), 0);
  assert.equal(esPesajePosteriorAIngreso('2026-05-01', '2026-05-01'), false);
  assert.equal(esPesajePosteriorAIngreso('2026-05-02', '2026-05-01'), true);
});

test('Validación de fechas ganaderas rechaza fechas vacías o anteriores a 2000', () => {
  assert.ok(getGanadoDateError('', 'Fecha'));
  assert.ok(getGanadoDateError('1999-12-31', 'Fecha'));
  assert.ok(getGanadoDateError('2026-02-30', 'Fecha'));
  assert.equal(getGanadoDateError('2026-11-24', 'Fecha'), null);
});

test('Entradas decimales con coma (es-CO) y punto funcionan en reportes y pesajes', () => {
  assert.equal(sanitizeDecimalInput('250,5kg'), '250,5');
  assert.equal(parseDecimalInput('250,5'), 250.5);
  assert.equal(parseDecimalInput('410.75'), 410.75);
  assert.ok(Number.isNaN(parseDecimalInput('')));
});

test('Política de contraseñas exige mínimo 8 caracteres, mayúscula, minúscula y símbolo', () => {
  assert.equal(isStrongPassword('123456'), false);
  assert.equal(isStrongPassword('Abcdefgh'), false);
  assert.equal(isStrongPassword('Abcdefg1'), false);
  assert.equal(isStrongPassword('Ganado2026!'), true);
  assert.deepEqual(evaluatePasswordRequirements('Ganado2026!'), {
    minLength: true,
    hasUpper: true,
    hasLower: true,
    hasSpecial: true,
  });
});

test('Conversión GMP/GDP y semáforo PDF mantienen coherencia en ambos modos', () => {
  // 150 gr/día = 4.5 kg/mes (por debajo de umbralMedio=10 -> naranja [255, 152, 0])
  const gdpDisplayPobre = toDisplayValue(4.5, 'GDP');
  assert.equal(Math.round(gdpDisplayPobre), 150);
  const gmpReconstruido = toStorageValue(Number(gdpDisplayPobre.toFixed(0)), 'GDP');
  assert.deepEqual(getGmpRgb(gmpReconstruido, 10, 20), [255, 152, 0]);

  // 750 gr/día = 22.5 kg/mes (por encima de umbralAlto=20 -> verde [76, 175, 80])
  const gdpDisplayBueno = toDisplayValue(22.5, 'GDP');
  const gmpBueno = toStorageValue(Number(gdpDisplayBueno.toFixed(0)), 'GDP');
  assert.deepEqual(getGmpRgb(gmpBueno, 10, 20), [76, 175, 80]);
});

test('Recalculador en cascada actualiza peso_anterior, gdp y gmp tras ediciones o fechas retroactivas', () => {
  const chain = calculateWeighingHistoryChain(200, '2026-01-01', [
    { id: 'p2', fecha: '2026-03-02', peso: 230 }, // 30 días después de p1 -> +15 kg -> gdp 0.5, gmp 15
    { id: 'p1', fecha: '2026-01-31', peso: 215 }, // 30 días después ingreso -> +15 kg -> gdp 0.5, gmp 15
    { id: 'p0', fecha: '2026-01-01', peso: 200 }, // mismo día de ingreso -> gdp 0, gmp 0
  ]);

  assert.equal(chain.length, 3);
  assert.equal(chain[0].id, 'p0');
  assert.equal(chain[0].gdp_calculada, 0);
  assert.equal(chain[1].id, 'p1');
  assert.equal(chain[1].peso_anterior, 200);
  assert.equal(chain[1].gdp_calculada, 0.5);
  assert.equal(chain[1].gmp_calculada, 15);
  assert.equal(chain[2].id, 'p2');
  assert.equal(chain[2].peso_anterior, 215);
  assert.equal(chain[2].gdp_calculada, 0.5);
  assert.equal(chain[2].gmp_calculada, 15);
});

test('calcularGmpUltimoPeriodo y estimación zootécnica ignoran pesajes del mismo día de ingreso', () => {
  assert.equal(
    calcularGmpUltimoPeriodo({ fecha: '2026-01-01', peso: 210, gmp_calculada: 0 }, '2026-01-01', 210),
    null
  );
  const gmpReal = calcularGmpUltimoPeriodo(
    { fecha: '2026-02-01', peso: 231, gmp_calculada: 20.3226 },
    '2026-01-01',
    210
  );
  assert.equal(gmpReal, 20.3226);

  const est = calcularPesoEstimadoHoy({
    etapa: 'levante',
    fecha_ingreso: '2026-09-01',
    peso_ingreso: 240,
    registros_pesaje: [{ fecha: '2026-10-01', peso: 255, gmp_calculada: 15 }],
  });
  assert.ok(est.pesoEstimado >= 255);
  assert.equal(est.pesoActual, 255);
});

test('calcularGmpUltimoPeriodo ignora gmp_calculada=0 desfasada si hubo cambio real de peso', () => {
  // Caso animal 346-16: ingreso 324 kg (2026-01-01), pesaje 389 kg (2026-11-19), BD traía gmp_calculada=0
  const gmpDesdeIngreso = calcularGmpUltimoPeriodo(
    { fecha: '2026-11-19', peso: 389, gdp_calculada: 0, gmp_calculada: 0 },
    '2026-01-01',
    324
  );
  assert.ok(gmpDesdeIngreso !== null && Math.abs(gmpDesdeIngreso - 6.0559) < 0.01);

  // Caso con penúltimo pesaje y gmp_calculada=0 desfasada
  const gmpDesdePenultimo = calcularGmpUltimoPeriodo(
    { fecha: '2026-12-12', peso: 560, gdp_calculada: 0, gmp_calculada: 0 },
    '2025-03-12',
    230,
    { fecha: '2026-06-10', peso: 222 }
  );
  assert.ok(gmpDesdePenultimo !== null && Math.abs(gmpDesdePenultimo - 54.8108) < 0.01);

  // Si realmente mantuvo el mismo peso, retorna 0
  const gmpIgual = calcularGmpUltimoPeriodo(
    { fecha: '2026-02-01', peso: 350, gdp_calculada: 0, gmp_calculada: 0 },
    '2026-01-01',
    350
  );
  assert.equal(gmpIgual, 0);
});

test('resolverDatosIngresoCeba protege animales ya en ceba y alinea fecha con último peso al transicionar', () => {
  // Animal ya en ceba con fecha registrada: no debe sobrescribir ni fecha ni peso
  const yaEnCeba = resolverDatosIngresoCeba({
    etapaActual: 'ceba',
    etapaDestino: 'ceba',
    fechaIngreso: '2025-12-27',
    pesoIngreso: 436,
    fechaIngresoCebaActual: '2025-12-27',
    pesoIngresoCebaActual: 436,
    fechaUltimoPesaje: '2025-12-27',
    pesoActual: 436,
    fechaTransicion: '2026-12-09',
  });
  assert.deepEqual(yaEnCeba, {});

  // Animal que pasa de levante a ceba: empareja el pesoActual con la fecha real de ese pesaje
  const pasaACeba = resolverDatosIngresoCeba({
    etapaActual: 'levante',
    etapaDestino: 'ceba',
    fechaIngreso: '2025-09-17',
    pesoIngreso: 319,
    fechaUltimoPesaje: '2026-11-19',
    pesoActual: 430,
    fechaTransicion: '2026-12-09',
  });
  assert.deepEqual(pasaACeba, {
    fecha_ingreso_ceba: '2026-11-19',
    peso_ingreso_ceba: 430,
  });

  // Animal devuelto de ceba a levante: limpia campos de ceba
  const saleDeCeba = resolverDatosIngresoCeba({
    etapaActual: 'ceba',
    etapaDestino: 'levante',
  });
  assert.deepEqual(saleDeCeba, {
    fecha_ingreso_ceba: null,
    peso_ingreso_ceba: null,
  });
});

test('calcularResumenGmpVenta excluye tramos cortos extremos por fecha de ceba desfasada', () => {
  const resumen = calcularResumenGmpVenta([
    {
      pesoSalida: 544,
      fechaIngreso: '2025-08-20',
      pesoIngreso: 361,
      fechaInicioCeba: '2025-08-20',
      pesoInicioCeba: 361,
    },
    {
      pesoSalida: 560,
      fechaIngreso: '2025-12-27',
      pesoIngreso: 436,
      fechaInicioCeba: '2026-12-09', // 4 días antes -> 930 kg/mes, debe excluirse
      pesoInicioCeba: 436,
    },
  ], '2026-12-13');

  assert.ok(Math.abs(resumen.gmpCebaFinal - 11.4375) < 0.01);
  assert.ok(Math.abs(resumen.gmpTotalFinal - 11.0179) < 0.01);
});

test('Toros enteros y hembras de levante pueden pasar a lotes de Cría', () => {
  const toroCeba = { sexo: 'M', tipo_macho: 'toro', etapa: 'ceba' };
  const novilloCeba = { sexo: 'M', tipo_macho: 'novillo', etapa: 'ceba' };
  const novilloLevante = { sexo: 'M', tipo_macho: 'novillo', etapa: 'levante' };
  const hembraLevante = { sexo: 'H', tipo_macho: null, etapa: 'levante' };
  const hembraCeba = { sexo: 'H', tipo_macho: null, etapa: 'ceba' };

  assert.equal(esToroEntero(toroCeba), true);
  assert.equal(esToroEntero(novilloCeba), false);
  assert.equal(esToroEntero(hembraLevante), false);
  assert.equal(esHembra(hembraLevante), true);

  // Toro en ceba y hembra en levante pueden moverse a Cría; novillos o hembras en ceba no
  assert.equal(puedeMoverAnimalALote(toroCeba, 'ceba', 'cria'), true);
  assert.equal(puedeMoverAnimalALote(toroCeba, 'ceba', 'cría'), true);
  assert.equal(puedeMoverAnimalALote(toroCeba, 'ceba', 'levante'), false);
  assert.equal(puedeMoverAnimalALote(novilloCeba, 'ceba', 'cria'), false);
  assert.equal(puedeMoverAnimalALote(novilloLevante, 'levante', 'cria'), false);
  assert.equal(puedeMoverAnimalALote(hembraLevante, 'levante', 'cria'), true);
  assert.equal(puedeMoverAnimalALote(hembraCeba, 'ceba', 'cria'), false);

  // Al mover un toro a Cría conserva su etapa previa (ceba/levante) y no borra fecha/peso de ceba
  const etapaDestinoToro = resolverEtapaAlMoverALote(toroCeba, 'cria');
  assert.equal(etapaDestinoToro, 'ceba');
  const patch = resolverDatosIngresoCeba({
    etapaActual: 'ceba',
    etapaDestino: etapaDestinoToro,
    fechaIngreso: '2025-03-12',
    pesoIngreso: 227,
    fechaIngresoCebaActual: '2026-06-10',
    pesoIngresoCebaActual: 428,
  });
  assert.deepEqual(patch, {});

  // Al mover una hembra de Levante a Cría sí transiciona a etapa cria
  assert.equal(resolverEtapaAlMoverALote(hembraLevante, 'cria'), 'cria');
});

test('Ganado sin seguimiento de peso conserva conteo en mapa pero no contamina promedios ni despachos', () => {
  const metricas = calcularMetricasMapaPotreradas([
    {
      id: 'vaca-1',
      id_potrerada: 'lote-cria',
      nombre_propietario: 'JG',
      etapa: 'cria',
      sexo: 'H',
      sin_seguimiento_peso: true,
      fecha_ingreso: '2024-01-10',
      peso_ingreso: null,
      registros_pesaje: [],
    },
    {
      id: 'vaca-2',
      id_potrerada: 'lote-cria',
      nombre_propietario: 'JG',
      etapa: 'cria',
      sexo: 'H',
      sin_seguimiento_peso: true,
      fecha_ingreso: '2024-01-10',
      peso_ingreso: null,
      registros_pesaje: [],
    },
  ], '2026-12-17');

  const loteCria = metricas.get('lote-cria');
  assert.ok(loteCria);
  assert.equal(loteCria.total_animales, 2);
  assert.equal(loteCria.peso_promedio, 0);
  assert.equal(loteCria.dias_sin_pesar, 0);

  const despachos = evaluarLotesParaDespacho([
    {
      id: 'novilla-1',
      id_potrerada: 'lote-lev-h',
      potreradaNombre: 'Levante Hembras JG',
      etapa: 'levante',
      sin_seguimiento_peso: true,
      fecha_ingreso: '2025-01-10',
      peso_ingreso: null,
      estado: 'activo',
      registros_pesaje: [],
    },
  ], 380, 'levante_preceba', '2026-12-17');

  assert.equal(despachos.proximosVigentes.length, 0);
  assert.equal(despachos.atrasadosPorConfirmar.length, 0);
});
