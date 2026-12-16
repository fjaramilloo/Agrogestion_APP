import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { localDB } from '../lib/db';
import { useAuth } from '../contexts/AuthContext';
import { useConnection } from '../contexts/ConnectionContext';
import { useFeedback } from '../contexts/UiFeedbackContext';
import { useIsMobile } from '../hooks/useIsMobile';
import { useActiveHerdDictionary, type ActiveHerdAnimal } from '../hooks/useActiveHerdDictionary';
import { readTradeDraft, clearTradeDraft, useTradeDraftSync } from '../hooks/useTradeDraft';
import {
    Tag,
    Trash2,
    CheckCircle2,
    Calendar,
    Search,
    AlertCircle,
    Plus,
    Wifi,
    WifiOff,
    AlertTriangle,
    ChevronDown,
    ChevronUp,
    RotateCcw,
    UserPlus,
} from 'lucide-react';
import SalesReport from '../components/SalesReport';
import ModalUpsell from '../components/ModalUpsell';
import { LicenseBlockedBanner } from '../components/LicenseBlockedBanner';
import TradeStickyBar from '../components/trade/TradeStickyBar';
import { getLicenseBlockState } from '../utils/licenseUtils';
import { getLocalIsoDate, MIN_GANADO_DATE, getGanadoDateError } from '../utils/dateUtils';
import { calcularDiasEntreFechas, calcularPesoEstimadoHoy } from '../utils/ganancia';
import { sanitizeDecimalInput, parseDecimalInput } from '../utils/decimalInput';
import { useModalDialog } from '../hooks/useModalDialog';
import './TradeOperations.css';

function getErrorMessage(err: unknown, fallback = 'Ocurrió un error inesperado.'): string {
    if (err instanceof Error && err.message) return err.message;
    if (typeof err === 'object' && err !== null && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
        return (err as { message: string }).message;
    }
    return fallback;
}

interface RawSaleAnimalInput {
    id: string;
    numero_chapeta: string;
    nombre_propietario?: string | null;
    peso_ingreso?: number | null;
    peso_compra?: number | null;
    fecha_ingreso?: string | null;
    etapa: string;
    caracteristica?: string | null;
    fecha_ingreso_ceba?: string | null;
    peso_ingreso_ceba?: number | null;
    potreroNombre?: string;
    potreros?: { nombre?: string | null } | { nombre?: string | null }[] | null;
    registros_pesaje?: {
        peso: number;
        fecha: string;
        etapa?: string;
        gdp_calculada?: number;
        gmp_calculada?: number;
        is_deleted?: boolean;
    }[] | null;
}

interface AnimalVenta {
    numero_chapeta: string;
    peso_salida: string;
    propietario: string;
    id_animal?: string;
    etapa?: string;
    caracteristica?: string | null;
    validado: boolean;
    error?: string;
    advertencia_fecha?: string;
    ultimo_peso?: number;
    ultima_fecha?: string;
    gmp?: number;
    potreroNombre?: string;
    fecha_ingreso?: string;
    peso_ingreso?: number;
    fecha_inicio_ceba?: string | null;
    peso_inicio_ceba?: number | null;
    precio_venta?: string;
    es_estimado?: boolean;
}

interface SalesDraft {
    fechaVenta: string;
    selectedComprador: string;
    observaciones: string;
    animales: AnimalVenta[];
}

