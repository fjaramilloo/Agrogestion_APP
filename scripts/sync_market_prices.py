#!/usr/bin/env python3
"""
Sincronización semanal automática de precios de ganado para AgroGestión.

Fuentes:
  1. Central Ganadera (Medellín)  -> API JSON (Macho Cebado / MG) + por-clase.php (Subasta)
  2. Subastar (Montería)          -> app.subastar.com.co/precio/ (Clasificación PRIMERA, VE -> VH)
  3. Sugaberrío (Puerto Berrío y Aguachica) -> sugaberrio.co/pages/precio-del-ganado
  4. Suganar (Chigorodó)          -> Drive oficial (PDFs Sistema Subagan, prom. ponderado De 1)

Deduplicación estricta (doble capa):
  - Consulta primero qué claves (region, fecha_boletin, categoria_animal) ya existen en Supabase.
  - Inserta únicamente registros nuevos con ON CONFLICT (region, fecha_boletin, categoria_animal) DO NOTHING.

Uso:
  SUPABASE_DB_PASSWORD=... python3 scripts/sync_market_prices.py
  SUPABASE_DB_PASSWORD=... python3 scripts/sync_market_prices.py --dry-run
"""

import argparse
import io
import json
import os
import re
import sys
import urllib.request
from datetime import date, datetime, timedelta

import psycopg2
from pypdf import PdfReader

PROJECT_REF = "attusafghupkdkjkmxkd"
DEFAULT_DB_HOST = "aws-1-us-east-1.pooler.supabase.com"
DEFAULT_DB_PORT = 5432
DEFAULT_DB_USER = f"postgres.{PROJECT_REF}"

MONTHS_ES = {
    "ene": 1, "feb": 2, "mar": 3, "abr": 4, "may": 5, "jun": 6,
    "jul": 7, "ago": 8, "agt": 8, "sep": 9, "oct": 10, "nov": 11, "dic": 12,
}


def load_local_env():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    env = {}
    for fname in (".env.local", ".env"):
        fpath = os.path.join(root, fname)
        if os.path.exists(fpath):
            with open(fpath, "r", encoding="utf-8") as fh:
                for line in fh:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        k, v = line.split("=", 1)
                        env.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    return env


def parse_cop(raw: str) -> int:
    if not raw:
        return 0
    # Strip decimals like ".00" if comma is thousands separator (e.g. "9,300.00")
    s = str(raw).strip()
    if re.search(r",\d{3}\.\d{1,2}$", s):
        s = s.split(".")[0]
    digits = re.sub(r"[^\d]", "", s)
    return int(digits) if digits else 0


def valid_price(val: int) -> bool:
    return 3000 <= val <= 20000


def get_db_connection():
    local_env = load_local_env()
    password = os.environ.get("SUPABASE_DB_PASSWORD") or local_env.get("SUPABASE_DB_PASSWORD")
    if not password:
        raise RuntimeError("Falta la variable de entorno SUPABASE_DB_PASSWORD.")
    host = os.environ.get("SUPABASE_DB_HOST", DEFAULT_DB_HOST)
    port = int(os.environ.get("SUPABASE_DB_PORT", str(DEFAULT_DB_PORT)))
    user = os.environ.get("SUPABASE_DB_USER", DEFAULT_DB_USER)
    return psycopg2.connect(
        host=host,
        port=port,
        dbname="postgres",
        user=user,
        password=password,
        sslmode="require",
    )


