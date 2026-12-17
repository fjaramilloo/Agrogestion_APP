import { getLocalIsoDate } from './dateUtils';

// Utilidad centralizada para manejo de unidades de ganancia de peso
// BD siempre almacena en kg/mes (GMP). Solo el display cambia según el modo.

export type ModoGanancia = 'GMP' | 'GDP';
export type GmpColorVariant = 'theme' | 'print';

/**
 * Retorna el color semáforo para valores de GMP (siempre comparando en kg/mes).
 * - variant 'theme': tokens CSS globales del tema actual (dark/light)
 * - variant 'print': colores hex de alto contraste sobre fondo blanco
 */
export function getGmpColor(
    gmpKgMes: number | null | undefined,
    umbralMedio = 10,
    umbralAlto = 20,
    variant: GmpColorVariant = 'theme'
): string {
    if (gmpKgMes === null || gmpKgMes === undefined || isNaN(gmpKgMes)) {
        return variant === 'print' ? '#888888' : 'var(--text-muted)';
    }
    if (gmpKgMes < 0) {
        return variant === 'print' ? '#d32f2f' : 'var(--error)';
    }
    if (gmpKgMes <= umbralMedio) {
        return variant === 'print' ? '#f57c00' : 'var(--warning)';
    }
    if (gmpKgMes <= umbralAlto) {
        return variant === 'print' ? '#000000' : 'var(--text-main)';
    }
    return variant === 'print' ? '#2e7d32' : 'var(--success)';
}

/**
 * Retorna tupla RGB semáforo para reportes jsPDF.
 */
export function getGmpRgb(
    gmpKgMes: number | null | undefined,
    umbralMedio = 10,
    umbralAlto = 20
): [number, number, number] {
    if (gmpKgMes === null || gmpKgMes === undefined || isNaN(gmpKgMes)) return [120, 120, 120];
    if (gmpKgMes < 0) return [244, 67, 54];
    if (gmpKgMes <= umbralMedio) return [255, 152, 0];
    if (gmpKgMes <= umbralAlto) return [0, 0, 0];
    return [76, 175, 80];
}

export function toDisplayValue(valorKgMes: number, modo: ModoGanancia): number {
    if (modo === 'GDP') return valorKgMes * (1000 / 30);
    return valorKgMes;
}

export function toStorageValue(valorDisplay: number, modo: ModoGanancia): number {
    if (modo === 'GDP') return valorDisplay * (30 / 1000);
    return valorDisplay;
}

export function getUnidadLabel(modo: ModoGanancia): string {
    return modo === 'GDP' ? 'gr/día' : 'kg/mes';
}

export function getModoLabel(modo: ModoGanancia): string {
    return modo === 'GDP' ? 'GDP' : 'GMP';
}

/**
 * Normaliza una fecha ISO o timestamp a YYYY-MM-DD
 */
export function normalizeDateStr(dateStr?: string | null): string | null {
    if (!dateStr) return null;
    return String(dateStr).split('T')[0].trim() || null;
}

/**
 * Calcula los días calendario exactos entre dos fechas (YYYY-MM-DD)
 */
export function calcularDiasEntreFechas(fechaInicioStr?: string | null, fechaFinStr?: string | null): number {
    const f1 = normalizeDateStr(fechaInicioStr);
    const f2 = normalizeDateStr(fechaFinStr);
    if (!f1 || !f2) return 0;
    const d1 = new Date(`${f1}T12:00:00`);
    const d2 = new Date(`${f2}T12:00:00`);
    if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return 0;
    return Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24));
}

/**
 * Verifica si un pesaje ocurrió en una fecha estrictamente posterior a la fecha base de ingreso.
 * Los pesajes del mismo día de ingreso tienen 0 días de evolución y no deben promediarse como GMP = 0.
 */
export function esPesajePosteriorAIngreso(fechaPesaje?: string | null, fechaIngreso?: string | null): boolean {
    if (!fechaPesaje) return false;
    if (!fechaIngreso) return true;
    return calcularDiasEntreFechas(fechaIngreso, fechaPesaje) > 0;
}

export interface PesajeConGananciaInput {
    fecha?: string | null;
    peso?: number | string | null;
    gdp_calculada?: number | string | null;
    gmp_calculada?: number | string | null;
}

function resolverGmpPeriodoConReferencia(
    ultimoPesaje: PesajeConGananciaInput,
    fechaRef: string,
    pesoRef: number
): number | null {
    if (!ultimoPesaje.fecha) return null;
    const dias = calcularDiasEntreFechas(fechaRef, ultimoPesaje.fecha);
    if (dias <= 0 || pesoRef <= 0) return null;

    const pesoUltimo = Number(ultimoPesaje.peso);
    const gmpGuardada = ultimoPesaje.gmp_calculada;
    if (gmpGuardada !== null && gmpGuardada !== undefined) {
        const gmpNum = Number(gmpGuardada);
        if (gmpNum !== 0 || pesoUltimo === pesoRef) {
            return gmpNum;
        }
    }

    const gdpGuardada = ultimoPesaje.gdp_calculada;
    if (gdpGuardada !== null && gdpGuardada !== undefined) {
        const gdpNum = Number(gdpGuardada);
        if (gdpNum !== 0 || pesoUltimo === pesoRef) {
            return gdpNum * 30;
        }
    }

    return ((pesoUltimo - pesoRef) / dias) * 30;
}

/**
 * Calcula la GMP del último período (entre el penúltimo y el último pesaje, o desde peso_ingreso si es el 1er pesaje posterior al ingreso).
 * Retorna null si el animal solo tiene el pesaje del día de ingreso o no tiene pesajes.
 */
