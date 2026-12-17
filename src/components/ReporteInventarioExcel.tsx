import { useState, useEffect } from 'react';
import { supabase } from '../lib/supabase';
import { fetchAllSupabasePages } from '../lib/supabasePagination';
import { useAuth } from '../contexts/AuthContext';
import { X, Download, Loader2, FileSpreadsheet, FileText } from 'lucide-react';
import { format } from 'date-fns';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  toDisplayValue,
  getUnidadLabel,
  getModoLabel,
  getGmpColor as resolveGmpColor,
  calcularFallbackGmpPorEtapa,
  calcularPesoEstimadoHoy,
  normalizarPesajesDesc,
  esPesajePosteriorAIngreso,
  calcularDiasEntreFechas
} from '../utils/ganancia';
import { deliverFileBlob, deliverPdfDocument } from '../utils/exportPdf';

interface Props {
  onClose: () => void;
}

export default function ReporteInventarioExcel({ onClose }: Props) {
  const { fincaId, modoGanancia } = useAuth();
  const [loading, setLoading] = useState(true);
  const [reportData, setReportData] = useState<any[]>([]);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [hasCria, setHasCria] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [fincaNombre, setFincaNombre] = useState('');
  const [umbralAltoGmp, setUmbralAltoGmp] = useState(20);
  const [umbralMedioGmp, setUmbralMedioGmp] = useState(10);

  useEffect(() => {
    async function fetchData() {
      if (!fincaId) return;
      try {
        setLoading(true);
        setErrorMsg('');

        // Nombre de la finca, umbrales KPI, potreros, movimientos abiertos y crías al pie
        const [
          { data: fincaData },
          { data: kpiData },
          { data: allPotrerosData },
          { data: movsAbiertosData },
          { data: criasAlPieData }
        ] = await Promise.all([
          supabase.from('fincas').select('nombre').eq('id', fincaId).single(),
          supabase.from('configuracion_kpi').select('umbral_alto_gmp, umbral_medio_gmp').eq('id_finca', fincaId).single(),
          supabase.from('potreros').select('id, nombre, id_rotacion, rotaciones ( nombre )').eq('id_finca', fincaId),
          supabase.from('movimientos_potreros').select('id_potrerada, id_potrero').eq('id_finca', fincaId).is('fecha_salida', null),
          supabase
            .from('registros_cria')
            .select('id, id_potrerada, id_madre')
            .eq('id_finca', fincaId)
            .eq('estado', 'al_pie')
            .or('is_deleted.is.null,is_deleted.eq.false')
        ]);
        if (fincaData) setFincaNombre(fincaData.nombre);
        if (kpiData) {
          setUmbralAltoGmp(Number(kpiData.umbral_alto_gmp) || 20);
          setUmbralMedioGmp(Number(kpiData.umbral_medio_gmp) || 10);
        }

        const rotationPotreros: Record<string, string[]> = {};
        const potreroInfoMap = new Map<string, { nombre: string; id_rotacion: string | null; rotacionNombre: string }>();
        allPotrerosData?.forEach((p: any) => {
          const rotNombre = p.rotaciones?.nombre || 'Sin Rotación';
          potreroInfoMap.set(p.id, {
            nombre: p.nombre,
            id_rotacion: p.id_rotacion || null,
            rotacionNombre: rotNombre
          });
          if (p.id_rotacion) {
            if (!rotationPotreros[p.id_rotacion]) rotationPotreros[p.id_rotacion] = [];
            rotationPotreros[p.id_rotacion].push(p.nombre);
          }
        });

        const potreradaToPotreroId = new Map<string, string>();
        movsAbiertosData?.forEach((m: any) => {
          if (m.id_potrerada && m.id_potrero && !potreradaToPotreroId.has(m.id_potrerada)) {
            potreradaToPotreroId.set(m.id_potrerada, m.id_potrero);
          }
        });

        // 1. Obtener animales activos CON su potrero y la rotación del potrero (paginado >1000)
        const { data: animalesData, error: anErr } = await fetchAllSupabasePages((from, to, signal) => {
          const q = supabase
            .from('animales')
            .select(`
              id, numero_chapeta, nombre_propietario, sexo, sin_seguimiento_peso, peso_ingreso, peso_compra, fecha_ingreso,
              fecha_ingreso_ceba, peso_ingreso_ceba, etapa, id_potrero_actual,
              potreros ( nombre, id_rotacion, rotaciones ( nombre ) ),
              registros_pesaje ( peso, fecha, etapa, gdp_calculada, gmp_calculada, is_deleted )
            `)
            .eq('estado', 'activo')
            .or('is_deleted.is.null,is_deleted.eq.false')
            .eq('id_finca', fincaId)
            .order('id', { ascending: true })
            .range(from, to);
          return signal ? q.abortSignal(signal) : q;
        });

        if (anErr) {
          console.error('Error fetching animales:', anErr);
          throw anErr;
        }

        if ((!animalesData || animalesData.length === 0) && (!criasAlPieData || criasAlPieData.length === 0)) {
          setErrorMsg('No se encontraron animales activos en la finca.');
          setLoading(false);
          return;
        }

        const fallbackPorEtapa = calcularFallbackGmpPorEtapa(animalesData || []);

        // Lógica de agrupamiento: Rotación -> Potrero -> Animal(es) + Cría + Crías al Pie
        const group: Record<string, Record<string, any>> = {};
        const marcasSet = new Set<string>();
        let totalAnimalesCria = 0;
        const animalLocationMap = new Map<string, { rotacionName: string; potreroName: string; idRotacion: string | null }>();

        const ensureBucket = (rotacionName: string, potreroName: string, idRotacion: string | null) => {
          if (!group[rotacionName]) group[rotacionName] = {};
          if (!group[rotacionName][potreroName]) {
            group[rotacionName][potreroName] = {
              rotacion: rotacionName,
              id_rotacion: idRotacion,
              potrero: potreroName,
              animales: [],
              marcasCounts: {} as Record<string, number>,
              criaCount: 0,
              criasAlPieCount: 0,
              gmpSum: 0,
              gmpCount: 0
            };
          }
          return group[rotacionName][potreroName];
        };

        (animalesData || []).forEach((a: any) => {
          const registros = normalizarPesajesDesc(a.registros_pesaje);
          const ultimoP = registros[0];
          const potreroObj = a.potreros;
          const potreroName = potreroObj?.nombre || 'Sin Potrero';
          const rotacionObj = potreroObj?.rotaciones;
          const rotacionName = rotacionObj?.nombre || 'Sin Rotación';
          const idRotacion = potreroObj?.id_rotacion || null;

          animalLocationMap.set(a.id, { rotacionName, potreroName, idRotacion });

          const etapaNorm = (a.etapa || '').trim().toLowerCase();
          const esHembraLevante = etapaNorm === 'levante' && (a.sexo || '').trim().toUpperCase() === 'H';
          const esCria = etapaNorm === 'cria' || etapaNorm === 'cría' || esHembraLevante;
          const marca = a.nombre_propietario ? a.nombre_propietario.trim() : 'ND';
          if (!esCria) {
            marcasSet.add(marca);
          }

          const pesoBaseFinca = a.peso_ingreso ?? a.peso_compra;
          const estRes = a.sin_seguimiento_peso
            ? { pesoActual: 0, pesoEstimado: 0, fechaRef: a.fecha_ingreso }
            : calcularPesoEstimadoHoy(
                { ...a, registros_pesaje: registros },
                { fallbackGmp: fallbackPorEtapa }
              );

          // GMP Total del animal: Acumulado desde ingreso a la finca (peso_ingreso)
          let gmpTotalAnimal: number | null = null;
          if (!a.sin_seguimiento_peso && ultimoP && esPesajePosteriorAIngreso(ultimoP.fecha, a.fecha_ingreso)) {
              const fechaIngresoEtapa = a.fecha_ingreso;
              const pesoIngresoEtapa = pesoBaseFinca;

              if (fechaIngresoEtapa && pesoIngresoEtapa) {
                  const startWeight = Number(pesoIngresoEtapa);
                  const endWeight = Number(ultimoP.peso);
                  const totalGain = endWeight - startWeight;
                  const totalDays = calcularDiasEntreFechas(fechaIngresoEtapa, ultimoP.fecha);

                  if (totalDays > 0) {
                      gmpTotalAnimal = (totalGain / totalDays) * 30;
                  }
              }
          }

          const bucket = ensureBucket(rotacionName, potreroName, idRotacion);

          if (esCria) {
              bucket.criaCount += 1;
              totalAnimalesCria += 1;
          } else {
              if (!bucket.marcasCounts[marca]) {
                  bucket.marcasCounts[marca] = 0;
              }
              bucket.marcasCounts[marca] += 1;
          }

          if (gmpTotalAnimal !== null) {
              bucket.gmpSum += gmpTotalAnimal;
              bucket.gmpCount += 1;
          }

          bucket.animales.push({
              ...a,
              ultimo_peso: estRes.pesoActual,
              peso_estimado_hoy: estRes.pesoEstimado,
              fecha_ultimo_pesaje: estRes.fechaRef || a.fecha_ingreso
          });
        });

        // Agrupar crías al pie en el potrero/rotación de su lote o madre
        (criasAlPieData || []).forEach((c: any) => {
          let rotacionName = 'Sin Rotación';
          let potreroName = 'Sin Potrero';
          let idRotacion: string | null = null;

          const potIdFromLote = c.id_potrerada ? potreradaToPotreroId.get(c.id_potrerada) : undefined;
          const potInfo = potIdFromLote ? potreroInfoMap.get(potIdFromLote) : undefined;
          if (potInfo) {
            potreroName = potInfo.nombre;
            rotacionName = potInfo.rotacionNombre;
            idRotacion = potInfo.id_rotacion;
          } else if (c.id_madre && animalLocationMap.has(c.id_madre)) {
            const loc = animalLocationMap.get(c.id_madre)!;
            potreroName = loc.potreroName;
            rotacionName = loc.rotacionName;
            idRotacion = loc.idRotacion;
          }

          const bucket = ensureBucket(rotacionName, potreroName, idRotacion);
          bucket.criasAlPieCount += 1;
        });



        // Transformar en filas de reporte
        const rowsOutput: any[] = [];
        const allMarcas = Array.from(marcasSet).sort();
        const showCriaCol = (totalAnimalesCria + (criasAlPieData?.length || 0)) > 0;

        let granTotalGanado = 0;
        let granTotalCria = 0;
        let granTotalConPeso = 0;
        let granTotalPesoReal = 0;
        let granTotalPesoEst = 0;
        let granGmpSum = 0;
        let granGmpCount = 0;

        Object.keys(group).sort().forEach(rotName => {
            Object.keys(group[rotName]).sort().forEach(potName => {
                const pData = group[rotName][potName];
                let sumPesoReal = 0;
                let sumPesoE = 0;
                let countConPeso = 0;
                const dates: Date[] = [];

                pData.animales.forEach((anim: any) => {
                    if (!anim.sin_seguimiento_peso && Number(anim.ultimo_peso) > 0) {
                        sumPesoReal += Number(anim.ultimo_peso);
                        sumPesoE += Number(anim.peso_estimado_hoy);
                        countConPeso++;
                        if (anim.fecha_ultimo_pesaje) {
                            const refDate = new Date(String(anim.fecha_ultimo_pesaje).split('T')[0] + 'T12:00:00');
                            if (!isNaN(refDate.getTime())) dates.push(refDate);
                        }
                    }
                });

                const maxDate = dates.length > 0 ? new Date(Math.max(...dates.map(d => d.getTime()))) : null;
                const count = pData.animales.length + pData.criasAlPieCount;
                const criaTotalRow = (pData.criaCount || 0) + (pData.criasAlPieCount || 0);

                const gmpProm = pData.gmpCount > 0 ? pData.gmpSum / pData.gmpCount : null;

                const row: any = {
                    'Rotación': rotName,
                    'Potrero': pData.id_rotacion ? (rotationPotreros[pData.id_rotacion]?.sort().join(' - ') || pData.potrero) : pData.potrero,
                };
                allMarcas.forEach(m => {
                    row[m] = pData.marcasCounts[m] || 0;
                });
                if (showCriaCol) {
                    row['Cría'] = criaTotalRow;
                }
                row['Total Ganado'] = count;
                row['GMP Total'] = gmpProm !== null ? Number(gmpProm.toFixed(1)) : null;
                row['Último Pesaje'] = maxDate ? format(maxDate, 'dd/MM/yyyy') : 'N/A';
                row['Peso Promedio'] = countConPeso > 0 ? Number((sumPesoReal / countConPeso).toFixed(1)) : 0;
                row['Peso Estimado Hoy'] = countConPeso > 0 ? Number((sumPesoE / countConPeso).toFixed(1)) : 0;

                granTotalGanado += count;
                granTotalCria += criaTotalRow;
                granTotalConPeso += countConPeso;
                granTotalPesoReal += sumPesoReal;
                granTotalPesoEst += sumPesoE;
                granGmpSum += pData.gmpSum;
                granGmpCount += pData.gmpCount;

                rowsOutput.push(row);
            });
        });

        // Fila de totales
        if (rowsOutput.length > 0) {
            const totalRow: any = {
                'Rotación': 'TOTAL',
                'Potrero': '',
            };
            allMarcas.forEach(m => {
                totalRow[m] = rowsOutput.reduce((sum: number, r: any) => sum + (r[m] || 0), 0);
            });
            if (showCriaCol) {
                totalRow['Cría'] = granTotalCria;
            }
            totalRow['Total Ganado'] = granTotalGanado;
            const granGmpProm = granGmpCount > 0 ? (granGmpSum / granGmpCount) : null;
            totalRow['GMP Total'] = granGmpProm !== null ? Number(granGmpProm.toFixed(1)) : null;
            totalRow['Último Pesaje'] = '';
            totalRow['Peso Promedio'] = granTotalConPeso > 0 ? Number((granTotalPesoReal / granTotalConPeso).toFixed(1)) : 0;
            totalRow['Peso Estimado Hoy'] = granTotalConPeso > 0 ? Number((granTotalPesoEst / granTotalConPeso).toFixed(1)) : 0;
            rowsOutput.push(totalRow);
        }

        setMarcas(allMarcas);
        setHasCria(showCriaCol);
        setReportData(rowsOutput);
      } catch (err: any) {
        console.error("Error al generar reporte:", err);
        setErrorMsg(err?.message || 'Error desconocido al procesar el informe.');
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [fincaId]);

  const descargarExcel = async () => {
    if (!reportData || reportData.length === 0) return;
    const gainHeader = `${getModoLabel(modoGanancia)} Total (${getUnidadLabel(modoGanancia)})`;
    const excelRows = reportData.map(row => {
      const copy: Record<string, any> = {};
      for (const [key, val] of Object.entries(row)) {
        if (key === 'GMP Total') {
          copy[gainHeader] = val !== null && val !== undefined
            ? Number(toDisplayValue(Number(val), modoGanancia).toFixed(modoGanancia === 'GDP' ? 0 : 1))
            : null;
        } else {
          copy[key] = val;
        }
      }
      return copy;
    });
    const ws = XLSX.utils.json_to_sheet(excelRows);
    const cols = Object.keys(excelRows[0]).map(key => ({ wch: Math.max(key.length + 2, 14) }));
    ws['!cols'] = cols;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventario por Potreros");
    const stamp = format(new Date(), "yyyy-MM-dd");
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const blob = new Blob([out], { type: mime });
    await deliverFileBlob(blob, `Inventario_por_potreros_${stamp}.xlsx`, mime);
  };

  const descargarPDF = async () => {
    if (!reportData || reportData.length === 0) return;

    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'letter' });

    // Encabezado
    doc.setFontSize(16);
    doc.setTextColor(46, 125, 50);
    doc.text(fincaNombre || 'Finca', 14, 18);
    doc.setFontSize(11);
    doc.setTextColor(40, 40, 40);
    doc.text(`Informe de Inventario por potreros`, 14, 22);
    doc.setFontSize(10);
    doc.setTextColor(140);
    doc.text(`Generado: ${format(new Date(), 'dd/MM/yyyy HH:mm')}`, 14, 31);

    // Columnas
    const columns = [
      'Rotación',
      'Potrero',
      ...marcas,
      ...(hasCria ? ['Cría'] : []),
      'Total',
      `${getModoLabel(modoGanancia)} Total`,
      'Últ. Pesaje',
      'Peso Prom.',
      'Estimado Hoy'
    ];

    // Filas
    const rows = reportData.map(row => {
      return [
        row['Rotación'],
        row['Potrero'],
        ...marcas.map(m => row[m] || '-'),
        ...(hasCria ? [row['Cría'] || '-'] : []),
        row['Total Ganado'],
        row['GMP Total'] !== null && row['GMP Total'] !== undefined ? `${row['GMP Total'] > 0 ? '+' : ''}${toDisplayValue(row['GMP Total'], modoGanancia).toFixed(modoGanancia === 'GDP' ? 0 : 1)} ${getUnidadLabel(modoGanancia)}` : '-',
        row['Último Pesaje'],
        `${row['Peso Promedio']} kg`,
        `${row['Peso Estimado Hoy']} kg`
      ];
    });

    autoTable(doc, {
      startY: 36,
      head: [columns],
      body: rows,
      theme: 'grid',
      headStyles: {
        fillColor: [46, 125, 50],
        textColor: 255,
        fontSize: 8,
        fontStyle: 'bold',
        halign: 'center'
      },
      bodyStyles: {
        fontSize: 7.5,
        textColor: [40, 40, 40]
      },
      alternateRowStyles: {
        fillColor: [245, 245, 245]
      },
      columnStyles: {
        0: { halign: 'left', fontStyle: 'bold' },
        1: { halign: 'left' }
      },
      // Resaltar fila TOTAL
      didParseCell: (data: any) => {
        if (data.section === 'body' && data.row.index === rows.length - 1) {
          data.cell.styles.fillColor = [230, 245, 230];
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.textColor = [30, 90, 30];
        }
      },
      margin: { top: 36, left: 14, right: 14 },
    });

    // Pie de página
    const pageCount = doc.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(7);
      doc.setTextColor(160);
      doc.text(`Agrogestión • Página ${i} de ${pageCount}`, doc.internal.pageSize.getWidth() - 14, doc.internal.pageSize.getHeight() - 8, { align: 'right' });
    }

    const stamp = format(new Date(), "yyyy-MM-dd");
    await deliverPdfDocument(doc, `Inventario_por_potreros_${stamp}.pdf`);
  };

  const isTotal = (row: any) => row['Rotación'] === 'TOTAL';
  const getGmpColor = (val: number | null | undefined) =>
    resolveGmpColor(val, umbralMedioGmp, umbralAltoGmp);

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '1100px', width: '95%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <FileSpreadsheet size={24} color="var(--secondary)" />
            <h2 style={{ margin: 0 }}>Informe de Inventario por potreros</h2>
          </div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--text-main)', cursor: 'pointer', padding: '4px', width: 'auto', boxShadow: 'none' }}>
            <X size={24} />
          </button>
        </div>

        {loading ? (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '300px', flexDirection: 'column', gap: '16px' }}>
                <Loader2 className="animate-spin" size={36} color="var(--primary)" />
                <span style={{ color: 'var(--text-muted)' }}>Procesando datos de la finca...</span>
            </div>
        ) : errorMsg ? (
            <div style={{ textAlign: 'center', padding: '60px', color: 'var(--error)' }}>
                <p>{errorMsg}</p>
                <button className="btn-secondary" onClick={onClose} style={{ marginTop: '16px' }}>Cerrar</button>
            </div>
        ) : (
            <>
                <div style={{ 
                    overflowX: 'auto', 
                    background: 'var(--surface-inset)', 
                    borderRadius: '12px', 
                    border: '1px solid var(--border-subtle)'
                }}>
                    <table style={{ width: '100%', minWidth: '750px', borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                    <thead>
                        <tr style={{ borderBottom: '2px solid var(--primary-soft-border)' }}>
                            <th style={{ textAlign: 'left', padding: '12px 10px', color: 'var(--primary-light)', fontWeight: 700 }}>Rotación</th>
                            <th style={{ textAlign: 'left', padding: '12px 10px', fontWeight: 700 }}>Potrero</th>
                            {marcas.map(m => (
                                <th key={m} style={{ textAlign: 'center', padding: '12px 8px', color: 'var(--text-muted)', fontSize: '0.8rem' }}>{m}</th>
                            ))}
                            {hasCria && (
                                <th style={{ textAlign: 'center', padding: '12px 8px', color: 'var(--success)', fontSize: '0.8rem', fontWeight: 700 }}>Cría</th>
                            )}
                            <th style={{ textAlign: 'center', padding: '12px 10px', color: 'var(--secondary)', fontWeight: 700 }}>Total</th>
                            <th style={{ textAlign: 'center', padding: '12px 10px', fontWeight: 700 }}>{getModoLabel(modoGanancia)} Total</th>
                            <th style={{ textAlign: 'center', padding: '12px 10px' }}>Últ. Pesaje</th>
                            <th style={{ textAlign: 'right', padding: '12px 10px' }}>Peso Prom.</th>
                            <th style={{ textAlign: 'right', padding: '12px 10px', color: 'var(--warning)' }}>Estimado Hoy</th>
                        </tr>
                    </thead>
                    <tbody>
                        {reportData.map((row, idx) => (
                            <tr key={idx} style={{ 
                                borderBottom: '1px solid var(--border-subtle)', 
                                background: isTotal(row) ? 'var(--primary-soft-bg)' : 'transparent',
                                fontWeight: isTotal(row) ? 700 : 400
                            }}>
                                <td style={{ padding: '10px', color: isTotal(row) ? 'var(--primary-light)' : 'inherit' }}>{row['Rotación']}</td>
                                <td style={{ padding: '10px' }}>{row['Potrero']}</td>
                                {marcas.map(m => (
                                    <td key={m} style={{ textAlign: 'center', padding: '10px', color: row[m] > 0 ? 'var(--text-main)' : 'var(--text-faint)' }}>
                                        {row[m] || '-'}
                                    </td>
                                ))}
                                {hasCria && (
                                    <td style={{ textAlign: 'center', padding: '10px', color: row['Cría'] > 0 ? 'var(--success)' : 'var(--text-faint)', fontWeight: row['Cría'] > 0 ? 600 : 400 }}>
                                        {row['Cría'] || '-'}
                                    </td>
                                )}
                                <td style={{ textAlign: 'center', padding: '10px', fontWeight: 'bold', color: 'var(--secondary)' }}>{row['Total Ganado']}</td>
                                <td style={{ 
                                    textAlign: 'center', 
                                    padding: '10px', 
                                    fontWeight: 'bold', 
                                    color: getGmpColor(row['GMP Total'])
                                }}>
                                    {row['GMP Total'] !== null && row['GMP Total'] !== undefined ? (
                                        <>
                                            {row['GMP Total'] > 0 ? '+' : ''}{toDisplayValue(row['GMP Total'], modoGanancia).toFixed(modoGanancia === 'GDP' ? 0 : 1)} <span style={{ fontSize: '0.7rem', opacity: 0.7 }}>{getUnidadLabel(modoGanancia)}</span>
                                        </>
                                    ) : (
                                        '-'
                                    )}
                                </td>
                                <td style={{ textAlign: 'center', padding: '10px', color: 'var(--text-muted)' }}>{row['Último Pesaje']}</td>
                                <td style={{ textAlign: 'right', padding: '10px' }}>{row['Peso Promedio']} kg</td>
                                <td style={{ textAlign: 'right', padding: '10px', fontWeight: 'bold' }}>{row['Peso Estimado Hoy']} kg</td>
                            </tr>
                        ))}
                    </tbody>
                    </table>
                </div>

                <div style={{ marginTop: '24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
                    <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                        {reportData.length > 0 ? `${reportData.length - 1} potreros • Generado ${format(new Date(), 'dd/MM/yyyy HH:mm')}` : ''}
                    </span>
                    <div style={{ display: 'flex', gap: '12px' }}>
                        <button className="btn-secondary" onClick={onClose}>Cerrar</button>
                        <button 
                            onClick={descargarPDF} 
                            style={{ 
                                display: 'flex', alignItems: 'center', gap: '8px',
                                padding: '10px 20px', borderRadius: '10px', cursor: 'pointer',
                                background: 'var(--error-soft-bg)', 
                                border: '1px solid var(--error-soft-border)', 
                                color: 'var(--error)', fontWeight: 600, fontSize: '0.9rem', width: 'auto', boxShadow: 'none'
                            }}
                        >
                            <FileText size={18} /> Descargar PDF
                        </button>
                        <button className="btn-primary" onClick={descargarExcel} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Download size={18} /> Descargar Excel
                        </button>
                    </div>
                </div>
            </>
        )}
      </div>
    </div>
  );
}
