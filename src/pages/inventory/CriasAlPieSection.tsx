import { useCallback, useEffect, useMemo, useState } from 'react';
import { Baby, Plus, Tag, Skull, X, Search, CheckCircle2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useFeedback } from '../../contexts/UiFeedbackContext';
import { getLocalIsoDate, MIN_GANADO_DATE, getGanadoDateError, formatLocalDate } from '../../utils/dateUtils';
import { sanitizeDecimalInput, parseDecimalInput } from '../../utils/decimalInput';
import { calcularDiasEntreFechas } from '../../utils/ganancia';
import RegistrarNacimientoModal from './RegistrarNacimientoModal';
import type { Animal, PotreradaOption, PropietarioOption } from './types';

export interface RegistroCria {
    id: string;
    id_finca: string;
    id_madre: string | null;
    id_potrerada: string | null;
    fecha_nacimiento: string;
    sexo: 'M' | 'H';
    numero_unico: string | null;
    estado: 'al_pie' | 'destetado' | 'muerto' | 'vendido';
    fecha_destete?: string | null;
    peso_destete?: number | null;
    id_animal_destetado?: string | null;
    fecha_baja?: string | null;
    caracteristica?: string | null;
    observaciones?: string | null;
    madre?: { id: string; numero_chapeta: string; nombre_propietario?: string | null } | null;
    potrerada?: { id: string; nombre: string } | null;
}

interface CriasAlPieSectionProps {
    fincaId: string | null;
    canWrite: boolean;
    isMobile: boolean;
    animalesActivos: Animal[];
    potreradasDisponibles: PotreradaOption[];
    propietariosLista: PropietarioOption[];
    isBloqueado: boolean;
    autoOpenNacimiento?: boolean;
    onAutoOpenHandled?: () => void;
    onShowUpsell: () => void;
    onChanged: () => Promise<void> | void;
}