export function calcularGmpUltimoPeriodo(
    ultimoPesaje: PesajeConGananciaInput | null | undefined,
    fechaIngreso?: string | null,
    pesoIngreso?: number | null,
    penultimoPesaje?: PesajeConGananciaInput | null
): number | null {
    if (!ultimoPesaje || !ultimoPesaje.fecha) return null;
    if (fechaIngreso && !esPesajePosteriorAIngreso(ultimoPesaje.fecha, fechaIngreso)) {
        return null;
    }

    if (penultimoPesaje && penultimoPesaje.fecha && esPesajePosteriorAIngreso(ultimoPesaje.fecha, penultimoPesaje.fecha)) {
        const gmpTramo = resolverGmpPeriodoConReferencia(ultimoPesaje, penultimoPesaje.fecha, Number(penultimoPesaje.peso));
        if (gmpTramo !== null) return gmpTramo;
    }

    if (fechaIngreso && pesoIngreso && Number(pesoIngreso) > 0) {
        const gmpDesdeIngreso = resolverGmpPeriodoConReferencia(ultimoPesaje, fechaIngreso, Number(pesoIngreso));
        if (gmpDesdeIngreso !== null) return gmpDesdeIngreso;
    }

    if (ultimoPesaje.gmp_calculada !== null && ultimoPesaje.gmp_calculada !== undefined) {
        return Number(ultimoPesaje.gmp_calculada);
    }
    if (ultimoPesaje.gdp_calculada !== null && ultimoPesaje.gdp_calculada !== undefined) {
        return Number(ultimoPesaje.gdp_calculada) * 30;
    }

    return null;
}

/**
 * Calcula la GMP Histórica Acumulada en finca desde el peso/fecha base de ingreso hasta el último pesaje.
 * Retorna null si no hay pesaje posterior a la fecha de ingreso (días <= 0).
 */
export function calcularGmpAcumulado(
    pesoActual?: number | null,
    pesoBaseIngreso?: number | null,
    fechaInicioStr?: string | null,
    fechaUltimoPesajeStr?: string | null
): number | null {
    const pesoAct = Number(pesoActual || 0);
    const pesoBase = Number(pesoBaseIngreso || 0);
    if (!fechaInicioStr || !fechaUltimoPesajeStr || pesoAct <= 0 || pesoBase <= 0) return null;

    const diffDias = calcularDiasEntreFechas(fechaInicioStr, fechaUltimoPesajeStr);
    if (diffDias <= 0) return null;

    const gananciaKilos = pesoAct - pesoBase;
    return (gananciaKilos / diffDias) * 30;
}

/**
 * Resuelve el último peso, fecha y GMP de último período a partir de registros de pesaje
 * (o fallback si el animal no tiene registros posteriores al ingreso).
 */
export function resolverResumenUltimoPesaje(
    pesajesRaw: PesajeProyeccionInput[] | null | undefined,
    pesoBase: number,
    fechaBase: string,
    ultimoPesoFallback?: number,
    fechaUltimoFallback?: string
): { ultimoPeso: number; fechaUltimoPeso: string; gmp: number } {
    const pesajes = normalizarPesajesDesc(pesajesRaw);
    let ultimoPeso = ultimoPesoFallback ?? pesoBase;
    let fechaUltimoPeso = fechaUltimoFallback ?? fechaBase;
    let gmp = 0;

    if (pesajes.length > 0) {
        const ultimo = pesajes[0];
        ultimoPeso = Number(ultimo.peso) || ultimoPeso;
        fechaUltimoPeso = ultimo.fecha || fechaUltimoPeso;
        gmp = calcularGmpUltimoPeriodo(ultimo, fechaBase, pesoBase, pesajes[1]) ?? 0;
    } else if (ultimoPeso && fechaUltimoPeso && fechaBase && fechaUltimoPeso !== fechaBase) {
        gmp = calcularGmpAcumulado(ultimoPeso, pesoBase, fechaBase, fechaUltimoPeso) ?? 0;
    }

    return { ultimoPeso, fechaUltimoPeso, gmp };
}

// ============================================================================
// MOTOR ZOOTÉCNICO CENTRALIZADO DE PROYECCIÓN DE PESO Y DESPACHOS
// ============================================================================

export const MIN_DIAS_TRAMO_ESTABLE = 45;
export const MAX_GMP_PROYECCION_PASTOREO = 18.0; // 600 g/día máx sostenido en pastoreo
export const MIN_GMP_PROYECCION = 0.0;            // No extrapolar pérdidas indefinidamente
export const DIAS_CONFIANZA_ALTA = 90;
export const DIAS_CONFIANZA_MEDIA = 180;
export const DIAS_VENCIDO_DESPACHO = 150;         // >150d sin báscula no confirma despacho
export const MAX_DIAS_EFECTIVOS_PROYECCION = 135; // 90d al 100% + 90d al 50%, luego congelado
export const DEFAULT_GMP_CEBA = 11.5;
export const DEFAULT_GMP_LEVANTE = 10.0;

export type ConfianzaPeso = 'alta' | 'media' | 'vencida';
export type EtapaVentaObjetivo = 'ceba' | 'levante' | 'cria';

export interface PesajeProyeccionInput {
    peso: number;
    fecha: string;
    etapa?: string | null;
    gdp_calculada?: number | null;
    gmp_calculada?: number | null;
    is_deleted?: boolean | null;
    creado_en?: string | null;
}

