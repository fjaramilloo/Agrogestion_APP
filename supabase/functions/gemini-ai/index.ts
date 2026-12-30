// @ts-nocheck
// supabase/functions/gemini-ai/index.ts
// Proxy seguro para Google Gemini AI:
// 1. Valida JWT del usuario autenticado.
// 2. Valida licencia activa (Plan Finca / Hacienda / SuperAdmin) y cuota mensual en BD.
// 3. Aplica límites de tamaño/tokens y fallback automático de modelos.

import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

let cachedKey = Deno.env.get("GEMINI_API_KEY") ?? "";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PAYLOAD_CHARS = 65000;
const MAX_OUTPUT_TOKENS = 1500;

async function getGeminiKey(serviceClient: any): Promise<string> {
  if (cachedKey) return cachedKey;
  try {
    if (serviceClient) {
      const { data, error } = await serviceClient.rpc("get_service_gemini_key");
      if (!error && data) {
        cachedKey = data;
        return cachedKey;
      }
    }
  } catch (e) {
    console.error("[gemini-ai] Error al obtener key de vault:", e);
  }
  return cachedKey;
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // 1. Validar criptográficamente el JWT del usuario autenticado
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "No autorizado: se requiere sesión activa", code: "UNAUTHORIZED" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: "Configuración de servidor incompleta", code: "SERVER_CONFIG" }, 500);
    }

    const authClient = createClient(supabaseUrl, supabaseAnonKey || serviceRoleKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const { data: userData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !userData?.user) {
      return jsonResponse({ error: "No autorizado: token inválido o expirado", code: "UNAUTHORIZED" }, 401);
    }

    // 2. Leer y validar tamaño del cuerpo
    const rawBody = await req.text();
    if (rawBody.length > MAX_PAYLOAD_CHARS) {
      return jsonResponse({ error: "La consulta es demasiado larga. Intenta resumirla un poco.", code: "PAYLOAD_TOO_LARGE" }, 413);
    }

    const body = JSON.parse(rawBody || "{}");
    const {
      contents,
      systemInstruction,
      generationConfig = {},
      model = "gemini-2.5-flash-lite",
      fincaId = null,
      step = "query",
    } = body;

    if (!contents) {
      return jsonResponse({ error: "Parámetro 'contents' es requerido", code: "BAD_REQUEST" }, 400);
    }

    // 3. Validar licencia activa y cuota mensual en servidor (atómico en PostgreSQL)
    const serviceClient = createClient(supabaseUrl, serviceRoleKey);
    const safeFincaId = typeof fincaId === "string" && UUID_REGEX.test(fincaId) ? fincaId : null;
    const incrementarConsulta = step !== "interpret";

    const { data: quota, error: quotaError } = await serviceClient.rpc("consumir_cuota_ai", {
      p_user_id: userData.user.id,
      p_finca_id: safeFincaId,
      p_incrementar_consulta: incrementarConsulta,
    });

    if (quotaError) {
      console.error("[gemini-ai] Error validando cuota:", quotaError);
      return jsonResponse({ error: "No se pudo validar tu licencia en este momento.", code: "QUOTA_CHECK_ERROR" }, 500);
    }

    if (!quota?.allowed) {
      const reason = quota?.reason ?? "sin_acceso";
      if (reason === "plan_demo") {
        return jsonResponse(
          {
            error: "AgroBot IA está disponible únicamente en Plan Finca y Plan Hacienda.",
            code: "PLAN_DEMO",
            usage: quota,
          },
          403
        );
      }
      if (reason === "licencia_vencida") {
        return jsonResponse(
          {
            error: "Tu licencia está vencida. Renueva tu plan para volver a usar AgroBot IA.",
            code: "LICENCIA_VENCIDA",
            usage: quota,
          },
          403
        );
      }
      if (reason === "cuota_excedida") {
        return jsonResponse(
          {
            error: `Has alcanzado el límite mensual de ${quota?.limit ?? 150} consultas IA de tu plan. Tu cupo se renueva el 1.° del próximo mes.`,
            code: "QUOTA_EXCEEDED",
            usage: quota,
          },
          429
        );
      }
      return jsonResponse(
        { error: "No tienes acceso autorizado al servicio de IA.", code: "FORBIDDEN", usage: quota },
        403
      );
    }

    // 4. Obtener clave de Gemini
    const apiKey = await getGeminiKey(serviceClient);
    if (!apiKey) {
      return jsonResponse({ error: "Servicio de IA no configurado en el servidor", code: "MISSING_KEY" }, 500);
    }

    // 5. Normalizar contents para la API de Gemini
    let formattedContents;
    if (typeof contents === "string") {
      formattedContents = [{ role: "user", parts: [{ text: contents }] }];
    } else if (Array.isArray(contents)) {
      formattedContents = contents.slice(-14).map((c: any) => {
        if (c.parts) return c;
        return {
          role: c.role === "model" ? "model" : "user",
          parts: [{ text: String(c.text ?? "") }],
        };
      });
    } else {
      formattedContents = [contents];
    }

    const safeGenConfig: Record<string, unknown> = { ...generationConfig };
    const reqMaxTokens = Number(safeGenConfig.maxOutputTokens);
    safeGenConfig.maxOutputTokens =
      Number.isFinite(reqMaxTokens) && reqMaxTokens > 0
        ? Math.min(Math.round(reqMaxTokens), MAX_OUTPUT_TOKENS)
        : 1000;

    const payload: Record<string, unknown> = {
      contents: formattedContents,
      generationConfig: safeGenConfig,
    };

    if (systemInstruction) {
      payload.system_instruction = {
        parts: [{ text: String(systemInstruction) }],
      };
    }

    // 6. Lista blanca + cadena de fallback real (evita 404/429/503)
    const ALLOWED_MODELS = new Set([
      "gemini-2.5-flash-lite",
      "gemini-2.5-flash",
      "gemini-2.0-flash",
      "gemini-3.5-flash-lite",
      "gemini-3.6-flash",
    ]);
    const primaryModel =
      typeof model === "string" && ALLOWED_MODELS.has(model)
        ? model
        : "gemini-2.5-flash-lite";

    const fallbackChain = Array.from(
      new Set([primaryModel, "gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash"])
    );

    async function callGemini(selectedModel: string) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:generateContent?key=${apiKey}`;
      return await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }

    let geminiRes: Response | null = null;
    let usedModel = primaryModel;

    for (const candidateModel of fallbackChain) {
      usedModel = candidateModel;
      geminiRes = await callGemini(candidateModel);
      if (geminiRes.ok) break;
      if (geminiRes.status === 404 || geminiRes.status === 429 || geminiRes.status === 503) {
        console.warn(`[gemini-ai] Modelo ${candidateModel} devolvió ${geminiRes.status}. Probando siguiente fallback...`);
        continue;
      }
      break;
    }

    if (!geminiRes) {
      throw new Error("No se obtuvo respuesta de Gemini API");
    }

    const geminiData = await geminiRes.json();

    if (!geminiRes.ok) {
      const errorMsg = geminiData?.error?.message ?? `Error ${geminiRes.status} de Gemini API`;
      throw new Error(errorMsg);
    }

    const candidate = geminiData.candidates?.[0];
    const text = candidate?.content?.parts?.[0]?.text ?? "";

    return jsonResponse(
      {
        text,
        candidates: geminiData.candidates,
        model: usedModel,
        usage: {
          plan: quota.plan,
          used: quota.used,
          limit: quota.limit,
          remaining: quota.remaining,
          periodo: quota.periodo,
        },
      },
      200
    );
  } catch (err: any) {
    console.error("[gemini-ai] ERROR:", err?.message || err);
    return jsonResponse({ error: err?.message || "Error interno en servicio de IA" }, 500);
  }
});
