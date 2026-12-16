import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { useFeedback } from '../contexts/UiFeedbackContext';
import { useIsMobile } from '../hooks/useIsMobile';
import { useModalDialog } from '../hooks/useModalDialog';
import { CheckCircle2, ArrowRight, AlertTriangle, RotateCcw, X, MapPin, ArrowUpDown } from 'lucide-react';
import { getLocalIsoDate, formatLocalDate } from '../utils/dateUtils';
import { calcularDiasEntreFechas, resolverDatosIngresoCeba } from '../utils/ganancia';
import './MercadoPages.css';

interface AnimalMercado {
    id: string;
    numero_chapeta: string;
    nombre_propietario: string;
    etapa: string;
    peso_ingreso: number;
    peso_compra?: number | null;
    fecha_ingreso: string;
    id_potrerada: string | null;
    id_potrero_actual: string | null;
    nombre_potrero: string;
    ultimo_peso: number;
    fecha_ultimo_peso: string;
    diasUltimoPesaje: number;
    seleccionado?: boolean;
}

interface Potrero {
    id: string;
    nombre: string;
}

export default function Mercado() {
    const { fincaId, role, isSuperAdmin } = useAuth();
    const canCreateLote = role === 'administrador' || isSuperAdmin;
    const { confirmAction, toast } = useFeedback();
    const isMobile = useIsMobile();
    const [animales, setAnimales] = useState<AnimalMercado[]>([]);
    const [loading, setLoading] = useState(true);
    const [potreros, setPotreros] = useState<Potrero[]>([]);

    // Modal Pasar a Ceba
    const [showModal, setShowModal] = useState(false);
    const modalDialogProps = useModalDialog(showModal, () => setShowModal(false), true);
    const [nombrePotrerada, setNombrePotrerada] = useState('');
    const [potreroSeleccionado, setPotreroSeleccionado] = useState('');
    const [animalesSeleccionados, setAnimalesSeleccionados] = useState<Set<string>>(new Set());
    const [creando, setCreando] = useState(false);
    const [msjExito, setMsjExito] = useState('');
    const [msjError, setMsjError] = useState('');
    const [modoDestino, setModoDestino] = useState<'nuevo' | 'existente'>('nuevo');
    const [potreradaExistenteId, setPotreradaExistenteId] = useState('');
    const [potreradasCeba, setPotreradasCeba] = useState<{id: string, nombre: string, id_potrero: string | null}[]>([]);

    // Ordenamiento
    const [sortBy, setSortBy] = useState('ultimo_peso');
    const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

    const handleSort = (field: string) => {
        if (sortBy === field) {
            setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
        } else {
            setSortBy(field);
            setSortOrder(['ultimo_peso', 'diasUltimoPesaje'].includes(field) ? 'desc' : 'asc');
        }
    };

    const sortedAnimals = [...animales].sort((a, b) => {
        let res = 0;
        if (sortBy === 'chapeta') {
            res = a.numero_chapeta.localeCompare(b.numero_chapeta, undefined, { numeric: true });
        } else if (sortBy === 'propietario') {
            res = a.nombre_propietario.localeCompare(b.nombre_propietario);
        } else if (sortBy === 'potrero') {
            res = a.nombre_potrero.localeCompare(b.nombre_potrero);
        } else if (sortBy === 'ultimo_peso') {
            res = a.ultimo_peso - b.ultimo_peso;
        } else if (sortBy === 'fecha_pesaje') {
            res = new Date(a.fecha_ultimo_peso).getTime() - new Date(b.fecha_ultimo_peso).getTime();
        } else if (sortBy === 'diasUltimoPesaje') {
            res = a.diasUltimoPesaje - b.diasUltimoPesaje;
        }
        return sortOrder === 'asc' ? res : -res;
    });

    const fetchData = async () => {
        if (!fincaId) return;
        setLoading(true);

        const { data: animData, error: errAnim } = await supabase
            .from('animales')
            .select(`
                id, numero_chapeta, nombre_propietario, etapa,
                peso_ingreso, peso_compra, fecha_ingreso, id_potrerada, id_potrero_actual,
                potreros (nombre),
                registros_pesaje (peso, fecha, is_deleted)
            `)
            .eq('id_finca', fincaId)
            .eq('ok_ceba', true)
            .eq('etapa', 'levante')
            .eq('estado', 'activo')
            .or('is_deleted.is.null,is_deleted.eq.false');

        if (errAnim) {
            setMsjError('Error cargando animales de Mercado de Ceba: ' + errAnim.message);
        }

        const { data: potData } = await supabase
            .from('potreros')
            .select('id, nombre')
            .eq('id_finca', fincaId)
            .order('nombre');

        if (potData) setPotreros(potData);

        const { data: potreradasData } = await supabase
            .from('potreradas')
            .select('id, nombre')
            .eq('id_finca', fincaId)
            .eq('etapa', 'ceba')
            .order('nombre');

        const { data: movsData } = await supabase
            .from('movimientos_potreros')
            .select('id_potrerada, id_potrero')
            .eq('id_finca', fincaId)
            .is('fecha_salida', null);

        if (potreradasData) {
            const potCebaConPotrero = potreradasData.map(p => {
                const mov = movsData?.find(m => m.id_potrerada === p.id);
                return {
                    ...p,
                    id_potrero: mov ? mov.id_potrero : null
                };
            });
            setPotreradasCeba(potCebaConPotrero);
        }

        const hoyIso = getLocalIsoDate();

        const processed = (animData || []).map((a: any) => {
            const registros = (a.registros_pesaje || [])
                .filter((r: any) => !r.is_deleted)
                .sort((x: any, y: any) =>
                    String(y.fecha || '').localeCompare(String(x.fecha || ''))
                );
            const last = registros[0];
            const pesoBase = a.peso_ingreso ?? a.peso_compra;
            const fechaRefStr = last ? last.fecha : a.fecha_ingreso;
            return {
                id: a.id,
                numero_chapeta: a.numero_chapeta,
                nombre_propietario: a.nombre_propietario,
                etapa: a.etapa,
                peso_ingreso: pesoBase,
                fecha_ingreso: a.fecha_ingreso,
                id_potrerada: a.id_potrerada,
                id_potrero_actual: a.id_potrero_actual,
                nombre_potrero: a.potreros?.nombre || 'N/A',
                ultimo_peso: last ? last.peso : pesoBase,
                fecha_ultimo_peso: last ? last.fecha : a.fecha_ingreso,
                diasUltimoPesaje: calcularDiasEntreFechas(fechaRefStr, hoyIso)
            };
        });

        setAnimales(processed);
        setLoading(false);
    };

    useEffect(() => {
        fetchData();
    }, [fincaId]);

    const toggleAnimal = (id: string) => {
        setAnimalesSeleccionados(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const seleccionarTodos = () => {
        setAnimalesSeleccionados(new Set(animales.map(a => a.id)));
    };

    const handleOpenModal = () => {
        setAnimalesSeleccionados(new Set());
        setNombrePotrerada('');
        setPotreroSeleccionado('');
        setModoDestino(canCreateLote ? 'nuevo' : 'existente');
        setPotreradaExistenteId('');
        setMsjError('');
        setShowModal(true);
    };

    const handlePasarACeba = async () => {
        if (!fincaId || animalesSeleccionados.size === 0) {
            setMsjError('Seleccione al menos un animal.');
            return;
        }

        if (modoDestino === 'nuevo') {
            if (!canCreateLote) {
                setMsjError('Solo los administradores pueden crear lotes nuevos. Selecciona una potrerada existente.');
                return;
            }
            if (!nombrePotrerada.trim() || !potreroSeleccionado) {
                setMsjError('Complete todos los campos para la nueva potrerada.');
                return;
            }
        } else {
            if (!potreradaExistenteId) {
                setMsjError('Seleccione una potrerada existente.');
                return;
            }
        }

        setCreando(true);
        setMsjError('');

        try {
            let targetPotreradaId = '';
            let targetPotreroId = '';
            let nombreResult = '';

            if (modoDestino === 'nuevo') {
                // 1. Crear la nueva potrerada en etapa ceba
                const { data: nuevaPotrerada, error: errPot } = await supabase
                    .from('potreradas')
                    .insert({ id_finca: fincaId, nombre: nombrePotrerada.trim(), etapa: 'ceba' })
                    .select()
                    .single();

                if (errPot) throw new Error('Error al crear potrerada: ' + errPot.message);
                
                targetPotreradaId = nuevaPotrerada.id;
                targetPotreroId = potreroSeleccionado;
                nombreResult = nombrePotrerada.trim();

                // 3. Registrar un único movimiento de potrero para la nueva potrerada
                const hoy = getLocalIsoDate();
                const { error: errMov } = await supabase.from('movimientos_potreros').insert({
                    id_finca: fincaId,
                    id_potrerada: targetPotreradaId,
                    id_potrero: targetPotreroId,
                    fecha_entrada: hoy
                });
                if (errMov) throw new Error('Error al registrar movimiento: ' + errMov.message);
            } else {
                targetPotreradaId = potreradaExistenteId;
                const pceba = potreradasCeba.find(p => p.id === targetPotreradaId);
                targetPotreroId = pceba?.id_potrero || ''; 
                nombreResult = pceba?.nombre || 'Potrerada Existente';
            }

            const ids = Array.from(animalesSeleccionados);

            // 2. Actualizar los animales: cambiar etapa a ceba, asignar potrerada, potrero (si existe) y ancla de ceba consistente con su último peso
            const hoyCeba = getLocalIsoDate();
            const updateResults = await Promise.all(
                ids.map(id => {
                    const anim = animales.find(a => a.id === id);
                    const cebaPatch = resolverDatosIngresoCeba({
                        etapaActual: anim?.etapa || 'levante',
                        etapaDestino: 'ceba',
                        fechaIngreso: anim?.fecha_ingreso,
                        pesoIngreso: anim?.peso_ingreso ?? anim?.peso_compra,
                        fechaUltimoPesaje: anim?.fecha_ultimo_peso,
                        pesoActual: anim?.ultimo_peso,
                        fechaTransicion: hoyCeba,
                    });
                    const updatePayload: any = {
                        etapa: 'ceba',
                        id_potrerada: targetPotreradaId,
                        ok_ceba: false,
                        ...cebaPatch,
                    };
                    if (targetPotreroId) {
                        updatePayload.id_potrero_actual = targetPotreroId;
                    }
                    return supabase
                        .from('animales')
                        .update(updatePayload)
                        .eq('id', id);
                })
            );
            const failedUpdate = updateResults.find(r => r.error);
            if (failedUpdate?.error) throw new Error('Error al actualizar animales: ' + failedUpdate.error.message);

            setShowModal(false);
            setMsjExito(`¡${ids.length} animales asignados exitosamente a "${nombreResult}" en etapa Ceba!`);
            await fetchData();
        } catch (err: any) {
            setMsjError(err.message);
        } finally {
            setCreando(false);
        }
    };

    const handleDevolverALevante = async () => {
        if (!fincaId) return;
        const confirmed = await confirmAction(
            `¿Seguro que deseas eliminar la marca de ${animales.length} animales y devolverlos a la lista de levante?`,
            { title: 'Devolver a Levante', confirmLabel: 'Sí, devolver', destructive: true }
        );
        if (!confirmed) return;

        setLoading(true);
        try {
            const ids = animales.map(a => a.id);
            const { error } = await supabase
                .from('animales')
                .update({ ok_ceba: false })
                .in('id', ids);
            if (error) throw error;
            await fetchData();
            setMsjExito('Animales devueltos a levante correctamente.');
            toast('Animales devueltos a levante correctamente.', 'success');
        } catch (err: any) {
            setMsjError('Error devolviendo a levante: ' + err.message);
            toast('Error devolviendo a levante: ' + err.message, 'error');
            setLoading(false);
        }
    };

    if (loading) {
        return (
            <div className="page-container" style={{ textAlign: 'center', paddingTop: '80px' }}>
                <div style={{ color: 'var(--primary)' }}>Cargando animales disponibles...</div>
            </div>
        );
    }

    return (
        <div className="page-container mercado-page">
            <div className="mercado-header">
                <div>
                    <h1 className="title" style={{ margin: 0 }}>Mercado de Ceba</h1>
                    <p style={{ color: 'var(--text-muted)', marginTop: '4px' }}>
                        Animales con peso ≥ umbral de entrada a ceba.
                    </p>
                </div>
                {(role === 'administrador' || role === 'vaquero') && animales.length > 0 && (
                    <button
                        type="button"
                        onClick={handleOpenModal}
                        className="mercado-primary-btn"
                    >
                        <ArrowRight size={20} aria-hidden="true" /> Pasar a Ceba
                    </button>
                )}
            </div>

            {msjExito && (
                <div role="status" style={{ backgroundColor: 'var(--success-soft-bg)', border: '1px solid var(--success-soft-border)', color: 'var(--success)', padding: '16px', borderRadius: '8px', marginBottom: '24px', fontWeight: 'bold' }}>
                    {msjExito}
                </div>
            )}

            {animales.length === 0 ? (
                <div className="card" style={{ textAlign: 'center', padding: '60px', color: 'var(--text-muted)' }}>
                    <CheckCircle2 size={48} style={{ margin: '0 auto 16px', opacity: 0.3 }} />
                    <p>No hay animales con marca de ceba activa en este momento.</p>
                    <p style={{ fontSize: '0.85rem', marginTop: '8px' }}>Se actualizará automáticamente durante los pesajes del día.</p>
                </div>
            ) : (
                <>
                    {/* Tabla de animales */}
                    <div className="card" style={{ padding: '0', overflow: 'hidden', marginBottom: '24px' }}>
                        <div tabIndex={0} role="region" aria-label="Animales listos para ceba" className="mercado-table-wrapper">
                            <table className="mercado-table">
                                <thead>
                                    <tr style={{ background: 'var(--surface-subtle)', borderBottom: '1px solid var(--border-subtle)' }}>
                                        <th scope="col" onClick={() => handleSort('chapeta')} style={{ padding: '16px', textAlign: 'left', color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', cursor: 'pointer' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                Chapeta <ArrowUpDown size={12} opacity={sortBy === 'chapeta' ? 1 : 0.4} />
                                            </div>
                                        </th>
                                        <th scope="col" onClick={() => handleSort('propietario')} style={{ padding: '16px', textAlign: 'left', color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', cursor: 'pointer' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                Propietario <ArrowUpDown size={12} opacity={sortBy === 'propietario' ? 1 : 0.4} />
                                            </div>
                                        </th>
                                        <th scope="col" onClick={() => handleSort('potrero')} style={{ padding: '16px', textAlign: 'left', color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', cursor: 'pointer' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                Potrero <ArrowUpDown size={12} opacity={sortBy === 'potrero' ? 1 : 0.4} />
                                            </div>
                                        </th>
                                        <th scope="col" onClick={() => handleSort('ultimo_peso')} style={{ padding: '16px', textAlign: 'right', color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', cursor: 'pointer' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'flex-end' }}>
                                                Peso Actual <ArrowUpDown size={12} opacity={sortBy === 'ultimo_peso' ? 1 : 0.4} />
                                            </div>
                                        </th>
                                        <th scope="col" onClick={() => handleSort('fecha_pesaje')} style={{ padding: '16px', textAlign: 'right', color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', cursor: 'pointer' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'flex-end' }}>
                                                Fecha Pesaje <ArrowUpDown size={12} opacity={sortBy === 'fecha_pesaje' ? 1 : 0.4} />
                                            </div>
                                        </th>
                                        <th scope="col" onClick={() => handleSort('diasUltimoPesaje')} style={{ padding: '16px', textAlign: 'right', color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', cursor: 'pointer' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'flex-end' }}>
                                                Días sin pesar <ArrowUpDown size={12} opacity={sortBy === 'diasUltimoPesaje' ? 1 : 0.4} />
                                            </div>
                                        </th>
                                        <th scope="col" style={{ padding: '16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase' }}>Estado</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sortedAnimals.map((a) => (
                                        <tr key={a.id}>
                                            <th scope="row" style={{ padding: '16px', fontWeight: 'bold', color: 'var(--primary-light)', textAlign: 'left' }}>
                                                #{a.numero_chapeta}
                                            </th>
                                            <td data-label="Propietario" style={{ padding: '16px', color: 'var(--text-muted)' }}>{a.nombre_propietario}</td>
                                            <td data-label="Potrero" style={{ padding: '16px', color: 'var(--text-muted)' }}>
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                    <MapPin size={14} style={{ opacity: 0.6 }} aria-hidden="true" /> {a.nombre_potrero}
                                                </span>
                                            </td>
                                            <td data-label="Peso actual" style={{ padding: '16px', textAlign: 'right', fontWeight: 'bold' }}>{a.ultimo_peso} kg</td>
                                            <td data-label="Fecha pesaje" style={{ padding: '16px', textAlign: 'right', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                                                {formatLocalDate(a.fecha_ultimo_peso)}
                                            </td>
                                            <td data-label="Días sin pesar" style={{ padding: '16px', textAlign: 'right', color: a.diasUltimoPesaje > 30 ? 'var(--warning)' : 'var(--text-muted)' }}>
                                                {a.diasUltimoPesaje}d
                                            </td>
                                            <td data-label="Estado" style={{ padding: '16px', textAlign: 'center' }}>
                                                <span style={{ background: 'var(--success-soft-bg)', color: 'var(--success)', border: '1px solid var(--success-soft-border)', padding: '4px 12px', borderRadius: '20px', fontSize: '0.8rem', fontWeight: 'bold' }}>
                                                    ✓ Listo Ceba
                                                </span>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* Botón devolver a levante */}
                    {(role === 'administrador' || role === 'vaquero') && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <button
                                type="button"
                                onClick={handleDevolverALevante}
                                className="mercado-danger-btn"
                            >
                                <RotateCcw size={18} aria-hidden="true" /> Devolver a Levante
                            </button>
                        </div>
                    )}
                </>
            )}

            {/* Modal Pasar a Ceba */}
            <dialog
                {...modalDialogProps}
                className="mercado-dialog"
                aria-labelledby="mercado-ceba-title"
            >
                {showModal && (
                    <div className="card mercado-dialog-card">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', gap: '12px' }}>
                            <h2 id="mercado-ceba-title" style={{ margin: 0, color: 'var(--primary-light)' }}>
                                {canCreateLote ? 'Crear Potrerada de Ceba' : 'Pasar Animales a Ceba'}
                            </h2>
                            <button type="button" aria-label="Cerrar" onClick={() => setShowModal(false)} className="mercado-close-btn">
                                <X size={20} aria-hidden="true" />
                            </button>
                        </div>

                        {msjError && (
                            <div role="alert" style={{ backgroundColor: 'var(--error-soft-bg)', border: '1px solid var(--error-soft-border)', color: 'var(--error)', padding: '12px 16px', borderRadius: '8px', marginBottom: '20px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.9rem' }}>
                                <AlertTriangle size={16} aria-hidden="true" /> {msjError}
                            </div>
                        )}

                        {canCreateLote && (
                            <div style={{ display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    aria-pressed={modoDestino === 'nuevo'}
                                    onClick={() => setModoDestino('nuevo')}
                                    style={{ flex: '1 1 160px', padding: '10px', minHeight: '46px', background: modoDestino === 'nuevo' ? 'var(--success-soft-bg)' : 'transparent', border: modoDestino === 'nuevo' ? '1px solid var(--success)' : '1px solid var(--border-strong)', color: modoDestino === 'nuevo' ? 'var(--success)' : 'var(--text-muted)' }}
                                >
                                    Crear Nueva Potrerada
                                </button>
                                <button
                                    type="button"
                                    aria-pressed={modoDestino === 'existente'}
                                    onClick={() => setModoDestino('existente')}
                                    style={{ flex: '1 1 160px', padding: '10px', minHeight: '46px', background: modoDestino === 'existente' ? 'var(--success-soft-bg)' : 'transparent', border: modoDestino === 'existente' ? '1px solid var(--success)' : '1px solid var(--border-strong)', color: modoDestino === 'existente' ? 'var(--success)' : 'var(--text-muted)' }}
                                >
                                    Añadir a Existente
                                </button>
                            </div>
                        )}

                        {canCreateLote && modoDestino === 'nuevo' ? (
                            <>
                                <div style={{ marginBottom: '20px' }}>
                                    <label htmlFor="mercado-nueva-potrerada">Nombre de la nueva Potrerada</label>
                                    <input
                                        id="mercado-nueva-potrerada"
                                        type="text"
                                        value={nombrePotrerada}
                                        onChange={e => setNombrePotrerada(e.target.value)}
                                        placeholder="Ej: Lote Ceba - Marzo 2025"
                                        autoFocus={!isMobile}
                                    />
                                </div>

                                <div style={{ marginBottom: '20px' }}>
                                    <label htmlFor="mercado-potrero-destino">Potrero de destino</label>
                                    <select
                                        id="mercado-potrero-destino"
                                        value={potreroSeleccionado}
                                        onChange={e => setPotreroSeleccionado(e.target.value)}
                                    >
                                        <option value="">-- Seleccionar potrero --</option>
                                        {potreros.map(p => (
                                            <option key={p.id} value={p.id}>{p.nombre}</option>
                                        ))}
                                    </select>
                                </div>
                            </>
                        ) : (
                            <div style={{ marginBottom: '20px' }}>
                                <label htmlFor="mercado-potrerada-existente">Seleccionar Potrerada de Ceba</label>
                                {potreradasCeba.length === 0 ? (
                                    <div style={{ color: 'var(--warning)', fontSize: '0.9rem', padding: '12px', background: 'var(--warning-soft-bg)', border: '1px solid var(--warning-soft-border)', borderRadius: '6px' }}>
                                        {canCreateLote
                                            ? 'No hay potreradas de Ceba creadas actualmente. Crea una nueva potrerada.'
                                            : 'No hay potreradas de Ceba creadas actualmente. Solicita al administrador crear una potrerada de ceba.'}
                                    </div>
                                ) : (
                                    <select
                                        id="mercado-potrerada-existente"
                                        value={potreradaExistenteId}
                                        onChange={e => setPotreradaExistenteId(e.target.value)}
                                    >
                                        <option value="">-- Seleccionar potrerada --</option>
                                        {potreradasCeba.map(p => {
                                            const potreroActual = potreros.find(pot => pot.id === p.id_potrero)?.nombre || 'Sin potrero asignado';
                                            return (
                                                <option key={p.id} value={p.id}>{p.nombre} (En: {potreroActual})</option>
                                            );
                                        })}
                                    </select>
                                )}
                            </div>
                        )}

                        <div style={{ marginBottom: '24px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                                <label style={{ margin: 0 }}>Seleccionar Animales ({animalesSeleccionados.size}/{animales.length})</label>
                                <button
                                    type="button"
                                    onClick={seleccionarTodos}
                                    style={{ background: 'var(--success-soft-bg)', border: '1px solid var(--success-soft-border)', color: 'var(--success)', padding: '8px 14px', minHeight: '40px', borderRadius: '8px', fontSize: '0.82rem', cursor: 'pointer', width: 'auto' }}
                                >
                                    Todos
                                </button>
                            </div>
                            <div style={{ maxHeight: '240px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', paddingRight: '4px' }}>
                                {animales.map(a => (
                                    <label
                                        key={a.id}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '12px',
                                            minHeight: '48px',
                                            padding: '12px 14px',
                                            background: animalesSeleccionados.has(a.id) ? 'var(--success-soft-bg)' : 'var(--surface-subtle)',
                                            border: animalesSeleccionados.has(a.id) ? '1px solid var(--success-soft-border)' : '1px solid var(--border-subtle)',
                                            borderRadius: '8px',
                                            cursor: 'pointer',
                                            transition: 'all 0.15s'
                                        }}
                                    >
                                        <input
                                            type="checkbox"
                                            checked={animalesSeleccionados.has(a.id)}
                                            onChange={() => toggleAnimal(a.id)}
                                            style={{ width: '20px', height: '20px', accentColor: 'var(--primary)', cursor: 'pointer', margin: 0, flex: 'none' }}
                                        />
                                        <span style={{ fontWeight: 'bold', color: 'var(--primary-light)' }}>#{a.numero_chapeta}</span>
                                        <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem', flex: 1 }}>{a.nombre_propietario}</span>
                                        <span style={{ color: 'var(--text-main)', fontWeight: 'bold', fontSize: '0.9rem' }}>{a.ultimo_peso} kg</span>
                                    </label>
                                ))}
                            </div>
                        </div>

                        <div className="mercado-dialog-actions">
                            <button
                                type="button"
                                onClick={() => setShowModal(false)}
                                style={{ flex: 1, minHeight: '48px', background: 'var(--surface-subtle)', border: '1px solid var(--border-strong)', color: 'var(--text-main)' }}
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                onClick={handlePasarACeba}
                                disabled={creando || animalesSeleccionados.size === 0 || (modoDestino === 'nuevo' ? (!nombrePotrerada.trim() || !potreroSeleccionado) : !potreradaExistenteId)}
                                style={{ flex: 1, minHeight: '48px', backgroundColor: 'var(--primary)', border: '1px solid var(--primary)', color: 'var(--on-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
                            >
                                {creando ? (modoDestino === 'nuevo' ? 'Creando...' : 'Guardando...') : <><ArrowRight size={18} aria-hidden="true" /> Confirmar Pase a Ceba</>}
                            </button>
                        </div>
                    </div>
                )}
            </dialog>
        </div>
    );
}