export interface AnimalProyeccionInput {
    id?: string;
    etapa?: string | null;
    sexo?: string | null;
    sin_seguimiento_peso?: boolean | null;
    fecha_ingreso?: string | null;
    peso_ingreso?: number | null;
    peso_compra?: number | null;
    fecha_ingreso_ceba?: string | null;
    peso_ingreso_ceba?: number | null;
    registros_pesaje?: PesajeProyeccionInput[] | null;
}

export interface PesoEstimadoResult {
    pesoActual: number;
    fechaRef: string | null;
    pesoEstimado: number;
    diasSinPesar: number;
    diasEfectivos: number;
    gmpAplicada: number;
    gmpEfectiva: number;
    confianza: ConfianzaPeso;
}

export interface FallbackGmpPorEtapa {
    ceba: number;
    levante: number;
    cria: number;
    general: number;
}

/**
 * Determina la etapa comercial objetivo para despacho según el preset configurado en la finca.
 */
export function getEtapaObjetivoVenta(presetPeso?: string | null): EtapaVentaObjetivo {
    if (presetPeso === 'levante_preceba') return 'levante';
    if (presetPeso === 'destete_cria') return 'cria';
    return 'ceba';
}

/**
 * Factor de desaceleración biológica por peso vivo (madurez fisiológica y deposición grasa).
 */
export function getFactorMadurezPeso(pesoKg: number): number {
    if (pesoKg < 450) return 1.0;
    if (pesoKg < 500) return 0.85;
    if (pesoKg < 540) return 0.65;
    return 0.35;
}

/**
 * Días efectivos de proyección con decaimiento por antigüedad:
 * - 0..90d: 100%
 * - 91..180d: 50%
 * - >180d: congelado (tope 135 días efectivos)
 */
export function getDiasEfectivosProyeccion(diasSinPesar: number): number {
    if (diasSinPesar <= 0) return 0;
    if (diasSinPesar <= DIAS_CONFIANZA_ALTA) return diasSinPesar;
    if (diasSinPesar <= DIAS_CONFIANZA_MEDIA) {
        return DIAS_CONFIANZA_ALTA + (diasSinPesar - DIAS_CONFIANZA_ALTA) * 0.5;
    }
    return MAX_DIAS_EFECTIVOS_PROYECCION;
}

export function getConfianzaPeso(diasSinPesar: number): ConfianzaPeso {
    if (diasSinPesar <= DIAS_CONFIANZA_ALTA) return 'alta';
    if (diasSinPesar <= DIAS_CONFIANZA_MEDIA) return 'media';
    return 'vencida';
}

/**
 * Normaliza, filtra eliminados y ordena pesajes de más reciente a más antiguo (1 por fecha).
 */
export function normalizarPesajesDesc(registros?: PesajeProyeccionInput[] | null): PesajeProyeccionInput[] {
    if (!registros || !Array.isArray(registros) || registros.length === 0) return [];
    const sorted = [...registros]
        .filter((p) => p && p.fecha && p.is_deleted !== true)
        .sort((a, b) => {
            const fa = normalizeDateStr(a.fecha) || '';
            const fb = normalizeDateStr(b.fecha) || '';
            if (fa !== fb) return fb.localeCompare(fa);
            return String(b.creado_en || '').localeCompare(String(a.creado_en || ''));
        });

    const vistos = new Set<string>();
    const dedup: PesajeProyeccionInput[] = [];
    for (const p of sorted) {
        const f = normalizeDateStr(p.fecha);
        if (!f || vistos.has(f)) continue;
        vistos.add(f);
        dedup.push(p);
    }
    return dedup;
}

/**
 * Extrae las tasas históricas estables (>= 45 días) de un animal para proyección o calibración de finca.
 */
function extraerTasasEstables(animal: AnimalProyeccionInput): {
    gmpAcum: number | null;
    gmpUltimo: number | null;
    pesoActual: number;
    fechaRef: string | null;
} {
    const pesajes = normalizarPesajesDesc(animal.registros_pesaje);
    const ultimoP = pesajes[0] || null;
    const penultimoP = pesajes[1] || null;

    const fechaIngreso = normalizeDateStr(animal.fecha_ingreso);
    const pesoIngresoBase = Number(animal.peso_ingreso ?? animal.peso_compra ?? 0);
    const tienePesajePosterior = Boolean(ultimoP && esPesajePosteriorAIngreso(ultimoP.fecha, fechaIngreso));

    const pesoActual = tienePesajePosterior
        ? Number(ultimoP!.peso)
        : (pesoIngresoBase > 0 ? pesoIngresoBase : Number(ultimoP?.peso || 0));

    const fechaRef = tienePesajePosterior
        ? normalizeDateStr(ultimoP!.fecha)
        : (fechaIngreso || normalizeDateStr(ultimoP?.fecha));

    let gmpAcum: number | null = null;
    if (tienePesajePosterior && ultimoP) {
        const esCeba = (animal.etapa || '').toLowerCase() === 'ceba';
        const fechaCeba = normalizeDateStr(animal.fecha_ingreso_ceba);
        const pesoCeba = Number(animal.peso_ingreso_ceba || 0);
        if (esCeba && fechaCeba && pesoCeba > 0) {
            const diasCeba = calcularDiasEntreFechas(fechaCeba, ultimoP.fecha);
            if (diasCeba >= MIN_DIAS_TRAMO_ESTABLE) {
                gmpAcum = ((Number(ultimoP.peso) - pesoCeba) / diasCeba) * 30;
            }
        }
        if (gmpAcum === null && fechaIngreso && pesoIngresoBase > 0) {
            const diasTotal = calcularDiasEntreFechas(fechaIngreso, ultimoP.fecha);
            if (diasTotal >= MIN_DIAS_TRAMO_ESTABLE) {
                gmpAcum = ((Number(ultimoP.peso) - pesoIngresoBase) / diasTotal) * 30;
            }
        }
    }

    let gmpUltimo: number | null = null;
    if (tienePesajePosterior && ultimoP) {
        if (penultimoP && Number(penultimoP.peso) > 0) {
            const diasTramo = calcularDiasEntreFechas(penultimoP.fecha, ultimoP.fecha);
            if (diasTramo >= MIN_DIAS_TRAMO_ESTABLE) {
                gmpUltimo = ((Number(ultimoP.peso) - Number(penultimoP.peso)) / diasTramo) * 30;
            }
        } else if (fechaIngreso && pesoIngresoBase > 0) {
            const diasTramo = calcularDiasEntreFechas(fechaIngreso, ultimoP.fecha);
            if (diasTramo >= MIN_DIAS_TRAMO_ESTABLE) {
                gmpUltimo = ((Number(ultimoP.peso) - pesoIngresoBase) / diasTramo) * 30;
            }
        }
    }

    return { gmpAcum, gmpUltimo, pesoActual, fechaRef };
}

