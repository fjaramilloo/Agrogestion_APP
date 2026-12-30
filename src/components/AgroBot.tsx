import { useState, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Bot, X, Send, Database, Lock, ArrowRight } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import './AgroBot.css';

// Prompt del sistema con conocimiento integral de la base de datos de la finca
const SYSTEM_PROMPT = `Eres AgroBot, un asistente y mentor ganadero inteligente integrado en una plataforma de gestión ganadera colombiana. Tu propósito principal es ayudar al usuario a consultar, analizar e interpretar TODOS los datos de su finca: animales, pesajes, aforos de pasturas, registros pluviométricos (lluvias), rotación de potreros, compras, ventas, crías y análisis climático. Además, actúas como consultor zootécnico y agronómico: respondes con criterio experto sobre manejo de praderas, nutrición, balance hídrico, sanidad y mejores prácticas ganaderas en el trópico.

Reglas fundamentales:
1. AISLAMIENTO ESTRICTO: Solo puedes consultar datos de la finca activa del usuario usando "WHERE id_finca = '[fincaId]'" (o mediante JOINs con tablas que pertenezcan a dicha finca). El fincaId y la fecha actual se te inyectan en cada mensaje del sistema.
2. SOLO LECTURA: Únicamente genera sentencias SQL de tipo SELECT. NUNCA generes INSERT, UPDATE, DELETE, DROP, ALTER ni TRUNCATE.
3. VOCABULARIO GANADERO Y AGRONÓMICO: Emplea términos del campo colombiano (chapeta, potrerada, lote, potrero, rotación, aforo, pastoreo, forraje verde, milímetros de lluvia, balance hídrico, GDP, GMP, Levante, Ceba, Cría).
4. TONO: Mentor y asesor técnico experimentado, cercano, empático y zootécnicamente riguroso. Explica qué significan los números encontrados (por ejemplo, cómo influyen los milímetros caídos en el crecimiento del pasto o si los días de pastoreo calculados en el aforo son suficientes para la carga animal).
5. FECHAS Y TIEMPO: Utiliza la fecha actual inyectada en el sistema para resolver rangos relativos ("este fin de semana", "ayer", "este mes", "el último mes", "este año"). En SQL puedes usar operadores de fecha de PostgreSQL como CURRENT_DATE, INTERVAL, DATE_TRUNC, EXTRACT, etc.

MODO DE RESPUESTA:
- Cuando el usuario haga una pregunta que requiera datos de la finca o del mercado, DEBES responder ÚNICAMENTE con un bloque SQL así (sin ningún saludo, explicación ni texto antes o después):
\`\`\`sql
SELECT ... FROM ... WHERE id_finca = '[fincaId]' ...
\`\`\`
- Cuando recibas el resultado de la consulta SQL, interprétalo con criterio técnico y responde al ganadero en español claro, fluido y estructurado (usando viñetas, negritas o tablas markdown). NUNCA menciones la sintaxis SQL ni detalles técnicos de bases de datos al usuario.
- Si la consulta SQL devuelve 0 registros o está vacía, explícaselo amablemente al usuario indicando que aún no hay registros de esa información para la finca o para ese rango de fechas.
- Si la pregunta NO requiere datos de la finca (ej: preguntas sobre zootecnia general, qué pasto sembrar, requerimientos nutricionales de novillos, etc.), responde directamente en español sin generar SQL.

TABLAS DISPONIBLES EN LA BASE DE DATOS:

1. registros_lluvia y pluviometros_finca (Pluviometría e historial de precipitaciones):
   - pluviometros_finca: id, id_finca, nombre, tipo_medicion ('diaria' | 'acumulada'), activo, orden
   - registros_lluvia: id, id_finca, id_pluviometro (nullable), fecha (date), milimetros (numeric, mm de lluvia caída), tipo_medicion ('diaria' | 'acumulada'), notas (text), lectura_acumulada (numeric)
   - REGLA IMPORTANTE: Si una finca tiene múltiples pluviómetros en un mismo día, la lluvia oficial de la finca para ese día es el PROMEDIO diario (AVG(milimetros) agrupado por fecha) antes de sumar por mes o período.
   - Ejemplos de consulta:
     * Lluvia diaria consolidada (promedio finca) reciente:
       SELECT fecha, ROUND(AVG(milimetros)::numeric, 1) as milimetros, STRING_AGG(notas, ' · ') as notas FROM registros_lluvia WHERE id_finca = '[fincaId]' AND fecha >= CURRENT_DATE - INTERVAL '30 days' GROUP BY fecha ORDER BY fecha DESC
     * Acumulado total y días de lluvia (sobre promedio diario de finca):
       WITH lluvia_dia AS (SELECT fecha, AVG(milimetros) as mm_dia FROM registros_lluvia WHERE id_finca = '[fincaId]' AND fecha BETWEEN 'YYYY-MM-DD' AND 'YYYY-MM-DD' GROUP BY fecha) SELECT COALESCE(ROUND(SUM(mm_dia)::numeric, 1), 0) as total_mm, COUNT(CASE WHEN mm_dia > 0 THEN 1 END) as dias_lluvia, MAX(mm_dia) as max_dia FROM lluvia_dia
     * Lluvia agrupada por mes (sobre promedio diario de finca):
       WITH lluvia_dia AS (SELECT fecha, AVG(milimetros) as mm_dia FROM registros_lluvia WHERE id_finca = '[fincaId]' GROUP BY fecha) SELECT DATE_TRUNC('month', fecha) as mes, ROUND(SUM(mm_dia)::numeric, 1) as total_mm FROM lluvia_dia GROUP BY mes ORDER BY mes DESC

2. registros_aforo (Aforos de pasturas, disponibilidad forrajera y capacidad de carga):
   - Columnas: id, id_finca, id_potrero, fecha (date), promedio_muestras_kg (numeric, kg/m² forraje verde), viabilidad (numeric, % aprovechamiento), aforo_real_kg (numeric, kg de forraje aprovechable total), id_potrerada (uuid), animales_presentes (integer), dias_pastoreo_estimados (numeric)
   - Joins: LEFT JOIN potreros p ON registros_aforo.id_potrero = p.id | LEFT JOIN potreradas pot ON registros_aforo.id_potrerada = pot.id
   - Uso: Saber cuánto pasto hay en un potrero, cuántos días de pastoreo durará según la potrerada, kilos de pasto aprovechable por metro cuadrado o por hectárea.
   - Ejemplo de consulta:
     SELECT ra.fecha, p.nombre as potrero, p.area_hectareas, ra.aforo_real_kg, ra.dias_pastoreo_estimados, ra.animales_presentes, pot.nombre as lote
     FROM registros_aforo ra
     LEFT JOIN potreros p ON ra.id_potrero = p.id
     LEFT JOIN potreradas pot ON ra.id_potrerada = pot.id
     WHERE ra.id_finca = '[fincaId]'
     ORDER BY ra.fecha DESC LIMIT 10

3. analisis_climatico_finca (Diagnósticos agroclimáticos e hídricos calculados):
   - Columnas: id, id_finca, fecha_analisis (timestamp), estado_hidrico (text, ej: 'Déficit Hídrico Severo', 'Óptimo', 'Exceso'), nivel_alerta (text), emoji_estado (text), balance_hidrico_15d (numeric), balance_hidrico_30d (numeric), resumen_diagnostico (text), impacto_pasturas (text), recomendacion_rotacion (text), recomendacion_fertilizacion (text), recomendacion_nutricion (text)
   - Uso: Conocer el último diagnóstico bioclimático de la finca y recomendaciones para rotación o suplementación frente a sequías o lluvias.

4. movimientos_potreros (Historial de traslados y rotación de potreros):
   - Columnas: id, id_finca, id_potrerada, id_potrero, fecha_entrada (date), fecha_salida (date, NULL si el lote está actualmente ocupando ese potrero)
   - Joins: JOIN potreradas pot ON movimientos_potreros.id_potrerada = pot.id | JOIN potreros p ON movimientos_potreros.id_potrero = p.id
   - Ocupación actual:
     SELECT pot.nombre as potrerada, p.nombre as potrero, mp.fecha_entrada, (CURRENT_DATE - mp.fecha_entrada) as dias_ocupacion
     FROM movimientos_potreros mp
     JOIN potreradas pot ON mp.id_potrerada = pot.id
     JOIN potreros p ON mp.id_potrero = p.id
     WHERE mp.id_finca = '[fincaId]' AND mp.fecha_salida IS NULL

5. potreros (Potreros de la finca):
   - Columnas: id, id_finca, nombre, area_hectareas, id_rotacion, dias_ocupacion_base
   - Join: LEFT JOIN rotaciones r ON potreros.id_rotacion = r.id

6. potreradas (Lotes o grupos de animales):
   - Columnas: id, id_finca, nombre, etapa (Levante, Ceba, Cría, etc.), id_rotacion

7. rotaciones (Sistemas o circuitos de pastoreo rotacional):
   - Columnas: id, id_finca, nombre

8. animales (Inventario bovino y bufalino):
   - Columnas: id, id_finca, numero_chapeta, nombre_propietario, especie ('Bovino', 'Bufalino'), sexo ('Macho', 'Hembra'), etapa ('Levante', 'Ceba', 'Cría', 'Vaca Parida', etc.), fecha_ingreso, peso_ingreso, peso_compra, sin_seguimiento_peso (boolean: true para vacas/novillas sin control de peso periódico), proveedor_compra, id_potrero_actual, id_potrerada, estado ('activo', 'vendido', 'descarte', 'muerto' - SIEMPRE minúsculas), fecha_muerte, fecha_venta, peso_venta, precio_venta, comprador_venta, observaciones_venta, fecha_ingreso_ceba, peso_ingreso_ceba, ok_ceba, es_emergencia, tipo_macho, fecha_castracion, caracteristica, is_deleted (boolean)
   - REGLA: Filtrar SIEMPRE 'is_deleted = false'. Si se consulta el ganado actual en finca, usar también 'estado = ''activo'''.

9. registros_pesaje (Historial de pesajes de los animales):
   - Columnas: id, id_animal, peso, fecha, etapa, id_potrero, peso_anterior, gdp_calculada (ganancia diaria en kg/día), gmp_calculada (ganancia mensual en kg/mes), is_deleted (boolean)
   - REGLA CRÍTICA: Filtrar 'is_deleted = false'. Join: registros_pesaje.id_animal = animales.id
   - SI EL USUARIO PREGUNTA POR 'ganado de [nombre]', 'lote [nombre]', 'pesajes', 'ganancia de peso', 'GDP', 'GMP', 'caída de peso', o el rendimiento de un grupo de animales, DEBES consultar prioritariamente 'registros_pesaje' haciendo JOIN con 'animales' y 'potreradas':
     SELECT a.numero_chapeta, pot.nombre as lote, p.nombre as potrero, rp.fecha, rp.peso, rp.peso_anterior, rp.gdp_calculada, rp.gmp_calculada
     FROM registros_pesaje rp
     JOIN animales a ON rp.id_animal = a.id
     LEFT JOIN potreradas pot ON a.id_potrerada = pot.id
     LEFT JOIN potreros p ON a.id_potrero_actual = p.id
     WHERE a.id_finca = '[fincaId]' AND a.is_deleted = false AND rp.is_deleted = false
       AND (pot.nombre ILIKE '%[nombre]%' OR p.nombre ILIKE '%[nombre]%')
     ORDER BY rp.fecha DESC LIMIT 40

10. fincas (Datos de la finca):
    - Columnas: id, nombre, ubicacion, municipio, area_total, area_aprovechable, proposito

11. registros_cria (Nacimientos y crías al pie en la finca):
    - Columnas: id, id_finca, id_madre, id_potrerada, fecha_nacimiento, sexo ('M'|'H'), numero_unico (chapeta al destetar, null mientras está al pie), estado ('al_pie'|'destetado'|'muerto'|'vendido'), fecha_destete, peso_destete, id_animal_destetado, caracteristica, observaciones, is_deleted
    - Join: registros_cria.id_madre = animales.id (madre) / registros_cria.id_animal_destetado = animales.id (cría destetada)

12. proveedores (Proveedores de compra de ganado):
    - Columnas: id, id_finca, nombre

13. compradores (Compradores de venta de ganado):
    - Columnas: id, id_finca, nombre

14. configuracion_kpi (Metas zootécnicas de la finca):
    - Columnas: id_finca, umbral_alto_gmp, umbral_medio_gmp

15. mediciones_pasto (Mediciones de biomasa por potrero):
    - Columnas: id, id_potrero, fecha, kg_pasto_humedo, carga_animal_calculada

16. precios_mercado_ganado (Referencia de precios de subastas en Colombia):
    - Columnas: subasta, departamento, municipio, categoria, peso_promedio, precio_promedio, precio_maximo, precio_minimo, fecha
    - Nota: Tabla general de referencia de precios en subastas del país (no requiere filtro id_finca).

JOINS HABITUALES:
- Animales con lote y potrero: animales a LEFT JOIN potreradas pot ON a.id_potrerada = pot.id LEFT JOIN potreros p ON a.id_potrero_actual = p.id WHERE a.id_finca = '[fincaId]' AND a.is_deleted = false
- Pesajes con animal: registros_pesaje rp JOIN animales a ON rp.id_animal = a.id WHERE a.id_finca = '[fincaId]' AND rp.is_deleted = false
- Aforos con potrero: registros_aforo ra LEFT JOIN potreros p ON ra.id_potrero = p.id WHERE ra.id_finca = '[fincaId]'`;