export default function Sales() {
    const { fincaId, role, userFincas, modoGanancia, licenciaInfo, refreshLicencia } = useAuth();
    const { modoCampo, toggleModoCampo, isOnline } = useConnection();
    const { promptInput, toast } = useFeedback();
    const isMobile = useIsMobile();
    const { isBloqueado } = getLicenseBlockState(licenciaInfo);
    const { activeAnimals, findByTag, refreshHerd, removeTagsOptimistic } = useActiveHerdDictionary(
        fincaId,
        isOnline,
        modoCampo
    );

    const draftKey = fincaId ? `agrogestion_draft_venta_${fincaId}` : null;

    const [showUpsellModal, setShowUpsellModal] = useState(false);
    const [cantidad, setCantidad] = useState('1');
    const [fechaVenta, setFechaVenta] = useState(getLocalIsoDate());
    const [animales, setAnimales] = useState<AnimalVenta[]>([]);
    const [compradores, setCompradores] = useState<{ id: string; nombre: string }[]>([]);
    const [selectedComprador, setSelectedComprador] = useState('');
    const [observaciones, setObservaciones] = useState('');
    const [umbralAlto, setUmbralAlto] = useState(20);
    const [umbralMedio, setUmbralMedio] = useState(10);
    const [draftRestoredBanner, setDraftRestoredBanner] = useState(false);

    // Control de flujo móvil
    const [configExpanded, setConfigExpanded] = useState(true);
    const [showBulkGenerator, setShowBulkGenerator] = useState(false);
    const [showNoteField, setShowNoteField] = useState(false);

    // Captura rápida 1-a-1 (Modo Manga/Corral)
    const [quickTag, setQuickTag] = useState('');
    const [quickMatched, setQuickMatched] = useState<AnimalVenta | null>(null);
    const [quickWeight, setQuickWeight] = useState('');
    const [quickPrice, setQuickPrice] = useState('');
    const [quickCaptureError, setQuickCaptureError] = useState('');
    const [validatingQuick, setValidatingQuick] = useState(false);
    const quickTagRef = useRef<HTMLInputElement | null>(null);
    const quickWeightRef = useRef<HTMLInputElement | null>(null);
    const quickPriceRef = useRef<HTMLInputElement | null>(null);

    const [loading, setLoading] = useState(false);
    const [msjExito, setMsjExito] = useState('');
    const [msjError, setMsjError] = useState('');

    // Reporte
    const [showConfirm, setShowConfirm] = useState(false);
    const confirmDialogProps = useModalDialog(showConfirm, () => setShowConfirm(false), false);

    const [showReport, setShowReport] = useState(false);
    const [reportData, setReportData] = useState<{
        fecha: string;
        animales: AnimalVenta[];
        comprador: string;
        observaciones?: string;
    } | null>(null);

    const isMobileRef = useRef(isMobile);
    isMobileRef.current = isMobile;

    // Restaurar borrador al cargar finca
    useEffect(() => {
        if (!draftKey) return;
        const draft = readTradeDraft<SalesDraft>(draftKey);
        if (draft && (draft.animales?.length > 0 || draft.selectedComprador)) {
            setFechaVenta(draft.fechaVenta || getLocalIsoDate());
            setSelectedComprador(draft.selectedComprador || '');
            setObservaciones(draft.observaciones || '');
            setAnimales(Array.isArray(draft.animales) ? draft.animales : []);
            setDraftRestoredBanner((draft.animales?.length || 0) > 0);
            if (draft.selectedComprador && isMobileRef.current) {
                setConfigExpanded(false);
            }
        } else {
            setDraftRestoredBanner(false);
        }
    }, [draftKey]);

    const currentDraft = useMemo<SalesDraft>(
        () => ({ fechaVenta, selectedComprador, observaciones, animales }),
        [fechaVenta, selectedComprador, observaciones, animales]
    );
    const shouldPersistDraft = useCallback(
        (d: SalesDraft) => d.animales.length > 0 || Boolean(d.selectedComprador),
        []
    );
    useTradeDraftSync(draftKey, currentDraft, shouldPersistDraft);

    useEffect(() => {
        if (!fincaId) return;

        const fetchConfigAndCompradores = async () => {
            const { data: config } = await supabase
                .from('configuracion_kpi')
                .select('umbral_alto_gmp, umbral_medio_gmp')
                .eq('id_finca', fincaId)
                .single();
            if (config) {
                setUmbralAlto(config.umbral_alto_gmp ?? 20);
                setUmbralMedio(config.umbral_medio_gmp ?? 10);
            }

            const { data } = await supabase
                .from('compradores')
                .select('id, nombre')
                .eq('id_finca', fincaId)
                .order('nombre');
            if (data) setCompradores(data);
        };
        void fetchConfigAndCompradores();
    }, [fincaId]);

    const isCarnicero = selectedComprador.toLowerCase().includes('carnicero');

    const handleQuickCreateComprador = async () => {
        if (!fincaId) return;
        const nombre = await promptInput('', {
            title: 'Nuevo Comprador',
            label: 'Nombre del comprador',
            placeholder: 'Ej: Frigorífico Regional',
            confirmLabel: 'Agregar',
            requiredMessage: 'Ingresa un nombre válido.',
        });
        if (!nombre) return;

        try {
            const { data, error } = await supabase
                .from('compradores')
                .insert({ id_finca: fincaId, nombre: nombre.trim() })
                .select('id, nombre')
                .single();
            if (error) throw error;
            const created = data || { id: crypto.randomUUID(), nombre: nombre.trim() };
            setCompradores(prev => [...prev, created].sort((a, b) => a.nombre.localeCompare(b.nombre)));
            setSelectedComprador(created.nombre);
            if (isMobile && !created.nombre.toLowerCase().includes('carnicero')) {
                setConfigExpanded(false);
                setTimeout(() => quickTagRef.current?.focus(), 60);
            }
            toast(`Comprador "${created.nombre}" agregado.`, 'success');
        } catch (err: unknown) {
            toast(`No se pudo crear comprador: ${getErrorMessage(err)}`, 'error');
        }
    };

    const generarFilas = (e: React.FormEvent) => {
        e.preventDefault();
        const dateError = getGanadoDateError(fechaVenta, 'La fecha de salida');
        if (dateError) {
            setMsjError(dateError);
            return;
        }
        const num = parseInt(cantidad, 10);
        if (isNaN(num) || num <= 0) return;

        const nuevasFilas: AnimalVenta[] = Array.from({ length: num }, () => ({
            numero_chapeta: '',
            peso_salida: '',
            propietario: '',
            validado: false,
        }));
        setAnimales(nuevasFilas);
        setMsjExito('');
        setMsjError('');
        setShowBulkGenerator(false);
    };

    const addEmptyRow = () => {
        setAnimales(prev => [
            ...prev,
            { numero_chapeta: '', peso_salida: '', propietario: '', validado: false },
        ]);
    };

    const calculateGMP = (pesoSalida: string, pesoInicial: number, fechaInicial: string, fVenta: string) => {
        const pSalida = parseDecimalInput(pesoSalida);
        if (isNaN(pSalida) || pSalida <= 0 || !pesoInicial || !fechaInicial) return 0;

        const dias = Math.max(1, calcularDiasEntreFechas(fechaInicial, fVenta));
        return ((pSalida - pesoInicial) / dias) * 30;
    };

    const buildAnimalVentaFromRaw = useCallback(
        (animalEncontrado: RawSaleAnimalInput, currentPesoSalida = '', currentPrecio = ''): AnimalVenta => {
            const registrosActivos = (animalEncontrado.registros_pesaje || []).filter(r => !r.is_deleted);
            const registros = [...registrosActivos].sort(
                (x, y) => new Date(y.fecha).getTime() - new Date(x.fecha).getTime()
            );
            const pesoBaseIngreso = animalEncontrado.peso_ingreso ?? animalEncontrado.peso_compra ?? 0;
            const ultimoPeso = registros.length > 0 ? registros[0].peso : pesoBaseIngreso;
            const ultimaFecha = registros.length > 0 ? registros[0].fecha : (animalEncontrado.fecha_ingreso ?? '');

            const potreroObj = animalEncontrado.potreros;
            const potrero =
                animalEncontrado.potreroNombre ||
                (Array.isArray(potreroObj) ? potreroObj[0]?.nombre : potreroObj?.nombre) ||
                'Sin potrero';

            const registroCeba = registrosActivos
                .filter(r => r.etapa === 'ceba')
                .sort((x, y) => new Date(x.fecha).getTime() - new Date(y.fecha).getTime())[0];

            const fechaInicioCeba =
                animalEncontrado.fecha_ingreso_ceba ||
                (registroCeba
                    ? registroCeba.fecha
                    : animalEncontrado.etapa === 'ceba'
                      ? animalEncontrado.fecha_ingreso ?? null
                      : null);
            const pesoInicioCeba =
                animalEncontrado.peso_ingreso_ceba ||
                (registroCeba
                    ? registroCeba.peso
                    : animalEncontrado.etapa === 'ceba'
                      ? pesoBaseIngreso
                      : null);

            const fVentaNorm = fechaVenta.split('T')[0];
            const fUltimaNorm = ultimaFecha ? String(ultimaFecha).split('T')[0] : '';
            const fIngresoNorm = animalEncontrado.fecha_ingreso ? String(animalEncontrado.fecha_ingreso).split('T')[0] : '';
            let advertenciaFecha: string | undefined = undefined;

            if (fUltimaNorm && fVentaNorm < fUltimaNorm) {
                advertenciaFecha = `Fecha de salida (${fVentaNorm}) es anterior a su último pesaje registrado (${fUltimaNorm} con ${ultimoPeso} kg).`;
            } else if (fIngresoNorm && fVentaNorm < fIngresoNorm) {
                advertenciaFecha = `Fecha de salida (${fVentaNorm}) es anterior a su fecha de ingreso (${fIngresoNorm}).`;
            }

            let pesoSalidaFinal = currentPesoSalida;
            let esEstimado = false;
            let gmp =
                currentPesoSalida && animalEncontrado.fecha_ingreso
                    ? calculateGMP(currentPesoSalida, pesoBaseIngreso, animalEncontrado.fecha_ingreso, fechaVenta)
                    : 0;

            if (isCarnicero && !pesoSalidaFinal && animalEncontrado.fecha_ingreso) {
                const estVenta = calcularPesoEstimadoHoy(
                    {
                        etapa: animalEncontrado.etapa,
                        fecha_ingreso: animalEncontrado.fecha_ingreso,
                        peso_ingreso: pesoBaseIngreso,
                        peso_compra: animalEncontrado.peso_compra ?? undefined,
                        fecha_ingreso_ceba: animalEncontrado.fecha_ingreso_ceba,
                        peso_ingreso_ceba: animalEncontrado.peso_ingreso_ceba,
                        registros_pesaje: registrosActivos,
                    },
                    { fechaObjetivo: fechaVenta }
                );
                pesoSalidaFinal = estVenta.pesoEstimado.toFixed(1);
                esEstimado = true;
                gmp = estVenta.gmpEfectiva;
            }

            return {
                numero_chapeta: animalEncontrado.numero_chapeta,
                peso_salida: pesoSalidaFinal,
                precio_venta: currentPrecio,
                es_estimado: esEstimado,
                validado: true,
                error: undefined,
                advertencia_fecha: advertenciaFecha,
                id_animal: animalEncontrado.id,
                etapa: animalEncontrado.etapa,
                caracteristica: animalEncontrado.caracteristica || null,
                propietario: animalEncontrado.nombre_propietario || '',
                ultimo_peso: ultimoPeso,
                ultima_fecha: ultimaFecha,
                gmp,
                potreroNombre: potrero,
                fecha_ingreso: animalEncontrado.fecha_ingreso ?? undefined,
                peso_ingreso: pesoBaseIngreso,
                fecha_inicio_ceba: fechaInicioCeba,
                peso_inicio_ceba: pesoInicioCeba,
            };
        },
        [fechaVenta, isCarnicero]
    );

    const lookupAnimalFast = useCallback(
        async (rawTag: string): Promise<RawSaleAnimalInput | null> => {
            const trimmed = rawTag.trim();
            if (!trimmed || !fincaId) return null;

            // 1. RAM (< 1 ms, cero espera)
            const inRam = findByTag(trimmed);
            if (inRam) {
                return inRam;
            }

            // 2. IndexedDB (< 10 ms)
            const targetLower = trimmed.toLowerCase();
            try {
                const cached = await localDB.animalesCache
                    .where('id_finca')
                    .equals(fincaId)
                    .filter(
                        an =>
                            (!an.estado || an.estado === 'activo') &&
                            !(an as { is_deleted?: boolean }).is_deleted &&
                            an.numero_chapeta?.trim().toLowerCase() === targetLower
                    )
                    .first();
                if (cached) {
                    return {
                        id: cached.id,
                        numero_chapeta: cached.numero_chapeta,
                        nombre_propietario: cached.nombre_propietario,
                        peso_ingreso: cached.peso_ingreso,
                        peso_compra: cached.peso_compra,
                        fecha_ingreso: cached.fecha_ingreso,
                        etapa: cached.etapa,
                        caracteristica: cached.caracteristica || null,
                        fecha_ingreso_ceba: cached.fecha_ingreso_ceba,
                        peso_ingreso_ceba: cached.peso_ingreso_ceba,
                        potreroNombre: cached.potrero_nombre,
                        registros_pesaje: cached.registros_pesaje || [],
                    };
                }
            } catch {
                // fallback a red si hay señal
            }

            // 3. Red solo si no estaba en caché y hay señal
            if (isOnline && !modoCampo) {
                const { data } = await supabase
                    .from('animales')
                    .select(`
                        id,
                        numero_chapeta,
                        nombre_propietario,
                        peso_ingreso,
                        peso_compra,
                        fecha_ingreso,
                        etapa,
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
                    .ilike('numero_chapeta', trimmed)
                    .eq('estado', 'activo')
                    .or('is_deleted.is.null,is_deleted.eq.false')
                    .maybeSingle();
                if (data) return data as unknown as RawSaleAnimalInput;
            }

            return null;
        },
        [fincaId, findByTag, isOnline, modoCampo]
    );

    const handleFechaVentaChange = (nuevaFecha: string) => {
        setFechaVenta(nuevaFecha);
        if (animales.length > 0) {
            const fVentaNorm = nuevaFecha.split('T')[0];
            const updated = animales.map(a => {
                if (!a.validado) return a;
                const fUltimaNorm = a.ultima_fecha ? a.ultima_fecha.split('T')[0] : '';
                const fIngresoNorm = a.fecha_ingreso ? a.fecha_ingreso.split('T')[0] : '';
                let advertencia: string | undefined = undefined;

                if (fUltimaNorm && fVentaNorm < fUltimaNorm) {
                    advertencia = `Fecha de salida (${fVentaNorm}) es anterior a su último pesaje registrado (${fUltimaNorm} con ${a.ultimo_peso} kg).`;
                } else if (fIngresoNorm && fVentaNorm < fIngresoNorm) {
                    advertencia = `Fecha de salida (${fVentaNorm}) es anterior a su fecha de ingreso (${fIngresoNorm}).`;
                }

                const nuevoGmp =
                    a.peso_salida && a.peso_ingreso && a.fecha_ingreso
                        ? calculateGMP(a.peso_salida, a.peso_ingreso, a.fecha_ingreso, nuevaFecha)
                        : a.gmp;

                return {
                    ...a,
                    advertencia_fecha: advertencia,
                    gmp: nuevoGmp,
                };
            });
            setAnimales(updated);
        }
    };

    const formatCurrency = (val: string) => {
        if (!val) return '';
        return Number(val).toLocaleString('es-CO');
    };

    const updateAnimalField = (index: number, field: keyof AnimalVenta, value: string) => {
        setAnimales(prev => {
            const newAnimales = [...prev];
            const a = { ...newAnimales[index], [field]: value };

            if (field === 'numero_chapeta') {
                a.validado = false;
                a.error = undefined;
            }
            if (field === 'peso_salida') {
                a.es_estimado = false;
                if (a.peso_ingreso && a.fecha_ingreso) {
                    a.gmp = calculateGMP(value, a.peso_ingreso, a.fecha_ingreso, fechaVenta);
                }
            }
            newAnimales[index] = a;
            return newAnimales;
        });
    };

    const validarAnimal = async (index: number) => {
        const a = animales[index];
        if (!a || !a.numero_chapeta.trim() || !fincaId) return;

        try {
            const animalEncontrado = await lookupAnimalFast(a.numero_chapeta);
            setAnimales(prev => {
                const next = [...prev];
                const current = next[index];
                if (!current) return prev;
                if (!animalEncontrado) {
                    next[index] = {
                        ...current,
                        validado: false,
                        error: 'No encontrado o no está activo',
                        id_animal: undefined,
                    };
                } else {
                    const built = buildAnimalVentaFromRaw(
                        animalEncontrado,
                        current.peso_salida,
                        current.precio_venta || ''
                    );
                    next[index] = { ...current, ...built };
                }
                return next;
            });
        } catch (err) {
            console.error(err);
        }
    };

    // Autocompletado instantáneo en captura rápida 1-a-1
    const quickTagClean = quickTag.trim().toUpperCase();
    const alreadyInSaleSet = useMemo(
        () => new Set(animales.map(a => a.numero_chapeta.trim().toUpperCase()).filter(Boolean)),
        [animales]
    );

    const tagSuggestions = useMemo<ActiveHerdAnimal[]>(() => {
        if (!quickTagClean || quickMatched?.numero_chapeta.trim().toUpperCase() === quickTagClean) return [];
        const starts: ActiveHerdAnimal[] = [];
        const contains: ActiveHerdAnimal[] = [];
        for (const item of activeAnimals) {
            const upper = item.numero_chapeta.toUpperCase();
            if (alreadyInSaleSet.has(upper)) continue;
            if (upper.startsWith(quickTagClean)) starts.push(item);
            else if (upper.includes(quickTagClean)) contains.push(item);
            if (starts.length + contains.length >= 12) break;
        }
        return [...starts, ...contains].slice(0, 5);
    }, [activeAnimals, alreadyInSaleSet, quickMatched, quickTagClean]);

    const selectQuickAnimal = (rawAnimal: RawSaleAnimalInput) => {
        const built = buildAnimalVentaFromRaw(rawAnimal);
        if (alreadyInSaleSet.has(built.numero_chapeta.trim().toUpperCase())) {
            setQuickCaptureError(`La chapeta #${built.numero_chapeta} ya está en la lista de venta.`);
            return;
        }
        setQuickTag(built.numero_chapeta);
        setQuickMatched(built);
        if (built.peso_salida && isCarnicero && !quickWeight) {
            setQuickWeight(built.peso_salida);
        }
        setQuickCaptureError('');
        setTimeout(() => quickWeightRef.current?.focus(), 20);
    };

    const validateQuickTagOnEnterOrBlur = async (): Promise<AnimalVenta | null> => {
        if (!quickTagClean) return null;
        if (alreadyInSaleSet.has(quickTagClean)) {
            setQuickMatched(null);
            setQuickCaptureError(`La chapeta #${quickTagClean} ya está en la lista.`);
            return null;
        }
        if (quickMatched && quickMatched.numero_chapeta.trim().toUpperCase() === quickTagClean) {
            return quickMatched;
        }

        setValidatingQuick(true);
        try {
            const found = await lookupAnimalFast(quickTagClean);
            if (!found) {
                setQuickMatched(null);
                setQuickCaptureError(`Chapeta #${quickTagClean} no encontrada o no está activa.`);
                return null;
            }
            const built = buildAnimalVentaFromRaw(found);
            setQuickMatched(built);
            if (built.peso_salida && isCarnicero && !quickWeight) {
                setQuickWeight(built.peso_salida);
            }
            setQuickCaptureError('');
            return built;
        } finally {
            setValidatingQuick(false);
        }
    };

    const handleQuickAddAnimal = async (e?: React.FormEvent) => {
        if (e) e.preventDefault();
        setQuickCaptureError('');
        setMsjError('');

        if (!quickTagClean) {
            setQuickCaptureError('Ingresa o selecciona una chapeta.');
            quickTagRef.current?.focus();
            return;
        }

        const matched = await validateQuickTagOnEnterOrBlur();
        if (!matched) {
            quickTagRef.current?.focus();
            return;
        }

        const pesoParsed = parseDecimalInput(quickWeight);
        if (!quickWeight || isNaN(pesoParsed) || pesoParsed <= 0) {
            setQuickCaptureError('Ingresa un peso de salida válido mayor a 0.');
            quickWeightRef.current?.focus();
            return;
        }

        if (isCarnicero && (!quickPrice || parseFloat(quickPrice) <= 0)) {
            setQuickCaptureError('Para ventas al Carnicero es obligatorio el valor de venta.');
            quickPriceRef.current?.focus();
            return;
        }

        const gmpFinal =
            matched.peso_ingreso && matched.fecha_ingreso
                ? calculateGMP(quickWeight, matched.peso_ingreso, matched.fecha_ingreso, fechaVenta)
                : matched.gmp;

        const nuevo: AnimalVenta = {
            ...matched,
            peso_salida: quickWeight,
            es_estimado: matched.es_estimado && quickWeight === matched.peso_salida,
            precio_venta: isCarnicero ? quickPrice : undefined,
            gmp: gmpFinal,
        };

        setAnimales(prev => [nuevo, ...prev]);
        setQuickTag('');
        setQuickMatched(null);
        setQuickWeight('');
        setQuickPrice('');
        setQuickCaptureError('');
        setMsjExito('');
        if (isMobile && selectedComprador) {
            setConfigExpanded(false);
        }
        setTimeout(() => quickTagRef.current?.focus(), 20);
    };

    const removeFila = (index: number) => {
        setAnimales(prev => prev.filter((_, i) => i !== index));
    };

    const handlePreconfirmar = async () => {
        if (isBloqueado) {
            setShowUpsellModal(true);
            return;
        }
        if (!fincaId || animales.length === 0) return;

        setLoading(true);
        setMsjError('');

        try {
            const dateError = getGanadoDateError(fechaVenta, 'La fecha de salida');
            if (dateError) throw new Error(dateError);
            if (!selectedComprador) {
                setConfigExpanded(true);
                throw new Error('Debe seleccionar un Comprador para la venta.');
            }
            if (isCarnicero && !observaciones.trim()) {
                setConfigExpanded(true);
                throw new Error('Para ventas al Carnicero es obligatorio detallar el motivo en observaciones.');
            }

            // Auto-validar filas que no hayan disparado onBlur (ej. último campo editado en móvil)
            let workingList = [...animales];
            const needsValidation = workingList.some(a => !a.validado && a.numero_chapeta.trim() !== '');
            if (needsValidation) {
                workingList = await Promise.all(
                    workingList.map(async a => {
                        if (a.validado || !a.numero_chapeta.trim()) return a;
                        const found = await lookupAnimalFast(a.numero_chapeta);
                        if (!found) {
                            return { ...a, validado: false, error: 'No encontrado o no está activo', id_animal: undefined };
                        }
                        const built = buildAnimalVentaFromRaw(found, a.peso_salida, a.precio_venta || '');
                        return { ...a, ...built };
                    })
                );
                setAnimales(workingList);
            }

            const chapetas = workingList.map(a => a.numero_chapeta.trim().toUpperCase());
            if (new Set(chapetas).size !== chapetas.length) {
                const duplicados = chapetas.filter((item, index) => chapetas.indexOf(item) !== index);
                throw new Error(`Hay chapetas repetidas en la lista actual: ${Array.from(new Set(duplicados)).join(', ')}`);
            }

            if (workingList.some(a => !a.validado)) throw new Error('Debe validar todas las chapetas antes de continuar.');
            if (
                workingList.some(a => {
                    const p = parseDecimalInput(a.peso_salida);
                    return !a.peso_salida || isNaN(p) || p <= 0;
                })
            ) {
                throw new Error('Todos los animales deben tener un peso de salida válido.');
            }
            if (isCarnicero && workingList.some(a => !a.precio_venta || parseFloat(a.precio_venta) <= 0)) {
                throw new Error('Para ventas al Carnicero es obligatorio ingresar el valor de venta.');
            }

            setShowConfirm(true);
            setMsjError('');
        } catch (err: unknown) {
            setMsjError(getErrorMessage(err));
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } finally {
            setLoading(false);
        }
    };

    const handleProcesarVenta = async () => {
        setLoading(true);
        setMsjError('');
        setMsjExito('');
        setShowConfirm(false);

        const effectiveOnline = isOnline && !modoCampo;

        try {
            if (!fincaId) throw new Error('No se pudo identificar la finca activa.');

            const itemsPayload = animales
                .filter(a => a.id_animal)
                .map(a => {
                    const pesoSalida = Math.round(parseDecimalInput(a.peso_salida));
                    if (isNaN(pesoSalida) || pesoSalida <= 0) {
                        throw new Error(`Peso de salida inválido para chapeta #${a.numero_chapeta}`);
                    }
                    return {
                        id_animal: a.id_animal!,
                        peso_salida: pesoSalida,
                        etapa: a.etapa || 'ceba',
                        precio_venta: a.precio_venta ? parseDecimalInput(a.precio_venta) || null : null,
                    };
                });

            let persistedViaRpc = false;

            // Camino óptimo online: 1 sola RPC transaccional atómica
            if (effectiveOnline && itemsPayload.length > 0) {
                const { error: rpcError } = await supabase.rpc('registrar_venta_lote', {
                    p_finca_id: fincaId,
                    p_fecha_venta: fechaVenta,
                    p_comprador: selectedComprador,
                    p_observaciones: observaciones,
                    p_es_emergencia: isCarnicero,
                    p_items: itemsPayload,
                });

                if (!rpcError) {
                    persistedViaRpc = true;
                } else {
                    const errCode = (rpcError as { code?: string }).code;
                    const errMsg = String(rpcError.message || '');
                    const isMissingRpc =
                        errCode === 'PGRST202' ||
                        errCode === '42883' ||
                        errMsg.includes('registrar_venta_lote') && errMsg.includes('Could not find');
                    const isNetworkErr = errMsg.toLowerCase().includes('fetch') || errMsg.toLowerCase().includes('network');
                    if (!isMissingRpc && !isNetworkErr) {
                        throw rpcError;
                    }
                }
            }

            // Fallback compatible con Modo Campo / Offline (interceptado por httpOffline) o si la RPC aún no está desplegada
            if (!persistedViaRpc) {
                const registrosInsert = itemsPayload.map(item => ({
                    id_animal: item.id_animal,
                    peso: item.peso_salida,
                    fecha: fechaVenta,
                    etapa: item.etapa,
                }));

                if (registrosInsert.length > 0) {
                    const { error: errorPesaje } = await supabase.from('registros_pesaje').insert(registrosInsert);
                    if (errorPesaje) throw errorPesaje;
                }

                for (const item of itemsPayload) {
                    const { error: errorAnimal } = await supabase
                        .from('animales')
                        .update({
                            estado: 'vendido',
                            id_potrero_actual: null,
                            comprador_venta: selectedComprador,
                            fecha_venta: fechaVenta,
                            peso_venta: item.peso_salida,
                            observaciones_venta: observaciones,
                            es_emergencia: isCarnicero,
                            precio_venta: item.precio_venta,
                        })
                        .eq('id', item.id_animal);

                    if (errorAnimal) throw errorAnimal;
                }
            }

            // Remover inmediatamente de la memoria local y diccionario RAM
            await Promise.all(
                itemsPayload.map(item => localDB.animalesCache.delete(item.id_animal).catch(() => {}))
            );
            removeTagsOptimistic(animales.map(a => a.numero_chapeta));

            if (refreshLicencia) void refreshLicencia();
            void refreshHerd();

            const mensaje = !effectiveOnline
                ? `📱 ¡Venta guardada localmente! Se marcaron ${animales.length} animales como vendidos y se sincronizarán al volver la señal.`
                : `¡Venta procesada! Se han marcado ${animales.length} animales como vendidos.`;

            setMsjExito(mensaje);

            setReportData({
                fecha: fechaVenta,
                animales: [...animales],
                comprador: selectedComprador,
                observaciones,
            });
            setShowReport(true);

            clearTradeDraft(draftKey);
            setDraftRestoredBanner(false);
            setAnimales([]);
            setCantidad('1');
            setSelectedComprador('');
            setObservaciones('');
            setConfigExpanded(true);
            window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (err: unknown) {
            setMsjError('Error al procesar la venta: ' + getErrorMessage(err));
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
        setSelectedComprador('');
        setObservaciones('');
        setQuickTag('');
        setQuickMatched(null);
        setQuickWeight('');
        setQuickPrice('');
        setQuickCaptureError('');
        setShowNoteField(false);
        setConfigExpanded(true);
    };

    const totalKgVenta = useMemo(
        () => animales.reduce((acc, a) => acc + (parseDecimalInput(a.peso_salida) || 0), 0),
        [animales]
    );
    const avgKgVenta = animales.length > 0 ? totalKgVenta / animales.length : 0;
    const totalValorCarnicero = useMemo(() => {
        if (!isCarnicero) return 0;
        return animales.reduce((acc, a) => acc + (Number(String(a.precio_venta || '0').replace(/\D/g, '')) || 0), 0);
    }, [animales, isCarnicero]);

    if (role === 'observador') {
        return (
            <div className="page-container text-center">
                Acceso denegado. Solo administradores y trabajadores pueden registrar ventas.
            </div>
        );
    }

    return (
        <div className={`page-container trade-page sales-page${animales.length > 0 ? ' trade-page--with-sticky' : ''}`}>
            {/* Modal nativo de Confirmación */}
            <dialog
                {...confirmDialogProps}
                aria-labelledby="sales-confirm-title"
                className="trade-dialog trade-dialog--danger"
            >
                {showConfirm && (
                    <div className="trade-dialog-confirm-body">
                        <Tag size={40} color="var(--error)" aria-hidden="true" style={{ marginBottom: '16px' }} />
                        <h2 id="sales-confirm-title" style={{ marginBottom: '12px' }}>Confirmar Venta</h2>
                        <p style={{ color: 'var(--text-muted)', marginBottom: '20px' }}>
                            ¿Estás seguro de marcar estos <b>{animales.length} animales</b> como VENDIDOS? <br />
                            Comprador: <b>{selectedComprador}</b><br />
                            Fecha de salida: <b>{fechaVenta}</b> · Total: <b>{Math.round(totalKgVenta).toLocaleString('es-CO')} kg</b><br />
                            Esto creará un registro de pesaje de salida y los quitará del inventario activo.
                        </p>
                        {animales.some(a => a.advertencia_fecha) && (
                            <div
                                style={{
                                    backgroundColor: 'var(--warning-soft-bg)',
                                    border: '1px solid var(--warning-soft-border)',
                                    borderRadius: '8px',
                                    padding: '12px 14px',
                                    marginBottom: '20px',
                                    textAlign: 'left',
                                    fontSize: '0.85rem',
                                }}
                            >
                                <div
                                    style={{
                                        color: 'var(--warning)',
                                        fontWeight: 'bold',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        marginBottom: '4px',
                                    }}
                                >
                                    <AlertTriangle size={18} aria-hidden="true" /> Atención: Advertencia de Fechas
                                </div>
                                <div style={{ color: 'var(--text-main)', fontSize: '0.82rem' }}>
                                    Hay <b>{animales.filter(a => a.advertencia_fecha).length} animales</b> con pesajes registrados posteriores al <b>{fechaVenta}</b>. Asegúrate de que la fecha de salida sea la correcta antes de confirmar.
                                </div>
                            </div>
                        )}
                        <div className="trade-dialog-confirm-actions">
                            <button
                                type="button"
                                autoFocus
                                onClick={() => setShowConfirm(false)}
                                className="trade-dialog-cancel-btn"
                            >
                                Regresar
                            </button>
                            <button
                                type="button"
                                onClick={handleProcesarVenta}
                                style={{ backgroundColor: 'var(--error)' }}
                            >
                                Confirmar Venta
                            </button>
                        </div>
                    </div>
                )}
            </dialog>

            <div className="trade-header">
                <div className="trade-header-main">
                    <h1 className="title">
                        <Tag size={30} aria-hidden="true" /> Registrar Venta
                    </h1>
                    <p className="trade-subtitle">Salida rápida de animales en corral y registro de peso final.</p>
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
                </div>
            </div>

            <LicenseBlockedBanner
                licenciaInfo={licenciaInfo}
                onUpgradeClick={() => setShowUpsellModal(true)}
                expiredDetail="Puedes consultar tu historial y reportes de ventas, pero el registro de nuevas ventas de ganado se encuentra pausado hasta la renovación."
                overLimitDetail="Para registrar operaciones, actualiza tu suscripción."
            />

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

            {/* Cabecera colapsable de datos de venta */}
            {!configExpanded && selectedComprador ? (
                <div className="card trade-summary-chip-card">
                    <div className="trade-summary-chip-info">
                        <span className="trade-summary-chip-title">{selectedComprador}</span>
                        <span className="trade-summary-chip-meta">
                            {fechaVenta}
                            {observaciones ? ` · ${observaciones}` : ''}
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
                        <span className="trade-card-section-title">1. Datos de la Venta</span>
                        {selectedComprador && (!isCarnicero || observaciones.trim()) && (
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
                                <label htmlFor="sales-fecha">Fecha de Salida</label>
                                <div className="trade-date-wrap">
                                    <Calendar size={18} aria-hidden="true" className="trade-date-icon" />
                                    <input
                                        id="sales-fecha"
                                        type="date"
                                        min={MIN_GANADO_DATE}
                                        value={fechaVenta}
                                        onChange={e => handleFechaVentaChange(e.target.value)}
                                        className="trade-date-input"
                                        disabled={loading}
                                    />
                                </div>
                            </div>

                            <div className="trade-field--wide">
                                <div className="trade-label-row">
                                    <label htmlFor="sales-comprador">Comprador</label>
                                    {isOnline && !modoCampo && (
                                        <button
                                            type="button"
                                            onClick={handleQuickCreateComprador}
                                            className="trade-inline-create-btn"
                                        >
                                            <UserPlus size={13} aria-hidden="true" /> Nuevo
                                        </button>
                                    )}
                                </div>
                                <select
                                    id="sales-comprador"
                                    value={selectedComprador}
                                    onChange={e => {
                                        const val = e.target.value;
                                        setSelectedComprador(val);
                                        if (val && isMobile && !val.toLowerCase().includes('carnicero')) {
                                            setConfigExpanded(false);
                                            setTimeout(() => quickTagRef.current?.focus(), 60);
                                        }
                                    }}
                                    disabled={loading}
                                    required
                                >
                                    <option value="">Seleccione un Comprador...</option>
                                    {compradores.map(c => (
                                        <option key={c.id} value={c.nombre}>{c.nombre}</option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {(!isMobile || isCarnicero || showNoteField || observaciones) ? (
                            <div className="trade-form-row">
                                <div className="trade-field--full">
                                    <label htmlFor="sales-observaciones">
                                        Observaciones de la Venta{' '}
                                        {isCarnicero && (
                                            <span style={{ color: 'var(--error)', fontSize: '0.75rem' }}>
                                                (OBLIGATORIO PARA EMERGENCIA)
                                            </span>
                                        )}
                                    </label>
                                    <input
                                        id="sales-observaciones"
                                        type="text"
                                        placeholder={
                                            isCarnicero
                                                ? 'Especifique el motivo de la emergencia (ej: lesión, enfermedad)...'
                                                : 'Ej: Venta de lote para ceba, precio por kilo...'
                                        }
                                        value={observaciones}
                                        onChange={e => setObservaciones(e.target.value)}
                                        disabled={loading}
                                        required={isCarnicero}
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
                    </div>
                </div>
            )}

            {/* Captura rápida 1-a-1 para corral con búsqueda instantánea en RAM */}
            <form onSubmit={handleQuickAddAnimal} className="trade-quick-capture" aria-label="Agregar animal a venta">
                <div className="trade-quick-capture__header">
                    <span className="trade-card-section-title">2. Captura (1 a 1)</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {activeAnimals.length > 0 && (
                            <span className="trade-herd-count-badge">{activeAnimals.length} activos</span>
                        )}
                        {animales.length > 0 && (
                            <button type="button" onClick={handleReset} className="trade-reset-compact-btn" style={{ minHeight: '32px', padding: '4px 10px', fontSize: '0.75rem' }}>
                                <Trash2 size={13} aria-hidden="true" /> Reiniciar
                            </button>
                        )}
                    </div>
                </div>

                <div className="trade-quick-capture__grid">
                    <div className="trade-quick-capture__field">
                        <label htmlFor="sales-quick-chapeta">Nro. Chapeta</label>
                        <input
                            id="sales-quick-chapeta"
                            ref={quickTagRef}
                            type="text"
                            placeholder="Buscar chapeta..."
                            value={quickTag}
                            onChange={e => {
                                const val = e.target.value;
                                setQuickTag(val);
                                setQuickMatched(null);
                                if (quickCaptureError) setQuickCaptureError('');
                                const exact = findByTag(val);
                                if (exact && !alreadyInSaleSet.has(exact.numero_chapeta.toUpperCase())) {
                                    const built = buildAnimalVentaFromRaw(exact);
                                    setQuickMatched(built);
                                    if (built.peso_salida && isCarnicero) {
                                        setQuickWeight(built.peso_salida);
                                    }
                                }
                            }}
                            onKeyDown={async e => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const m = await validateQuickTagOnEnterOrBlur();
                                    if (m) quickWeightRef.current?.focus();
                                }
                            }}
                            autoCorrect="off"
                            autoCapitalize="characters"
                            spellCheck={false}
                            enterKeyHint="search"
                            style={{
                                marginBottom: 0,
                                borderColor: quickMatched ? 'var(--success)' : quickCaptureError ? 'var(--error)' : undefined,
                            }}
                        />
                    </div>

                    <div className="trade-quick-capture__field">
                        <label htmlFor="sales-quick-peso">Peso Salida (kg)</label>
                        <input
                            id="sales-quick-peso"
                            ref={quickWeightRef}
                            type="text"
                            inputMode="decimal"
                            enterKeyHint={isCarnicero ? 'next' : 'done'}
                            placeholder="Peso final"
                            value={quickWeight}
                            onChange={e => {
                                setQuickWeight(sanitizeDecimalInput(e.target.value));
                                if (quickCaptureError) setQuickCaptureError('');
                            }}
                            onKeyDown={e => {
                                if (e.key === 'Enter' && isCarnicero) {
                                    e.preventDefault();
                                    quickPriceRef.current?.focus();
                                }
                            }}
                            style={{ marginBottom: 0 }}
                        />
                    </div>

                    {isCarnicero && (
                        <div className="trade-quick-capture__field trade-quick-capture__field--full">
                            <label htmlFor="sales-quick-precio">Valor Venta ($)</label>
                            <div className="sales-price-wrap">
                                <span aria-hidden="true" className="sales-price-prefix">$</span>
                                <input
                                    id="sales-quick-precio"
                                    ref={quickPriceRef}
                                    type="text"
                                    inputMode="numeric"
                                    enterKeyHint="done"
                                    placeholder="Precio Venta"
                                    value={quickPrice ? formatCurrency(quickPrice) : ''}
                                    onChange={e => {
                                        setQuickPrice(e.target.value.replace(/\D/g, ''));
                                        if (quickCaptureError) setQuickCaptureError('');
                                    }}
                                    className="sales-price-input"
                                />
                            </div>
                        </div>
                    )}
                </div>

                {/* Sugerencias instantáneas táctiles desde RAM */}
                {tagSuggestions.length > 0 && (
                    <div className="sales-suggestions-list" role="listbox" aria-label="Coincidencias de chapetas">
                        {tagSuggestions.map(item => (
                            <button
                                key={item.id}
                                type="button"
                                role="option"
                                onClick={() => selectQuickAnimal(item)}
                                className="sales-suggestion-chip"
                            >
                                <strong>#{item.numero_chapeta}</strong>
                                <span>
                                    {item.caracteristica ? `${item.caracteristica} · ` : ''}
                                    {item.ultimo_peso} kg · {item.nombre_propietario || 'Sin dueño'}
                                </span>
                            </button>
                        ))}
                    </div>
                )}

                {/* Preview de animal validado al instante */}
                {quickMatched && (
                    <div className="sales-quick-preview">
                        <CheckCircle2 size={16} color="var(--success)" aria-hidden="true" />
                        <span>
                            <strong>#{quickMatched.numero_chapeta}</strong>
                            {quickMatched.caracteristica ? ` · ${quickMatched.caracteristica}` : ''} · Último: <b>{quickMatched.ultimo_peso} kg</b> ·{' '}
                            {quickMatched.propietario || 'Sin marca'} · {quickMatched.potreroNombre || 'Sin potrero'}
                            {quickMatched.es_estimado ? ' (Peso estimado cargado)' : ''}
                        </span>
                    </div>
                )}

                {quickMatched?.advertencia_fecha && (
                    <div className="sales-field-warning" style={{ maxWidth: 'none' }}>
                        ⚠️ {quickMatched.advertencia_fecha}
                    </div>
                )}

                {quickCaptureError && (
                    <div role="alert" className="trade-inline-alert">{quickCaptureError}</div>
                )}

                <div className="trade-quick-capture__actions">
                    <button
                        type="submit"
                        className="trade-quick-capture__submit trade-quick-capture__submit--danger"
                        disabled={loading || validatingQuick}
                    >
                        <Plus size={18} aria-hidden="true" /> {validatingQuick ? 'Buscando...' : 'Agregar a Venta'}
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

            {showBulkGenerator && animales.length === 0 && (
                <form onSubmit={generarFilas} className="card trade-bulk-box">
                    <div className="trade-submit-row">
                        <div className="trade-field--count">
                            <label htmlFor="sales-cantidad">Cantidad Vendida (Planilla)</label>
                            <input
                                id="sales-cantidad"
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

            {animales.length > 0 && (
                <>
                    {animales.some(a => a.advertencia_fecha) && (
                        <div role="status" className="sales-date-alert">
                            <AlertTriangle size={24} color="var(--warning)" aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                            <div>
                                <div style={{ fontWeight: 'bold', color: 'var(--warning)', fontSize: '0.95rem' }}>
                                    ⚠️ Advertencia: Fecha de salida anterior al último pesaje
                                </div>
                                <div style={{ fontSize: '0.88rem', color: 'var(--text-main)', marginTop: '4px', lineHeight: '1.4' }}>
                                    Hay {animales.filter(a => a.advertencia_fecha).length} animal(es) con pesajes o registros posteriores a la fecha de salida (<strong>{fechaVenta}</strong>):
                                    <ul style={{ margin: '6px 0 0 16px', padding: 0 }}>
                                        {animales.filter(a => a.advertencia_fecha).map((a, idx) => (
                                            <li key={`${a.numero_chapeta}-${idx}`} style={{ color: 'var(--warning)', fontSize: '0.82rem' }}>
                                                Chapeta <strong>{a.numero_chapeta}</strong>: {a.advertencia_fecha}
                                            </li>
                                        ))}
                                    </ul>
                                    <div style={{ marginTop: '8px', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                                        Verifica la <strong>Fecha de Salida</strong> en el formulario superior para que los cálculos de ganancia y etapas no se distorsionen.
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                    <div className="glass-panel trade-table-panel">
                        <table className={`trade-table sales-table ${isCarnicero ? 'is-carnicero' : ''}`}>
                            <thead>
                                <tr>
                                    <th style={{ width: '60px' }}>#</th>
                                    <th>Chapeta</th>
                                    <th>Peso Salida (kg)</th>
                                    {isCarnicero && <th style={{ color: 'var(--error)', fontSize: '0.75rem' }}>VALOR VENTA ($)</th>}
                                    <th>Marca</th>
                                    <th style={{ width: '50px' }}><span className="trade-visually-hidden">Eliminar</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {animales.map((a, index) => {
                                    const tagTrimmed = a.numero_chapeta.trim().toUpperCase();
                                    const isDuplicateInList =
                                        tagTrimmed !== '' &&
                                        animales.filter(item => item.numero_chapeta.trim().toUpperCase() === tagTrimmed).length > 1;
                                    const finalError = isDuplicateInList ? 'Repetido en la lista' : a.error;

                                    return (
                                        <tr key={index}>
                                            <td className="trade-col-item" style={{ padding: '16px', color: 'var(--text-muted)' }}>
                                                <span className="mobile-hide">{index + 1}</span>
                                                <span className="trade-cell-label-tag">Animal #{animales.length - index}</span>
                                            </td>
                                            <td className="sales-col-chapeta" style={{ padding: '8px 16px' }}>
                                                <label htmlFor={`sales-chapeta-${index}`} className="trade-cell-label">Nro. Chapeta</label>
                                                <div className="sales-chapeta-row">
                                                    <input
                                                        id={`sales-chapeta-${index}`}
                                                        type="text"
                                                        placeholder="Chapeta"
                                                        value={a.numero_chapeta}
                                                        onChange={e => updateAnimalField(index, 'numero_chapeta', e.target.value)}
                                                        onBlur={() => void validarAnimal(index)}
                                                        onKeyDown={async e => {
                                                            if (e.key === 'Enter') {
                                                                e.preventDefault();
                                                                await validarAnimal(index);
                                                                document.getElementById(`sales-peso-${index}`)?.focus();
                                                            }
                                                        }}
                                                        autoCorrect="off"
                                                        autoCapitalize="characters"
                                                        spellCheck={false}
                                                        enterKeyHint="search"
                                                        aria-invalid={Boolean(finalError) || undefined}
                                                        className="sales-chapeta-input"
                                                        style={{
                                                            borderColor: finalError
                                                                ? 'var(--error)'
                                                                : a.advertencia_fecha
                                                                  ? 'var(--warning)'
                                                                  : a.validado
                                                                    ? 'var(--success)'
                                                                    : '',
                                                            backgroundColor: isDuplicateInList ? 'var(--error-soft-bg)' : 'var(--bg-input)',
                                                        }}
                                                    />
                                                    {a.validado && !isDuplicateInList && !a.advertencia_fecha && (
                                                        <CheckCircle2 size={20} color="var(--success)" aria-label="Chapeta validada" style={{ flexShrink: 0 }} />
                                                    )}
                                                    {a.validado && !isDuplicateInList && a.advertencia_fecha && (
                                                        <div style={{ color: 'var(--warning)', display: 'flex', alignItems: 'center', flexShrink: 0 }} title={a.advertencia_fecha}>
                                                            <AlertTriangle size={20} aria-hidden="true" />
                                                        </div>
                                                    )}
                                                    {finalError && (
                                                        <div style={{ color: 'var(--error)', display: 'flex', alignItems: 'center', flexShrink: 0 }} title={finalError}>
                                                            <AlertCircle size={20} aria-hidden="true" />
                                                        </div>
                                                    )}
                                                    {!a.validado && !finalError && a.numero_chapeta && (
                                                        <button
                                                            type="button"
                                                            onClick={() => void validarAnimal(index)}
                                                            className="btn-icon sales-validate-btn"
                                                            aria-label={`Validar chapeta ${index + 1}`}
                                                            title="Buscar y validar animal"
                                                        >
                                                            <Search size={16} aria-hidden="true" />
                                                        </button>
                                                    )}
                                                </div>
                                                {finalError && (
                                                    <div role="alert" className="sales-field-error">{finalError}</div>
                                                )}
                                                {a.advertencia_fecha && (
                                                    <div className="sales-field-warning">
                                                        ⚠️ Salida &lt; último pesaje ({a.ultima_fecha ? String(a.ultima_fecha).split('T')[0] : ''})
                                                    </div>
                                                )}
                                            </td>
                                            <td className="sales-col-peso" style={{ padding: '8px 16px' }}>
                                                <label htmlFor={`sales-peso-${index}`} className="trade-cell-label">Peso Salida (kg)</label>
                                                <div className="sales-peso-wrap">
                                                    <input
                                                        id={`sales-peso-${index}`}
                                                        type="text"
                                                        inputMode="decimal"
                                                        enterKeyHint="next"
                                                        placeholder="Peso final"
                                                        value={a.peso_salida}
                                                        onChange={e => updateAnimalField(index, 'peso_salida', sanitizeDecimalInput(e.target.value))}
                                                        className={`sales-peso-input ${a.es_estimado ? 'has-estimado' : ''}`}
                                                    />
                                                    {a.es_estimado && (
                                                        <div className="sales-estimado-badge">ESTIMADO</div>
                                                    )}
                                                </div>
                                            </td>
                                            {isCarnicero && (
                                                <td className="sales-col-precio" style={{ padding: '8px 16px' }}>
                                                    <label htmlFor={`sales-precio-${index}`} className="trade-cell-label">Valor Venta ($)</label>
                                                    <div className="sales-price-wrap">
                                                        <span aria-hidden="true" className="sales-price-prefix">$</span>
                                                        <input
                                                            id={`sales-precio-${index}`}
                                                            type="text"
                                                            inputMode="numeric"
                                                            placeholder="Precio Venta"
                                                            value={a.precio_venta ? formatCurrency(a.precio_venta) : ''}
                                                            onChange={e => {
                                                                const clean = e.target.value.replace(/\D/g, '');
                                                                updateAnimalField(index, 'precio_venta', clean);
                                                            }}
                                                            className="sales-price-input"
                                                            required={isCarnicero}
                                                        />
                                                    </div>
                                                </td>
                                            )}
                                            <td className="sales-col-marca" style={{ padding: '16px', fontSize: '0.9rem', color: 'var(--text-muted)' }}>
                                                <span className="trade-cell-label" style={{ marginBottom: '2px' }}>Marca</span>
                                                <span>
                                                    {a.propietario || '-'}
                                                    {a.caracteristica ? ` · ${a.caracteristica}` : ''}
                                                </span>
                                            </td>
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
                            totalKg={totalKgVenta}
                            avgKg={avgKgVenta}
                            extraLabel={isCarnicero && totalValorCarnicero > 0 ? `$ ${totalValorCarnicero.toLocaleString('es-CO')}` : undefined}
                            extraVariant="danger"
                            confirmLabel={`Vender (${animales.length})`}
                            loadingLabel="Procesando..."
                            onConfirm={handlePreconfirmar}
                            loading={loading}
                            variant="danger"
                        />
                    </div>
                </>
            )}

            {showReport && reportData && (
                <SalesReport
                    fincaNombre={userFincas.find(f => f.id_finca === fincaId)?.nombre_finca || 'Finca'}
                    fechaVenta={reportData.fecha}
                    animales={reportData.animales}
                    comprador={reportData.comprador}
                    observaciones={reportData.observaciones}
                    umbralAlto={umbralAlto}
                    umbralMedio={umbralMedio}
                    modoGanancia={modoGanancia}
                    onClose={() => setShowReport(false)}
                />
            )}

            {licenciaInfo && (
                <ModalUpsell
                    isOpen={showUpsellModal}
                    onClose={() => setShowUpsellModal(false)}
                    licenciaInfo={licenciaInfo}
                />
            )}
        </div>
    );
}