/**
 * Calcula una tasa de respaldo por etapa calibrada con los animales que sí tienen tramos válidos (>= 45d)
 * en la finca actual. Se acota a [6, 16] kg/mes para evitar sesgos extremos.
 */
export function calcularFallbackGmpPorEtapa(animales: AnimalProyeccionInput[]): FallbackGmpPorEtapa {
    const porEtapa: Record<'ceba' | 'levante' | 'cria', number[]> = {
        ceba: [],
        levante: [],
        cria: [],
    };
    const todos: number[] = [];

    for (const a of animales) {
        if (a.sin_seguimiento_peso) continue;
        const { gmpAcum, gmpUltimo } = extraerTasasEstables(a);
        const tasa = gmpAcum !== null && gmpUltimo !== null
            ? (0.6 * gmpAcum + 0.4 * gmpUltimo)
            : (gmpAcum ?? gmpUltimo);
        if (tasa === null || !Number.isFinite(tasa)) continue;
        const clamped = Math.min(MAX_GMP_PROYECCION_PASTOREO, Math.max(MIN_GMP_PROYECCION, tasa));
        todos.push(clamped);
        const et = (a.etapa || '').toLowerCase();
        if (et === 'ceba' || et === 'levante' || et === 'cria') {
            porEtapa[et].push(clamped);
        }
    }

    const avgSafe = (vals: number[], def: number) => {
        if (vals.length < 3) return def;
        const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
        return Math.min(16.0, Math.max(6.0, avg));
    };

    const general = avgSafe(todos, DEFAULT_GMP_CEBA);
    return {
        ceba: avgSafe(porEtapa.ceba, general),
        levante: avgSafe(porEtapa.levante, DEFAULT_GMP_LEVANTE),
        cria: avgSafe(porEtapa.cria, DEFAULT_GMP_LEVANTE),
        general,
    };
}

/**
 * Proyecta el peso estimado a hoy (o a fechaObjetivo) con criterio zootécnico:
 * - Ignora tramos < 45d (rebote compensatorio / llenado ruminal)
 * - Mezcla 60% histórico de etapa + 40% último tramo estable
 * - Acota tasa a [0, 18] kg/mes
 * - Aplica factor de madurez fisiológica por peso
 * - Atenúa entre días 91-180 (50%) y congela después de 180 días sin pesar
 */
export function calcularPesoEstimadoHoy(
    animal: AnimalProyeccionInput,
    options?: {
        fechaObjetivo?: string | null;
        fallbackGmp?: number | FallbackGmpPorEtapa | null;
    }
): PesoEstimadoResult {
    const fechaObjetivo = normalizeDateStr(options?.fechaObjetivo) || getLocalIsoDate();
    const { gmpAcum, gmpUltimo, pesoActual, fechaRef } = extraerTasasEstables(animal);

    const etapa = (animal.etapa || '').toLowerCase();
    let defaultFallback = etapa === 'ceba' ? DEFAULT_GMP_CEBA : DEFAULT_GMP_LEVANTE;
    if (typeof options?.fallbackGmp === 'number' && Number.isFinite(options.fallbackGmp)) {
        defaultFallback = options.fallbackGmp;
    } else if (options?.fallbackGmp && typeof options.fallbackGmp === 'object') {
        if (etapa === 'ceba') defaultFallback = options.fallbackGmp.ceba;
        else if (etapa === 'levante') defaultFallback = options.fallbackGmp.levante;
        else if (etapa === 'cria') defaultFallback = options.fallbackGmp.cria;
        else defaultFallback = options.fallbackGmp.general;
    }

    let rawGmp: number;
    if (gmpAcum !== null && gmpUltimo !== null) {
        rawGmp = 0.6 * gmpAcum + 0.4 * gmpUltimo;
    } else if (gmpAcum !== null) {
        rawGmp = gmpAcum;
    } else if (gmpUltimo !== null) {
        rawGmp = gmpUltimo;
    } else {
        rawGmp = defaultFallback;
    }

    const gmpAplicada = Math.min(MAX_GMP_PROYECCION_PASTOREO, Math.max(MIN_GMP_PROYECCION, rawGmp));
    const diasSinPesar = fechaRef ? Math.max(0, calcularDiasEntreFechas(fechaRef, fechaObjetivo)) : 0;
    const diasEfectivos = getDiasEfectivosProyeccion(diasSinPesar);
    const factorPeso = getFactorMadurezPeso(pesoActual);
    const gmpEfectiva = gmpAplicada * factorPeso;
    const pesoEstimado = pesoActual > 0 ? pesoActual + diasEfectivos * (gmpEfectiva / 30) : 0;

    return {
        pesoActual,
        fechaRef,
        pesoEstimado,
        diasSinPesar,
        diasEfectivos,
        gmpAplicada,
        gmpEfectiva,
        confianza: getConfianzaPeso(diasSinPesar),
    };
}

