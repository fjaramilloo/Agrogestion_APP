export type SortDirection = 'asc' | 'desc';

export interface AnimalSortConfig<K extends string = string> {
    key: K;
    direction: SortDirection;
}

export function compareByChapeta(
    a: { numero_chapeta: string },
    b: { numero_chapeta: string },
    direction: SortDirection = 'asc'
): number {
    const cmp = (a.numero_chapeta || '').localeCompare(b.numero_chapeta || '', undefined, {
        numeric: true,
        sensitivity: 'base',
    });
    return direction === 'asc' ? cmp : -cmp;
}

/**
 * Compara dos valores numéricos (por ejemplo peso actual o GMP).
 * Los valores faltantes (null, undefined, NaN o <= 0 cuando allowZeroOrNegative=false)
 * siempre quedan al final sin importar si el orden es ascendente o descendente.
 */
export function compareNumericMetric(
    valA: number | null | undefined,
    valB: number | null | undefined,
    direction: SortDirection,
    allowZeroOrNegative = false
): number {
    const isValid = (v: number | null | undefined): v is number =>
        typeof v === 'number' && !Number.isNaN(v) && (allowZeroOrNegative || v > 0);

    const validA = isValid(valA);
    const validB = isValid(valB);

    if (!validA && !validB) return 0;
    if (!validA) return 1;
    if (!validB) return -1;

    if (valA === valB) return 0;
    return direction === 'asc' ? valA - valB : valB - valA;
}

/**
 * Calcula el siguiente estado de ordenamiento.
 * Para métricas numéricas (peso, GMP) inicia en 'desc' (mayor a menor) al primer clic;
 * para texto/chapeta inicia en 'asc'.
 */
export function getNextSortConfig<K extends string>(
    current: AnimalSortConfig<K>,
    nextKey: K,
    defaultDirection: SortDirection = 'desc'
): AnimalSortConfig<K> {
    if (current.key === nextKey) {
        return {
            key: nextKey,
            direction: current.direction === 'asc' ? 'desc' : 'asc',
        };
    }
    return {
        key: nextKey,
        direction: defaultDirection,
    };
}
