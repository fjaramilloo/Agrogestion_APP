import { useEffect, useMemo, useState } from 'react';
import { Baby, Check, Plus, Search, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useFeedback } from '../../contexts/UiFeedbackContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { getLocalIsoDate, MIN_GANADO_DATE, getGanadoDateError } from '../../utils/dateUtils';
import type { Animal, PotreradaOption } from './types';

interface RegistrarNacimientoModalProps {
    isOpen: boolean;
    fincaId: string | null;
    animalesActivos: Animal[];
    potreradasDisponibles: PotreradaOption[];
    preselectedMadre?: Animal | null;
    onClose: () => void;
    onSaved: () => Promise<void> | void;
}

export default function RegistrarNacimientoModal({
    isOpen,
    fincaId,
    animalesActivos,
    potreradasDisponibles,
    preselectedMadre = null,
    onClose,
    onSaved,
}: RegistrarNacimientoModalProps) {
    const { showAlert, toast } = useFeedback();
    const isMobile = useIsMobile();

    const [saving, setSaving] = useState(false);
    const [fecha, setFecha] = useState(getLocalIsoDate());
    const [sexo, setSexo] = useState<'M' | 'H'>('M');
    const [madreId, setMadreId] = useState('');
    const [madreSearch, setMadreSearch] = useState('');
    const [potreradaId, setPotreradaId] = useState('');
    const [caracteristica, setCaracteristica] = useState('');
    const [observaciones, setObservaciones] = useState('');
    const [cantidad, setCantidad] = useState('1');
    const [mostrarOpcionales, setMostrarOpcionales] = useState(false);

    const potreradasCria = useMemo(
        () => potreradasDisponibles.filter(p => {
            const etapa = (p.etapa || '').trim().toLowerCase();
            return etapa === 'cria' || etapa === 'cría';
        }),
        [potreradasDisponibles]
    );

    const hembrasCandidatas = useMemo(() => {
        const list = animalesActivos.filter(a => (a.sexo || '').toUpperCase() === 'H');
        return [...list].sort((a, b) => {
            const aCria = (a.etapa || '').toLowerCase() === 'cria' ? 0 : 1;
            const bCria = (b.etapa || '').toLowerCase() === 'cria' ? 0 : 1;
            if (aCria !== bCria) return aCria - bCria;
            return a.numero_chapeta.localeCompare(b.numero_chapeta, undefined, { numeric: true });
        });
    }, [animalesActivos]);

    useEffect(() => {
        if (!isOpen) return;
        setFecha(getLocalIsoDate());
        setSexo('M');
        setMadreId(preselectedMadre?.id || '');
        setMadreSearch('');
        setPotreradaId(preselectedMadre?.id_potrerada || (potreradasCria.length === 1 ? potreradasCria[0].id : ''));
        setCaracteristica('');
        setObservaciones('');
        setCantidad('1');
        setMostrarOpcionales(false);
    }, [isOpen, preselectedMadre?.id, preselectedMadre?.id_potrerada, potreradasCria]);

    const madresCoincidentes = useMemo(() => {
        const term = madreSearch.trim().toLowerCase();
        if (!term) return hembrasCandidatas.slice(0, 8);
        return hembrasCandidatas
            .filter(m =>
                m.numero_chapeta.toLowerCase().includes(term) ||
                (m.caracteristica || '').toLowerCase().includes(term) ||
                (m.potreradaNombre || '').toLowerCase().includes(term)
            )
            .slice(0, 12);
    }, [hembrasCandidatas, madreSearch]);

    const madreSeleccionada = useMemo(
        () => hembrasCandidatas.find(m => m.id === madreId) || preselectedMadre || null,
        [hembrasCandidatas, madreId, preselectedMadre]
    );

    if (!isOpen) return null;

    const guardar = async (keepOpenAfterSave: boolean) => {
        if (!fincaId) return;
        const fechaErr = getGanadoDateError(fecha, 'La fecha de nacimiento');
        if (fechaErr) {
            await showAlert(fechaErr, { title: 'Dato inválido', variant: 'warning' });
            return;
        }

        const qty = madreId ? 1 : Math.min(200, Math.max(1, parseInt(cantidad, 10) || 1));
        setSaving(true);
        try {
            const payload = Array.from({ length: qty }).map(() => ({
                id_finca: fincaId,
                id_madre: madreId || null,
                id_potrerada: potreradaId || null,
                fecha_nacimiento: fecha,
                sexo,
                numero_unico: null,
                estado: 'al_pie',
                caracteristica: caracteristica.trim() || null,
                observaciones: observaciones.trim() || null,
                is_deleted: false
            }));

            const { error } = await supabase.from('registros_cria').insert(payload);
            if (error) throw error;

            toast(
                qty > 1
                    ? `${qty} crías registradas al pie.`
                    : `Nacimiento registrado${madreSeleccionada ? ` (Madre #${madreSeleccionada.numero_chapeta})` : ''}.`,
                'success'
            );
            await onSaved();

            if (keepOpenAfterSave) {
                setMadreId('');
                setMadreSearch('');
                setCaracteristica('');
                setObservaciones('');
                setCantidad('1');
            } else {
                onClose();
            }
        } catch (err: any) {
            await showAlert('Error al registrar nacimiento: ' + (err.message || err), { title: 'Error', variant: 'error' });
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="modal-overlay inventory-sheet-overlay" onClick={onClose}>
            <div
                className="card inventory-modal-card inventory-sheet-modal"
                style={{ maxWidth: '520px', border: '1px solid var(--primary)' }}
                onClick={e => e.stopPropagation()}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Baby size={22} color="var(--primary-light)" aria-hidden="true" />
                        <h2 style={{ margin: 0, fontSize: isMobile ? '1.18rem' : '1.35rem' }}>Registrar Nacimiento</h2>
                    </div>
                    <button
                        type="button"
                        aria-label="Cerrar"
                        onClick={onClose}
                        className="inventory-icon-btn inventory-icon-btn--close"
                    >
                        <X size={18} aria-hidden="true" />
                    </button>
                </div>

                {/* 1. Sexo en 1 toque */}
                <div style={{ marginBottom: '16px' }}>
                    <span style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase', marginBottom: '8px' }}>
                        1. Sexo de la Cría*
                    </span>
                    <div className="cria-sexo-toggle-grid">
                        <button
                            type="button"
                            onClick={() => setSexo('M')}
                            className={`cria-sexo-btn${sexo === 'M' ? ' is-active is-macho' : ''}`}
                        >
                            <span>♂ Macho (Ternero)</span>
                            {sexo === 'M' && <Check size={17} aria-hidden="true" />}
                        </button>
                        <button
                            type="button"
                            onClick={() => setSexo('H')}
                            className={`cria-sexo-btn${sexo === 'H' ? ' is-active is-hembra' : ''}`}
                        >
                            <span>♀ Hembra (Ternera)</span>
                            {sexo === 'H' && <Check size={17} aria-hidden="true" />}
                        </button>
                    </div>
                </div>

                {/* 2. Madre por chapeta (1 toque sobre chips) */}
                <div style={{ marginBottom: '16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px' }}>
                        <label htmlFor="cria-quick-madre" style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>
                            2. Chapeta de la Madre (Opcional)
                        </label>
                        {madreSeleccionada && (
                            <button
                                type="button"
                                onClick={() => { setMadreId(''); setMadreSearch(''); }}
                                style={{
                                    width: 'auto',
                                    padding: '4px 10px',
                                    minHeight: '32px',
                                    fontSize: '0.75rem',
                                    background: 'var(--surface-subtle)',
                                    color: 'var(--text-secondary)',
                                    border: '1px solid var(--border-strong)',
                                    boxShadow: 'none',
                                    textTransform: 'none',
                                }}
                            >
                                Cambiar madre
                            </button>
                        )}
                    </div>

                    {madreSeleccionada ? (
                        <div style={{
                            padding: '12px 14px',
                            borderRadius: '10px',
                            background: 'var(--primary-soft-bg)',
                            border: '1px solid var(--primary-soft-border)',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: '8px'
                        }}>
                            <div>
                                <strong style={{ fontSize: '1.05rem', color: 'var(--primary-light)' }}>
                                    Vaca #{madreSeleccionada.numero_chapeta}
                                </strong>
                                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                    {madreSeleccionada.potreradaNombre || 'Sin lote'}
                                    {madreSeleccionada.caracteristica ? ` · ${madreSeleccionada.caracteristica}` : ''}
                                </div>
                            </div>
                            <Check size={18} color="var(--primary-light)" aria-hidden="true" />
                        </div>
                    ) : (
                        <>
                            <div style={{ position: 'relative', marginBottom: '8px' }}>
                                <Search size={17} aria-hidden="true" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', pointerEvents: 'none' }} />
                                <input
                                    id="cria-quick-madre"
                                    type="search"
                                    inputMode="search"
                                    value={madreSearch}
                                    onChange={e => setMadreSearch(e.target.value)}
                                    placeholder="Escribe número de vaca (ej. 142)..."
                                    style={{ marginBottom: 0, paddingLeft: '38px' }}
                                    autoCorrect="off"
                                    spellCheck={false}
                                />
                            </div>
                            {hembrasCandidatas.length > 0 && (
                                <div className="cria-madre-chips" role="listbox" aria-label="Vacas sugeridas">
                                    {madresCoincidentes.map(m => (
                                        <button
                                            key={m.id}
                                            type="button"
                                            className="cria-madre-chip"
                                            onClick={() => {
                                                setMadreId(m.id);
                                                setCantidad('1');
                                                if (m.id_potrerada && potreradasCria.some(c => c.id === m.id_potrerada)) {
                                                    setPotreradaId(m.id_potrerada);
                                                }
                                            }}
                                        >
                                            <strong>#{m.numero_chapeta}</strong>
                                            {m.caracteristica && <span> · {m.caracteristica}</span>}
                                        </button>
                                    ))}
                                    {madresCoincidentes.length === 0 && (
                                        <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                                            No hay vaca con esa chapeta. Se guardará sin madre asignada.
                                        </span>
                                    )}
                                </div>
                            )}
                        </>
                    )}
                </div>

                {/* 3. Fecha y Lote */}
                <div className="inventory-create-grid-2" style={{ marginBottom: '12px' }}>
                    <div>
                        <label htmlFor="cria-quick-fecha">Fecha*</label>
                        <input
                            id="cria-quick-fecha"
                            type="date"
                            min={MIN_GANADO_DATE}
                            value={fecha}
                            onChange={e => setFecha(e.target.value)}
                        />
                    </div>
                    <div>
                        <label htmlFor="cria-quick-lote">Lote de Cría</label>
                        <select id="cria-quick-lote" value={potreradaId} onChange={e => setPotreradaId(e.target.value)}>
                            <option value="">-- Sin lote --</option>
                            {potreradasCria.map(p => (
                                <option key={p.id} value={p.id}>{p.nombre}</option>
                            ))}
                        </select>
                        {potreradasCria.length === 0 && (
                            <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                                No hay lotes de Cría creados; créalo en Lotes con etapa Cría.
                            </span>
                        )}
                    </div>
                </div>

                {!madreId && (
                    <div style={{ marginBottom: '12px' }}>
                        <label htmlFor="cria-quick-qty">Cantidad (si estás cargando varias crías sin madre)</label>
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                            {['1', '5', '10'].map(preset => (
                                <button
                                    key={preset}
                                    type="button"
                                    onClick={() => setCantidad(preset)}
                                    style={{
                                        width: 'auto',
                                        minWidth: '46px',
                                        minHeight: '44px',
                                        padding: '6px 12px',
                                        background: cantidad === preset ? 'var(--primary-soft-bg)' : 'var(--surface-subtle)',
                                        color: cantidad === preset ? 'var(--primary-light)' : 'var(--text-main)',
                                        border: cantidad === preset ? '1px solid var(--primary)' : '1px solid var(--border-strong)',
                                        boxShadow: 'none',
                                        fontWeight: 700,
                                    }}
                                >
                                    {preset}
                                </button>
                            ))}
                            <input
                                id="cria-quick-qty"
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={200}
                                value={cantidad}
                                onChange={e => setCantidad(e.target.value)}
                                style={{ marginBottom: 0, flex: 1 }}
                            />
                        </div>
                    </div>
                )}

                <div style={{ marginBottom: '16px' }}>
                    <button
                        type="button"
                        onClick={() => setMostrarOpcionales(v => !v)}
                        style={{
                            width: 'auto',
                            background: 'transparent',
                            border: 'none',
                            padding: '4px 0',
                            color: 'var(--primary-light)',
                            fontSize: '0.84rem',
                            fontWeight: 600,
                            textTransform: 'none',
                            letterSpacing: 'normal',
                            boxShadow: 'none',
                        }}
                    >
                        {mostrarOpcionales ? '− Ocultar seña y notas' : '+ Agregar seña / nota (opcional)'}
                    </button>

                    {mostrarOpcionales && (
                        <div style={{ marginTop: '8px' }}>
                            <label htmlFor="cria-quick-caract">Característica / Seña</label>
                            <input
                                id="cria-quick-caract"
                                type="text"
                                maxLength={40}
                                value={caracteristica}
                                onChange={e => setCaracteristica(e.target.value)}
                                placeholder="Ej: Careto, colorado, blanco..."
                            />
                            <label htmlFor="cria-quick-obs">Observaciones</label>
                            <input
                                id="cria-quick-obs"
                                type="text"
                                maxLength={120}
                                value={observaciones}
                                onChange={e => setObservaciones(e.target.value)}
                                placeholder="Ej: Parto normal..."
                                style={{ marginBottom: 0 }}
                            />
                        </div>
                    )}
                </div>

                <div className="inventory-modal-actions-row cria-sheet-actions">
                    <button
                        type="button"
                        className="inventory-btn-ghost"
                        onClick={() => guardar(true)}
                        disabled={saving}
                        style={{ flex: 1, minHeight: '48px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}
                    >
                        <Plus size={16} aria-hidden="true" />
                        <span>Guardar y otro</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => guardar(false)}
                        disabled={saving}
                        style={{ flex: 1.4, minHeight: '48px' }}
                    >
                        {saving ? 'Guardando...' : 'Guardar Nacimiento'}
                    </button>
                </div>
            </div>
        </div>
    );
}
