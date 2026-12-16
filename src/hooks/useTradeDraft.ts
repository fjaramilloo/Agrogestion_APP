import { useEffect, useRef } from 'react';

const DRAFT_VERSION = 1;

interface StoredDraftEnvelope<T> {
    v: number;
    updatedAt: number;
    data: T;
}

/** Lee un borrador guardado localmente para la finca actual. */
export function readTradeDraft<T>(storageKey: string | null): T | null {
    if (!storageKey || typeof window === 'undefined') return null;
    try {
        const raw = window.localStorage.getItem(storageKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as StoredDraftEnvelope<T>;
        if (!parsed || parsed.v !== DRAFT_VERSION || !parsed.data) return null;
        return parsed.data;
    } catch {
        return null;
    }
}

/** Elimina el borrador guardado localmente. */
export function clearTradeDraft(storageKey: string | null): void {
    if (!storageKey || typeof window === 'undefined') return;
    try {
        window.localStorage.removeItem(storageKey);
    } catch {
        // Ignorar errores de almacenamiento privado
    }
}

/**
 * Sincroniza automáticamente un borrador en localStorage (con debounce)
 * para proteger capturas en el corral ante recargas o interrupciones de la PWA.
 */
export function useTradeDraftSync<T>(
    storageKey: string | null,
    value: T,
    shouldPersist: (val: T) => boolean,
    delayMs = 250
): void {
    const firstRunRef = useRef(true);

    useEffect(() => {
        if (!storageKey || typeof window === 'undefined') return;

        // Evita borrar un borrador recién restaurado en el primer render si aún está hidratando
        if (firstRunRef.current) {
            firstRunRef.current = false;
            if (!shouldPersist(value)) return;
        }

        const timer = window.setTimeout(() => {
            if (shouldPersist(value)) {
                try {
                    const envelope: StoredDraftEnvelope<T> = {
                        v: DRAFT_VERSION,
                        updatedAt: Date.now(),
                        data: value,
                    };
                    window.localStorage.setItem(storageKey, JSON.stringify(envelope));
                } catch {
                    // Cuota llena o modo privado
                }
            } else {
                clearTradeDraft(storageKey);
            }
        }, delayMs);

        return () => window.clearTimeout(timer);
    }, [storageKey, value, shouldPersist, delayMs]);
}