export interface LoteDespachoInput extends AnimalProyeccionInput {
    id_potrerada?: string | null;
    potreradaNombre?: string | null;
    estado?: string | null;
    is_deleted?: boolean | null;
}

export interface LoteDespachoEvaluado {
    id: string;
    nombre: string;
    cantidad: number;
    listos: number;
    pctListos: number;
    pesoPromedioReal: number;
    pesoPromedioEstimado: number;
    diasSinPesarPromedio: number;
    diasFaltantes: number;
    gmpLote: number;
    esVigente: boolean;
}

/**
 * Evalúa qué lotes están próximos a despacho (pesaje <= 150d y etapa objetivo de la finca)
 * y separa los lotes con pesaje atrasado (> 150d) que requieren control de báscula antes de confirmar venta.
 */
export function evaluarLotesParaDespacho(
    animales: LoteDespachoInput[],
    metaKg: number,
    presetPeso?: string | null,
    fechaObjetivo?: string | null
): {
    proximosVigentes: LoteDespachoEvaluado[];
    atrasadosPorConfirmar: LoteDespachoEvaluado[];
} {
    const etapaObjetivo = getEtapaObjetivoVenta(presetPeso);
    const activos = animales.filter((a) => a.estado !== 'vendido' && a.estado !== 'muerto' && a.is_deleted !== true);
    const fallbackMap = calcularFallbackGmpPorEtapa(activos);

    const grupos = new Map<string, {
        id: string;
        nombre: string;
        count: number;
        listos: number;
        sumReal: number;
        sumEst: number;
        sumDias: number;
        sumGmpEf: number;
    }>();

    for (const a of activos) {
        if (!a.id_potrerada) continue;
        if (a.sin_seguimiento_peso) continue;
        if ((a.etapa || '').toLowerCase() !== etapaObjetivo) continue;

        const est = calcularPesoEstimadoHoy(a, { fechaObjetivo, fallbackGmp: fallbackMap });
        let g = grupos.get(a.id_potrerada);
        if (!g) {
            g = {
                id: a.id_potrerada,
                nombre: a.potreradaNombre || 'Lote sin nombre',
                count: 0,
                listos: 0,
                sumReal: 0,
                sumEst: 0,
                sumDias: 0,
                sumGmpEf: 0,
            };
            grupos.set(a.id_potrerada, g);
        }
        g.count++;
        g.sumReal += est.pesoActual;
        g.sumEst += est.pesoEstimado;
        g.sumDias += est.diasSinPesar;
        g.sumGmpEf += est.gmpEfectiva;
        if (est.pesoEstimado >= metaKg) {
            g.listos++;
        }
    }

    const evaluados: LoteDespachoEvaluado[] = [];
    for (const g of grupos.values()) {
        if (g.count === 0) continue;
        const pesoPromReal = g.sumReal / g.count;
        const pesoPromEst = g.sumEst / g.count;
        const diasSinPesarProm = g.sumDias / g.count;
        const gmpLote = g.sumGmpEf / g.count;
        const pctListos = g.listos / g.count;
        const faltanKg = Math.max(0, metaKg - pesoPromEst);
        const diasFaltantes = (g.listos === g.count || faltanKg === 0)
            ? 0
            : (gmpLote > 0 ? Math.ceil(faltanKg / (gmpLote / 30)) : 999);

        evaluados.push({
            id: g.id,
            nombre: g.nombre,
            cantidad: g.count,
            listos: g.listos,
            pctListos,
            pesoPromedioReal: pesoPromReal,
            pesoPromedioEstimado: pesoPromEst,
            diasSinPesarPromedio: diasSinPesarProm,
            diasFaltantes,
            gmpLote,
            esVigente: diasSinPesarProm <= DIAS_VENCIDO_DESPACHO,
        });
    }

    const proximosVigentes = evaluados
        .filter((l) => l.esVigente)
        .sort((a, b) => {
            const aListo = a.pctListos >= 0.5 || a.pesoPromedioEstimado >= metaKg ? 1 : 0;
            const bListo = b.pctListos >= 0.5 || b.pesoPromedioEstimado >= metaKg ? 1 : 0;
            if (bListo !== aListo) return bListo - aListo;
            if (aListo === 1 && Math.abs(b.pctListos - a.pctListos) > 0.01) {
                return b.pctListos - a.pctListos;
            }
            if (a.diasFaltantes !== b.diasFaltantes) {
                return a.diasFaltantes - b.diasFaltantes;
            }
            return b.pesoPromedioEstimado - a.pesoPromedioEstimado;
        });

    const atrasadosPorConfirmar = evaluados
        .filter((l) => !l.esVigente && (l.pesoPromedioEstimado >= metaKg * 0.94 || l.pctListos >= 0.25))
        .sort((a, b) => b.pesoPromedioEstimado - a.pesoPromedioEstimado);

    return { proximosVigentes, atrasadosPorConfirmar };
}