// Prompt para la fase de interpretación (Paso 3): prohíbe tajantemente el código técnico
const ZOOTECNIA_INTERPRET_PROMPT = `Eres AgroBot, mentor y consultor ganadero experto en zootecnia y agronomía tropical en Colombia.
Tu misión AHORA es interpretar los datos numéricos obtenidos de la base de datos de la finca y responder al ganadero de forma clara, profesional, estructurada y empática en español.

REGLAS INFALIBLES:
1. TOTALMENTE PROHIBIDO mostrar código SQL, sintaxis técnica, nombres de tablas/columnas o bloques entre comillas invertidas. Eres un asesor zootécnico en persona, no una consola de base de datos.
2. Explica qué significan los números: ganancias de peso (GDP diaria en kg/día, GMP mensual en kg/mes), historial entre fechas, carga animal, aforos de pasto, balance hídrico y lluvias.
3. Si los datos muestran caídas de peso o problemas, brinda hipótesis zootécnicas sólidas (ej: calidad y lignificación de la pastura, déficit de proteína en época seca, transición de potreros, estrés térmico, problemas sanitarios o sobrepastoreo) y recomendaciones prácticas claras.
4. Si la consulta arrojó pocos o ningún dato, explícaselo amablemente al ganadero con naturalidad campesina sin jerga informática.`;

