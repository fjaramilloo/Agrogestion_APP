import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { fetchAllSupabasePages } from '../lib/supabasePagination';
import { localDB } from '../lib/db';
import { resolverResumenUltimoPesaje } from '../utils/ganancia';

export interface HerdPesajeRecord {
    peso: number;
    fecha: string;
    etapa?: string;
    gdp_calculada?: number;
    gmp_calculada?: number;
    is_deleted?: boolean;
}

export interface ActiveHerdAnimal {
    id: string;
    numero_chapeta: string;
    nombre_propietario: string;
    peso_ingreso: number;
    peso_compra?: number | null;
    fecha_ingreso: string;
    etapa: string;
    caracteristica?: string | null;
    fecha_ingreso_ceba?: string | null;
    peso_ingreso_ceba?: number | null;
    potreroNombre: string;
    ultimo_peso: number;
    ultima_fecha: string;
    gmp: number;
    registros_pesaje: HerdPesajeRecord[];
}

export interface LastTagByOwner {
    owner: string;
    tag: string;
}

interface RawSupabaseAnimalRow {
    id: string;
    numero_chapeta: string;
    nombre_propietario?: string | null;
    peso_ingreso?: number | null;
    peso_compra?: number | null;
    fecha_ingreso?: string | null;
    etapa: string;
    estado?: string | null;
    caracteristica?: string | null;
    fecha_ingreso_ceba?: string | null;
    peso_ingreso_ceba?: number | null;
    potreros?: { nombre?: string | null } | { nombre?: string | null }[] | null;
    registros_pesaje?: HerdPesajeRecord[] | null;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function computeLastTagsFromAnimals(animals: ActiveHerdAnimal[]): LastTagByOwner[] {
    const owners = Array.from(new Set(animals.map(a => a.nombre_propietario || 'Sin dueño')));
    const extractNum = (str: string) => {
        const match = str.match(/\d+/);
        return match ? parseInt(match[0], 10) : 0;
    };

    return owners
        .map(owner => {
            const ownerAnimals = animals.filter(d => (d.nombre_propietario || 'Sin dueño') === owner);
            if (ownerAnimals.length === 0) return { owner, tag: 'N/A' };

            const maxDateStr = ownerAnimals.reduce((max, curr) => {
                const fCurr = curr.fecha_ingreso || '';
                return fCurr > max ? fCurr : max;
            }, '');

            const latestBatch = ownerAnimals.filter(d => (d.fecha_ingreso || '') === maxDateStr);
            const topAnimal = latestBatch.reduce((maxAnimal, currAnimal) => {
                const maxNum = extractNum(maxAnimal.numero_chapeta || '');
                const currNum = extractNum(currAnimal.numero_chapeta || '');
                return currNum > maxNum ? currAnimal : maxAnimal;
            }, latestBatch[0]);

            return { owner, tag: topAnimal?.numero_chapeta || 'N/A' };
        })
        .sort((a, b) => collator.compare(a.owner, b.owner));
}

/**
 * Diccionario en memoria RAM del hato de la finca cargado desde Dexie (<10 ms)
 * y refrescado en segundo plano cuando hay conexión, sin bloquear la interfaz.
 */
export function useActiveHerdDictionary(
    fincaId: string | null,
    isOnline: boolean,
    modoCampo: boolean
) {
    const byTagRef = useRef<Map<string, ActiveHerdAnimal>>(new Map());
    const [activeAnimals, setActiveAnimals] = useState<ActiveHerdAnimal[]>([]);
    const [existingTags, setExistingTags] = useState<Set<string>>(new Set());
    const [lastTags, setLastTags] = useState<LastTagByOwner[]>([]);

    const loadFromCacheAndRefresh = useCallback(async () => {
        if (!fincaId) {
            await Promise.resolve();
            byTagRef.current = new Map();
            setActiveAnimals([]);
            setExistingTags(new Set());
            setLastTags([]);
            return;
        }

        // 1. Carga inmediata desde IndexedDB (<10 ms)
        try {
            const cached = await localDB.animalesCache.where('id_finca').equals(fincaId).toArray();
            if (cached.length > 0) {
                const tagSet = new Set<string>();
                const activeMap = new Map<string, ActiveHerdAnimal>();
                const activeList: ActiveHerdAnimal[] = [];

                for (const c of cached) {
                    if ((c as { is_deleted?: boolean }).is_deleted) continue;
                    const rawTag = String(c.numero_chapeta || '').trim();
                    if (!rawTag) continue;
                    const upperTag = rawTag.toUpperCase();
                    tagSet.add(upperTag);

                    if (!c.estado || c.estado === 'activo') {
                        const pesoBase = c.peso_ingreso ?? c.peso_compra ?? 0;
                        const fechaBase = c.fecha_ingreso || '';
                        const { ultimoPeso, fechaUltimoPeso, gmp } = resolverResumenUltimoPesaje(
                            c.registros_pesaje,
                            pesoBase,
                            fechaBase,
                            c.ultimo_peso,
                            c.fecha_ultimo_pesaje
                        );
                        const item: ActiveHerdAnimal = {
                            id: c.id,
                            numero_chapeta: rawTag,
                            nombre_propietario: c.nombre_propietario || '',
                            peso_ingreso: pesoBase,
                            peso_compra: c.peso_compra,
                            fecha_ingreso: fechaBase,
                            etapa: c.etapa,
                            caracteristica: c.caracteristica || null,
                            fecha_ingreso_ceba: c.fecha_ingreso_ceba || null,
                            peso_ingreso_ceba: c.peso_ingreso_ceba ?? null,
                            potreroNombre: c.potrero_nombre || 'Sin potrero',
                            ultimo_peso: ultimoPeso,
                            ultima_fecha: fechaUltimoPeso,
                            gmp,
                            registros_pesaje: (c.registros_pesaje as HerdPesajeRecord[]) || [],
                        };
                        activeMap.set(upperTag, item);
                        activeList.push(item);
                    }
                }

                activeList.sort((a, b) => collator.compare(a.numero_chapeta, b.numero_chapeta));
                byTagRef.current = activeMap;
                setActiveAnimals(activeList);
                setExistingTags(tagSet);
                setLastTags(computeLastTagsFromAnimals(activeList));
            }
        } catch {
            // Fallo silencioso de caché local
        }

        // 2. Refresco silencioso en segundo plano desde Supabase si hay señal
        if (!isOnline || modoCampo) return;

        try {
            const { data, error } = await fetchAllSupabasePages((from, to, signal) => {
                const q = supabase
                    .from('animales')
                    .select(`
                        id,
                        numero_chapeta,
                        nombre_propietario,
                        peso_ingreso,
                        peso_compra,
                        fecha_ingreso,
                        etapa,
                        estado,
                        caracteristica,
                        fecha_ingreso_ceba,
                        peso_ingreso_ceba,
                        potreros (nombre),
                        registros_pesaje (
                            peso,
                            fecha,
                            etapa,
                            gdp_calculada,
                            gmp_calculada,
                            is_deleted
                        )
                    `)
                    .eq('id_finca', fincaId)
                    .or('is_deleted.is.null,is_deleted.eq.false')
                    .order('id', { ascending: true })
                    .range(from, to);
                return signal ? q.abortSignal(signal) : q;
            });

            if (error || !data) return;

            const tagSet = new Set<string>();
            const activeMap = new Map<string, ActiveHerdAnimal>();
            const activeList: ActiveHerdAnimal[] = [];

            for (const a of data as unknown as RawSupabaseAnimalRow[]) {
                const rawTag = String(a.numero_chapeta || '').trim();
                if (!rawTag) continue;
                const upperTag = rawTag.toUpperCase();
                tagSet.add(upperTag);

                if (a.estado === 'activo') {
                    const pesoBase = a.peso_ingreso ?? a.peso_compra ?? 0;
                    const fechaBase = a.fecha_ingreso || '';
                    const registrosActivos = (a.registros_pesaje || []).filter(r => !r.is_deleted);
                    const { ultimoPeso, fechaUltimoPeso, gmp } = resolverResumenUltimoPesaje(
                        registrosActivos,
                        pesoBase,
                        fechaBase
                    );
                    const potObj = a.potreros;
                    const potreroNombre = Array.isArray(potObj)
                        ? potObj[0]?.nombre || 'Sin potrero'
                        : potObj?.nombre || 'Sin potrero';

                    const item: ActiveHerdAnimal = {
                        id: a.id,
                        numero_chapeta: rawTag,
                        nombre_propietario: a.nombre_propietario || '',
                        peso_ingreso: pesoBase,
                        peso_compra: a.peso_compra ?? undefined,
                        fecha_ingreso: fechaBase,
                        etapa: a.etapa,
                        caracteristica: a.caracteristica || null,
                        fecha_ingreso_ceba: a.fecha_ingreso_ceba || null,
                        peso_ingreso_ceba: a.peso_ingreso_ceba ?? null,
                        potreroNombre,
                        ultimo_peso: ultimoPeso,
                        ultima_fecha: fechaUltimoPeso,
                        gmp,
                        registros_pesaje: registrosActivos,
                    };
                    activeMap.set(upperTag, item);
                    activeList.push(item);
                }
            }

            activeList.sort((a, b) => collator.compare(a.numero_chapeta, b.numero_chapeta));
            byTagRef.current = activeMap;
            setActiveAnimals(activeList);
            setExistingTags(tagSet);
            setLastTags(computeLastTagsFromAnimals(activeList));
        } catch {
            // Mantener los datos de Dexie si falla la red
        }
    }, [fincaId, isOnline, modoCampo]);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            void loadFromCacheAndRefresh();
        }, 0);
        const onSyncCompleted = () => {
            void loadFromCacheAndRefresh();
        };
        window.addEventListener('offline-sync-completed', onSyncCompleted);
        return () => {
            window.clearTimeout(timer);
            window.removeEventListener('offline-sync-completed', onSyncCompleted);
        };
    }, [loadFromCacheAndRefresh]);

    const findByTag = useCallback((rawTag: string): ActiveHerdAnimal | undefined => {
        const clean = rawTag.trim().toUpperCase();
        if (!clean) return undefined;
        return byTagRef.current.get(clean);
    }, []);

    const removeTagsOptimistic = useCallback((tags: string[]) => {
        const toRemove = new Set(tags.map(t => t.trim().toUpperCase()).filter(Boolean));
        if (toRemove.size === 0) return;
        for (const t of toRemove) {
            byTagRef.current.delete(t);
        }
        setActiveAnimals(prev => {
            const next = prev.filter(a => !toRemove.has(a.numero_chapeta.trim().toUpperCase()));
            setLastTags(computeLastTagsFromAnimals(next));
            return next;
        });
    }, []);

    const addTagsOptimistic = useCallback((tags: string[]) => {
        const cleaned = tags.map(t => t.trim().toUpperCase()).filter(Boolean);
        if (cleaned.length === 0) return;
        setExistingTags(prev => {
            const next = new Set(prev);
            cleaned.forEach(t => next.add(t));
            return next;
        });
    }, []);

    return {
        activeAnimals,
        existingTags,
        lastTags,
        findByTag,
        refreshHerd: loadFromCacheAndRefresh,
        removeTagsOptimistic,
        addTagsOptimistic,
    };
}