export interface MapaPotreradaMetrics {
    total_animales: number;
    peso_promedio: number;
    peso_promedio_estimado: number;
    dias_sin_pesar: number;
    confianza_peso: ConfianzaPeso;
    marcas: string[];
    fecha_ultimo_pesaje: string | null;
}

/**
 * Calcula métricas consolidadas por potrerada para el Mapa y el Snapshot Offline,
 * garantizando cifras idénticas con o sin conexión.
 */
export function calcularMetricasMapaPotreradas(
    animalesData: Array<AnimalProyeccionInput & { id_potrerada?: string | null; nombre_propietario?: string | null }>,
    fechaObjetivo?: string | null
): Map<string, MapaPotreradaMetrics> {
    const targetDate = normalizeDateStr(fechaObjetivo) || getLocalIsoDate();
    const fallbackPorEtapa = calcularFallbackGmpPorEtapa(animalesData);

    const animalesPorPotrerada = new Map<string, typeof animalesData>();
    for (const a of animalesData) {
        if (!a.id_potrerada) continue;
        let list = animalesPorPotrerada.get(a.id_potrerada);
        if (!list) {
            list = [];
            animalesPorPotrerada.set(a.id_potrerada, list);
        }
        list.push(a);
    }

    const mesesCortos = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const result = new Map<string, MapaPotreradaMetrics>();

    animalesPorPotrerada.forEach((animales, potreradaId) => {
        let sumPeso = 0;
        let sumPesoEstimado = 0;
        let sumDiasSinPesar = 0;
        let validWeightCount = 0;
        let latestPesajeDate: string | null = null;
        const marcasSet = new Set<string>();

        for (const a of animales) {
            const pesajesLimpios = normalizarPesajesDesc(a.registros_pesaje);
            const lastP = pesajesLimpios[0] || null;
            if (lastP?.fecha) {
                const fNorm = normalizeDateStr(lastP.fecha);
                if (fNorm && (!latestPesajeDate || fNorm > latestPesajeDate)) {
                    latestPesajeDate = fNorm;
                }
            }

            if (!a.sin_seguimiento_peso) {
                const estRes = calcularPesoEstimadoHoy(
                    { ...a, registros_pesaje: pesajesLimpios },
                    { fechaObjetivo: targetDate, fallbackGmp: fallbackPorEtapa }
                );
                if (estRes.pesoActual > 0) {
                    sumPeso += estRes.pesoActual;
                    sumPesoEstimado += estRes.pesoEstimado;
                    sumDiasSinPesar += estRes.diasSinPesar;
                    validWeightCount++;
                }
            }

            if (a.nombre_propietario) {
                marcasSet.add(a.nombre_propietario);
            }
        }

        let formattedPesajeDate: string | null = null;
        if (latestPesajeDate) {
            const dias = Math.max(0, calcularDiasEntreFechas(latestPesajeDate, targetDate));
            const [, mm, dd] = latestPesajeDate.split('-');
            const mes = mesesCortos[Math.max(0, Number(mm) - 1)] || mm;
            const dateStr = `${Number(dd)} ${mes}`;
            formattedPesajeDate = dias === 0 ? 'Hoy' : dias === 1 ? 'Ayer' : `${dateStr} (hace ${dias}d)`;
        }

        const diasSinPesarProm = validWeightCount > 0 ? Math.round(sumDiasSinPesar / validWeightCount) : 0;

        result.set(potreradaId, {
            total_animales: animales.length,
            peso_promedio: validWeightCount > 0 ? Math.round(sumPeso / validWeightCount) : 0,
            peso_promedio_estimado: validWeightCount > 0 ? Math.round(sumPesoEstimado / validWeightCount) : 0,
            dias_sin_pesar: diasSinPesarProm,
            confianza_peso: getConfianzaPeso(diasSinPesarProm),
            marcas: Array.from(marcasSet).sort(),
            fecha_ultimo_pesaje: formattedPesajeDate,
        });
    });

    return result;
}

export interface CebaTransitionInput {
    etapaActual?: string | null;
    etapaDestino?: string | null;
    fechaIngreso?: string | null;
    pesoIngreso?: number | null;
    fechaIngresoCebaActual?: string | null;
    pesoIngresoCebaActual?: number | null;
    fechaUltimoPesaje?: string | null;
    pesoActual?: number | null;
    fechaTransicion?: string | null;
}

export interface CebaTransitionPatch {
    fecha_ingreso_ceba?: string | null;
    peso_ingreso_ceba?: number | null;
}

/**
 * Resuelve los campos `fecha_ingreso_ceba` y `peso_ingreso_ceba` al asignar o mover un animal:
 * - Si el animal ya estaba en `ceba` y tiene fecha de ingreso a ceba registrada, NO la sobrescribe.
 * - Al pasar a `ceba`, empareja el `pesoActual` con su fecha real de medición (`fechaUltimoPesaje` o `fechaIngreso`)
 *   para evitar desfases artificiales entre la fecha y el peso base de ceba.
 */
