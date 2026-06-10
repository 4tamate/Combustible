const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const db = require('./db');
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');

const app = express();

// Capturar errores no manejados para evitar que el servidor se caiga
process.on('uncaughtException', (err) => {
    console.error('❌ Uncaught Exception:', err.stack || err);
});
process.on('unhandledRejection', (reason) => {
    console.error('❌ Unhandled Rejection:', reason);
});

app.use(cors());
app.use(bodyParser.json());
app.use(express.static('public'));

app.use((req, res, next) => {
    console.log(`\n🔵 ${req.method} ${req.url}`);
    if (req.method === 'POST') {
        console.log('Body recibido:', JSON.stringify(req.body, null, 2));
    }
    next();
});

/* =========================================
   ESTRUCTURA REAL DE LA TABLA registros:
     tipo_ingreso    → VARCHAR(50) — ya existe ✅
     numero_factura  → VARCHAR(50)  — ya existe ✅
     usuario_id      → INT (FK usuarios) — ya existe ✅
     proyecto_id     → INT — destino principal (JOIN proyectos)
     destino_1_id    → INT — destino adicional 1 (JOIN proyectos)
     destino_2_id    → INT — destino adicional 2 (JOIN proyectos)
     destino_3_id    → INT — destino adicional 3 (JOIN proyectos)
     destino_4_id    → INT — destino adicional 4 (JOIN proyectos)
     destino_5_id    → INT — destino adicional 5 (JOIN proyectos)
     destino_6_id    → INT — destino adicional 6 (JOIN proyectos)
    Valores válidos para tipo_ingreso:
     'primer_ingreso'
     'ingreso_intermedio'
     'ultimo_ingreso'
========================================= */

/* =========================================
   DETECCIÓN DE COLUMNAS
========================================= */
/* =========================================
   GUARDIA DE ABORTO DE REPORTES
   Si el cliente cierra la pestaña/ventana antes de que termine el reporte,
   devuelve true para que el endpoint corte su procesamiento de inmediato.
========================================= */
function abortGuard(req) {
    let cancelado = false;
    req.on('close', () => {
        if (!cancelado) {
            cancelado = true;
            console.log(`⚠️  Reporte cancelado — cliente desconectado [${req.method} ${req.url}]`);
        }
    });
    return () => cancelado;
}

// Caché de columnas: se detecta UNA SOLA VEZ al arrancar el servidor.
// Antes se ejecutaban 2 queries SHOW COLUMNS en CADA endpoint de reporte
// (16 lugares), bloqueando la conexión y parando el sistema.
let _columnasCache = null;

function verificarColumnas(cb) {
    // Si ya está en caché, responde al instante sin tocar la BD
    if (_columnasCache !== null) {
        return cb(_columnasCache.tieneColumnas, _columnasCache.tieneFactura);
    }
    db.query("SHOW COLUMNS FROM registros LIKE 'tipo_ingreso'", (err, result) => {
        if (err) { console.warn('⚠️  No se pudo verificar tipo_ingreso:', err.message); return cb(false, false); }
        const tieneTipoIngreso = result.length > 0;
        db.query("SHOW COLUMNS FROM registros LIKE 'numero_factura'", (err2, result2) => {
            if (err2) { console.warn('⚠️  No se pudo verificar numero_factura:', err2.message); return cb(tieneTipoIngreso, false); }
            const tieneFactura = result2.length > 0;
            console.log(tieneTipoIngreso ? '✅ tipo_ingreso detectada.'  : '⚠️  tipo_ingreso no encontrada.');
            console.log(tieneFactura     ? '✅ numero_factura detectada.' : '⚠️  numero_factura no encontrada.');
            // Guardar en caché para todas las peticiones siguientes
            _columnasCache = { tieneColumnas: tieneTipoIngreso, tieneFactura };
            cb(tieneTipoIngreso, tieneFactura);
        });
    });
}

/* =========================================
   HELPER — FORMATEAR TIPO DE INGRESO
========================================= */
function formatearTipoIngreso(valor) {
    const mapa = {
        'primer_ingreso':     '1° Primer Ingreso',
        'ingreso_intermedio': '2° Ing. Intermedio',
        'ultimo_ingreso':     '3° Último Ingreso',
        'ingreso_adicional':  '4° Ing. Adicional'
    };
    return mapa[valor] || valor || '—';
}

/* =========================================
   HELPER — CALCULAR RENDIMIENTO POR CICLO
========================================= */
function calcularRendimientosCiclo(rows) {
    const porPlaca = {};
    rows.forEach(r => {
        if (!porPlaca[r.placa]) porPlaca[r.placa] = [];
        porPlaca[r.placa].push(r);
    });

    const rendMap = new Map();

    Object.values(porPlaca).forEach(filas => {
        filas.sort((a, b) => a.id - b.id);
        let ciclo = null;

        filas.forEach(row => {
            const tipo = row.tipo_ingreso;
            const dist = calcDistRow(row);
            const gal  = Number(row.galones_consumidos  ?? row.galones  ?? 0);

            if (tipo === 'primer_ingreso') {
                ciclo = { distancia: 0, galones: 0 };
                if (gal > 0) { ciclo.distancia += dist; ciclo.galones += gal; }
            } else if (tipo === 'ingreso_intermedio' && ciclo) {
                // Intermedio: solo acumula
                ciclo.distancia += dist;
                if (gal > 0) ciclo.galones += gal;
            } else if ((tipo === 'ultimo_ingreso' || tipo === 'ingreso_adicional') && ciclo) {
                // 3° Último o 4° Adicional: ambos cierran el ciclo (4° es opcional)
                ciclo.distancia += dist;
                if (gal > 0) ciclo.galones += gal;
                const rend = ciclo.galones > 0
                    ? (ciclo.distancia / ciclo.galones).toFixed(2)
                    : null;
                rendMap.set(row.id, rend);
                ciclo = null;
            }
        });
    });

    return rendMap;
}

/* =========================================
   HELPER — QUERY BASE PARA INFORMES
========================================= */
function buildInformeQuery(filtros, tieneColumnas, tieneFactura) {
    const { placa, proyecto_id, fechaInicio, fechaFin, diaSemana } = filtros || {};

    const extraCols  = tieneColumnas ? `r.tipo_ingreso,`        : `NULL AS tipo_ingreso,`;
    const facturaCol = tieneFactura  ? `r.numero_factura,`      : `NULL AS numero_factura,`;

    let query = `
        SELECT
            r.id,
            p.numero                                        AS placa,
            COALESCE(p.descripcion, '—')                    AS placa_descripcion,
            p.tonelaje                                      AS placa_tonelaje,
            p.consumo_estimado                              AS placa_consumo_estimado,
            r.km_inicial,
            r.km_actual,
            r.distancia                                     AS distancia_recorrida,
            r.galones                                       AS galones_consumidos,
            COALESCE(tc.descripcion, 'No especificado')     AS tipo_combustible,
            r.rendimiento,
            r.numero_vale,
            ${facturaCol}
            r.monto,
            r.recorrido_estimado,
            ${extraCols}
            COALESCE(u.nombre,  '—') AS usuario_nombre,
            COALESCE(pr.nombre, '—') AS proyecto,
            pr.kilometraje             AS proyecto_kilometraje,
            pr.codigo_proyecto         AS proyecto_codigo,
            COALESCE(pi.nombre, '—') AS piloto,
            COALESCE(d1.nombre, '—') AS destino_1,
            COALESCE(d2.nombre, '—') AS destino_2,
            COALESCE(d3.nombre, '—') AS destino_3,
            COALESCE(d4.nombre, '—') AS destino_4,
            COALESCE(d5.nombre, '—') AS destino_5,
            COALESCE(d6.nombre, '—') AS destino_6,
            d1.kilometraje             AS destino_1_km,
            d2.kilometraje             AS destino_2_km,
            d3.kilometraje             AS destino_3_km,
            d4.kilometraje             AS destino_4_km,
            d5.kilometraje             AS destino_5_km,
            d6.kilometraje             AS destino_6_km,
            r.fecha,
            DAYNAME(r.fecha)                                AS dia_semana,
            DATE_FORMAT(r.fecha, '%d/%m/%Y')                AS fecha_formateada
        FROM registros r
        JOIN  placas p                 ON r.placa_id           = p.id
        LEFT JOIN proyectos pr         ON r.proyecto_id         = pr.id
        LEFT JOIN proyectos d1         ON r.destino_1_id        = d1.id
        LEFT JOIN proyectos d2         ON r.destino_2_id        = d2.id
        LEFT JOIN proyectos d3         ON r.destino_3_id        = d3.id
        LEFT JOIN proyectos d4         ON r.destino_4_id        = d4.id
        LEFT JOIN proyectos d5         ON r.destino_5_id        = d5.id
        LEFT JOIN proyectos d6         ON r.destino_6_id        = d6.id
        LEFT JOIN pilotos pi           ON r.piloto_id           = pi.id
        LEFT JOIN tipos_combustible tc ON r.tipo_combustible_id = tc.id
        LEFT JOIN usuarios u           ON r.usuario_id          = u.id
        WHERE r.habilitado = 1
    `;
    const params = [];
    if (placa)       { query += ` AND p.numero = ?`;           params.push(placa); }
    if (proyecto_id) {
        // Busca el proyecto tanto en el destino principal como en los destinos secundarios
        const pid = parseInt(proyecto_id);
        query += ` AND (r.proyecto_id = ? OR r.destino_1_id = ? OR r.destino_2_id = ? OR r.destino_3_id = ? OR r.destino_4_id = ? OR r.destino_5_id = ? OR r.destino_6_id = ?)`;
        params.push(pid, pid, pid, pid, pid, pid, pid);
    }
    if (fechaInicio) { query += ` AND DATE(r.fecha) >= ?`;     params.push(fechaInicio); }
    if (fechaFin)    { query += ` AND DATE(r.fecha) <= ?`;     params.push(fechaFin); }
    if (diaSemana)   { query += ` AND DAYOFWEEK(r.fecha) = ?`; params.push(parseInt(diaSemana) + 1); }
    query += ` ORDER BY p.numero, r.fecha ASC, r.id ASC`;
    return { query, params };
}

/* =========================================
   HELPER — TOTALES POR PLACA en PDF
========================================= */
function mostrarTotalesPorPlaca(doc, margenIzquierdo, tablaAncho, y, placa, totales) {
    if (!totales[placa] || totales[placa].count === 0) return y;
    y += 10;
    doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y).stroke();
    y += 4;
    const TOTAL_H = 22;
    doc.rect(margenIzquierdo, y, tablaAncho, TOTAL_H).fill('#eeeeee');
    const promedio = totales[placa].count > 0 ? (totales[placa].rendimientoSum / totales[placa].count).toFixed(2) : '—';
    doc.save();
    doc.rect(margenIzquierdo, y, tablaAncho, TOTAL_H).clip();
    doc.font('Helvetica-Bold').fontSize(8).fillColor('black')
       .text(`RESUMEN PLACA: ${placa}`, margenIzquierdo + 4, y + 3,
             { width: tablaAncho - 8, align: 'center', lineBreak: false });
    doc.font('Helvetica').fontSize(7)
       .text(`Galones: ${totales[placa].galones.toFixed(2)}   ·   Distancia: ${totales[placa].distancia.toLocaleString()} km   ·   Monto: Q${totales[placa].monto.toFixed(2)}   ·   Rend. Prom.: ${promedio} km/gal`,
             margenIzquierdo + 4, y + 12, { width: tablaAncho - 8, align: 'center', lineBreak: false });
    doc.restore();
    y += TOTAL_H;
    doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
       .strokeColor('black').lineWidth(0.8).stroke();
    y += 6;
    return y;
}

/* =========================================
   HELPER — RENDERIZAR TABLA PDF GENERAL
   ✅ Recorridos del más reciente al más antiguo
========================================= */
/* =========================================
   HELPER GLOBAL — CALCULAR DISTANCIA REAL DE UN REGISTRO
   Prioridad: distancia_recorrida > km_actual - km_inicial
========================================= */
function calcDistRow(row) {
    const dist = row.distancia_recorrida ?? row.distancia;
    if (dist != null && Number(dist) > 0) return Number(dist);
    const kma = row.km_actual;
    const kmi = row.km_inicial;
    if (kma != null && kmi != null) return Math.max(0, Number(kma) - Number(kmi));
    return 0;
}

