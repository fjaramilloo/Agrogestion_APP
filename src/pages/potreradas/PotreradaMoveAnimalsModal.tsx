import { useState } from 'react';
import { Users, Search, Loader2, X, ArrowUpDown, ArrowUp, ArrowDown } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useFeedback } from '../../contexts/UiFeedbackContext';
import { getLocalIsoDate, MIN_GANADO_DATE, getGanadoDateError } from '../../utils/dateUtils';
import { getActivePotreroIdForPotrerada } from '../../utils/potreroHelpers';
import {
    resolverDatosIngresoCeba,
    STAGE_LEVELS,
    normalizeEtapa,
    esToroEntero,
    esHembra,
    puedeMoverAnimalALote,
    resolverEtapaAlMoverALote,
    getMensajeMovimientoLoteNoPermitido,
} from '../../utils/ganancia';
import {
    compareByChapeta,
    compareNumericMetric,
    getNextSortConfig,
    type AnimalSortConfig
} from './animalSort';
import type { Potrerada, PotreradaDetailData } from './types';

interface PotreradaMoveAnimalsModalProps {
    detailData: PotreradaDetailData;
    potreradas: Potrerada[];
    isMobile: boolean;
    isBloqueado: boolean;
    onShowUpsell: () => void;
    onClose: () => void;
    onMoved: () => Promise<void>;
}