export default function CriasAlPieSection({
    fincaId,
    canWrite,
    isMobile,
    animalesActivos,
    potreradasDisponibles,
    propietariosLista,
    isBloqueado,
    autoOpenNacimiento = false,
    onAutoOpenHandled,
    onShowUpsell,
    onChanged
}: CriasAlPieSectionProps) {
    const { confirmAction, showAlert, toast } = useFeedback();
    const [crias, setCrias] = useState<RegistroCria[]>([]);
    const [loading, setLoading] = useState(true);
    const [filterEstado, setFilterEstado] = useState<'al_pie' | 'destetado' | 'muerto' | 'todos'>('al_pie');
    const [filterPotrerada, setFilterPotrerada] = useState('');
    const [searchTerm, setSearchTerm] = useState('');

    // Modal Nuevo Nacimiento
    const [showNacimientoModal, setShowNacimientoModal] = useState(false);

    // Modal Destetar
    const [destetarTarget, setDestetarTarget] = useState<RegistroCria | null>(null);
    const [savingDestete, setSavingDestete] = useState(false);
    const [destChapeta, setDestChapeta] = useState('');
    const [destPeso, setDestPeso] = useState('');
    const [destFecha, setDestFecha] = useState(getLocalIsoDate());
    const [destPotreradaId, setDestPotreradaId] = useState('');
    const [destPropietario, setDestPropietario] = useState('JG');
    const [destTipoMacho, setDestTipoMacho] = useState<'novillo' | 'toro'>('novillo');
    const [destSinPeso, setDestSinPeso] = useState(false);
    const [destCaracteristica, setDestCaracteristica] = useState('');
    const [destChapetaTaken, setDestChapetaTaken] = useState(false);
    const [destError, setDestError] = useState('');

    const fetchCrias = useCallback(async () => {
        if (!fincaId) return;
        setLoading(true);
        try {
            const { data, error } = await supabase
                .from('registros_cria')
                .select(`
                    id, id_finca, id_madre, id_potrerada, fecha_nacimiento, sexo,
                    numero_unico, estado, fecha_destete, peso_destete, id_animal_destetado,
                    fecha_baja, caracteristica, observaciones,
                    madre:animales!registros_cria_id_madre_fkey ( id, numero_chapeta, nombre_propietario ),
                    potrerada:potreradas!registros_cria_id_potrerada_fkey ( id, nombre )
                `)
                .eq('id_finca', fincaId)
                .or('is_deleted.is.null,is_deleted.eq.false')
                .order('fecha_nacimiento', { ascending: false })
                .order('creado_en', { ascending: false });

            if (error) throw error;
            setCrias((data as unknown as RegistroCria[]) || []);
        } catch (err: any) {
            console.error('[Crías] Error cargando registros_cria:', err);
        } finally {
            setLoading(false);
        }
    }, [fincaId]);

    useEffect(() => {
        void fetchCrias();
    }, [fetchCrias]);

    useEffect(() => {
        if (autoOpenNacimiento && canWrite) {
            if (isBloqueado) {
                onShowUpsell();
            } else {
                setShowNacimientoModal(true);
            }
            onAutoOpenHandled?.();
        }
    }, [autoOpenNacimiento, canWrite, isBloqueado, onAutoOpenHandled, onShowUpsell]);

    const potreradasLevante = useMemo(
        () => potreradasDisponibles.filter(p => (p.etapa || '').trim().toLowerCase() === 'levante'),
        [potreradasDisponibles]
    );

    const potreradasFiltroCria = useMemo(() => {
        const idsEnCrias = new Set(crias.map(c => c.id_potrerada).filter(Boolean));
        return potreradasDisponibles.filter(p => {
            const etapa = (p.etapa || '').trim().toLowerCase();
            return etapa === 'cria' || etapa === 'cría' || idsEnCrias.has(p.id);
        });
    }, [potreradasDisponibles, crias]);

    // Validar chapeta única al destetar
    useEffect(() => {
        if (!destetarTarget || !fincaId) {
            setDestChapetaTaken(false);
            return;
        }
        const trimmed = destChapeta.trim();
        if (!trimmed) {
            setDestChapetaTaken(false);
            return;
        }
        const t = setTimeout(async () => {
            const { data } = await supabase
                .from('animales')
                .select('id')
                .eq('id_finca', fincaId)
                .eq('numero_chapeta', trimmed)
                .maybeSingle();
            setDestChapetaTaken(Boolean(data));
        }, 350);
        return () => clearTimeout(t);
    }, [destChapeta, destetarTarget, fincaId]);

    const stats = useMemo(() => {
        const yearStr = String(new Date().getFullYear());
        const alPie = crias.filter(c => c.estado === 'al_pie');
        const machos = alPie.filter(c => c.sexo === 'M').length;
        const hembras = alPie.filter(c => c.sexo === 'H').length;
        const nacAno = crias.filter(c => String(c.fecha_nacimiento || '').startsWith(yearStr)).length;
        const destAno = crias.filter(c => c.estado === 'destetado' && String(c.fecha_destete || '').startsWith(yearStr));
        const pesosDest = destAno.map(c => Number(c.peso_destete || 0)).filter(p => p > 0);
        const promDest = pesosDest.length > 0 ? Math.round(pesosDest.reduce((s, v) => s + v, 0) / pesosDest.length) : 0;
        const muertosAno = crias.filter(c => c.estado === 'muerto' && String(c.fecha_baja || c.fecha_nacimiento || '').startsWith(yearStr)).length;
        return {
            alPieTotal: alPie.length,
            machos,
            hembras,
            nacAno,
            destAno: destAno.length,
            promDest,
            muertosAno,
        };
    }, [crias]);

    const filteredCrias = useMemo(() => {
        const term = searchTerm.trim().toLowerCase();
        return crias.filter(c => {
            if (filterEstado !== 'todos' && c.estado !== filterEstado) return false;
            if (filterPotrerada && c.id_potrerada !== filterPotrerada) return false;
            if (!term) return true;
            const madreNum = c.madre?.numero_chapeta?.toLowerCase() || '';
            const destNum = c.numero_unico?.toLowerCase() || '';
            const car = c.caracteristica?.toLowerCase() || '';
            const obs = c.observaciones?.toLowerCase() || '';
            const pot = c.potrerada?.nombre?.toLowerCase() || '';
            return madreNum.includes(term) || destNum.includes(term) || car.includes(term) || obs.includes(term) || pot.includes(term);
        });
    }, [crias, filterEstado, filterPotrerada, searchTerm]);

    const openNuevoNacimiento = () => {
        if (isBloqueado) {
            onShowUpsell();
            return;
        }
        setShowNacimientoModal(true);
    };

    const openDestetarModal = (cria: RegistroCria) => {
        if (isBloqueado) {
            onShowUpsell();
            return;
        }
        setDestError('');
        setDestetarTarget(cria);
        setDestChapeta('');
        setDestPeso('');
        setDestFecha(getLocalIsoDate());
        setDestCaracteristica(cria.caracteristica || '');
        setDestTipoMacho('novillo');
        setDestSinPeso(false);

        const defaultOwner =
            cria.madre?.nombre_propietario ||
            propietariosLista.find(p => p.nombre.toUpperCase() === 'JG')?.nombre ||
            propietariosLista[0]?.nombre ||
            'JG';
        setDestPropietario(defaultOwner);

        const preferHembra = potreradasLevante.find(p => p.nombre.toLowerCase().includes('hembra'));
        const preferMacho = potreradasLevante.find(p => !p.nombre.toLowerCase().includes('hembra')) || potreradasLevante[0];
        const suggestedLot = cria.sexo === 'H' ? (preferHembra || potreradasLevante[0]) : preferMacho;
        setDestPotreradaId(suggestedLot?.id || '');
    };

    const handleConfirmarDestete = async () => {
        if (!destetarTarget) return;
        setDestError('');

        const chapetaTrim = destChapeta.trim();
        if (!chapetaTrim) {
            setDestError('Debes ingresar el número de chapeta definitivo.');
            return;
        }
        if (destChapetaTaken) {
            setDestError(`La chapeta #${chapetaTrim} ya existe en esta finca.`);
            return;
        }

        const pesoNum = Math.round(parseDecimalInput(destPeso));
        if (isNaN(pesoNum) || pesoNum <= 0) {
            setDestError('Ingresa un peso válido al destete mayor a 0 kg.');
            return;
        }

        const fechaErr = getGanadoDateError(destFecha, 'La fecha de destete');
        if (fechaErr) {
            setDestError(fechaErr);
            return;
        }

        if (!destPotreradaId) {
            setDestError('Selecciona el lote de Levante destino.');
            return;
        }

        setSavingDestete(true);
        try {
            const { error } = await supabase.rpc('destetar_cria', {
                p_cria_id: destetarTarget.id,
                p_chapeta: chapetaTrim,
                p_peso_destete: pesoNum,
                p_fecha_destete: destFecha,
                p_id_potrerada_destino: destPotreradaId,
                p_propietario: destPropietario || 'JG',
                p_especie: 'bovino',
                p_tipo_macho: destetarTarget.sexo === 'M' ? destTipoMacho : null,
                p_sin_seguimiento_peso: destetarTarget.sexo === 'H' ? destSinPeso : false,
                p_caracteristica: destCaracteristica.trim() || null
            });

            if (error) throw error;

            setDestetarTarget(null);
            toast(`¡Destete completado! Animal #${chapetaTrim} creado en Levante con ${pesoNum} kg.`, 'success');
            await fetchCrias();
            await onChanged();
        } catch (err: any) {
            setDestError(err?.message || 'No se pudo completar el destete.');
        } finally {
            setSavingDestete(false);
        }
    };

    const handleReportarMuerteCria = async (cria: RegistroCria) => {
        if (!canWrite) return;
        const labelMadre = cria.madre?.numero_chapeta ? ` (madre #${cria.madre.numero_chapeta})` : '';
        const ok = await confirmAction(
            `Se marcará como muerta esta cría ${cria.sexo === 'M' ? 'macho' : 'hembra'}${labelMadre}.`,
            { title: '¿Reportar muerte de cría?', confirmLabel: 'Sí, reportar muerte', destructive: true }
        );
        if (!ok) return;

        try {
            const { error } = await supabase
                .from('registros_cria')
                .update({ estado: 'muerto', fecha_baja: getLocalIsoDate() })
                .eq('id', cria.id);
            if (error) throw error;
            toast('Baja de cría registrada.', 'info');
            await fetchCrias();
            await onChanged();
        } catch (err: any) {
            await showAlert('Error al reportar muerte: ' + (err.message || err), { title: 'Error', variant: 'error' });
        }
    };

    const hoyIso = getLocalIsoDate();

    return (
        <div>
            {canWrite && isMobile && (
                <button
                    type="button"
                    onClick={openNuevoNacimiento}
                    className="crias-mobile-cta-primary"
                >
                    <Plus size={19} aria-hidden="true" />
                    <span>Registrar Nacimiento</span>
                </button>
            )}

            <div className="inventory-kpi-grid" style={{ marginBottom: '16px' }}>
                <div className="card inventory-kpi-card" style={{ background: 'var(--primary-soft-bg)', border: '1px solid var(--primary-soft-border)' }}>
                    <div className="inventory-kpi-label">Crías al Pie</div>
                    <div className="inventory-kpi-value" style={{ color: 'var(--primary-light)' }}>
                        {stats.alPieTotal}
                        <span style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--text-muted)', marginLeft: '6px' }}>
                            ({stats.machos}M / {stats.hembras}H)
                        </span>
                    </div>
                </div>
                <div className="card inventory-kpi-card" style={{ background: 'var(--success-soft-bg)', border: '1px solid var(--success-soft-border)' }}>
                    <div className="inventory-kpi-label">Nacimientos Año</div>
                    <div className="inventory-kpi-value" style={{ color: 'var(--success)' }}>{stats.nacAno}</div>
                </div>
                <div className="card inventory-kpi-card" style={{ background: 'var(--secondary-soft-bg)', border: '1px solid var(--secondary-soft-border)' }}>
                    <div className="inventory-kpi-label">Destetes Año</div>
                    <div className="inventory-kpi-value" style={{ color: 'var(--secondary)' }}>
                        {stats.destAno}
                        {stats.promDest > 0 && (
                            <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)', marginLeft: '6px' }}>
                                ({stats.promDest} kg)
                            </span>
                        )}
                    </div>
                </div>
                <div className="card inventory-kpi-card" style={{ background: 'var(--error-soft-bg)', border: '1px solid var(--error-soft-border)' }}>
                    <div className="inventory-kpi-label">Bajas Cría Año</div>
                    <div className="inventory-kpi-value" style={{ color: 'var(--error)' }}>{stats.muertosAno}</div>
                </div>
            </div>

            <div className="glass-panel inventory-filters-panel" style={{ marginBottom: '16px' }}>
                <search className="inventory-search-wrap" role="search">
                    <Search size={18} aria-hidden="true" className="inventory-search-icon" />
                    <input
                        type="search"
                        aria-label="Buscar por chapeta de madre, lote o característica"
                        placeholder="Buscar madre, chapeta destete, lote..."
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        className="inventory-search-input"
                    />
                    {searchTerm && (
                        <button type="button" className="inventory-clear-btn" aria-label="Limpiar búsqueda" onClick={() => setSearchTerm('')}>
                            <X size={18} aria-hidden="true" />
                        </button>
                    )}
                </search>

                <div className="inventory-selects-group">
                    <div className="inventory-filter-field">
                        <select aria-label="Estado de cría" value={filterEstado} onChange={e => setFilterEstado(e.target.value as any)} style={{ marginBottom: 0 }}>
                            <option value="al_pie">Al pie (Activas)</option>
                            <option value="destetado">Destetadas</option>
                            <option value="muerto">Muertas</option>
                            <option value="todos">Todas</option>
                        </select>
                    </div>
                    <div className="inventory-filter-field">
                        <select aria-label="Filtrar por lote" value={filterPotrerada} onChange={e => setFilterPotrerada(e.target.value)} style={{ marginBottom: 0 }}>
                            <option value="">-- Todos los Lotes de Cría --</option>
                            {potreradasFiltroCria.map(p => (
                                <option key={p.id} value={p.id}>{p.nombre}</option>
                            ))}
                        </select>
                    </div>
                </div>

                {canWrite && !isMobile && (
                    <div className="inventory-filter-actions">
                        <button
                            type="button"
                            onClick={openNuevoNacimiento}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', width: 'auto', padding: '10px 16px' }}
                        >
                            <Plus size={17} aria-hidden="true" /> Registrar Nacimiento
                        </button>
                    </div>
                )}
            </div>

            {isMobile ? (
                <div className="crias-mobile-list">
                    {loading ? (
                        <div className="card" style={{ padding: '32px', textAlign: 'center', color: 'var(--primary)' }}>Cargando crías al pie...</div>
                    ) : filteredCrias.length === 0 ? (
                        <div className="card" style={{ padding: '32px', textAlign: 'center', color: 'var(--text-muted)' }}>No hay registros de cría en este filtro.</div>
                    ) : (
                        filteredCrias.map(cria => {
                            const diasVida = Math.max(0, calcularDiasEntreFechas(cria.fecha_nacimiento, hoyIso));
                            const mesesVida = (diasVida / 30).toFixed(1);
                            const madreLabel = cria.madre?.numero_chapeta ? `Madre #${cria.madre.numero_chapeta}` : 'Madre sin asignar';

                            return (
                                <article key={cria.id} className="crias-mobile-card">
                                    <div className="crias-mobile-card-top">
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                            <Baby size={18} color={cria.sexo === 'M' ? 'var(--primary-light)' : 'var(--secondary)'} aria-hidden="true" />
                                            <strong style={{ fontSize: '1.02rem' }}>
                                                {cria.sexo === 'M' ? 'Ternero (Macho)' : 'Ternera (Hembra)'}
                                            </strong>
                                        </div>
                                        {cria.estado === 'al_pie' && (
                                            <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700, background: 'var(--primary-soft-bg)', color: 'var(--primary-light)' }}>
                                                Al pie
                                            </span>
                                        )}
                                        {cria.estado === 'destetado' && (
                                            <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700, background: 'var(--success-soft-bg)', color: 'var(--success)' }}>
                                                Destetado #{cria.numero_unico}
                                            </span>
                                        )}
                                        {cria.estado === 'muerto' && (
                                            <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 700, background: 'var(--error-soft-bg)', color: 'var(--error)' }}>
                                                Muerto
                                            </span>
                                        )}
                                    </div>

                                    <div className="crias-mobile-card-meta">
                                        <div>
                                            <span className="crias-mobile-meta-label">Madre / Lote</span>
                                            <div style={{ fontWeight: 600 }}>{madreLabel}</div>
                                            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{cria.potrerada?.nombre || 'Sin lote'}</div>
                                        </div>
                                        <div style={{ textAlign: 'right' }}>
                                            <span className="crias-mobile-meta-label">Edad</span>
                                            <div style={{ fontWeight: 600 }}>{mesesVida} meses ({diasVida}d)</div>
                                            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{formatLocalDate(cria.fecha_nacimiento)}</div>
                                        </div>
                                    </div>

                                    {(cria.caracteristica || cria.observaciones || (cria.estado === 'destetado' && cria.peso_destete)) && (
                                        <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                            {cria.caracteristica && (
                                                <span style={{ padding: '2px 8px', borderRadius: '999px', background: 'var(--surface-subtle)', border: '1px solid var(--border-strong)' }}>
                                                    {cria.caracteristica}
                                                </span>
                                            )}
                                            {cria.estado === 'destetado' && cria.peso_destete && (
                                                <span>Peso destete: <strong>{Math.round(cria.peso_destete)} kg</strong></span>
                                            )}
                                            {cria.observaciones && <span style={{ color: 'var(--text-muted)' }}>{cria.observaciones}</span>}
                                        </div>
                                    )}

                                    {canWrite && cria.estado === 'al_pie' && (
                                        <div className="crias-mobile-card-actions">
                                            <button
                                                type="button"
                                                onClick={() => openDestetarModal(cria)}
                                                style={{ flex: 1, minHeight: '46px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                                            >
                                                <Tag size={16} aria-hidden="true" />
                                                <span>Destetar</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleReportarMuerteCria(cria)}
                                                aria-label="Reportar muerte de cría"
                                                style={{ width: 'auto', minWidth: '48px', minHeight: '46px', padding: '0 14px', background: 'var(--error-soft-bg)', color: 'var(--error)', border: '1px solid var(--error-soft-border)', boxShadow: 'none' }}
                                            >
                                                <Skull size={16} aria-hidden="true" />
                                            </button>
                                        </div>
                                    )}
                                </article>
                            );
                        })
                    )}
                </div>
            ) : (
                <div className="table-container inventory-table-wrap" style={{ padding: 0 }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                        <thead>
                            <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                                <th style={{ padding: '14px 16px', color: 'var(--text-muted)' }}>Cría / Sexo</th>
                                <th style={{ padding: '14px 16px', color: 'var(--text-muted)' }}>Madre / Lote</th>
                                <th style={{ padding: '14px 16px', color: 'var(--text-muted)' }}>Nacimiento / Edad</th>
                                <th style={{ padding: '14px 16px', color: 'var(--text-muted)' }}>Estado</th>
                                {canWrite && <th style={{ padding: '14px 16px', color: 'var(--text-muted)', textAlign: 'right' }}>Acciones</th>}
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr><td colSpan={canWrite ? 5 : 4} style={{ padding: '40px', textAlign: 'center', color: 'var(--primary)' }}>Cargando crías al pie...</td></tr>
                            ) : filteredCrias.length === 0 ? (
                                <tr>
                                    <td colSpan={canWrite ? 5 : 4} style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
                                        No hay registros de cría en este filtro.
                                    </td>
                                </tr>
                            ) : (
                                filteredCrias.map(cria => {
                                    const diasVida = Math.max(0, calcularDiasEntreFechas(cria.fecha_nacimiento, hoyIso));
                                    const mesesVida = (diasVida / 30).toFixed(1);
                                    const madreLabel = cria.madre?.numero_chapeta ? `Madre #${cria.madre.numero_chapeta}` : 'Madre sin asignar';

                                    return (
                                        <tr key={cria.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                                            <td style={{ padding: '14px 16px' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                    <Baby size={17} color={cria.sexo === 'M' ? 'var(--primary-light)' : 'var(--secondary)'} aria-hidden="true" />
                                                    <strong style={{ fontSize: '0.98rem' }}>
                                                        {cria.sexo === 'M' ? 'Ternero (Macho)' : 'Ternera (Hembra)'}
                                                    </strong>
                                                    {cria.caracteristica && (
                                                        <span style={{ fontSize: '0.72rem', padding: '2px 8px', borderRadius: '999px', background: 'var(--surface-subtle)', border: '1px solid var(--border-strong)' }}>
                                                            {cria.caracteristica}
                                                        </span>
                                                    )}
                                                </div>
                                                {cria.observaciones && (
                                                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: '3px' }}>{cria.observaciones}</div>
                                                )}
                                            </td>
                                            <td style={{ padding: '14px 16px' }}>
                                                <div style={{ fontWeight: 600 }}>{madreLabel}</div>
                                                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                                    {cria.potrerada?.nombre || 'Sin lote asignado'}
                                                </div>
                                            </td>
                                            <td style={{ padding: '14px 16px' }}>
                                                <div style={{ fontWeight: 600 }}>{formatLocalDate(cria.fecha_nacimiento)}</div>
                                                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                                    {diasVida} días ({mesesVida} meses)
                                                </div>
                                            </td>
                                            <td style={{ padding: '14px 16px' }}>
                                                {cria.estado === 'al_pie' && (
                                                    <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 700, background: 'var(--primary-soft-bg)', color: 'var(--primary-light)' }}>
                                                        Al pie (Sin chapeta)
                                                    </span>
                                                )}
                                                {cria.estado === 'destetado' && (
                                                    <div>
                                                        <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 700, background: 'var(--success-soft-bg)', color: 'var(--success)', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                            <CheckCircle2 size={13} aria-hidden="true" /> Destetado #{cria.numero_unico}
                                                        </span>
                                                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                                                            {cria.peso_destete ? `${Math.round(cria.peso_destete)} kg` : ''} {cria.fecha_destete ? `· ${formatLocalDate(cria.fecha_destete)}` : ''}
                                                        </div>
                                                    </div>
                                                )}
                                                {cria.estado === 'muerto' && (
                                                    <span style={{ padding: '4px 10px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 700, background: 'var(--error-soft-bg)', color: 'var(--error)' }}>
                                                        Muerto {cria.fecha_baja ? `(${formatLocalDate(cria.fecha_baja)})` : ''}
                                                    </span>
                                                )}
                                            </td>
                                            {canWrite && (
                                                <td style={{ padding: '14px 16px', textAlign: 'right' }}>
                                                    {cria.estado === 'al_pie' && (
                                                        <div style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                                                            <button
                                                                type="button"
                                                                onClick={() => openDestetarModal(cria)}
                                                                style={{ width: 'auto', padding: '7px 12px', fontSize: '0.8rem', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                                                            >
                                                                <Tag size={14} aria-hidden="true" /> Destetar
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleReportarMuerteCria(cria)}
                                                                aria-label="Reportar muerte de cría"
                                                                style={{ width: 'auto', padding: '7px 10px', fontSize: '0.8rem', background: 'var(--error-soft-bg)', color: 'var(--error)', border: '1px solid var(--error-soft-border)' }}
                                                            >
                                                                <Skull size={14} aria-hidden="true" />
                                                            </button>
                                                        </div>
                                                    )}
                                                </td>
                                            )}
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            )}

            <RegistrarNacimientoModal
                isOpen={showNacimientoModal}
                fincaId={fincaId}
                animalesActivos={animalesActivos}
                potreradasDisponibles={potreradasDisponibles}
                onClose={() => setShowNacimientoModal(false)}
                onSaved={async () => {
                    await fetchCrias();
                    await onChanged();
                }}
            />

            {/* Modal Destetar Cría */}
            {destetarTarget && (
                <div className="modal-overlay inventory-sheet-overlay" onClick={() => setDestetarTarget(null)}>
                    <div className="card inventory-modal-card inventory-sheet-modal" style={{ maxWidth: '540px', border: '1px solid var(--primary)' }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                            <h2 style={{ margin: 0, fontSize: isMobile ? '1.15rem' : '1.35rem' }}>Destetar y Pasar a Levante</h2>
                            <button type="button" aria-label="Cerrar" onClick={() => setDestetarTarget(null)} className="inventory-icon-btn inventory-icon-btn--close">
                                <X size={18} aria-hidden="true" />
                            </button>
                        </div>
                        <p style={{ margin: '0 0 16px', fontSize: '0.86rem', color: 'var(--text-muted)' }}>
                            {destetarTarget.sexo === 'M' ? 'Ternero macho' : 'Ternera hembra'}
                            {destetarTarget.madre?.numero_chapeta ? ` · Madre #${destetarTarget.madre.numero_chapeta}` : ''}
                            {' · '}Nacido el {formatLocalDate(destetarTarget.fecha_nacimiento)}
                        </p>

                        {destError && (
                            <div role="alert" style={{ backgroundColor: 'var(--error-soft-bg)', color: 'var(--error)', padding: '10px 12px', borderRadius: '8px', marginBottom: '14px', fontSize: '0.86rem' }}>
                                {destError}
                            </div>
                        )}

                        <div className="inventory-create-grid-2">
                            <div>
                                <label htmlFor="dest-chapeta">Chapeta Definitiva*</label>
                                <input
                                    id="dest-chapeta"
                                    type="text"
                                    value={destChapeta}
                                    onChange={e => setDestChapeta(e.target.value)}
                                    placeholder="Ej: 4512"
                                    autoFocus={!isMobile}
                                    autoCorrect="off"
                                    autoCapitalize="characters"
                                />
                                {destChapetaTaken && (
                                    <span style={{ fontSize: '0.75rem', color: 'var(--error)' }}>Esta chapeta ya existe en la finca.</span>
                                )}
                            </div>
                            <div>
                                <label htmlFor="dest-peso">Peso al Destete (kg)*</label>
                                <input
                                    id="dest-peso"
                                    type="text"
                                    inputMode="decimal"
                                    value={destPeso}
                                    onChange={e => setDestPeso(sanitizeDecimalInput(e.target.value))}
                                    placeholder="Ej: 185"
                                />
                            </div>
                        </div>

                        <div className="inventory-create-grid-2">
                            <div>
                                <label htmlFor="dest-fecha">Fecha Destete*</label>
                                <input id="dest-fecha" type="date" min={MIN_GANADO_DATE} value={destFecha} onChange={e => setDestFecha(e.target.value)} />
                            </div>
                            <div>
                                <label htmlFor="dest-prop">Propietario / Marca*</label>
                                <select id="dest-prop" value={destPropietario} onChange={e => setDestPropietario(e.target.value)}>
                                    {!propietariosLista.some(p => p.nombre === destPropietario) && (
                                        <option value={destPropietario}>{destPropietario}</option>
                                    )}
                                    {propietariosLista.map(p => (
                                        <option key={p.id} value={p.nombre}>{p.nombre}</option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        <div className={destetarTarget.sexo === 'M' ? 'inventory-create-grid-2' : ''}>
                            <div style={{ marginBottom: '14px' }}>
                                <label htmlFor="dest-lote">Lote Destino en Levante*</label>
                                <select id="dest-lote" value={destPotreradaId} onChange={e => setDestPotreradaId(e.target.value)}>
                                    <option value="">Seleccionar lote de Levante...</option>
                                    {potreradasLevante.map(p => (
                                        <option key={p.id} value={p.id}>{p.nombre}</option>
                                    ))}
                                    {potreradasLevante.length === 0 && potreradasDisponibles.map(p => (
                                        <option key={p.id} value={p.id}>{p.nombre} ({p.etapa})</option>
                                    ))}
                                </select>
                            </div>
                            {destetarTarget.sexo === 'M' && (
                                <div style={{ marginBottom: '14px' }}>
                                    <label htmlFor="dest-tipo-macho">Tipo Macho</label>
                                    <select id="dest-tipo-macho" value={destTipoMacho} onChange={e => setDestTipoMacho(e.target.value as 'novillo' | 'toro')}>
                                        <option value="novillo">Novillo</option>
                                        <option value="toro">Toro</option>
                                    </select>
                                </div>
                            )}
                        </div>

                        {destetarTarget.sexo === 'H' && (
                            <div style={{ marginBottom: '14px', padding: '12px', borderRadius: '10px', background: 'var(--surface-subtle)', border: '1px solid var(--border-subtle)' }}>
                                <label htmlFor="dest-sin-peso" style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: 0, cursor: 'pointer', fontSize: '0.86rem', fontWeight: 600 }}>
                                    <input
                                        id="dest-sin-peso"
                                        type="checkbox"
                                        checked={destSinPeso}
                                        onChange={e => setDestSinPeso(e.target.checked)}
                                        style={{ width: 'auto', margin: 0 }}
                                    />
                                    <span>Hembra de reemplazo sin pesajes periódicos cada 90 días</span>
                                </label>
                            </div>
                        )}

                        <div style={{ marginBottom: '18px' }}>
                            <label htmlFor="dest-caract">Característica (Opcional)</label>
                            <input
                                id="dest-caract"
                                type="text"
                                maxLength={40}
                                value={destCaracteristica}
                                onChange={e => setDestCaracteristica(e.target.value)}
                                placeholder="Ej: Careto, mocho..."
                            />
                        </div>

                        <div className="inventory-modal-actions-row" style={{ display: 'flex', gap: '12px' }}>
                            <button type="button" className="inventory-btn-ghost" onClick={() => setDestetarTarget(null)} style={{ flex: 1, minHeight: '48px' }}>
                                Cancelar
                            </button>
                            <button type="button" onClick={handleConfirmarDestete} disabled={savingDestete || destChapetaTaken} style={{ flex: 2, minHeight: '48px' }}>
                                {savingDestete ? 'Destetando...' : 'Confirmar Destete'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