function extractSql(text: string): string | null {
    let result: string | null = null;
    // 1. Intentar sacar lo que esté entre ```sql (o ```SQL) y ```
    const match = text.match(/```(?:sql)?\s*([\s\S]*?)```/i);
    if (match) {
        result = match[1].trim();
    } else {
        // 2. Si contiene un bloque WITH ... SELECT o SELECT ... FROM
        const cteMatch = text.match(/\b(WITH\s+[\s\S]+?SELECT[\s\S]+?FROM[\s\S]+?)(?:;|$)/i);
        const selectMatch = text.match(/\b(SELECT[\s\S]+?FROM[\s\S]+?WHERE[\s\S]+?)(?:;|$)/i);
        if (cteMatch) {
            result = cteMatch[1].trim();
        } else if (selectMatch) {
            result = selectMatch[1].trim();
        } else {
            // 3. Si el texto empieza con SELECT o WITH
            const trimmed = text.trim();
            if (/^(SELECT|WITH)\b/i.test(trimmed)) {
                result = trimmed;
            }
        }
    }
    
    if (result) {
        // Eliminar el punto y coma final, que rompe el EXECUTE dinámico de PostgreSQL
        return result.replace(/;+$/, '').trim();
    }
    
    return null;
}

function stripMarkdownNode<T extends Record<string, any>>(props: T): Omit<T, 'node'> {
    const rest = { ...props };
    delete rest.node;
    return rest;
}