function renderPDFTable(doc, results, startY) {
    const colWidths = [36, 33, 33, 38, 38, 36, 44, 36, 36, 38, 40, 44, 44, 40, 44, 48, 72];
    const headers   = [
        'Placa', 'Km\nInicial', 'Km\nActual', 'Distancia\n(km)', 'Recorrido\nEst.(km)', 'Galones',
        'Tipo\nCombustible', 'Rendim.\nkm/gal', 'N° Vale', 'N° Factura', 'Monto\n(Q)',
        'Tipo\nIngreso', 'Usuario', 'Piloto', 'Proyecto', 'Fecha', 'Destinos'
    ];
    const tablaAncho      = colWidths.reduce((a, b) => a + b, 0);
    const margenIzquierdo = (doc.page.width - tablaAncho) / 2;
    const FONT_SIZE       = 6.5;
    const LINE_HEIGHT     = FONT_SIZE * 1.25;
    const ROW_PAD         = 4;

    function dibujarEncabezados(yPos) {
        const HDR_H = 28;
        // Fondo negro para el encabezado
        doc.rect(margenIzquierdo, yPos, tablaAncho, HDR_H).fill('#222222');
        doc.font('Helvetica-Bold').fontSize(6.8).fillColor('white');
        let xh = margenIzquierdo;
        headers.forEach((h, i) => {
            doc.save();
            doc.rect(xh, yPos, colWidths[i], HDR_H).clip();
            doc.text(h, xh + 2, yPos + 4, { width: colWidths[i] - 4, align: 'center', lineGap: 1 });
            doc.restore();
            // Línea vertical entre columnas
            doc.moveTo(xh + colWidths[i], yPos).lineTo(xh + colWidths[i], yPos + HDR_H)
               .strokeColor('#555555').lineWidth(0.4).stroke();
            xh += colWidths[i];
        });
        // Línea inferior del encabezado
        doc.moveTo(margenIzquierdo, yPos + HDR_H)
           .lineTo(margenIzquierdo + tablaAncho, yPos + HDR_H)
           .strokeColor('black').lineWidth(1).stroke();
        doc.font('Helvetica').fontSize(FONT_SIZE).fillColor('black');
        return yPos + HDR_H + ROW_PAD;
    }

    function calcularAltoFila(rowData) {
        let maxAlto = LINE_HEIGHT + ROW_PAD * 2;
        rowData.forEach((cell, i) => {
            const texto  = String(cell);
            const partes = texto.split('\n');
            const esDestinosCol = (i === 16);
            const numDest   = esDestinosCol ? partes.length : 0;
            const lineGap   = (esDestinosCol && numDest > 3) ? 4 : 1;
            const lineTotal = LINE_HEIGHT + lineGap;
            const charsPorLinea = Math.max(1, Math.floor(colWidths[i] / (FONT_SIZE * 0.52)));
            let lineas = 0;
            partes.forEach(p => { lineas += Math.max(1, Math.ceil((p.length || 1) / charsPorLinea)); });
            const altoCol = lineas * lineTotal + ROW_PAD * 2;
            if (altoCol > maxAlto) maxAlto = altoCol;
        });
        return maxAlto;
    }

    function dibujarResumenRecorrido(y, numeroRecorrido, placa, rec) {
        if (!rec || rec.ingresos <= 0) return y;
        y += 6;
        const galRend = rec.galRendimiento != null ? rec.galRendimiento : rec.galones;
        const rend   = galRend > 0 ? (rec.distancia / galRend).toFixed(2) : '—';
        const recEst = rec.recorridoEstimado != null ? `${rec.recorridoEstimado} km` : '—';

        // ── Cabecera: RECORRIDO + PLACA + info del vehículo ──
        const HDR_H = 34;
        doc.rect(margenIzquierdo, y, tablaAncho, HDR_H).fill('#f0f0f0');
        doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
           .strokeColor('black').lineWidth(1).stroke();

        // Bloque RECORRIDO + número
        doc.save();
        doc.rect(margenIzquierdo, y, 58, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('RECORRIDO', margenIzquierdo + 4, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(16).fillColor('black')
           .text(`${numeroRecorrido}`, margenIzquierdo + 4, y + 11, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 58, y + 4)
           .lineTo(margenIzquierdo + 58, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque PLACA
        doc.save();
        doc.rect(margenIzquierdo + 62, y, 90, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('PLACA', margenIzquierdo + 62, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(11).fillColor('black')
           .text(`${placa}`, margenIzquierdo + 62, y + 13, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 152, y + 4)
           .lineTo(margenIzquierdo + 152, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque TIPO CAMIÓN
        const tipoCamion = rec.placaDescripcion || '—';
        doc.save();
        doc.rect(margenIzquierdo + 156, y, 130, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('TIPO CAMIÓN', margenIzquierdo + 156, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(8).fillColor('black')
           .text(tipoCamion, margenIzquierdo + 156, y + 14, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 286, y + 4)
           .lineTo(margenIzquierdo + 286, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque TONELAJE
        const tonelaje = rec.placaTonelaje != null ? `${rec.placaTonelaje} ton` : '—';
        doc.save();
        doc.rect(margenIzquierdo + 290, y, 90, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('TONELAJE', margenIzquierdo + 290, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor('black')
           .text(tonelaje, margenIzquierdo + 290, y + 14, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 380, y + 4)
           .lineTo(margenIzquierdo + 380, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque PARÁMETRO CONSUMO
        const consumo = rec.placaConsumo != null ? `${rec.placaConsumo} km/gal` : '—';
        doc.save();
        doc.rect(margenIzquierdo + 384, y, 110, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('PARÁMETRO CONSUMO', margenIzquierdo + 384, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor('black')
           .text(consumo, margenIzquierdo + 384, y + 14, { lineBreak: false });
        doc.restore();

        doc.moveTo(margenIzquierdo, y + HDR_H)
           .lineTo(margenIzquierdo + tablaAncho, y + HDR_H)
           .strokeColor('black').lineWidth(1).stroke();
        y += HDR_H;

        // ── Banda de datos del recorrido ──
        const DAT_H = 16;
        doc.rect(margenIzquierdo, y, tablaAncho, DAT_H).fill('#f5f5f5');
        doc.save();
        doc.rect(margenIzquierdo, y, tablaAncho, DAT_H).clip();
        doc.font('Helvetica-Bold').fontSize(7).fillColor('black');
        const label = `Galones: ${rec.galones.toFixed(2)}   ·   Distancia: ${rec.distancia.toLocaleString()} km   vs   Recorrido Estimado: ${recEst}   ·   Monto: Q${rec.monto.toFixed(2)}   ·   Rendimiento: ${rend} km/gal   ·   Ingresos: ${rec.ingresos}`;
        doc.text(label, margenIzquierdo + 8, y + 4, { width: tablaAncho - 16, align: 'center', lineBreak: false });
        doc.restore();
        doc.moveTo(margenIzquierdo, y + DAT_H)
           .lineTo(margenIzquierdo + tablaAncho, y + DAT_H)
           .strokeColor('black').lineWidth(0.8).stroke();
        y += DAT_H;

        // ── Justificacion emergente — siempre aunque no haya recorrido estimado ni ciclo terminado ──
        {
            const estBase     = rec.recorridoEstimado != null ? rec.recorridoEstimado : 0;
            const diff        = rec.distancia - estBase;
            const superaEst   = diff > 0;
            const JUST_H      = 20;
            if (y + JUST_H > doc.page.height - doc.page.margins.bottom - 10) {
                doc.addPage(); y = 50;
            }
            const justColor = superaEst ? '#c62828' : '#2e7d32';
            const justBg    = superaEst ? '#fff0f0' : '#e8f5e9';
            const estLabel  = rec.recorridoEstimado != null ? `${rec.recorridoEstimado} km` : 'no definido';
            const justMsg   = superaEst
                ? `Justificacion   La distancia recorrida (${rec.distancia.toLocaleString()} km) supera el recorrido estimado (${estLabel}) por ${diff.toLocaleString()} km.`
                : `Justificacion   La distancia recorrida (${rec.distancia.toLocaleString()} km) esta dentro del recorrido estimado (${estLabel}).`;
            doc.rect(margenIzquierdo, y, tablaAncho, JUST_H).fill(justBg);
            doc.rect(margenIzquierdo, y, 5, JUST_H).fill(justColor);
            doc.save();
            doc.rect(margenIzquierdo, y, tablaAncho, JUST_H).clip();
            doc.font('Helvetica-Bold').fontSize(7.5).fillColor(justColor)
               .text(justMsg, margenIzquierdo + 14, y + 6,
                     { width: tablaAncho - 22, lineBreak: false });
            doc.restore();
            doc.moveTo(margenIzquierdo, y + JUST_H)
               .lineTo(margenIzquierdo + tablaAncho, y + JUST_H)
               .strokeColor(justColor).lineWidth(0.8).stroke();
            doc.strokeColor('black');
            y += JUST_H;
        }

        y += 6;
        // PARAMETRO CONSUMO vs RENDIMIENTO — siempre si hay parametro definido
        if (rec.placaConsumo != null) {
            const rendNum     = parseFloat(rend);
            const consumoNum  = parseFloat(rec.placaConsumo);
            const esEficiente = rendNum >= consumoNum;
            const COMP_H      = 20;
            if (y + COMP_H > doc.page.height - doc.page.margins.bottom - 10) { doc.addPage(); y = 50; }
            doc.rect(margenIzquierdo, y, tablaAncho, COMP_H).fill(esEficiente ? '#e8f5e9' : '#ffebee');
            doc.rect(margenIzquierdo, y, 5, COMP_H).fill(esEficiente ? '#2e7d32' : '#c62828');
            const colorComp   = esEficiente ? '#2e7d32' : '#c62828';
            const estadoComp  = esEficiente ? 'EFICIENTE' : 'POR DEBAJO DEL PARAMETRO';
            const signo       = esEficiente ? '+' : '-';
            const difAbs      = Math.abs(rendNum - consumoNum).toFixed(2);
            const msgComp     = `${estadoComp}   Parametro Consumo: ${consumoNum} km/gal   Rendimiento: ${rendNum} km/gal   Diferencia: ${signo}${difAbs} km/gal`;
            doc.save();
            doc.rect(margenIzquierdo, y, tablaAncho, COMP_H).clip();
            doc.font('Helvetica-Bold').fontSize(7.5).fillColor(colorComp)
               .text('PARAMETRO CONSUMO vs RENDIMIENTO   ', margenIzquierdo + 14, y + 5,
                     { continued: true, lineBreak: false });
            doc.font('Helvetica').fillColor(colorComp).text(msgComp, { lineBreak: false });
            doc.restore();
            doc.moveTo(margenIzquierdo, y + COMP_H).lineTo(margenIzquierdo + tablaAncho, y + COMP_H)
               .strokeColor(colorComp).lineWidth(0.8).stroke();
            doc.strokeColor('black');
            y += COMP_H;
        }

        return y;
    }

    const rendCicloMap = calcularRendimientosCiclo(results.map(r => ({
        id: r.id, placa: r.placa, tipo_ingreso: r.tipo_ingreso,
        distancia_recorrida: r.distancia_recorrida, galones_consumidos: r.galones_consumidos
    })));

    // ── PASADA 1: construir estructura de recorridos por placa (en orden ASC) ──
    // placasOrden: orden de aparición de placas
    // placaData[placa]: { recorridos: [...], totales: {...} }
    // Cada recorrido: { resumen, filas[] }
    const placasOrden = [];
    const placaData   = {};

    const cicloActualMap = {};  // placa → recorrido en construcción

    // Solo guardar ciclos que tengan al menos un ingreso con galones reales
    // Las filas se invierten porque la query llega en r.id DESC (3°→2°→1°), se necesita 1°→2°→3°
    function cerrarRecorrido(placa) {
        const rec = cicloActualMap[placa];
        if (rec) {
            const filas = rec._filas || [];
            delete rec._filas;
            if (rec.ingresos > 0) {
                placaData[placa].recorridos.push({ resumen: rec, filas });
            }
            cicloActualMap[placa] = null;
        }
    }

    results.forEach(row => {
        // Ignorar registros sin tipo_ingreso válido (NULL, registros de inicio sin tipo, etc.)
        const tipoValido = row.tipo_ingreso === 'primer_ingreso' ||
                           row.tipo_ingreso === 'ingreso_intermedio' ||
                           row.tipo_ingreso === 'ultimo_ingreso' ||
                           row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
        if (!tipoValido) return;

        const esUltimo     = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
        const esPrimero    = row.tipo_ingreso === 'primer_ingreso';
        const esIntermedio = row.tipo_ingreso === 'ingreso_intermedio';
        const sinGalones   = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
        // esInicio: solo el primer_ingreso sin galones es "arranque" sin distancia real
        const esInicio     = esPrimero && sinGalones;
        const placa        = row.placa;

        if (!placaData[placa]) {
            placasOrden.push(placa);
            placaData[placa] = {
                recorridos: [],
                totales: { galones: 0, distancia: 0, monto: 0, rendimientoSum: 0, count: 0 }
            };
        }

        // Acumular totales de placa
        if (!esInicio) {
            placaData[placa].totales.galones   += Number(row.galones_consumidos);
            placaData[placa].totales.distancia += calcDistRow(row);
            placaData[placa].totales.monto     += Number(row.monto);
            if (esUltimo && rendCicloMap.has(row.id) && rendCicloMap.get(row.id) != null) {
                placaData[placa].totales.rendimientoSum += parseFloat(rendCicloMap.get(row.id));
                placaData[placa].totales.count++;
            }
        }

        // ── Gestión del ciclo activo ──
        if (esPrimero) {
            // Conservar recorridoEstimado del ciclo anterior si el nuevo no trae uno
            const recEstPrevio = cicloActualMap[placa] ? cicloActualMap[placa].recorridoEstimado : null;
            if (cicloActualMap[placa]) cerrarRecorrido(placa);
            cicloActualMap[placa] = {
                galones: 0, distancia: 0, monto: 0, ingresos: 0,
                fechaInicio: row.fecha_formateada,
                maxId: row.id,
                maxFecha: row.fecha ? new Date(row.fecha) : new Date(0),
                recorridoEstimado: row.recorrido_estimado != null ? row.recorrido_estimado : recEstPrevio,
                placaDescripcion:  row.placa_descripcion  || '—',
                placaTonelaje:     row.placa_tonelaje,
                placaConsumo:      row.placa_consumo_estimado,
                _filas: []
            };
        } else if (!cicloActualMap[placa]) {
            cicloActualMap[placa] = {
                galones: 0, distancia: 0, monto: 0, ingresos: 0,
                fechaInicio: row.fecha_formateada,
                maxId: row.id,
                maxFecha: row.fecha ? new Date(row.fecha) : new Date(0),
                recorridoEstimado: null,
                placaDescripcion:  row.placa_descripcion  || '—',
                placaTonelaje:     row.placa_tonelaje,
                placaConsumo:      row.placa_consumo_estimado,
                _filas: []
            };
        }

        // Actualizar maxId y maxFecha con la fecha real de cada fila del ciclo
        if (row.id > cicloActualMap[placa].maxId) cicloActualMap[placa].maxId = row.id;
        const rowFecha = row.fecha ? new Date(row.fecha) : new Date(0);
        if (rowFecha > cicloActualMap[placa].maxFecha) cicloActualMap[placa].maxFecha = rowFecha;

        // Acumular galones y monto solo si tiene galones reales
        // La distancia del ultimo_ingreso siempre se suma (el vehículo recorrió aunque no tenga galones registrados)
        if (!esInicio) {
            cicloActualMap[placa].galones += Number(row.galones_consumidos);
            cicloActualMap[placa].monto   += Number(row.monto);
            cicloActualMap[placa].ingresos++;
        }
        if (!esInicio || esUltimo) {
            cicloActualMap[placa].distancia += calcDistRow(row);
        }

        // Agregar fila siempre (antes de cerrar)
        cicloActualMap[placa]._filas.push(row);

        // Cerrar al llegar al último ingreso
        if (esUltimo) cerrarRecorrido(placa);
    });

    // Cerrar cualquier ciclo abierto al final
    Object.keys(cicloActualMap).forEach(placa => {
        if (cicloActualMap[placa]) cerrarRecorrido(placa);
    });

    // ── PASADA 2: renderizar ──
    // Placas ordenadas por el maxId más alto de sus ciclos (registro más reciente primero).
    // Ciclos dentro de cada placa: ordenados por maxId DESC.
    // Filas dentro de cada ciclo: orden ASC (1° Primer → 2° Intermedio → 3° Último).
    // Ordenar placas por la fecha más reciente de su ciclo más reciente
    placasOrden.sort((a, b) => {
        const maxA = placaData[a].recorridos.reduce((m, c) => {
            const f = c.resumen.maxFecha ? c.resumen.maxFecha : new Date(0);
            return f > m ? f : m;
        }, new Date(0));
        const maxB = placaData[b].recorridos.reduce((m, c) => {
            const f = c.resumen.maxFecha ? c.resumen.maxFecha : new Date(0);
            return f > m ? f : m;
        }, new Date(0));
        return maxB - maxA;
    });

    let y = startY;
    y = dibujarEncabezados(y);

    placasOrden.forEach(placa => {
        const { recorridos, totales } = placaData[placa];

        // Ordenar ciclos por maxId descendente — el ID más alto = ciclo más recientemente ingresado
        const ciclosOrdenados = [...recorridos].sort((a, b) => {
            const fa = (a.resumen && a.resumen.maxId) ? a.resumen.maxId : 0;
            const fb = (b.resumen && b.resumen.maxId) ? b.resumen.maxId : 0;
            return fb - fa;
        });
        let numRecorrido = recorridos.length;

        ciclosOrdenados.forEach(({ resumen, filas }, cicloIdx) => {
            // Filas en orden ASC dentro del ciclo: 1° Primer → 2° Intermedio → 3° Último
            // Ciclos en DESC: cicloIdx=0 es el más reciente, cicloIdx=1 es el primer ciclo
            // galRendimiento del primer ciclo (cicloIdx>0):
            //   = intermedios + ultimo + adicional del ciclo actual
            //   + primer_ingreso del ciclo anterior (más reciente = cicloIdx-1)
            const galSinPrimero = filas
                .filter(r => r.tipo_ingreso !== 'primer_ingreso')
                .reduce((s, r) => s + (Number(r.galones_consumidos ?? r.galones ?? 0) || 0), 0);
            const cicloPrevio = cicloIdx > 0 ? ciclosOrdenados[cicloIdx - 1] : null;
            const galPrimerPrevio = cicloPrevio
                ? (() => {
                    const fp = cicloPrevio.filas.find(r => r.tipo_ingreso === 'primer_ingreso');
                    return fp ? (Number(fp.galones_consumidos ?? fp.galones ?? 0) || 0) : 0;
                  })()
                : 0;
            const galTotal = galSinPrimero + galPrimerPrevio;
            resumen.galRendimiento = galTotal;
            resumen.galones        = galTotal;

            // Incluir primer_ingreso del ciclo anterior en las filas a mostrar
            const filasConPrimerSiguiente = filas;

            // ── Separador visual entre ciclos ──
            if (cicloIdx > 0) {
                // Verificar espacio antes de dibujar separador
                if (y + 60 > doc.page.height - doc.page.margins.bottom - 10) {
                    doc.addPage(); y = dibujarEncabezados(50);
                } else {
                    y += 8;
                    doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
                       .strokeColor('black').lineWidth(1.2).stroke();
                    y += 8;
                    y = dibujarEncabezados(y);
                }
            }

            filasConPrimerSiguiente.forEach(row => {
                const esInicio     = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
                const esUltimo     = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
                const esPrimero    = row.tipo_ingreso === 'primer_ingreso';
                const esIntermedio = row.tipo_ingreso === 'ingreso_intermedio';

                let rendCol;
                if (esUltimo) {
                    const rc = rendCicloMap.get(row.id);
                    rendCol = rc != null ? rc : '—';
                } else if (esPrimero || esIntermedio) {
                    rendCol = '—';
                } else {
                    rendCol = esInicio ? '—' : Number(row.rendimiento).toFixed(2);
                }

                const tc = row.tipo_combustible || 'N/A';
                const destinosExtra = [
                    row.destino_1, row.destino_2, row.destino_3,
                    row.destino_4, row.destino_5, row.destino_6
                ].filter(d => d && d !== '—').join('\n') || '—';

                const rowData = [
                    row.placa,
                    Number(row.km_inicial).toLocaleString(),
                    Number(row.km_actual).toLocaleString(),
                    esInicio ? '—' : calcDistRow(row).toLocaleString(),
                    row.recorrido_estimado != null ? String(row.recorrido_estimado) + ' km' : '—',
                    esInicio ? '—' : Number(row.galones_consumidos).toFixed(2),
                    tc.length > 11 ? tc.substring(0, 10) + '.' : tc,
                    rendCol,
                    row.numero_vale    || '—',
                    row.numero_factura || '—',
                    esInicio ? '—' : 'Q' + Number(row.monto).toFixed(2),
                    formatearTipoIngreso(row.tipo_ingreso),
                    row.usuario_nombre || '—',
                    row.piloto   || '—',
                    row.proyecto || '—',
                    row.fecha_formateada || '—',
                    destinosExtra
                ];

                const altoFila = calcularAltoFila(rowData);
                if (y + altoFila > doc.page.height - doc.page.margins.bottom - 10) {
                    doc.addPage(); y = dibujarEncabezados(50);
                }

                // Fondo alternado: primer_ingreso = gris muy suave, resto blanco
                const bgColor = esPrimero ? '#f7f7f7' : '#ffffff';
                doc.rect(margenIzquierdo, y, tablaAncho, altoFila).fill(bgColor);

                // Dibujar cada celda en posición fija — save/restore aísla el cursor de PDFKit
                let x = margenIzquierdo;
                rowData.forEach((cell, i) => {
                    const PAD_H = 3;
                    const texto = (cell === null || cell === undefined || cell === '') ? '—' : String(cell);
                    // Clip a la celda para que el texto nunca desborde ni genere páginas extra
                    doc.save();
                    doc.rect(x, y, colWidths[i], altoFila).clip();
                    doc.font('Helvetica').fontSize(FONT_SIZE).fillColor('black')
                       .text(texto, x + PAD_H, y + ROW_PAD,
                             { width: colWidths[i] - PAD_H * 2, align: 'center',
                               lineBreak: true, lineGap: 1 });
                    doc.restore();
                    // Línea vertical derecha de cada columna
                    doc.moveTo(x + colWidths[i], y)
                       .lineTo(x + colWidths[i], y + altoFila)
                       .strokeColor('#dddddd').lineWidth(0.3).stroke();
                    x += colWidths[i];
                });
                // Borde izquierdo
                doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo, y + altoFila)
                   .strokeColor('#dddddd').lineWidth(0.3).stroke();

                y += altoFila;
                // Línea horizontal inferior de la fila
                doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
                   .strokeColor('#aaaaaa').lineWidth(0.4).stroke();
            });

            // Resumen del recorrido después de sus filas — siempre mostrar aunque el ciclo esté abierto
            if (resumen && resumen.ingresos > 0) {
                if (y + 20 > doc.page.height - doc.page.margins.bottom - 10) {
                    doc.addPage(); y = dibujarEncabezados(50);
                }
                y = dibujarResumenRecorrido(y, numRecorrido, placa, resumen);
            }
            numRecorrido--;
        });

        // Totales de placa al final
        if (totales.count > 0) {
            if (y + 20 > doc.page.height - doc.page.margins.bottom - 10) {
                doc.addPage(); y = dibujarEncabezados(50);
            }
            y = mostrarTotalesPorPlaca(doc, margenIzquierdo, tablaAncho, y, placa, { [placa]: totales });
        }
    });

    y += 12;
    doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
       .strokeColor('black').lineWidth(0.8).stroke();
    return y;
}

function renderPDFTableV2(doc, results, startY) {
    const colWidths = [36, 33, 33, 38, 38, 36, 44, 36, 36, 38, 40, 44, 44, 40, 44, 48, 72];
    const headers   = [
        'Placa', 'Km\nInicial', 'Km\nActual', 'Distancia\n(km)', 'Recorrido\nEst.(km)', 'Galones',
        'Tipo\nCombustible', 'Rendim.\nkm/gal', 'N° Vale', 'N° Factura', 'Monto\n(Q)',
        'Tipo\nIngreso', 'Usuario', 'Piloto', 'Proyecto', 'Fecha', 'Destinos'
    ];
    const tablaAncho      = colWidths.reduce((a, b) => a + b, 0);
    const margenIzquierdo = (doc.page.width - tablaAncho) / 2;
    const FONT_SIZE       = 6.5;
    const LINE_HEIGHT     = FONT_SIZE * 1.25;
    const ROW_PAD         = 4;

    function dibujarEncabezados(yPos) {
        const HDR_H = 28;
        // Fondo negro para el encabezado
        doc.rect(margenIzquierdo, yPos, tablaAncho, HDR_H).fill('#222222');
        doc.font('Helvetica-Bold').fontSize(6.8).fillColor('white');
        let xh = margenIzquierdo;
        headers.forEach((h, i) => {
            doc.save();
            doc.rect(xh, yPos, colWidths[i], HDR_H).clip();
            doc.text(h, xh + 2, yPos + 4, { width: colWidths[i] - 4, align: 'center', lineGap: 1 });
            doc.restore();
            // Línea vertical entre columnas
            doc.moveTo(xh + colWidths[i], yPos).lineTo(xh + colWidths[i], yPos + HDR_H)
               .strokeColor('#555555').lineWidth(0.4).stroke();
            xh += colWidths[i];
        });
        // Línea inferior del encabezado
        doc.moveTo(margenIzquierdo, yPos + HDR_H)
           .lineTo(margenIzquierdo + tablaAncho, yPos + HDR_H)
           .strokeColor('black').lineWidth(1).stroke();
        doc.font('Helvetica').fontSize(FONT_SIZE).fillColor('black');
        return yPos + HDR_H + ROW_PAD;
    }

    function calcularAltoFila(rowData) {
        let maxAlto = LINE_HEIGHT + ROW_PAD * 2;
        rowData.forEach((cell, i) => {
            const texto  = String(cell);
            const partes = texto.split('\n');
            const esDestinosCol = (i === 16);
            const numDest   = esDestinosCol ? partes.length : 0;
            const lineGap   = (esDestinosCol && numDest > 3) ? 4 : 1;
            const lineTotal = LINE_HEIGHT + lineGap;
            const charsPorLinea = Math.max(1, Math.floor(colWidths[i] / (FONT_SIZE * 0.52)));
            let lineas = 0;
            partes.forEach(p => { lineas += Math.max(1, Math.ceil((p.length || 1) / charsPorLinea)); });
            const altoCol = lineas * lineTotal + ROW_PAD * 2;
            if (altoCol > maxAlto) maxAlto = altoCol;
        });
        return maxAlto;
    }

    function dibujarResumenRecorrido(y, numeroRecorrido, placa, rec) {
        if (!rec || (rec.galones <= 0 && rec.distancia <= 0)) return y;
        y += 6;
        const rend   = rec.galones > 0 ? (rec.distancia / rec.galones).toFixed(2) : '—';
        const recEst = rec.recorridoEstimado != null ? `${rec.recorridoEstimado} km` : '—';

        // ── Cabecera: RECORRIDO + PLACA + info del vehículo ──
        const HDR_H = 34;
        doc.rect(margenIzquierdo, y, tablaAncho, HDR_H).fill('#f0f0f0');
        doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
           .strokeColor('black').lineWidth(1).stroke();

        // Bloque RECORRIDO + número
        doc.save();
        doc.rect(margenIzquierdo, y, 58, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('RECORRIDO', margenIzquierdo + 4, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(16).fillColor('black')
           .text(`${numeroRecorrido}`, margenIzquierdo + 4, y + 11, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 58, y + 4)
           .lineTo(margenIzquierdo + 58, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque PLACA
        doc.save();
        doc.rect(margenIzquierdo + 62, y, 90, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('PLACA', margenIzquierdo + 62, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(11).fillColor('black')
           .text(`${placa}`, margenIzquierdo + 62, y + 13, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 152, y + 4)
           .lineTo(margenIzquierdo + 152, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque TIPO CAMIÓN
        const tipoCamion = rec.placaDescripcion || '—';
        doc.save();
        doc.rect(margenIzquierdo + 156, y, 130, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('TIPO CAMIÓN', margenIzquierdo + 156, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(8).fillColor('black')
           .text(tipoCamion, margenIzquierdo + 156, y + 14, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 286, y + 4)
           .lineTo(margenIzquierdo + 286, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque TONELAJE
        const tonelaje = rec.placaTonelaje != null ? `${rec.placaTonelaje} ton` : '—';
        doc.save();
        doc.rect(margenIzquierdo + 290, y, 90, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('TONELAJE', margenIzquierdo + 290, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor('black')
           .text(tonelaje, margenIzquierdo + 290, y + 14, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 380, y + 4)
           .lineTo(margenIzquierdo + 380, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque PARÁMETRO CONSUMO
        const consumo = rec.placaConsumo != null ? `${rec.placaConsumo} km/gal` : '—';
        doc.save();
        doc.rect(margenIzquierdo + 384, y, 110, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('PARÁMETRO CONSUMO', margenIzquierdo + 384, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor('black')
           .text(consumo, margenIzquierdo + 384, y + 14, { lineBreak: false });
        doc.restore();

        doc.moveTo(margenIzquierdo, y + HDR_H)
           .lineTo(margenIzquierdo + tablaAncho, y + HDR_H)
           .strokeColor('black').lineWidth(1).stroke();
        y += HDR_H;

        // ── Banda de datos del recorrido ──
        const DAT_H = 16;
        doc.rect(margenIzquierdo, y, tablaAncho, DAT_H).fill('#f5f5f5');
        doc.save();
        doc.rect(margenIzquierdo, y, tablaAncho, DAT_H).clip();
        doc.font('Helvetica-Bold').fontSize(7).fillColor('black');
        const label = `Galones: ${rec.galones.toFixed(2)}   ·   Distancia: ${rec.distancia.toLocaleString()} km   vs   Recorrido Estimado: ${recEst}   ·   Monto: Q${rec.monto.toFixed(2)}   ·   Rendimiento: ${rend} km/gal   ·   Ingresos: ${rec.ingresos}`;
        doc.text(label, margenIzquierdo + 8, y + 4, { width: tablaAncho - 16, align: 'center', lineBreak: false });
        doc.restore();
        doc.moveTo(margenIzquierdo, y + DAT_H)
           .lineTo(margenIzquierdo + tablaAncho, y + DAT_H)
           .strokeColor('black').lineWidth(0.8).stroke();
        y += DAT_H;

        // ── Justificacion emergente ──
        if (rec.recorridoEstimado != null && rec.distancia > 0) {
            const diff = rec.distancia - rec.recorridoEstimado;
            if (diff > 5) {
                const JUST_H = 20;
                if (y + JUST_H > doc.page.height - doc.page.margins.bottom - 10) {
                    doc.addPage();
                    y = 50;
                }
                doc.rect(margenIzquierdo, y, tablaAncho, JUST_H).fill('#fff0f0');
                doc.rect(margenIzquierdo, y, 5, JUST_H).fill('#c62828');
                doc.save();
                doc.rect(margenIzquierdo, y, tablaAncho, JUST_H).clip();
                doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#c62828')
                   .text(`Justificacion   La distancia recorrida supera el recorrido estimado por ${diff.toLocaleString()} km.`,
                         margenIzquierdo + 14, y + 6,
                         { width: tablaAncho - 22, lineBreak: false });
                doc.restore();
                doc.moveTo(margenIzquierdo, y + JUST_H)
                   .lineTo(margenIzquierdo + tablaAncho, y + JUST_H)
                   .strokeColor('#c62828').lineWidth(0.8).stroke();
                y += JUST_H;
            }
        }

        y += 6;
        return y;
    }

    const rendCicloMap = calcularRendimientosCiclo(results.map(r => ({
        id: r.id, placa: r.placa, tipo_ingreso: r.tipo_ingreso,
        distancia_recorrida: r.distancia_recorrida, galones_consumidos: r.galones_consumidos
    })));

    // ── PASADA 1: construir estructura de recorridos por placa (en orden ASC) ──
    // placasOrden: orden de aparición de placas
    // placaData[placa]: { recorridos: [...], totales: {...} }
    // Cada recorrido: { resumen, filas[] }
    const placasOrden = [];
    const placaData   = {};

    const cicloActualMap = {};  // placa → recorrido en construcción

    // Solo guardar ciclos que tengan al menos un ingreso con galones reales
    // Las filas se invierten porque la query llega en r.id DESC (3°→2°→1°), se necesita 1°→2°→3°
    function cerrarRecorrido(placa) {
        const rec = cicloActualMap[placa];
        if (rec) {
            const filas = rec._filas || [];
            delete rec._filas;
            if (rec.ingresos > 0) {
                placaData[placa].recorridos.push({ resumen: rec, filas });
            }
            cicloActualMap[placa] = null;
        }
    }

    results.forEach(row => {
        // Ignorar registros sin tipo_ingreso válido (NULL, registros de inicio sin tipo, etc.)
        const tipoValido = row.tipo_ingreso === 'primer_ingreso' ||
                           row.tipo_ingreso === 'ingreso_intermedio' ||
                           row.tipo_ingreso === 'ultimo_ingreso' ||
                           row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
        if (!tipoValido) return;

        const esUltimo     = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
        const esPrimero    = row.tipo_ingreso === 'primer_ingreso';
        const esIntermedio = row.tipo_ingreso === 'ingreso_intermedio';
        const sinGalones   = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
        // esInicio: solo el primer_ingreso sin galones es "arranque" sin distancia real
        const esInicio     = esPrimero && sinGalones;
        const placa        = row.placa;

        if (!placaData[placa]) {
            placasOrden.push(placa);
            placaData[placa] = {
                recorridos: [],
                totales: { galones: 0, distancia: 0, monto: 0, rendimientoSum: 0, count: 0 }
            };
        }

        // Acumular totales de placa
        if (!esInicio) {
            placaData[placa].totales.galones   += Number(row.galones_consumidos);
            placaData[placa].totales.distancia += calcDistRow(row);
            placaData[placa].totales.monto     += Number(row.monto);
            if (esUltimo && rendCicloMap.has(row.id) && rendCicloMap.get(row.id) != null) {
                placaData[placa].totales.rendimientoSum += parseFloat(rendCicloMap.get(row.id));
                placaData[placa].totales.count++;
            }
        }

        // ── Gestión del ciclo activo ──
        if (esPrimero) {
            // Conservar recorridoEstimado del ciclo anterior si el nuevo no trae uno
            const recEstPrevio = cicloActualMap[placa] ? cicloActualMap[placa].recorridoEstimado : null;
            if (cicloActualMap[placa]) cerrarRecorrido(placa);
            cicloActualMap[placa] = {
                galones: 0, distancia: 0, monto: 0, ingresos: 0,
                fechaInicio: row.fecha_formateada,
                maxId: row.id,
                maxFecha: row.fecha ? new Date(row.fecha) : new Date(0),
                recorridoEstimado: row.recorrido_estimado != null ? row.recorrido_estimado : recEstPrevio,
                placaDescripcion:  row.placa_descripcion  || '—',
                placaTonelaje:     row.placa_tonelaje,
                placaConsumo:      row.placa_consumo_estimado,
                _filas: []
            };
        } else if (!cicloActualMap[placa]) {
            cicloActualMap[placa] = {
                galones: 0, distancia: 0, monto: 0, ingresos: 0,
                fechaInicio: row.fecha_formateada,
                maxId: row.id,
                maxFecha: row.fecha ? new Date(row.fecha) : new Date(0),
                recorridoEstimado: null,
                placaDescripcion:  row.placa_descripcion  || '—',
                placaTonelaje:     row.placa_tonelaje,
                placaConsumo:      row.placa_consumo_estimado,
                _filas: []
            };
        }

        // Actualizar maxId y maxFecha con la fecha real de cada fila del ciclo
        if (row.id > cicloActualMap[placa].maxId) cicloActualMap[placa].maxId = row.id;
        const rowFecha = row.fecha ? new Date(row.fecha) : new Date(0);
        if (rowFecha > cicloActualMap[placa].maxFecha) cicloActualMap[placa].maxFecha = rowFecha;

        // Acumular galones y monto solo si tiene galones reales
        // La distancia del ultimo_ingreso siempre se suma (el vehículo recorrió aunque no tenga galones registrados)
        if (!esInicio) {
            cicloActualMap[placa].galones += Number(row.galones_consumidos);
            cicloActualMap[placa].monto   += Number(row.monto);
            cicloActualMap[placa].ingresos++;
        }
        if (!esInicio || esUltimo) {
            cicloActualMap[placa].distancia += calcDistRow(row);
        }

        // Agregar fila siempre (antes de cerrar)
        cicloActualMap[placa]._filas.push(row);

        // Cerrar al llegar al último ingreso
        if (esUltimo) cerrarRecorrido(placa);
    });

    // Cerrar cualquier ciclo abierto al final
    Object.keys(cicloActualMap).forEach(placa => {
        if (cicloActualMap[placa]) cerrarRecorrido(placa);
    });

    // ── PASADA 2: renderizar ──
    // Placas ordenadas por el maxId más alto de sus ciclos (registro más reciente primero).
    // Ciclos dentro de cada placa: ordenados por maxId DESC.
    // Filas dentro de cada ciclo: orden ASC (1° Primer → 2° Intermedio → 3° Último).
    // Ordenar placas por la fecha más reciente de su ciclo más reciente
    placasOrden.sort((a, b) => {
        const maxA = placaData[a].recorridos.reduce((m, c) => {
            const f = c.resumen.maxFecha ? c.resumen.maxFecha : new Date(0);
            return f > m ? f : m;
        }, new Date(0));
        const maxB = placaData[b].recorridos.reduce((m, c) => {
            const f = c.resumen.maxFecha ? c.resumen.maxFecha : new Date(0);
            return f > m ? f : m;
        }, new Date(0));
        return maxB - maxA;
    });

    let y = startY;
    y = dibujarEncabezados(y);

    placasOrden.forEach(placa => {
        const { recorridos, totales } = placaData[placa];

        // V3: ordenar ASC para que c2=primer ciclo(más antiguo, completo) y c1=segundo ciclo
        const ciclosOrdenados = [...recorridos].sort((a, b) => {
            const fa = (a.resumen && a.resumen.maxId) ? a.resumen.maxId : 0;
            const fb = (b.resumen && b.resumen.maxId) ? b.resumen.maxId : 0;
            return fa - fb;
        });
        let numRecorrido = recorridos.length;

        // ── Agrupar ciclos de 2 en 2 ──
        const gruposCiclos = [];
        for (let gi = 0; gi < ciclosOrdenados.length; gi += 2) {
            const c1 = ciclosOrdenados[gi];
            const c2 = ciclosOrdenados[gi + 1] || null;
            if (c2) {
                // Unir los dos ciclos: sumar resumen y concatenar filas
                const resumenUnido = {
                    galones:           c1.resumen.galones    + c2.resumen.galones,
                    distancia:         c1.resumen.distancia  + c2.resumen.distancia,
                    monto:             c1.resumen.monto      + c2.resumen.monto,
                    ingresos:          c1.resumen.ingresos   + c2.resumen.ingresos,
                    recorridoEstimado: c1.resumen.recorridoEstimado || c2.resumen.recorridoEstimado,
                    placaDescripcion:  c1.resumen.placaDescripcion,
                    placaTonelaje:     c1.resumen.placaTonelaje,
                    placaConsumo:      c1.resumen.placaConsumo,
                    maxId:             Math.max(c1.resumen.maxId, c2.resumen.maxId),
                    fechaInicio:       c2.resumen.fechaInicio  // ciclo más antiguo (c2 viene después en desc)
                };
                const filasUnidas = [...c2.filas, ...c1.filas]; // ASC: primero el más antiguo
                gruposCiclos.push({ resumen: resumenUnido, filas: filasUnidas, numRecorrido });
            } else {
                gruposCiclos.push({ resumen: c1.resumen, filas: c1.filas, numRecorrido });
            }
            numRecorrido--;
        }

        gruposCiclos.forEach(({ resumen, filas, numRecorrido: numRec }) => {
            filas.forEach(row => {
                const esInicio     = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
                const esUltimo     = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
                const esPrimero    = row.tipo_ingreso === 'primer_ingreso';
                const esIntermedio = row.tipo_ingreso === 'ingreso_intermedio';

                let rendCol;
                if (esUltimo) {
                    const rc = rendCicloMap.get(row.id);
                    rendCol = rc != null ? rc : '—';
                } else if (esPrimero || esIntermedio) {
                    rendCol = '—';
                } else {
                    rendCol = esInicio ? '—' : Number(row.rendimiento).toFixed(2);
                }

                const tc = row.tipo_combustible || 'N/A';
                const destinosExtra = [
                    row.destino_1, row.destino_2, row.destino_3,
                    row.destino_4, row.destino_5, row.destino_6
                ].filter(d => d && d !== '—').join('\n') || '—';

                const rowData = [
                    row.placa,
                    Number(row.km_inicial).toLocaleString(),
                    Number(row.km_actual).toLocaleString(),
                    esInicio ? '—' : calcDistRow(row).toLocaleString(),
                    row.recorrido_estimado != null ? String(row.recorrido_estimado) + ' km' : '—',
                    esInicio ? '—' : Number(row.galones_consumidos).toFixed(2),
                    tc.length > 11 ? tc.substring(0, 10) + '.' : tc,
                    rendCol,
                    row.numero_vale    || '—',
                    row.numero_factura || '—',
                    esInicio ? '—' : 'Q' + Number(row.monto).toFixed(2),
                    formatearTipoIngreso(row.tipo_ingreso),
                    row.usuario_nombre || '—',
                    row.piloto   || '—',
                    row.proyecto || '—',
                    row.fecha_formateada || '—',
                    destinosExtra
                ];

                const altoFila = calcularAltoFila(rowData);
                if (y + altoFila > doc.page.height - doc.page.margins.bottom - 10) {
                    doc.addPage(); y = dibujarEncabezados(50);
                }

                // Fondo alternado: primer_ingreso = gris muy suave, resto blanco
                const bgColor = esPrimero ? '#f7f7f7' : '#ffffff';
                doc.rect(margenIzquierdo, y, tablaAncho, altoFila).fill(bgColor);

                // Dibujar cada celda en posición fija — save/restore aísla el cursor de PDFKit
                let x = margenIzquierdo;
                rowData.forEach((cell, i) => {
                    const PAD_H = 3;
                    const texto = (cell === null || cell === undefined || cell === '') ? '—' : String(cell);
                    // Clip a la celda para que el texto nunca desborde ni genere páginas extra
                    doc.save();
                    doc.rect(x, y, colWidths[i], altoFila).clip();
                    doc.font('Helvetica').fontSize(FONT_SIZE).fillColor('black')
                       .text(texto, x + PAD_H, y + ROW_PAD,
                             { width: colWidths[i] - PAD_H * 2, align: 'center',
                               lineBreak: true, lineGap: 1 });
                    doc.restore();
                    // Línea vertical derecha de cada columna
                    doc.moveTo(x + colWidths[i], y)
                       .lineTo(x + colWidths[i], y + altoFila)
                       .strokeColor('#dddddd').lineWidth(0.3).stroke();
                    x += colWidths[i];
                });
                // Borde izquierdo
                doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo, y + altoFila)
                   .strokeColor('#dddddd').lineWidth(0.3).stroke();

                y += altoFila;
                // Línea horizontal inferior de la fila
                doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
                   .strokeColor('#aaaaaa').lineWidth(0.4).stroke();
            });

            // Resumen del recorrido después de sus filas
            if (resumen && resumen.galones > 0) {
                if (y + 20 > doc.page.height - doc.page.margins.bottom - 10) {
                    doc.addPage(); y = dibujarEncabezados(50);
                }
                y = dibujarResumenRecorrido(y, numRec, placa, resumen);
            }
        });

        // Totales de placa al final
        if (totales.count > 0) {
            if (y + 20 > doc.page.height - doc.page.margins.bottom - 10) {
                doc.addPage(); y = dibujarEncabezados(50);
            }
            y = mostrarTotalesPorPlaca(doc, margenIzquierdo, tablaAncho, y, placa, { [placa]: totales });
        }
    });

    y += 12;
    doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
       .strokeColor('black').lineWidth(0.8).stroke();
    return y;
}

function renderPDFTableV3(doc, results, startY) {
    const colWidths = [36, 33, 33, 38, 38, 36, 40, 44, 36, 36, 38, 40, 44, 44, 40, 44, 48, 60];
    const headers   = [
        'Placa', 'Km\nInicial', 'Km\nActual', 'Distancia\n(km)', 'Recorrido\nEst.(km)', 'Galones\n1er Ciclo',
        'Galones\n2do Ciclo', 'Tipo\nCombustible', 'Rendim.\nkm/gal', 'N° Vale', 'N° Factura', 'Monto\n(Q)',
        'Tipo\nIngreso', 'Usuario', 'Piloto', 'Proyecto', 'Fecha', 'Destinos'
    ];
    const tablaAncho      = colWidths.reduce((a, b) => a + b, 0);
    const margenIzquierdo = (doc.page.width - tablaAncho) / 2;
    const FONT_SIZE       = 6.5;
    const LINE_HEIGHT     = FONT_SIZE * 1.25;
    const ROW_PAD         = 4;

    function dibujarEncabezados(yPos) {
        const HDR_H = 28;
        // Fondo negro para el encabezado
        doc.rect(margenIzquierdo, yPos, tablaAncho, HDR_H).fill('#222222');
        doc.font('Helvetica-Bold').fontSize(6.8).fillColor('white');
        let xh = margenIzquierdo;
        headers.forEach((h, i) => {
            doc.save();
            doc.rect(xh, yPos, colWidths[i], HDR_H).clip();
            doc.text(h, xh + 2, yPos + 4, { width: colWidths[i] - 4, align: 'center', lineGap: 1 });
            doc.restore();
            // Línea vertical entre columnas
            doc.moveTo(xh + colWidths[i], yPos).lineTo(xh + colWidths[i], yPos + HDR_H)
               .strokeColor('#555555').lineWidth(0.4).stroke();
            xh += colWidths[i];
        });
        // Línea inferior del encabezado
        doc.moveTo(margenIzquierdo, yPos + HDR_H)
           .lineTo(margenIzquierdo + tablaAncho, yPos + HDR_H)
           .strokeColor('black').lineWidth(1).stroke();
        doc.font('Helvetica').fontSize(FONT_SIZE).fillColor('black');
        return yPos + HDR_H + ROW_PAD;
    }

    function calcularAltoFila(rowData) {
        let maxAlto = LINE_HEIGHT + ROW_PAD * 2;
        rowData.forEach((cell, i) => {
            const texto  = String(cell);
            const partes = texto.split('\n');
            const esDestinosCol = (i === 16);
            const numDest   = esDestinosCol ? partes.length : 0;
            const lineGap   = (esDestinosCol && numDest > 3) ? 4 : 1;
            const lineTotal = LINE_HEIGHT + lineGap;
            const charsPorLinea = Math.max(1, Math.floor(colWidths[i] / (FONT_SIZE * 0.52)));
            let lineas = 0;
            partes.forEach(p => { lineas += Math.max(1, Math.ceil((p.length || 1) / charsPorLinea)); });
            const altoCol = lineas * lineTotal + ROW_PAD * 2;
            if (altoCol > maxAlto) maxAlto = altoCol;
        });
        return maxAlto;
    }

    function dibujarResumenRecorrido(y, numeroRecorrido, placa, rec) {
        if (!rec || (rec.galones <= 0 && rec.distancia <= 0)) return y;
        y += 6;
        // V3: usar rendimientoV3 precalculado si existe (distancia total / galones primer ciclo)
        const rend   = rec.rendimientoV3 !== undefined ? rec.rendimientoV3
                     : rec.galones > 0 ? (rec.distancia / rec.galones).toFixed(2) : '—';
        const recEst = rec.recorridoEstimado != null ? `${rec.recorridoEstimado} km` : '—';

        // ── Cabecera: RECORRIDO + PLACA + info del vehículo ──
        const HDR_H = 34;
        doc.rect(margenIzquierdo, y, tablaAncho, HDR_H).fill('#f0f0f0');
        doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
           .strokeColor('black').lineWidth(1).stroke();

        // Bloque RECORRIDO + número
        doc.save();
        doc.rect(margenIzquierdo, y, 58, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('RECORRIDO', margenIzquierdo + 4, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(16).fillColor('black')
           .text(`${numeroRecorrido}`, margenIzquierdo + 4, y + 11, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 58, y + 4)
           .lineTo(margenIzquierdo + 58, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque PLACA
        doc.save();
        doc.rect(margenIzquierdo + 62, y, 90, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('PLACA', margenIzquierdo + 62, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(11).fillColor('black')
           .text(`${placa}`, margenIzquierdo + 62, y + 13, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 152, y + 4)
           .lineTo(margenIzquierdo + 152, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque TIPO CAMIÓN
        const tipoCamion = rec.placaDescripcion || '—';
        doc.save();
        doc.rect(margenIzquierdo + 156, y, 130, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('TIPO CAMIÓN', margenIzquierdo + 156, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(8).fillColor('black')
           .text(tipoCamion, margenIzquierdo + 156, y + 14, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 286, y + 4)
           .lineTo(margenIzquierdo + 286, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque TONELAJE
        const tonelaje = rec.placaTonelaje != null ? `${rec.placaTonelaje} ton` : '—';
        doc.save();
        doc.rect(margenIzquierdo + 290, y, 90, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('TONELAJE', margenIzquierdo + 290, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor('black')
           .text(tonelaje, margenIzquierdo + 290, y + 14, { lineBreak: false });
        doc.restore();

        // Separador vertical
        doc.moveTo(margenIzquierdo + 380, y + 4)
           .lineTo(margenIzquierdo + 380, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        // Bloque PARÁMETRO CONSUMO
        const consumo = rec.placaConsumo != null ? `${rec.placaConsumo} km/gal` : '—';
        doc.save();
        doc.rect(margenIzquierdo + 384, y, 110, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('PARÁMETRO CONSUMO', margenIzquierdo + 384, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor('black')
           .text(consumo, margenIzquierdo + 384, y + 14, { lineBreak: false });
        doc.restore();

        doc.moveTo(margenIzquierdo, y + HDR_H)
           .lineTo(margenIzquierdo + tablaAncho, y + HDR_H)
           .strokeColor('black').lineWidth(1).stroke();
        y += HDR_H;

        // ── Banda de datos del recorrido ──
        const DAT_H = 16;
        doc.rect(margenIzquierdo, y, tablaAncho, DAT_H).fill('#f5f5f5');
        doc.save();
        doc.rect(margenIzquierdo, y, tablaAncho, DAT_H).clip();
        doc.font('Helvetica-Bold').fontSize(7).fillColor('black');
        const label = `Galones: ${rec.galones.toFixed(2)}  |  Distancia: ${rec.distancia.toLocaleString()} km  vs  Recorrido Estimado: ${recEst}  |  Monto: Q${rec.monto.toFixed(2)}  |  Rendimiento: ${rend} km/gal  |  Ingresos: ${rec.ingresos}`;
        doc.text(label, margenIzquierdo + 8, y + 4, { width: tablaAncho - 16, align: 'center', lineBreak: false });
        doc.restore();
        doc.moveTo(margenIzquierdo, y + DAT_H)
           .lineTo(margenIzquierdo + tablaAncho, y + DAT_H)
           .strokeColor('black').lineWidth(0.8).stroke();
        y += DAT_H;

        // ── Justificacion emergente ──
        if (rec.recorridoEstimado != null && rec.distancia > 0) {
            const diff = rec.distancia - rec.recorridoEstimado;
            if (diff > 5) {
                const JUST_H = 20;
                if (y + JUST_H > doc.page.height - doc.page.margins.bottom - 10) {
                    doc.addPage();
                    y = 50;
                }
                doc.rect(margenIzquierdo, y, tablaAncho, JUST_H).fill('#fff0f0');
                doc.rect(margenIzquierdo, y, 5, JUST_H).fill('#c62828');
                doc.save();
                doc.rect(margenIzquierdo, y, tablaAncho, JUST_H).clip();
                doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#c62828')
                   .text(`Justificacion   La distancia recorrida supera el recorrido estimado por ${diff.toLocaleString()} km.`,
                         margenIzquierdo + 14, y + 6,
                         { width: tablaAncho - 22, lineBreak: false });
                doc.restore();
                doc.moveTo(margenIzquierdo, y + JUST_H)
                   .lineTo(margenIzquierdo + tablaAncho, y + JUST_H)
                   .strokeColor('#c62828').lineWidth(0.8).stroke();
                y += JUST_H;
            }
        }

        // ── Alerta: Parámetro Consumo vs Rendimiento ──
        if (rec.placaConsumo != null && rec.galones > 0) {
            const rendNum   = parseFloat(rend);
            const consumoNum = parseFloat(rec.placaConsumo);
            const diff       = rendNum - consumoNum;
            const esEficiente = rendNum >= consumoNum;
            const COMP_H = 22;
            if (y + COMP_H > doc.page.height - doc.page.margins.bottom - 10) { doc.addPage(); y = 50; }

            // Fondo verde o rojo según comparación
            doc.rect(margenIzquierdo, y, tablaAncho, COMP_H)
               .fill(esEficiente ? '#e8f5e9' : '#ffebee');
            doc.rect(margenIzquierdo, y, 5, COMP_H)
               .fill(esEficiente ? '#2e7d32' : '#c62828');

            const icono  = esEficiente ? '▲' : '▼';
            const color  = esEficiente ? '#2e7d32' : '#c62828';
            const estado = esEficiente ? 'EFICIENTE' : 'POR DEBAJO DEL PARÁMETRO';
            const difStr = Math.abs(diff).toFixed(2);
            const msg    = esEficiente
                ? `${icono} ${estado}   Parámetro Consumo: ${consumoNum} km/gal   Rendimiento: ${rendNum} km/gal   Diferencia: +${difStr} km/gal por encima del parámetro`
                : `${icono} ${estado}   Parámetro Consumo: ${consumoNum} km/gal   Rendimiento: ${rendNum} km/gal   Diferencia: -${difStr} km/gal por debajo del parámetro`;

            doc.save();
            doc.rect(margenIzquierdo, y, tablaAncho, COMP_H).clip();
            doc.font('Helvetica-Bold').fontSize(7.5).fillColor(color)
               .text(`PARÁMETRO CONSUMO vs RENDIMIENTO   `, margenIzquierdo + 14, y + 4,
                     { continued: true, lineBreak: false });
            doc.font('Helvetica').fillColor(color)
               .text(msg, { lineBreak: false });
            doc.restore();
            doc.moveTo(margenIzquierdo, y + COMP_H)
               .lineTo(margenIzquierdo + tablaAncho, y + COMP_H)
               .strokeColor(esEficiente ? '#2e7d32' : '#c62828').lineWidth(0.8).stroke();
            doc.strokeColor('black');
            y += COMP_H;
        }

        y += 6;
        return y;
    }

    const rendCicloMap = calcularRendimientosCiclo(results.map(r => ({
        id: r.id, placa: r.placa, tipo_ingreso: r.tipo_ingreso,
        distancia_recorrida: r.distancia_recorrida, galones_consumidos: r.galones_consumidos
    })));

    // ── PASADA 1: construir estructura de recorridos por placa (en orden ASC) ──
    // placasOrden: orden de aparición de placas
    // placaData[placa]: { recorridos: [...], totales: {...} }
    // Cada recorrido: { resumen, filas[] }
    const placasOrden = [];
    const placaData   = {};

    const cicloActualMap = {};  // placa → recorrido en construcción

    // Solo guardar ciclos que tengan al menos un ingreso con galones reales
    // Las filas se invierten porque la query llega en r.id DESC (3°→2°→1°), se necesita 1°→2°→3°
    function cerrarRecorrido(placa) {
        const rec = cicloActualMap[placa];
        if (rec) {
            const filas = rec._filas || [];
            delete rec._filas;
            if (rec.ingresos > 0) {
                placaData[placa].recorridos.push({ resumen: rec, filas });
            }
            cicloActualMap[placa] = null;
        }
    }

    results.forEach(row => {
        // Ignorar registros sin tipo_ingreso válido (NULL, registros de inicio sin tipo, etc.)
        const tipoValido = row.tipo_ingreso === 'primer_ingreso' ||
                           row.tipo_ingreso === 'ingreso_intermedio' ||
                           row.tipo_ingreso === 'ultimo_ingreso' ||
                           row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
        if (!tipoValido) return;

        const esUltimo     = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
        const esPrimero    = row.tipo_ingreso === 'primer_ingreso';
        const esIntermedio = row.tipo_ingreso === 'ingreso_intermedio';
        const sinGalones   = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
        // esInicio: solo el primer_ingreso sin galones es "arranque" sin distancia real
        const esInicio     = esPrimero && sinGalones;
        const placa        = row.placa;

        if (!placaData[placa]) {
            placasOrden.push(placa);
            placaData[placa] = {
                recorridos: [],
                totales: { galones: 0, distancia: 0, monto: 0, rendimientoSum: 0, count: 0 }
            };
        }

        // Acumular totales de placa
        if (!esInicio) {
            placaData[placa].totales.galones   += Number(row.galones_consumidos);
            placaData[placa].totales.distancia += calcDistRow(row);
            placaData[placa].totales.monto     += Number(row.monto);
            if (esUltimo && rendCicloMap.has(row.id) && rendCicloMap.get(row.id) != null) {
                placaData[placa].totales.rendimientoSum += parseFloat(rendCicloMap.get(row.id));
                placaData[placa].totales.count++;
            }
        }

        // ── Gestión del ciclo activo ──
        if (esPrimero) {
            // Conservar recorridoEstimado del ciclo anterior si el nuevo no trae uno
            const recEstPrevio = cicloActualMap[placa] ? cicloActualMap[placa].recorridoEstimado : null;
            if (cicloActualMap[placa]) cerrarRecorrido(placa);
            cicloActualMap[placa] = {
                galones: 0, distancia: 0, monto: 0, ingresos: 0,
                fechaInicio: row.fecha_formateada,
                maxId: row.id,
                maxFecha: row.fecha ? new Date(row.fecha) : new Date(0),
                recorridoEstimado: row.recorrido_estimado != null ? row.recorrido_estimado : recEstPrevio,
                placaDescripcion:  row.placa_descripcion  || '—',
                placaTonelaje:     row.placa_tonelaje,
                placaConsumo:      row.placa_consumo_estimado,
                _filas: []
            };
        } else if (!cicloActualMap[placa]) {
            cicloActualMap[placa] = {
                galones: 0, distancia: 0, monto: 0, ingresos: 0,
                fechaInicio: row.fecha_formateada,
                maxId: row.id,
                maxFecha: row.fecha ? new Date(row.fecha) : new Date(0),
                recorridoEstimado: null,
                placaDescripcion:  row.placa_descripcion  || '—',
                placaTonelaje:     row.placa_tonelaje,
                placaConsumo:      row.placa_consumo_estimado,
                _filas: []
            };
        }

        // Actualizar maxId y maxFecha con la fecha real de cada fila del ciclo
        if (row.id > cicloActualMap[placa].maxId) cicloActualMap[placa].maxId = row.id;
        const rowFecha = row.fecha ? new Date(row.fecha) : new Date(0);
        if (rowFecha > cicloActualMap[placa].maxFecha) cicloActualMap[placa].maxFecha = rowFecha;

        // Acumular galones y monto solo si tiene galones reales
        // La distancia del ultimo_ingreso siempre se suma (el vehículo recorrió aunque no tenga galones registrados)
        if (!esInicio) {
            cicloActualMap[placa].galones += Number(row.galones_consumidos);
            cicloActualMap[placa].monto   += Number(row.monto);
            cicloActualMap[placa].ingresos++;
        }
        if (!esInicio || esUltimo) {
            cicloActualMap[placa].distancia += calcDistRow(row);
        }

        // Agregar fila siempre (antes de cerrar)
        cicloActualMap[placa]._filas.push(row);

        // Cerrar al llegar al último ingreso
        if (esUltimo) cerrarRecorrido(placa);
    });

    // Cerrar cualquier ciclo abierto al final
    Object.keys(cicloActualMap).forEach(placa => {
        if (cicloActualMap[placa]) cerrarRecorrido(placa);
    });

    // ── PASADA 2: renderizar ──
    // Placas ordenadas por el maxId más alto de sus ciclos (registro más reciente primero).
    // Ciclos dentro de cada placa: ordenados por maxId DESC.
    // Filas dentro de cada ciclo: orden ASC (1° Primer → 2° Intermedio → 3° Último).
    // Ordenar placas por la fecha más reciente de su ciclo más reciente
    placasOrden.sort((a, b) => {
        const maxA = placaData[a].recorridos.reduce((m, c) => {
            const f = c.resumen.maxFecha ? c.resumen.maxFecha : new Date(0);
            return f > m ? f : m;
        }, new Date(0));
        const maxB = placaData[b].recorridos.reduce((m, c) => {
            const f = c.resumen.maxFecha ? c.resumen.maxFecha : new Date(0);
            return f > m ? f : m;
        }, new Date(0));
        return maxB - maxA;
    });

    let y = startY;
    y = dibujarEncabezados(y);

    placasOrden.forEach(placa => {
        const { recorridos, totales } = placaData[placa];

        // V3: ordenar ASC para que c2=primer ciclo(más antiguo, completo) y c1=segundo ciclo
        const ciclosOrdenados = [...recorridos].sort((a, b) => {
            const fa = (a.resumen && a.resumen.maxId) ? a.resumen.maxId : 0;
            const fb = (b.resumen && b.resumen.maxId) ? b.resumen.maxId : 0;
            return fa - fb;
        });
        let numRecorrido = recorridos.length;

        // ── Agrupar ciclos de 2 en 2 ──
        const gruposCiclos = [];
        for (let gi = 0; gi < ciclosOrdenados.length; gi += 2) {
            const c1 = ciclosOrdenados[gi];
            const c2 = ciclosOrdenados[gi + 1] || null;
            if (c2) {
                // Unir los dos ciclos: sumar resumen y concatenar filas
                // V3: solo el recorrido estimado del primer ciclo (c2)
                const recEstSuma = c2.resumen.recorridoEstimado != null ? c2.resumen.recorridoEstimado : null;

                // V3: primer ciclo (c1 ASC) sin primer_ingreso
                const galC1sinPrimero = c1.filas
                    .filter(r => String(r.tipo_ingreso).trim() !== 'primer_ingreso')
                    .reduce((s, r) => s + (Number(r.galones_consumidos ?? r.galones ?? 0) || 0), 0);
                // V3: segundo ciclo (c2 ASC) solo primer_ingreso
                const galC2soloPrimero = c2.filas
                    .filter(r => String(r.tipo_ingreso).trim() === 'primer_ingreso')
                    .reduce((s, r) => s + (Number(r.galones_consumidos ?? r.galones ?? 0) || 0), 0);
                const galTotalV3 = galC1sinPrimero + galC2soloPrimero;

                // V3: distancia calculada desde km_actual - km_inicial
                // excluir primer_ingreso del primer ciclo (c1 ASC)
                const kmDist = (r) => Math.max(0, Number(r.km_actual || 0) - Number(r.km_inicial || 0));
                // Solo distancia del primer ciclo (c1), sin primer_ingreso
                const distC1 = c1.filas
                    .filter(r => String(r.tipo_ingreso).trim() !== 'primer_ingreso')
                    .reduce((s, r) => s + kmDist(r), 0);
                const distTotalV3 = distC1; // segundo ciclo no aporta distancia

                const resumenUnido = {
                    galones: galTotalV3,
                    distancia: distTotalV3,
                    rendimientoV3: (() => {
                        return galTotalV3 > 0 ? (distTotalV3 / galTotalV3).toFixed(2) : '—';
                    })(),
                    monto:             c1.resumen.monto      + c2.resumen.monto,
                    ingresos:          c1.resumen.ingresos   + c2.resumen.ingresos,
                    recorridoEstimado: recEstSuma,
                    placaDescripcion:  c1.resumen.placaDescripcion,
                    placaTonelaje:     c1.resumen.placaTonelaje,
                    placaConsumo:      c1.resumen.placaConsumo,
                    maxId:             Math.max(c1.resumen.maxId, c2.resumen.maxId),
                    fechaInicio:       c2.resumen.fechaInicio,
                    galonesC2: galC1sinPrimero,   // primer ciclo sin primer_ingreso
                    galonesC1: galC2soloPrimero   // segundo ciclo solo primer_ingreso
                };
                const filasC2 = c2.filas.map(r => Object.assign({}, r, { _cicloNum: 1 })); // primer ciclo
                const filasC1 = c1.filas.map(r => Object.assign({}, r, { _cicloNum: 2 })); // segundo ciclo
                const filasUnidas = [...filasC2, ...filasC1];
                gruposCiclos.push({ resumen: resumenUnido, filas: filasUnidas, numRecorrido });
            } else {
                const filasConCiclo = c1.filas.map(r => Object.assign({}, r, { _cicloNum: 1 }));
                gruposCiclos.push({ resumen: c1.resumen, filas: filasConCiclo, numRecorrido });
            }
            numRecorrido--;
        }

        gruposCiclos.forEach(({ resumen, filas, numRecorrido: numRec }) => {
            filas.forEach(row => {
                const esInicio     = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
                const esUltimo     = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
                const esPrimero    = row.tipo_ingreso === 'primer_ingreso';
                const esIntermedio = row.tipo_ingreso === 'ingreso_intermedio';

                let rendCol;
                if (esUltimo) {
                    const rc = rendCicloMap.get(row.id);
                    rendCol = rc != null ? rc : '—';
                } else if (esPrimero || esIntermedio) {
                    rendCol = '—';
                } else {
                    rendCol = esInicio ? '—' : Number(row.rendimiento).toFixed(2);
                }

                const tc = row.tipo_combustible || 'N/A';
                const destinosExtra = [
                    row.destino_1, row.destino_2, row.destino_3,
                    row.destino_4, row.destino_5, row.destino_6
                ].filter(d => d && d !== '—').join('\n') || '—';

                const rowData = [
                    row.placa,
                    Number(row.km_inicial).toLocaleString(),
                    Number(row.km_actual).toLocaleString(),
                    esInicio ? '—' : calcDistRow(row).toLocaleString(),
                    row.recorrido_estimado != null ? String(row.recorrido_estimado) + ' km' : '—',
                    // V3: galones por ciclo
                    (() => { const ep = row._cicloNum === 1; return (!esInicio && ep) ? Number(row.galones_consumidos).toFixed(2) : '—'; })(),
                    (() => { const ep = row._cicloNum === 1; return (!esInicio && !ep) ? Number(row.galones_consumidos).toFixed(2) : '—'; })(),
                    tc.length > 11 ? tc.substring(0, 10) + '.' : tc,
                    rendCol,
                    row.numero_vale    || '—',
                    row.numero_factura || '—',
                    esInicio ? '—' : 'Q' + Number(row.monto).toFixed(2),
                    formatearTipoIngreso(row.tipo_ingreso),
                    row.usuario_nombre || '—',
                    row.piloto   || '—',
                    row.proyecto || '—',
                    row.fecha_formateada || '—',
                    destinosExtra
                ];

                const altoFila = calcularAltoFila(rowData);
                if (y + altoFila > doc.page.height - doc.page.margins.bottom - 10) {
                    doc.addPage(); y = dibujarEncabezados(50);
                }

                // Fondo alternado: primer_ingreso = gris muy suave, resto blanco
                const bgColor = esPrimero ? '#f7f7f7' : '#ffffff';
                doc.rect(margenIzquierdo, y, tablaAncho, altoFila).fill(bgColor);

                // Dibujar cada celda en posición fija — save/restore aísla el cursor de PDFKit
                let x = margenIzquierdo;
                rowData.forEach((cell, i) => {
                    const PAD_H = 3;
                    const texto = (cell === null || cell === undefined || cell === '') ? '—' : String(cell);
                    // Clip a la celda para que el texto nunca desborde ni genere páginas extra
                    doc.save();
                    doc.rect(x, y, colWidths[i], altoFila).clip();
                    doc.font('Helvetica').fontSize(FONT_SIZE).fillColor('black')
                       .text(texto, x + PAD_H, y + ROW_PAD,
                             { width: colWidths[i] - PAD_H * 2, align: 'center',
                               lineBreak: true, lineGap: 1 });
                    doc.restore();
                    // Línea vertical derecha de cada columna
                    doc.moveTo(x + colWidths[i], y)
                       .lineTo(x + colWidths[i], y + altoFila)
                       .strokeColor('#dddddd').lineWidth(0.3).stroke();
                    x += colWidths[i];
                });
                // Borde izquierdo
                doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo, y + altoFila)
                   .strokeColor('#dddddd').lineWidth(0.3).stroke();

                y += altoFila;
                // Línea horizontal inferior de la fila
                doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
                   .strokeColor('#aaaaaa').lineWidth(0.4).stroke();
            });

            // Resumen del recorrido después de sus filas
            if (resumen && resumen.galones > 0) {
                if (y + 20 > doc.page.height - doc.page.margins.bottom - 10) {
                    doc.addPage(); y = dibujarEncabezados(50);
                }
                y = dibujarResumenRecorrido(y, numRec, placa, resumen);
            }
        });

        // Totales de placa al final
        if (totales.count > 0) {
            if (y + 20 > doc.page.height - doc.page.margins.bottom - 10) {
                doc.addPage(); y = dibujarEncabezados(50);
            }
            y = mostrarTotalesPorPlaca(doc, margenIzquierdo, tablaAncho, y, placa, { [placa]: totales });
        }
    });

    y += 12;
    doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
       .strokeColor('black').lineWidth(0.8).stroke();
    return y;
}

/* =========================================
   HELPER — CONSTRUIR WORKBOOK EXCEL GENERAL
========================================= */
async function buildExcelWorkbook(results, sufijo) {
    const workbook     = new ExcelJS.Workbook();
    const worksheet    = workbook.addWorksheet('Registros de Combustible');
    const resumenSheet = workbook.addWorksheet('Resumen por Placa');

    const titulo = sufijo
        ? `INFORME DE REGISTROS DE COMBUSTIBLE - ${sufijo}`
        : 'INFORME DE REGISTROS DE COMBUSTIBLE';

    worksheet.mergeCells('A1:U1');
    worksheet.getRow(1).getCell(1).value     = titulo;
    worksheet.getRow(1).getCell(1).font      = { bold: true, size: 14 };
    worksheet.getRow(1).getCell(1).alignment = { horizontal: 'center' };

    worksheet.columns = [
        { header: 'Placa',                key: 'placa',               width: 14 },
        { header: 'Km Inicial',           key: 'km_inicial',          width: 13 },
        { header: 'Km Actual',            key: 'km_actual',           width: 13 },
        { header: 'Distancia (km)',        key: 'distancia_recorrida', width: 15 },
        { header: 'Recorrido Est.(km)',   key: 'recorrido_estimado',  width: 16 },
        { header: 'Galones',              key: 'galones_consumidos',  width: 12 },
        { header: 'Tipo Combustible',     key: 'tipo_combustible',    width: 18 },
        { header: 'Rendimiento (km/gal)', key: 'rendimiento',         width: 18 },
        { header: 'N Vale',               key: 'numero_vale',         width: 14 },
        { header: 'N Factura',            key: 'numero_factura',      width: 18 },
        { header: 'Monto (Q)',            key: 'monto',               width: 12 },
        { header: 'Tipo de Ingreso',      key: 'tipo_ingreso',        width: 20 },
        { header: 'Usuario',              key: 'usuario_nombre',      width: 20 },
        { header: 'Piloto',               key: 'piloto',              width: 22 },
        { header: 'Proyecto',             key: 'proyecto',            width: 22 },
        { header: 'Fecha',                key: 'fecha',               width: 20 },
        { header: 'Dia',                  key: 'dia_semana',          width: 12 },
        { header: 'Destino 1',            key: 'destino_1',           width: 22 },
        { header: 'Destino 2',            key: 'destino_2',           width: 22 },
        { header: 'Destino 3',            key: 'destino_3',           width: 22 },
        { header: 'Destino 4',            key: 'destino_4',           width: 22 },
        { header: 'Destino 5',            key: 'destino_5',           width: 22 },
        { header: 'Destino 6',            key: 'destino_6',           width: 22 }
    ];

    worksheet.getRow(2).font = { color: { argb: 'FFFFFFFF' }, bold: true };
    worksheet.getRow(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4472C4' } };

    const rendCicloMapExcel = calcularRendimientosCiclo(results.map(r => ({
        id: r.id, placa: r.placa, tipo_ingreso: r.tipo_ingreso,
        distancia_recorrida: r.distancia_recorrida, galones_consumidos: r.galones_consumidos
    })));

    results.forEach(row => {
        const esInicio     = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
        const esUltimo     = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
        const esPrimero    = row.tipo_ingreso === 'primer_ingreso';
        const esIntermedio = row.tipo_ingreso === 'ingreso_intermedio';

        let rendCol;
        if (esUltimo) {
            const rc = rendCicloMapExcel.get(row.id);
            rendCol = rc != null ? parseFloat(rc) : '—';
        } else if (esPrimero || esIntermedio) {
            rendCol = '—';
        } else {
            rendCol = esInicio ? '—' : Number(row.rendimiento).toFixed(2);
        }

        const excelRow = worksheet.addRow({
            placa:               row.placa,
            km_inicial:          row.km_inicial,
            km_actual:           row.km_actual,
            distancia_recorrida: esInicio ? '—' : calcDistRow(row).toLocaleString(),
            recorrido_estimado:  row.recorrido_estimado != null ? row.recorrido_estimado : '—',
            galones_consumidos:  esInicio ? '—' : Number(row.galones_consumidos).toFixed(2),
            tipo_combustible:    row.tipo_combustible || 'N/A',
            rendimiento:         rendCol,
            numero_vale:         row.numero_vale    || '—',
            numero_factura:      row.numero_factura || '—',
            monto:               esInicio ? '—' : Number(row.monto).toFixed(2),
            tipo_ingreso:        formatearTipoIngreso(row.tipo_ingreso),
            usuario_nombre:      row.usuario_nombre || '—',
            piloto:              row.piloto,
            proyecto:            row.proyecto,
            destino_1:           row.destino_1 || '—',
            destino_2:           row.destino_2 || '—',
            destino_3:           row.destino_3 || '—',
            destino_4:           row.destino_4 || '—',
            destino_5:           row.destino_5 || '—',
            destino_6:           row.destino_6 || '—',
            fecha:               row.fecha_formateada || new Date(row.fecha).toLocaleString(),
            dia_semana:          row.dia_semana
        });
        if (esUltimo && rendCicloMapExcel.has(row.id) && rendCicloMapExcel.get(row.id) != null) {
            excelRow.getCell('rendimiento').font = { bold: true, color: { argb: 'FF1B5E20' } };
            excelRow.getCell('rendimiento').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8E6C9' } };
        }
    });

    resumenSheet.columns = [
        { header: 'Placa',                key: 'placa',                width: 20 },
        { header: 'Total Galones',        key: 'total_galones',        width: 15 },
        { header: 'Total Distancia (km)', key: 'total_distancia',      width: 18 },
        { header: 'Total Monto (Q)',      key: 'total_monto',          width: 15 },
        { header: 'Promedio Rendimiento', key: 'promedio_rendimiento', width: 18 },
        { header: 'Cantidad Registros',   key: 'cantidad',             width: 18 }
    ];

    const totalesPorPlaca = {};
    results.forEach(row => {
        if (!row.galones_consumidos || Number(row.galones_consumidos) === 0) return;
        if (!totalesPorPlaca[row.placa]) {
            totalesPorPlaca[row.placa] = { galones: 0, distancia: 0, monto: 0, rendimientoSum: 0, count: 0 };
        }
        totalesPorPlaca[row.placa].galones        += Number(row.galones_consumidos);
        totalesPorPlaca[row.placa].distancia      += calcDistRow(row);
        totalesPorPlaca[row.placa].monto          += Number(row.monto);
        totalesPorPlaca[row.placa].rendimientoSum += Number(row.rendimiento);
        totalesPorPlaca[row.placa].count++;
    });

    Object.keys(totalesPorPlaca).sort().forEach(p => {
        const d = totalesPorPlaca[p];
        resumenSheet.addRow({
            placa:                p,
            total_galones:        d.galones.toFixed(2),
            total_distancia:      d.distancia.toLocaleString(),
            total_monto:          d.monto.toFixed(2),
            promedio_rendimiento: (d.rendimientoSum / d.count).toFixed(2),
            cantidad:             d.count
        });
    });

    const registrosReales = results.filter(r => r.galones_consumidos && Number(r.galones_consumidos) > 0);
    if (registrosReales.length > 0) {
        const tG = registrosReales.reduce((s, r) => s + Number(r.galones_consumidos), 0);
        const tM = registrosReales.reduce((s, r) => s + Number(r.monto), 0);
        const tD = registrosReales.reduce((s, r) => s + Number(r.distancia_recorrida), 0);
        const pR = (registrosReales.reduce((s, r) => s + Number(r.rendimiento), 0) / registrosReales.length).toFixed(2);
        resumenSheet.addRow({});
        const totalRow = resumenSheet.addRow({
            placa:                'TOTAL GENERAL:',
            total_galones:        tG.toFixed(2),
            total_distancia:      tD.toLocaleString(),
            total_monto:          tM.toFixed(2),
            promedio_rendimiento: pR,
            cantidad:             registrosReales.length
        });
        totalRow.font = { bold: true };
        totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
    }

    return workbook;
}

/* =========================================
   OBTENER CATÁLOGOS
========================================= */
app.get('/catalogos', (req, res) => {
    db.query("SELECT * FROM tipos_vehiculo", (err, tipos) => {
        if (err) return res.status(500).json(err);
        db.query("SELECT id, codigo_proyecto, nombre FROM proyectos ORDER BY nombre", (err2, proyectos) => {
            if (err2) return res.status(500).json(err2);
            db.query("SELECT * FROM pilotos", (err3, pilotos) => {
                if (err3) return res.status(500).json(err3);
                db.query("SELECT * FROM tipos_combustible", (err5, tiposCombustible) => {
                    if (err5) return res.status(500).json(err5);
                    db.query(`
                        SELECT placas.id, placas.numero, placas.tipo_id, tipos_vehiculo.nombre AS tipo
                        FROM placas
                        JOIN tipos_vehiculo ON placas.tipo_id = tipos_vehiculo.id
                    `, (err4, placas) => {
                        if (err4) return res.status(500).json(err4);
                        res.json({ tipos, proyectos, pilotos, placas, tiposCombustible });
                    });
                });
            });
        });
    });
});

/* =========================================
   OBTENER ÚLTIMO KM
========================================= */
app.get('/ultimo-km/:placa', (req, res) => {
    db.query(
        `SELECT r.km_actual FROM registros r
         JOIN placas p ON r.placa_id = p.id
         WHERE p.numero = ? AND r.km_actual IS NOT NULL AND r.habilitado = 1
         ORDER BY r.id DESC LIMIT 1`,
        [req.params.placa],
        (err, result) => {
            if (err) return res.status(500).json(err);
            // null = placa sin registros previos, 0+ = km real
            res.json({ km: result.length > 0 ? result[0].km_actual : null });
        }
    );
});

/* =========================================
   TERMINAR RECORRIDO
   Cierra el ciclo abierto desde el 2° ingreso,
   sin requerir 3° Último Ingreso manual.
========================================= */
app.post('/terminar-recorrido', (req, res) => {
    const { placa, usuarioId } = req.body;
    if (!placa) return res.status(400).json({ mensaje: 'Placa requerida' });

    // 1. Obtener placa_id y todos los datos del último registro
    db.query(
        `SELECT p.id AS placa_id, r.km_actual, r.piloto_id, r.tipo_combustible_id, r.proyecto_id
         FROM registros r
         JOIN placas p ON r.placa_id = p.id
         WHERE p.numero = ? AND r.km_actual IS NOT NULL AND r.habilitado = 1
         ORDER BY r.id DESC LIMIT 1`,
        [placa],
        (err, rows) => {
            if (err) return res.status(500).json({ mensaje: 'Error al buscar último registro', error: err.message });
            if (!rows.length) return res.status(404).json({ mensaje: 'No se encontró un registro previo para esta placa' });

            const { placa_id, km_actual, piloto_id, tipo_combustible_id, proyecto_id } = rows[0];

            // 2. Verificar que hay ciclo abierto — buscar en TODOS los registros de la placa
            db.query(
                `SELECT tipo_ingreso FROM registros
                 WHERE placa_id = ? AND tipo_ingreso IS NOT NULL AND habilitado = 1
                 ORDER BY id DESC LIMIT 50`,
                [placa_id],
                (err2, recientes) => {
                    if (err2) return res.status(500).json({ mensaje: 'Error al verificar ciclo' });

                    let cicloAbierto = false;
                    for (const r of recientes) {
                        if (r.tipo_ingreso === 'ultimo_ingreso' || r.tipo_ingreso === 'ingreso_adicional') { cicloAbierto = false; break; }
                        if (r.tipo_ingreso === 'primer_ingreso') { cicloAbierto = true; break; }
                    }

                    if (!cicloAbierto) return res.status(400).json({ mensaje: 'No hay ciclo abierto para esta placa. Ya fue cerrado o no tiene ingresos.' });

                    // 3. Insertar ultimo_ingreso para cerrar el ciclo
                    db.query(
                        `INSERT INTO registros
                         (placa_id, km_inicial, km_actual, distancia, galones,
                          monto, rendimiento, tipo_ingreso, usuario_id, piloto_id, tipo_combustible_id,
                          proyecto_id)
                         VALUES (?, ?, ?, 0, 0, 0, 0, 'ultimo_ingreso', ?, ?, ?, ?)`,
                        [placa_id, km_actual, km_actual, usuarioId || null,
                         piloto_id || null, tipo_combustible_id || null, proyecto_id || null],
                        (err3, result) => {
                            if (err3) return res.status(500).json({ mensaje: 'Error al cerrar el recorrido', error: err3.message });
                            res.json({ mensaje: '✅ Recorrido terminado exitosamente', id: result.insertId });
                        }
                    );
                }
            );
        }
    );
});

/* =========================================
   VERIFICAR VALE
========================================= */
app.get('/verificar-vale/:numeroVale', (req, res) => {
    db.query(
        "SELECT id FROM registros WHERE numero_vale = ? AND habilitado = 1",
        [req.params.numeroVale],
        (err, result) => {
            if (err) return res.status(500).json(err);
            res.json({ existe: result.length > 0 });
        }
    );
});

/* =========================================
   LOGIN
========================================= */
app.post('/login', (req, res) => {
    const { nombre, password } = req.body;
    if (!nombre || !password)
        return res.status(400).json({ mensaje: "Usuario y contraseña son requeridos" });
    db.query("SELECT * FROM usuarios WHERE nombre = ?", [nombre], (err, results) => {
        if (err) return res.status(500).json({ mensaje: "Error en el servidor" });
        if (results.length === 0)
            return res.status(401).json({ mensaje: "Usuario o contraseña incorrectos" });
        const usuario = results[0];
        if (password !== usuario.password)
            return res.status(401).json({ mensaje: "Usuario o contraseña incorrectos" });
        res.json({
            mensaje: "Login exitoso",
            usuario: { id: usuario.id, nombre: usuario.nombre, rol: usuario.rol }
        });
    });
});

/* =========================================
   OBTENER REGISTROS
========================================= */
app.get('/registros', (req, res) => {
    verificarColumnas((tieneColumnas, tieneFactura) => {
        const extraCols  = tieneColumnas ? `r.tipo_ingreso,`   : `NULL AS tipo_ingreso,`;
        const facturaCol = tieneFactura  ? `r.numero_factura,` : `NULL AS numero_factura,`;

        const query = `
            SELECT
                r.id,
                p.numero                                    AS placa,
                r.km_inicial,
                r.km_actual,
                r.galones,
                r.tipo_combustible_id,
                COALESCE(tc.descripcion, '—')               AS tipo_combustible,
                r.rendimiento,
                r.distancia,
                r.numero_vale,
                ${facturaCol}
                r.monto,
                r.recorrido_estimado,
                ${extraCols}
                r.usuario_id,
                r.piloto_id,
                r.proyecto_id,
                r.destino_1_id,
                r.destino_2_id,
                r.destino_3_id,
                r.destino_4_id,
                r.destino_5_id,
                r.destino_6_id,
                COALESCE(u.nombre,  '—') AS usuario_nombre,
                COALESCE(pr.nombre, '—') AS proyecto,
                COALESCE(pi.nombre, '—') AS piloto,
                pi.nombre                AS piloto_nombre,
                d1.nombre                AS destino_1,
                d2.nombre                AS destino_2,
                d3.nombre                AS destino_3,
                d4.nombre                AS destino_4,
                d5.nombre                AS destino_5,
                d6.nombre                AS destino_6,
                r.fecha,
                r.habilitado
            FROM registros r
            JOIN  placas p                 ON r.placa_id           = p.id
            LEFT JOIN proyectos pr         ON r.proyecto_id         = pr.id
            LEFT JOIN proyectos d1         ON r.destino_1_id        = d1.id
            LEFT JOIN proyectos d2         ON r.destino_2_id        = d2.id
            LEFT JOIN proyectos d3         ON r.destino_3_id        = d3.id
            LEFT JOIN proyectos d4         ON r.destino_4_id        = d4.id
            LEFT JOIN proyectos d5         ON r.destino_5_id        = d5.id
            LEFT JOIN proyectos d6         ON r.destino_6_id        = d6.id
            LEFT JOIN pilotos pi           ON r.piloto_id           = pi.id
            LEFT JOIN tipos_combustible tc ON r.tipo_combustible_id = tc.id
            LEFT JOIN usuarios u           ON r.usuario_id          = u.id
            ORDER BY r.id DESC
        `;

        db.query(query, (err, results) => {
            if (err) {
                console.error('❌ Error al obtener registros:', err);
                return res.status(500).json({ mensaje: 'Error al obtener registros', error: err.sqlMessage });
            }
            console.log(`✅ ${results.length} registros obtenidos`);
            res.json(results);
        });
    });
});

/* =========================================
   HABILITAR / DESHABILITAR REGISTRO
========================================= */
app.patch('/registros/:id/habilitado', (req, res) => {
    const id = parseInt(req.params.id);
    if (!id) return res.status(400).json({ mensaje: 'ID inválido' });

    // Lee el registro actual: estado, tipo_ingreso y placa_id
    db.query('SELECT habilitado, tipo_ingreso, placa_id FROM registros WHERE id = ?', [id], (err, rows) => {
        if (err)          return res.status(500).json({ mensaje: 'Error de BD', error: err.message });
        if (!rows.length) return res.status(404).json({ mensaje: 'Registro no encontrado' });

        const { habilitado: estadoActual, tipo_ingreso, placa_id } = rows[0];
        const nuevoEstado = estadoActual ? 0 : 1;

        // Si es primer_ingreso, busca todos los registros del ciclo completo
        // (todos los de la misma placa con id >= este, hasta el siguiente primer_ingreso)
        if (tipo_ingreso === 'primer_ingreso') {
            db.query(
                `SELECT id, tipo_ingreso FROM registros
                 WHERE placa_id = ? AND id >= ?
                 ORDER BY id ASC`,
                [placa_id, id],
                (err2, cicloRows) => {
                    if (err2) return res.status(500).json({ mensaje: 'Error al buscar ciclo', error: err2.message });

                    // Recolectar IDs del ciclo: desde este primer_ingreso hasta (sin incluir) el siguiente primer_ingreso
                    const idsCiclo = [];
                    for (const r of cicloRows) {
                        if (r.id !== id && r.tipo_ingreso === 'primer_ingreso') break;
                        idsCiclo.push(r.id);
                    }

                    if (!idsCiclo.length) idsCiclo.push(id);

                    db.query(
                        `UPDATE registros SET habilitado = ? WHERE id IN (${idsCiclo.map(() => '?').join(',')})`,
                        [nuevoEstado, ...idsCiclo],
                        (err3) => {
                            if (err3) return res.status(500).json({ mensaje: 'Error al actualizar ciclo', error: err3.message });
                            res.json({
                                mensaje: nuevoEstado ? 'Ciclo habilitado' : 'Ciclo deshabilitado',
                                habilitado: nuevoEstado,
                                registrosAfectados: idsCiclo.length
                            });
                        }
                    );
                }
            );
        } else {
            // Registro individual (no primer_ingreso): solo cambia este
            db.query('UPDATE registros SET habilitado = ? WHERE id = ?', [nuevoEstado, id], (err2) => {
                if (err2) return res.status(500).json({ mensaje: 'Error al actualizar', error: err2.message });
                res.json({ mensaje: nuevoEstado ? 'Registro habilitado' : 'Registro deshabilitado', habilitado: nuevoEstado });
            });
        }
    });
});

/* =========================================
   GUARDAR REGISTRO REGULAR
========================================= */
app.post('/registro', (req, res) => {
    console.log('\n🔴 NUEVO REGISTRO REGULAR');
    console.log('🔎 usuarioId recibido en body:', req.body.usuarioId, '| tipo:', typeof req.body.usuarioId);

    const {
        placa, tipo_id, proyecto_id, piloto_id,
        kmInicial, kmActual,
        galones, tipo_combustible_id,
        numeroVale, numeroFactura,
        montoQuetzales,
        recorridoEstimado,
        fechaIngreso,
        tipoIngreso,
        usuarioId,
        destino1, destino2, destino3,
        destino4, destino5, destino6
    } = req.body;

    if (!placa) {
        return res.status(400).json({ mensaje: 'El campo placa es requerido' });
    }
    if (!kmInicial && kmInicial !== 0) {
        return res.status(400).json({ mensaje: 'El kilometraje inicial es requerido' });
    }
    if (!kmActual && kmActual !== 0) {
        return res.status(400).json({ mensaje: 'El kilometraje actual es requerido' });
    }

    const tiposValidos = ['primer_ingreso', 'ingreso_intermedio', 'ultimo_ingreso', 'ingreso_adicional'];
    if (tipoIngreso && !tiposValidos.includes(tipoIngreso)) {
        return res.status(400).json({ mensaje: 'Tipo de ingreso no válido.' });
    }

    const verificarVale = (cb) => {
        if (!numeroVale) return cb();
        db.query('SELECT id FROM registros WHERE numero_vale = ? AND habilitado = 1', [numeroVale], (err, valeResult) => {
            if (err) return res.status(500).json(err);
            if (valeResult.length > 0)
                return res.status(400).json({ mensaje: 'El numero de vale ya ha sido registrado.' });
            cb();
        });
    };

    verificarVale(() => {
        db.query('SELECT * FROM placas WHERE numero = ?', [placa], (err, placaResult) => {
            if (err) return res.status(500).json(err);

            const procesarRegistro = (placaId, kmInicialReal) => {

                if (tipoIngreso === 'primer_ingreso' && Number(kmActual) < Number(kmInicialReal)) {
                    return res.json({ mensaje: 'El KM actual no puede ser menor al KM inicial.' });
                }

                const distancia   = Number(kmActual) - Number(kmInicialReal);
                const galonesNum  = galones ? parseFloat(galones) : null;
                const rendimiento = galonesNum && galonesNum > 0 ? distancia / galonesNum : 0;

                verificarColumnas((tieneColumnas, tieneFactura) => {
                    let query, values;

                    if (tieneColumnas && tieneFactura) {
                        query = `
                            INSERT INTO registros
                                (placa_id, proyecto_id, piloto_id,
                                 km_inicial, km_actual, distancia,
                                 galones, tipo_combustible_id, rendimiento,
                                 numero_vale, numero_factura, monto,
                                 recorrido_estimado,
                                 fecha_ingreso,
                                 usuario_id,
                                 tipo_ingreso,
                                 destino_1_id, destino_2_id, destino_3_id,
                                 destino_4_id, destino_5_id, destino_6_id)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        `;
                        values = [
                            parseInt(placaId),
                            proyecto_id    ? parseInt(proyecto_id)    : null,
                            piloto_id      ? parseInt(piloto_id)      : null,
                            parseFloat(kmInicialReal),
                            parseFloat(kmActual),
                            parseFloat(distancia),
                            galonesNum,
                            tipo_combustible_id ? parseInt(tipo_combustible_id) : null,
                            parseFloat(rendimiento),
                            numeroVale     || null,
                            numeroFactura  || null,
                            parseFloat(montoQuetzales || 0),
                            recorridoEstimado ? parseInt(recorridoEstimado) : null,
                            fechaIngreso   || null,
                            usuarioId      ? parseInt(usuarioId) : null,
                            tipoIngreso    || null,
                            destino1 ? parseInt(destino1) : null,
                            destino2 ? parseInt(destino2) : null,
                            destino3 ? parseInt(destino3) : null,
                            destino4 ? parseInt(destino4) : null,
                            destino5 ? parseInt(destino5) : null,
                            destino6 ? parseInt(destino6) : null
                        ];
                    } else if (tieneColumnas && !tieneFactura) {
                        query = `
                            INSERT INTO registros
                                (placa_id, proyecto_id, piloto_id,
                                 km_inicial, km_actual, distancia,
                                 galones, tipo_combustible_id, rendimiento,
                                 numero_vale, monto,
                                 recorrido_estimado,
                                 fecha_ingreso,
                                 usuario_id,
                                 tipo_ingreso,
                                 destino_1_id, destino_2_id, destino_3_id,
                                 destino_4_id, destino_5_id, destino_6_id)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        `;
                        values = [
                            parseInt(placaId),
                            proyecto_id    ? parseInt(proyecto_id)    : null,
                            piloto_id      ? parseInt(piloto_id)      : null,
                            parseFloat(kmInicialReal),
                            parseFloat(kmActual),
                            parseFloat(distancia),
                            galonesNum,
                            tipo_combustible_id ? parseInt(tipo_combustible_id) : null,
                            parseFloat(rendimiento),
                            numeroVale  || null,
                            parseFloat(montoQuetzales || 0),
                            recorridoEstimado ? parseInt(recorridoEstimado) : null,
                            fechaIngreso || null,
                            usuarioId   ? parseInt(usuarioId) : null,
                            tipoIngreso || null,
                            destino1 ? parseInt(destino1) : null,
                            destino2 ? parseInt(destino2) : null,
                            destino3 ? parseInt(destino3) : null,
                            destino4 ? parseInt(destino4) : null,
                            destino5 ? parseInt(destino5) : null,
                            destino6 ? parseInt(destino6) : null
                        ];
                    } else {
                        query = `
                            INSERT INTO registros
                                (placa_id, proyecto_id, piloto_id,
                                 km_inicial, km_actual, distancia,
                                 galones, tipo_combustible_id, rendimiento,
                                 numero_vale, monto,
                                 recorrido_estimado,
                                 fecha_ingreso,
                                 usuario_id,
                                 destino_1_id, destino_2_id, destino_3_id,
                                 destino_4_id, destino_5_id, destino_6_id)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        `;
                        values = [
                            parseInt(placaId),
                            proyecto_id ? parseInt(proyecto_id) : null,
                            piloto_id   ? parseInt(piloto_id)   : null,
                            parseFloat(kmInicialReal),
                            parseFloat(kmActual),
                            parseFloat(distancia),
                            galonesNum,
                            tipo_combustible_id ? parseInt(tipo_combustible_id) : null,
                            parseFloat(rendimiento),
                            numeroVale  || null,
                            parseFloat(montoQuetzales || 0),
                            recorridoEstimado ? parseInt(recorridoEstimado) : null,
                            fechaIngreso ? fechaIngreso : null,
                            usuarioId   ? parseInt(usuarioId) : null,
                            destino1 ? parseInt(destino1) : null,
                            destino2 ? parseInt(destino2) : null,
                            destino3 ? parseInt(destino3) : null,
                            destino4 ? parseInt(destino4) : null,
                            destino5 ? parseInt(destino5) : null,
                            destino6 ? parseInt(destino6) : null
                        ];
                    }

                    db.query(query, values, (err2, result) => {
                        if (err2) {
                            console.error('❌ ERROR EN INSERT:', err2);
                            return res.status(500).json({ mensaje: 'Error al guardar el registro', error: err2.sqlMessage });
                        }
                        console.log(`✅ REGISTRO GUARDADO — tipo: [${tipoIngreso || '—'}] | usuario_id: [${usuarioId || '—'}]`);
                        res.json({ mensaje: 'Registro guardado correctamente.', id: result.insertId });
                    });
                });
            };

            if (placaResult.length > 0) {
                const placaId = placaResult[0].id;
                db.query(
                    'SELECT km_actual FROM registros WHERE placa_id = ? ORDER BY id DESC LIMIT 1',
                    [placaId],
                    (err2, kmResult) => {
                        if (err2) return res.status(500).json(err2);
                        const ultimoKm = kmResult.length > 0 ? kmResult[0].km_actual : 0;
                        procesarRegistro(placaId, ultimoKm);
                    }
                );
            } else {
                db.query(
                    'INSERT INTO placas (numero, tipo_id) VALUES (?, ?)',
                    [placa, parseInt(tipo_id)],
                    (err3, result3) => {
                        if (err3) return res.status(500).json(err3);
                        procesarRegistro(result3.insertId, kmInicial);
                    }
                );
            }
        });
    });
});

/* =========================================
   EDITAR REGISTRO
   PUT /registro/:id
========================================= */
app.put('/registro/:id', (req, res) => {
    console.log('\n🟡 EDITAR REGISTRO | id:', req.params.id);
    console.log('Body:', JSON.stringify(req.body, null, 2));

    const id = parseInt(req.params.id);
    if (!id || isNaN(id)) {
        return res.status(400).json({ mensaje: 'ID de registro no válido.' });
    }

    const {
        fecha,
        km_actual,
        galones,
        tipo_combustible_id,
        numero_vale,
        numero_factura,
        monto,
        piloto_id,
        proyecto_id,
        destino_1_id,
        destino_2_id,
        destino_3_id,
        destino_4_id,
        destino_5_id,
        destino_6_id
    } = req.body;

    db.query('SELECT km_inicial, placa_id FROM registros WHERE id = ?', [id], (err, rows) => {
        if (err) {
            console.error('❌ Error al buscar registro:', err);
            return res.status(500).json({ mensaje: 'Error al buscar el registro.', error: err.sqlMessage });
        }
        if (rows.length === 0) {
            return res.status(404).json({ mensaje: 'Registro no encontrado.' });
        }

        const kmInicial   = Number(rows[0].km_inicial);
        const kmActualNum = km_actual != null ? parseFloat(km_actual) : kmInicial;
        const galonesNum  = galones   != null ? parseFloat(galones)   : 0;

        if (kmActualNum < kmInicial) {
            return res.status(400).json({ mensaje: 'El KM actual no puede ser menor al KM inicial del registro.' });
        }

        const distancia   = kmActualNum - kmInicial;
        const rendimiento = galonesNum > 0 ? distancia / galonesNum : 0;

        verificarColumnas((tieneColumnas, tieneFactura) => {
            let setCols = `
                fecha               = COALESCE(?, fecha),
                km_actual           = ?,
                galones             = ?,
                tipo_combustible_id = ?,
                numero_vale         = ?,
                monto               = ?,
                distancia           = ?,
                rendimiento         = ?,
                piloto_id           = ?,
                proyecto_id         = ?,
                destino_1_id        = ?,
                destino_2_id        = ?,
                destino_3_id        = ?,
                destino_4_id        = ?,
                destino_5_id        = ?,
                destino_6_id        = ?
            `;
            let values = [
                fecha                                 || null,
                kmActualNum,
                galonesNum                            || null,
                tipo_combustible_id ? parseInt(tipo_combustible_id) : null,
                numero_vale                           || null,
                parseFloat(monto || 0),
                distancia,
                rendimiento,
                piloto_id    ? parseInt(piloto_id)    : null,
                proyecto_id  ? parseInt(proyecto_id)  : null,
                destino_1_id ? parseInt(destino_1_id) : null,
                destino_2_id ? parseInt(destino_2_id) : null,
                destino_3_id ? parseInt(destino_3_id) : null,
                destino_4_id ? parseInt(destino_4_id) : null,
                destino_5_id ? parseInt(destino_5_id) : null,
                destino_6_id ? parseInt(destino_6_id) : null
            ];

            if (tieneFactura) {
                setCols += `, numero_factura = ?`;
                values.push(numero_factura || null);
            }

            values.push(id);

            const query = `UPDATE registros SET ${setCols} WHERE id = ?`;

            db.query(query, values, (err2, result) => {
                if (err2) {
                    console.error('❌ Error al actualizar registro:', err2);
                    return res.status(500).json({ mensaje: 'Error al actualizar el registro.', error: err2.sqlMessage });
                }
                if (result.affectedRows === 0) {
                    return res.status(404).json({ mensaje: 'No se encontró el registro para actualizar.' });
                }
                console.log(`✅ Registro #${id} actualizado | km_actual: ${kmActualNum} | galones: ${galonesNum} | piloto_id: ${piloto_id || '—'} | distancia: ${distancia} | rendimiento: ${rendimiento.toFixed(2)}`);
                res.json({
                    mensaje: '✅ Registro actualizado correctamente.',
                    id,
                    distancia,
                    rendimiento: rendimiento.toFixed(2)
                });
            });
        });
    });
});

/* =========================================
   GUARDAR REGISTRO DE INICIO
========================================= */
app.post('/registro-inicio', (req, res) => {
    console.log('\n🔵 NUEVO REGISTRO DE INICIO');

    const { placa, tipo_id, kmInicial, tipo_combustible_id, numeroVale, usuarioId } = req.body;

    if (!placa || kmInicial === undefined || kmInicial === null || kmInicial === '') {
        return res.status(400).json({ mensaje: 'La placa y el kilometraje inicial son requeridos' });
    }

    const kmInicialNum = parseFloat(kmInicial);
    if (isNaN(kmInicialNum) || kmInicialNum < 0) {
        return res.status(400).json({ mensaje: 'El kilometraje inicial debe ser un numero valido' });
    }

    const usuarioIdInt = usuarioId ? parseInt(usuarioId) : null;
    const timestamp    = Date.now();
    const placaLimpia  = String(placa).replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const valeInicio   = numeroVale || `INI-${placaLimpia}-${timestamp}`;

    db.query('SELECT * FROM placas WHERE numero = ?', [placa], (err, placaResult) => {
        if (err) return res.status(500).json({ mensaje: 'Error al buscar la placa', error: err.sqlMessage });

        const insertarRegistroInicio = (placaId) => {
            const query = `
                INSERT INTO registros
                    (placa_id, proyecto_id, piloto_id,
                     km_inicial, km_actual, distancia,
                     galones, tipo_combustible_id, rendimiento,
                     numero_vale, monto, usuario_id)
                VALUES (?, NULL, NULL, ?, ?, 0, 0, ?, 0, ?, 0, ?)
            `;
            const values = [
                parseInt(placaId), kmInicialNum, kmInicialNum,
                parseInt(tipo_combustible_id || 1), String(valeInicio), usuarioIdInt
            ];

            db.query(query, values, (err2, result) => {
                if (err2) {
                    console.error('❌ ERROR INSERT:', err2);
                    if (err2.code === 'ER_BAD_NULL_ERROR') {
                        const queryFallback = `
                            INSERT INTO registros
                                (placa_id, proyecto_id, piloto_id,
                                 km_inicial, km_actual, distancia,
                                 galones, tipo_combustible_id, rendimiento,
                                 numero_vale, monto, usuario_id)
                            VALUES (?, 1, 1, ?, ?, 0, 0, ?, 0, ?, 0, ?)
                        `;
                        db.query(queryFallback, values, (err3, result3) => {
                            if (err3) {
                                return res.status(500).json({ mensaje: 'Error al guardar. Asegurese de tener al menos un proyecto y un piloto creados.', error: err3.sqlMessage });
                            }
                            res.json({ mensaje: '✅ Registro de inicio guardado correctamente.', id: result3.insertId, esInicio: true });
                        });
                        return;
                    }
                    return res.status(500).json({ mensaje: 'Error al guardar el registro de inicio', error: err2.sqlMessage });
                }
                res.json({ mensaje: '✅ Registro de inicio guardado correctamente.', id: result.insertId, esInicio: true });
            });
        };

        if (placaResult.length > 0) {
            insertarRegistroInicio(placaResult[0].id);
        } else {
            db.query(
                'INSERT INTO placas (numero, tipo_id) VALUES (?, ?)',
                [placa, parseInt(tipo_id || 1)],
                (err3, result3) => {
                    if (err3) return res.status(500).json({ mensaje: 'Error al crear la placa', error: err3.sqlMessage });
                    insertarRegistroInicio(result3.insertId);
                }
            );
        }
    });
});

/* =========================================
   OBTENER PRIMER INGRESO POR PLACA
========================================= */
app.get('/primer-ingreso/:placa', (req, res) => {
    const placa = req.params.placa;
    const query = `
        SELECT r.id, r.piloto_id,
               COALESCE(pi.nombre, '') AS piloto_nombre,
               r.km_actual, r.galones, r.tipo_combustible_id,
               COALESCE(tc.descripcion, '') AS tipo_combustible,
               r.tipo_ingreso, p.numero AS placa
        FROM registros r
        JOIN  placas p                 ON r.placa_id            = p.id
        LEFT JOIN pilotos pi           ON r.piloto_id           = pi.id
        LEFT JOIN tipos_combustible tc ON r.tipo_combustible_id = tc.id
        WHERE p.numero = ? AND r.tipo_ingreso = 'primer_ingreso' AND r.habilitado = 1
        ORDER BY r.id DESC
        LIMIT 1
    `;
    db.query(query, [placa], (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al obtener primer ingreso', error: err.sqlMessage });
        if (results.length === 0) return res.status(404).json({ mensaje: 'No existe primer_ingreso para esta placa', placa });
        res.json(results[0]);
    });
});

/* =========================================
   VERIFICAR REGISTROS CON FILTROS
========================================= */
/* DEBUG — ver registros y tipos de ingreso */
app.get('/debug-registros', (req, res) => {
    const { placa } = req.query;
    let query = `
        SELECT r.id, p.numero AS placa, r.tipo_ingreso, r.fecha,
               DATE_FORMAT(r.fecha,'%d/%m/%Y %H:%i') AS fecha_fmt,
               r.galones, r.km_inicial, r.km_actual, r.distancia
        FROM registros r
        JOIN placas p ON r.placa_id = p.id
        WHERE 1=1
    `;
    const params = [];
    if (placa) { query += ' AND p.numero = ?'; params.push(placa); }
    query += ' ORDER BY p.numero, r.fecha ASC, r.id ASC LIMIT 50';
    db.query(query, params, (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(rows);
    });
});

app.get('/verificar-registros-filtros', (req, res) => {
    const { placa, fechaInicio, fechaFin, diaSemana } = req.query;
    let query = `SELECT COUNT(*) as total FROM registros r JOIN placas p ON r.placa_id = p.id WHERE r.habilitado = 1`;
    const params = [];
    if (placa)       { query += ` AND p.numero = ?`;           params.push(placa); }
    if (fechaInicio) { query += ` AND DATE(r.fecha) >= ?`;     params.push(fechaInicio); }
    if (fechaFin)    { query += ` AND DATE(r.fecha) <= ?`;     params.push(fechaFin); }
    if (diaSemana)   { query += ` AND DAYOFWEEK(r.fecha) = ?`; params.push(parseInt(diaSemana) + 1); }
    db.query(query, params, (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ cantidad: result[0].total });
    });
});

/* =========================================
   PILOTOS
========================================= */
app.get('/pilotos', (req, res) => {
    db.query('SELECT id, nombre FROM pilotos ORDER BY nombre ASC', (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al obtener pilotos' });
        res.json(results);
    });
});
// Endpoint exclusivo para modal de gestión — el más recientemente creado primero
app.get('/pilotos-gestion', (req, res) => {
    db.query('SELECT id, nombre FROM pilotos ORDER BY id DESC', (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al obtener pilotos' });
        res.json(results);
    });
});
app.get('/pilotos/:id', (req, res) => {
    db.query('SELECT id, nombre FROM pilotos WHERE id = ?', [req.params.id], (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al obtener piloto' });
        if (results.length === 0) return res.status(404).json({ mensaje: 'Piloto no encontrado' });
        res.json(results[0]);
    });
});
app.post('/pilotos', (req, res) => {
    const { nombre } = req.body;
    if (!nombre) return res.status(400).json({ mensaje: 'El nombre del piloto es requerido' });
    db.query('INSERT INTO pilotos (nombre) VALUES (?)', [nombre], (err, result) => {
        if (err) return res.status(500).json({ mensaje: 'Error al crear piloto' });
        res.json({ mensaje: 'Piloto creado exitosamente', id: result.insertId });
    });
});
app.put('/pilotos/:id', (req, res) => {
    const { nombre } = req.body;
    if (!nombre) return res.status(400).json({ mensaje: 'El nombre del piloto es requerido' });
    db.query('UPDATE pilotos SET nombre = ? WHERE id = ?', [nombre, req.params.id], (err, result) => {
        if (err) return res.status(500).json({ mensaje: 'Error al actualizar piloto' });
        if (result.affectedRows === 0) return res.status(404).json({ mensaje: 'Piloto no encontrado' });
        res.json({ mensaje: 'Piloto actualizado exitosamente' });
    });
});
app.delete('/pilotos/:id', (req, res) => {
    db.query('SELECT id FROM registros WHERE piloto_id = ? LIMIT 1', [req.params.id], (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al verificar registros' });
        if (results.length > 0) return res.status(400).json({ mensaje: 'No se puede eliminar el piloto porque tiene registros asociados' });
        db.query('DELETE FROM pilotos WHERE id = ?', [req.params.id], (err, result) => {
            if (err) return res.status(500).json({ mensaje: 'Error al eliminar piloto' });
            if (result.affectedRows === 0) return res.status(404).json({ mensaje: 'Piloto no encontrado' });
            res.json({ mensaje: 'Piloto eliminado exitosamente' });
        });
    });
});

/* =========================================
   PLACAS
========================================= */
app.get('/placas', (req, res) => {
    db.query(
        `SELECT p.id, p.numero, p.descripcion, p.consumo_estimado, p.tonelaje, p.tipo_id, tv.nombre AS tipo_nombre
         FROM placas p JOIN tipos_vehiculo tv ON p.tipo_id = tv.id ORDER BY p.numero ASC`,
        (err, results) => {
            if (err) return res.status(500).json({ mensaje: 'Error al obtener placas' });
            res.json(results);
        }
    );
});
// Endpoint exclusivo para modal de gestión — el más recientemente creado primero
app.get('/placas-gestion', (req, res) => {
    db.query(
        `SELECT p.id, p.numero, p.descripcion, p.consumo_estimado, p.tonelaje, p.tipo_id, tv.nombre AS tipo_nombre
         FROM placas p JOIN tipos_vehiculo tv ON p.tipo_id = tv.id ORDER BY p.id DESC`,
        (err, results) => {
            if (err) return res.status(500).json({ mensaje: 'Error al obtener placas' });
            res.json(results);
        }
    );
});
app.get('/placas/:id', (req, res) => {
    db.query(
        `SELECT p.id, p.numero, p.descripcion, p.consumo_estimado, p.tonelaje, p.tipo_id, tv.nombre AS tipo_nombre
         FROM placas p JOIN tipos_vehiculo tv ON p.tipo_id = tv.id WHERE p.id = ?`,
        [req.params.id],
        (err, results) => {
            if (err) return res.status(500).json({ mensaje: 'Error al obtener placa' });
            if (results.length === 0) return res.status(404).json({ mensaje: 'Placa no encontrada' });
            res.json(results[0]);
        }
    );
});
app.get('/placas/numero/:numero', (req, res) => {
    db.query(
        `SELECT p.id, p.numero, p.tipo_id, tv.nombre AS tipo_nombre
         FROM placas p JOIN tipos_vehiculo tv ON p.tipo_id = tv.id WHERE p.numero = ?`,
        [req.params.numero],
        (err, results) => {
            if (err) return res.status(500).json({ mensaje: 'Error al obtener placa' });
            if (results.length === 0) return res.status(404).json({ mensaje: 'Placa no encontrada' });
            res.json(results[0]);
        }
    );
});
app.post('/placas', (req, res) => {
    const { numero, tipo_id, descripcion, consumo_estimado, tonelaje } = req.body;
    if (!numero || !tipo_id) return res.status(400).json({ mensaje: 'El numero de placa y tipo de vehiculo son requeridos' });
    db.query('SELECT id FROM placas WHERE numero = ?', [numero], (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al verificar placa' });
        if (results.length > 0) return res.status(400).json({ mensaje: 'El numero de placa ya esta registrado' });
        db.query('INSERT INTO placas (numero, tipo_id, descripcion, consumo_estimado, tonelaje) VALUES (?, ?, ?, ?, ?)',
            [numero, tipo_id, descripcion || null, consumo_estimado || null, tonelaje || null],
            (err, result) => {
                if (err) return res.status(500).json({ mensaje: 'Error al crear placa' });
                res.json({ mensaje: 'Placa creada exitosamente', id: result.insertId });
            });
    });
});
app.put('/placas/:id', (req, res) => {
    const { numero, tipo_id, descripcion, consumo_estimado, tonelaje } = req.body;
    if (!numero || !tipo_id) return res.status(400).json({ mensaje: 'El numero de placa y tipo de vehiculo son requeridos' });
    db.query('SELECT id FROM placas WHERE numero = ? AND id != ?', [numero, req.params.id], (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al verificar placa' });
        if (results.length > 0) return res.status(400).json({ mensaje: 'El numero de placa ya esta registrado' });
        db.query('UPDATE placas SET numero = ?, tipo_id = ?, descripcion = ?, consumo_estimado = ?, tonelaje = ? WHERE id = ?',
            [numero, tipo_id, descripcion || null, consumo_estimado || null, tonelaje || null, req.params.id],
            (err, result) => {
                if (err) return res.status(500).json({ mensaje: 'Error al actualizar placa' });
                if (result.affectedRows === 0) return res.status(404).json({ mensaje: 'Placa no encontrada' });
                res.json({ mensaje: 'Placa actualizada exitosamente' });
            });
    });
});
app.delete('/placas/:id', (req, res) => {
    db.query('SELECT id FROM registros WHERE placa_id = ? LIMIT 1', [req.params.id], (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al verificar registros' });
        if (results.length > 0) return res.status(400).json({ mensaje: 'No se puede eliminar la placa porque tiene registros asociados' });
        db.query('DELETE FROM placas WHERE id = ?', [req.params.id], (err, result) => {
            if (err) return res.status(500).json({ mensaje: 'Error al eliminar placa' });
            if (result.affectedRows === 0) return res.status(404).json({ mensaje: 'Placa no encontrada' });
            res.json({ mensaje: 'Placa eliminada exitosamente' });
        });
    });
});

/* =========================================
   PROYECTOS
========================================= */
app.get('/proyectos', (req, res) => {
    db.query('SELECT id, codigo_proyecto, nombre, kilometraje FROM proyectos ORDER BY nombre ASC', (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al obtener proyectos' });
        res.json(results);
    });
});
// Endpoint exclusivo para modal de gestión — el más recientemente creado primero
app.get('/proyectos-gestion', (req, res) => {
    db.query(
        'SELECT id, codigo_proyecto, nombre, kilometraje FROM proyectos ORDER BY id DESC',
        (err, results) => {
            if (err) return res.status(500).json({ mensaje: 'Error al obtener proyectos' });
            res.json(results);
        }
    );
});
app.get('/proyectos/:id', (req, res) => {
    db.query('SELECT id, codigo_proyecto, nombre, kilometraje FROM proyectos WHERE id = ?', [req.params.id], (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al obtener proyecto' });
        if (results.length === 0) return res.status(404).json({ mensaje: 'Proyecto no encontrado' });
        res.json(results[0]);
    });
});
app.post('/proyectos', (req, res) => {
    const { codigo_proyecto, nombre, kilometraje } = req.body;
    if (!codigo_proyecto) return res.status(400).json({ mensaje: 'El codigo del proyecto es requerido' });
    if (!nombre)          return res.status(400).json({ mensaje: 'El nombre del proyecto es requerido' });
    db.query('SELECT id FROM proyectos WHERE codigo_proyecto = ?', [codigo_proyecto], (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al verificar proyecto' });
        if (results.length > 0) return res.status(400).json({ mensaje: 'El codigo del proyecto ya esta registrado' });
        db.query('SELECT id FROM proyectos WHERE nombre = ?', [nombre], (err2, results2) => {
            if (err2) return res.status(500).json({ mensaje: 'Error al verificar proyecto' });
            if (results2.length > 0) return res.status(400).json({ mensaje: 'El nombre del proyecto ya esta registrado' });
            db.query('INSERT INTO proyectos (codigo_proyecto, nombre, kilometraje) VALUES (?, ?, ?)',
                [codigo_proyecto, nombre, kilometraje || null], (err3, result) => {
                    if (err3) return res.status(500).json({ mensaje: 'Error al crear proyecto' });
                    res.json({ mensaje: 'Proyecto creado exitosamente', id: result.insertId });
                });
        });
    });
});
app.put('/proyectos/:id', (req, res) => {
    const { codigo_proyecto, nombre, kilometraje } = req.body;
    if (!codigo_proyecto) return res.status(400).json({ mensaje: 'El codigo del proyecto es requerido' });
    if (!nombre)          return res.status(400).json({ mensaje: 'El nombre del proyecto es requerido' });
    db.query('SELECT id FROM proyectos WHERE codigo_proyecto = ? AND id != ?', [codigo_proyecto, req.params.id], (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al verificar proyecto' });
        if (results.length > 0) return res.status(400).json({ mensaje: 'El codigo del proyecto ya esta registrado' });
        db.query('SELECT id FROM proyectos WHERE nombre = ? AND id != ?', [nombre, req.params.id], (err2, results2) => {
            if (err2) return res.status(500).json({ mensaje: 'Error al verificar proyecto' });
            if (results2.length > 0) return res.status(400).json({ mensaje: 'El nombre del proyecto ya esta registrado' });
            db.query('UPDATE proyectos SET codigo_proyecto = ?, nombre = ?, kilometraje = ? WHERE id = ?',
                [codigo_proyecto, nombre, kilometraje || null, req.params.id], (err3, result) => {
                    if (err3) return res.status(500).json({ mensaje: 'Error al actualizar proyecto' });
                    if (result.affectedRows === 0) return res.status(404).json({ mensaje: 'Proyecto no encontrado' });
                    res.json({ mensaje: 'Proyecto actualizado exitosamente' });
                });
        });
    });
});
app.delete('/proyectos/:id', (req, res) => {
    db.query('SELECT id FROM registros WHERE proyecto_id = ? LIMIT 1', [req.params.id], (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al verificar registros' });
        if (results.length > 0) return res.status(400).json({ mensaje: 'No se puede eliminar el proyecto porque tiene registros asociados' });
        db.query('DELETE FROM proyectos WHERE id = ?', [req.params.id], (err, result) => {
            if (err) return res.status(500).json({ mensaje: 'Error al eliminar proyecto' });
            if (result.affectedRows === 0) return res.status(404).json({ mensaje: 'Proyecto no encontrado' });
            res.json({ mensaje: 'Proyecto eliminado exitosamente' });
        });
    });
});

/* =========================================
   TIPOS DE VEHÍCULO Y COMBUSTIBLE
========================================= */
app.get('/tipos-vehiculo', (req, res) => {
    db.query('SELECT * FROM tipos_vehiculo ORDER BY nombre', (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error al obtener tipos de vehiculo' });
        res.json(results);
    });
});
app.get('/tipos-combustible', (req, res) => {
    db.query('SELECT * FROM tipos_combustible ORDER BY descripcion', (err, results) => {
        if (err) return res.status(500).json(err);
        res.json(results);
    });
});

/* =========================================
   INFORMES PDF / EXCEL GENERALES
========================================= */
app.get('/informe-pdf-filtros', (req, res) => {
    const cancelado = abortGuard(req);
    const { placa, fechaInicio, fechaFin, diaSemana } = req.query;
    verificarColumnas((tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params } = buildInformeQuery({ placa, fechaInicio, fechaFin, diaSemana }, tieneColumnas, tieneFactura);
        db.query(query, params, (err, results) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar PDF', error: err.message });
            let docPDF;
            try {
                docPDF = new PDFDocument({ margin: 50, size: 'A4', layout: 'landscape' });
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', 'attachment; filename=informe_combustible_filtrado.pdf');
                docPDF.on('error', (err) => {
                    console.error('❌ PDFKit stream error:', err);
                    if (!res.headersSent) res.status(500).end();
                });
                docPDF.pipe(res);
                const doc = docPDF;
                doc.fontSize(16).font('Helvetica-Bold').text('SISTEMA DE CONTROL DE COMBUSTIBLE AYCO', { align: 'center' });
                doc.moveDown(0.4);
                doc.fontSize(12).font('Helvetica-Bold').text('INFORME DE REGISTROS DE COMBUSTIBLE', { align: 'center' });
                doc.moveDown(0.4);
                const dias = ['', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado', 'Domingo'];
                const filtrosTexto = [];
                if (placa) filtrosTexto.push(`Placa: ${placa}`); else filtrosTexto.push('Placa: TODAS');
                if (fechaInicio) filtrosTexto.push(`Desde: ${fechaInicio}`);
                if (fechaFin)    filtrosTexto.push(`Hasta: ${fechaFin}`);
                if (diaSemana)   filtrosTexto.push(`Dia: ${dias[parseInt(diaSemana)]}`);
                doc.fontSize(9).font('Helvetica').text(`Filtros: ${filtrosTexto.join(' | ')}`, { align: 'center' });
                doc.moveDown(0.3);
                doc.text(`Generado: ${new Date().toLocaleString()}   |   Total registros: ${results.length}`, { align: 'center' });
                doc.moveDown(0.6);
                if (results.length === 0) { doc.fontSize(12).text('No hay registros con los filtros seleccionados', { align: 'center' }); doc.end(); return; }
                renderPDFTable(doc, results, doc.y + 8);
                doc.end();
            } catch (error) {
                console.error('❌ Error generando PDF filtrado:', error.stack || error);
                try { if (docPDF) docPDF.end(); } catch(e) {}
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el PDF', error: error.message });
            }
        });
    });
});

/* =========================================
   RENDERIZAR TABLA PDF — REPORTE PROYECTO
   Columnas: sin Recorrido Est. ni Tipo Ingreso, agrega Km por Proyecto
========================================= */
function renderPDFTableProyecto(doc, results, startY) {
    const colWidths = [50, 130, 75, 50, 45, 55, 50, 65];
    const headers   = [
        'Placa', 'Destinos', 'Conductor',
        'Fecha', 'N° Proyecto', 'Tipo\nCombustible', 'Total\n(Q)', 'Rendimiento\nkm/gal'
    ];
    const tablaAncho      = colWidths.reduce((a, b) => a + b, 0);
    const margenIzquierdo = (doc.page.width - tablaAncho) / 2;
    const FONT_SIZE       = 7;
    const LINE_HEIGHT     = FONT_SIZE * 1.25;
    const ROW_PAD         = 4;

    function dibujarEncabezados(yPos) {
        const HDR_H = 28;
        doc.rect(margenIzquierdo, yPos, tablaAncho, HDR_H).fill('#222222');
        doc.font('Helvetica-Bold').fontSize(7).fillColor('white');
        let xh = margenIzquierdo;
        headers.forEach((h, i) => {
            doc.save();
            doc.rect(xh, yPos, colWidths[i], HDR_H).clip();
            doc.text(h, xh + 2, yPos + 4, { width: colWidths[i] - 4, align: 'center', lineGap: 1 });
            doc.restore();
            doc.moveTo(xh + colWidths[i], yPos).lineTo(xh + colWidths[i], yPos + HDR_H)
               .strokeColor('#555555').lineWidth(0.4).stroke();
            xh += colWidths[i];
        });
        doc.moveTo(margenIzquierdo, yPos + HDR_H).lineTo(margenIzquierdo + tablaAncho, yPos + HDR_H)
           .strokeColor('black').lineWidth(1).stroke();
        doc.font('Helvetica').fontSize(FONT_SIZE).fillColor('black');
        return yPos + HDR_H + ROW_PAD;
    }

    // Agrupar por proyecto
    const rendCicloMap = calcularRendimientosCiclo(results.map(r => ({
        id: r.id, placa: r.placa, tipo_ingreso: r.tipo_ingreso,
        distancia_recorrida: r.distancia_recorrida, galones_consumidos: r.galones_consumidos
    })));

    // Agrupar por primer destino no nulo (Destino 2-6 del formulario = destino_1..5 en BD)
    const proyectosOrden = [];
    const proyectoFilas  = {};
    results.forEach(row => {
        const primerDestino = [
            row.destino_1, row.destino_2, row.destino_3,
            row.destino_4, row.destino_5, row.destino_6
        ].find(d => d && d !== '—') || '— Sin Destino';
        if (!proyectoFilas[primerDestino]) { proyectosOrden.push(primerDestino); proyectoFilas[primerDestino] = []; }
        proyectoFilas[primerDestino].push(row);
    });

    let y = startY;
    y = dibujarEncabezados(y);

    proyectosOrden.forEach((proyectoNombre, proyIdx) => {
        const filas = proyectoFilas[proyectoNombre];

        // Encabezado de proyecto
        const PROY_H = 20;
        if (y + PROY_H > doc.page.height - doc.page.margins.bottom - 10) {
            doc.addPage(); y = dibujarEncabezados(50);
        }
        doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
           .strokeColor('black').lineWidth(1).stroke();
        doc.rect(margenIzquierdo, y, tablaAncho, PROY_H).fill('#ffffff');
        doc.save();
        doc.rect(margenIzquierdo, y, tablaAncho, PROY_H).clip();
        doc.font('Helvetica-Bold').fontSize(9).fillColor('black')
           .text(`DESTINO: ${proyectoNombre}`, margenIzquierdo + 8, y + 5,
                 { width: tablaAncho - 16, lineBreak: false });
        doc.restore();
        doc.moveTo(margenIzquierdo, y + PROY_H).lineTo(margenIzquierdo + tablaAncho, y + PROY_H)
           .strokeColor('black').lineWidth(1).stroke();
        y += PROY_H;

        // ── Agrupar filas en ciclos (cada primer_ingreso/ingreso_adicional inicia uno) ──
        const ciclos = [];
        let cicloActual = null;
        filas.forEach(row => {
            if (row.tipo_ingreso === 'primer_ingreso' || row.tipo_ingreso === 'ingreso_adicional') {
                if (cicloActual) ciclos.push(cicloActual);
                cicloActual = [row];
            } else {
                if (!cicloActual) cicloActual = [row];
                else cicloActual.push(row);
            }
        });
        if (cicloActual) ciclos.push(cicloActual);

        // ── Una fila de resumen por ciclo ──
        ciclos.forEach(cicloRows => {
            const primerRow    = cicloRows[0];
            const numIngresos  = cicloRows.length;

            // Monto total del ciclo
            const montoTotal = cicloRows.reduce((s, r) => s + (Number(r.monto) || 0), 0);

            // Rendimiento: primero intenta el mapa de ciclos calculado,
            // si falla (primer_ingreso filtrado) usa el campo rendimiento guardado en BD
            let rendCol = '—';
            for (let i = cicloRows.length - 1; i >= 0; i--) {
                const rc = rendCicloMap.get(cicloRows[i].id);
                if (rc != null) { rendCol = String(rc); break; }
            }
            if (rendCol === '—') {
                for (let i = cicloRows.length - 1; i >= 0; i--) {
                    const rdb = Number(cicloRows[i].rendimiento);
                    if (rdb > 0) { rendCol = rdb.toFixed(2); break; }
                }
            }

            // Destinos: concatenar destinos 2-6 del formulario (destino_1..5 en BD)
            const destinosLista = [
                primerRow.destino_1, primerRow.destino_2, primerRow.destino_3,
                primerRow.destino_4, primerRow.destino_5, primerRow.destino_6
            ].filter(d => d && d !== '—').join(' / ') || '—';
            const destinosCol = numIngresos > 1
                ? `${destinosLista} (${numIngresos} ing.)`
                : destinosLista;

            const rowData = [
                primerRow.placa            || '—',
                destinosCol,
                primerRow.piloto           || '—',
                primerRow.fecha_formateada || '—',
                primerRow.proyecto_codigo  || '—',
                primerRow.tipo_combustible || '—',
                montoTotal > 0 ? 'Q' + montoTotal.toFixed(2) : '—',
                rendCol
            ];

            // Alto de fila: usa heightOfString para medir el alto real de cada celda
            const fontName = numIngresos > 1 ? 'Helvetica-Bold' : 'Helvetica';
            doc.font(fontName).fontSize(FONT_SIZE);
            let altoFila = LINE_HEIGHT + ROW_PAD * 2;
            rowData.forEach((cell, i) => {
                const texto = String(cell ?? '—');
                const h = doc.heightOfString(texto, { width: colWidths[i] - 6, lineGap: 1 }) + ROW_PAD * 2;
                if (h > altoFila) altoFila = h;
            });
            altoFila = Math.max(altoFila, LINE_HEIGHT + ROW_PAD * 2);

            if (y + altoFila > doc.page.height - doc.page.margins.bottom - 10) {
                doc.addPage(); y = dibujarEncabezados(50);
            }

            const bgColor = numIngresos > 1 ? '#eff6ff' : '#f7f7f7';
            doc.rect(margenIzquierdo, y, tablaAncho, altoFila).fill(bgColor);

            let x = margenIzquierdo;
            rowData.forEach((cell, i) => {
                const texto = (cell === null || cell === undefined || cell === '') ? '—' : String(cell);
                doc.save();
                doc.rect(x, y, colWidths[i], altoFila).clip();
                doc.font(fontName).fontSize(FONT_SIZE).fillColor('black')
                   .text(texto, x + 3, y + ROW_PAD, { width: colWidths[i] - 6, align: 'center', lineBreak: true, lineGap: 1 });
                doc.restore();
                doc.moveTo(x + colWidths[i], y).lineTo(x + colWidths[i], y + altoFila)
                   .strokeColor('#dddddd').lineWidth(0.3).stroke();
                x += colWidths[i];
            });
            doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo, y + altoFila)
               .strokeColor('#dddddd').lineWidth(0.3).stroke();
            y += altoFila;
            doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
               .strokeColor('#aaaaaa').lineWidth(0.4).stroke();
        });

        // ── Banda de resumen por proyecto ──
        // Distancia: suma acumulada de mitad de cada destino (2-6)
        // Todos los destinos intermedios = km/2 (solo ida)
        // Último destino con datos = km completo (ida y vuelta)
        const visitas    = filas.filter(r => r.tipo_ingreso === 'primer_ingreso').length;
        const kmProyecto = filas[0] && filas[0].proyecto_kilometraje != null ? Number(filas[0].proyecto_kilometraje) : 0;
        let distTotal    = 0;

        filas.filter(r => r.tipo_ingreso === 'primer_ingreso').forEach(row => {
            // Recoger destinos 2 al 6 con km válidos
            const destKms = [
                Number(row.destino_2_km) || 0,
                Number(row.destino_3_km) || 0,
                Number(row.destino_4_km) || 0,
                Number(row.destino_5_km) || 0,
                Number(row.destino_6_km) || 0,
            ].filter(k => k > 0);

            if (destKms.length === 0) {
                // Solo punto A → B: usar km del proyecto completo (ya es ida y vuelta)
                distTotal += kmProyecto;
            } else {
                // Intermedios = km/2, último = km completo
                let suma = 0;
                destKms.forEach((km, idx) => {
                    if (idx < destKms.length - 1) {
                        suma += km / 2; // solo ida
                    } else {
                        suma += km;     // ida y vuelta (último destino)
                    }
                });
                distTotal += suma;
            }
        });

        const galTotal   = filas
            .filter(r => r.tipo_ingreso !== 'primer_ingreso')
            .reduce((s, r) => s + (Number(r.galones_consumidos ?? r.galones ?? 0) || 0), 0);
        const montoTotal = filas.reduce((s, r) => s + (Number(r.monto) || 0), 0);
        const rendProy   = galTotal > 0 ? (distTotal / galTotal).toFixed(2) : '---';

        const SUM_H = 18;
        if (y + SUM_H > doc.page.height - doc.page.margins.bottom - 10) {
            doc.addPage(); y = 50;
        }
        doc.rect(margenIzquierdo, y, tablaAncho, SUM_H).fill('#f0f0f0');
        doc.save();
        doc.rect(margenIzquierdo, y, tablaAncho, SUM_H).clip();
        doc.font('Helvetica-Bold').fontSize(7).fillColor('black')
           .text(
               `Visitas: ${visitas}  |  Km por Proyecto: ${kmProyecto} km  |  Distancia Total: ${distTotal.toLocaleString()} km  |  Galones: ${galTotal.toFixed(2)}  |  Rendimiento: ${rendProy} km/gal  |  Monto Total: Q${montoTotal.toFixed(2)}`,
               margenIzquierdo + 8, y + 4,
               { width: tablaAncho - 16, align: 'center', lineBreak: false }
           );
        doc.restore();
        doc.moveTo(margenIzquierdo, y + SUM_H).lineTo(margenIzquierdo + tablaAncho, y + SUM_H)
           .strokeColor('black').lineWidth(1).stroke();
        y += SUM_H + 4;

        // Separador entre proyectos
        if (proyIdx < proyectosOrden.length - 1) {
            y += 4;
            doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
               .strokeColor('black').lineWidth(1).stroke();
            y += 8;
        }
    });

    y += 12;
    doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
       .strokeColor('black').lineWidth(0.8).stroke();
    return y;
}



/* =========================================
   REPORTE POR PROYECTO — PDF
========================================= */
app.get('/reporte-proyecto-pdf', (req, res) => {
    const cancelado = abortGuard(req);
    const { placa, proyecto_id, fechaInicio, fechaFin, diaSemana } = req.query;
    verificarColumnas((tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        // Construye la query base sin filtro de proyecto
        let { query, params } = buildInformeQuery(
            { placa, fechaInicio, fechaFin, diaSemana }, tieneColumnas, tieneFactura
        );
        // Destino 1 (Principal) es el punto de partida — se excluye del filtro.
        // Solo se consideran Destinos 2-6 del formulario = destino_1_id al destino_5_id en BD.
        query = query
            .replace(' ORDER BY p.numero, r.fecha ASC, r.id ASC', '')
            .trimEnd();
        if (proyecto_id) {
            const pid = parseInt(proyecto_id);
            query += ` AND (r.destino_1_id = ? OR r.destino_2_id = ? OR r.destino_3_id = ? OR r.destino_4_id = ? OR r.destino_5_id = ?)
                       ORDER BY pr.nombre ASC, p.numero ASC, r.fecha ASC, r.id ASC`;
            params.push(pid, pid, pid, pid, pid);
        } else {
            // Sin filtro: solo registros que tienen al menos un destino 2-6
            query += ` AND (r.destino_1_id IS NOT NULL OR r.destino_2_id IS NOT NULL OR r.destino_3_id IS NOT NULL OR r.destino_4_id IS NOT NULL OR r.destino_5_id IS NOT NULL)
                       ORDER BY pr.nombre ASC, p.numero ASC, r.fecha ASC, r.id ASC`;
        }
        db.query(query, params, (err, results) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar PDF', error: err.message });
            try {
                const doc = new PDFDocument({ margin: 50, size: 'A4', layout: 'landscape' });
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', 'attachment; filename=reporte_proyecto.pdf');
                doc.pipe(res);
                doc.fontSize(16).font('Helvetica-Bold').text('REPORTE POR PROYECTO', { align: 'center' });
                doc.moveDown(0.4);
                const dias = ['','Lunes','Martes','Miercoles','Jueves','Viernes','Sabado','Domingo'];
                const filtrosTexto = [];
                if (placa)       filtrosTexto.push(`Placa: ${placa}`);         else filtrosTexto.push('Placa: TODAS');
                if (proyecto_id) filtrosTexto.push(`Proyecto ID: ${proyecto_id}`); else filtrosTexto.push('Proyecto: TODOS');
                if (fechaInicio) filtrosTexto.push(`Desde: ${fechaInicio}`);
                if (fechaFin)    filtrosTexto.push(`Hasta: ${fechaFin}`);
                if (diaSemana)   filtrosTexto.push(`Dia: ${dias[parseInt(diaSemana)]}`);
                doc.fontSize(9).font('Helvetica').text(`Filtros: ${filtrosTexto.join(' | ')}`, { align: 'center' });
                doc.moveDown(0.3);
                doc.text(`Generado: ${new Date().toLocaleString()}   |   Total registros: ${results.length}`, { align: 'center' });
                doc.moveDown(0.6);
                if (results.length === 0) { doc.fontSize(12).text('No hay registros con los filtros seleccionados', { align: 'center' }); doc.end(); return; }
                renderPDFTableProyecto(doc, results, doc.y + 8);
                doc.end();
            } catch (error) {
                console.error('❌ Error generando reporte proyecto PDF:', error);
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el PDF' });
            }
        });
    });
});

/* =========================================
   REPORTE POR PROYECTO — EXCEL
========================================= */
app.get('/reporte-proyecto-excel', async (req, res) => {
    const cancelado = abortGuard(req);
    const { placa, proyecto_id, fechaInicio, fechaFin, diaSemana } = req.query;
    verificarColumnas(async (tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        // Construye la query base sin filtro de proyecto
        let { query, params } = buildInformeQuery(
            { placa, fechaInicio, fechaFin, diaSemana }, tieneColumnas, tieneFactura
        );
        // Destino 1 (Principal) es el punto de partida — se excluye del filtro.
        // Solo se consideran Destinos 2-6 del formulario = destino_1_id al destino_5_id en BD.
        query = query
            .replace(' ORDER BY p.numero, r.fecha ASC, r.id ASC', '')
            .trimEnd();
        if (proyecto_id) {
            const pid = parseInt(proyecto_id);
            query += ` AND (r.destino_1_id = ? OR r.destino_2_id = ? OR r.destino_3_id = ? OR r.destino_4_id = ? OR r.destino_5_id = ?)
                       ORDER BY pr.nombre ASC, p.numero ASC, r.fecha ASC, r.id ASC`;
            params.push(pid, pid, pid, pid, pid);
        } else {
            // Sin filtro: solo registros que tienen al menos un destino 2-6
            query += ` AND (r.destino_1_id IS NOT NULL OR r.destino_2_id IS NOT NULL OR r.destino_3_id IS NOT NULL OR r.destino_4_id IS NOT NULL OR r.destino_5_id IS NOT NULL)
                       ORDER BY pr.nombre ASC, p.numero ASC, r.fecha ASC, r.id ASC`;
        }
        db.query(query, params, async (err, results) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar Excel' });
            try {
                const workbook = await buildExcelWorkbook(results, 'Reporte Proyecto');
                res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                res.setHeader('Content-Disposition', 'attachment; filename=reporte_proyecto.xlsx');
                await workbook.xlsx.write(res);
                res.end();
            } catch (error) {
                console.error('❌ Error generando reporte proyecto Excel:', error);
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el Excel' });
            }
        });
    });
});

/* =========================================
   CONSUMO SEMANAL — SOLID: solo código nuevo
   No modifica ninguna función ni ruta existente
========================================= */

// ── Query builder propio del reporte semanal ──────────────────────────────
function buildInformeSemanalQuery(filtros, tieneColumnas, tieneFactura) {
    const { placa, piloto_id, fechaInicio, fechaFin, diaSemana } = filtros || {};

    // Reutiliza buildInformeQuery como base (no la modifica)
    let { query, params } = buildInformeQuery(
        { placa, fechaInicio, fechaFin, diaSemana },
        tieneColumnas,
        tieneFactura
    );

    // Agrega filtro de piloto si se especifica (inserta antes del ORDER BY)
    if (piloto_id) {
        query = query.replace(
            ' ORDER BY p.numero, r.fecha ASC, r.id ASC',
            ' AND r.piloto_id = ? ORDER BY p.numero, r.fecha ASC, r.id ASC'
        );
        params.push(parseInt(piloto_id));
    }

    // Ordena por fecha → piloto → placa para agrupar cronológicamente
    query = query.replace(
        'ORDER BY p.numero, r.fecha ASC, r.id ASC',
        'ORDER BY r.fecha ASC, pi.nombre ASC, p.numero ASC, r.id ASC'
    );

    return { query, params };
}

// ── Agrupa filas en ciclos dentro de una semana ───────────────────────────
function construirCiclosSemanalPorPlaca(rows) {
    const porPlaca = {};
    rows.forEach(row => {
        const key = row.placa;
        if (!porPlaca[key]) porPlaca[key] = [];
        porPlaca[key].push(row);
    });

    const ciclos = [];
    Object.values(porPlaca).forEach(filasPlaca => {
        let cicloActual = null;
        filasPlaca.forEach(row => {
            if (row.tipo_ingreso === 'primer_ingreso') {
                if (cicloActual) ciclos.push(cicloActual);
                cicloActual = [row];
            } else {
                if (!cicloActual) cicloActual = [row];
                else cicloActual.push(row);
            }
        });
        if (cicloActual) ciclos.push(cicloActual);
    });

    // Ordena ciclos por fecha del primer registro
    ciclos.sort((a, b) => new Date(a[0].fecha) - new Date(b[0].fecha));
    return ciclos;
}

// ── Obtiene el lunes de la semana — corte exacto a las 00:00 hora local ──
// Acepta 'DD/MM/YYYY' (fecha_formateada de MySQL) para evitar desfase de timezone UTC.
// La semana va de Lunes 00:00:00 a Domingo 23:59:59 hora local del servidor.
function obtenerLunesDeSemana(fechaLocal) {
    let d;
    if (typeof fechaLocal === 'string' && fechaLocal.includes('/')) {
        // Formato DD/MM/YYYY — parse directo sin conversión UTC
        const [dd, mm, yyyy] = fechaLocal.split('/');
        d = new Date(parseInt(yyyy), parseInt(mm) - 1, parseInt(dd), 0, 0, 0, 0);
    } else {
        // Date object o string ISO: forzar componentes locales para evitar desfase
        const raw = new Date(fechaLocal);
        d = new Date(raw.getFullYear(), raw.getMonth(), raw.getDate(), 0, 0, 0, 0);
    }
    const dia  = d.getDay();                   // 0=Dom … 6=Sáb
    const diff = dia === 0 ? -6 : 1 - dia;    // días a retroceder hasta el lunes
    d.setDate(d.getDate() + diff);
    return d;
}

// ── Genera la clave de semana usando componentes locales (no UTC) ─────────
function semKeyLocal(lunes) {
    return `${lunes.getFullYear()}-${String(lunes.getMonth()+1).padStart(2,'0')}-${String(lunes.getDate()).padStart(2,'0')}`;
}

function fmtDDMMYYYY(d) {
    return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
}

// ── Renderizador PDF de Consumo Semanal ───────────────────────────────────
function renderPDFSemanal(doc, results, startY) {
    // 10 columnas: Fecha | Placa | Piloto | Costo Recorrido | KM | Costo/KM | KM/Gal | Vale | Factura | Total
    const colWidths = [55, 50, 85, 65, 60, 55, 60, 65, 70, 60];
    const headers   = [
        'Fecha', 'Placa', 'Piloto', 'Costo\nRecorrido (Q)',
        'KM\nRecorridos', 'Costo\n/KM', 'KM\n/Galón',
        'N° Vale', 'N° Factura', 'Total\n(Q)'
    ];

    const tablaAncho      = colWidths.reduce((a, b) => a + b, 0);  // 625
    const margenIzquierdo = (doc.page.width - tablaAncho) / 2;
    const FONT_SIZE       = 7;
    const LINE_HEIGHT     = FONT_SIZE * 1.25;
    const ROW_PAD         = 4;

    // ── Encabezados de columnas ───────────────────────────────────────────────
    function dibujarEncabezadosSemanal(yPos) {
        const HDR_H = 24;
        doc.rect(margenIzquierdo, yPos, tablaAncho, HDR_H).fill('black');
        doc.font('Helvetica-Bold').fontSize(7).fillColor('white');
        let xh = margenIzquierdo;
        headers.forEach((h, i) => {
            doc.save();
            doc.rect(xh, yPos, colWidths[i], HDR_H).clip();
            doc.text(h, xh + 2, yPos + 4, { width: colWidths[i] - 4, align: 'center', lineGap: 1 });
            doc.restore();
            doc.moveTo(xh + colWidths[i], yPos).lineTo(xh + colWidths[i], yPos + HDR_H)
               .strokeColor('#555555').lineWidth(0.4).stroke();
            xh += colWidths[i];
        });
        doc.moveTo(margenIzquierdo, yPos + HDR_H).lineTo(margenIzquierdo + tablaAncho, yPos + HDR_H)
           .strokeColor('#ffffff').lineWidth(1).stroke();
        doc.font('Helvetica').fontSize(FONT_SIZE).fillColor('black');
        return yPos + HDR_H + ROW_PAD;
    }

    // ── Mapa: para cada último row de un ciclo → datos del siguiente primer_ingreso ──
    // Lógica fill-to-fill: el PI del siguiente viaje indica el consumo/costo del viaje actual
    const nextPIGalonesMap  = new Map();
    const nextPIMontoMap    = new Map();
    const nextPIValeMap     = new Map();
    const nextPIFacturaMap  = new Map();
    const _rowsByPlaca = {};
    results.forEach(r => {
        if (!_rowsByPlaca[r.placa]) _rowsByPlaca[r.placa] = [];
        _rowsByPlaca[r.placa].push(r);
    });
    Object.values(_rowsByPlaca).forEach(rows => {
        rows.sort((a, b) => a.id - b.id);
        for (let i = 0; i < rows.length; i++) {
            if (rows[i].tipo_ingreso === 'primer_ingreso') continue; // solo filas que cierran ciclo
            for (let j = i + 1; j < rows.length; j++) {
                if (rows[j].tipo_ingreso === 'primer_ingreso') {
                    const gal     = Number(rows[j].galones_consumidos ?? rows[j].galones ?? 0);
                    const monto   = Number(rows[j].monto ?? 0);
                    const vale    = rows[j].numero_vale;
                    const factura = rows[j].numero_factura;
                    if (gal     > 0)                     nextPIGalonesMap.set(rows[i].id, gal);
                    if (monto   > 0)                     nextPIMontoMap.set(rows[i].id, monto);
                    if (vale    && vale    !== '—')       nextPIValeMap.set(rows[i].id, vale);
                    if (factura && factura !== '—')       nextPIFacturaMap.set(rows[i].id, factura);
                    break;
                }
            }
        }
    });

    // ── Agrupar TODOS los registros por semana ────────────────────────────────
    const semanasOrden = [];
    const semanaData   = {};
    results.forEach(row => {
        const lunes  = obtenerLunesDeSemana(row.fecha_formateada || row.fecha);
        const semKey = semKeyLocal(lunes);
        if (!semanaData[semKey]) {
            semanasOrden.push(semKey);
            semanaData[semKey] = { lunes, rows: [] };
        }
        semanaData[semKey].rows.push(row);
    });

    let y = startY;

    // ── Iterar semanas de más reciente a más antigua ──────────────────────────
    semanasOrden.sort((a, b) => b.localeCompare(a));
    semanasOrden.forEach(semKey => {
        const { lunes, rows: rowsSemana } = semanaData[semKey];
        const domingo = new Date(lunes); domingo.setDate(lunes.getDate() + 6);
        const semLabel = `SEMANA  Del ${fmtDDMMYYYY(lunes)} al ${fmtDDMMYYYY(domingo)}`;

        // ── Título de semana (sin fondo, negrita, borde negro) ───────────────
        const TITLE_H = 26;
        if (y + TITLE_H + 60 > doc.page.height - doc.page.margins.bottom - 10) {
            doc.addPage(); y = 50;
        }
        doc.rect(margenIzquierdo, y, tablaAncho, TITLE_H).fill('white');
        doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
           .strokeColor('black').lineWidth(1).stroke();
        doc.moveTo(margenIzquierdo, y + TITLE_H).lineTo(margenIzquierdo + tablaAncho, y + TITLE_H)
           .strokeColor('black').lineWidth(1).stroke();
        doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo, y + TITLE_H)
           .strokeColor('black').lineWidth(1).stroke();
        doc.moveTo(margenIzquierdo + tablaAncho, y).lineTo(margenIzquierdo + tablaAncho, y + TITLE_H)
           .strokeColor('black').lineWidth(1).stroke();
        doc.save();
        doc.rect(margenIzquierdo, y, tablaAncho, TITLE_H).clip();
        doc.font('Helvetica-Bold').fontSize(12).fillColor('black')
           .text(semLabel, margenIzquierdo, y + 6,
                 { width: tablaAncho, align: 'center', lineBreak: false });
        doc.restore();
        y += TITLE_H;

        // ── Encabezados de columna justo debajo del título ───────────────────
        y = dibujarEncabezadosSemanal(y);

        // construirCiclosSemanalPorPlaca detecta límites de ciclo por placa
        // y devuelve lista plana ordenada por fecha
        const ciclos = construirCiclosSemanalPorPlaca(rowsSemana);
        let semTotalVales = 0, semTotalFacturas = 0;

        ciclos.forEach(cicloRows => {
            const primerRow   = cicloRows[0];
            const numIngresos = cicloRows.length;

            const montoTotal = cicloRows.reduce((s, r) => s + (Number(r.monto) || 0), 0);
            const kmTotal    = cicloRows.reduce((s, r) => s + (calcDistRow(r) || 0), 0);

            // fill-to-fill: el PI del siguiente viaje da el costo y galones del viaje actual
            const _lastRow   = cicloRows[cicloRows.length - 1];
            const _nextGal   = nextPIGalonesMap.get(_lastRow.id);
            const _nextMonto = nextPIMontoMap.get(_lastRow.id);
            const rendCol    = (_nextGal > 0 && kmTotal > 0)
                ? (kmTotal / _nextGal).toFixed(2) + ' km/g'
                : '—';

            const costoXKm = (_nextMonto > 0 && kmTotal > 0) ? 'Q' + (_nextMonto / kmTotal).toFixed(2) : '—';

            const _nextVale    = nextPIValeMap.get(_lastRow.id)    || null;
            const _nextFactura = nextPIFacturaMap.get(_lastRow.id) || null;

            // Intermedios del ciclo: suman su monto y factura al fill-to-fill
            const iiRows      = cicloRows.filter(r => r.tipo_ingreso === 'ingreso_intermedio');
            const iiMonto     = iiRows.reduce((s, r) => s + (Number(r.monto) || 0), 0);
            const iiFacturas  = iiRows.map(r => r.numero_factura).filter(f => f && f !== '—');
            const allFacturas = [...new Set([...(_nextFactura ? [_nextFactura] : []), ...iiFacturas])];
            const totalCol    = (_nextMonto || 0) + iiMonto;

            // Acumular totales financieros de la semana
            cicloRows.forEach(r => {
                const m = Number(r.monto) || 0;
                if (r.numero_vale    && r.numero_vale    !== '—') semTotalVales    += m;
                if (r.numero_factura && r.numero_factura !== '—') semTotalFacturas += m;
            });

            const rowData = [
                primerRow.fecha_formateada             || '—',
                primerRow.placa                        || '—',
                primerRow.piloto                       || '—',
                (_nextMonto > 0) ? 'Q' + _nextMonto.toFixed(2) : '—',
                kmTotal    > 0 ? kmTotal.toLocaleString() + ' km' : '—',
                costoXKm,
                rendCol,
                _nextVale    || '—',
                allFacturas.length > 0 ? allFacturas.join(', ') : '—',
                totalCol > 0 ? 'Q' + totalCol.toFixed(2) : '—'
            ];

            let altoFila = LINE_HEIGHT + ROW_PAD * 2;
            rowData.forEach((cell, i) => {
                const chars  = Math.max(1, Math.floor(colWidths[i] / (FONT_SIZE * 0.52)));
                const lineas = Math.max(1, Math.ceil(String(cell).length / chars));
                const alto   = lineas * LINE_HEIGHT + ROW_PAD * 2;
                if (alto > altoFila) altoFila = alto;
            });

            if (y + altoFila > doc.page.height - doc.page.margins.bottom - 10) {
                doc.addPage(); y = dibujarEncabezadosSemanal(50);
            }

            const bgColor  = numIngresos > 1 ? '#e8e8e8' : '#f7f7f7';
            const fontName = numIngresos > 1 ? 'Helvetica-Bold' : 'Helvetica';
            doc.rect(margenIzquierdo, y, tablaAncho, altoFila).fill(bgColor);

            let x = margenIzquierdo;
            rowData.forEach((cell, i) => {
                const texto = String(cell ?? '—');
                doc.save();
                doc.rect(x, y, colWidths[i], altoFila).clip();
                doc.font(fontName).fontSize(FONT_SIZE).fillColor('black')
                   .text(texto, x + 3, y + ROW_PAD,
                         { width: colWidths[i] - 6, align: 'center', lineBreak: true, lineGap: 1 });
                doc.restore();
                doc.moveTo(x + colWidths[i], y).lineTo(x + colWidths[i], y + altoFila)
                   .strokeColor('#dddddd').lineWidth(0.3).stroke();
                x += colWidths[i];
            });
            doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo, y + altoFila)
               .strokeColor('#dddddd').lineWidth(0.3).stroke();
            y += altoFila;
            doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
               .strokeColor('#aaaaaa').lineWidth(0.4).stroke();
        }); // fin ciclos

        // ── Resumen financiero de la semana ───────────────────────────────────
        const semTotalGeneral = semTotalVales + semTotalFacturas;
        const RES_H = 18;
        if (y + RES_H + 12 > doc.page.height - doc.page.margins.bottom - 10) {
            doc.addPage(); y = 50;
        }
        doc.rect(margenIzquierdo, y, tablaAncho, RES_H).fill('#e0e0e0');
        doc.rect(margenIzquierdo, y, 5, RES_H).fill('#333333');
        doc.save();
        doc.rect(margenIzquierdo, y, tablaAncho, RES_H).clip();
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor('black')
           .text(
               `RESUMEN SEMANA   Total Vales: Q${semTotalVales.toFixed(2)}   |   Total Facturas: Q${semTotalFacturas.toFixed(2)}   |   Total General: Q${semTotalGeneral.toFixed(2)}`,
               margenIzquierdo + 12, y + 4,
               { width: tablaAncho - 20, align: 'center', lineBreak: false }
           );
        doc.restore();
        doc.moveTo(margenIzquierdo, y + RES_H)
           .lineTo(margenIzquierdo + tablaAncho, y + RES_H)
           .strokeColor('#999999').lineWidth(0.8).stroke();
        y += RES_H;

        // ── Espacio pequeño entre semanas ─────────────────────────────────────
        y += 14;
    }); // fin semanas

    return y;
}

// ── Excel builder de Consumo Semanal ─────────────────────────────────────
async function buildExcelSemanal(results) {
    const ExcelJS  = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet    = workbook.addWorksheet('Consumo Semanal');
    const NCOLS    = 11;   // Fecha | Placa | Piloto | Costo | KM | Costo/KM | KM/Gal | Vale | Factura | Total | Ingresos

    workbook.creator = 'Sistema Control Combustible';

    // Solo anchos — los headers se escriben manualmente por sección
    sheet.columns = [
        { key: 'fecha',    width: 14 },
        { key: 'placa',    width: 14 },
        { key: 'piloto',   width: 25 },
        { key: 'costo',    width: 20 },
        { key: 'km',       width: 16 },
        { key: 'costoXKm', width: 16 },
        { key: 'kmGal',    width: 14 },
        { key: 'vale',     width: 18 },
        { key: 'factura',  width: 18 },
        { key: 'total',    width: 14 },
        { key: 'ingresos', width: 10 },
    ];

    const COL_NAMES = ['Fecha', 'Placa', 'Piloto', 'Costo Recorrido (Q)',
                       'KM Recorridos', 'Costo / KM (Q)', 'KM / Galón',
                       'N° Vale', 'N° Factura', 'Total (Q)', 'Ingresos'];

    // Helper: agrega fila de encabezados de columna
    function addColHeaders() {
        const r = sheet.addRow(COL_NAMES);
        r.eachCell(cell => {
            cell.fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF000000' } };
            cell.font      = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
            cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        });
        r.height = 22;
        return r;
    }

    // ── Mapa fill-to-fill para Excel ─────────────────────────────────────────
    const nextPIGalonesMapXls  = new Map();
    const nextPIMontoMapXls    = new Map();
    const nextPIValeMapXls     = new Map();
    const nextPIFacturaMapXls  = new Map();
    const _rowsByPlacaXls = {};
    results.forEach(r => {
        if (!_rowsByPlacaXls[r.placa]) _rowsByPlacaXls[r.placa] = [];
        _rowsByPlacaXls[r.placa].push(r);
    });
    Object.values(_rowsByPlacaXls).forEach(rows => {
        rows.sort((a, b) => a.id - b.id);
        for (let i = 0; i < rows.length; i++) {
            if (rows[i].tipo_ingreso === 'primer_ingreso') continue;
            for (let j = i + 1; j < rows.length; j++) {
                if (rows[j].tipo_ingreso === 'primer_ingreso') {
                    const gal     = Number(rows[j].galones_consumidos ?? rows[j].galones ?? 0);
                    const monto   = Number(rows[j].monto ?? 0);
                    const vale    = rows[j].numero_vale;
                    const factura = rows[j].numero_factura;
                    if (gal     > 0)               nextPIGalonesMapXls.set(rows[i].id, gal);
                    if (monto   > 0)               nextPIMontoMapXls.set(rows[i].id, monto);
                    if (vale    && vale    !== '—') nextPIValeMapXls.set(rows[i].id, vale);
                    if (factura && factura !== '—') nextPIFacturaMapXls.set(rows[i].id, factura);
                    break;
                }
            }
        }
    });

    // ── Agrupar TODOS los registros por semana ────────────────────────────────
    const semanasOrden = [];
    const semanaData   = {};
    results.forEach(row => {
        const lunes  = obtenerLunesDeSemana(row.fecha_formateada || row.fecha);
        const semKey = semKeyLocal(lunes);
        if (!semanaData[semKey]) {
            semanasOrden.push(semKey);
            semanaData[semKey] = { lunes, rows: [] };
        }
        semanaData[semKey].rows.push(row);
    });

    // ── Iterar semanas de más reciente a más antigua ──────────────────────────
    semanasOrden.sort((a, b) => b.localeCompare(a));
    semanasOrden.forEach(semKey => {
        const { lunes, rows: rowsSemana } = semanaData[semKey];
        const domingo = new Date(lunes); domingo.setDate(lunes.getDate() + 6);

        // ── Título de semana (fila combinada, negro, letras grandes) ─────────
        const semLabel = `SEMANA  Del ${fmtDDMMYYYY(lunes)} al ${fmtDDMMYYYY(domingo)}`;
        const semTitleRow = sheet.addRow([semLabel]);
        sheet.mergeCells(semTitleRow.number, 1, semTitleRow.number, NCOLS);
        const stc = semTitleRow.getCell(1);
        stc.fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF000000' } };
        stc.font      = { bold: true, color: { argb: 'FFFFFFFF' }, size: 13 };
        stc.alignment = { horizontal: 'center', vertical: 'middle' };
        semTitleRow.height = 28;

        // ── Encabezados de columna justo debajo del título ───────────────────
        addColHeaders();

        // construirCiclosSemanalPorPlaca detecta límites de ciclo por placa
        // y devuelve lista plana ordenada por fecha
        const ciclos = construirCiclosSemanalPorPlaca(rowsSemana);
        let semTotalValesXls = 0, semTotalFacturasXls = 0;

        ciclos.forEach(cicloRows => {
            const primerRow   = cicloRows[0];
            const numIngresos = cicloRows.length;

            const montoTotal = cicloRows.reduce((s, r) => s + (Number(r.monto) || 0), 0);
            const kmTotal    = cicloRows.reduce((s, r) => s + (calcDistRow(r) || 0), 0);

            // fill-to-fill: el PI del siguiente viaje da el costo y galones del viaje actual
            const _lastRowXls   = cicloRows[cicloRows.length - 1];
            const _nextGalXls   = nextPIGalonesMapXls.get(_lastRowXls.id);
            const _nextMontoXls = nextPIMontoMapXls.get(_lastRowXls.id);
            const rendCol       = (_nextGalXls > 0 && kmTotal > 0)
                ? parseFloat((kmTotal / _nextGalXls).toFixed(2))
                : null;

            const costoXKm = (_nextMontoXls > 0 && kmTotal > 0) ? parseFloat((_nextMontoXls / kmTotal).toFixed(2)) : null;

            const _nextValeXls    = nextPIValeMapXls.get(_lastRowXls.id)    || null;
            const _nextFacturaXls = nextPIFacturaMapXls.get(_lastRowXls.id) || null;

            // Intermedios del ciclo: suman su monto y factura al fill-to-fill
            const iiRowsXls      = cicloRows.filter(r => r.tipo_ingreso === 'ingreso_intermedio');
            const iiMontoXls     = iiRowsXls.reduce((s, r) => s + (Number(r.monto) || 0), 0);
            const iiFacturasXls  = iiRowsXls.map(r => r.numero_factura).filter(f => f && f !== '—');
            const allFacturasXls = [...new Set([...(_nextFacturaXls ? [_nextFacturaXls] : []), ...iiFacturasXls])];
            const totalColXls    = (_nextMontoXls || 0) + iiMontoXls;

            // Acumular totales financieros de la semana
            cicloRows.forEach(r => {
                const m = Number(r.monto) || 0;
                if (r.numero_vale    && r.numero_vale    !== '—') semTotalValesXls    += m;
                if (r.numero_factura && r.numero_factura !== '—') semTotalFacturasXls += m;
            });

            // ── Fila de datos ─────────────────────────────────────────────────
            const dataRow = sheet.addRow({
                fecha:    primerRow.fecha_formateada || '',
                placa:    primerRow.placa            || '',
                piloto:   primerRow.piloto           || '',
                costo:    _nextMontoXls || null,
                km:       kmTotal    || 0,
                costoXKm: costoXKm,
                kmGal:    rendCol,
                vale:     _nextValeXls                                          || '',
                factura:  allFacturasXls.length > 0 ? allFacturasXls.join(', ') : '',
                total:    totalColXls || null,
                ingresos: numIngresos,
            });

            const bgArgb = numIngresos > 1 ? 'FFE8E8E8' : 'FFF7F7F7';
            dataRow.eachCell(cell => {
                cell.fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
                cell.font      = { bold: numIngresos > 1, color: { argb: 'FF000000' } };
                cell.alignment = { vertical: 'middle', horizontal: 'center' };
            });
            dataRow.height = 16;
        }); // fin ciclos

        // ── Resumen financiero de la semana ───────────────────────────────────
        const semTotalGeneralXls = semTotalValesXls + semTotalFacturasXls;
        const resRow = sheet.addRow({
            fecha:    'RESUMEN SEMANA',
            placa:    '',
            piloto:   '',
            costo:    null,
            km:       null,
            costoXKm: null,
            kmGal:    null,
            vale:     `Total Vales: Q${semTotalValesXls.toFixed(2)}`,
            factura:  `Total Facturas: Q${semTotalFacturasXls.toFixed(2)}`,
            total:    semTotalGeneralXls,
            ingresos: '',
        });
        resRow.eachCell(cell => {
            cell.fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } };
            cell.font      = { bold: true, color: { argb: 'FF000000' }, size: 10 };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
        });
        resRow.height = 20;

        // ── Fila vacía de separación entre semanas ────────────────────────────
        const blankRow = sheet.addRow([]);
        blankRow.height = 10;
    }); // fin semanas

    return workbook;
}

/* =========================================
   CONSUMO SEMANAL — PDF endpoint
========================================= */
app.get('/reporte-semanal-pdf', (req, res) => {
    const cancelado = abortGuard(req);
    const { placa, piloto_id, fechaInicio, fechaFin, diaSemana } = req.query;
    verificarColumnas((tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params } = buildInformeSemanalQuery(
            { placa, piloto_id, fechaInicio, fechaFin, diaSemana },
            tieneColumnas,
            tieneFactura
        );
        db.query(query, params, (err, results) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar PDF semanal', error: err.message });
            try {
                const doc = new PDFDocument({ margin: 50, size: 'A4', layout: 'landscape' });
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', 'attachment; filename=consumo_semanal.pdf');
                doc.pipe(res);

                doc.fontSize(16).font('Helvetica-Bold')
                   .text('CONSUMO SEMANAL DE COMBUSTIBLE', { align: 'center' });
                doc.moveDown(0.4);

                const dias = ['','Lunes','Martes','Miercoles','Jueves','Viernes','Sabado','Domingo'];
                const filtrosTxt = [];
                if (placa)       filtrosTxt.push(`Placa: ${placa}`);          else filtrosTxt.push('Placa: TODAS');
                if (piloto_id)   filtrosTxt.push(`Piloto ID: ${piloto_id}`);  else filtrosTxt.push('Piloto: TODOS');
                if (fechaInicio) filtrosTxt.push(`Desde: ${fechaInicio}`);
                if (fechaFin)    filtrosTxt.push(`Hasta: ${fechaFin}`);
                if (diaSemana)   filtrosTxt.push(`Día: ${dias[parseInt(diaSemana)]}`);

                doc.fontSize(9).font('Helvetica')
                   .text(`Filtros: ${filtrosTxt.join(' | ')}`, { align: 'center' });
                doc.moveDown(0.3);
                doc.text(`Generado: ${new Date().toLocaleString()}   |   Total registros: ${results.length}`, { align: 'center' });
                doc.moveDown(0.6);

                if (results.length === 0) {
                    doc.fontSize(12).text('No hay registros con los filtros seleccionados', { align: 'center' });
                    doc.end(); return;
                }
                renderPDFSemanal(doc, results, doc.y + 8);
                doc.end();
            } catch (error) {
                console.error('❌ Error generando consumo semanal PDF:', error);
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el PDF' });
            }
        });
    });
});

/* =========================================
   CONSUMO SEMANAL — Excel endpoint
========================================= */
app.get('/reporte-semanal-excel', async (req, res) => {
    const cancelado = abortGuard(req);
    const { placa, piloto_id, fechaInicio, fechaFin, diaSemana } = req.query;
    verificarColumnas(async (tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params } = buildInformeSemanalQuery(
            { placa, piloto_id, fechaInicio, fechaFin, diaSemana },
            tieneColumnas,
            tieneFactura
        );
        db.query(query, params, async (err, results) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar Excel semanal' });
            try {
                const workbook = await buildExcelSemanal(results);
                res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                res.setHeader('Content-Disposition', 'attachment; filename=consumo_semanal.xlsx');
                await workbook.xlsx.write(res);
                res.end();
            } catch (error) {
                console.error('❌ Error generando consumo semanal Excel:', error);
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el Excel' });
            }
        });
    });
});

/* ========================================= */

app.get('/informe-pdf-filtros-v3', (req, res) => {
    const cancelado = abortGuard(req);
    const { placa, fechaInicio, fechaFin, diaSemana } = req.query;
    verificarColumnas((tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params } = buildInformeQuery({ placa, fechaInicio, fechaFin, diaSemana }, tieneColumnas, tieneFactura);
        db.query(query, params, (err, results) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar PDF', error: err.message });
            let docPDF;
            try {
                docPDF = new PDFDocument({ margin: 50, size: 'A4', layout: 'landscape' });
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', 'attachment; filename=informe_combustible_v3.pdf');
                docPDF.on('error', (err) => { console.error('❌ PDF v3 stream error:', err); if (!res.headersSent) res.status(500).end(); });
                docPDF.pipe(res);
                const doc = docPDF;
                doc.fontSize(16).font('Helvetica-Bold').text('SISTEMA DE CONTROL DE COMBUSTIBLE AYCO', { align: 'center' });
                doc.moveDown(0.4);
                doc.fontSize(12).font('Helvetica-Bold').text('INFORME DE REGISTROS DE COMBUSTIBLE 3.0', { align: 'center' });
                doc.moveDown(0.4);
                const dias = ['', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado', 'Domingo'];
                const filtrosTexto = [];
                if (placa) filtrosTexto.push(`Placa: ${placa}`); else filtrosTexto.push('Placa: TODAS');
                if (fechaInicio) filtrosTexto.push(`Desde: ${fechaInicio}`);
                if (fechaFin)    filtrosTexto.push(`Hasta: ${fechaFin}`);
                if (diaSemana)   filtrosTexto.push(`Dia: ${dias[parseInt(diaSemana)]}`);
                doc.fontSize(9).font('Helvetica').text(`Filtros: ${filtrosTexto.join(' | ')}`, { align: 'center' });
                doc.moveDown(0.3);
                doc.text(`Generado: ${new Date().toLocaleString()}   |   Total registros: ${results.length}`, { align: 'center' });
                doc.moveDown(0.6);
                if (results.length === 0) { doc.fontSize(12).text('No hay registros con los filtros seleccionados', { align: 'center' }); doc.end(); return; }
                renderPDFTableV3(doc, results, doc.y + 8);
                doc.end();
            } catch (error) {
                console.error('❌ Error generando PDF v3:', error.stack || error);
                try { if (docPDF) docPDF.end(); } catch(e) {}
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el PDF', error: error.message });
            }
        });
    });
});

app.get('/informe-pdf-filtros-v2', (req, res) => {
    const cancelado = abortGuard(req);
    const { placa, fechaInicio, fechaFin, diaSemana } = req.query;
    verificarColumnas((tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params } = buildInformeQuery({ placa, fechaInicio, fechaFin, diaSemana }, tieneColumnas, tieneFactura);
        db.query(query, params, (err, results) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar PDF', error: err.message });
            let docPDF;
            try {
                docPDF = new PDFDocument({ margin: 50, size: 'A4', layout: 'landscape' });
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', 'attachment; filename=informe_combustible_v2.pdf');
                docPDF.on('error', (err) => { console.error('❌ PDF v2 stream error:', err); if (!res.headersSent) res.status(500).end(); });
                docPDF.pipe(res);
                const doc = docPDF;
                doc.fontSize(16).font('Helvetica-Bold').text('SISTEMA DE CONTROL DE COMBUSTIBLE AYCO', { align: 'center' });
                doc.moveDown(0.4);
                doc.fontSize(12).font('Helvetica-Bold').text('INFORME DE REGISTROS DE COMBUSTIBLE 2.0', { align: 'center' });
                doc.moveDown(0.4);
                const dias = ['', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado', 'Domingo'];
                const filtrosTexto = [];
                if (placa) filtrosTexto.push(`Placa: ${placa}`); else filtrosTexto.push('Placa: TODAS');
                if (fechaInicio) filtrosTexto.push(`Desde: ${fechaInicio}`);
                if (fechaFin)    filtrosTexto.push(`Hasta: ${fechaFin}`);
                if (diaSemana)   filtrosTexto.push(`Dia: ${dias[parseInt(diaSemana)]}`);
                doc.fontSize(9).font('Helvetica').text(`Filtros: ${filtrosTexto.join(' | ')}`, { align: 'center' });
                doc.moveDown(0.3);
                doc.text(`Generado: ${new Date().toLocaleString()}   |   Total registros: ${results.length}`, { align: 'center' });
                doc.moveDown(0.6);
                if (results.length === 0) { doc.fontSize(12).text('No hay registros con los filtros seleccionados', { align: 'center' }); doc.end(); return; }
                renderPDFTableV2(doc, results, doc.y + 8);
                doc.end();
            } catch (error) {
                console.error('❌ Error generando PDF v2:', error.stack || error);
                try { if (docPDF) docPDF.end(); } catch(e) {}
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el PDF', error: error.message });
            }
        });
    });
});

app.get('/informe-pdf', (req, res) => {
    const cancelado = abortGuard(req);
    verificarColumnas((tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params } = buildInformeQuery({}, tieneColumnas, tieneFactura);
        db.query(query, params, (err, results) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar PDF', error: err.message });
            try {
                const doc = new PDFDocument({ margin: 50, size: 'A4', layout: 'landscape' });
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', 'attachment; filename=informe_combustible.pdf');
                doc.pipe(res);
                doc.fontSize(16).font('Helvetica-Bold').text('SISTEMA DE CONTROL DE COMBUSTIBLE AYCO', { align: 'center' });
                doc.moveDown(0.4);
                doc.fontSize(12).font('Helvetica-Bold').text('INFORME DE REGISTROS DE COMBUSTIBLE', { align: 'center' });
                doc.moveDown(0.4);
                doc.fontSize(9).font('Helvetica').text(`Generado: ${new Date().toLocaleString()}   |   Total registros: ${results.length}`, { align: 'center' });
                doc.moveDown(0.6);
                if (results.length === 0) { doc.fontSize(12).text('No hay registros para mostrar', { align: 'center' }); doc.end(); return; }
                let y = renderPDFTable(doc, results, doc.y + 8);
                const registrosReales = results.filter(r => r.galones_consumidos && Number(r.galones_consumidos) > 0);
                if (registrosReales.length > 0) {
                    y += 20;
                    const tG = registrosReales.reduce((s, r) => s + Number(r.galones_consumidos), 0).toFixed(2);
                    const tM = registrosReales.reduce((s, r) => s + Number(r.monto), 0).toFixed(2);
                    const tD = registrosReales.reduce((s, r) => s + Number(r.distancia_recorrida), 0);
                    const pR = (registrosReales.reduce((s, r) => s + Number(r.rendimiento), 0) / registrosReales.length).toFixed(2);
                    doc.fontSize(10).font('Helvetica-Bold').text('RESUMEN GENERAL', 50, y, { align: 'center', width: 700 });
                    y += 16;
                    doc.font('Helvetica').fontSize(9);
                    doc.text(`Galones: ${tG}`, 100, y);
                    doc.text(`Distancia: ${tD.toLocaleString()} km`, 300, y);
                    doc.text(`Monto: Q${tM}`, 500, y);
                    y += 13;
                    doc.text(`Promedio Rendimiento: ${pR} km/gal`, 300, y);
                }
                doc.end();
            } catch (error) {
                console.error('❌ Error generando PDF:', error);
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el PDF' });
            }
        });
    });
});

/* =========================================
   EXCEL CON MISMA LOGICA QUE PDF (V1)
   - Galones: sin primer_ingreso del ciclo actual
             + primer_ingreso del ciclo siguiente
========================================= */
async function buildExcelWorkbookPDF(results, sufijo) {
    const workbook     = new ExcelJS.Workbook();
    const worksheet    = workbook.addWorksheet('Registros de Combustible');
    const resumenSheet = workbook.addWorksheet('Resumen por Ciclo');

    const titulo = sufijo
        ? `INFORME DE REGISTROS DE COMBUSTIBLE - ${sufijo}`
        : 'INFORME DE REGISTROS DE COMBUSTIBLE';

    worksheet.mergeCells('A1:T1');
    worksheet.getRow(1).getCell(1).value     = titulo;
    worksheet.getRow(1).getCell(1).font      = { bold: true, size: 14 };
    worksheet.getRow(1).getCell(1).alignment = { horizontal: 'center' };

    worksheet.columns = [
        { header: 'Placa',                key: 'placa',              width: 14 },
        { header: 'Km Inicial',           key: 'km_inicial',         width: 13 },
        { header: 'Km Actual',            key: 'km_actual',          width: 13 },
        { header: 'Distancia (km)',        key: 'distancia',          width: 15 },
        { header: 'Recorrido Est.(km)',    key: 'recorrido_estimado', width: 16 },
        { header: 'Galones',              key: 'galones',            width: 12 },
        { header: 'Tipo Combustible',     key: 'tipo_combustible',   width: 18 },
        { header: 'Rendimiento (km/gal)', key: 'rendimiento',        width: 18 },
        { header: 'N Vale',               key: 'numero_vale',        width: 14 },
        { header: 'N Factura',            key: 'numero_factura',     width: 18 },
        { header: 'Monto (Q)',            key: 'monto',              width: 12 },
        { header: 'Tipo de Ingreso',      key: 'tipo_ingreso',       width: 20 },
        { header: 'Usuario',              key: 'usuario_nombre',     width: 20 },
        { header: 'Piloto',               key: 'piloto',             width: 22 },
        { header: 'Proyecto',             key: 'proyecto',           width: 22 },
        { header: 'Fecha',                key: 'fecha',              width: 20 },
        { header: 'Destino 1',            key: 'destino_1',          width: 22 },
        { header: 'Destino 2',            key: 'destino_2',          width: 22 },
        { header: 'Destino 3',            key: 'destino_3',          width: 22 },
        { header: 'Destino 4',            key: 'destino_4',          width: 22 },
    ];

    worksheet.getRow(2).font = { color: { argb: 'FFFFFFFF' }, bold: true };
    worksheet.getRow(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF222222' } };

    const placasOrden = [];
    const placaData   = {};
    const cicloActualMap = {};

    function cerrarRecorrido(placa) {
        const rec = cicloActualMap[placa];
        if (rec) {
            const filas = rec._filas || [];
            delete rec._filas;
            if (rec.ingresos > 0) {
                placaData[placa].recorridos.push({ resumen: rec, filas });
            }
            cicloActualMap[placa] = null;
        }
    }

    results.forEach(row => {
        const tipoValido = row.tipo_ingreso === 'primer_ingreso' ||
                           row.tipo_ingreso === 'ingreso_intermedio' ||
                           row.tipo_ingreso === 'ultimo_ingreso' ||
                           row.tipo_ingreso === 'ingreso_adicional';
        if (!tipoValido) return;
        const esPrimero = row.tipo_ingreso === 'primer_ingreso';
        const esUltimo  = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
        const placa     = row.placa;
        if (!placaData[placa]) { placasOrden.push(placa); placaData[placa] = { recorridos: [] }; }
        if (esPrimero) {
            if (cicloActualMap[placa]) cerrarRecorrido(placa);
            cicloActualMap[placa] = {
                galones: 0, distancia: 0, monto: 0, ingresos: 0,
                maxId: row.id, recorridoEstimado: row.recorrido_estimado,
                placaConsumo: row.placa_consumo_estimado, _filas: []
            };
        } else if (!cicloActualMap[placa]) {
            cicloActualMap[placa] = {
                galones: 0, distancia: 0, monto: 0, ingresos: 0,
                maxId: row.id, recorridoEstimado: null, placaConsumo: null, _filas: []
            };
        }
        const ciclo = cicloActualMap[placa];
        ciclo.galones   += Number(row.galones_consumidos || 0);
        ciclo.distancia += calcDistRow(row);
        ciclo.monto     += Number(row.monto || 0);
        ciclo.ingresos++;
        ciclo._filas.push(row);
        if (esUltimo) cerrarRecorrido(placa);
    });
    Object.keys(cicloActualMap).forEach(p => { if (cicloActualMap[p]) cerrarRecorrido(p); });

    placasOrden.forEach(placa => {
        const ciclosDesc = [...placaData[placa].recorridos].sort((a,b) => (b.resumen.maxId||0)-(a.resumen.maxId||0));

        ciclosDesc.forEach(({ resumen, filas }, cicloIdx) => {
            const galSinPrimero = filas
                .filter(r => r.tipo_ingreso !== 'primer_ingreso')
                .reduce((s,r) => s + (Number(r.galones_consumidos ?? r.galones ?? 0)||0), 0);
            const cicloPrev = cicloIdx > 0 ? ciclosDesc[cicloIdx-1] : null;
            const galPrimerPrev = cicloPrev
                ? (() => { const fp = cicloPrev.filas.find(r => r.tipo_ingreso === 'primer_ingreso'); return fp ? (Number(fp.galones_consumidos ?? fp.galones ?? 0)||0) : 0; })()
                : 0;
            const galTotal = galSinPrimero + galPrimerPrev;
            const rend = galTotal > 0 ? (resumen.distancia / galTotal).toFixed(2) : '---';
            const numCiclo = ciclosDesc.length - cicloIdx;

            if (cicloIdx > 0) {
                const sep = worksheet.addRow({ placa: `CICLO ${numCiclo}` });
                sep.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0E0E0' } };
                sep.font = { bold: true };
            }

            filas.forEach(row => {
                const esInicio  = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
                const esPrimero = row.tipo_ingreso === 'primer_ingreso';
                const esUlt     = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
                const excelRow  = worksheet.addRow({
                    placa:              row.placa,
                    km_inicial:         row.km_inicial,
                    km_actual:          row.km_actual,
                    distancia:          esInicio ? '---' : calcDistRow(row).toLocaleString(),
                    recorrido_estimado: row.recorrido_estimado != null ? row.recorrido_estimado : '---',
                    galones:            esPrimero ? '---' : (esInicio ? '---' : Number(row.galones_consumidos).toFixed(2)),
                    tipo_combustible:   row.tipo_combustible || 'N/A',
                    rendimiento:        esUlt ? rend : '---',
                    numero_vale:        row.numero_vale    || '---',
                    numero_factura:     row.numero_factura || '---',
                    monto:              esInicio ? '---' : Number(row.monto).toFixed(2),
                    tipo_ingreso:       formatearTipoIngreso(row.tipo_ingreso),
                    usuario_nombre:     row.usuario_nombre || '---',
                    piloto:             row.piloto   || '---',
                    proyecto:           row.proyecto || '---',
                    fecha:              row.fecha_formateada || '---',
                    destino_1:          row.destino_1 || '---',
                    destino_2:          row.destino_2 || '---',
                    destino_3:          row.destino_3 || '---',
                    destino_4:          row.destino_4 || '---',
                });
                if (esPrimero) excelRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7F7F7' } };
            });

            const resRow = worksheet.addRow({
                placa:      `RECORRIDO ${numCiclo} | ${placa}`,
                distancia:  resumen.distancia.toLocaleString() + ' km',
                galones:    galTotal.toFixed(2),
                rendimiento: rend + ' km/gal',
                monto:      'Q' + resumen.monto.toFixed(2),
            });
            resRow.font = { bold: true };
            resRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F5F5' } };

            const est = resumen.recorridoEstimado;
            if (est != null) {
                const diff = resumen.distancia - est;
                const justRow = worksheet.addRow({
                    placa: diff > 0
                        ? `Justificacion: distancia supera estimado por ${diff.toLocaleString()} km`
                        : `Justificacion: dentro del estimado (${resumen.distancia} / ${est} km)`,
                });
                justRow.font = { bold: true, color: { argb: diff > 0 ? 'FFC62828' : 'FF2E7D32' } };
            }
        });
    });

    return workbook;
}


app.get('/informe-excel-filtros', async (req, res) => {
    const cancelado = abortGuard(req);
    const { placa, fechaInicio, fechaFin, diaSemana } = req.query;
    verificarColumnas(async (tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params } = buildInformeQuery({ placa, fechaInicio, fechaFin, diaSemana }, tieneColumnas, tieneFactura);
        try {
            db.query(query, params, async (err, results) => {
                if (cancelado()) return;
                if (err) return res.status(500).json({ mensaje: 'Error al generar Excel' });
                const wb = await buildExcelWorkbookPDF(results, 'CON FILTROS');
                res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                res.setHeader('Content-Disposition', 'attachment; filename=informe_combustible_filtrado.xlsx');
                await wb.xlsx.write(res);
                res.end();
            });
        } catch (error) {
            console.error('❌ Error generando Excel filtrado:', error);
            res.status(500).json({ mensaje: 'Error al generar Excel' });
        }
    });
});

app.get('/informe-excel', async (req, res) => {
    const cancelado = abortGuard(req);
    verificarColumnas(async (tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params } = buildInformeQuery({}, tieneColumnas, tieneFactura);
        try {
            db.query(query, params, async (err, results) => {
                if (cancelado()) return;
                if (err) return res.status(500).json({ mensaje: 'Error al generar Excel' });
                const wb = await buildExcelWorkbookPDF(results, '');
                res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                res.setHeader('Content-Disposition', 'attachment; filename=informe_combustible.xlsx');
                await wb.xlsx.write(res);
                res.end();
            });
        } catch (error) {
            console.error('❌ Error generando Excel:', error);
            res.status(500).json({ mensaje: 'Error al generar Excel' });
        }
    });
});

/* =========================================
   HELPER — QUERY BASE PARA INFORME CONDUCTOR
========================================= */
function buildInformeConductorQuery(filtros, tieneColumnas, tieneFactura) {
    const { piloto, fechaInicio, fechaFin, diaSemana } = filtros || {};

    const extraCols  = tieneColumnas ? 'r.tipo_ingreso,'   : 'NULL AS tipo_ingreso,';
    const facturaCol = tieneFactura  ? 'r.numero_factura,' : 'NULL AS numero_factura,';

    let query = `
        SELECT
            r.id,
            r.piloto_id,
            COALESCE(pi.nombre, NULL)                            AS piloto,
            p.numero                                             AS placa,
            r.km_inicial,
            r.km_actual,
            r.distancia                                          AS distancia_recorrida,
            r.galones                                            AS galones_consumidos,
            COALESCE(tc.descripcion, 'No especificado')          AS tipo_combustible,
            r.rendimiento,
            r.numero_vale,
            ${facturaCol}
            r.monto,
            r.recorrido_estimado,
            ${extraCols}
            COALESCE(u.nombre, '—')   AS usuario_nombre,
            COALESCE(pr.nombre, '—')  AS proyecto,
            COALESCE(d1.nombre, '—')  AS destino_1,
            COALESCE(d2.nombre, '—')  AS destino_2,
            COALESCE(d3.nombre, '—')  AS destino_3,
            COALESCE(d4.nombre, '—')  AS destino_4,
            COALESCE(d5.nombre, '—')  AS destino_5,
            COALESCE(d6.nombre, '—')  AS destino_6,
            r.fecha,
            DAYNAME(r.fecha)                                     AS dia_semana,
            DATE_FORMAT(r.fecha, '%d/%m/%Y')                     AS fecha_formateada
        FROM registros r
        JOIN  placas p                 ON r.placa_id           = p.id
        LEFT JOIN pilotos pi           ON r.piloto_id          = pi.id
        LEFT JOIN proyectos pr         ON r.proyecto_id        = pr.id
        LEFT JOIN proyectos d1         ON r.destino_1_id       = d1.id
        LEFT JOIN proyectos d2         ON r.destino_2_id       = d2.id
        LEFT JOIN proyectos d3         ON r.destino_3_id       = d3.id
        LEFT JOIN proyectos d4         ON r.destino_4_id       = d4.id
        LEFT JOIN proyectos d5         ON r.destino_5_id       = d5.id
        LEFT JOIN proyectos d6         ON r.destino_6_id       = d6.id
        LEFT JOIN tipos_combustible tc ON r.tipo_combustible_id = tc.id
        LEFT JOIN usuarios u           ON r.usuario_id         = u.id
        WHERE r.habilitado = 1
    `;
    const params = [];
    if (fechaInicio) { query += ' AND DATE(r.fecha) >= ?';     params.push(fechaInicio); }
    if (fechaFin)    { query += ' AND DATE(r.fecha) <= ?';     params.push(fechaFin); }
    if (diaSemana)   { query += ' AND DAYOFWEEK(r.fecha) = ?'; params.push(parseInt(diaSemana) + 1); }
    query += ' ORDER BY p.numero, r.fecha ASC, r.id ASC';
    return { query, params, pilotoFiltro: piloto ? parseInt(piloto) : null };
}

/* =========================================
   HELPER — PROPAGACIÓN DEL PILOTO
========================================= */
function propagarPilotoConductor(rows, pilotoFiltroId) {
    const ultimoPilotoPorPlaca = {};
    rows.forEach(row => {
        if (row.piloto && row.piloto !== null) {
            ultimoPilotoPorPlaca[row.placa] = row.piloto;
        } else {
            row.piloto = ultimoPilotoPorPlaca[row.placa] || '—';
        }
        if (!row.piloto) row.piloto = '—';
    });

    let resultado = rows;
    if (pilotoFiltroId) {
        const nombresPiloto = new Set();
        rows.forEach(r => {
            if (r.piloto_id === pilotoFiltroId && r.piloto && r.piloto !== '—') {
                nombresPiloto.add(r.piloto);
            }
        });
        resultado = rows.filter(r => nombresPiloto.has(r.piloto));
    }

    resultado.sort((a, b) => {
        const pa = a.piloto || '—';
        const pb = b.piloto || '—';
        if (pa < pb) return -1;
        if (pa > pb) return 1;
        if (a.placa < b.placa) return -1;
        if (a.placa > b.placa) return 1;
        if (a.fecha < b.fecha) return -1;
        if (a.fecha > b.fecha) return 1;
        return a.id - b.id;
    });

    return resultado;
}

/* =========================================
   HELPER — RENDERIZAR PDF REPORTE CONDUCTOR
   Misma lógica que renderPDFTable — ciclos por placa, agrupados por conductor
========================================= */
function renderPDFTableConductor(doc, results, startY) {
    // Mismas columnas que renderPDFTable: se reemplazan "Usuario"+"Piloto" por "Conductor"
    const colWidths = [70, 36, 33, 33, 38, 38, 36, 44, 36, 36, 38, 40, 44, 44, 48, 72];
    const headers   = [
        'Conductor', 'Placa', 'Km\nInicial', 'Km\nActual', 'Distancia\n(km)', 'Recorrido\nEst.(km)',
        'Galones', 'Tipo\nCombustible', 'Rendim.\nkm/gal', 'N° Vale', 'N° Factura', 'Monto\n(Q)',
        'Tipo\nIngreso', 'Proyecto', 'Fecha', 'Destinos'
    ];
    const tablaAncho      = colWidths.reduce((a, b) => a + b, 0);
    const margenIzquierdo = (doc.page.width - tablaAncho) / 2;
    const FONT_SIZE       = 6.5;
    const LINE_HEIGHT     = FONT_SIZE * 1.25;
    const ROW_PAD         = 4;

    function dibujarEncabezados(yPos) {
        const HDR_H = 28;
        doc.rect(margenIzquierdo, yPos, tablaAncho, HDR_H).fill('#222222');
        doc.font('Helvetica-Bold').fontSize(6.8).fillColor('white');
        let xh = margenIzquierdo;
        headers.forEach((h, i) => {
            doc.save();
            doc.rect(xh, yPos, colWidths[i], HDR_H).clip();
            doc.text(h, xh + 2, yPos + 4, { width: colWidths[i] - 4, align: 'center', lineGap: 1 });
            doc.restore();
            doc.moveTo(xh + colWidths[i], yPos).lineTo(xh + colWidths[i], yPos + HDR_H)
               .strokeColor('#555555').lineWidth(0.4).stroke();
            xh += colWidths[i];
        });
        doc.moveTo(margenIzquierdo, yPos + HDR_H)
           .lineTo(margenIzquierdo + tablaAncho, yPos + HDR_H)
           .strokeColor('black').lineWidth(1).stroke();
        doc.font('Helvetica').fontSize(FONT_SIZE).fillColor('black');
        return yPos + HDR_H + ROW_PAD;
    }

    function calcularAltoFila(rowData) {
        let maxAlto = LINE_HEIGHT + ROW_PAD * 2;
        rowData.forEach((cell, i) => {
            const texto  = String(cell);
            const partes = texto.split('\n');
            const esDestinosCol = (i === 15);
            const numDest   = esDestinosCol ? partes.length : 0;
            const lineGap   = (esDestinosCol && numDest > 3) ? 4 : 1;
            const lineTotal = LINE_HEIGHT + lineGap;
            const charsPorLinea = Math.max(1, Math.floor(colWidths[i] / (FONT_SIZE * 0.52)));
            let lineas = 0;
            partes.forEach(p => { lineas += Math.max(1, Math.ceil((p.length || 1) / charsPorLinea)); });
            const altoCol = lineas * lineTotal + ROW_PAD * 2;
            if (altoCol > maxAlto) maxAlto = altoCol;
        });
        return maxAlto;
    }

    // Mismo bloque de resumen de recorrido que renderPDFTable, con "Conductor" extra
    function dibujarResumenRecorrido(y, numeroRecorrido, placa, rec, conductor) {
        if (!rec || rec.ingresos <= 0) return y;

        // Verificar espacio suficiente para TODO el bloque de resumen antes de empezar a dibujar
        const COMP_ESPERADO = 26; // COMP_H=20 + gap=6 — siempre se muestra
        const ALTO_TOTAL    = 6 + 34 + 16 + 20 + 6 + COMP_ESPERADO; // gap+HDR_H+DAT_H+JUST_H+gap+COMP_H
        if (y + ALTO_TOTAL > doc.page.height - doc.page.margins.bottom - 10) {
            doc.addPage(); y = dibujarEncabezados(50);
        }

        y += 6;
        const galRend = rec.galRendimiento != null ? rec.galRendimiento : rec.galones;
        const rend   = galRend > 0 ? (rec.distancia / galRend).toFixed(2) : '—';
        const recEst = rec.recorridoEstimado != null ? `${rec.recorridoEstimado} km` : '—';

        const HDR_H = 34;
        doc.rect(margenIzquierdo, y, tablaAncho, HDR_H).fill('#f0f0f0');
        doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
           .strokeColor('black').lineWidth(1).stroke();

        doc.save();
        doc.rect(margenIzquierdo, y, 58, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('RECORRIDO', margenIzquierdo + 4, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(16).fillColor('black')
           .text(`${numeroRecorrido}`, margenIzquierdo + 4, y + 11, { lineBreak: false });
        doc.restore();
        doc.moveTo(margenIzquierdo + 58, y + 4).lineTo(margenIzquierdo + 58, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        doc.save();
        doc.rect(margenIzquierdo + 62, y, 110, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('CONDUCTOR', margenIzquierdo + 62, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor('black')
           .text(conductor || '—', margenIzquierdo + 62, y + 14, { lineBreak: false });
        doc.restore();
        doc.moveTo(margenIzquierdo + 172, y + 4).lineTo(margenIzquierdo + 172, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        doc.save();
        doc.rect(margenIzquierdo + 176, y, 80, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('PLACA', margenIzquierdo + 176, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(11).fillColor('black')
           .text(`${placa}`, margenIzquierdo + 176, y + 13, { lineBreak: false });
        doc.restore();
        doc.moveTo(margenIzquierdo + 256, y + 4).lineTo(margenIzquierdo + 256, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        const tipoCamion = rec.placaDescripcion || '—';
        doc.save();
        doc.rect(margenIzquierdo + 260, y, 110, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('TIPO CAMIÓN', margenIzquierdo + 260, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(8).fillColor('black')
           .text(tipoCamion, margenIzquierdo + 260, y + 14, { lineBreak: false });
        doc.restore();
        doc.moveTo(margenIzquierdo + 370, y + 4).lineTo(margenIzquierdo + 370, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        const tonelaje = rec.placaTonelaje != null ? `${rec.placaTonelaje} ton` : '—';
        doc.save();
        doc.rect(margenIzquierdo + 374, y, 80, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('TONELAJE', margenIzquierdo + 374, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor('black')
           .text(tonelaje, margenIzquierdo + 374, y + 14, { lineBreak: false });
        doc.restore();
        doc.moveTo(margenIzquierdo + 454, y + 4).lineTo(margenIzquierdo + 454, y + HDR_H - 4)
           .strokeColor('#aaaaaa').lineWidth(0.5).stroke();

        const consumo = rec.placaConsumo != null ? `${rec.placaConsumo} km/gal` : '—';
        doc.save();
        doc.rect(margenIzquierdo + 458, y, 100, HDR_H).clip();
        doc.font('Helvetica').fontSize(6).fillColor('#666666')
           .text('PARÁMETRO CONSUMO', margenIzquierdo + 458, y + 4, { lineBreak: false });
        doc.font('Helvetica-Bold').fontSize(9).fillColor('black')
           .text(consumo, margenIzquierdo + 458, y + 14, { lineBreak: false });
        doc.restore();

        doc.moveTo(margenIzquierdo, y + HDR_H).lineTo(margenIzquierdo + tablaAncho, y + HDR_H)
           .strokeColor('black').lineWidth(1).stroke();
        y += HDR_H;

        const DAT_H = 16;
        doc.rect(margenIzquierdo, y, tablaAncho, DAT_H).fill('#f5f5f5');
        doc.save();
        doc.rect(margenIzquierdo, y, tablaAncho, DAT_H).clip();
        doc.font('Helvetica-Bold').fontSize(7).fillColor('black');
        const label = `Galones: ${rec.galones.toFixed(2)}   ·   Distancia: ${rec.distancia.toLocaleString()} km   vs   Recorrido Estimado: ${recEst}   ·   Monto: Q${rec.monto.toFixed(2)}   ·   Rendimiento: ${rend} km/gal   ·   Ingresos: ${rec.ingresos}`;
        doc.text(label, margenIzquierdo + 8, y + 4, { width: tablaAncho - 16, align: 'center', lineBreak: false });
        doc.restore();
        doc.moveTo(margenIzquierdo, y + DAT_H).lineTo(margenIzquierdo + tablaAncho, y + DAT_H)
           .strokeColor('black').lineWidth(0.8).stroke();
        y += DAT_H;

        {
            const estBase   = rec.recorridoEstimado != null ? rec.recorridoEstimado : 0;
            const diff      = rec.distancia - estBase;
            const superaEst = diff > 0;
            const JUST_H    = 20;
            const justColor = superaEst ? '#c62828' : '#2e7d32';
            const justBg    = superaEst ? '#fff0f0' : '#e8f5e9';
            const estLabel  = rec.recorridoEstimado != null ? `${rec.recorridoEstimado} km` : 'no definido';
            const justMsg   = superaEst
                ? `Justificacion   La distancia recorrida (${rec.distancia.toLocaleString()} km) supera el recorrido estimado (${estLabel}) por ${diff.toLocaleString()} km.`
                : `Justificacion   La distancia recorrida (${rec.distancia.toLocaleString()} km) esta dentro del recorrido estimado (${estLabel}).`;
            doc.rect(margenIzquierdo, y, tablaAncho, JUST_H).fill(justBg);
            doc.rect(margenIzquierdo, y, 5, JUST_H).fill(justColor);
            doc.save();
            doc.rect(margenIzquierdo, y, tablaAncho, JUST_H).clip();
            doc.font('Helvetica-Bold').fontSize(7.5).fillColor(justColor)
               .text(justMsg, margenIzquierdo + 14, y + 6, { width: tablaAncho - 22, lineBreak: false });
            doc.restore();
            doc.moveTo(margenIzquierdo, y + JUST_H).lineTo(margenIzquierdo + tablaAncho, y + JUST_H)
               .strokeColor(justColor).lineWidth(0.8).stroke();
            doc.strokeColor('black');
            y += JUST_H;
        }
        y += 6;
        {
            const COMP_H = 20;
            if (rec.placaConsumo != null) {
                const rendNum     = parseFloat(rend);
                const consumoNum  = parseFloat(rec.placaConsumo);
                const esEficiente = rendNum >= consumoNum;
                doc.rect(margenIzquierdo, y, tablaAncho, COMP_H).fill(esEficiente ? '#e8f5e9' : '#ffebee');
                doc.rect(margenIzquierdo, y, 5, COMP_H).fill(esEficiente ? '#2e7d32' : '#c62828');
                const colorComp  = esEficiente ? '#2e7d32' : '#c62828';
                const estadoComp = esEficiente ? 'EFICIENTE' : 'POR DEBAJO DEL PARAMETRO';
                const signo      = esEficiente ? '+' : '-';
                const difAbs     = Math.abs(rendNum - consumoNum).toFixed(2);
                const msgComp    = `${estadoComp}   Parametro Consumo: ${consumoNum} km/gal   Rendimiento: ${rendNum} km/gal   Diferencia: ${signo}${difAbs} km/gal`;
                doc.save();
                doc.rect(margenIzquierdo, y, tablaAncho, COMP_H).clip();
                doc.font('Helvetica-Bold').fontSize(7.5).fillColor(colorComp)
                   .text('PARAMETRO CONSUMO vs RENDIMIENTO   ', margenIzquierdo + 14, y + 5,
                         { continued: true, lineBreak: false });
                doc.font('Helvetica').fillColor(colorComp).text(msgComp, { lineBreak: false });
                doc.restore();
                doc.moveTo(margenIzquierdo, y + COMP_H).lineTo(margenIzquierdo + tablaAncho, y + COMP_H)
                   .strokeColor(colorComp).lineWidth(0.8).stroke();
                doc.strokeColor('black');
            } else {
                // Vehículo sin parámetro de consumo configurado — mostrar banda neutral
                doc.rect(margenIzquierdo, y, tablaAncho, COMP_H).fill('#f5f5f5');
                doc.rect(margenIzquierdo, y, 5, COMP_H).fill('#9e9e9e');
                doc.save();
                doc.rect(margenIzquierdo, y, tablaAncho, COMP_H).clip();
                doc.font('Helvetica-Bold').fontSize(7.5).fillColor('black')
                   .text('PARAMETRO CONSUMO vs RENDIMIENTO   ', margenIzquierdo + 14, y + 5,
                         { continued: true, lineBreak: false });
                doc.font('Helvetica').fillColor('black')
                   .text('Sin parámetro de consumo definido para este vehículo', { lineBreak: false });
                doc.restore();
                doc.moveTo(margenIzquierdo, y + COMP_H).lineTo(margenIzquierdo + tablaAncho, y + COMP_H)
                   .strokeColor('#9e9e9e').lineWidth(0.8).stroke();
                doc.strokeColor('black');
            }
            y += COMP_H;
        }
        return y;
    }

    // ── rendCicloMap para todos los registros ──
    const rendCicloMap = calcularRendimientosCiclo(results.map(r => ({
        id: r.id, placa: r.placa, tipo_ingreso: r.tipo_ingreso,
        distancia_recorrida: r.distancia_recorrida, galones_consumidos: r.galones_consumidos,
        km_inicial: r.km_inicial, km_actual: r.km_actual
    })));

    // ── PASADA 1: misma lógica de ciclos que renderPDFTable, por conductor ──
    function construirCiclosPorPlaca(rowsList) {
        const placasOrden    = [];
        const placaData      = {};
        const cicloActualMap = {};

        function cerrarRecorrido(placa) {
            const rec = cicloActualMap[placa];
            if (rec) {
                const filas = rec._filas || [];
                delete rec._filas;
                if (rec.ingresos > 0) placaData[placa].recorridos.push({ resumen: rec, filas });
                cicloActualMap[placa] = null;
            }
        }

        rowsList.forEach(row => {
            const tipoValido = row.tipo_ingreso === 'primer_ingreso' ||
                               row.tipo_ingreso === 'ingreso_intermedio' ||
                               row.tipo_ingreso === 'ultimo_ingreso'    ||
                               row.tipo_ingreso === 'ingreso_adicional';
            if (!tipoValido) return;

            const esUltimo  = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
            const esPrimero = row.tipo_ingreso === 'primer_ingreso';
            const esInicio  = esPrimero && (!row.galones_consumidos || Number(row.galones_consumidos) === 0);
            const placa     = row.placa;

            if (!placaData[placa]) {
                placasOrden.push(placa);
                placaData[placa] = {
                    recorridos: [],
                    totales: { galones: 0, distancia: 0, monto: 0, rendimientoSum: 0, count: 0 }
                };
            }
            if (!esInicio) {
                placaData[placa].totales.galones   += Number(row.galones_consumidos);
                placaData[placa].totales.distancia += calcDistRow(row);
                placaData[placa].totales.monto     += Number(row.monto);
                if (esUltimo && rendCicloMap.has(row.id) && rendCicloMap.get(row.id) != null) {
                    placaData[placa].totales.rendimientoSum += parseFloat(rendCicloMap.get(row.id));
                    placaData[placa].totales.count++;
                }
            }
            if (esPrimero) {
                const recEstPrevio = cicloActualMap[placa] ? cicloActualMap[placa].recorridoEstimado : null;
                if (cicloActualMap[placa]) cerrarRecorrido(placa);
                cicloActualMap[placa] = {
                    galones: 0, distancia: 0, monto: 0, ingresos: 0,
                    fechaInicio: row.fecha_formateada,
                    maxId: row.id, maxFecha: row.fecha ? new Date(row.fecha) : new Date(0),
                    recorridoEstimado: row.recorrido_estimado != null ? row.recorrido_estimado : recEstPrevio,
                    placaDescripcion: row.placa_descripcion || '—',
                    placaTonelaje:    row.placa_tonelaje,
                    placaConsumo:     row.placa_consumo_estimado,
                    _filas: []
                };
            } else if (!cicloActualMap[placa]) {
                cicloActualMap[placa] = {
                    galones: 0, distancia: 0, monto: 0, ingresos: 0,
                    fechaInicio: row.fecha_formateada,
                    maxId: row.id, maxFecha: row.fecha ? new Date(row.fecha) : new Date(0),
                    recorridoEstimado: null,
                    placaDescripcion: row.placa_descripcion || '—',
                    placaTonelaje:    row.placa_tonelaje,
                    placaConsumo:     row.placa_consumo_estimado,
                    _filas: []
                };
            }
            if (row.id > cicloActualMap[placa].maxId) cicloActualMap[placa].maxId = row.id;
            const rowFecha = row.fecha ? new Date(row.fecha) : new Date(0);
            if (rowFecha > cicloActualMap[placa].maxFecha) cicloActualMap[placa].maxFecha = rowFecha;
            if (!esInicio) {
                cicloActualMap[placa].galones += Number(row.galones_consumidos);
                cicloActualMap[placa].monto   += Number(row.monto);
                cicloActualMap[placa].ingresos++;
            }
            if (!esInicio || esUltimo) cicloActualMap[placa].distancia += calcDistRow(row);
            cicloActualMap[placa]._filas.push(row);
            if (esUltimo) cerrarRecorrido(placa);
        });
        Object.keys(cicloActualMap).forEach(p => { if (cicloActualMap[p]) cerrarRecorrido(p); });

        placasOrden.sort((a, b) => {
            const maxA = placaData[a].recorridos.reduce((m, c) => { const f = c.resumen.maxFecha || new Date(0); return f > m ? f : m; }, new Date(0));
            const maxB = placaData[b].recorridos.reduce((m, c) => { const f = c.resumen.maxFecha || new Date(0); return f > m ? f : m; }, new Date(0));
            return maxB - maxA;
        });
        return { placasOrden, placaData };
    }

    // Agrupar resultados por conductor (en orden de aparición)
    const conductoresOrden = [];
    const conductorGroups  = {};
    results.forEach(row => {
        const c = row.piloto || '— Sin Conductor';
        if (!conductorGroups[c]) { conductoresOrden.push(c); conductorGroups[c] = []; }
        conductorGroups[c].push(row);
    });

    // ── PASADA 2: renderizar ──
    let y = startY;

    conductoresOrden.forEach((conductor, idx) => {
        const { placasOrden, placaData } = construirCiclosPorPlaca(conductorGroups[conductor]);

        // Saltar conductores sin ciclos renderizables (evita páginas vacías)
        const tieneData = placasOrden.some(p =>
            (placaData[p].recorridos && placaData[p].recorridos.length > 0) ||
            (placaData[p].totales    && placaData[p].totales.count > 0)
        );
        if (!tieneData) return;

        // Separador / nueva página entre conductores
        // Se necesita espacio para: header azul (20) + encabezados columnas (32) + al menos 1 fila (16)
        const ESPACIO_MIN_CONDUCTOR = 20 + 32 + 16;
        if (idx > 0) {
            if (y + ESPACIO_MIN_CONDUCTOR > doc.page.height - doc.page.margins.bottom - 10) {
                doc.addPage(); y = 50;
            } else {
                y += 8;
                doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
                   .strokeColor('black').lineWidth(1.5).stroke();
                y += 8;
            }
        } else {
            // Primer conductor: verificar que haya espacio mínimo
            if (y + ESPACIO_MIN_CONDUCTOR > doc.page.height - doc.page.margins.bottom - 10) {
                doc.addPage(); y = 50;
            }
        }

        // Cabecera azul del conductor + encabezados columnas (siempre juntos)
        const HDR_C = 20;
        doc.rect(margenIzquierdo, y, tablaAncho, HDR_C).fill('#1565C0');
        doc.font('Helvetica-Bold').fontSize(9).fillColor('white')
           .text(`CONDUCTOR: ${conductor}`, margenIzquierdo + 8, y + 5,
                 { width: tablaAncho - 16, align: 'left', lineBreak: false });
        y += HDR_C;
        doc.font('Helvetica').fillColor('black');
        y = dibujarEncabezados(y);

        placasOrden.forEach(placa => {
            const { recorridos, totales } = placaData[placa];
            const ciclosOrdenados = [...recorridos].sort((a, b) => {
                const fa = (a.resumen && a.resumen.maxId) ? a.resumen.maxId : 0;
                const fb = (b.resumen && b.resumen.maxId) ? b.resumen.maxId : 0;
                return fb - fa;
            });
            let numRecorrido = recorridos.length;

            ciclosOrdenados.forEach(({ resumen, filas }, cicloIdx) => {
                const galSinPrimero = filas
                    .filter(r => r.tipo_ingreso !== 'primer_ingreso')
                    .reduce((s, r) => s + (Number(r.galones_consumidos ?? r.galones ?? 0) || 0), 0);
                const cicloPrevio = cicloIdx > 0 ? ciclosOrdenados[cicloIdx - 1] : null;
                const galPrimerPrevio = cicloPrevio
                    ? (() => { const fp = cicloPrevio.filas.find(r => r.tipo_ingreso === 'primer_ingreso'); return fp ? (Number(fp.galones_consumidos ?? fp.galones ?? 0) || 0) : 0; })()
                    : 0;
                resumen.galRendimiento = galSinPrimero + galPrimerPrevio;
                resumen.galones        = resumen.galRendimiento;

                if (cicloIdx > 0) {
                    if (y + 60 > doc.page.height - doc.page.margins.bottom - 10) {
                        doc.addPage(); y = dibujarEncabezados(50);
                    } else {
                        y += 8;
                        doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
                           .strokeColor('black').lineWidth(1.2).stroke();
                        y += 8;
                        y = dibujarEncabezados(y);
                    }
                }

                filas.forEach(row => {
                    const esInicio     = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
                    const esUltimo     = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
                    const esPrimero    = row.tipo_ingreso === 'primer_ingreso';
                    const esIntermedio = row.tipo_ingreso === 'ingreso_intermedio';

                    let rendCol;
                    if (esUltimo) {
                        const rc = rendCicloMap.get(row.id);
                        rendCol = rc != null ? rc : '—';
                    } else if (esPrimero || esIntermedio) {
                        rendCol = '—';
                    } else {
                        rendCol = esInicio ? '—' : Number(row.rendimiento).toFixed(2);
                    }

                    const tc = row.tipo_combustible || 'N/A';
                    const destinosExtra = [
                        row.destino_1, row.destino_2, row.destino_3,
                        row.destino_4, row.destino_5, row.destino_6
                    ].filter(d => d && d !== '—').join('\n') || '—';

                    const rowData = [
                        row.piloto || '—',
                        row.placa,
                        Number(row.km_inicial).toLocaleString(),
                        Number(row.km_actual).toLocaleString(),
                        esInicio ? '—' : calcDistRow(row).toLocaleString(),
                        row.recorrido_estimado != null ? String(row.recorrido_estimado) + ' km' : '—',
                        esInicio ? '—' : Number(row.galones_consumidos).toFixed(2),
                        tc.length > 11 ? tc.substring(0, 10) + '.' : tc,
                        rendCol,
                        row.numero_vale    || '—',
                        row.numero_factura || '—',
                        esInicio ? '—' : 'Q' + Number(row.monto).toFixed(2),
                        formatearTipoIngreso(row.tipo_ingreso),
                        row.proyecto || '—',
                        row.fecha_formateada || '—',
                        destinosExtra
                    ];

                    const altoFila = calcularAltoFila(rowData);
                    if (y + altoFila > doc.page.height - doc.page.margins.bottom - 10) {
                        doc.addPage(); y = dibujarEncabezados(50);
                    }

                    const bgColor = esPrimero ? '#f7f7f7' : '#ffffff';
                    doc.rect(margenIzquierdo, y, tablaAncho, altoFila).fill(bgColor);
                    let x = margenIzquierdo;
                    rowData.forEach((cell, i) => {
                        const texto = (cell === null || cell === undefined || cell === '') ? '—' : String(cell);
                        doc.save();
                        doc.rect(x, y, colWidths[i], altoFila).clip();
                        doc.font('Helvetica').fontSize(FONT_SIZE).fillColor('black')
                           .text(texto, x + 3, y + ROW_PAD,
                                 { width: colWidths[i] - 6, align: 'center', lineBreak: true, lineGap: 1 });
                        doc.restore();
                        doc.moveTo(x + colWidths[i], y).lineTo(x + colWidths[i], y + altoFila)
                           .strokeColor('#dddddd').lineWidth(0.3).stroke();
                        x += colWidths[i];
                    });
                    doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo, y + altoFila)
                       .strokeColor('#dddddd').lineWidth(0.3).stroke();
                    y += altoFila;
                    doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
                       .strokeColor('#aaaaaa').lineWidth(0.4).stroke();
                });

                if (resumen && resumen.ingresos > 0) {
                    // dibujarResumenRecorrido maneja su propio control de página
                    y = dibujarResumenRecorrido(y, numRecorrido, placa, resumen, conductor);
                }
                numRecorrido--;
            });

            if (totales.count > 0) {
                if (y + 36 > doc.page.height - doc.page.margins.bottom - 10) {
                    doc.addPage(); y = dibujarEncabezados(50);
                }
                y = mostrarTotalesPorPlaca(doc, margenIzquierdo, tablaAncho, y, placa, { [placa]: totales });
            }
        });
    });

    y += 12;
    doc.moveTo(margenIzquierdo, y).lineTo(margenIzquierdo + tablaAncho, y)
       .strokeColor('black').lineWidth(0.8).stroke();
    return y;
}

/* =========================================
   HELPER — EXCEL REPORTE POR CONDUCTOR
   Misma estructura que buildExcelWorkbook con columna "Conductor"
========================================= */
async function buildExcelConductor(results, sufijo) {
    const workbook     = new ExcelJS.Workbook();
    const worksheet    = workbook.addWorksheet('Consumo por Conductor');
    const resumenSheet = workbook.addWorksheet('Resumen por Conductor');

    const titulo = sufijo
        ? `REPORTE DE CONSUMO POR CONDUCTOR - ${sufijo}`
        : 'REPORTE DE CONSUMO POR CONDUCTOR';

    worksheet.mergeCells('A1:W1');
    worksheet.getRow(1).getCell(1).value     = titulo;
    worksheet.getRow(1).getCell(1).font      = { bold: true, size: 14 };
    worksheet.getRow(1).getCell(1).alignment = { horizontal: 'center' };

    worksheet.columns = [
        { header: 'Conductor',            key: 'piloto',              width: 24 },
        { header: 'Placa',                key: 'placa',               width: 14 },
        { header: 'Km Inicial',           key: 'km_inicial',          width: 13 },
        { header: 'Km Actual',            key: 'km_actual',           width: 13 },
        { header: 'Distancia (km)',        key: 'distancia_recorrida', width: 15 },
        { header: 'Recorrido Est.(km)',   key: 'recorrido_estimado',  width: 16 },
        { header: 'Galones',              key: 'galones_consumidos',  width: 12 },
        { header: 'Tipo Combustible',     key: 'tipo_combustible',    width: 18 },
        { header: 'Rendimiento (km/gal)', key: 'rendimiento',         width: 18 },
        { header: 'N Vale',               key: 'numero_vale',         width: 14 },
        { header: 'N Factura',            key: 'numero_factura',      width: 18 },
        { header: 'Monto (Q)',            key: 'monto',               width: 12 },
        { header: 'Tipo de Ingreso',      key: 'tipo_ingreso',        width: 20 },
        { header: 'Proyecto',             key: 'proyecto',            width: 22 },
        { header: 'Fecha',                key: 'fecha',               width: 20 },
        { header: 'Dia',                  key: 'dia_semana',          width: 12 },
        { header: 'Destino 1',            key: 'destino_1',           width: 22 },
        { header: 'Destino 2',            key: 'destino_2',           width: 22 },
        { header: 'Destino 3',            key: 'destino_3',           width: 22 },
        { header: 'Destino 4',            key: 'destino_4',           width: 22 },
        { header: 'Destino 5',            key: 'destino_5',           width: 22 },
        { header: 'Destino 6',            key: 'destino_6',           width: 22 }
    ];

    worksheet.getRow(2).font = { color: { argb: 'FFFFFFFF' }, bold: true };
    worksheet.getRow(2).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1565C0' } };

    const rendCicloMapExcel = calcularRendimientosCiclo(results.map(r => ({
        id: r.id, placa: r.placa, tipo_ingreso: r.tipo_ingreso,
        distancia_recorrida: r.distancia_recorrida, galones_consumidos: r.galones_consumidos,
        km_inicial: r.km_inicial, km_actual: r.km_actual
    })));

    results.forEach(row => {
        const esInicio     = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
        const esUltimo     = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
        const esPrimero    = row.tipo_ingreso === 'primer_ingreso';
        const esIntermedio = row.tipo_ingreso === 'ingreso_intermedio';

        let rendCol;
        if (esUltimo) {
            const rc = rendCicloMapExcel.get(row.id);
            rendCol = rc != null ? parseFloat(rc) : '—';
        } else if (esPrimero || esIntermedio) {
            rendCol = '—';
        } else {
            rendCol = esInicio ? '—' : Number(row.rendimiento).toFixed(2);
        }

        const excelRow = worksheet.addRow({
            piloto:              row.piloto,
            placa:               row.placa,
            km_inicial:          row.km_inicial,
            km_actual:           row.km_actual,
            distancia_recorrida: esInicio ? '—' : calcDistRow(row).toLocaleString(),
            recorrido_estimado:  row.recorrido_estimado != null ? row.recorrido_estimado : '—',
            galones_consumidos:  esInicio ? '—' : Number(row.galones_consumidos).toFixed(2),
            tipo_combustible:    row.tipo_combustible || 'N/A',
            rendimiento:         rendCol,
            numero_vale:         row.numero_vale    || '—',
            numero_factura:      row.numero_factura || '—',
            monto:               esInicio ? '—' : Number(row.monto).toFixed(2),
            tipo_ingreso:        formatearTipoIngreso(row.tipo_ingreso),
            proyecto:            row.proyecto,
            fecha:               row.fecha_formateada || new Date(row.fecha).toLocaleString(),
            dia_semana:          row.dia_semana,
            destino_1:           row.destino_1 || '—',
            destino_2:           row.destino_2 || '—',
            destino_3:           row.destino_3 || '—',
            destino_4:           row.destino_4 || '—',
            destino_5:           row.destino_5 || '—',
            destino_6:           row.destino_6 || '—'
        });
        if (esUltimo && rendCicloMapExcel.has(row.id) && rendCicloMapExcel.get(row.id) != null) {
            excelRow.getCell('rendimiento').font = { bold: true, color: { argb: 'FF1B5E20' } };
            excelRow.getCell('rendimiento').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8E6C9' } };
        }
    });

    resumenSheet.columns = [
        { header: 'Conductor',            key: 'piloto',               width: 24 },
        { header: 'Total Galones',        key: 'total_galones',        width: 15 },
        { header: 'Total Distancia (km)', key: 'total_distancia',      width: 18 },
        { header: 'Total Monto (Q)',      key: 'total_monto',          width: 15 },
        { header: 'Promedio Rendimiento', key: 'promedio_rendimiento', width: 18 },
        { header: 'Cantidad Registros',   key: 'cantidad',             width: 18 }
    ];
    resumenSheet.getRow(1).font = { color: { argb: 'FFFFFFFF' }, bold: true };
    resumenSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1565C0' } };

    const totalesPorConductor = {};
    results.forEach(row => {
        if (!row.galones_consumidos || Number(row.galones_consumidos) === 0) return;
        const c = row.piloto || '— Sin Conductor';
        if (!totalesPorConductor[c]) {
            totalesPorConductor[c] = { galones: 0, distancia: 0, monto: 0, rendimientoSum: 0, count: 0 };
        }
        totalesPorConductor[c].galones        += Number(row.galones_consumidos);
        totalesPorConductor[c].distancia      += calcDistRow(row);
        totalesPorConductor[c].monto          += Number(row.monto);
        totalesPorConductor[c].rendimientoSum += Number(row.rendimiento);
        totalesPorConductor[c].count++;
    });
    Object.keys(totalesPorConductor).sort().forEach(c => {
        const d = totalesPorConductor[c];
        resumenSheet.addRow({
            piloto:               c,
            total_galones:        d.galones.toFixed(2),
            total_distancia:      d.distancia.toLocaleString(),
            total_monto:          d.monto.toFixed(2),
            promedio_rendimiento: (d.rendimientoSum / d.count).toFixed(2),
            cantidad:             d.count
        });
    });

    const registrosReales = results.filter(r => r.galones_consumidos && Number(r.galones_consumidos) > 0);
    if (registrosReales.length > 0) {
        const tG = registrosReales.reduce((s, r) => s + Number(r.galones_consumidos), 0);
        const tM = registrosReales.reduce((s, r) => s + Number(r.monto), 0);
        const tD = registrosReales.reduce((s, r) => s + calcDistRow(r), 0);
        const pR = (registrosReales.reduce((s, r) => s + Number(r.rendimiento), 0) / registrosReales.length).toFixed(2);
        resumenSheet.addRow({});
        const totalRow = resumenSheet.addRow({
            piloto:               'TOTAL GENERAL:',
            total_galones:        tG.toFixed(2),
            total_distancia:      tD.toLocaleString(),
            total_monto:          tM.toFixed(2),
            promedio_rendimiento: pR,
            cantidad:             registrosReales.length
        });
        totalRow.font = { bold: true };
        totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
    }

    return workbook;
}

/* =========================================
   REPORTE POR CONDUCTOR — PDF
========================================= */
app.get('/reporte-conductor-pdf', (req, res) => {
    const cancelado = abortGuard(req);
    const { piloto, fechaInicio, fechaFin, diaSemana } = req.query;
    verificarColumnas((tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params, pilotoFiltro } = buildInformeConductorQuery({ piloto, fechaInicio, fechaFin, diaSemana }, tieneColumnas, tieneFactura);
        db.query(query, params, (err, rawResults) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar PDF', error: err.message });
            try {
                const results = propagarPilotoConductor(rawResults, pilotoFiltro);
                const doc = new PDFDocument({ margin: 50, size: 'A4', layout: 'landscape' });
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', 'attachment; filename=reporte_conductor.pdf');
                doc.pipe(res);
                doc.fontSize(16).font('Helvetica-Bold').text('SISTEMA DE CONTROL DE COMBUSTIBLE AYCO', { align: 'center' });
                doc.moveDown(0.4);
                doc.fontSize(12).font('Helvetica-Bold').text('REPORTE DE CONSUMO POR CONDUCTOR', { align: 'center' });
                doc.moveDown(0.4);
                const dias = ['', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado', 'Domingo'];
                const ft = [];
                if (piloto)      ft.push('Conductor ID: ' + piloto); else ft.push('Conductores: TODOS');
                if (fechaInicio) ft.push('Desde: ' + fechaInicio);
                if (fechaFin)    ft.push('Hasta: ' + fechaFin);
                if (diaSemana)   ft.push('Dia: ' + dias[parseInt(diaSemana)]);
                doc.fontSize(9).font('Helvetica').text('Filtros: ' + ft.join(' | '), { align: 'center' });
                doc.moveDown(0.3);
                doc.text('Generado: ' + new Date().toLocaleString() + '   |   Total registros: ' + results.length, { align: 'center' });
                doc.moveDown(0.6);
                if (results.length === 0) {
                    doc.fontSize(12).text('No hay registros con los filtros seleccionados', { align: 'center' });
                    doc.end();
                    return;
                }
                renderPDFTableConductor(doc, results, doc.y + 8);
                doc.end();
            } catch (e) {
                console.error('❌ Error PDF conductor:', e);
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el PDF' });
            }
        });
    });
});

/* =========================================
   REPORTE POR CONDUCTOR — EXCEL
========================================= */
app.get('/reporte-conductor-excel', async (req, res) => {
    const cancelado = abortGuard(req);
    const { piloto, fechaInicio, fechaFin, diaSemana } = req.query;
    verificarColumnas(async (tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params, pilotoFiltro } = buildInformeConductorQuery({ piloto, fechaInicio, fechaFin, diaSemana }, tieneColumnas, tieneFactura);
        try {
            db.query(query, params, async (err, rawResults) => {
                if (cancelado()) return;
                if (err) return res.status(500).json({ mensaje: 'Error al generar Excel' });
                const results = propagarPilotoConductor(rawResults, pilotoFiltro);
                const wb = await buildExcelConductor(results, piloto ? 'CONDUCTOR ID ' + piloto : 'TODOS');
                res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                res.setHeader('Content-Disposition', 'attachment; filename=reporte_conductor.xlsx');
                await wb.xlsx.write(res);
                res.end();
            });
        } catch (e) {
            console.error('❌ Error Excel conductor:', e);
            res.status(500).json({ mensaje: 'Error al generar Excel' });
        }
    });
});

/* =========================================
   VERIFICAR REGISTROS POR CONDUCTOR
========================================= */
app.get('/verificar-registros-conductor', (req, res) => {
    const { piloto, fechaInicio, fechaFin, diaSemana } = req.query;
    let query = 'SELECT COUNT(*) as total FROM registros r LEFT JOIN pilotos pi ON r.piloto_id = pi.id WHERE r.habilitado = 1';
    const params = [];
    if (piloto)      { query += ' AND pi.id = ?';              params.push(parseInt(piloto)); }
    if (fechaInicio) { query += ' AND DATE(r.fecha) >= ?';     params.push(fechaInicio); }
    if (fechaFin)    { query += ' AND DATE(r.fecha) <= ?';     params.push(fechaFin); }
    if (diaSemana)   { query += ' AND DAYOFWEEK(r.fecha) = ?'; params.push(parseInt(diaSemana) + 1); }
    db.query(query, params, (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ cantidad: result[0].total });
    });
});

/* =========================================
   TEST DB Y TEST PDF
========================================= */
app.get('/test-db', (req, res) => {
    db.query('SELECT 1 + 1 AS resultado', (err, results) => {
        if (err) return res.status(500).json({ mensaje: 'Error conectando a la base', error: err.message });
        res.json({ mensaje: '✅ Conexion exitosa a MySQL', resultado: results[0].resultado });
    });
});

app.get('/test-pdf-simple', (req, res) => {
    const doc = new PDFDocument();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename=test.pdf');
    doc.pipe(res);
    doc.fontSize(25).text('PDF de prueba funcionando correctamente', 100, 100);
    doc.end();
});

/* =========================================
   REPORTE SIMPLIFICADO — PDF
   Columnas: Placa, Km Inicial, Km Actual, Recorrido,
             Tipo de Ingreso, Piloto
   Resumen por recorrido: Galones, Distancia,
             Recorrido Estimado, Rendimiento
========================================= */
app.get('/reporte-gerencia-pdf', (req, res) => {
    const cancelado = abortGuard(req);
    const { placa, fechaInicio, fechaFin } = req.query;

    verificarColumnas((tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params } = buildInformeQuery(
            { placa, fechaInicio, fechaFin },
            tieneColumnas, tieneFactura
        );

        db.query(query, params, (err, results) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar PDF', error: err.message });

            try {
                const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', 'attachment; filename=reporte_gerencia.pdf');
                doc.pipe(res);

                // ── Encabezado ──
                doc.fontSize(15).font('Helvetica-Bold')
                   .text('SISTEMA DE CONTROL DE COMBUSTIBLE AYCO', { align: 'center' });
                doc.moveDown(0.3);
                doc.fontSize(11).text('REPORTE GERENCIA GENERAL', { align: 'center' });
                doc.moveDown(0.3);

                const ft = [];
                if (placa)       ft.push('Placa: ' + placa); else ft.push('Placas: TODAS');
                if (fechaInicio) ft.push('Desde: ' + fechaInicio);
                if (fechaFin)    ft.push('Hasta: ' + fechaFin);
                doc.fontSize(8).font('Helvetica')
                   .text('Filtros: ' + ft.join(' | '), { align: 'center' });
                doc.moveDown(0.2);
                doc.text('Generado: ' + new Date().toLocaleString() +
                         '   |   Total registros: ' + results.length, { align: 'center' });
                doc.moveDown(0.5);

                if (results.length === 0) {
                    doc.fontSize(11).text('No hay registros con los filtros seleccionados.', { align: 'center' });
                    doc.end();
                    return;
                }

                // ── Definición de columnas ──
                const colWidths   = [48, 55, 55, 65, 88, 110, 60];
                const headers     = ['Placa', 'Km de Salida', 'Km Actual', 'Recorrido (km)', 'Tipo de Ingreso', 'Piloto', 'Fecha'];
                const tablaAncho  = colWidths.reduce((a, b) => a + b, 0);
                const marginLeft  = (doc.page.width - tablaAncho) / 2;
                const FS          = 7.5;
                const HDR_H       = 20;
                const ROW_H       = 16;
                const PAD_TOP     = 4;
                const PAGE_BOTTOM = doc.page.height - doc.page.margins.bottom - 20;

                // Dibuja líneas verticales de la tabla para una fila
                function drawVertLines(yTop, h) {
                    doc.strokeColor('black').lineWidth(0.4);
                    let x = marginLeft;
                    doc.moveTo(x, yTop).lineTo(x, yTop + h).stroke();
                    colWidths.forEach(w => {
                        x += w;
                        doc.moveTo(x, yTop).lineTo(x, yTop + h).stroke();
                    });
                }

                function drawHeaders(yPos) {
                    // Fondo negro encabezado
                    doc.rect(marginLeft, yPos, tablaAncho, HDR_H).fill('black');
                    doc.fillColor('white').font('Helvetica-Bold').fontSize(8);
                    let xh = marginLeft;
                    headers.forEach((h, i) => {
                        doc.text(h, xh + 2, yPos + PAD_TOP, { width: colWidths[i] - 4, align: 'center' });
                        xh += colWidths[i];
                    });
                    // Borde inferior encabezado
                    doc.strokeColor('black').lineWidth(0.8)
                       .moveTo(marginLeft, yPos + HDR_H)
                       .lineTo(marginLeft + tablaAncho, yPos + HDR_H).stroke();
                    drawVertLines(yPos, HDR_H);
                    doc.fillColor('black').font('Helvetica').fontSize(FS);
                    return yPos + HDR_H;
                }

                function drawRow(cells, yPos, bold) {
                    // Línea horizontal superior
                    doc.strokeColor('black').lineWidth(0.3)
                       .moveTo(marginLeft, yPos)
                       .lineTo(marginLeft + tablaAncho, yPos).stroke();
                    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(FS).fillColor('black');
                    let x = marginLeft;
                    cells.forEach((cell, i) => {
                        doc.text(String(cell), x + 3, yPos + PAD_TOP, { width: colWidths[i] - 6, align: 'center' });
                        x += colWidths[i];
                    });
                    drawVertLines(yPos, ROW_H);
                    return yPos + ROW_H;
                }

                function drawResumen(y, num, placa, rec) {
                    // Mostrar resumen si hay distancia o galones; no saltar si solo falta uno
                    if (!rec || (rec.galones <= 0 && rec.distancia <= 0)) return y;
                    const rend   = rec.galones > 0 ? (rec.distancia / rec.galones).toFixed(2) : '—';
                    const recEst = rec.recorridoEstimado != null ? `${rec.recorridoEstimado} km` : '—';
                    const RES_H  = 22;

                    // Línea superior
                    doc.strokeColor('black').lineWidth(1)
                       .moveTo(marginLeft, y).lineTo(marginLeft + tablaAncho, y).stroke();
                    // Fondo gris claro
                    doc.rect(marginLeft, y, tablaAncho, RES_H).fill('#EEEEEE');
                    doc.fillColor('black').font('Helvetica-Bold').fontSize(7.5);

                    // Una sola línea centrada con todos los datos
                    const resumen = `Placa: ${placa}   |   Galones: ${rec.galones.toFixed(2)}   |   Distancia: ${rec.distancia.toLocaleString()} km   |   Rec. Estimado: ${recEst}   |   Rendimiento: ${rend} km/gal`;
                    doc.text(resumen, marginLeft + 4, y + 7, { width: tablaAncho - 8, align: 'center' });

                    // Línea inferior + bordes laterales
                    doc.strokeColor('black').lineWidth(1)
                       .moveTo(marginLeft,              y + RES_H)
                       .lineTo(marginLeft + tablaAncho, y + RES_H).stroke();
                    doc.moveTo(marginLeft,              y).lineTo(marginLeft,              y + RES_H).stroke();
                    doc.moveTo(marginLeft + tablaAncho, y).lineTo(marginLeft + tablaAncho, y + RES_H).stroke();
                    doc.fillColor('black').font('Helvetica').fontSize(FS);
                    return y + RES_H;
                }

                // ── Agrupar por placa y ciclos (misma lógica que INFORME DE REGISTROS) ──
                const placasOrden = [];
                const placaData   = {};
                const cicloMap    = {};

                // Usa helper global calcDistRow

                // Solo guardar ciclos con al menos un ingreso real
                // Al cerrar: recalcular distancias usando filas vecinas y construir strings de presentación
                function cerrar(p) {
                    const c = cicloMap[p];
                    if (c) {
                        const rawFilas = c._rawFilas || [];
                        delete c._rawFilas;
                        if (c.ingresos > 0) {
                            // Recalcular distancia total con fallback al siguiente km_inicial
                            c.distancia = 0;
                            rawFilas.forEach((row, i) => {
                                const esPrimero = row.tipo_ingreso === 'primer_ingreso';
                                const esUltimo  = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
                                const sinGalones = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
                                const esInicio  = esPrimero && sinGalones;
                                const dist = calcDistRow(row);
                                if (!esInicio || esUltimo) c.distancia += dist;
                                const distStr = (esInicio && !esUltimo) ? '—' : dist.toLocaleString() + ' km';
                                const kmSalidaStr = esPrimero && row.km_inicial != null ? Number(row.km_inicial).toLocaleString() : '';
                                c._filas = c._filas || [];
                                c._filas.push([
                                    row.placa,
                                    kmSalidaStr,
                                    row.km_actual != null ? Number(row.km_actual).toLocaleString() : '—',
                                    distStr,
                                    formatearTipoIngreso(row.tipo_ingreso),
                                    row.piloto || '—',
                                    row.fecha_formateada || '—'
                                ]);
                            });
                            const filas = c._filas || [];
                            delete c._filas;
                            placaData[p].recorridos.push({ resumen: c, filas });
                        }
                        cicloMap[p] = null;
                    }
                }

                results.forEach(row => {
                    // Ignorar registros sin tipo_ingreso válido (NULL, etc.)
                    const tipoValido = row.tipo_ingreso === 'primer_ingreso' ||
                                       row.tipo_ingreso === 'ingreso_intermedio' ||
                                       row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
                    if (!tipoValido) return;

                    const p         = row.placa;
                    const esPrimero  = row.tipo_ingreso === 'primer_ingreso';
                    const esUltimo   = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
                    const sinGalones = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
                    const esInicio   = esPrimero && sinGalones;

                    if (!placaData[p]) { placasOrden.push(p); placaData[p] = { recorridos: [] }; }

                    if (esPrimero) {
                        // Conservar recorridoEstimado del ciclo anterior si el nuevo no trae uno
                        const recEstPrevio = cicloMap[p] ? cicloMap[p].recorridoEstimado : null;
                        if (cicloMap[p]) cerrar(p);
                        cicloMap[p] = {
                            galones: 0, distancia: 0, ingresos: 0,
                            maxId: row.id,
                            maxFecha: row.fecha ? new Date(row.fecha) : new Date(0),
                            recorridoEstimado: row.recorrido_estimado != null ? row.recorrido_estimado : recEstPrevio,
                            _filas: []
                        };
                    } else if (!cicloMap[p]) {
                        cicloMap[p] = {
                            galones: 0, distancia: 0, ingresos: 0,
                            maxId: row.id,
                            maxFecha: row.fecha ? new Date(row.fecha) : new Date(0),
                            recorridoEstimado: null, _filas: []
                        };
                    }

                    // Actualizar maxId y maxFecha con cada fila
                    if (row.id > cicloMap[p].maxId) cicloMap[p].maxId = row.id;
                    const rowFechaG = row.fecha ? new Date(row.fecha) : new Date(0);
                    if (rowFechaG > cicloMap[p].maxFecha) cicloMap[p].maxFecha = rowFechaG;

                    if (!esInicio) {
                        cicloMap[p].galones += Number(row.galones_consumidos);
                        cicloMap[p].ingresos++;
                    }
                    // Guardar fila cruda — la distancia se calcula al cerrar el ciclo con acceso al siguiente row
                    if (!cicloMap[p]._rawFilas) cicloMap[p]._rawFilas = [];
                    cicloMap[p]._rawFilas.push(row);

                    if (esUltimo) cerrar(p);
                });

                // Cerrar ciclos abiertos al final
                placasOrden.forEach(p => { if (cicloMap[p]) cerrar(p); });

                // Ordenar placas: la que tiene el maxId más alto aparece primero
                placasOrden.sort((a, b) => {
                    const maxA = placaData[a].recorridos.reduce((m, c) => Math.max(m, c.resumen.maxId || 0), 0);
                    const maxB = placaData[b].recorridos.reduce((m, c) => Math.max(m, c.resumen.maxId || 0), 0);
                    return maxB - maxA;
                });

                // ── Renderizar ──
                let y = drawHeaders(doc.y);

                placasOrden.forEach(p => {
                    // Ordenar ciclos de esta placa por maxId ASC para agrupar en pares correctamente
                    const ciclosAsc = [...placaData[p].recorridos].sort((a, b) => (a.resumen.maxId || 0) - (b.resumen.maxId || 0));

                    // ── Agrupar de 2 en 2 ──
                    const grupos = [];
                    for (let i = 0; i < ciclosAsc.length; i += 2) {
                        const a = ciclosAsc[i];
                        const b = ciclosAsc[i + 1];
                        if (b) {
                            grupos.push({
                                filas:   [...a.filas, ...b.filas],
                                resumen: {
                                    galones:           (a.resumen.galones  || 0) + (b.resumen.galones  || 0),
                                    distancia:         (a.resumen.distancia || 0) + (b.resumen.distancia || 0),
                                    recorridoEstimado: (a.resumen.recorridoEstimado || 0) + (b.resumen.recorridoEstimado || 0),
                                    maxId:             Math.max(a.resumen.maxId || 0, b.resumen.maxId || 0),
                                    maxFecha:          a.resumen.maxFecha > b.resumen.maxFecha ? a.resumen.maxFecha : b.resumen.maxFecha,
                                    ingresos:          (a.resumen.ingresos || 0) + (b.resumen.ingresos || 0)
                                }
                            });
                        } else {
                            grupos.push(a);
                        }
                    }

                    // Ordenar grupos DESC para mostrar el más reciente primero
                    const gruposDesc = grupos.sort((a, b) => (b.resumen.maxId || 0) - (a.resumen.maxId || 0));
                    const totalGrupos = gruposDesc.length;

                    // ── Totales generales de la placa ──
                    const totalGalones   = ciclosAsc.reduce((s, c) => s + (c.resumen.galones  || 0), 0);
                    const totalDistancia = ciclosAsc.reduce((s, c) => s + (c.resumen.distancia || 0), 0);

                    let recNum = 0;
                    gruposDesc.forEach(({ resumen, filas }, idx) => {
                        recNum++;
                        const numCiclo = totalGrupos - recNum + 1;
                        const esUltimo = idx === gruposDesc.length - 1;

                        // ── Número de recorrido fuera de la tabla ──
                        if (y + 16 > PAGE_BOTTOM) { doc.addPage(); y = drawHeaders(doc.page.margins.top); }
                        doc.font('Helvetica').fontSize(8).fillColor('black')
                           .text(`Número de recorrido: `, marginLeft, y + 2, { continued: true });
                        doc.font('Helvetica-Bold').fontSize(16)
                           .text(`${numCiclo}`);
                        y += 16;

                        filas.forEach((cells, isLast) => {
                            if (y + ROW_H > PAGE_BOTTOM) {
                                // Cerrar tabla en página actual
                                doc.strokeColor('black').lineWidth(0.8)
                                   .moveTo(marginLeft, y).lineTo(marginLeft + tablaAncho, y).stroke();
                                doc.addPage();
                                y = drawHeaders(doc.page.margins.top);
                            }
                            y = drawRow(cells, y, false);
                        });

                        // Línea inferior de la última fila del recorrido
                        doc.strokeColor('black').lineWidth(0.8)
                           .moveTo(marginLeft, y).lineTo(marginLeft + tablaAncho, y).stroke();

                        // Resumen del recorrido
                        if (y + 22 > PAGE_BOTTOM) { doc.addPage(); y = drawHeaders(doc.page.margins.top); }
                        const yResumen = y;
                        y = drawResumen(y, recNum, p, resumen);

                        // ── Validación: distancia vs recorrido estimado (a la derecha de la tabla) ──
                        if (resumen.recorridoEstimado != null && resumen.distancia > 0) {
                            const diff = resumen.distancia - resumen.recorridoEstimado;
                            if (diff > 5) {
                                const xDerecha = marginLeft + tablaAncho + 8;
                                const anchoNota = doc.page.width - doc.page.margins.right - xDerecha;
                                doc.font('Helvetica-Bold').fontSize(7.5).fillColor('red')
                                   .text(`Justificación:\nDistancia supera el estimado por ${diff.toLocaleString()} km.`,
                                         xDerecha, yResumen - 38, { width: anchoNota > 10 ? anchoNota : 80, align: 'left' });
                                doc.fillColor('black').font('Helvetica').fontSize(FS);
                            }
                        }

                        // ── Sumatoria total al final del último grupo ──
                        if (esUltimo) {
                            if (y + 22 > PAGE_BOTTOM) { doc.addPage(); y = drawHeaders(doc.page.margins.top); }
                            const rendTotal = totalGalones > 0 ? (totalDistancia / totalGalones).toFixed(2) : '—';
                            const TOT_H = 22;
                            doc.strokeColor('#333').lineWidth(1.5)
                               .moveTo(marginLeft, y).lineTo(marginLeft + tablaAncho, y).stroke();
                            doc.rect(marginLeft, y, tablaAncho, TOT_H).fill('#222222');
                            doc.fillColor('white').font('Helvetica-Bold').fontSize(8)
                               .text(`TOTAL PLACA: ${p}   |   Galones totales: ${totalGalones.toFixed(2)}   |   Distancia total: ${totalDistancia.toLocaleString()} km   |   Rendimiento total: ${rendTotal} km/gal`,
                                     marginLeft + 4, y + 7, { width: tablaAncho - 8, align: 'center' });
                            doc.strokeColor('#333').lineWidth(1.5)
                               .moveTo(marginLeft, y + TOT_H).lineTo(marginLeft + tablaAncho, y + TOT_H).stroke();
                            doc.moveTo(marginLeft, y).lineTo(marginLeft, y + TOT_H).stroke();
                            doc.moveTo(marginLeft + tablaAncho, y).lineTo(marginLeft + tablaAncho, y + TOT_H).stroke();
                            doc.fillColor('black').font('Helvetica').fontSize(FS);
                            y += TOT_H;
                        }
                    });

                    // Espacio entre placas
                    y += 8;
                });

                doc.end();
            } catch (e) {
                console.error('❌ Error PDF simple:', e);
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el PDF' });
            }
        });
    });
});

/* =========================================
   REPORTE SIMPLIFICADO — EXCEL
   Hoja 1: Placa, Km Inicial, Km Actual, Recorrido,
           Tipo Ingreso, Piloto
   Hoja 2 (Resumen): Placa, Galones, Distancia,
           Recorrido Estimado, Rendimiento
========================================= */
app.get('/reporte-gerencia-excel', async (req, res) => {
    const cancelado = abortGuard(req);
    const { placa, fechaInicio, fechaFin } = req.query;

    verificarColumnas(async (tieneColumnas, tieneFactura) => {
        if (cancelado()) return;
        const { query, params } = buildInformeQuery(
            { placa, fechaInicio, fechaFin },
            tieneColumnas, tieneFactura
        );

        db.query(query, params, async (err, results) => {
            if (cancelado()) return;
            if (err) return res.status(500).json({ mensaje: 'Error al generar Excel', error: err.message });

            try {
                const workbook  = new ExcelJS.Workbook();
                const wsDetalle = workbook.addWorksheet('Registros');
                const wsResumen = workbook.addWorksheet('Resumen por Recorrido');

                // ── Hoja 1: Detalle ──
                const titulo = 'REPORTE GERENCIA GENERAL' +
                    (placa ? ` - PLACA ${placa}` : '');
                wsDetalle.mergeCells('A1:F1');
                wsDetalle.getRow(1).getCell(1).value     = titulo;
                wsDetalle.getRow(1).getCell(1).font      = { bold: true, size: 14, color: { argb: 'FF1565C0' } };
                wsDetalle.getRow(1).getCell(1).alignment = { horizontal: 'center' };

                wsDetalle.columns = [
                    { header: 'Placa',           key: 'placa',           width: 16 },
                    { header: 'Km de Salida',     key: 'km_inicial',      width: 14 },
                    { header: 'Km Actual',        key: 'km_actual',       width: 14 },
                    { header: 'Recorrido (km)',   key: 'recorrido',       width: 16 },
                    { header: 'Tipo de Ingreso',  key: 'tipo_ingreso',    width: 22 },
                    { header: 'Piloto',           key: 'piloto',          width: 26 },
                    { header: 'Fecha',            key: 'fecha',           width: 16 }
                ];

                // Estilo encabezado
                const hdrRow = wsDetalle.getRow(2);
                hdrRow.font = { color: { argb: 'FFFFFFFF' }, bold: true };
                hdrRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1565C0' } };
                hdrRow.alignment = { horizontal: 'center' };

                const cicloMap2 = {};

                results.forEach((row, idx) => {
                    const p           = row.placa;
                    const esPrimero   = row.tipo_ingreso === 'primer_ingreso';
                    const esIntermedio= row.tipo_ingreso === 'ingreso_intermedio';
                    const esUltimo    = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
                    const sinGalones  = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
                    const esInicio    = esPrimero && sinGalones;

                    if (!cicloMap2[p]) {
                        cicloMap2[p] = { galones: 0, distancia: 0, recorridoEstimado: null, num: 0 };
                    }

                    const distRealEx = calcDistRow(row);

                    if (esPrimero) {
                        cicloMap2[p] = { galones: 0, distancia: 0,
                            recorridoEstimado: row.recorrido_estimado != null ? row.recorrido_estimado : null, num: cicloMap2[p].num };
                        if (!esInicio) {
                            cicloMap2[p].galones   += Number(row.galones_consumidos);
                            cicloMap2[p].distancia += distRealEx;
                        }
                    } else if (esIntermedio && !esInicio) {
                        cicloMap2[p].galones   += Number(row.galones_consumidos);
                        cicloMap2[p].distancia += distRealEx;
                    } else if (esUltimo) {
                        if (!esInicio) cicloMap2[p].galones += Number(row.galones_consumidos);
                        cicloMap2[p].distancia += distRealEx;
                    }

                    const distVal = (esInicio && !esUltimo) ? null : distRealEx;

                    // Km de Salida solo en primer_ingreso
                    const kmSalidaExcel = esPrimero && row.km_inicial != null ? Number(row.km_inicial) : null;
                    const exRow = wsDetalle.addRow({
                        placa:        row.placa,
                        km_inicial:   kmSalidaExcel,
                        km_actual:    row.km_actual  != null ? Number(row.km_actual)  : null,
                        recorrido:    distVal,
                        tipo_ingreso: formatearTipoIngreso(row.tipo_ingreso),
                        piloto:       row.piloto || '—',
                        fecha:        row.fecha_formateada || '—'
                    });
                    exRow.alignment = { horizontal: 'center', vertical: 'middle' };

                    // Colorear según tipo de ingreso
                    if (esPrimero) {
                        exRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBBDEFB' } };
                    } else if (esIntermedio) {
                        exRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE0B2' } };
                    } else if (esUltimo) {
                        exRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8E6C9' } };
                        exRow.font = { bold: true };
                    }
                });

                // ── Hoja 2: Resumen por recorrido ──
                wsResumen.mergeCells('A1:E1');
                wsResumen.getRow(1).getCell(1).value     = 'RESUMEN POR RECORRIDO';
                wsResumen.getRow(1).getCell(1).font      = { bold: true, size: 13, color: { argb: 'FF1565C0' } };
                wsResumen.getRow(1).getCell(1).alignment = { horizontal: 'center' };

                wsResumen.columns = [
                    { header: 'Placa',                key: 'placa',                 width: 16 },
                    { header: 'Galones Consumidos',   key: 'galones',               width: 20 },
                    { header: 'Distancia (km)',        key: 'distancia',             width: 18 },
                    { header: 'Recorrido Estimado (km)', key: 'recorrido_estimado',  width: 22 },
                    { header: 'Rendimiento (km/gal)', key: 'rendimiento',           width: 22 }
                ];

                const resHdr = wsResumen.getRow(2);
                resHdr.font      = { color: { argb: 'FFFFFFFF' }, bold: true };
                resHdr.fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1565C0' } };
                resHdr.alignment = { horizontal: 'center' };

                // Reconstruir resúmenes por ciclo/placa
                const resumenCiclos = {};
                const cicloActivo   = {};

                results.forEach(row => {
                    const p           = row.placa;
                    const esPrimero   = row.tipo_ingreso === 'primer_ingreso';
                    const esIntermedio= row.tipo_ingreso === 'ingreso_intermedio';
                    const esUltimo    = row.tipo_ingreso === 'ultimo_ingreso' || row.tipo_ingreso === 'ingreso_adicional';
                    const sinGalones  = !row.galones_consumidos || Number(row.galones_consumidos) === 0;
                    const esInicio    = esPrimero && sinGalones;

                    if (!resumenCiclos[p]) resumenCiclos[p] = [];

                    if (esPrimero) {
                        if (cicloActivo[p] && cicloActivo[p].galones > 0) {
                            resumenCiclos[p].push({ ...cicloActivo[p] });
                        }
                        cicloActivo[p] = { placa: p, galones: 0, distancia: 0,
                                           recorridoEstimado: row.recorrido_estimado != null ? row.recorrido_estimado : null };
                    } else if (!cicloActivo[p]) {
                        cicloActivo[p] = { placa: p, galones: 0, distancia: 0, recorridoEstimado: null };
                    }

                    if (!esInicio) {
                        cicloActivo[p].galones += Number(row.galones_consumidos);
                    }
                    if (!esInicio || esUltimo) {
                        cicloActivo[p].distancia += calcDistRow(row);
                    }

                    if (esUltimo) {
                        resumenCiclos[p].push({ ...cicloActivo[p] });
                        cicloActivo[p] = null;
                    }
                });

                // Cerrar abiertos
                Object.keys(cicloActivo).forEach(p => {
                    if (cicloActivo[p] && cicloActivo[p].galones > 0) {
                        resumenCiclos[p].push({ ...cicloActivo[p] });
                    }
                });

                let numResumen = 0;
                Object.keys(resumenCiclos).sort().forEach(p => {
                    resumenCiclos[p].forEach((rec, i) => {
                        const rend = rec.galones > 0 ? (rec.distancia / rec.galones).toFixed(2) : '—';
                        const rRow = wsResumen.addRow({
                            placa:                rec.placa + (resumenCiclos[p].length > 1 ? ` (Rec. ${i + 1})` : ''),
                            galones:              rec.galones.toFixed(2),
                            distancia:            rec.distancia,
                            recorrido_estimado:   rec.recorridoEstimado != null ? rec.recorridoEstimado : '—',
                            rendimiento:          rend
                        });
                        rRow.alignment = { horizontal: 'center', vertical: 'middle' };
                        if (numResumen % 2 === 0) {
                            rRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F5F5' } };
                        }
                        numResumen++;
                    });
                });

                // Fila total general
                const todasPlacas = Object.values(resumenCiclos).flat();
                if (todasPlacas.length > 0) {
                    const tG = todasPlacas.reduce((s, r) => s + r.galones,   0);
                    const tD = todasPlacas.reduce((s, r) => s + r.distancia, 0);
                    const pR = tG > 0 ? (tD / tG).toFixed(2) : '—';
                    wsResumen.addRow({});
                    const tRow = wsResumen.addRow({
                        placa:             'TOTAL GENERAL',
                        galones:           tG.toFixed(2),
                        distancia:         tD,
                        recorrido_estimado:'—',
                        rendimiento:       pR
                    });
                    tRow.font      = { bold: true };
                    tRow.fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBBDEFB' } };
                    tRow.alignment = { horizontal: 'center' };
                }

                res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                res.setHeader('Content-Disposition', 'attachment; filename=reporte_gerencia.xlsx');
                await workbook.xlsx.write(res);
                res.end();

            } catch (e) {
                console.error('❌ Error Excel simple:', e);
                if (!res.headersSent) res.status(500).json({ mensaje: 'Error al generar el Excel' });
            }
        });
    });
});

/* =========================================
   VERIFICAR REGISTROS — REPORTE SIMPLE
========================================= */
app.get('/verificar-registros-gerencia', (req, res) => {
    const { placa, fechaInicio, fechaFin } = req.query;
    let query  = `SELECT COUNT(*) AS total FROM registros r JOIN placas p ON r.placa_id = p.id WHERE r.habilitado = 1`;
    const params = [];
    if (placa)       { query += ' AND p.numero = ?';        params.push(placa); }
    if (fechaInicio) { query += ' AND DATE(r.fecha) >= ?';  params.push(fechaInicio); }
    if (fechaFin)    { query += ' AND DATE(r.fecha) <= ?';  params.push(fechaFin); }
    db.query(query, params, (err, result) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ cantidad: Number(result[0].total) });
    });
});

app.listen(3000, () => {
    console.log('✅ Servidor corriendo en http://localhost:3000');
});