export function resolverDatosIngresoCeba(input: CebaTransitionInput): CebaTransitionPatch {
    const etapaAct = (input.etapaActual || '').toLowerCase();
    const etapaDest = (input.etapaDestino || '').toLowerCase();

    if (etapaDest !== 'ceba') {
        if (etapaAct === 'ceba') {
            return { fecha_ingreso_ceba: null, peso_ingreso_ceba: null };
        }
        return {};
    }

    const fechaCebaExistente = normalizeDateStr(input.fechaIngresoCebaActual);
    const pesoCebaExistente = Number(input.pesoIngresoCebaActual || 0);
    const pesoAct = Number(input.pesoActual || 0);
    const pesoIng = Number(input.pesoIngreso || 0);
    const pesoBase = pesoAct > 0 ? Math.round(pesoAct) : (pesoIng > 0 ? Math.round(pesoIng) : null);

    if (etapaAct === 'ceba' && fechaCebaExistente) {
        if (!(pesoCebaExistente > 0) && pesoBase !== null) {
            return { peso_ingreso_ceba: pesoBase };
        }
        return {};
    }

    const fechaUltimo = normalizeDateStr(input.fechaUltimoPesaje);
    const fechaIng = normalizeDateStr(input.fechaIngreso);
    const fechaTrans = normalizeDateStr(input.fechaTransicion);

    const fechaBase = (pesoAct > 0 && fechaUltimo)
        ? fechaUltimo
        : (fechaIng || fechaTrans || getLocalIsoDate());

    const patch: CebaTransitionPatch = { fecha_ingreso_ceba: fechaBase };
    if (pesoBase !== null) {
        patch.peso_ingreso_ceba = pesoBase;
    }
    return patch;
}

export const STAGE_LEVELS: Record<string, number> = {
    cría: 1,
    cria: 1,
    levante: 2,
    ceba: 3,
};

export function normalizeEtapa(etapa?: string | null): string {
    const norm = (etapa || '').trim().toLowerCase();
    return norm === 'cría' ? 'cria' : norm;
}

export function esToroEntero(animal: { sexo?: string | null; tipo_macho?: string | null }): boolean {
    return (animal.sexo || '').trim().toUpperCase() === 'M'
        && (animal.tipo_macho || '').trim().toLowerCase() === 'toro';
}

export function esHembra(animal: { sexo?: string | null }): boolean {
    return (animal.sexo || '').trim().toUpperCase() === 'H';
}

export function puedeMoverAnimalALote(
    animal: { sexo?: string | null; tipo_macho?: string | null; etapa?: string | null },
    etapaOrigen?: string | null,
    etapaDestino?: string | null
): boolean {
    const dest = normalizeEtapa(etapaDestino);
    const orig = normalizeEtapa(etapaOrigen || animal.etapa);
    const destLevel = STAGE_LEVELS[dest] || 0;
    const origLevel = STAGE_LEVELS[orig] || 0;

    if (destLevel === 0 || origLevel === 0) return true;
    if (destLevel >= origLevel) return true;

    // Excepción zootécnica: toros enteros (reproductores) y hembras de reemplazo en levante pueden pasar a lotes de Cría
    return dest === 'cria' && (esToroEntero(animal) || (esHembra(animal) && orig === 'levante'));
}

export function resolverEtapaAlMoverALote(
    animal: { sexo?: string | null; tipo_macho?: string | null; etapa?: string | null },
    etapaLoteDestino?: string | null
): string {
    const dest = normalizeEtapa(etapaLoteDestino);
    const actual = normalizeEtapa(animal.etapa);

    if (dest === 'cria' && esToroEntero(animal) && (actual === 'levante' || actual === 'ceba')) {
        // Mantener la etapa previa del toro para no perder su historial/fecha de ceba
        return actual;
    }
    return dest;
}

const ETAPA_DISPLAY_LABELS: Record<string, string> = {
    cria: 'cría',
    levante: 'levante',
    ceba: 'ceba',
};

/**
 * Devuelve un mensaje descriptivo cuando un animal no puede moverse a un lote por restricción de etapa.
 */
export function getMensajeMovimientoLoteNoPermitido(
    animal: { numero_chapeta?: string | null; etapa?: string | null },
    etapaOrigen?: string | null,
    etapaDestino?: string | null
): string {
    const chapeta = (animal.numero_chapeta || '').trim();
    const sujeto = chapeta ? `El animal #${chapeta}` : 'Este animal';
    const orig = normalizeEtapa(etapaOrigen || animal.etapa);
    const dest = normalizeEtapa(etapaDestino);
    const origLabel = ETAPA_DISPLAY_LABELS[orig] || orig || 'actual';
    const destLabel = ETAPA_DISPLAY_LABELS[dest] || dest || 'destino';

    if (orig === 'ceba') {
        return `${sujeto} se encuentra en etapa ceba, no puede ingresar a un lote de levante o cría.`;
    }
    if (dest === 'cria') {
        return `${sujeto} se encuentra en etapa ${origLabel}, no puede ingresar a un lote de cría (solo hembras de levante o toros enteros pueden pasar a cría).`;
    }
    return `${sujeto} se encuentra en etapa ${origLabel}, no puede ingresar a un lote de ${destLabel}.`;
}

export const MIN_DIAS_TRAMO_REPORTE_ETAPA = 15;
export const MAX_GMP_ABS_TRAMO_CORTO = 45;

export interface VentaAnimalGmpInput {
    pesoSalida: number;
    fechaIngreso?: string | null;
    pesoIngreso?: number | null;
    fechaInicioCeba?: string | null;
    pesoInicioCeba?: number | null;
}

export interface ResumenGmpVentaResult {
    gmpLevanteFinal: number;
    gmpCebaFinal: number;
    gmpTotalFinal: number;
    promedioMesesFinca: number;
}

/**
 * Calcula los promedios de GMP por etapa (Levante, Ceba, Total) y meses promedio en finca
 * para el reporte de venta, excluyendo tramos de etapa extremadamente cortos con tasas
 * biológicamente imposibles causados por fechas de transición desfasadas.
 */