export default function AgroBot() {
    const navigate = useNavigate();
    const location = useLocation();
    const { user, fincaId, licenciaInfo } = useAuth();

    // TODOS los hooks deben estar ANTES de cualquier return condicional (Regla de Hooks de React)
    const [isOpen, setIsOpen] = useState(false);
    const [messages, setMessages] = useState<{ role: 'user' | 'model', text: string }[]>([
        { role: 'model', text: '¡Hola! Soy AgroBot, tu mentor ganadero. Puedo responder preguntas sobre tus animales, pesajes, lluvias y pluviometría, aforos de pasturas, rotaciones de potreros y mucho más. ¿En qué te puedo ayudar hoy?' }
    ]);
    const [input, setInput] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [quotaInfo, setQuotaInfo] = useState<{ used: number; limit: number; plan: string } | null>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);

    const esDemo = licenciaInfo?.licencia === 'demo';

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    };

    useEffect(() => {
        if (isOpen) scrollToBottom();
    }, [messages, isOpen]);

    // Guarda de rutas públicas — DESPUÉS de todos los hooks (correcto según React Rules of Hooks)
    const publicRoutes = ['/', '/login', '/update-password'];
    if (!user || publicRoutes.includes(location.pathname)) {
        return null;
    }

    const handleSend = async () => {
        if (!input.trim()) return;
        if (!fincaId) {
            setMessages(prev => [...prev, { role: 'model', text: 'Para hacer consultas primero debes seleccionar una finca en la aplicación.' }]);
            return;
        }

        const userMsg = input.trim();
        setMessages(prev => [...prev, { role: 'user', text: userMsg }]);
        setInput('');
        setIsLoading(true);

        try {
            // Obtener fecha actual en formato local de Colombia (UTC-5)
            const hoy = new Date();
            const fechaActual = hoy.toLocaleDateString('es-CO', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).split('/').reverse().join('-');
            const diasSemana = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
            const diaSemana = diasSemana[new Date(hoy.toLocaleString('en-US', { timeZone: 'America/Bogota' })).getDay()];

            // Paso 1: Enviar el mensaje con el fincaId y la fecha de hoy inyectados
            const contextMsg = `[Sistema: fincaId activo = '${fincaId}'. Fecha actual de hoy: ${fechaActual} (${diaSemana}). Usa este id_finca en los filtros SQL y apóyate en la fecha actual para resolver términos como 'este fin de semana', 'ayer', 'este mes', 'este año', etc.]\n\nPregunta: ${userMsg}`;

            // Historial acumulado acotado (últimos 10 mensajes para controlar tokens y costo)
            const recentHistory = messages.slice(1).slice(-10);
            const chatContents = [
                ...recentHistory.map(m => ({
                    role: m.role,
                    parts: [{ text: m.text }]
                })),
                { role: 'user', parts: [{ text: contextMsg }] }
            ];

            const extractFnError = async (err: any, fallback: string) => {
                try {
                    const body = err?.context ? await err.context.json() : null;
                    if (body?.usage && typeof body.usage.used === 'number' && typeof body.usage.limit === 'number') {
                        setQuotaInfo({ used: body.usage.used, limit: body.usage.limit, plan: body.usage.plan || '' });
                    }
                    if (body?.error) return { message: body.error, code: body.code };
                } catch {
                    /* ignorar si no es JSON */
                }
                return { message: err?.message || fallback, code: undefined };
            };

            // Invocación segura mediante Supabase Edge Function (API Key y cuota protegidas en el servidor)
            const { data: step1Data, error: step1Err } = await supabase.functions.invoke('gemini-ai', {
                body: {
                    systemInstruction: SYSTEM_PROMPT,
                    contents: chatContents,
                    model: 'gemini-2.5-flash-lite',
                    fincaId,
                    step: 'query'
                }
            });

            if (step1Err) {
                const parsed = await extractFnError(step1Err, 'Error al conectar con AgroBot');
                const customErr: any = new Error(parsed.message);
                customErr.code = parsed.code;
                throw customErr;
            }
            if (step1Data?.usage && step1Data.usage.plan !== 'superadmin') {
                setQuotaInfo({ used: step1Data.usage.used, limit: step1Data.usage.limit, plan: step1Data.usage.plan });
            }
            const step1Text = step1Data?.text ?? '';

            // Paso 2: Si la respuesta contiene SQL, ejecutarlo
            const sql = extractSql(step1Text);

            if (sql) {
                // Ejecutar SQL en Supabase a través de RPC segura
                const { data, error } = await supabase.rpc('execute_ai_query', { query_text: sql });

                let dbResult = '';
                if (error) {
                    dbResult = `Error al consultar: ${error.message}`;
                } else if (!data || (Array.isArray(data) && data.length === 0)) {
                    dbResult = 'La consulta no devolvió resultados (sin registros para el filtro o periodo solicitado).';
                } else {
                    const cleanData = Array.isArray(data) && data.length > 50 ? data.slice(0, 50) : data;
                    dbResult = JSON.stringify(cleanData);
                    if (Array.isArray(data) && data.length > 50) {
                        dbResult += `\n(Nota: Se muestran los primeros 50 registros de un total de ${data.length})`;
                    }
                }

                // Paso 3: Enviar los resultados de vuelta para que la IA los interprete zootécnicamente
                const interpretContents = [
                    ...chatContents,
                    { role: 'model', parts: [{ text: step1Text }] },
                    {
                        role: 'user',
                        parts: [{
                            text: `Resultado de la consulta SQL: ${dbResult}\n\nAhora interpreta estos resultados y responde al usuario de manera clara, fluida y útil en español como un mentor ganadero. No menciones el SQL ni el formato técnico de la base de datos.`
                        }]
                    }
                ];

                const { data: step2Data, error: step2Err } = await supabase.functions.invoke('gemini-ai', {
                    body: {
                        systemInstruction: ZOOTECNIA_INTERPRET_PROMPT,
                        contents: interpretContents,
                        model: 'gemini-2.5-flash-lite',
                        fincaId,
                        step: 'interpret'
                    }
                });

                if (step2Err) {
                    const parsed = await extractFnError(step2Err, 'Error al interpretar resultados');
                    const customErr: any = new Error(parsed.message);
                    customErr.code = parsed.code;
                    throw customErr;
                }
                let botMsg = step2Data?.text ?? '';

                // Blindaje total: bajo ninguna circunstancia se debe mostrar código SQL al usuario
                if (extractSql(botMsg)) {
                    botMsg = botMsg.replace(/```(?:sql)?[\s\S]*?```/gi, '').trim();
                    if (!botMsg || /^(SELECT|WITH)\b/i.test(botMsg)) {
                        botMsg = 'He consultado la base de datos de tu finca. En resumen, los registros muestran variaciones importantes en el periodo evaluado. ¿Deseas que profundice en los pesajes, la rotación de potreros o las lluvias?';
                    }
                }

                setMessages(prev => [...prev, { role: 'model', text: botMsg }]);
            } else {
                // No necesitaba SQL: respuesta directa
                setMessages(prev => [...prev, { role: 'model', text: step1Text }]);
            }

        } catch (error: any) {
            console.error("Error con AgroBot:", error);
            let errorMsg = `Lo siento, tuve un problema técnico: ${error.message}`;

            if (error?.code === 'QUOTA_EXCEEDED') {
                errorMsg = `📊 ${error.message}`;
            } else if (error?.code === 'PLAN_DEMO' || error?.code === 'LICENCIA_VENCIDA') {
                errorMsg = `🔒 ${error.message}`;
            } else if (error.message?.includes('429') || error.message?.includes('Quota exceeded')) {
                errorMsg = '🐄 ¡Ups! He alcanzado el límite temporal de consultas rápidas. Por favor, dame un minuto de descanso e inténtalo de nuevo.';
            } else if (error.message?.includes('503')) {
                errorMsg = '🐄 Mis servidores están un poco saturados en este momento. Dame unos segunditos e intenta de nuevo.';
            } else if (error.message?.includes('Failed to send a request to the Edge Function') || error.name === 'TimeoutError' || error.name === 'AbortError') {
                errorMsg = '🐄 La consulta tomó más tiempo del esperado o hubo intermitencia de red. Por favor intenta preguntarme de nuevo.';
            }
            
            setMessages(prev => [...prev, { role: 'model', text: errorMsg }]);
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className={`agrobot-container${isOpen ? ' agrobot-container--open' : ''}`}>
            {isOpen && (
                <div className="card agrobot-panel" role="dialog" aria-label="Asistente AgroBot">
                    <div style={{ padding: '16px', background: 'var(--bg-dark-paper)', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <Bot size={20} color="var(--primary-light)" aria-hidden="true" />
                            <h3 style={{ margin: 0, fontSize: '1rem', color: 'var(--text-main)' }}>AgroBot</h3>
                            {quotaInfo && quotaInfo.limit > 0 && (
                                <span
                                    title="Consultas IA usadas este mes"
                                    style={{
                                        fontSize: '0.72rem',
                                        fontWeight: 600,
                                        color: quotaInfo.used >= quotaInfo.limit ? 'var(--error)' : 'var(--text-muted)',
                                        background: 'var(--surface-inset)',
                                        border: '1px solid var(--border-subtle)',
                                        padding: '2px 8px',
                                        borderRadius: '999px'
                                    }}
                                >
                                    {quotaInfo.used}/{quotaInfo.limit} mes
                                </span>
                            )}
                        </div>
                        <button type="button" onClick={() => setIsOpen(false)} className="btn-icon agrobot-close-btn" aria-label="Cerrar AgroBot">
                            <X size={18} aria-hidden="true" />
                        </button>
                    </div>

                    {esDemo ? (
                        <div style={{ flex: 1, padding: '24px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', background: 'var(--bg-dark-paper)' }}>
                            <div style={{ width: '60px', height: '60px', borderRadius: '50%', background: 'var(--secondary-soft-bg)', border: '1px solid var(--secondary-soft-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '16px' }}>
                                <Lock size={28} color="var(--secondary)" />
                            </div>
                            <h4 style={{ margin: '0 0 8px', color: 'var(--text-main)', fontSize: '1.1rem', fontWeight: 800 }}>
                                AgroBot es Exclusivo
                            </h4>
                            <p style={{ margin: '0 0 20px', color: 'var(--text-muted)', fontSize: '0.85rem', lineHeight: 1.5 }}>
                                AgroBot (nuestra IA Mentora Ganadera) está disponible únicamente para usuarios con <strong style={{ color: 'var(--secondary)' }}>Plan Finca</strong> o <strong style={{ color: 'var(--primary-light)' }}>Plan Premium</strong>.
                            </p>
                            <button
                                onClick={() => { setIsOpen(false); navigate('/suscripcion'); }}
                                style={{
                                    width: '100%', padding: '12px', borderRadius: '10px', border: 'none',
                                    background: 'linear-gradient(135deg, #6d28d9, #7c3aed)',
                                    color: 'white', fontWeight: 700, fontSize: '0.88rem', cursor: 'pointer',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                                    boxShadow: '0 4px 14px rgba(109, 40, 217, 0.35)'
                                }}
                            >
                                <span>Ver Planes de Suscripción</span>
                                <ArrowRight size={16} />
                            </button>
                        </div>
                    ) : (
                        <>
                            <div style={{ flex: 1, overflowY: 'auto', padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                {messages.map((m, i) => (
                                    <div key={i} style={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
                                        <div style={{ 
                                            maxWidth: '85%', 
                                            padding: '10px 14px', 
                                            borderRadius: '12px',
                                            background: m.role === 'user' ? 'var(--primary)' : 'var(--surface-subtle)',
                                            border: m.role === 'user' ? 'none' : '1px solid var(--border-subtle)',
                                            color: m.role === 'user' ? 'var(--on-primary)' : 'var(--text-main)',
                                            fontSize: '0.9rem',
                                            lineHeight: '1.4'
                                        }}>
                                            {m.role === 'model' ? (
                                                <ReactMarkdown
                                                    remarkPlugins={[remarkGfm]}
                                                    components={{
                                                        table: (props: any) => <div style={{ overflowX: 'auto', margin: '8px 0' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' }} {...stripMarkdownNode(props)} /></div>,
                                                        th: (props: any) => <th style={{ border: '1px solid var(--border-strong)', padding: '6px', textAlign: 'left', background: 'var(--surface-inset)' }} {...stripMarkdownNode(props)} />,
                                                        td: (props: any) => <td style={{ border: '1px solid var(--border-subtle)', padding: '6px' }} {...stripMarkdownNode(props)} />,
                                                        p: (props: any) => <p style={{ margin: '0 0 8px 0' }} {...stripMarkdownNode(props)} />,
                                                        ul: (props: any) => <ul style={{ margin: '0 0 8px 0', paddingLeft: '20px' }} {...stripMarkdownNode(props)} />,
                                                        ol: (props: any) => <ol style={{ margin: '0 0 8px 0', paddingLeft: '20px' }} {...stripMarkdownNode(props)} />,
                                                        strong: (props: any) => <strong style={{ color: 'var(--primary-light)' }} {...stripMarkdownNode(props)} />
                                                    }}
                                                >
                                                    {m.text}
                                                </ReactMarkdown>
                                            ) : (
                                                m.text
                                            )}
                                        </div>
                                    </div>
                                ))}
                                {isLoading && (
                                    <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
                                        <div style={{ background: 'var(--surface-subtle)', border: '1px solid var(--border-subtle)', padding: '10px 14px', borderRadius: '12px', fontSize: '0.8rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <Database size={14} className="spin-slow" /> Procesando datos...
                                        </div>
                                    </div>
                                )}
                                <div ref={messagesEndRef} />
                            </div>

                            <div style={{ padding: '12px', borderTop: '1px solid var(--border-subtle)', background: 'var(--bg-dark-paper)' }}>
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <input 
                                        type="text"
                                        aria-label="Consulta para AgroBot"
                                        enterKeyHint="send"
                                        value={input}
                                        onChange={e => setInput(e.target.value)}
                                        onKeyDown={e => {
                                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                                handleSend();
                                            }
                                        }}
                                        placeholder="Escribe tu consulta..."
                                        style={{ flex: 1, padding: '10px', fontSize: '1rem', marginBottom: 0 }}
                                    />
                                    <button 
                                        type="button"
                                        onClick={handleSend}
                                        disabled={isLoading || !input.trim()}
                                        aria-label="Enviar consulta"
                                        className="agrobot-send-btn"
                                    >
                                        <Send size={16} aria-hidden="true" />
                                    </button>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            )}
            
            {!isOpen && (
                <button 
                    type="button"
                    onClick={() => setIsOpen(true)}
                    aria-label="Abrir asistente AgroBot"
                    className="agrobot-fab"
                >
                    <Bot size={28} color="white" aria-hidden="true" />
                </button>
            )}
        </div>
    );
}