def fetch_existing_keys(conn) -> tuple[set, dict]:
    """Devuelve el set de claves (region, fecha_iso, categoria) existentes y la última fecha por región."""
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT region, fecha_boletin::text, categoria_animal
            FROM precios_mercado_ganado
            WHERE fecha_boletin >= CURRENT_DATE - INTERVAL '60 days'
            """
        )
        existing = {(r, d, c) for r, d, c in cur.fetchall()}

        cur.execute(
            """
            SELECT region, MAX(fecha_boletin)::text
            FROM precios_mercado_ganado
            GROUP BY region
            """
        )
        latest_by_region = dict(cur.fetchall())
    return existing, latest_by_region


# ---------------------------------------------------------------------------
# 1. CENTRAL GANADERA (Medellín)
# ---------------------------------------------------------------------------
def scrape_central_ganadera(browser) -> list[tuple]:
    rows = []
    # A. Serie JSON oficial de Macho Cebado (MG)
    try:
        url = "https://centralganadera.com/resumen2/precios_datos.php?modo=serie&tipo=BOVINOS&sexo=MACHO&clasif=COMERCIAL"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        # Tomar las últimas 2 reuniones publicadas
        items = payload if isinstance(payload, list) else payload.get("datos", payload.get("data", []))
        for item in items[-2:]:
            prom = parse_cop(str(item.get("prom") or item.get("promedio") or 0))
            t_str = str(item.get("time") or item.get("fecha") or "")
            if valid_price(prom) and re.match(r"^\d{4}-\d{2}-\d{2}$", t_str):
                # En Central Ganadera `time` es el lunes previo a la publicación de la semana siguiente (+8 días = martes de la feria)
                pub_date = (date.fromisoformat(t_str) + timedelta(days=8)).isoformat()
                rows.append((pub_date, "medellin", "Central Ganadera", "MG", prom))
    except Exception as exc:
        print(f"⚠️  [Central Ganadera MG] Error: {exc}")

    # B. Resultados por Clase (Subasta Tradicional más reciente)
    try:
        page = browser.new_page()
        page.goto("https://centralganadera.com/resumen2/por-clase.php", wait_until="networkidle", timeout=30000)
        body_text = page.inner_text("body")
        m_dt = re.search(r"(\d{1,2})\s+de\s+([a-záéíóú]+)\s+de\s+(202\d)", body_text, re.I)
        sub_date = None
        if m_dt:
            mon = MONTHS_ES.get(m_dt.group(2).lower()[:3])
            if mon:
                sub_date = date(int(m_dt.group(3)), mon, int(m_dt.group(1))).isoformat()

        if sub_date:
            # Extraer filas de tablas de Subasta (De Primera)
            table_rows = page.evaluate(
                """() => {
                    const out = [];
                    document.querySelectorAll('table').forEach(tbl => {
                        const prev = tbl.previousElementSibling ? tbl.previousElementSibling.innerText : '';
                        const sec = (tbl.closest('section, div')?.innerText || prev).slice(0, 200);
                        tbl.querySelectorAll('tbody tr').forEach(tr => {
                            const cells = Array.from(tr.querySelectorAll('td')).map(td => td.innerText.trim());
                            if (cells.length >= 6) out.push({ sec, cells });
                        });
                    });
                    return out;
                }"""
            )
            buckets = {}
            for tr in table_rows:
                sec = tr["sec"].upper()
                if "REMATE" in sec or "SEGUNDA" in sec:
                    continue
                line = " ".join(tr["cells"]).upper()
                cat = None
                if "MACHO DE LEVANTE" in line:
                    cat = "ML"
                elif "MACHO DE CEBA" in line:
                    cat = "MC"
                elif "HEMBRA DE LEVANTE" in line:
                    cat = "HL"
                elif "HEMBRA DE VIENTRE" in line:
                    cat = "HV"
                elif "VACA HORRA" in line:
                    cat = "VH"
                elif "VACA PARIDA" in line or "ATADO" in line:
                    cat = "VP"
                if not cat:
                    continue
                # Buscar cantidad y promedio COP/kg
                nums = [parse_cop(c) for c in tr["cells"]]
                cant = next((n for n in nums if 1 <= n <= 2000), 0)
                proms = [n for n in nums if valid_price(n)]
                if cant > 0 and proms:
                    buckets.setdefault(cat, []).append((cant, proms[-1]))
            for cat, items in buckets.items():
                tot = sum(c for c, _ in items)
                if tot > 0:
                    avg_p = round(sum(c * p for c, p in items) / tot)
                    rows.append((sub_date, "medellin", "Central Ganadera", cat, avg_p))
        page.close()
    except Exception as exc:
        print(f"⚠️  [Central Ganadera Subasta] Error: {exc}")

    return rows


# ---------------------------------------------------------------------------
# 2. SUBASTAR (Montería)
# ---------------------------------------------------------------------------
def scrape_subastar_monteria(browser) -> list[tuple]:
    rows = []
    try:
        page = browser.new_page()
        page.goto("https://app.subastar.com.co/precio/", wait_until="networkidle", timeout=30000)
        # Seleccionar año actual y sede MONTERIA
        cur_year = str(date.today().year)
        if page.locator("#lstAnio").count() > 0:
            try:
                page.select_option("#lstAnio", label=cur_year)
                page.wait_for_timeout(1500)
            except Exception:
                pass
        if page.locator("#lstSede").count() > 0:
            sede_opts = page.locator("#lstSede option").evaluate_all(
                "els => els.map(e => ({ value: e.value, text: e.textContent.trim() }))"
            )
            monteria_opt = next((o for o in sede_opts if "MONTERIA" in o["text"].upper()), None)
            if monteria_opt:
                page.select_option("#lstSede", value=monteria_opt["value"])
                page.wait_for_timeout(1500)

        # Revisar los últimos 3 eventos con fecha
        ev_opts = page.locator("#lstEvento option").evaluate_all(
            "els => els.map(e => ({ value: e.value, text: e.textContent.trim() }))"
        )
        dated_evs = [o for o in ev_opts if re.search(r"\d{2}/\d{2}/\d{4}", o["text"])]
        for ev in dated_evs[:3]:
            page.select_option("#lstEvento", value=ev["value"])
            if page.locator("#btnConsultar, button[type='submit'], input[type='submit']").count() > 0:
                page.locator("#btnConsultar, button[type='submit'], input[type='submit']").first.click()
            page.wait_for_timeout(2000)
            m_dt = re.search(r"(\d{2})/(\d{2})/(\d{4})", ev["text"])
            if not m_dt:
                continue
            dt_str = date(int(m_dt.group(3)), int(m_dt.group(2)), int(m_dt.group(1))).isoformat()

            table_rows = page.evaluate(
                """() => Array.from(document.querySelectorAll('table tr')).map(tr =>
                    Array.from(tr.querySelectorAll('td, th')).map(c => c.innerText.trim())
                )"""
            )
            in_primera = False
            for cells in table_rows:
                joined = " ".join(cells).upper()
                if "PRIMERA" in joined:
                    in_primera = True
                elif "SEGUNDA" in joined:
                    in_primera = False
                    continue
                if not in_primera or len(cells) < 5:
                    continue
                tipo = next((c.upper() for c in cells[:3] if c.upper() in ("ML", "MC", "MG", "HL", "HV", "VE", "VH", "VP")), None)
                if not tipo:
                    continue
                cat = "VH" if tipo == "VE" else tipo
                # P. Promedio suele ser la 4ta columna numérica válida en COP/kg (tras Cantidad, Max, Min)
                kg_prices = [parse_cop(c) for c in cells if valid_price(parse_cop(c))]
                if len(kg_prices) >= 3:
                    rows.append((dt_str, "monteria", "Subastar", cat, kg_prices[2]))
        page.close()
    except Exception as exc:
        print(f"⚠️  [Subastar Montería] Error: {exc}")
    return rows


# ---------------------------------------------------------------------------
# 3. SUGABERRÍO (Puerto Berrío y Aguachica)
# ---------------------------------------------------------------------------
def scrape_sugaberrio(browser) -> list[tuple]:
    rows = []
    try:
        page = browser.new_page()
        page.goto("https://www.sugaberrio.co/pages/precio-del-ganado", wait_until="networkidle", timeout=30000)
        body_text = page.inner_text("body")
        # Ej: "Semana del 02 al 05 de Diciembre de 2026"
        m_dt = re.search(r"al\s+(\d{1,2})\s+de\s+([a-záéíóú]+)\s+de\s+(202\d)", body_text, re.I)
        if not m_dt:
            print("⚠️  [Sugaberrío] No se detectó la fecha de la semana en la página.")
            page.close()
            return rows
        mon = MONTHS_ES.get(m_dt.group(2).lower()[:3])
        if not mon:
            page.close()
            return rows
        cur_date = date(int(m_dt.group(3)), mon, int(m_dt.group(1)))
        prev_date = cur_date - timedelta(days=7)

        label_map = {
            "macho de levante": "ML",
            "macho de ceba": "MC",
            "gordo": "MG",
            "hembra de levante": "HL",
            "novilla de vientre": "HV",
            "vaca parida": "VP",
            "vaca horra": "VH",
        }

        for sede_name, region_id in (("Puerto Berrio", "puerto_berrio"), ("Aguachica", "aguachica")):
            # Seleccionar sede en el dropdown
            selects = page.locator("select")
            if selects.count() > 0:
                opts = selects.first.locator("option").evaluate_all(
                    "els => els.map(e => ({ value: e.value, text: e.textContent.trim() }))"
                )
                target = next((o for o in opts if sede_name.lower() in o["text"].lower()), None)
                if target:
                    selects.first.select_option(value=target["value"])
                    page.wait_for_timeout(1000)

            table_rows = page.evaluate(
                """() => Array.from(document.querySelectorAll('table tbody tr')).map(tr =>
                    Array.from(tr.querySelectorAll('td')).map(td => td.innerText.trim())
                )"""
            )
            for cells in table_rows:
                if len(cells) < 4:
                    continue
                cat_txt = cells[0].lower()
                cat = next((code for lbl, code in label_map.items() if lbl in cat_txt), None)
                if not cat:
                    continue
                p_cur = parse_cop(cells[2])
                p_prev = parse_cop(cells[3])
                if valid_price(p_cur):
                    rows.append((cur_date.isoformat(), region_id, "Sugaberrío", cat, p_cur))
                if valid_price(p_prev):
                    rows.append((prev_date.isoformat(), region_id, "Sugaberrío", cat, p_prev))
        page.close()
    except Exception as exc:
        print(f"⚠️  [Sugaberrío] Error: {exc}")
    return rows


# ---------------------------------------------------------------------------
# 4. SUGANAR (Chigorodó — PDFs de Google Drive oficial)
# ---------------------------------------------------------------------------
def parse_suganar_pdf_bytes(pdf_bytes: bytes) -> list[tuple]:
    rows = []
    reader = PdfReader(io.BytesIO(pdf_bytes))
    full_txt = "".join((p.extract_text() or "") for p in reader.pages)
    m_dt = re.search(r"(?:FERIA\s+\d+\s*-\s*|Desde\s+|Hasta\s+)(\d{2})/(\d{2})/(\d{4})", full_txt, re.I)
    if not m_dt:
        return rows
    dt_str = date(int(m_dt.group(3)), int(m_dt.group(2)), int(m_dt.group(1))).isoformat()

    row_re = re.compile(
        r"(ML|MC|MG|HL|HV|VH|VP)\s*(\d+)\s+(\d+)"
        r"(\d{1,3}(?:,\d{3})+(?:\.\d{2})?)"
        r"(\d{1,2},\d{3}(?:\.\d{2})?)"
        r"(\d{1,2},\d{3}(?:\.\d{2})?)"
        r"(\d{1,2},\d{3}(?:\.\d{2})?)"
    )
    buckets = {}
    for sec_pat in (
        r"(?:HEMBRA\s*SUBASTA|SUBASTA\s*HEMBRA)\s*De\s*1(.*?)TOTALES",
        r"(?:MACHO\s*SUBASTA|SUBASTA\s*MACHO)\s*De\s*1(.*?)TOTALES",
    ):
        for m_sec in re.finditer(sec_pat, full_txt, re.S | re.I):
            for m_row in row_re.finditer(m_sec.group(1)):
                sexo = m_row.group(1)
                cant = int(m_row.group(2))
                prom = round(float(m_row.group(7).replace(",", "")))
                if cant > 0 and valid_price(prom):
                    buckets.setdefault(sexo, []).append((cant, prom))

    for cat, items in buckets.items():
        tot = sum(c for c, _ in items)
        if tot > 0:
            rows.append((dt_str, "chigorodo", "Suganar", cat, round(sum(c * p for c, p in items) / tot)))
    return rows


def scrape_suganar_chigorodo(browser) -> list[tuple]:
    rows = []
    try:
        page = browser.new_page()
        # Carpeta pública SEDE CHIGORODO en Google Drive de Suganar
        page.goto(
            "https://drive.google.com/drive/folders/1-ktyGInY2TitFxKXukTNKp3mhMhyLIBQ",
            wait_until="networkidle",
            timeout=30000,
        )
        page.wait_for_timeout(2000)
        # Buscar subcarpeta del mes actual o anterior
        today = date.today()
        month_names = [
            "", "ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO",
            "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE",
        ]
        target_months = [month_names[today.month], month_names[12 if today.month == 1 else today.month - 1]]
        folder_id = None
        for mname in target_months:
            loc = page.locator(f"[data-id]:has-text('{mname}')").first
            if loc.count() > 0:
                folder_id = loc.get_attribute("data-id")
                if folder_id:
                    break

        if folder_id:
            page.goto(f"https://drive.google.com/drive/folders/{folder_id}", wait_until="networkidle", timeout=30000)
            page.wait_for_timeout(2000)
            file_els = page.locator("[data-id]").evaluate_all(
                "els => els.map(e => ({ id: e.getAttribute('data-id'), text: e.innerText.trim() })).filter(x => x.id && x.text.toLowerCase().includes('.pdf'))"
            )
            # Descargar los 3 PDFs más recientes de la carpeta
            for fe in file_els[:3]:
                dl_url = f"https://drive.google.com/uc?export=download&id={fe['id']}"
                req = urllib.request.Request(dl_url, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=25) as resp:
                    pdf_bytes = resp.read()
                if pdf_bytes.startswith(b"%PDF"):
                    rows.extend(parse_suganar_pdf_bytes(pdf_bytes))
        page.close()
    except Exception as exc:
        print(f"⚠️  [Suganar Chigorodó] Error: {exc}")
    return rows


def main():
    parser = argparse.ArgumentParser(description="Sincroniza precios de mercado ganadero a Supabase sin duplicados.")
    parser.add_argument("--dry-run", action="store_true", help="Solo extrae y compara contra Supabase sin insertar.")
    args = parser.parse_args()

    from playwright.sync_api import sync_playwright

    conn = get_db_connection()
    existing_keys, latest_by_region = fetch_existing_keys(conn)
    print("📊 Últimas fechas actuales en Supabase:", json.dumps(latest_by_region, indent=2, ensure_ascii=False))

    extracted = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        extracted.extend(scrape_central_ganadera(browser))
        extracted.extend(scrape_subastar_monteria(browser))
        extracted.extend(scrape_sugaberrio(browser))
        extracted.extend(scrape_suganar_chigorodo(browser))
        browser.close()

    # Deduplicar en memoria y contra lo ya existente en Supabase
    dedup = {}
    for dt_str, region, fuente, cat, price in extracted:
        key = (region, dt_str, cat)
        if key not in existing_keys:
            dedup[key] = (dt_str, region, fuente, cat, price)

    new_rows = list(dedup.values())
    print(f"\n🔎 Extraídos en total: {len(extracted)} | Ya existentes (omitidos): {len(extracted) - len(new_rows)} | Nuevos por cargar: {len(new_rows)}")

    if not new_rows:
        print("✅ No hay registros nuevos pendientes (ya está todo al día, cero duplicados).")
        conn.close()
        return

    for r in sorted(new_rows):
        print(f"  + {r[0]} | {r[1]:14s} | {r[3]} | ${r[4]:,} ({r[2]})")

    if args.dry_run:
        print("\n🧪 Modo --dry-run activo: no se escribió en la base de datos.")
        conn.close()
        return

    inserted = 0
    with conn.cursor() as cur:
        for dt_str, region, fuente, cat, price in new_rows:
            cur.execute(
                """
                INSERT INTO precios_mercado_ganado
                  (fecha_boletin, year, semana_ano, region, fuente_informacion, categoria_animal, precio_promedio_kg)
                VALUES
                  (%s::date, EXTRACT(YEAR FROM %s::date)::int, EXTRACT(WEEK FROM %s::date)::int, %s, %s, %s, %s)
                ON CONFLICT (region, fecha_boletin, categoria_animal) DO NOTHING
                """,
                (dt_str, dt_str, dt_str, region, fuente, cat, price),
            )
            inserted += cur.rowcount
    conn.commit()
    conn.close()
    print(f"\n✅ Carga completada: {inserted} registros nuevos insertados en precios_mercado_ganado.")


if __name__ == "__main__":
    main()