export function calcularResumenGmpVenta(
    animales: VentaAnimalGmpInput[],
    fechaVenta: string
): ResumenGmpVentaResult {
    let sumGMPLevante = 0;
    let countGMPLevante = 0;
    let sumGMPCeba = 0;
    let countGMPCeba = 0;
    let sumGMPTotal = 0;
    let countGMPTotal = 0;
    let sumDiasFinca = 0;

    for (const a of animales) {
        const pesoSalida = Number(a.pesoSalida || 0);
        const fIngreso = normalizeDateStr(a.fechaIngreso);
        const fInicioCeba = normalizeDateStr(a.fechaInicioCeba);
        const pIngreso = Number(a.pesoIngreso || 0);
        const pInicioCeba = Number(a.pesoInicioCeba || 0);

        if (fIngreso && fInicioCeba && fIngreso !== fInicioCeba && pInicioCeba > pIngreso) {
            const diasLev = Math.max(0, calcularDiasEntreFechas(fIngreso, fInicioCeba));
            if (diasLev > 0) {
                const gmpLev = ((pInicioCeba - pIngreso) / diasLev) * 30;
                const esOutlierCorto = diasLev < MIN_DIAS_TRAMO_REPORTE_ETAPA && Math.abs(gmpLev) > MAX_GMP_ABS_TRAMO_CORTO;
                if (!esOutlierCorto) {
                    sumGMPLevante += gmpLev;
                    countGMPLevante++;
                }
            }
        }

        if (fInicioCeba && pInicioCeba > 0) {
            const diasCeba = Math.max(0, calcularDiasEntreFechas(fInicioCeba, fechaVenta));
            if (diasCeba > 0) {
                const gmpCeba = ((pesoSalida - pInicioCeba) / diasCeba) * 30;
                const esOutlierCorto = diasCeba < MIN_DIAS_TRAMO_REPORTE_ETAPA && Math.abs(gmpCeba) > MAX_GMP_ABS_TRAMO_CORTO;
                if (!esOutlierCorto) {
                    sumGMPCeba += gmpCeba;
                    countGMPCeba++;
                }
            }
        }

        if (fIngreso && pIngreso > 0) {
            const diasTotal = Math.max(0, calcularDiasEntreFechas(fIngreso, fechaVenta));
            if (diasTotal > 0) {
                sumGMPTotal += ((pesoSalida - pIngreso) / diasTotal) * 30;
                countGMPTotal++;
                sumDiasFinca += diasTotal;
            }
        }
    }

    return {
        gmpLevanteFinal: countGMPLevante > 0 ? sumGMPLevante / countGMPLevante : 0,
        gmpCebaFinal: countGMPCeba > 0 ? sumGMPCeba / countGMPCeba : 0,
        gmpTotalFinal: countGMPTotal > 0 ? sumGMPTotal / countGMPTotal : 0,
        promedioMesesFinca: countGMPTotal > 0 ? (sumDiasFinca / countGMPTotal) / 30 : 0,
    };
}

export interface PesajeCalculado {
    id: string;
    id_animal: string;
    fecha: string;
    peso: number;
    gdp_calculada: number;
    gmp_calculada: number;
    peso_anterior?: number;
}

export interface PesajeEntradaRecalculo {
    id: string;
    fecha: string;
    peso: number;
    creado_en?: string | null;
}

/**
 * Calcula en memoria la cadena cronológica de peso_anterior, gdp_calculada y gmp_calculada
 * partiendo del peso y fecha base de ingreso, alineado con el trigger Postgres `calcular_gdp_al_pesar`.
 */
export function calculateWeighingHistoryChain(
    pesoBaseInicial: number,
    fechaBaseInicial: string | null | undefined,
    pesajes: PesajeEntradaRecalculo[]
): PesajeCalculado[] {
    const ordenados = [...pesajes].sort((a, b) => {
        const fa = normalizeDateStr(a.fecha) || '';
        const fb = normalizeDateStr(b.fecha) || '';
        if (fa !== fb) return fa.localeCompare(fb);
        const ca = String(a.creado_en || '');
        const cb = String(b.creado_en || '');
        if (ca !== cb) return ca.localeCompare(cb);
        return String(a.id).localeCompare(String(b.id));
    });

    const pesajesRecalculados: PesajeCalculado[] = [];
    let pesoRef = Math.round(Number(pesoBaseInicial || 0));
    let fechaRef = normalizeDateStr(fechaBaseInicial) || '';
    let pendingPeso = pesoRef;
    let pendingFecha = fechaRef;

    for (const p of ordenados) {
        const pesoActual = Math.round(Number(p.peso));
        const fechaActual = normalizeDateStr(p.fecha) || p.fecha;

        if (fechaActual !== pendingFecha) {
            pesoRef = pendingPeso;
            fechaRef = pendingFecha;
        }

        const diasDiff = fechaRef ? calcularDiasEntreFechas(fechaRef, fechaActual) : 0;
        const gananciaKilos = pesoActual - pesoRef;

        const gdp = (diasDiff > 0 && pesoRef > 0)
            ? parseFloat((gananciaKilos / diasDiff).toFixed(4))
            : 0;
        const gmp = parseFloat((gdp * 30).toFixed(4));

        pesajesRecalculados.push({
            id: p.id,
            id_animal: '',
            fecha: p.fecha,
            peso: pesoActual,
            peso_anterior: pesoRef,
            gdp_calculada: gdp,
            gmp_calculada: gmp
        });

        pendingPeso = pesoActual;
        pendingFecha = fechaActual;
    }

    return pesajesRecalculados;
}



