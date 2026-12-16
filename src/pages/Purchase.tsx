import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { useConnection } from '../contexts/ConnectionContext';
import { useFeedback } from '../contexts/UiFeedbackContext';
import { useIsMobile } from '../hooks/useIsMobile';
import { useActiveHerdDictionary } from '../hooks/useActiveHerdDictionary';
import { readTradeDraft, clearTradeDraft, useTradeDraftSync } from '../hooks/useTradeDraft';
import { type CompraOfflineQueueItem } from '../lib/db';
import { listarComprasOffline, guardarCompraOffline, limpiarComprasOffline } from '../lib/offlineService';
import ModalUpsell from '../components/ModalUpsell';
import { LicenseBlockedBanner } from '../components/LicenseBlockedBanner';
import TradeStickyBar from '../components/trade/TradeStickyBar';
import { getLicenseBlockState } from '../utils/licenseUtils';
import {
    ShoppingCart,
    Plus,
    Trash2,
    Calendar,
    Wifi,
    WifiOff,
    UploadCloud,
    Info,
    X,
    Calculator,
    ChevronDown,
    ChevronUp,
    Sparkles,
    RotateCcw,
    CheckCircle2,
    UserPlus,
} from 'lucide-react';
import PurchaseReport from '../components/PurchaseReport';
import PurchaseReportSimple from '../components/PurchaseReportSimple';
import { getLocalIsoDate, MIN_GANADO_DATE, getGanadoDateError } from '../utils/dateUtils';
import { sanitizeDecimalInput, parseDecimalInput } from '../utils/decimalInput';
import { getActivePotrerosMapForPotreradas } from '../utils/potreroHelpers';
import { useModalDialog } from '../hooks/useModalDialog';
import './TradeOperations.css';

interface AnimalCompra {
    numero_chapeta: string;
    peso_ingreso: string;
    peso_compra?: string;
    propietario: string;
    caracteristica?: string;
    id_potrerada?: string;
    sexo?: string;
    tipo_macho?: 'novillo' | 'toro';
    etapa?: string;
}

interface PurchaseDraft {
    fechaIngreso: string;
    selectedProveedor: string;
    selectedPropietario: string;
    selectedPotrerada: string;
    observaciones: string;
    incluirPesoCompra: boolean;
    pesoCompraTotal: string;
    incluirCaracteristica?: boolean;
    animales: AnimalCompra[];
}

function getErrorMessage(err: unknown, fallback = 'Ocurrió un error inesperado.'): string {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === 'object' && err !== null && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
        return (err as { message: string }).message;
    }
    return fallback;
}

function suggestNextTag(tag: string): string {
    const trimmed = tag.trim();
    const match = trimmed.match(/^(.*?)(\d+)(\D*)$/);
    if (!match) return '';
    const [, prefix, digits, suffix] = match;
    const nextNum = String(parseInt(digits, 10) + 1).padStart(digits.length, '0');
    return `${prefix}${nextNum}${suffix}`;
}