export default function PotreradaMoveAnimalsModal({
    detailData,
    potreradas,
    isMobile,
    isBloqueado,
    onShowUpsell,
    onClose,
    onMoved
}: PotreradaMoveAnimalsModalProps) {
    const { showAlert } = useFeedback();
    const [selectedAnimalsToMove, setSelectedAnimalsToMove] = useState<Set<string>>(new Set());
    const [targetPotreradaId, setTargetPotreradaId] = useState('');
    const [movingAnimals, setMovingAnimals] = useState(false);
    const [searchMoveAnimals, setSearchMoveAnimals] = useState('');
    const [moveDate, setMoveDate] = useState(getLocalIsoDate());
    const [sortConfig, setSortConfig] = useState<AnimalSortConfig<'numero_chapeta' | 'pesoActual'>>({
        key: 'numero_chapeta',
        direction: 'asc',
    });

    const handleSort = (key: 'numero_chapeta' | 'pesoActual') => {
        setSortConfig(prev => getNextSortConfig(prev, key, key === 'numero_chapeta' ? 'asc' : 'desc'));
    };

    const renderSortIcon = (key: 'numero_chapeta' | 'pesoActual') => {
        if (sortConfig.key !== key) {
            return <ArrowUpDown size={13} aria-hidden="true" style={{ opacity: 0.5, flexShrink: 0 }} />;
        }
        return sortConfig.direction === 'asc'
            ? <ArrowUp size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
            : <ArrowDown size={13} aria-hidden="true" style={{ flexShrink: 0 }} />;
    };

    const currentLevel = STAGE_LEVELS[normalizeEtapa(detailData.potrerada.etapa)] || 0;
    const selectedTargetPot = potreradas.find(p => p.id === targetPotreradaId);
    const isAnimalActivo = (animal: PotreradaDetailData['animales'][number]) =>
        !animal.estado || animal.estado === 'activo';
    const activeAnimales = detailData.animales.filter(isAnimalActivo);
    const origenNorm = normalizeEtapa(detailData.potrerada.etapa);
    const hasTorosEnOrigen = activeAnimales.some(a => esToroEntero(a));
    const hasHembrasLevanteEnOrigen = origenNorm === 'levante' && activeAnimales.some(a => esHembra(a));
    const isAnimalEligibleForTarget = (animal: PotreradaDetailData['animales'][number], targetPot = selectedTargetPot) =>
        isAnimalActivo(animal) && (!targetPot || puedeMoverAnimalALote(animal, detailData.potrerada.etapa, targetPot.etapa));

    const handleTargetChange = (newTargetId: string) => {
        setTargetPotreradaId(newTargetId);
        const nextTarget = potreradas.find(p => p.id === newTargetId);
        if (!nextTarget) return;
        setSelectedAnimalsToMove(prev => {
            const next = new Set<string>();
            prev.forEach(id => {
                const animal = detailData.animales.find(a => a.id === id);
                if (animal && puedeMoverAnimalALote(animal, detailData.potrerada.etapa, nextTarget.etapa)) {
                    next.add(id);
                }
            });
            return next;
        });
    };

    const handleToggleAnimalMove = (animalId: string) => {
        const animal = detailData.animales.find(a => a.id === animalId);
        if (animal && !isAnimalEligibleForTarget(animal)) return;
        setSelectedAnimalsToMove(prev => {
            const next = new Set(prev);
            if (next.has(animalId)) next.delete(animalId);
            else next.add(animalId);
            return next;
        });
    };

    const handleSelectAllAnimals = () => {
        const term = searchMoveAnimals.toLowerCase().trim();
        const visibleAnimals = activeAnimales.filter(a =>
            isAnimalEligibleForTarget(a) && (
                !term ||
                a.numero_chapeta.toLowerCase().includes(term) ||
                (a.nombre_propietario || '').toLowerCase().includes(term)
            )
        );
        const allVisibleSelected = visibleAnimals.length > 0 && visibleAnimals.every(a => selectedAnimalsToMove.has(a.id));
        setSelectedAnimalsToMove(prev => {
            const next = new Set(prev);
            if (allVisibleSelected) {
                visibleAnimals.forEach(a => next.delete(a.id));
            } else {
                visibleAnimals.forEach(a => next.add(a.id));
            }
            return next;
        });
    };

    const handleConfirmMoveAnimals = async () => {
        if (isBloqueado) {
            onShowUpsell();
            return;
        }
        if (selectedAnimalsToMove.size === 0 || !targetPotreradaId) return;
        const targetPotCheck = potreradas.find(p => p.id === targetPotreradaId);
        if (targetPotCheck?.etapa === 'ceba' && detailData.potrerada.etapa !== 'ceba') {
            const dateError = getGanadoDateError(moveDate, 'La fecha de movimiento');
            if (dateError) {
                await showAlert(dateError, { title: 'Dato inválido', variant: 'warning' });
                return;
            }
        }
        const ids = Array.from(selectedAnimalsToMove);
        const nonActive = ids.filter(id => {
            const animal = detailData.animales.find(a => a.id === id);
            return animal && !isAnimalActivo(animal);
        });
        if (nonActive.length > 0) {
            await showAlert('Los animales vendidos o inactivos no se pueden mover de lote.', { title: 'Movimiento no permitido', variant: 'warning' });
            return;
        }
        if (targetPotCheck) {
            const ineligibleAnimals = ids
                .map(id => detailData.animales.find(a => a.id === id))
                .filter((animal): animal is NonNullable<typeof animal> =>
                    Boolean(animal && !puedeMoverAnimalALote(animal, detailData.potrerada.etapa, targetPotCheck.etapa))
                );
            if (ineligibleAnimals.length > 0) {
                const msg = ineligibleAnimals.length === 1
                    ? getMensajeMovimientoLoteNoPermitido(ineligibleAnimals[0], detailData.potrerada.etapa, targetPotCheck.etapa)
                    : `Los animales (${ineligibleAnimals.map(a => `#${a.numero_chapeta}`).join(', ')}) no pueden ingresar a un lote de ${normalizeEtapa(targetPotCheck.etapa)} desde su etapa actual.`;
                await showAlert(msg, { title: 'Movimiento no permitido', variant: 'warning' });
                return;
            }
        }
        setMovingAnimals(true);
        try {
            const targetPot = targetPotCheck;
            const targetPotreroId = await getActivePotreroIdForPotrerada(supabase, targetPotreradaId);

            if (targetPot) {
                const updates = ids.map(id => {
                    const animal = detailData.animales.find(a => a.id === id);
                    const etapaDestino = animal
                        ? resolverEtapaAlMoverALote(animal, targetPot.etapa)
                        : normalizeEtapa(targetPot.etapa);
                    const cebaPatch = resolverDatosIngresoCeba({
                        etapaActual: animal?.etapa || detailData.potrerada.etapa,
                        etapaDestino,
                        fechaIngreso: animal?.fecha_ingreso,
                        pesoIngreso: animal?.peso_ingreso ?? animal?.peso_compra,
                        fechaIngresoCebaActual: animal?.fecha_ingreso_ceba,
                        pesoIngresoCebaActual: animal?.peso_ingreso_ceba,
                        fechaUltimoPesaje: animal?.fechaUltimoPesaje,
                        pesoActual: animal?.pesoActual,
                        fechaTransicion: moveDate,
                    });
                    const payload: any = {
                        id_potrerada: targetPotreradaId,
                        id_potrero_actual: targetPotreroId,
                        etapa: etapaDestino,
                        ...cebaPatch,
                    };

                    return supabase.from('animales').update(payload).eq('id', id).eq('estado', 'activo');
                });

                const results = await Promise.all(updates);
                const errors = results.filter(r => r.error);
                if (errors.length > 0) throw errors[0].error;
            } else {
                const { error } = await supabase
                    .from('animales')
                    .update({
                        id_potrerada: targetPotreradaId,
                        id_potrero_actual: targetPotreroId
                    })
                    .in('id', ids)
                    .eq('estado', 'activo');
                if (error) throw error;
            }

            await onMoved();
        } catch (err) {
            console.error('Error moviendo animales:', err);
            await showAlert('Ocurrió un error al mover los animales. Intenta de nuevo.', { title: 'Error', variant: 'error' });
        } finally {
            setMovingAnimals(false);
        }
    };

    return (
        <div className="modal-overlay" onClick={() => { if (!movingAnimals) onClose(); }}>
            <div className="card modal-content" style={{ maxWidth: '560px' }} onClick={e => e.stopPropagation()}>
                <div className="potreradas-modal-header">
                    <div className="potreradas-modal-header-top">
                        <div>
                            <h2 style={{ margin: '0 0 4px 0', color: 'var(--secondary)', fontSize: '1.2rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <Users size={20} aria-hidden="true" /> Mover Animales de Potrerada
                            </h2>
                            <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                                Desde: <strong style={{ color: 'var(--text)' }}>{detailData.potrerada.nombre}</strong>
                            </p>
                        </div>
                        <button type="button" aria-label="Cerrar" onClick={onClose} className="btn-icon" disabled={movingAnimals}>
                            <X size={20} aria-hidden="true" />
                        </button>
                    </div>
                </div>

                <div style={{ padding: isMobile ? '12px 16px' : '16px 24px', borderBottom: '1px solid var(--border-subtle)' }}>
                    <label htmlFor="potreradas-move-target" style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '8px', textTransform: 'uppercase', fontWeight: '600' }}>
                        Potrerada destino
                    </label>
                    <select
                        id="potreradas-move-target"
                        value={targetPotreradaId}
                        onChange={e => handleTargetChange(e.target.value)}
                        style={{
                            width: '100%',
                            padding: '10px 14px',
                            marginBottom: 0,
                            background: 'var(--bg-input)',
                            border: `1px solid ${targetPotreradaId ? 'var(--secondary)' : 'var(--border-input)'}`,
                            borderRadius: '8px',
                            color: 'var(--text)',
                            fontSize: '0.9rem',
                            cursor: 'pointer',
                        }}
                    >
                        <option value="">— Seleccionar potrerada —</option>
                        {potreradas
                            .filter(p => {
                                if (p.id === detailData.potrerada.id) return false;
                                const destNorm = normalizeEtapa(p.etapa);
                                const targetLevel = STAGE_LEVELS[destNorm] || 0;
                                const isCriaPermitido = destNorm === 'cria' && (hasTorosEnOrigen || hasHembrasLevanteEnOrigen);
                                return targetLevel >= currentLevel || isCriaPermitido;
                            })
                            .map(p => {
                                const destNorm = normalizeEtapa(p.etapa);
                                const targetLevel = STAGE_LEVELS[destNorm] || 0;
                                const note = targetLevel < currentLevel && destNorm === 'cria'
                                    ? (hasTorosEnOrigen && hasHembrasLevanteEnOrigen ? ' — Hembras o toros' : hasHembrasLevanteEnOrigen ? ' — Hembras a cría' : ' — Solo toros')
                                    : '';
                                return (
                                    <option key={p.id} value={p.id}>
                                        {p.nombre} ({p.etapa}) — {p.animalCount} animales{note}
                                    </option>
                                );
                            })}
                    </select>
                </div>

                <div style={{ padding: isMobile ? '12px 16px' : '12px 24px', borderBottom: '1px solid var(--border-subtle)' }}>
                    <label htmlFor="potreradas-move-date" style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', marginBottom: '8px', textTransform: 'uppercase', fontWeight: '600' }}>
                        Fecha de movimiento
                    </label>
                    <input
                        id="potreradas-move-date"
                        type="date"
                        min={MIN_GANADO_DATE}
                        value={moveDate}
                        onChange={e => setMoveDate(e.target.value)}
                        style={{
                            width: '100%',
                            marginBottom: 0,
                            padding: '10px 14px',
                            background: 'var(--bg-input)',
                            border: '1px solid var(--border-input)',
                            borderRadius: '8px',
                            color: 'var(--text)',
                            fontSize: '0.9rem'
                        }}
                    />
                </div>

                <div style={{ padding: isMobile ? '12px 16px 4px' : '12px 24px 4px' }}>
                    <search style={{ position: 'relative', marginBottom: '10px', display: 'block' }} role="search">
                        <Search size={14} aria-hidden="true" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
                        <input
                            type="search"
                            aria-label="Buscar animal para mover"
                            placeholder="Buscar por chapeta o propietario..."
                            value={searchMoveAnimals}
                            onChange={e => setSearchMoveAnimals(e.target.value)}
                            className="potreradas-modal-search-input"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            style={{
                                width: '100%',
                                marginBottom: 0,
                                padding: '8px 36px 8px 32px',
                                background: 'var(--bg-input)',
                                border: '1px solid var(--border-input)',
                                borderRadius: '8px',
                                color: 'var(--text)',
                                fontSize: isMobile ? '1rem' : '0.85rem',
                                boxSizing: 'border-box',
                            }}
                        />
                        {searchMoveAnimals && (
                            <button
                                type="button"
                                aria-label="Limpiar búsqueda"
                                onClick={() => setSearchMoveAnimals('')}
                                className="potreradas-clear-btn"
                            >
                                <X size={15} aria-hidden="true" />
                            </button>
                        )}
                    </search>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)', textTransform: 'uppercase', fontWeight: '600' }}>
                            Animales ({selectedAnimalsToMove.size} seleccionados)
                        </span>
                        <button
                            type="button"
                            onClick={handleSelectAllAnimals}
                            className="potreradas-select-all-btn"
                            style={{
                                width: 'auto',
                                background: 'var(--secondary-soft-bg)',
                                border: '1px solid var(--secondary-soft-border)',
                                borderRadius: '6px',
                                color: 'var(--secondary)',
                                fontSize: '0.78rem',
                                padding: '4px 10px',
                                textTransform: 'none',
                                letterSpacing: 'normal',
                                fontWeight: '600',
                            }}
                        >
                            {activeAnimales.length > 0 && selectedAnimalsToMove.size === activeAnimales.length ? 'Deseleccionar todos' : 'Seleccionar todos'}
                        </button>
                    </div>
                    {activeAnimales.length > 1 && (
                        <div className="potreradas-sort-bar" role="group" aria-label="Ordenar animales para mover">
                            <span className="potreradas-sort-label">Ordenar:</span>
                            <button
                                type="button"
                                aria-pressed={sortConfig.key === 'numero_chapeta'}
                                className={`potreradas-sort-chip${sortConfig.key === 'numero_chapeta' ? ' is-active' : ''}`}
                                onClick={() => handleSort('numero_chapeta')}
                            >
                                <span>Chapeta</span>
                                {renderSortIcon('numero_chapeta')}
                            </button>
                            <button
                                type="button"
                                aria-pressed={sortConfig.key === 'pesoActual'}
                                className={`potreradas-sort-chip${sortConfig.key === 'pesoActual' ? ' is-active' : ''}`}
                                onClick={() => handleSort('pesoActual')}
                            >
                                <span>Peso actual</span>
                                {renderSortIcon('pesoActual')}
                            </button>
                        </div>
                    )}
                </div>
                <div style={{ flex: 1, maxHeight: isMobile ? undefined : '280px', overflowY: 'auto', padding: isMobile ? '0 16px 12px' : '0 24px 16px' }}>
                    {activeAnimales.length === 0 ? (
                        <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '24px', fontSize: '0.9rem' }}>
                            Esta potrerada no tiene animales activos.
                        </div>
                    ) : (() => {
                        const term = searchMoveAnimals.toLowerCase().trim();
                        const filtered = activeAnimales
                            .slice()
                            .sort((a, b) => {
                                if (sortConfig.key === 'pesoActual') {
                                    const cmp = compareNumericMetric(a.pesoActual, b.pesoActual, sortConfig.direction, false);
                                    return cmp !== 0 ? cmp : compareByChapeta(a, b, 'asc');
                                }
                                return compareByChapeta(a, b, sortConfig.direction);
                            })
                            .filter(a =>
                                !term ||
                                a.numero_chapeta.toLowerCase().includes(term) ||
                                (a.nombre_propietario || '').toLowerCase().includes(term)
                            );
                        if (filtered.length === 0) return (
                            <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '24px', fontSize: '0.85rem' }}>
                                Sin resultados para &quot;<strong>{searchMoveAnimals}</strong>&quot;
                            </div>
                        );
                        return filtered.map(animal => {
                            const checked = selectedAnimalsToMove.has(animal.id);
                            const eligible = isAnimalEligibleForTarget(animal);
                            return (
                                <button
                                    type="button"
                                    key={animal.id}
                                    disabled={!eligible}
                                    onClick={() => handleToggleAnimalMove(animal.id)}
                                    className="potreradas-move-row"
                                    style={{
                                        width: '100%',
                                        textAlign: 'left',
                                        textTransform: 'none',
                                        letterSpacing: 'normal',
                                        fontWeight: '400',
                                        color: 'var(--text)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'flex-start',
                                        gap: '12px',
                                        padding: '10px 12px',
                                        marginBottom: '6px',
                                        borderRadius: '8px',
                                        background: checked ? 'var(--secondary-soft-bg)' : 'var(--surface-subtle)',
                                        border: `1px solid ${checked ? 'var(--secondary-soft-border)' : 'var(--border-subtle)'}`,
                                        boxShadow: 'none',
                                        opacity: eligible ? 1 : 0.45,
                                        cursor: eligible ? 'pointer' : 'not-allowed',
                                    }}
                                >
                                    <div style={{
                                        width: '20px', height: '20px', borderRadius: '4px', flexShrink: 0,
                                        background: checked ? '#fbbf24' : 'transparent',
                                        border: `2px solid ${checked ? '#fbbf24' : 'var(--border-strong)'}`,
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    }}>
                                        {checked && <span style={{ color: '#111812', fontSize: '12px', fontWeight: 'bold', lineHeight: 1 }}>✓</span>}
                                    </div>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{ fontWeight: 'bold', fontSize: '0.9rem' }}>#{animal.numero_chapeta}</div>
                                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {animal.nombre_propietario}{!eligible ? ' · Solo toros pueden ir a Cría' : ''}
                                        </div>
                                    </div>
                                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                        <div style={{ fontSize: '0.82rem', color: 'var(--primary-light)', fontWeight: '600' }}>
                                            {animal.pesoActual ? `${Math.round(animal.pesoActual)} kg` : '-'}
                                        </div>
                                    </div>
                                </button>
                            );
                        });
                    })()}
                </div>

                <div className="potreradas-modal-footer">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={movingAnimals}
                        className="potreradas-modal-cancel-btn"
                        style={{
                            width: 'auto',
                            borderRadius: '8px', padding: '9px 20px',
                            fontSize: '0.88rem',
                        }}
                    >
                        Cancelar
                    </button>
                    <button
                        type="button"
                        onClick={handleConfirmMoveAnimals}
                        disabled={movingAnimals || selectedAnimalsToMove.size === 0 || !targetPotreradaId}
                        style={{
                            width: 'auto',
                            background: selectedAnimalsToMove.size > 0 && targetPotreradaId ? '#fbbf24' : 'var(--surface-subtle)',
                            border: selectedAnimalsToMove.size > 0 && targetPotreradaId ? 'none' : '1px solid var(--border-subtle)',
                            borderRadius: '8px', padding: '9px 20px',
                            color: selectedAnimalsToMove.size > 0 && targetPotreradaId ? '#111812' : 'var(--text-faint)',
                            cursor: selectedAnimalsToMove.size > 0 && targetPotreradaId ? 'pointer' : 'not-allowed',
                            fontSize: '0.88rem', fontWeight: '700',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                        }}
                    >
                        {movingAnimals ? (
                            <><Loader2 size={15} className="spin" aria-hidden="true" /> Moviendo...</>
                        ) : (
                            <><Users size={15} aria-hidden="true" /> Mover {selectedAnimalsToMove.size > 0 ? `${selectedAnimalsToMove.size} animal${selectedAnimalsToMove.size !== 1 ? 'es' : ''}` : 'animales'}</>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}