export default function Purchase() {
    const { fincaId, role, isSuperAdmin, userFincas, licenciaInfo, refreshLicencia } = useAuth();
    const canCreateLote = role === 'administrador' || isSuperAdmin;
    const { modoCampo, toggleModoCampo, isOnline, syncing, sincronizarTodo } = useConnection();
    const { confirmAction, promptInput, toast } = useFeedback();
    const isMobile = useIsMobile();
    const { isBloqueado } = getLicenseBlockState(licenciaInfo, true);
    const { activeAnimals, existingTags, lastTags, refreshHerd, addTagsOptimistic } = useActiveHerdDictionary(fincaId, isOnline, modoCampo);

    const draftKey = fincaId ? `agrogestion_draft_compra_${fincaId}` : null;

    const [showUpsellModal, setShowUpsellModal] = useState(false);
    const [cantidad, setCantidad] = useState('1');
    const [fechaIngreso, setFechaIngreso] = useState(getLocalIsoDate());
    const [animales, setAnimales] = useState<AnimalCompra[]>([]);
    const [propietarios, setPropietarios] = useState<{ id: string; nombre: string }[]>([]);
    const [proveedores, setProveedores] = useState<{ id: string; nombre: string }[]>([]);
    const [selectedProveedor, setSelectedProveedor] = useState('');
    const [selectedPropietario, setSelectedPropietario] = useState('');
    const [observaciones, setObservaciones] = useState('');
    const [incluirPesoCompra, setIncluirPesoCompra] = useState(false);
    const [pesoCompraTotal, setPesoCompraTotal] = useState('');
    const [potreradas, setPotreradas] = useState<{ id: string; nombre: string }[]>([]);
    const [selectedPotrerada, setSelectedPotrerada] = useState('');
    const [draftRestoredBanner, setDraftRestoredBanner] = useState(false);

    // Control de secciones colapsables para fluidez en móvil
    const [configExpanded, setConfigExpanded] = useState(true);
    const [showBulkGenerator, setShowBulkGenerator] = useState(false);
    const [showNoteField, setShowNoteField] = useState(false);
    const [incluirCaracteristica, setIncluirCaracteristica] = useState(false);
    const [showQuickCaracteristica, setShowQuickCaracteristica] = useState(false);
    const [editingOwnerRow, setEditingOwnerRow] = useState<number | null>(null);

    // Captura rápida 1-a-1 (Modo Manga/Corral)
    const [quickTag, setQuickTag] = useState('');
    const [quickWeight, setQuickWeight] = useState('');
    const [quickOwner, setQuickOwner] = useState('');
    const [quickCaracteristica, setQuickCaracteristica] = useState('');
    const [quickCaptureError, setQuickCaptureError] = useState('');
    const quickTagRef = useRef<HTMLInputElement | null>(null);
    const quickWeightRef = useRef<HTMLInputElement | null>(null);

    const [loading, setLoading] = useState(false);
    const [msjExito, setMsjExito] = useState('');
    const [msjError, setMsjError] = useState('');

    // Offline / Sync State (Dexie scoped por id_finca)
    const [offlineQueue, setOfflineQueue] = useState<CompraOfflineQueueItem[]>([]);

    // Reporte
    const [showReport, setShowReport] = useState(false);
    const [reportData, setReportData] = useState<{ fechaIngreso: string; animales: AnimalCompra[]; pesoCompraTotal?: number } | null>(null);
    const [showLastTags, setShowLastTags] = useState(false);

    // Calculadora de Merma (Volátil — NO guarda en DB)
    const [showQuickModal, setShowQuickModal] = useState(false);
    const [quickProveedor, setQuickProveedor] = useState('');
    const [quickKgComprados, setQuickKgComprados] = useState('');
    const [quickAnimalCount, setQuickAnimalCount] = useState('1');
    const [quickWeights, setQuickWeights] = useState<string[]>(['']);
    const [quickError, setQuickError] = useState('');
    const [showQuickReport, setShowQuickReport] = useState(false);
    const [quickReportData, setQuickReportData] = useState<{
        proveedor: string;
        fecha: string;
        animales: { numero_chapeta: string; peso_ingreso: number }[];
        pesoCompraTotal: number;
    } | null>(null);

    const isMobileRef = useRef(isMobile);
    isMobileRef.current = isMobile;

    // Restaurar borrador al cargar finca
    useEffect(() => {
        if (!draftKey) return;
        const draft = readTradeDraft<PurchaseDraft>(draftKey);
        if (draft && (draft.animales?.length > 0 || draft.selectedProveedor)) {
            setFechaIngreso(draft.fechaIngreso || getLocalIsoDate());
            setSelectedProveedor(draft.selectedProveedor || '');
            setSelectedPropietario(draft.selectedPropietario || '');
            setSelectedPotrerada(draft.selectedPotrerada || '');
            setObservaciones(draft.observaciones || '');
            setIncluirPesoCompra(Boolean(draft.incluirPesoCompra));
            setPesoCompraTotal(draft.pesoCompraTotal || '');
            setIncluirCaracteristica(Boolean(draft.incluirCaracteristica));
            setAnimales(Array.isArray(draft.animales) ? draft.animales : []);
            setDraftRestoredBanner((draft.animales?.length || 0) > 0);
            if (draft.selectedProveedor && isMobileRef.current) {
                setConfigExpanded(false);
            }
        } else {
            setDraftRestoredBanner(false);
        }
    }, [draftKey]);

    const currentDraft = useMemo<PurchaseDraft>(() => ({
        fechaIngreso,
        selectedProveedor,
        selectedPropietario,
        selectedPotrerada,
        observaciones,
        incluirPesoCompra,
        pesoCompraTotal,
        incluirCaracteristica,
        animales,
    }), [fechaIngreso, selectedProveedor, selectedPropietario, selectedPotrerada, observaciones, incluirPesoCompra, pesoCompraTotal, incluirCaracteristica, animales]);

    const caracteristicaSuggestions = useMemo(() => {
        const base = ['Negro', 'Hosco', 'Blanco', 'Manchado', 'Rojo', 'Barcino', 'Mocho'];
        const set = new Set<string>(base);
        activeAnimals.forEach(a => {
            if (a.caracteristica?.trim()) set.add(a.caracteristica.trim());
        });
        animales.forEach(a => {
            if (a.caracteristica?.trim()) set.add(a.caracteristica.trim());
        });
        return Array.from(set);
    }, [activeAnimals, animales]);

    const shouldPersistDraft = useCallback(
        (d: PurchaseDraft) => d.animales.length > 0 || Boolean(d.selectedProveedor),
        []
    );
    useTradeDraftSync(draftKey, currentDraft, shouldPersistDraft);

    const loadOfflineQueue = useCallback(async () => {
        if (!fincaId) {
            setOfflineQueue([]);
            return;
        }
        const items = await listarComprasOffline(fincaId);
        setOfflineQueue(items);
    }, [fincaId]);

    useEffect(() => {
        void loadOfflineQueue();
        const handleQueueChange = () => { void loadOfflineQueue(); };
        window.addEventListener('offline-queue-changed', handleQueueChange);
        return () => window.removeEventListener('offline-queue-changed', handleQueueChange);
    }, [loadOfflineQueue]);

    const fetchCatalogs = useCallback(async () => {
        if (!fincaId) return;
        const [{ data: propData }, { data: provData }, { data: potData }] = await Promise.all([
            supabase.from('propietarios').select('id, nombre').eq('id_finca', fincaId).order('nombre'),
            supabase.from('proveedores').select('id, nombre').eq('id_finca', fincaId).order('nombre'),
            supabase.from('potreradas').select('id, nombre').eq('id_finca', fincaId).order('nombre'),
        ]);
        if (propData) setPropietarios(propData);
        if (provData) setProveedores(provData);
        if (potData) setPotreradas(potData);
    }, [fincaId]);

    useEffect(() => {
        if (!fincaId) return;
        void fetchCatalogs();

        const onSyncCompleted = () => {
            void loadOfflineQueue();
            void fetchCatalogs();
        };
        window.addEventListener('offline-sync-completed', onSyncCompleted);
        return () => window.removeEventListener('offline-sync-completed', onSyncCompleted);
    }, [fincaId, fetchCatalogs, loadOfflineQueue]);

    const handleQuickCreateCatalog = async (table: 'proveedores' | 'propietarios') => {
        if (!fincaId) return;
        const isProv = table === 'proveedores';
        const nombre = await promptInput('', {
            title: isProv ? 'Nuevo Proveedor' : 'Nuevo Propietario',
            label: isProv ? 'Nombre del proveedor / vendedor' : 'Nombre o marca del propietario',
            placeholder: isProv ? 'Ej: Subasta del Norte' : 'Ej: Agropecuaria El Roble',
            confirmLabel: 'Agregar',
            requiredMessage: 'Ingresa un nombre válido.',
        });
        if (!nombre) return;

        try {
            const { data, error } = await supabase
                .from(table)
                .insert({ id_finca: fincaId, nombre: nombre.trim() })
                .select('id, nombre')
                .single();

            if (error) throw error;
            const created = data || { id: crypto.randomUUID(), nombre: nombre.trim() };

            if (isProv) {
                setProveedores(prev => [...prev, created].sort((a, b) => a.nombre.localeCompare(b.nombre)));
                setSelectedProveedor(created.nombre);
                if (isMobile) setConfigExpanded(false);
            } else {
                setPropietarios(prev => [...prev, created].sort((a, b) => a.nombre.localeCompare(b.nombre)));
                setSelectedPropietario(created.nombre);
                if (animales.length > 0) {
                    setAnimales(prev => prev.map(a => (!a.propietario ? { ...a, propietario: created.nombre } : a)));
                }
            }
            toast(`${isProv ? 'Proveedor' : 'Propietario'} "${created.nombre}" agregado.`, 'success');
        } catch (err: unknown) {
            toast(`No se pudo crear: ${getErrorMessage(err)}`, 'error');
        }
    };

    // Sugerencia de siguiente chapeta consecutiva para acelerar en corral
    const nextTagSuggestion = useMemo(() => {
        if (animales.length > 0) {
            const candidate = suggestNextTag(animales[0].numero_chapeta);
            if (candidate && !existingTags.has(candidate.toUpperCase()) && !animales.some(a => a.numero_chapeta.trim().toUpperCase() === candidate.toUpperCase())) {
                return candidate;
            }
        }
        const ownerRef = (selectedPropietario || quickOwner).trim();
        const ownerMatch = ownerRef
            ? lastTags.find(lt => lt.owner.toLowerCase() === ownerRef.toLowerCase())
            : lastTags[0];
        if (ownerMatch && ownerMatch.tag !== 'N/A') {
            const candidate = suggestNextTag(ownerMatch.tag);
            if (candidate && !existingTags.has(candidate.toUpperCase()) && !animales.some(a => a.numero_chapeta.trim().toUpperCase() === candidate.toUpperCase())) {
                return candidate;
            }
        }
        return '';
    }, [animales, existingTags, lastTags, selectedPropietario, quickOwner]);

    const normalizedQuickTag = quickTag.trim().toUpperCase();
    const quickTagDupList = normalizedQuickTag !== '' && animales.some(a => a.numero_chapeta.trim().toUpperCase() === normalizedQuickTag);
    const quickTagDupDb = normalizedQuickTag !== '' && existingTags.has(normalizedQuickTag);

    const handleQuickAddAnimal = (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        setQuickCaptureError('');
        setMsjError('');

        if (!normalizedQuickTag) {
            setQuickCaptureError('Ingresa el número de chapeta.');
            quickTagRef.current?.focus();
            return;
        }
        if (quickTagDupList) {
            setQuickCaptureError(`La chapeta #${normalizedQuickTag} ya está en la lista.`);
            quickTagRef.current?.focus();
            return;
        }
        if (quickTagDupDb) {
            setQuickCaptureError(`La chapeta #${normalizedQuickTag} ya existe en la finca.`);
            quickTagRef.current?.focus();
            return;
        }

        const pesoNum = parseDecimalInput(quickWeight);
        if (!quickWeight || isNaN(pesoNum) || pesoNum <= 0) {
            setQuickCaptureError('Ingresa un peso válido mayor a 0.');
            quickWeightRef.current?.focus();
            return;
        }

        const ownerToUse = (selectedPropietario || quickOwner).trim();
        if (!ownerToUse) {
            setQuickCaptureError('Selecciona un propietario para este animal.');
            return;
        }

        const nuevo: AnimalCompra = {
            numero_chapeta: normalizedQuickTag,
            peso_ingreso: quickWeight,
            propietario: ownerToUse,
            ...(quickCaracteristica.trim() ? { caracteristica: quickCaracteristica.trim() } : {}),
        };

        // Insertar al inicio para tener el último animal capturado siempre a la vista
        setAnimales(prev => [nuevo, ...prev]);
        setQuickTag('');
        setQuickWeight('');
        setQuickCaracteristica('');
        setQuickCaptureError('');
        setMsjExito('');
        if (isMobile && selectedProveedor) {
            setConfigExpanded(false);
        }
        setTimeout(() => quickTagRef.current?.focus(), 20);
    };

    const generarFilas = (e: React.FormEvent) => {
        e.preventDefault();
        const dateError = getGanadoDateError(fechaIngreso, 'La fecha de entrada');
        if (dateError) {
            setMsjError(dateError);
            return;
        }
        const num = parseInt(cantidad, 10);
        if (isNaN(num) || num <= 0) return;

        const nuevasFilas: AnimalCompra[] = Array.from({ length: num }, () => ({
            numero_chapeta: '',
            peso_ingreso: '',
            propietario: selectedPropietario,
        }));
        setAnimales(nuevasFilas);
        setMsjExito('');
        setMsjError('');
        setShowBulkGenerator(false);
    };

    const addEmptyRow = () => {
        setAnimales(prev => [
            ...prev,
            { numero_chapeta: '', peso_ingreso: '', propietario: selectedPropietario },
        ]);
    };

    const updateAnimal = (index: number, field: keyof AnimalCompra, value: string) => {
        setAnimales(prev => {
            const next = [...prev];
            next[index] = { ...next[index], [field]: value };
            return next;
        });
    };

    const removeFila = (index: number) => {
        setAnimales(prev => prev.filter((_, i) => i !== index));
        if (editingOwnerRow === index) setEditingOwnerRow(null);
    };

    const [showConfirm, setShowConfirm] = useState(false);
    const confirmDialogProps = useModalDialog(showConfirm, () => setShowConfirm(false), true);
    const quickDialogProps = useModalDialog(showQuickModal, () => setShowQuickModal(false), true);

    const handleIngresarCompra = async () => {
        if (!fincaId || animales.length === 0) return;

        if (isBloqueado || (licenciaInfo && (licenciaInfo.totalAnimalesOrganizacion + animales.length) > licenciaInfo.limiteAnimales)) {
            setShowUpsellModal(true);
            return;
        }

        setLoading(true);
        setMsjError('');

        const effectiveOnline = isOnline && !modoCampo;

        try {
            const dateError = getGanadoDateError(fechaIngreso, 'La fecha de entrada');
            if (dateError) throw new Error(dateError);
            if (!selectedProveedor) {
                setConfigExpanded(true);
                throw new Error('Debe seleccionar un Vendedor/Proveedor para la compra.');
            }
            if (!canCreateLote && !selectedPotrerada) {
                setConfigExpanded(true);
                throw new Error('Debes seleccionar un lote existente para la compra (solo el administrador puede crear lotes nuevos).');
            }

            const chapetas = animales.map(a => a.numero_chapeta.trim().toUpperCase());
            if (chapetas.some(c => !c)) throw new Error('Todas las chapetas son obligatorias.');

            if (new Set(chapetas).size !== chapetas.length) {
                const duplicados = chapetas.filter((item, index) => chapetas.indexOf(item) !== index);
                throw new Error(`Hay chapetas repetidas en la lista actual: ${Array.from(new Set(duplicados)).join(', ')}`);
            }

            animales.forEach(a => {
                const peso = parseDecimalInput(a.peso_ingreso);
                if (isNaN(peso) || peso <= 0) throw new Error(`Peso inválido para ${a.numero_chapeta}`);
                if (!a.propietario) throw new Error(`Falta propietario para ${a.numero_chapeta}`);
            });

            if (incluirPesoCompra) {
                const pcTotal = parseDecimalInput(pesoCompraTotal);
                if (isNaN(pcTotal) || pcTotal <= 0) {
                    setConfigExpanded(true);
                    throw new Error('Ingresa el peso total de compra en báscula de salida (mayor a 0).');
                }
            }

            if (effectiveOnline) {
                const { data: existentes, error: checkError } = await supabase
                    .from('animales')
                    .select('numero_chapeta')
                    .eq('id_finca', fincaId)
                    .in('numero_chapeta', chapetas)
                    .or('is_deleted.is.null,is_deleted.eq.false');

                if (checkError) throw checkError;

                if (existentes && existentes.length > 0) {
                    const caps = existentes.map(e => e.numero_chapeta).join(', ');
                    throw new Error(`Las siguientes chapetas ya están registradas en esta finca: ${caps}`);
                }
            } else {
                const dupLocal = chapetas.filter(c => existingTags.has(c));
                if (dupLocal.length > 0) {
                    throw new Error(`Chapetas ya existentes en esta finca o pendientes en cola local: ${Array.from(new Set(dupLocal)).join(', ')}`);
                }
            }

            setShowConfirm(true);
        } catch (err: unknown) {
            setMsjError(getErrorMessage(err));
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } finally {
            setLoading(false);
        }
    };

    const confirmAndInsert = async () => {
        setLoading(true);
        setMsjError('');
        setMsjExito('');
        setShowConfirm(false);

        const effectiveOnline = isOnline && !modoCampo;

        try {
            if (!fincaId) throw new Error('No se pudo identificar la finca activa.');
            if (animales.length === 0) throw new Error('La lista de animales está vacía.');

            if (!effectiveOnline) {
                const cantidadLote = animales.length;
                const chapetasLote = animales.map(a => a.numero_chapeta);
                await guardarCompraOffline({
                    id_finca: fincaId,
                    fechaIngreso,
                    animales: [...animales],
                    selectedProveedor,
                    observaciones,
                    incluirPesoCompra,
                    pesoCompraTotal,
                    selectedPotrerada,
                    potreradaNombreRef: potreradas.find(p => p.id === selectedPotrerada)?.nombre,
                });

                addTagsOptimistic(chapetasLote);
                handleReset();
                setMsjExito(`📱 ¡Guardado localmente! Lote de ${cantidadLote} animales guardado en la cola offline.`);
                void refreshHerd();
                void loadOfflineQueue();
                setLoading(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
                return;
            }

            const uniquePropietarios = Array.from(new Set(animales.map(a => a.propietario.trim())));
            const potreradaIdPorPropietario = new Map();

            if (!selectedPotrerada) {
                if (!canCreateLote) {
                    throw new Error('Debes seleccionar un lote existente para la compra (solo el administrador puede crear lotes nuevos).');
                }
                const potreradasPayload = uniquePropietarios.map(prop => ({
                    id_finca: fincaId,
                    nombre: `Levante ${prop}`,
                    etapa: 'levante',
                }));

                const { data: potreradasCreadas, error: potError } = await supabase
                    .from('potreradas')
                    .upsert(potreradasPayload, { onConflict: 'id_finca,nombre' })
                    .select('id, nombre');

                if (potError) throw potError;

                if (potreradasCreadas) {
                    (potreradasCreadas as { id: string; nombre: string }[]).forEach(p => {
                        const propMatch = uniquePropietarios.find(prop => p.nombre === `Levante ${prop}`);
                        if (propMatch) {
                            potreradaIdPorPropietario.set(propMatch, p.id);
                        }
                    });
                }
            }

            const parsedPesoCompraTotal = parseDecimalInput(pesoCompraTotal);
            const pesoCompTotalNum = incluirPesoCompra && !isNaN(parsedPesoCompraTotal) ? parsedPesoCompraTotal : 0;
            const totalPesoIngresoLote = animales.reduce((acc, a) => acc + (parseDecimalInput(a.peso_ingreso) || 0), 0);
            const ratioPesoCompra =
                incluirPesoCompra && pesoCompTotalNum > 0 && totalPesoIngresoLote > 0
                    ? pesoCompTotalNum / totalPesoIngresoLote
                    : 1;

            const targetLotIds = selectedPotrerada
                ? [selectedPotrerada]
                : [...potreradaIdPorPropietario.values()];
            const activePotrerosMap = await getActivePotrerosMapForPotreradas(supabase, targetLotIds);

            const records = animales.map(a => {
                const propTrim = a.propietario.trim();
                const pesoIngresoNum = parseDecimalInput(a.peso_ingreso);
                const assignedLotId = selectedPotrerada ? selectedPotrerada : potreradaIdPorPropietario.get(propTrim) || null;
                return {
                    id_finca: fincaId,
                    numero_chapeta: a.numero_chapeta.trim().toUpperCase(),
                    nombre_propietario: propTrim,
                    id_potrerada: assignedLotId,
                    id_potrero_actual: assignedLotId ? activePotrerosMap.get(assignedLotId) ?? null : null,
                    peso_ingreso: Math.round(pesoIngresoNum),
                    peso_compra: incluirPesoCompra ? Math.round(pesoIngresoNum * ratioPesoCompra) : null,
                    fecha_ingreso: fechaIngreso,
                    proveedor_compra: selectedProveedor,
                    observaciones_compra: observaciones,
                    caracteristica: a.caracteristica?.trim() || null,
                    etapa: 'levante',
                    especie: 'bovino',
                    sexo: 'M',
                    estado: 'activo',
                };
            });

            const { error } = await supabase.from('animales').insert(records);
            if (error) throw error;

            addTagsOptimistic(records.map(r => r.numero_chapeta));
            setMsjExito(`¡Éxito! Se crearon ${records.length} animales correctamente.`);

            void refreshHerd();

            setReportData({
                fechaIngreso,
                animales: [...animales],
                pesoCompraTotal: incluirPesoCompra && pesoCompTotalNum > 0 ? pesoCompTotalNum : undefined,
            });
            setShowReport(true);
            if (refreshLicencia) await refreshLicencia();

            clearTradeDraft(draftKey);
            setDraftRestoredBanner(false);
            setAnimales([]);
            setCantidad('1');
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (err: unknown) {
            console.error('Error al registrar compra:', err);
            setMsjError(getErrorMessage(err, 'Ocurrió un error inesperado al guardar los datos.'));
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } finally {
            setLoading(false);
        }
    };

    const handleReset = () => {
        clearTradeDraft(draftKey);
        setDraftRestoredBanner(false);
        setAnimales([]);
        setCantidad('1');
        setMsjError('');
        setMsjExito('');
        setSelectedProveedor('');
        setSelectedPropietario('');
        setSelectedPotrerada('');
        setObservaciones('');
        setIncluirPesoCompra(false);
        setPesoCompraTotal('');
        setQuickTag('');
        setQuickWeight('');
        setQuickOwner('');
        setQuickCaracteristica('');
        setQuickCaptureError('');
        setShowNoteField(false);
        setShowQuickCaracteristica(false);
        setIncluirCaracteristica(false);
        setConfigExpanded(true);
    };

    const totalKgLote = useMemo(
        () => animales.reduce((acc, a) => acc + (parseDecimalInput(a.peso_ingreso) || 0), 0),
        [animales]
    );
    const avgKgLote = animales.length > 0 ? totalKgLote / animales.length : 0;
    const pesoCompraNum = incluirPesoCompra ? parseDecimalInput(pesoCompraTotal) || 0 : 0;
    const mermaLotePct =
        incluirPesoCompra && pesoCompraNum > 0 && totalKgLote > 0
            ? ((pesoCompraNum - totalKgLote) / pesoCompraNum) * 100
            : null;

    if (role === 'observador') {
        return <div className="page-container text-center">Acceso denegado.</div>;
    }

    const handleSyncOfflineQueue = async () => {
        if (!fincaId || offlineQueue.length === 0 || !isOnline || syncing) return;
        setMsjError('');
        setMsjExito('');
        const res = await sincronizarTodo(fincaId);
        await loadOfflineQueue();
        await refreshHerd();
        if (res.procesados > 0 && res.errores === 0) {
            setMsjExito('¡Sincronización completa! Lotes subidos correctamente.');
        } else if (res.errores > 0) {
            setMsjError('Algunos lotes tuvieron conflictos al sincronizar. Revisa el detalle en el resumen.');
        }
    };

    return (
        <div className={`page-container trade-page purchase-page${animales.length > 0 ? ' trade-page--with-sticky' : ''}`}>
            {/* Modal nativo de Confirmación */}
            <dialog
                {...confirmDialogProps}
                aria-labelledby="purchase-confirm-title"
                className="trade-dialog"
            >
                {showConfirm && (
                    <div className="trade-dialog-confirm-body">
                        <ShoppingCart size={40} color="var(--primary)" aria-hidden="true" style={{ marginBottom: '16px' }} />
                        <h2 id="purchase-confirm-title" style={{ marginBottom: '12px' }}>Validar Información</h2>
                        <p style={{ color: 'var(--text-muted)', marginBottom: '24px' }}>
                            ¿Estás seguro de ingresar estos <b>{animales.length} animales</b>? <br />
                            Proveedor: <b>{selectedProveedor}</b><br />
                            Fecha de entrada: <b>{fechaIngreso}</b> · Total: <b>{Math.round(totalKgLote).toLocaleString('es-CO')} kg</b>
                        </p>
                        <div className="trade-dialog-confirm-actions">
                            <button
                                type="button"
                                autoFocus
                                onClick={() => setShowConfirm(false)}
                                className="trade-dialog-cancel-btn"
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                onClick={confirmAndInsert}
                                style={{ backgroundColor: 'var(--primary)' }}
                            >
                                Sí, ingresar ahora
                            </button>
                        </div>
                    </div>
                )}
            </dialog>

            <div className="trade-header">
                <div className="trade-header-main">
                    <h1 className="title">
                        <ShoppingCart size={30} aria-hidden="true" /> Registrar Compra
                    </h1>
                    <p className="trade-subtitle">Ingreso rápido de animales al corral o por planilla.</p>
                </div>

                <div className="trade-header-actions">
                    <button
                        type="button"
                        onClick={toggleModoCampo}
                        title="Clic para cambiar entre Modo Campo (Offline) y En Línea"
                        className="trade-status-pill"
                        style={{
                            backgroundColor: modoCampo ? 'var(--secondary-soft-bg)' : isOnline ? 'var(--success-soft-bg)' : 'var(--warning-soft-bg)',
                            color: modoCampo ? 'var(--secondary)' : isOnline ? 'var(--success)' : 'var(--warning)',
                            border: modoCampo ? '1px solid var(--secondary-soft-border)' : '1px solid var(--border-subtle)',
                        }}
                    >
                        {modoCampo ? <>🚜 Modo Campo</> : isOnline ? <><Wifi size={14} aria-hidden="true" /> Online</> : <><WifiOff size={14} aria-hidden="true" /> Offline</>}
                    </button>

                    {offlineQueue.length > 0 && isOnline && (
                        <div className="trade-queue-actions">
                            <button
                                type="button"
                                onClick={handleSyncOfflineQueue}
                                disabled={syncing}
                                className="trade-sync-btn trade-sync-btn--primary"
                            >
                                <UploadCloud size={15} aria-hidden="true" /> {syncing ? 'Subiendo...' : `Subir (${offlineQueue.length})`}
                            </button>
                            <button
                                type="button"
                                onClick={async () => {
                                    const confirmed = await confirmAction('¿Estás seguro de limpiar la cola de pendientes? Esto borrará los lotes que no se han subido.', {
                                        title: 'Limpiar cola offline',
                                        confirmLabel: 'Sí, limpiar',
                                        destructive: true,
                                    });
                                    if (confirmed && fincaId) {
                                        await limpiarComprasOffline(fincaId);
                                        setOfflineQueue([]);
                                        void refreshHerd();
                                        setMsjExito('Cola de pendientes limpiada correctamente.');
                                    }
                                }}
                                className="trade-clear-queue-btn"
                                title="Limpiar todos los pendientes"
                                aria-label="Limpiar cola de compras pendientes"
                            >
                                <Trash2 size={18} aria-hidden="true" />
                            </button>
                        </div>
                    )}
                </div>
            </div>

            <LicenseBlockedBanner
                licenciaInfo={licenciaInfo}
                onUpgradeClick={() => setShowUpsellModal(true)}
                blockAtLimit
                overLimitTitle="Capacidad del Plan Superada:"
                expiredDetail="Para registrar nuevas compras e ingresar ganado al hato, renueva tu suscripción."
                overLimitDetail="Para registrar nuevas compras e ingresar ganado al hato, actualiza tu suscripción."
            />

            {/* MODAL NATIVO CALCULADORA DE MERMA (completamente volátil, no guarda en DB) */}
            <dialog
                {...quickDialogProps}
                aria-labelledby="purchase-quick-title"
                className="trade-dialog trade-dialog--wide trade-dialog--info"
            >
                {showQuickModal && (() => {
                    const totalRecibido = quickWeights.reduce((acc, w) => acc + (parseDecimalInput(w) || 0), 0);
                    const kgCompradosNum = parseDecimalInput(quickKgComprados) || 0;
                    const mermaPorc = kgCompradosNum > 0 && totalRecibido > 0 ? ((kgCompradosNum - totalRecibido) / kgCompradosNum) * 100 : 0;
                    const countNum = parseInt(quickAnimalCount, 10) || 1;

                    return (
                        <div className="trade-dialog-body">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', gap: '12px' }}>
                                <div>
                                    <h2 id="purchase-quick-title" style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: 0, fontSize: '1.2rem' }}>
                                        <Calculator size={22} color="var(--info)" aria-hidden="true" style={{ flexShrink: 0 }} /> Calculadora de Merma (Sin guardar)
                                    </h2>
                                    <p style={{ margin: '4px 0 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                                        Simula merma por transporte y genera un PDF rápido sin ingresar animales al inventario.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    aria-label="Cerrar calculadora de merma"
                                    onClick={() => setShowQuickModal(false)}
                                    className="trade-dialog-close-btn"
                                >
                                    <X size={24} aria-hidden="true" />
                                </button>
                            </div>

                            {quickError && (
                                <div role="alert" className="trade-feedback trade-feedback--error" style={{ marginBottom: '16px' }}>
                                    {quickError}
                                </div>
                            )}

                            <div className="purchase-quick-fields">
                                <div>
                                    <label htmlFor="quick-proveedor">Vendedor / Proveedor</label>
                                    <select
                                        id="quick-proveedor"
                                        autoFocus={!isMobile}
                                        value={quickProveedor}
                                        onChange={e => {
                                            setQuickProveedor(e.target.value);
                                            if (quickError) setQuickError('');
                                        }}
                                    >
                                        <option value="">Seleccionar...</option>
                                        {proveedores.map(p => <option key={p.id} value={p.nombre}>{p.nombre}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label htmlFor="quick-kg-comprados">Kg Comprados (Origen / Báscula Proveedor)</label>
                                    <input
                                        id="quick-kg-comprados"
                                        type="text"
                                        inputMode="decimal"
                                        value={quickKgComprados}
                                        onChange={e => {
                                            setQuickKgComprados(sanitizeDecimalInput(e.target.value));
                                            if (quickError) setQuickError('');
                                        }}
                                        placeholder="Ej. 6216"
                                    />
                                </div>
                                <div>
                                    <label htmlFor="quick-animal-count">Nro. de Animales</label>
                                    <input
                                        id="quick-animal-count"
                                        type="number"
                                        min="1"
                                        max="100"
                                        inputMode="numeric"
                                        value={quickAnimalCount}
                                        onChange={e => {
                                            const val = e.target.value;
                                            setQuickAnimalCount(val);
                                            const num = parseInt(val, 10) || 0;
                                            if (num > 0 && num <= 100) {
                                                setQuickWeights(prev => {
                                                    const next = [...prev];
                                                    if (num > next.length) for (let i = next.length; i < num; i++) next.push('');
                                                    else next.splice(num);
                                                    return next;
                                                });
                                            }
                                        }}
                                    />
                                </div>
                            </div>

                            <div className="purchase-merma-grid">
                                <div>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Kg Comprados</div>
                                    <div className="purchase-merma-value">{kgCompradosNum.toLocaleString()} <small style={{ fontSize: '0.85rem' }}>kg</small></div>
                                </div>
                                <div>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Kg Recibidos</div>
                                    <div className="purchase-merma-value">{totalRecibido.toLocaleString()} <small style={{ fontSize: '0.85rem' }}>kg</small></div>
                                </div>
                                <div>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>% Merma</div>
                                    <div className="purchase-merma-pct" style={{ color: mermaPorc > 0 ? 'var(--error)' : 'var(--success)' }}>
                                        {mermaPorc.toFixed(2)}%
                                    </div>
                                </div>
                                <div>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>Peso Promedio</div>
                                    <div className="purchase-merma-value">{(totalRecibido / countNum).toFixed(1)} <small style={{ fontSize: '0.85rem' }}>kg</small></div>
                                </div>
                            </div>

                            <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
                                <legend style={{ marginBottom: '10px', fontWeight: 'bold', padding: 0, fontSize: '0.9rem', color: 'var(--text-muted)' }}>Pesos Individuales — Báscula Finca (kg)</legend>
                                <div className="purchase-quick-weights">
                                    {quickWeights.map((w, i) => (
                                        <div key={i} style={{ position: 'relative' }}>
                                            <span aria-hidden="true" style={{ position: 'absolute', left: '8px', top: '50%', transform: 'translateY(-50%)', fontSize: '0.7rem', color: 'var(--text-muted)', pointerEvents: 'none' }}>{i + 1}</span>
                                            <input
                                                type="text"
                                                inputMode="decimal"
                                                aria-label={`Peso animal ${i + 1} en kilogramos`}
                                                value={w}
                                                onChange={e => {
                                                    const newW = [...quickWeights];
                                                    newW[i] = sanitizeDecimalInput(e.target.value);
                                                    setQuickWeights(newW);
                                                }}
                                                style={{ paddingLeft: '24px', textAlign: 'right', marginBottom: 0, fontSize: '1rem' }}
                                                placeholder="0,0"
                                            />
                                        </div>
                                    ))}
                                </div>
                            </fieldset>

                            <div className="purchase-quick-footer">
                                <button
                                    type="button"
                                    onClick={() => setShowQuickModal(false)}
                                    className="trade-dialog-cancel-btn"
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const kgCompradosParsed = parseDecimalInput(quickKgComprados);
                                        if (!quickProveedor || !quickKgComprados || isNaN(kgCompradosParsed) || kgCompradosParsed <= 0) {
                                            setQuickError('Selecciona el proveedor y los Kg comprados.');
                                            return;
                                        }
                                        const animalsForReport = quickWeights.map((w, idx) => ({ numero_chapeta: `A${idx + 1}`, peso_ingreso: parseDecimalInput(w) || 0 }));
                                        setQuickReportData({
                                            proveedor: quickProveedor,
                                            fecha: getLocalIsoDate(),
                                            animales: animalsForReport,
                                            pesoCompraTotal: kgCompradosParsed,
                                        });
                                        setShowQuickModal(false);
                                        setShowQuickReport(true);
                                    }}
                                    style={{ backgroundColor: 'var(--info)', color: 'var(--on-primary)' }}
                                >
                                    <CheckCircle2 size={18} aria-hidden="true" /> Generar Reporte de Merma
                                </button>
                            </div>
                        </div>
                    );
                })()}
            </dialog>

            {draftRestoredBanner && (
                <div className="trade-draft-banner" role="status">
                    <span>📋 Borrador recuperado automáticamente ({animales.length} animales).</span>
                    <button type="button" onClick={handleReset} className="trade-draft-discard-btn">
                        <RotateCcw size={14} aria-hidden="true" /> Descartar
                    </button>
                </div>
            )}

            {msjExito && <div role="status" aria-live="polite" className="trade-feedback trade-feedback--success">{msjExito}</div>}
            {msjError && <div role="alert" aria-live="assertive" className="trade-feedback trade-feedback--error">{msjError}</div>}

            {/* Barra de herramientas secundaria compacta */}
            <div className="purchase-tools-row">
                <button
                    type="button"
                    aria-expanded={showLastTags}
                    aria-controls="purchase-last-tags-panel"
                    onClick={() => setShowLastTags(!showLastTags)}
                    className={`purchase-last-tags-btn${showLastTags ? ' is-open' : ''}`}
                >
                    <Info size={16} aria-hidden="true" /> {showLastTags ? 'Ocultar chapetas' : 'Últimas chapetas'}
                </button>
                <button
                    type="button"
                    onClick={() => {
                        setQuickProveedor('');
                        setQuickKgComprados('');
                        setQuickAnimalCount('1');
                        setQuickWeights(['']);
                        setQuickError('');
                        setShowQuickModal(true);
                    }}
                    className="trade-quick-btn"
                >
                    <Calculator size={15} aria-hidden="true" /> Calculadora Merma
                </button>
                {animales.length > 0 && (
                    <button type="button" onClick={handleReset} className="trade-reset-compact-btn">
                        <Trash2 size={15} aria-hidden="true" /> Reiniciar lote
                    </button>
                )}
            </div>

            {showLastTags && (
                <div id="purchase-last-tags-panel" className="card" style={{ marginBottom: '20px', border: '1px solid var(--primary)', animation: 'fadeIn 0.25s ease' }}>
                    <h3 style={{ fontSize: '1rem', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px', marginTop: 0 }}>
                        <Info size={18} color="var(--primary)" aria-hidden="true" /> Últimas Chapetas Registradas
                    </h3>
                    <div className="purchase-last-tags-grid">
                        {lastTags.length > 0 ? lastTags.map((lt, idx) => (
                            <div key={idx} style={{ padding: '10px 12px', backgroundColor: 'var(--surface-subtle)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{lt.owner}</div>
                                <div style={{ fontSize: '1.15rem', fontWeight: 'bold', color: 'var(--primary)' }}>{lt.tag}</div>
                            </div>
                        )) : (
                            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', margin: 0 }}>No hay datos suficientes para calcular las últimas chapetas.</p>
                        )}
                    </div>
                </div>
            )}

            {/* Cabecera colapsable de datos generales de la compra */}
            {!configExpanded && selectedProveedor ? (
                <div className="card trade-summary-chip-card">
                    <div className="trade-summary-chip-info">
                        <span className="trade-summary-chip-title">{selectedProveedor}</span>
                        <span className="trade-summary-chip-meta">
                            {fechaIngreso}
                            {selectedPropietario ? ` · ${selectedPropietario}` : ' · Varios dueños'}
                            {selectedPotrerada ? ` · ${potreradas.find(p => p.id === selectedPotrerada)?.nombre || ''}` : ''}
                            {incluirPesoCompra && pesoCompraTotal ? ` · Compra: ${pesoCompraTotal} kg` : ''}
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setConfigExpanded(true)}
                        className="trade-summary-chip-edit"
                    >
                        Editar datos <ChevronDown size={16} aria-hidden="true" />
                    </button>
                </div>
            ) : (
                <div className="card trade-form-card">
                    <div className="trade-card-section-header">
                        <span className="trade-card-section-title">1. Datos de la Compra</span>
                        {selectedProveedor && (
                            <button
                                type="button"
                                onClick={() => setConfigExpanded(false)}
                                className="trade-collapse-btn"
                            >
                                Ocultar <ChevronUp size={16} aria-hidden="true" />
                            </button>
                        )}
                    </div>

                    <div className="trade-form">
                        <div className="trade-form-row">
                            <div className="trade-field">
                                <label htmlFor="purchase-fecha">Fecha de Entrada</label>
                                <div className="trade-date-wrap">
                                    <Calendar size={18} aria-hidden="true" className="trade-date-icon" />
                                    <input
                                        id="purchase-fecha"
                                        type="date"
                                        min={MIN_GANADO_DATE}
                                        value={fechaIngreso}
                                        onChange={e => setFechaIngreso(e.target.value)}
                                        className="trade-date-input"
                                        disabled={loading}
                                    />
                                </div>
                            </div>

                            <div className="trade-field--wide">
                                <div className="trade-label-row">
                                    <label htmlFor="purchase-proveedor">Vendedor / Proveedor</label>
                                    {isOnline && !modoCampo && (
                                        <button
                                            type="button"
                                            onClick={() => handleQuickCreateCatalog('proveedores')}
                                            className="trade-inline-create-btn"
                                        >
                                            <UserPlus size={13} aria-hidden="true" /> Nuevo
                                        </button>
                                    )}
                                </div>
                                <select
                                    id="purchase-proveedor"
                                    value={selectedProveedor}
                                    onChange={e => {
                                        const val = e.target.value;
                                        setSelectedProveedor(val);
                                        if (val && isMobile && selectedPropietario) {
                                            setConfigExpanded(false);
                                            setTimeout(() => quickTagRef.current?.focus(), 60);
                                        }
                                    }}
                                    disabled={loading}
                                    required
                                >
                                    <option value="">Seleccione un Proveedor...</option>
                                    {proveedores.map(p => (
                                        <option key={p.id} value={p.nombre}>{p.nombre}</option>
                                    ))}
                                </select>
                            </div>

                            <div className="trade-field--wide">
                                <div className="trade-label-row">
                                    <label htmlFor="purchase-propietario">Propietario (General)</label>
                                    {isOnline && !modoCampo && (
                                        <button
                                            type="button"
                                            onClick={() => handleQuickCreateCatalog('propietarios')}
                                            className="trade-inline-create-btn"
                                        >
                                            <UserPlus size={13} aria-hidden="true" /> Nuevo
                                        </button>
                                    )}
                                </div>
                                <select
                                    id="purchase-propietario"
                                    value={selectedPropietario}
                                    onChange={e => {
                                        const val = e.target.value;
                                        setSelectedPropietario(val);
                                        if (animales.length > 0 && val) {
                                            setAnimales(prev => prev.map(a => ({ ...a, propietario: val })));
                                        }
                                    }}
                                    disabled={loading}
                                >
                                    <option value="">Dueños compartidos / Varios...</option>
                                    {propietarios.map(p => (
                                        <option key={p.id} value={p.nombre}>{p.nombre}</option>
                                    ))}
                                </select>
                            </div>

                            <div className="trade-field--wide">
                                <label htmlFor="purchase-potrerada">Potrerada Destino</label>
                                <select
                                    id="purchase-potrerada"
                                    value={selectedPotrerada}
                                    onChange={e => setSelectedPotrerada(e.target.value)}
                                    disabled={loading}
                                >
                                    {canCreateLote ? (
                                        <option value="">Auto: "Levante [Propietario]"</option>
                                    ) : (
                                        <option value="">-- Seleccionar lote existente --</option>
                                    )}
                                    {potreradas.map(p => (
                                        <option key={p.id} value={p.id}>{p.nombre}</option>
                                    ))}
                                </select>
                                {!canCreateLote && potreradas.length === 0 && (
                                    <p style={{ margin: '6px 0 0', fontSize: '0.8rem', color: 'var(--warning)' }}>
                                        No hay lotes creados en esta finca. Solicita al administrador crear un lote primero.
                                    </p>
                                )}
                            </div>
                        </div>

                        {(!isMobile || showNoteField || observaciones) ? (
                            <div className="trade-form-row">
                                <div className="trade-field--full">
                                    <label htmlFor="purchase-observaciones">Observaciones de la Compra</label>
                                    <input
                                        id="purchase-observaciones"
                                        type="text"
                                        placeholder="Ej: Lote comprado en subasta, buena genética..."
                                        value={observaciones}
                                        onChange={e => setObservaciones(e.target.value)}
                                        disabled={loading}
                                    />
                                </div>
                            </div>
                        ) : (
                            <button
                                type="button"
                                onClick={() => setShowNoteField(true)}
                                className="trade-note-toggle-btn"
                            >
                                + Agregar nota (opcional)
                            </button>
                        )}

                        <div className="purchase-checkbox-box">
                            <label htmlFor="checkPesoCompra" className="purchase-checkbox-label">
                                <input
                                    type="checkbox"
                                    id="checkPesoCompra"
                                    checked={incluirPesoCompra}
                                    onChange={e => setIncluirPesoCompra(e.target.checked)}
                                    className="purchase-checkbox-input"
                                    disabled={loading}
                                />
                                <span>¿Incluir Peso de Compra del lote?</span>
                            </label>

                            {incluirPesoCompra && (
                                <div style={{ maxWidth: '300px' }}>
                                    <label htmlFor="purchase-peso-total">Peso Total de Compra (kg)</label>
                                    <input
                                        id="purchase-peso-total"
                                        type="text"
                                        inputMode="decimal"
                                        placeholder="Peso total pagado..."
                                        value={pesoCompraTotal}
                                        onChange={e => setPesoCompraTotal(sanitizeDecimalInput(e.target.value))}
                                        disabled={loading}
                                        style={{ marginBottom: 0 }}
                                    />
                                </div>
                            )}

                            <label htmlFor="checkCaracteristicaCompra" className="purchase-checkbox-label">
                                <input
                                    type="checkbox"
                                    id="checkCaracteristicaCompra"
                                    checked={incluirCaracteristica}
                                    onChange={e => setIncluirCaracteristica(e.target.checked)}
                                    className="purchase-checkbox-input"
                                    disabled={loading}
                                />
                                <span>¿Registrar Característica en la lista? (opcional)</span>
                            </label>
                        </div>
                    </div>
                </div>
            )}

            {/* Captura rápida 1-a-1 para corral (Manga / Báscula) */}
            <form onSubmit={handleQuickAddAnimal} className="trade-quick-capture" aria-label="Agregar animal rápido">
                <div className="trade-quick-capture__header">
                    <span className="trade-card-section-title">2. Captura (1 a 1)</span>
                    {nextTagSuggestion && !quickTag && (
                        <button
                            type="button"
                            onClick={() => {
                                setQuickTag(nextTagSuggestion);
                                setQuickCaptureError('');
                                quickWeightRef.current?.focus();
                            }}
                            className="trade-suggest-tag-btn"
                        >
                            <Sparkles size={13} aria-hidden="true" /> Usar #{nextTagSuggestion}
                        </button>
                    )}
                </div>

                <div className="trade-quick-capture__grid">
                    <div className="trade-quick-capture__field">
                        <label htmlFor="quick-add-chapeta">Nro. Chapeta</label>
                        <input
                            id="quick-add-chapeta"
                            ref={quickTagRef}
                            type="text"
                            placeholder="Ej. 1024"
                            value={quickTag}
                            onChange={e => {
                                setQuickTag(e.target.value);
                                if (quickCaptureError) setQuickCaptureError('');
                            }}
                            onKeyDown={e => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    if (!normalizedQuickTag) return;
                                    if (quickTagDupList || quickTagDupDb) {
                                        setQuickCaptureError(
                                            quickTagDupList
                                                ? `La chapeta #${normalizedQuickTag} ya está en la lista.`
                                                : `La chapeta #${normalizedQuickTag} ya existe en la finca.`
                                        );
                                        return;
                                    }
                                    quickWeightRef.current?.focus();
                                }
                            }}
                            autoCorrect="off"
                            autoCapitalize="characters"
                            spellCheck={false}
                            enterKeyHint="next"
                            aria-invalid={quickTagDupList || quickTagDupDb || undefined}
                            style={{
                                marginBottom: 0,
                                borderColor: quickTagDupList || quickTagDupDb ? 'var(--error)' : undefined,
                            }}
                        />
                    </div>

                    <div className="trade-quick-capture__field">
                        <label htmlFor="quick-add-peso">Peso (kg)</label>
                        <input
                            id="quick-add-peso"
                            ref={quickWeightRef}
                            type="text"
                            inputMode="decimal"
                            enterKeyHint="done"
                            placeholder="Ej. 250"
                            value={quickWeight}
                            onChange={e => {
                                setQuickWeight(sanitizeDecimalInput(e.target.value));
                                if (quickCaptureError) setQuickCaptureError('');
                            }}
                            style={{ marginBottom: 0 }}
                        />
                    </div>

                    {!selectedPropietario && (
                        <div className="trade-quick-capture__field trade-quick-capture__field--full">
                            <label htmlFor="quick-add-prop">Propietario de este animal</label>
                            <select
                                id="quick-add-prop"
                                value={quickOwner}
                                onChange={e => {
                                    setQuickOwner(e.target.value);
                                    if (quickCaptureError) setQuickCaptureError('');
                                }}
                                style={{ marginBottom: 0 }}
                            >
                                <option value="">Seleccionar propietario...</option>
                                {propietarios.map(p => (
                                    <option key={p.id} value={p.nombre}>{p.nombre}</option>
                                ))}
                            </select>
                        </div>
                    )}

                    {(showQuickCaracteristica || incluirCaracteristica || quickCaracteristica) ? (
                        <div className="trade-quick-capture__field trade-quick-capture__field--full">
                            <div className="trade-label-row">
                                <label htmlFor="quick-add-caracteristica">Característica (opcional)</label>
                                {!incluirCaracteristica && !quickCaracteristica && (
                                    <button
                                        type="button"
                                        onClick={() => setShowQuickCaracteristica(false)}
                                        className="trade-collapse-btn"
                                        style={{ minHeight: '26px', padding: '2px 8px', fontSize: '0.72rem' }}
                                    >
                                        Ocultar
                                    </button>
                                )}
                            </div>
                            <input
                                id="quick-add-caracteristica"
                                type="text"
                                maxLength={40}
                                list="purchase-caracteristicas-datalist"
                                placeholder="Ej: Negro, hosco, manchado, mocho..."
                                value={quickCaracteristica}
                                onChange={e => setQuickCaracteristica(e.target.value)}
                                style={{ marginBottom: 0 }}
                            />
                            <datalist id="purchase-caracteristicas-datalist">
                                {caracteristicaSuggestions.map(opt => (
                                    <option key={opt} value={opt} />
                                ))}
                            </datalist>
                        </div>
                    ) : (
                        <div className="trade-quick-capture__field trade-quick-capture__field--full">
                            <button
                                type="button"
                                onClick={() => setShowQuickCaracteristica(true)}
                                className="trade-note-toggle-btn"
                            >
                                + Característica (opcional)
                            </button>
                        </div>
                    )}
                </div>

                {quickTagDupList && !quickCaptureError && (
                    <div role="alert" className="trade-inline-alert">Esta chapeta ya está agregada en la lista.</div>
                )}
                {quickTagDupDb && !quickCaptureError && (
                    <div role="alert" className="trade-inline-alert">Esta chapeta ya existe en el inventario de la finca.</div>
                )}
                {quickCaptureError && (
                    <div role="alert" className="trade-inline-alert">{quickCaptureError}</div>
                )}

                <div className="trade-quick-capture__actions">
                    <button type="submit" className="trade-quick-capture__submit" disabled={loading}>
                        <Plus size={18} aria-hidden="true" /> Agregar al Lote
                    </button>

                    {animales.length === 0 && (
                        <button
                            type="button"
                            onClick={() => setShowBulkGenerator(v => !v)}
                            className="trade-bulk-toggle-btn"
                        >
                            {showBulkGenerator ? 'Ocultar planilla' : 'O generar N filas'}
                        </button>
                    )}
                </div>
            </form>

            {/* Generador opcional de N filas (útil en PC / planilla de papel) */}
            {showBulkGenerator && animales.length === 0 && (
                <form onSubmit={generarFilas} className="card trade-bulk-box">
                    <div className="trade-submit-row">
                        <div className="trade-field--count">
                            <label htmlFor="purchase-cantidad">Cantidad de Animales (Planilla)</label>
                            <input
                                id="purchase-cantidad"
                                type="number"
                                min="1"
                                max="100"
                                inputMode="numeric"
                                value={cantidad}
                                onChange={e => setCantidad(e.target.value)}
                                disabled={loading}
                            />
                        </div>
                        <button type="submit" className="trade-primary-btn" disabled={loading}>
                            <Plus size={18} aria-hidden="true" /> Generar {cantidad || 1} Filas
                        </button>
                    </div>
                </form>
            )}

            {animales.length > 0 && (() => {
                const showCaracteristicaCol = incluirCaracteristica || animales.some(item => Boolean(item.caracteristica?.trim()));
                return (
                <div className="glass-panel trade-table-panel">
                    <table className="trade-table purchase-table">
                        <thead>
                            <tr>
                                <th style={{ width: '60px' }}>Item</th>
                                <th>Nro. Chapeta</th>
                                <th>Peso Entrada (kg)</th>
                                <th>Propietario</th>
                                {showCaracteristicaCol && <th>Característica</th>}
                                <th style={{ width: '50px' }}><span className="trade-visually-hidden">Eliminar</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {animales.map((a, index) => {
                                const tagTrimmed = a.numero_chapeta.trim().toUpperCase();
                                const isDuplicateInList = tagTrimmed !== '' && animales.filter(item => item.numero_chapeta.trim().toUpperCase() === tagTrimmed).length > 1;
                                const isDuplicateInDB = tagTrimmed !== '' && existingTags.has(tagTrimmed);
                                const hasError = isDuplicateInList || isDuplicateInDB;
                                const canCompactOwner = Boolean(selectedPropietario && a.propietario === selectedPropietario && editingOwnerRow !== index);

                                return (
                                    <tr key={index}>
                                        <td className="trade-col-item" style={{ padding: '16px', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                                            <span className="mobile-hide">{index + 1}</span>
                                            <span className="trade-cell-label-tag">Animal #{animales.length - index}</span>
                                        </td>
                                        <td className="purchase-col-chapeta" style={{ padding: '8px 16px' }}>
                                            <label htmlFor={`purchase-chapeta-${index}`} className="trade-cell-label">Nro. Chapeta</label>
                                            <input
                                                id={`purchase-chapeta-${index}`}
                                                type="text"
                                                placeholder="Ej. 1024"
                                                value={a.numero_chapeta}
                                                onChange={e => updateAnimal(index, 'numero_chapeta', e.target.value)}
                                                autoCorrect="off"
                                                autoCapitalize="characters"
                                                spellCheck={false}
                                                enterKeyHint="next"
                                                aria-invalid={hasError || undefined}
                                                style={{
                                                    marginBottom: 0,
                                                    padding: '10px',
                                                    border: hasError ? '2px solid var(--error)' : '1px solid var(--border-input)',
                                                    backgroundColor: hasError ? 'var(--error-soft-bg)' : 'var(--bg-input)',
                                                }}
                                            />
                                            {isDuplicateInList && <div role="alert" style={{ color: 'var(--error)', fontSize: '0.72rem', marginTop: '4px' }}>Repetido en la lista</div>}
                                            {isDuplicateInDB && <div role="alert" style={{ color: 'var(--error)', fontSize: '0.72rem', marginTop: '4px' }}>Ya existe en inventario</div>}
                                        </td>
                                        <td className="purchase-col-peso" style={{ padding: '8px 16px' }}>
                                            <label htmlFor={`purchase-peso-${index}`} className="trade-cell-label">Peso Entrada (kg)</label>
                                            <input
                                                id={`purchase-peso-${index}`}
                                                type="text"
                                                inputMode="decimal"
                                                enterKeyHint="next"
                                                placeholder="Ej. 250"
                                                value={a.peso_ingreso}
                                                onChange={e => updateAnimal(index, 'peso_ingreso', sanitizeDecimalInput(e.target.value))}
                                                style={{ marginBottom: 0, padding: '10px' }}
                                            />
                                        </td>
                                        <td className="purchase-col-prop" style={{ padding: '8px 16px' }}>
                                            {isMobile && canCompactOwner ? (
                                                <div className="trade-mobile-owner-pill">
                                                    <span>Dueño: <strong>{a.propietario}</strong></span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setEditingOwnerRow(index)}
                                                        className="trade-mobile-owner-change"
                                                    >
                                                        Cambiar
                                                    </button>
                                                </div>
                                            ) : (
                                                <>
                                                    <label htmlFor={`purchase-prop-${index}`} className="trade-cell-label">Propietario</label>
                                                    <select
                                                        id={`purchase-prop-${index}`}
                                                        value={a.propietario}
                                                        onChange={e => {
                                                            updateAnimal(index, 'propietario', e.target.value);
                                                            setEditingOwnerRow(null);
                                                        }}
                                                        style={{ marginBottom: 0, padding: '10px' }}
                                                    >
                                                        <option value="">Seleccionar...</option>
                                                        {propietarios.map(p => (
                                                            <option key={p.id} value={p.nombre}>{p.nombre}</option>
                                                        ))}
                                                    </select>
                                                </>
                                            )}
                                        </td>
                                        {showCaracteristicaCol && (
                                            <td className="purchase-col-caract" style={{ padding: '8px 16px' }}>
                                                <label htmlFor={`purchase-caract-${index}`} className="trade-cell-label">Característica</label>
                                                <input
                                                    id={`purchase-caract-${index}`}
                                                    type="text"
                                                    maxLength={40}
                                                    list="purchase-caracteristicas-datalist"
                                                    placeholder="Opcional..."
                                                    value={a.caracteristica || ''}
                                                    onChange={e => updateAnimal(index, 'caracteristica', e.target.value)}
                                                    style={{ marginBottom: 0, padding: '10px' }}
                                                />
                                            </td>
                                        )}
                                        <td className="trade-col-actions" style={{ padding: '16px' }}>
                                            <button
                                                type="button"
                                                onClick={() => removeFila(index)}
                                                aria-label={`Eliminar fila ${index + 1}`}
                                                className="trade-remove-btn"
                                            >
                                                <Trash2 size={16} aria-hidden="true" />
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>

                    <div className="trade-table-add-row">
                        <button type="button" onClick={addEmptyRow} className="trade-add-row-btn">
                            <Plus size={16} aria-hidden="true" /> Agregar fila manual
                        </button>
                    </div>

                    <TradeStickyBar
                        count={animales.length}
                        totalKg={totalKgLote}
                        avgKg={avgKgLote}
                        extraLabel={mermaLotePct !== null ? `Merma: ${mermaLotePct.toFixed(1)}%` : undefined}
                        extraVariant={mermaLotePct !== null && mermaLotePct > 0 ? 'warning' : 'success'}
                        confirmLabel={`Ingresar (${animales.length})`}
                        loadingLabel="Procesando..."
                        onConfirm={handleIngresarCompra}
                        loading={loading}
                        variant="primary"
                    />
                </div>
                );
            })()}

            {showReport && reportData && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 2000, overflowY: 'auto' }}>
                    <PurchaseReport
                        fincaNombre={userFincas?.find(f => f.id_finca === fincaId)?.nombre_finca || ''}
                        fechaIngreso={reportData.fechaIngreso}
                        animales={reportData.animales}
                        pesoCompraTotal={reportData.pesoCompraTotal}
                        onClose={() => {
                            setShowReport(false);
                            setReportData(null);
                        }}
                    />
                </div>
            )}

            {/* Reporte Calculadora de Merma (PDF volátil, sin guardar en DB) */}
            {showQuickReport && quickReportData && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 2000, overflowY: 'auto' }}>
                    <PurchaseReportSimple
                        fincaNombre={userFincas?.find(f => f.id_finca === fincaId)?.nombre_finca || 'Finca'}
                        fechaCompra={quickReportData.fecha}
                        animales={quickReportData.animales}
                        proveedor={quickReportData.proveedor}
                        pesoCompraTotal={quickReportData.pesoCompraTotal}
                        onClose={() => { setShowQuickReport(false); setQuickReportData(null); }}
                    />
                </div>
            )}

            <ModalUpsell
                isOpen={showUpsellModal}
                onClose={() => setShowUpsellModal(false)}
                licenciaInfo={licenciaInfo}
            />
        </div>
    );
}
