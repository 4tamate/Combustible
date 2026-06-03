// ===============================
// CONFIGURACIÓN
// ===============================
const API_URL = 'http://localhost:3000';

let editingId = null;

// ===============================
// TOGGLE KM / MILLAS
// 1 km = 0.62 millas  →  1 milla = 1 / 0.62 ≈ 1.6129 km
// ===============================
const KM_A_MILLAS = 0.621371;   // factor: km → millas
let _unidadKm = true; // true = km  |  false = millas

/** Convierte un valor en km a la unidad actual para mostrar en el campo */
function _kmADisplay(km) {
    if (km == null || km === '' || isNaN(km)) return '';
    const num = parseFloat(km);
    return _unidadKm ? Math.round(num) : parseFloat((num * KM_A_MILLAS).toFixed(2));
}

/** Lee un campo y devuelve el valor SIEMPRE en km (para enviar al servidor) */
function _getKmEnKm(fieldId) {
    const el = document.getElementById(fieldId);
    if (!el || el.value === '') return '';
    const val = parseFloat(el.value);
    if (isNaN(val)) return '';
    // Si estamos en millas, convertir millas → km dividiendo por KM_A_MILLAS
    return _unidadKm ? val : Math.round(val / KM_A_MILLAS);
}

/** Asigna un valor km a un campo respetando la unidad activa */
function _setKmField(fieldId, kmValue) {
    const el = document.getElementById(fieldId);
    if (!el) return;
    if (kmValue == null || kmValue === '') { el.value = ''; return; }
    el.value = _kmADisplay(kmValue);
}

/** Actualiza la UI del toggle (colores, badges, placeholders) */
function _actualizarToggleUI() {
    const lblKm     = document.getElementById('lbl-km');
    const lblMillas = document.getElementById('lbl-millas');
    const badge1    = document.getElementById('kmBadge1');
    const badge2    = document.getElementById('kmBadge2');

    if (lblKm)     { lblKm.classList.toggle('activo', _unidadKm); }
    if (lblMillas) { lblMillas.classList.toggle('activo', !_unidadKm); }

    [badge1, badge2].forEach(b => {
        if (!b) return;
        b.textContent = _unidadKm ? 'km' : 'mi';
        b.classList.toggle('millas', !_unidadKm);
    });

    const kma = document.getElementById('kmActual');
    if (kma)  kma.placeholder = _unidadKm ? 'Ej. 120450' : 'Ej. 74840';
    const kmi = document.getElementById('kmInicial');
    if (kmi)  kmi.placeholder = _unidadKm ? 'Ej. 120000' : 'Ej. 74565';
}

/**
 * Función principal del toggle.
 * isKm: true = modo KM (checkbox checked/derecha),  false = modo Millas (izquierda).
 */
function toggleKmUnidad(isKm) {
    if (_unidadKm === isKm) return; // sin cambio
    _unidadKm = isKm;

    // Recalcular los valores actuales en los campos
    ['kmInicial', 'kmActual'].forEach(id => {
        const el = document.getElementById(id);
        if (!el || el.value === '') return;
        const val = parseFloat(el.value);
        if (isNaN(val)) return;
        if (_unidadKm) {
            // millas → km: dividir por KM_A_MILLAS
            el.value = Math.round(val / KM_A_MILLAS);
        } else {
            // km → millas: multiplicar por KM_A_MILLAS
            el.value = parseFloat((val * KM_A_MILLAS).toFixed(2));
        }
    });

    _actualizarToggleUI();
}

/** Resetea el toggle a KM (llamar desde reiniciar/limpiar formulario) */
function _resetToggleKm() {
    _unidadKm = true;
    const chk = document.getElementById('kmToggleCheck');
    if (chk) chk.checked = true;
    _actualizarToggleUI();
}

// ===============================
// TOGGLE KM / MILLAS — MODAL EDITAR
// Funciones independientes para no interferir con el formulario principal
// ===============================
let _unidadKmEdit = true; // true = km  |  false = millas

function _kmADisplayEdit(km) {
    if (km == null || km === '' || isNaN(km)) return '';
    const num = parseFloat(km);
    return _unidadKmEdit ? Math.round(num) : parseFloat((num * KM_A_MILLAS).toFixed(2));
}

function _getKmEnKmEdit(fieldId) {
    const el = document.getElementById(fieldId);
    if (!el || el.value === '') return '';
    const val = parseFloat(el.value);
    if (isNaN(val)) return '';
    return _unidadKmEdit ? val : Math.round(val / KM_A_MILLAS);
}

function _actualizarToggleKmEditUI() {
    const lblKm     = document.getElementById('lbl-me-km');
    const lblMillas = document.getElementById('lbl-me-millas');
    const badge     = document.getElementById('meKmBadge');
    if (lblKm)     lblKm.classList.toggle('activo', _unidadKmEdit);
    if (lblMillas) lblMillas.classList.toggle('activo', !_unidadKmEdit);
    if (badge) {
        badge.textContent = _unidadKmEdit ? 'km' : 'mi';
        badge.classList.toggle('millas', !_unidadKmEdit);
    }
    const f = document.getElementById('meKmActual');
    if (f) f.placeholder = _unidadKmEdit ? 'Ej. 121450' : 'Ej. 75414';
}

function toggleKmUnidadEdit(isKm) {
    if (_unidadKmEdit === isKm) return;
    _unidadKmEdit = isKm;
    const el = document.getElementById('meKmActual');
    if (el && el.value !== '') {
        const val = parseFloat(el.value);
        if (!isNaN(val)) {
            el.value = _unidadKmEdit
                ? Math.round(val / KM_A_MILLAS)
                : parseFloat((val * KM_A_MILLAS).toFixed(2));
        }
    }
    _actualizarToggleKmEditUI();
}

function _resetToggleKmEdit() {
    _unidadKmEdit = true;
    const chk = document.getElementById('meKmToggleCheck');
    if (chk) chk.checked = true;
    _actualizarToggleKmEditUI();
}

// ===============================
// PROTECCIÓN DE SESIÓN
// ===============================
(function() {
    if (sessionStorage.getItem("logueado") !== "true") {
        window.location.href = "login.html";
        return;
    }
    const nombreEl = document.getElementById("nombreUsuario");
    if (nombreEl) nombreEl.textContent = sessionStorage.getItem("nombreUsuario") || "Usuario";
    const rolEl = document.getElementById("rolUsuario");
    if (rolEl) rolEl.textContent = sessionStorage.getItem("rolUsuario") || "";

    const uid = sessionStorage.getItem("usuarioId");
    console.log("🔐 Sesión activa | usuarioId:", uid, "| nombre:", sessionStorage.getItem("nombreUsuario"));
    if (!uid) {
        console.warn("⚠️  usuarioId NO encontrado en sessionStorage.");
    }
})();

// ===============================
// CERRAR SESIÓN
// ===============================
function cerrarSesion() {
    if (confirm("¿Está seguro que desea cerrar sesión?")) {
        sessionStorage.clear();
        window.location.href = "login.html";
    }
}

// ===============================
// TIPO DE INGRESO
// ===============================
function seleccionarTipoIngreso(fila, valor) {
    // Si la fila está bloqueada, no permitir selección
    if (fila.classList.contains('tipo-bloqueado')) return;

    document.querySelectorAll('.tipo-ingreso-tabla tbody tr').forEach(tr => tr.classList.remove('seleccionado'));
    fila.classList.add('seleccionado');
    const radio = fila.querySelector('input[type="radio"]');
    if (radio) radio.checked = true;
    aplicarLogicaCamposPorTipoIngreso(valor);

    if (valor !== 'primer_ingreso') ocultarAvisoTipoIngreso();
}

// ── Verificar si ya hay un primer ingreso abierto para la placa ──
// Se llama cuando se selecciona una placa
function verificarPrimerIngresoAbierto(placaVal) {
    if (!placaVal) {
        desbloquearFilaPrimerIngreso();
        ocultarAvisoTipoIngreso();
        return;
    }

    fetch(`${API_URL}/registros`)
        .then(res => res.json())
        .then(data => {
            const registrosPlaca = data
                .filter(r => r.placa === placaVal)
                .sort((a, b) => b.id - a.id);

            // Ignorar registros NULL, buscar si el último ciclo válido tiene primer_ingreso sin ultimo_ingreso
            let tienePrimeroAbierto = false;
            for (const r of registrosPlaca) {
                if (r.tipo_ingreso === 'ultimo_ingreso') { tienePrimeroAbierto = false; break; }
                if (r.tipo_ingreso === 'primer_ingreso') { tienePrimeroAbierto = true; break; }
                // tipo_ingreso === null o ingreso_intermedio → continuar buscando
            }

            if (tienePrimeroAbierto) {
                bloquearFilaPrimerIngreso(placaVal);
            } else {
                desbloquearFilaPrimerIngreso();
                ocultarAvisoTipoIngreso();
            }
        })
        .catch(() => {});
}

function bloquearFilaPrimerIngreso(placaVal) {
    const fila = document.getElementById('fila-primer_ingreso');
    if (!fila) return;

    fila.classList.add('tipo-bloqueado');
    fila.style.opacity        = '0.45';
    fila.style.cursor         = 'not-allowed';
    fila.style.background     = '#fef2f2';
    fila.title                = 'Ya existe un Primer Ingreso abierto para esta placa';

    const radio = fila.querySelector('input[type="radio"]');
    if (radio) radio.disabled = true;

    // Si estaba seleccionado, deseleccionarlo
    if (radio && radio.checked) {
        radio.checked = false;
        fila.classList.remove('seleccionado');
        aplicarLogicaCamposPorTipoIngreso(null);
    }

    mostrarAvisoTipoIngreso(
        `🔒 La opción <strong>Primer Ingreso</strong> está bloqueada para la placa <strong>${placaVal}</strong> porque ya tiene un ciclo abierto. ` +
        `Debe registrar un <strong>Último Ingreso</strong> antes de iniciar un nuevo ciclo.`
    );
}

function desbloquearFilaPrimerIngreso() {
    const fila = document.getElementById('fila-primer_ingreso');
    if (!fila) return;

    fila.classList.remove('tipo-bloqueado');
    fila.style.opacity    = '';
    fila.style.cursor     = '';
    fila.style.background = '';
    fila.title            = '';

    const radio = fila.querySelector('input[type="radio"]');
    if (radio) radio.disabled = false;
}

function mostrarAvisoTipoIngreso(msg) {
    let aviso = document.getElementById('avisoTipoIngreso');
    if (!aviso) {
        aviso = document.createElement('div');
        aviso.id = 'avisoTipoIngreso';
        aviso.style.cssText = `
            margin: 10px 0 4px 0; padding: 12px 16px;
            border-radius: 8px; font-size: 0.86rem; font-weight: 500;
            display: flex; align-items: flex-start; gap: 10px;
            border-left: 4px solid #ef4444;
            background: #fef2f2; color: #991b1b;
            box-shadow: 0 1px 4px rgba(0,0,0,0.07);
        `;
        const tabla = document.querySelector('.tipo-ingreso-tabla');
        if (tabla) tabla.insertAdjacentElement('afterend', aviso);
    }
    aviso.innerHTML = `<span style="font-size:1.1rem;flex-shrink:0;">🔒</span><span>${msg}</span>`;
    aviso.style.display = 'flex';
}

function ocultarAvisoTipoIngreso() {
    const aviso = document.getElementById('avisoTipoIngreso');
    if (aviso) aviso.style.display = 'none';
}

function getTipoIngreso() {
    const radios = document.querySelectorAll('input[name="tipoIngreso"]');
    for (const r of radios) {
        if (r.checked) return r.value;
    }
    return null;
}

function limpiarTipoIngreso() {
    document.querySelectorAll('input[name="tipoIngreso"]').forEach(r => r.checked = false);
    document.querySelectorAll('.tipo-ingreso-tabla tbody tr').forEach(tr => tr.classList.remove('seleccionado'));
    aplicarLogicaCamposPorTipoIngreso(null);
    ocultarAvisoTipoIngreso();
    desbloquearPiloto();
    desbloquearFormulario();
}

// ===============================
// BLOQUEAR / DESBLOQUEAR PILOTO
// Solo lectura en ingreso_intermedio y ultimo_ingreso
// ===============================
function bloquearPiloto(nombrePiloto) {
    const input    = document.getElementById('ss-input-piloto');
    const wrap     = document.getElementById('ss-piloto');
    const dropdown = document.getElementById('ss-dropdown-piloto');

    if (!input) return;

    input.readOnly              = true;
    input.style.backgroundColor = '#f0f0f0';
    input.style.opacity         = '1';
    input.style.cursor          = 'not-allowed';
    input.style.color           = '#333';
    if (nombrePiloto) input.value = nombrePiloto;

    if (wrap)     wrap.style.pointerEvents = 'none';
    if (dropdown) dropdown.classList.remove('ss-open');

    let badge = document.getElementById('piloto-readonly-badge');
    if (!badge) {
        badge = document.createElement('span');
        badge.id = 'piloto-readonly-badge';
        badge.style.cssText = `
            display:inline-block;
            margin-left:8px;
            font-size:11px;
            background:#fff8e1;
            border:1px solid #f9a825;
            color:#e65100;
            border-radius:4px;
            padding:1px 7px;
            font-weight:600;
            vertical-align:middle;
        `;
        badge.textContent = '🔒 Cargado del 1° ingreso';
        if (input.parentElement) input.parentElement.appendChild(badge);
    }
    badge.style.display = 'inline-block';
}

function desbloquearPiloto() {
    const input = document.getElementById('ss-input-piloto');
    const wrap  = document.getElementById('ss-piloto');

    if (input) {
        input.readOnly              = false;
        input.style.backgroundColor = '';
        input.style.cursor          = '';
        input.style.color           = '';
        input.style.opacity         = '1';
    }
    if (wrap) wrap.style.pointerEvents = '';

    const badge = document.getElementById('piloto-readonly-badge');
    if (badge) badge.style.display = 'none';
}

// ===============================
// BLOQUEAR FORMULARIO COMPLETO
// Cuando no hay primer_ingreso para la placa
// ===============================
function bloquearFormularioPorFaltaPrimerIngreso(placa) {
    const camposIds = ["kmActual", "galones", "tipoCombustible", "montoQuetzales",
                       "numeroVale", "numeroFactura", "recorridoEstimado"];
    camposIds.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.disabled              = true;
            el.style.backgroundColor = '#f5f5f5';
            el.style.opacity         = '0.5';
        }
    });
    ['piloto','proyecto','destino2','destino3','destino4','destino5','destino6'].forEach(id => {
        deshabilitarSearchableSelect(id);
    });
    document.querySelectorAll('input[name="tipoIngreso"]').forEach(r => r.disabled = true);

    let bloqueo = document.getElementById("bloqueoSinPrimerIngreso");
    if (!bloqueo) {
        bloqueo = document.createElement('div');
        bloqueo.id = 'bloqueoSinPrimerIngreso';
        const tablaTipoIngreso = document.querySelector('.tipo-ingreso-tabla');
        if (tablaTipoIngreso) tablaTipoIngreso.insertAdjacentElement('beforebegin', bloqueo);
    }
    bloqueo.style.display = 'block';
    bloqueo.innerHTML = `
        <div style="
            background:#fff3f3;
            border:1.5px solid #ef5350;
            border-left:6px solid #c62828;
            border-radius:10px;
            padding:14px 18px;
            margin:10px 0 14px 0;
            font-size:13px;
        ">
            <div style="font-weight:700;color:#c62828;font-size:14px;margin-bottom:6px;">
                🚫 No se puede continuar
            </div>
            <div style="color:#555;line-height:1.6;">
                No existe un <strong>Primer Ingreso</strong> registrado para la placa <strong>${placa}</strong>.<br>
                Debes crear primero un registro de tipo <em>Primer Ingreso</em> antes de usar
                <em>Ingreso Intermedio</em> o <em>Último Ingreso</em>.
            </div>
        </div>
    `;
}

function desbloquearFormulario() {
    document.querySelectorAll('input[name="tipoIngreso"]').forEach(r => r.disabled = false);
    const bloqueo = document.getElementById("bloqueoSinPrimerIngreso");
    if (bloqueo) bloqueo.style.display = 'none';
}

// ===============================
// LÓGICA DE CAMPOS POR TIPO DE INGRESO
// ===============================
function aplicarLogicaCamposPorTipoIngreso(tipo) {
    const campoVale    = document.getElementById("numeroVale");
    const campoFactura = document.getElementById("numeroFactura");
    const grupoVale    = document.getElementById("grupoVale");
    const grupoFactura = document.getElementById("grupoFactura");

    if (!campoVale || !campoFactura) return;

    if (tipo === 'primer_ingreso') {
        campoVale.disabled              = false;
        campoVale.readOnly              = false;
        campoVale.style.backgroundColor = '';
        campoVale.style.opacity         = '1';
        if (grupoVale) grupoVale.style.opacity = '1';

        campoFactura.disabled              = true;
        campoFactura.value                 = '';
        campoFactura.style.backgroundColor = '#f0f0f0';
        campoFactura.style.opacity         = '0.5';
        if (grupoFactura) grupoFactura.style.opacity = '0.5';

        desbloquearDestinos();

        const campoKmActualP = document.getElementById("kmActual");
        if (campoKmActualP) {
            // Bloqueado en primer ingreso: muestra el valor pero no se puede editar
            campoKmActualP.readOnly              = true;
            campoKmActualP.disabled              = false;
            campoKmActualP.style.backgroundColor = '#061928';
            campoKmActualP.style.opacity         = '1';
            campoKmActualP.style.cursor          = 'not-allowed';
            // Cargar el último km si hay placa seleccionada y el campo está vacío
            const placaVal = document.getElementById("placa")?.value;
            if (placaVal) {
                fetch(`${API_URL}/ultimo-km/${placaVal}`)
                    .then(r => r.json())
                    .then(data => {
                        campoKmActualP.value = data.km > 0 ? data.km : '';
                    })
                    .catch(() => {});
            }
        }
        const campoGalonesP = document.getElementById("galones");
        if (campoGalonesP) {
            campoGalonesP.value              = '';
            campoGalonesP.disabled           = false;
            campoGalonesP.style.backgroundColor = '';
            campoGalonesP.style.opacity      = '1';
        }
        const campoTipoC = document.getElementById("tipoCombustible");
        if (campoTipoC) {
            campoTipoC.disabled              = false;
            campoTipoC.style.backgroundColor = '';
            campoTipoC.style.opacity         = '1';
        }

        const campoRecorrido = document.getElementById("recorridoEstimado");
        if (campoRecorrido) {
            campoRecorrido.disabled              = false;
            campoRecorrido.style.backgroundColor = '';
            campoRecorrido.style.opacity         = '1';
            const grupoRecorrido = campoRecorrido.closest('.form-group');
            if (grupoRecorrido) grupoRecorrido.style.opacity = '1';
        }

        desbloquearPiloto();
        desbloquearFormulario();

    } else if (tipo === 'ingreso_intermedio' || tipo === 'ultimo_ingreso') {
        campoFactura.disabled              = false;
        campoFactura.style.backgroundColor = '';
        campoFactura.style.opacity         = '1';
        if (grupoFactura) grupoFactura.style.opacity = '1';

        campoVale.disabled              = true;
        campoVale.value                 = '';
        campoVale.style.backgroundColor = '#f0f0f0';
        campoVale.style.opacity         = '0.5';
        if (grupoVale) grupoVale.style.opacity = '0.5';

        bloquearDestinos();

        const campoRecorrido = document.getElementById("recorridoEstimado");
        if (campoRecorrido) {
            campoRecorrido.disabled              = true;
            campoRecorrido.value                 = '';
            campoRecorrido.style.backgroundColor = '#f0f0f0';
            campoRecorrido.style.opacity         = '0.5';
            const grupoRecorrido = campoRecorrido.closest('.form-group');
            if (grupoRecorrido) grupoRecorrido.style.opacity = '0.5';
        }

        // Habilitar km actual como editable
        const campoKmActual = document.getElementById("kmActual");
        if (campoKmActual) {
            campoKmActual.disabled              = false;
            campoKmActual.readOnly              = false;
            campoKmActual.style.backgroundColor = '';
            campoKmActual.style.opacity         = '1';
            campoKmActual.style.cursor          = '';
        }
        const campoGalones = document.getElementById("galones");
        if (campoGalones) {
            campoGalones.disabled              = false;
            campoGalones.style.backgroundColor = '';
            campoGalones.style.opacity         = '1';
        }
        const campoTipoC = document.getElementById("tipoCombustible");
        if (campoTipoC) {
            campoTipoC.disabled              = false;
            campoTipoC.style.backgroundColor = '';
            campoTipoC.style.opacity         = '1';
        }

        // Cargar piloto (solo lectura) + km/galones/combustible del registro anterior
        cargarDatosDesdeUltimoRegistro();

        ocultarResumenConsumo();

    } else {
        campoVale.disabled              = true;
        campoVale.value                 = '';
        campoVale.style.backgroundColor = '#f0f0f0';
        campoVale.style.opacity         = '0.5';
        if (grupoVale) grupoVale.style.opacity = '0.5';

        campoFactura.disabled              = true;
        campoFactura.value                 = '';
        campoFactura.style.backgroundColor = '#f0f0f0';
        campoFactura.style.opacity         = '0.5';
        if (grupoFactura) grupoFactura.style.opacity = '0.5';

        desbloquearDestinos();
        ocultarResumenConsumo();

        const campoRecorrido = document.getElementById("recorridoEstimado");
        if (campoRecorrido) {
            campoRecorrido.disabled              = true;
            campoRecorrido.value                 = '';
            campoRecorrido.style.backgroundColor = '#f0f0f0';
            campoRecorrido.style.opacity         = '0.5';
            const grupoRecorrido = campoRecorrido.closest('.form-group');
            if (grupoRecorrido) grupoRecorrido.style.opacity = '0.5';
        }

        // Restaurar kmActual al limpiar tipo ingreso
        const campoKmActualNull = document.getElementById("kmActual");
        if (campoKmActualNull) {
            campoKmActualNull.readOnly  = false;
            campoKmActualNull.style.cursor = '';
        }

        desbloquearPiloto();
        desbloquearFormulario();
    }
}

// ===============================
// RESUMEN DE CONSUMO
// ===============================
function calcularResumenConsumo() {
    const placaEl = document.getElementById("placa");
    if (!placaEl || !placaEl.value) return;
    const placa = placaEl.value;

    fetch(`${API_URL}/registros`)
        .then(res => res.json())
        .then(data => {
            const registrosPlaca = data.filter(r => r.placa === placa);
            if (registrosPlaca.length === 0) { ocultarResumenConsumo(); return; }

            let bloque = [];
            for (const r of registrosPlaca) {
                bloque.push(r);
                if (r.tipo_ingreso === 'primer_ingreso') break;
            }
            const conGalones = bloque.filter(r => r.galones && Number(r.galones) > 0);
            if (conGalones.length === 0) { ocultarResumenConsumo(); return; }

            const totalGalones   = conGalones.reduce((s, r) => s + Number(r.galones), 0);
            const totalDistancia = conGalones.reduce((s, r) => s + Number(r.distancia || 0), 0);
            const totalMonto     = conGalones.reduce((s, r) => s + Number(r.monto || 0), 0);
            const rendProm       = totalDistancia > 0 && totalGalones > 0
                ? (totalDistancia / totalGalones).toFixed(2) : '—';

            mostrarResumenConsumo({
                cantidad:  conGalones.length,
                galones:   totalGalones.toFixed(2),
                distancia: totalDistancia.toLocaleString(),
                monto:     totalMonto.toFixed(2),
                rendProm
            });
        })
        .catch(() => ocultarResumenConsumo());
}

function mostrarResumenConsumo(datos) {
    let resumen = document.getElementById("resumenConsumo");
    if (!resumen) {
        resumen = document.createElement('div');
        resumen.id = 'resumenConsumo';
        const grupoFactura = document.getElementById("grupoFactura");
        const referencia   = grupoFactura || document.getElementById("numeroFactura");
        if (referencia) {
            referencia.insertAdjacentElement('afterend', resumen);
        } else {
            const btnGuardar = document.querySelector('button[onclick="guardar()"]');
            if (btnGuardar) btnGuardar.insertAdjacentElement('beforebegin', resumen);
        }
    }
    resumen.style.display = 'block';
    resumen.innerHTML = `
        <div style="
            background:linear-gradient(135deg,#e8f5e9,#f1f8e9);
            border:1.5px solid #66bb6a;
            border-radius:10px;
            padding:14px 18px;
            margin:12px 0;
            font-size:13px;
            color:#000;
        ">
            <div style="font-weight:700;color:#000;margin-bottom:8px;font-size:14px;">
                📊 Resumen del ciclo de consumo actual
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 20px;color:#000;">
                <div>🔢 <strong>Registros:</strong> ${datos.cantidad}</div>
                <div>⛽ <strong>Total galones:</strong> ${datos.galones}</div>
                <div>📏 <strong>Distancia:</strong> ${datos.distancia} km</div>
                <div>💰 <strong>Total monto:</strong> Q${datos.monto}</div>
                <div style="grid-column:1/-1;">🚀 <strong>Rendimiento promedio:</strong> ${datos.rendProm} km/gal</div>
            </div>
        </div>
    `;
}

function ocultarResumenConsumo() {
    const resumen = document.getElementById("resumenConsumo");
    if (resumen) resumen.style.display = 'none';
}

// ===============================
// CARGAR DATOS DESDE EL ÚLTIMO REGISTRO
//
// ✅ FIX PRINCIPAL: server.js ahora devuelve r.piloto_id en /registros
//    Con eso el frontend tiene el ID para setear el hidden input del SS
//    y el nombre llega como r.piloto (campo alias del JOIN)
//
// Estrategia anti-race-condition del Searchable Select:
//   El SS tiene un blur handler con setTimeout(150ms) que sobreescribe
//   input.value basándose en hidden.value.
//   Para ganar esa carrera:
//     1. Fijar hidden.value SINCRONO (antes de cualquier setTimeout)
//     2. Esperar 200ms (> 150ms del blur) antes de escribir input.value
//     3. Aplicar bloqueo visual dentro del mismo setTimeout(200ms)
// ===============================
function cargarDatosDesdeUltimoRegistro() {
    const placaEl = document.getElementById("placa");
    if (!placaEl || !placaEl.value) return;

    const placa = placaEl.value;

    fetch(`${API_URL}/registros`)
        .then(res => res.json())
        .then(data => {
            const registrosPlaca = data.filter(r => r.placa === placa);

            // ── 1. Verificar que existe al menos un primer_ingreso ──
            const primerIngreso = registrosPlaca.find(r => r.tipo_ingreso === 'primer_ingreso');

            if (!primerIngreso) {
                console.warn("⚠️ No se encontró primer_ingreso para la placa:", placa);
                alert(
                    `⚠️ No existe un "Primer Ingreso" registrado para la placa ${placa}.\n\n` +
                    `Debes registrar primero un ingreso de tipo "Primer Ingreso" antes de usar ` +
                    `Ingreso Intermedio o Último Ingreso.`
                );
                limpiarTipoIngreso();
                bloquearFormularioPorFaltaPrimerIngreso(placa);
                return;
            }

            desbloquearFormulario();

            // ── 2. km_actual: del registro más reciente con km válido ──
            const conKm = registrosPlaca.filter(r => r.km_actual != null);
            const ultimoConKm = conKm.length > 0 ? conKm[0] : null;

            if (ultimoConKm) {
                const campoKmActual = document.getElementById("kmActual");
                if (campoKmActual) {
                    campoKmActual.disabled              = false;
                    campoKmActual.readOnly              = false;
                    campoKmActual.value                 = _kmADisplay(ultimoConKm.km_actual);
                    campoKmActual.style.backgroundColor = '';
                    campoKmActual.style.opacity         = '1';
                    campoKmActual.style.cursor          = '';
                    campoKmActual.removeAttribute('disabled');
                    campoKmActual.removeAttribute('readonly');
                }
            }

            // ── galones y tipo combustible: siempre en blanco para que el usuario los ingrese ──
            const campoGalones = document.getElementById("galones");
            if (campoGalones) {
                campoGalones.value                 = '';
                campoGalones.disabled              = false;
                campoGalones.style.backgroundColor = '';
                campoGalones.style.opacity         = '1';
            }
            const campoTipoCBlanco = document.getElementById("tipoCombustible");
            if (campoTipoCBlanco) {
                campoTipoCBlanco.value                 = '';
                campoTipoCBlanco.disabled              = false;
                campoTipoCBlanco.style.backgroundColor = '';
                campoTipoCBlanco.style.opacity         = '1';
            }
            console.log('ℹ️ Galones y tipo de combustible en blanco — el usuario debe ingresarlos');

            // ── 3. Piloto del primer_ingreso: SOLO LECTURA ──
            //
            // Con el FIX en server.js, primerIngreso ahora tiene:
            //   piloto_id  → número (el ID real de la BD)
            //   piloto     → string (nombre via JOIN pilotos)
            //
            console.log("📋 Campos del primer_ingreso:", JSON.stringify(primerIngreso));

            const pilotoId     = primerIngreso.piloto_id   || null;
            const pilotoNombre = (primerIngreso.piloto && primerIngreso.piloto !== '—')
                ? primerIngreso.piloto
                : null;

            console.log("👤 piloto_id:", pilotoId, "| piloto nombre:", pilotoNombre);

            // ── Helper con estrategia anti-race-condition ──
            const aplicarBloqueo = (id, nombre) => {
                // Paso 1 — sincrono
                const hiddenInput = document.getElementById('piloto');
                if (hiddenInput) hiddenInput.value = String(id);

                // Paso 2 — asíncrono, 200ms > 150ms del blur del SS
                setTimeout(() => {
                    const inputVisible = document.getElementById('ss-input-piloto');
                    if (inputVisible) inputVisible.value = nombre;
                    bloquearPiloto(nombre);
                    console.log(`✅ Piloto bloqueado (solo lectura): ${nombre} (id: ${id})`);
                }, 200);
            };

            if (pilotoId && pilotoNombre) {
                aplicarBloqueo(pilotoId, pilotoNombre);

            } else if (pilotoId && !pilotoNombre) {
                const opcionesCargadas = (_ssData['piloto'] && _ssData['piloto'].opciones)
                    ? _ssData['piloto'].opciones : [];
                const opcion = opcionesCargadas.find(o => String(o.value) === String(pilotoId));

                if (opcion && opcion.label && opcion.label !== '— Seleccione piloto —') {
                    console.log(`✅ Nombre resuelto desde opciones del select: ${opcion.label}`);
                    aplicarBloqueo(pilotoId, opcion.label);
                } else {
                    console.warn(`⚠️ Consultando nombre en /pilotos/${pilotoId}...`);
                    fetch(`${API_URL}/pilotos/${pilotoId}`)
                        .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
                        .then(p => {
                            const nombre = p.nombre || `Piloto #${pilotoId}`;
                            console.log(`✅ Nombre resuelto desde /pilotos/:id: ${nombre}`);
                            aplicarBloqueo(pilotoId, nombre);
                        })
                        .catch(err => {
                            console.error("❌ No se pudo resolver nombre del piloto:", err);
                            desbloquearPiloto();
                        });
                }

            } else {
                console.warn("⚠️ primer_ingreso sin piloto asignado.");
                desbloquearPiloto();
            }
        })
        .catch(err => console.error("❌ Error al cargar datos del último registro:", err));
}

// ===============================
// FORMATEAR TIPO DE INGRESO
// ===============================
function formatearTipoIngreso(valor) {
    const mapa = {
        'primer_ingreso':     '1° Primer Ingreso',
        'ingreso_intermedio': '2° Ingreso Intermedio',
        'ultimo_ingreso':     '3° Ultimo Ingreso'
    };
    return mapa[valor] || valor;
}

// ===============================
// CARGAR TODO AL INICIAR
// ===============================
document.addEventListener("DOMContentLoaded", function () {
    cargarCatalogos();
    cargarPilotosSelectFiltro();
    cargarPlacasSelectGerencia();
    cargarPlacasSelectProyecto();
    cargarProyectosSelectFiltro();
    cargarSelectsSemanal();
    testearConexion();

    aplicarLogicaCamposPorTipoIngreso(null);

    document.getElementById("placa").addEventListener("change", function() {
        const tipo = getTipoIngreso();
        cargarDatosVehiculo(this.value);
        verificarPrimerIngresoAbierto(this.value);
        if (tipo === 'ingreso_intermedio' || tipo === 'ultimo_ingreso') {
            setTimeout(() => cargarDatosDesdeUltimoRegistro(), 400);
        }
    });

    document.getElementById("numeroVale").addEventListener("input", function() {
        validarCampoVale(this.value);
    });

    const campoFactura = document.getElementById("numeroFactura");
    if (campoFactura) {
        campoFactura.addEventListener("input", function() {
            // Resumen de consumo deshabilitado
        });
    }

    window.addEventListener('click', function(event) {
        const modales = ['modalPiloto', 'modalPlaca', 'modalProyecto'];
        modales.forEach(modalId => {
            const modal = document.getElementById(modalId);
            if (event.target === modal) cerrarModal(modalId);
        });
    });
});

// ===============================
// TESTEAR CONEXIÓN
// ===============================
function testearConexion() {
    fetch(`${API_URL}/test-db`)
        .then(res => res.json())
        .then(data => {
            if (data.mensaje && data.mensaje.includes("exitosa"))
                console.log("✅ Base de datos conectada");
        })
        .catch(() => alert("Error conectando al servidor. Asegúrate de que Node.js esté corriendo en http://localhost:3000"));
}

// ===============================
// VALIDAR CAMPO VALE
// ===============================
function validarCampoVale(valorVale) {
    // Monto es opcional, no se restringe
}

// ===============================
// FUNCIONES PARA MODALES
// ===============================
function abrirModal(modalId) {
    document.getElementById(modalId).style.display = 'block';
    cargarDatosModal(modalId);
}

function cerrarModal(modalId) {
    document.getElementById(modalId).style.display = 'none';
    if (modalId === 'modalPiloto')   limpiarFormPiloto();
    if (modalId === 'modalPlaca')    limpiarFormPlaca();
    if (modalId === 'modalProyecto') limpiarFormProyecto();
    editingId = null;
}

function cargarDatosModal(modalId) {
    if (modalId === 'modalPiloto')   cargarPilotos();
    if (modalId === 'modalPlaca')    { cargarTiposVehiculoSelect(); cargarPlacas(); }
    if (modalId === 'modalProyecto') cargarProyectos();
}

// ===============================
// PILOTOS
// ===============================
function cargarPilotos() {
    fetch(`${API_URL}/pilotos-gestion`)
        .then(res => res.json())
        .then(data => {
            const tbody = document.getElementById('tablaPilotos');
            if (!tbody) return;
            tbody.innerHTML = '';
            const contador = document.getElementById('totalPilotos');
            if (contador) contador.textContent = data.length;
            if (data.length === 0) {
                tbody.innerHTML = '<tr><td colspan="3" style="text-align:center;">No hay pilotos registrados</td></tr>';
                return;
            }
            data.forEach(piloto => {
                const fila = document.createElement('tr');
                fila.innerHTML = `
                    <td>${piloto.id}</td>
                    <td>${piloto.nombre}</td>
                    <td class="acciones-cell">
                        <button onclick="editarPiloto(${piloto.id})" class="btn-edit">✏️ Editar</button>
                        <button onclick="eliminarPiloto(${piloto.id})" class="btn-delete">🗑️ Eliminar</button>
                    </td>`;
                tbody.appendChild(fila);
            });
        })
        .catch(err => console.error('Error cargando pilotos:', err));
}

function guardarPiloto() {
    const nombre = document.getElementById('pilotoNombre').value;
    if (!nombre) { alert('❌ El nombre del piloto es requerido'); return; }
    const url    = editingId ? `${API_URL}/pilotos/${editingId}` : `${API_URL}/pilotos`;
    const method = editingId ? 'PUT' : 'POST';
    fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre }) })
        .then(res => res.json().then(data => ({ ok: res.ok, data })))
        .then(({ ok, data }) => {
            alert(data.mensaje || (ok ? '✅ Guardado' : '❌ Error'));
            if (ok && data.mensaje && data.mensaje.includes('exitosamente')) {
                limpiarFormPiloto(); cargarPilotos(); cargarCatalogos();
            }
        })
        .catch(() => alert('❌ Error de conexión al guardar el piloto'));
}

function editarPiloto(id) {
    fetch(`${API_URL}/pilotos/${id}`)
        .then(res => res.json())
        .then(piloto => {
            document.getElementById('pilotoId').value     = piloto.id;
            document.getElementById('pilotoNombre').value = piloto.nombre;
            editingId = id;
        });
}

function eliminarPiloto(id) {
    if (!confirm('¿Está seguro de eliminar este piloto?')) return;
    fetch(`${API_URL}/pilotos/${id}`, { method: 'DELETE' })
        .then(res => res.json())
        .then(data => {
            alert(data.mensaje);
            if (data.mensaje.includes('exitosamente')) { cargarPilotos(); cargarCatalogos(); }
        });
}

function limpiarFormPiloto() {
    document.getElementById('pilotoId').value     = '';
    document.getElementById('pilotoNombre').value = '';
    editingId = null;
}

// ===============================
// PLACAS
// ===============================
function cargarTiposVehiculoSelect() {
    fetch(`${API_URL}/tipos-vehiculo`)
        .then(res => res.json())
        .then(data => {
            const select = document.getElementById('placaTipo');
            if (!select) return;
            select.innerHTML = '<option value="">Seleccione tipo</option>';
            data.forEach(tipo => { select.innerHTML += `<option value="${tipo.id}">${tipo.nombre}</option>`; });
        });
}

function cargarPlacas() {
    fetch(`${API_URL}/placas-gestion`)
        .then(res => res.json())
        .then(data => {
            const tbody = document.getElementById('tablaPlacas');
            if (!tbody) return;
            tbody.innerHTML = '';
            const contador = document.getElementById('totalPlacas');
            if (contador) contador.textContent = data.length;
            if (data.length === 0) {
                tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">No hay placas registradas</td></tr>';
                return;
            }
            data.forEach(placa => {
                const fila = document.createElement('tr');
                fila.innerHTML = `
                    <td>${placa.id}</td>
                    <td>${placa.numero}</td>
                    <td>${placa.tipo_nombre || 'N/A'}</td>
                    <td class="acciones-cell">
                        <button onclick="editarPlaca(${placa.id})" class="btn-edit">✏️ Editar</button>
                        <button onclick="eliminarPlaca(${placa.id})" class="btn-delete">🗑️ Eliminar</button>
                    </td>`;
                tbody.appendChild(fila);
            });
        });
}

function guardarPlaca() {
    const numero  = document.getElementById('placaNumero').value;
    const tipo_id = document.getElementById('placaTipo').value;
    if (!numero || !tipo_id) { alert('❌ El número de placa y el tipo son requeridos'); return; }
    const url    = editingId ? `${API_URL}/placas/${editingId}` : `${API_URL}/placas`;
    const method = editingId ? 'PUT' : 'POST';
    fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ numero, tipo_id: parseInt(tipo_id) }) })
        .then(res => res.json().then(data => ({ ok: res.ok, data })))
        .then(({ ok, data }) => {
            alert(data.mensaje || (ok ? '✅ Guardado' : '❌ Error'));
            if (ok && data.mensaje && data.mensaje.includes('exitosamente')) {
                limpiarFormPlaca(); cargarPlacas(); cargarCatalogos(); cargarPlacasParaFiltro();
            }
        })
        .catch(() => alert('❌ Error de conexión al guardar la placa'));
}

function editarPlaca(id) {
    fetch(`${API_URL}/placas/${id}`)
        .then(res => res.json())
        .then(placa => {
            document.getElementById('placaId').value     = placa.id;
            document.getElementById('placaNumero').value = placa.numero;
            document.getElementById('placaTipo').value   = placa.tipo_id;
            editingId = id;
        });
}

function eliminarPlaca(id) {
    if (!confirm('¿Está seguro de eliminar esta placa?')) return;
    fetch(`${API_URL}/placas/${id}`, { method: 'DELETE' })
        .then(res => res.json())
        .then(data => {
            alert(data.mensaje);
            if (data.mensaje.includes('exitosamente')) {
                cargarPlacas(); cargarCatalogos(); cargarPlacasParaFiltro();
            }
        });
}

function limpiarFormPlaca() {
    document.getElementById('placaId').value     = '';
    document.getElementById('placaNumero').value = '';
    document.getElementById('placaTipo').value   = '';
    editingId = null;
}

// ===============================
// PROYECTOS
// ===============================
function cargarProyectos() {
    fetch(`${API_URL}/proyectos-gestion`)
        .then(res => res.json())
        .then(data => {
            window._todosLosProyectos = data || [];
            filtrarProyectos();
        });
}

function filtrarProyectos() {
    const busqueda = (document.getElementById('buscadorCodigoProyecto')?.value || '').toLowerCase().trim();
    const data     = (window._todosLosProyectos || []).filter(p =>
        !busqueda ||
        (p.codigo_proyecto || '').toLowerCase().includes(busqueda) ||
        (p.nombre          || '').toLowerCase().includes(busqueda)
    );

    const tbody   = document.getElementById('tablaProyectos');
    if (!tbody) return;
    tbody.innerHTML = '';

    const contador = document.getElementById('totalProyectos');
    if (contador) contador.textContent = data.length;

    if (data.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">No se encontraron proyectos</td></tr>';
        return;
    }
    data.forEach(proyecto => {
        const fila = document.createElement('tr');
        fila.innerHTML = `
            <td>${proyecto.id}</td>
            <td>${proyecto.codigo_proyecto || '—'}</td>
            <td>${proyecto.nombre}</td>
            <td>${proyecto.kilometraje != null ? proyecto.kilometraje + ' km' : '—'}</td>
            <td class="acciones-cell">
                <button onclick="editarProyecto(${proyecto.id})" class="btn-edit">✏️ Editar</button>
                <button onclick="eliminarProyecto(${proyecto.id})" class="btn-delete">🗑️ Eliminar</button>
            </td>`;
        tbody.appendChild(fila);
    });
}

function guardarProyecto() {
    const codigo = document.getElementById('proyectoCodigo').value.trim();
    const nombre = document.getElementById('proyectoNombre').value.trim();
    if (!codigo) { alert('❌ El código del proyecto es requerido'); return; }
    if (!nombre) { alert('❌ El nombre del proyecto es requerido'); return; }
    const url    = editingId ? `${API_URL}/proyectos/${editingId}` : `${API_URL}/proyectos`;
    const method = editingId ? 'PUT' : 'POST';
    fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo_proyecto: codigo, nombre }) })
        .then(res => res.json().then(data => ({ ok: res.ok, data })))
        .then(({ ok, data }) => {
            alert(data.mensaje || (ok ? '✅ Guardado' : '❌ Error'));
            if (ok && data.mensaje && data.mensaje.includes('exitosamente')) {
                limpiarFormProyecto(); cargarProyectos(); cargarCatalogos();
            }
        })
        .catch(() => alert('❌ Error de conexión al guardar el proyecto'));
}

function editarProyecto(id) {
    fetch(`${API_URL}/proyectos/${id}`)
        .then(res => res.json())
        .then(proyecto => {
            document.getElementById('proyectoId').value     = proyecto.id;
            document.getElementById('proyectoCodigo').value = proyecto.codigo_proyecto || '';
            document.getElementById('proyectoNombre').value = proyecto.nombre;
            editingId = id;
        });
}

function eliminarProyecto(id) {
    if (!confirm('¿Está seguro de eliminar este proyecto?')) return;
    fetch(`${API_URL}/proyectos/${id}`, { method: 'DELETE' })
        .then(res => res.json())
        .then(data => {
            alert(data.mensaje);
            if (data.mensaje.includes('exitosamente')) { cargarProyectos(); cargarCatalogos(); }
        });
}

function limpiarFormProyecto() {
    document.getElementById('proyectoId').value     = '';
    document.getElementById('proyectoCodigo').value = '';
    document.getElementById('proyectoNombre').value = '';
    editingId = null;
}

// ===============================
// SEARCHABLE SELECT — COMPONENTE
// ===============================
const _ssData = {};

function initSearchableSelect(id, opciones, placeholder, onSelect) {
    _ssData[id] = { opciones, placeholder, onSelect };

    const input    = document.getElementById('ss-input-' + id);
    const dropdown = document.getElementById('ss-dropdown-' + id);
    const selected = document.getElementById('ss-selected-' + id);
    const hidden   = document.getElementById(id);

    if (!input || !dropdown || !selected || !hidden) return;

    function renderOpciones(filtro) {
        const q = (filtro || '').toLowerCase().trim();
        const filtradas = q
            ? opciones.filter(o => o.label.toLowerCase().includes(q))
            : opciones;

        dropdown.innerHTML = '';

        if (filtradas.length === 0) {
            dropdown.innerHTML = '<div class="ss-item ss-no-results">Sin resultados</div>';
        } else {
            if (filtradas.length > 5) {
                const count = document.createElement('div');
                count.className = 'ss-count';
                count.textContent = filtradas.length + ' resultados — scroll para ver más';
                dropdown.appendChild(count);
            }
            filtradas.forEach(o => {
                const item = document.createElement('div');
                item.className = 'ss-item' + (hidden.value == o.value && o.value !== '' ? ' ss-selected-item' : '');
                item.textContent = o.label;
                item.dataset.value = o.value;
                item.addEventListener('mousedown', (e) => {
                    e.preventDefault();
                    seleccionarOpcion(id, o.value, o.label);
                });
                dropdown.appendChild(item);
            });
        }
    }

    input.addEventListener('focus', () => {
        input.select();
        renderOpciones('');
        dropdown.classList.add('ss-open');
    });

    input.addEventListener('input', () => {
        renderOpciones(input.value);
        dropdown.classList.add('ss-open');
    });

    input.addEventListener('blur', () => {
        setTimeout(() => {
            dropdown.classList.remove('ss-open');
            const data = _ssData[id];
            if (hidden.value && data?.opciones) {
                const opcion = data.opciones.find(o => String(o.value) === String(hidden.value));
                input.value = opcion ? opcion.label : '';
            } else {
                input.value = '';
            }
        }, 150);
    });
}

function seleccionarOpcion(id, value, label) {
    const input    = document.getElementById('ss-input-' + id);
    const dropdown = document.getElementById('ss-dropdown-' + id);
    const selected = document.getElementById('ss-selected-' + id);
    const hidden   = document.getElementById(id);
    const data     = _ssData[id];

    if (!input || !hidden) return;

    hidden.value = value;

    if (value) {
        input.value            = label;
        input.placeholder      = '🔍 Buscar...';
        selected.style.display = 'none';
    } else {
        input.value            = '';
        input.placeholder      = data?.placeholder || '— Seleccione —';
        selected.style.display = 'none';
    }

    dropdown.classList.remove('ss-open');
    if (data?.onSelect) data.onSelect(value, label);
}

function limpiarSearchableSelect(id) {
    const data     = _ssData[id];
    const input    = document.getElementById('ss-input-' + id);
    const hidden   = document.getElementById(id);
    const selected = document.getElementById('ss-selected-' + id);

    if (hidden)   hidden.value   = '';
    if (input)  { input.value    = ''; input.placeholder = data?.placeholder || '— Seleccione —'; }
    if (selected) selected.style.display = 'none';

    if (id === 'placa') { cargarDatosVehiculo(''); desbloquearFilaPrimerIngreso(); ocultarAvisoTipoIngreso(); }
}

function deshabilitarSearchableSelect(id) {
    const wrap     = document.getElementById('ss-' + id);
    const hidden   = document.getElementById(id);
    const input    = document.getElementById('ss-input-' + id);
    const selected = document.getElementById('ss-selected-' + id);
    const data     = _ssData[id];

    if (wrap)     wrap.classList.add('ss-disabled');
    if (hidden)   hidden.value   = '';
    if (input)  { input.value    = ''; input.placeholder = data?.placeholder || '— Seleccione —'; }
    if (selected) selected.style.display = 'none';
}

function habilitarSearchableSelect(id) {
    const wrap = document.getElementById('ss-' + id);
    if (wrap) wrap.classList.remove('ss-disabled');
}

// ===============================
// CARGAR CATÁLOGOS
// ===============================
function cargarCatalogos() {
    fetch(`${API_URL}/catalogos`)
        .then(res => { if (!res.ok) throw new Error('Error en la respuesta'); return res.json(); })
        .then(data => {
            window.datosPlacas = data.placas;
            const tiposMap = {};
            data.tipos.forEach(t => { tiposMap[t.id] = t.nombre; });

            const opcionesPlaca = data.placas.map(p => ({
                value:  p.numero,
                label:  `${p.numero} — ${tiposMap[p.tipo_id] || p.tipo || 'Tipo no especificado'}`,
                tipoId: p.tipo_id
            }));
            window._placaTipoMap = {};
            data.placas.forEach(p => { window._placaTipoMap[p.numero] = p.tipo_id; });

            initSearchableSelect('placa', opcionesPlaca, '— Seleccione un vehículo —', (val) => {
                cargarDatosVehiculo(val);
                verificarPrimerIngresoAbierto(val);
            });

            const opcionesPiloto = [
                { value: '', label: '— Seleccione piloto —' },
                ...data.pilotos.map(p => ({ value: String(p.id), label: p.nombre }))
            ];
            initSearchableSelect('piloto', opcionesPiloto, '— Seleccione piloto —', () => {});

            const opcionesDestino = [
                { value: '', label: '— Sin destino —' },
                ...data.proyectos.map(p => ({ value: String(p.id), label: p.nombre }))
            ];
            const opcionesProyecto = [
                { value: '', label: '— Seleccione proyecto —' },
                ...data.proyectos.map(p => ({ value: String(p.id), label: p.nombre }))
            ];
            initSearchableSelect('proyecto', opcionesProyecto, '— Seleccione proyecto —', () => {});
            ['destino2','destino3','destino4','destino5','destino6'].forEach(id => {
                initSearchableSelect(id, opcionesDestino, '— Sin destino —', () => {});
            });

            const tipoCombustible = document.getElementById("tipoCombustible");
            if (tipoCombustible) {
                tipoCombustible.innerHTML = '<option value="">Seleccione tipo de combustible</option>';
                if (data.tiposCombustible && data.tiposCombustible.length > 0) {
                    data.tiposCombustible.forEach(tc => {
                        tipoCombustible.innerHTML += `<option value="${tc.id}">${tc.descripcion}</option>`;
                    });
                } else {
                    [{ id:1, descripcion:'Gasolina Super' }, { id:2, descripcion:'Gasolina Regular' },
                     { id:3, descripcion:'Diesel' },         { id:4, descripcion:'Gas' }]
                    .forEach(tc => { tipoCombustible.innerHTML += `<option value="${tc.id}">${tc.descripcion}</option>`; });
                }
            }

            cargarPlacasParaFiltroConDatos(data, tiposMap);
            cargarRegistros();
        })
        .catch(err => console.error("❌ Error cargando catálogos:", err));
}

// ===============================
// CARGAR PLACAS PARA FILTRO
// ===============================
function cargarPlacasParaFiltro() {
    fetch(`${API_URL}/catalogos`)
        .then(res => res.json())
        .then(data => {
            const tiposMap = {};
            data.tipos.forEach(t => { tiposMap[t.id] = t.nombre; });
            cargarPlacasParaFiltroConDatos(data, tiposMap);
        });
}

function cargarPlacasParaFiltroConDatos(data, tiposMap) {
    const selectFiltroPlaca = document.getElementById("filtroPlaca");
    if (!selectFiltroPlaca) return;
    selectFiltroPlaca.innerHTML = '<option value="">Todas las placas</option>';
    data.placas.forEach(p => {
        const tipoNombre = tiposMap[p.tipo_id] || p.tipo || '';
        selectFiltroPlaca.innerHTML += `<option value="${p.numero}">${p.numero} - ${tipoNombre}</option>`;
    });
}

// ===============================
// CARGAR DATOS DEL VEHÍCULO
// ===============================
function cargarDatosVehiculo(placa) {
    if (!placa) placa = document.getElementById("placa")?.value || '';
    if (!placa) {
        habilitarCamposVehiculo(false);
        const kmActual = document.getElementById("kmActual");
        if (kmActual) { kmActual.value = ''; kmActual.readOnly = false; kmActual.style.backgroundColor = ''; }
        const galones  = document.getElementById("galones");
        if (galones)  { galones.value  = ''; }
        return;
    }

    fetch(`${API_URL}/ultimo-km/${placa}`)
        .then(res => res.json())
        .then(data => {
            const kmInicial = document.getElementById("kmInicial");
            if (data.km > 0) {
                kmInicial.value                 = _kmADisplay(data.km);
                kmInicial.readOnly              = true;
                kmInicial.style.backgroundColor = '#f0f0f0';
            } else {
                kmInicial.value                 = '';
                kmInicial.readOnly              = false;
                kmInicial.style.backgroundColor = '';
            }

            // ✅ Pre-llenar kmActual solo en primer_ingreso
            const campoKmActual = document.getElementById("kmActual");
            const tipoActual = getTipoIngreso();
            if (campoKmActual && tipoActual === 'primer_ingreso') {
                // Mostrar el km como referencia pero bloqueado (respetando unidad activa)
                campoKmActual.value                 = data.km > 0 ? _kmADisplay(data.km) : '';
                campoKmActual.readOnly              = true;
                campoKmActual.disabled              = false;
                campoKmActual.style.backgroundColor = '#e8f4fd';
                campoKmActual.style.opacity         = '1';
                campoKmActual.style.cursor          = 'not-allowed';
            }

            habilitarCamposVehiculo(true);

            const campoMonto = document.getElementById("montoQuetzales");
            if (campoMonto) {
                campoMonto.disabled             = false;
                campoMonto.value                = '';
                campoMonto.style.backgroundColor = '';

    const campoFecha = document.getElementById("fechaIngreso");
    if (campoFecha) campoFecha.value = '';
            }

            const tipo = getTipoIngreso();
            aplicarLogicaCamposPorTipoIngreso(tipo);
        })
        .catch(() => alert("Error al cargar el último kilometraje del vehículo"));
}

// ===============================
// HABILITAR/DESHABILITAR CAMPOS
// ===============================
function habilitarCamposVehiculo(habilitar) {
    const tipoActual = getTipoIngreso();
    const esIntermedio = tipoActual === 'ingreso_intermedio' || 
                         tipoActual === 'ultimo_ingreso' || 
                         tipoActual === 'ingreso_adicional';

    const idsCampos = ["kmActual", "galones", "tipoCombustible"];
    idsCampos.forEach(id => {
        const campo = document.getElementById(id);
        if (campo) {
            campo.disabled = !habilitar;
            // No limpiar galones ni tipo combustible en ingreso intermedio/ultimo
            // ya que cargarDatosDesdeUltimoRegistro los cargará correctamente
            if (!habilitar && !(esIntermedio && (id === 'galones' || id === 'tipoCombustible'))) {
                campo.value = '';
            }
        }
    });

    const idsSS = ["piloto","proyecto","destino2","destino3","destino4","destino5","destino6"];
    idsSS.forEach(id => {
        if (!habilitar) deshabilitarSearchableSelect(id);
        else            habilitarSearchableSelect(id);
    });

    const campoMonto = document.getElementById("montoQuetzales");
    if (campoMonto) {
        campoMonto.disabled          = false;
        campoMonto.value             = '';
        campoMonto.style.backgroundColor = '';

    const campoFechaR = document.getElementById("fechaIngreso");
    if (campoFechaR) campoFechaR.value = '';
    }

    if (!habilitar) {
        ocultarResumenConsumo();
        desbloquearPiloto();
        desbloquearFormulario();
    }
}

// ===============================
// BLOQUEAR / DESBLOQUEAR DESTINOS
// ===============================
function bloquearDestinos() {
    ['proyecto','destino2','destino3','destino4','destino5','destino6'].forEach(id => {
        deshabilitarSearchableSelect(id);
    });
    const secLabel = document.querySelector('.section-label');
    if (secLabel) { secLabel.style.opacity = '0.4'; }
    const btnMas = document.getElementById('btnMasDestinos');
    if (btnMas) { btnMas.disabled = true; btnMas.style.opacity = '0.4'; }
}

function desbloquearDestinos() {
    ['proyecto','destino2','destino3','destino4','destino5','destino6'].forEach(id => {
        habilitarSearchableSelect(id);
    });
    const secLabel = document.querySelector('.section-label');
    if (secLabel) { secLabel.style.opacity = '1'; }
    const btnMas = document.getElementById('btnMasDestinos');
    if (btnMas) { btnMas.disabled = false; btnMas.style.opacity = '1'; }
}

// ===============================
// MOSTRAR MÁS DESTINOS
// ===============================
let _destinosPaso = 0;

function mostrarMasDestinos() {
    _destinosPaso++;
    if (_destinosPaso === 1) {
        const d45 = document.getElementById('destinos45');
        if (d45) d45.style.display = '';
        const btn = document.getElementById('btnMasDestinos');
        if (btn) btn.textContent = '➕ Agregar destino 6';
    } else if (_destinosPaso >= 2) {
        const d6 = document.getElementById('destino6cont');
        if (d6) d6.style.display = '';
        const btn = document.getElementById('btnMasDestinos');
        if (btn) btn.style.display = 'none';
    }
}

function ocultarDestinosExtra() {
    _destinosPaso = 0;
    const d45 = document.getElementById('destinos45');
    if (d45) d45.style.display = 'none';
    const d6 = document.getElementById('destino6cont');
    if (d6) d6.style.display = 'none';
    const btn = document.getElementById('btnMasDestinos');
    if (btn) { btn.style.display = ''; btn.textContent = '➕ Agregar más destinos'; }
}

// ===============================
// GUARDAR REGISTRO REGULAR
// ===============================
function guardar() {
    // Leer km en su unidad base (km), convirtiendo desde millas si el toggle está en millas
    const kmInicial       = String(_getKmEnKm("kmInicial"));
    const kmActual        = String(_getKmEnKm("kmActual"));
    const galones         = document.getElementById("galones").value;
    const tipoCombustible = document.getElementById("tipoCombustible").value;

    const placaVal = document.getElementById("placa").value;
    const tipo_id  = placaVal ? (window._placaTipoMap?.[placaVal] || null) : null;

    const campoVale        = document.getElementById("numeroVale");
    const valeIngresado    = (campoVale && !campoVale.disabled) ? campoVale.value.trim() : '';
    const campoFactura     = document.getElementById("numeroFactura");
    const facturaIngresada = (campoFactura && !campoFactura.disabled) ? campoFactura.value.trim() : '';

    const campoMonto        = document.getElementById("montoQuetzales");
    const monto             = campoMonto ? campoMonto.value : '0';
    const recorridoEstimado = document.getElementById("recorridoEstimado")?.value || null;
    const fechaIngreso      = document.getElementById("fechaIngreso")?.value       || null;

    const tipoIngreso = getTipoIngreso();

    const getValorHidden = id => {
        const el = document.getElementById(id);
        return (el && el.value) ? parseInt(el.value) : null;
    };
    const destino1 = getValorHidden("destino2");
    const destino2 = getValorHidden("destino3");
    const destino3 = getValorHidden("destino4");
    const destino4 = getValorHidden("destino5");
    const destino5 = getValorHidden("destino6");
    const destino6 = null;

    if (!placaVal)  return alert("❌ Por favor seleccione un vehículo");
    if (!tipo_id)   return alert("❌ Error: El vehículo no tiene tipo asignado");
    if (!kmInicial) return alert("❌ El kilometraje inicial es requerido");
    if (!kmActual)  return alert("❌ Por favor ingrese el kilometraje actual");


    if (!tipoIngreso)
        return alert("❌ Por favor seleccione el tipo de ingreso");

    const galonesNum = galones ? parseFloat(galones) : 0;
    if (tipoIngreso === 'primer_ingreso' && galonesNum > 0 && !valeIngresado)
        return alert("❌ Para Primer Ingreso con carga de combustible, el número de vale es requerido");
    if (galones && parseFloat(galones) < 0)
        return alert("❌ Los galones no pueden ser negativos");

    const datos = {
        placa:               placaVal,
        tipo_id:             tipo_id ? parseInt(tipo_id) : null,
        proyecto_id:         document.getElementById("proyecto")?.value ? parseInt(document.getElementById("proyecto").value) : null,
        piloto_id:           document.getElementById("piloto")?.value   ? parseInt(document.getElementById("piloto").value)   : null,
        kmInicial:           parseFloat(kmInicial),
        kmActual:            parseFloat(kmActual),
        galones:             galonesNum      || null,
        tipo_combustible_id: tipoCombustible ? parseInt(tipoCombustible) : null,
        numeroVale:          valeIngresado    || null,
        numeroFactura:       facturaIngresada || null,
        montoQuetzales:      parseFloat(monto) || 0,
        recorridoEstimado:   recorridoEstimado ? parseInt(recorridoEstimado) : null,
        fechaIngreso:        fechaIngreso || null,
        tipoIngreso,
        usuarioId:           parseInt(sessionStorage.getItem("usuarioId")) || null,
        destino1, destino2, destino3, destino4, destino5, destino6
    };

    console.log("📤 Enviando registro | usuarioId:", datos.usuarioId, "| tipoIngreso:", datos.tipoIngreso);
    if (!datos.usuarioId) console.warn("⚠️  usuarioId es null/0");

    fetch(`${API_URL}/registro`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(datos)
    })
    .then(res => res.json())
    .then(data => {
        alert(data.mensaje);
        if (!data.mensaje.includes("debe ser mayor") && !data.mensaje.includes("ya existe")) {
            reiniciarFormulario();
            cargarDatosVehiculo(placaVal);
            cargarRegistros();
            verificarPrimerIngresoAbierto(placaVal);
        }
    })
    .catch(() => alert("Error al guardar el registro"));
}

// ===============================
// GUARDAR REGISTRO DE INICIO
// ===============================
function guardarRegistroInicio() {
    const placa     = document.getElementById("placa").value;
    // Convertir a km si el toggle está en millas
    const kmInicial = String(_getKmEnKm("kmInicial"));
    const tipo_id   = placa ? (window._placaTipoMap?.[placa] || null) : null;

    if (!placa)   return alert("❌ Por favor seleccionar un vehículo");
    if (!tipo_id) return alert("❌ Error: El vehículo no tiene tipo asignado");
    if (!kmInicial || kmInicial.trim() === '')
        return alert("❌ El kilometraje inicial es requerido");

    const kmInicialNum = parseFloat(kmInicial);
    if (isNaN(kmInicialNum) || kmInicialNum < 0)
        return alert("❌ El kilometraje inicial debe ser un número válido");

    if (!confirm(`¿Crear registro de inicio para la placa ${placa} con KM ${kmInicialNum.toLocaleString()}?\nEste registro NO afectará los cálculos de rendimiento.`)) return;

    const datos = {
        placa,
        tipo_id:             parseInt(tipo_id),
        kmInicial:           kmInicialNum,
        tipo_combustible_id: 1,
        numeroVale:          `INI-${placa.replace(/[^A-Z0-9]/gi,'').toUpperCase()}-${Date.now()}`,
        usuarioId:           parseInt(sessionStorage.getItem("usuarioId")) || null
    };

    const btn = document.querySelector('button[onclick="guardarRegistroInicio()"]');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Guardando...'; }

    fetch(`${API_URL}/registro-inicio`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(datos)
    })
    .then(res => {
        if (!res.ok) return res.json().then(e => { throw new Error(e.mensaje || `Error HTTP ${res.status}`); });
        return res.json();
    })
    .then(data => {
        if (data.mensaje && (data.mensaje.includes("exitosamente") || data.mensaje.includes("correctamente"))) {
            alert(`✅ Registro de inicio creado.\nPlaca: ${placa}\nKM: ${kmInicialNum.toLocaleString()}`);
            reiniciarFormulario();
            cargarDatosVehiculo(placa);
            cargarRegistros();
        } else {
            alert(`⚠️ ${data.mensaje || JSON.stringify(data)}`);
        }
    })
    .catch(error => alert(`❌ Error al guardar el registro de inicio.\n\n${error.message}`))
    .finally(() => {
        if (btn) { btn.disabled = false; btn.textContent = '🏁 Registro Inicial'; }
    });
}

// ===============================
// ABRIR MODAL EDITAR ÚLTIMO REGISTRO
// ===============================
function abrirModalEditarUltimo() {
    const placaVal = document.getElementById("placa")?.value;
    if (!placaVal) {
        alert("❌ Seleccione primero un vehículo para editar su último registro.");
        return;
    }
    fetch(`${API_URL}/registros`)
        .then(res => res.json())
        .then(data => {
            const registrosPlaca = data.filter(r => r.placa === placaVal);
            if (registrosPlaca.length === 0) {
                alert("❌ No hay registros para esta placa.");
                return;
            }
            // data viene ORDER BY id DESC, así que el primero es el más reciente
            const ultimo = registrosPlaca[0];
            abrirModalEditar(ultimo);
        })
        .catch(() => alert("❌ Error al obtener los registros."));
}

// ===============================
// CARGAR REGISTROS EN TABLA
// ===============================
function cargarRegistros() {
    fetch(`${API_URL}/registros`)
        .then(res => res.json())
        .then(data => {
            window._todosLosRegistros = data || [];
            renderTablaRegistros(window._todosLosRegistros);
        })
        .catch(() => {
            document.getElementById("tablaRegistros").innerHTML =
                '<tr><td colspan="14" style="text-align:center;color:red;padding:20px;">❌ Error al cargar los registros</td></tr>';
        });
}

function filtrarTablaRegistros() {
    const porPlaca = (document.getElementById('buscadorPlaca')?.value || '').toLowerCase().trim();
    const porVale  = (document.getElementById('buscadorVale')?.value  || '').toLowerCase().trim();
    const todos    = window._todosLosRegistros || [];
    const filtrados = todos.filter(r => {
        const coincidePlaca = !porPlaca || (r.placa        || '').toLowerCase().includes(porPlaca);
        const coincideVale  = !porVale  || (r.numero_vale  || '').toLowerCase().includes(porVale);
        return coincidePlaca && coincideVale;
    });
    renderTablaRegistros(filtrados);
}

function renderTablaRegistros(data) {
            const tabla = document.getElementById("tablaRegistros");
            tabla.innerHTML = "";

            if (!data || data.length === 0) {
                tabla.innerHTML = '<tr><td colspan="14" style="text-align:center;padding:20px;">📭 No hay registros para mostrar</td></tr>';
                const contador = document.getElementById('contadorRegistros');
                if (contador) contador.textContent = '0 registros';
                return;
            }

            const contador = document.getElementById('contadorRegistros');
            if (contador) contador.textContent = `${data.length} registro${data.length !== 1 ? 's' : ''}`;

            data.forEach(registro => {
                const fila       = document.createElement('tr');
                const esInicio   = !registro.galones || Number(registro.galones) === 0;
                const habilitado = registro.habilitado !== 0; // 1 o undefined → activo

                // Estilo según habilitado/deshabilitado
                let estilo;
                if (!habilitado) {
                    estilo = 'style="background-color:#9ca3af;color:#374151;text-decoration:line-through;opacity:0.7;"';
                } else {
                    estilo = esInicio
                        ? 'style="background-color:#1d4ed8;color:#fff;font-style:italic;"'
                        : 'style="background-color:#2563eb;color:#fff;"';
                }

                const tipoLabel      = registro.tipo_ingreso ? formatearTipoIngreso(registro.tipo_ingreso) : '—';
                const destinosConcat = [
                    registro.destino_1, registro.destino_2, registro.destino_3,
                    registro.destino_4, registro.destino_5, registro.destino_6
                ].filter(d => d && d !== '—').join(' / ') || '—';

                const btnToggleLabel = habilitado ? '🔴 Borrar' : '🟢 Habilitar';
                const btnToggleStyle = habilitado
                    ? 'background:#dc2626;color:#fff;border:none;padding:3px 7px;border-radius:4px;cursor:pointer;font-size:11px;'
                    : 'background:#16a34a;color:#fff;border:none;padding:3px 7px;border-radius:4px;cursor:pointer;font-size:11px;';

                fila.innerHTML = `
                    <td ${estilo}>${registro.placa            || 'N/A'}</td>
                    <td ${estilo}>${Number(registro.km_inicial).toLocaleString()}</td>
                    <td ${estilo}>${Number(registro.km_actual).toLocaleString()}</td>
                    <td ${estilo}>${esInicio ? '—' : Number(registro.distancia  || 0).toLocaleString()}</td>
                    <td ${estilo}>${esInicio ? '—' : Number(registro.galones).toFixed(2)}</td>
                    <td ${estilo}>${esInicio ? '— (Inicio)' : Number(registro.rendimiento).toFixed(2) + ' km/gal'}</td>
                    <td ${estilo}>${registro.numero_vale      || '—'}</td>
                    <td ${estilo}>${registro.numero_factura   || '—'}</td>
                    <td ${estilo}>${esInicio ? '—' : 'Q ' + Number(registro.monto).toFixed(2)}</td>
                    <td ${estilo}>${tipoLabel}</td>
                    <td ${estilo}>${registro.usuario_nombre   || '—'}</td>
                    <td ${estilo}>${registro.proyecto         || '—'}</td>
                    <td ${estilo}>${destinosConcat}</td>
                    <td style="text-align:center;white-space:nowrap;vertical-align:middle;">
                        <button class="btn-edit-registro"
                            onclick='abrirModalEditar(${JSON.stringify(registro).replace(/'/g, "&#39;")})'
                            ${!habilitado ? 'disabled title="Habilita el registro para editarlo"' : ''}>
                            ✏️ Editar
                        </button>
                        <button style="${btnToggleStyle}margin-left:4px;"
                            onclick="toggleHabilitadoRegistro(${registro.id}, ${habilitado ? 1 : 0})">
                            ${btnToggleLabel}
                        </button>
                    </td>
                `;
                tabla.appendChild(fila);
            });
}

// ===============================
// HABILITAR / DESHABILITAR REGISTRO
// ===============================
function toggleHabilitadoRegistro(id, estadoActual) {
    const accion = estadoActual === 1 ? 'borrar' : 'habilitar';
    if (!confirm(`¿Desea ${accion} este registro?\n\nLos registros deshabilitados no aparecen en reportes ni cálculos.`)) return;

    fetch(`${API_URL}/registros/${id}/habilitado`, { method: 'PATCH' })
        .then(res => res.json())
        .then(data => {
            cargarRegistros(); // refresca la tabla
        })
        .catch(err => {
            alert('❌ Error al cambiar el estado del registro');
            console.error(err);
        });
}

// ===============================
// FILTROS DE INFORMES
// ===============================
function obtenerFiltros() {
    return {
        placa:       document.getElementById("filtroPlaca")?.value       || '',
        fechaInicio: document.getElementById("filtroFechaInicio")?.value || '',
        fechaFin:    document.getElementById("filtroFechaFin")?.value    || '',
        diaSemana:   document.getElementById("filtroDiaSemana")?.value   || ''
    };
}

function aplicarFiltrosYGenerarPDF() {
    const filtros = obtenerFiltros();
    const params  = [];
    if (filtros.placa)       params.push(`placa=${encodeURIComponent(filtros.placa)}`);
    if (filtros.fechaInicio) params.push(`fechaInicio=${filtros.fechaInicio}`);
    if (filtros.fechaFin)    params.push(`fechaFin=${filtros.fechaFin}`);
    if (filtros.diaSemana)   params.push(`diaSemana=${filtros.diaSemana}`);
    fetch(`${API_URL}/verificar-registros-filtros?${params.join('&')}`)
        .then(res => res.json())
        .then(data => {
            if (data.cantidad === 0) { alert("⚠️ No hay registros con esos filtros"); return; }
            window.open(`${API_URL}/informe-pdf-filtros?${params.join('&')}`, '_blank');
        })
        .catch(() => alert("Error al verificar registros"));
}

function aplicarFiltrosYGenerarExcel() {
    const filtros = obtenerFiltros();
    const params  = [];
    if (filtros.placa)       params.push(`placa=${encodeURIComponent(filtros.placa)}`);
    if (filtros.fechaInicio) params.push(`fechaInicio=${filtros.fechaInicio}`);
    if (filtros.fechaFin)    params.push(`fechaFin=${filtros.fechaFin}`);
    if (filtros.diaSemana)   params.push(`diaSemana=${filtros.diaSemana}`);
    fetch(`${API_URL}/verificar-registros-filtros?${params.join('&')}`)
        .then(res => res.json())
        .then(data => {
            if (data.cantidad === 0) { alert("⚠️ No hay registros con esos filtros"); return; }
            window.open(`${API_URL}/informe-excel-filtros?${params.join('&')}`, '_blank');
        })
        .catch(() => alert("Error al verificar registros"));
}

function limpiarFiltros() {
    ["filtroPlaca", "filtroFechaInicio", "filtroFechaFin", "filtroDiaSemana"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
}

// ===============================
// GENERAR PDF Y EXCEL SIN FILTROS
// ===============================
function generarPDF() {
    fetch(`${API_URL}/registros`)
        .then(res => res.json())
        .then(data => {
            if (data.length === 0) { alert("⚠️ No hay registros para generar el informe"); return; }
            window.open(`${API_URL}/informe-pdf`, '_blank');
        })
        .catch(() => alert("Error al generar el PDF."));
}

function generarExcel() {
    fetch(`${API_URL}/registros`)
        .then(res => res.json())
        .then(data => {
            if (data.length === 0) { alert("⚠️ No hay registros para generar el informe"); return; }
            window.open(`${API_URL}/informe-excel`, '_blank');
        })
        .catch(() => alert("Error al generar el Excel."));
}

// ===============================
// REPORTE POR CONDUCTOR
// ===============================
function obtenerFiltrosConductor() {
    return {
        piloto:      document.getElementById("filtroConductor")?.value            || '',
        fechaInicio: document.getElementById("filtroConductorFechaInicio")?.value || '',
        fechaFin:    document.getElementById("filtroConductorFechaFin")?.value    || '',
        diaSemana:   document.getElementById("filtroConductorDia")?.value         || ''
    };
}

function generarReporteConductorPDF() {
    const f = obtenerFiltrosConductor();
    const params = [];
    if (f.piloto)      params.push(`piloto=${f.piloto}`);
    if (f.fechaInicio) params.push(`fechaInicio=${f.fechaInicio}`);
    if (f.fechaFin)    params.push(`fechaFin=${f.fechaFin}`);
    if (f.diaSemana)   params.push(`diaSemana=${f.diaSemana}`);
    fetch(`${API_URL}/verificar-registros-conductor?${params.join('&')}`)
        .then(res => res.json())
        .then(data => {
            if (data.cantidad === 0) { alert("⚠️ No hay registros con esos filtros"); return; }
            window.open(`${API_URL}/reporte-conductor-pdf?${params.join('&')}`, '_blank');
        })
        .catch(() => alert("Error al verificar registros"));
}

function generarReporteConductorExcel() {
    const f = obtenerFiltrosConductor();
    const params = [];
    if (f.piloto)      params.push(`piloto=${f.piloto}`);
    if (f.fechaInicio) params.push(`fechaInicio=${f.fechaInicio}`);
    if (f.fechaFin)    params.push(`fechaFin=${f.fechaFin}`);
    if (f.diaSemana)   params.push(`diaSemana=${f.diaSemana}`);
    fetch(`${API_URL}/verificar-registros-conductor?${params.join('&')}`)
        .then(res => res.json())
        .then(data => {
            if (data.cantidad === 0) { alert("⚠️ No hay registros con esos filtros"); return; }
            window.open(`${API_URL}/reporte-conductor-excel?${params.join('&')}`, '_blank');
        })
        .catch(() => alert("Error al verificar registros"));
}

function limpiarFiltrosConductor() {
    ["filtroConductor","filtroConductorFechaInicio","filtroConductorFechaFin","filtroConductorDia"]
        .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
}

function cargarPilotosSelectFiltro() {
    fetch(`${API_URL}/pilotos`)
        .then(res => res.json())
        .then(data => {
            const sel = document.getElementById("filtroConductor");
            if (!sel) return;
            sel.innerHTML = '<option value="">Todos los conductores</option>';
            data.forEach(p => { sel.innerHTML += `<option value="${p.id}">${p.nombre}</option>`; });
        })
        .catch(err => console.error('Error cargando pilotos filtro:', err));
}

// ===============================
// LIMPIAR TODOS LOS DATOS
// ===============================
function limpiarTodosLosDatos() {
    _resetToggleKm(); // Resetear toggle a KM al limpiar
    limpiarTipoIngreso();

    ['placa','piloto','proyecto','destino2','destino3','destino4','destino5','destino6']
        .forEach(id => limpiarSearchableSelect(id));

    ['kmInicial','kmActual'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.value              = '';
        el.readOnly           = false;
        el.style.backgroundColor = '';
        el.disabled           = false;
    });

    ['galones','tipoCombustible'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.value = ''; el.disabled = false; }
    });

    ['numeroVale','numeroFactura'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.value = ''; }
    });

    const campoMonto = document.getElementById("montoQuetzales");
    if (campoMonto) { campoMonto.value = ''; campoMonto.disabled = false; campoMonto.style.backgroundColor = ''; }

    const campoRecorrido = document.getElementById("recorridoEstimado");
    if (campoRecorrido) {
        campoRecorrido.value              = '';
        campoRecorrido.disabled           = true;
        campoRecorrido.style.backgroundColor = '#f0f0f0';
        campoRecorrido.style.opacity      = '0.5';
        const gr = campoRecorrido.closest('.form-group');
        if (gr) gr.style.opacity = '0.5';
    }

    ocultarDestinosExtra();
    ocultarResumenConsumo();
    habilitarCamposVehiculo(false);
}

// ===============================
// REINICIAR FORMULARIO
// ===============================
function reiniciarFormulario() {
    _resetToggleKm(); // Resetear toggle a KM al reiniciar
    document.getElementById("placa").value = '';

    const kmInicial = document.getElementById("kmInicial");
    kmInicial.value              = '';
    kmInicial.readOnly           = false;
    kmInicial.style.backgroundColor = '';

    const campoMonto = document.getElementById("montoQuetzales");
    if (campoMonto) { campoMonto.value = ''; campoMonto.disabled = false; campoMonto.style.backgroundColor = ''; }

    const campoRecorrido = document.getElementById("recorridoEstimado");
    if (campoRecorrido) {
        campoRecorrido.value              = '';
        campoRecorrido.disabled           = true;
        campoRecorrido.style.backgroundColor = '#f0f0f0';
        campoRecorrido.style.opacity      = '0.5';
        const grupoRecorrido = campoRecorrido.closest('.form-group');
        if (grupoRecorrido) grupoRecorrido.style.opacity = '0.5';
    }

    ['placa','piloto','proyecto','destino2','destino3','destino4','destino5','destino6'].forEach(id => {
        limpiarSearchableSelect(id);
    });

    limpiarTipoIngreso();

    ocultarDestinosExtra();
    habilitarCamposVehiculo(false);
}
// ===============================
// REPORTE GERENCIA
// ===============================
function obtenerFiltrosGerencia() {
    return {
        placa:       document.getElementById("filtroGerenciaPlaca")?.value       || '',
        fechaInicio: document.getElementById("filtroGerenciaFechaInicio")?.value || '',
        fechaFin:    document.getElementById("filtroGerenciaFechaFin")?.value    || ''
    };
}

function generarReporteGerenciaPDF() {
    const f = obtenerFiltrosGerencia();
    const params = [];
    if (f.placa)       params.push(`placa=${encodeURIComponent(f.placa)}`);
    if (f.fechaInicio) params.push(`fechaInicio=${f.fechaInicio}`);
    if (f.fechaFin)    params.push(`fechaFin=${f.fechaFin}`);
    const qs = params.length ? '?' + params.join('&') : '';
    fetch(`${API_URL}/verificar-registros-gerencia${qs}`)
        .then(res => res.json())
        .then(data => {
            if (data.error)    { alert("❌ Error del servidor: " + data.error); return; }
            if (Number(data.cantidad) === 0) { alert("⚠️ No hay registros con esos filtros"); return; }
            window.location.href = `${API_URL}/reporte-gerencia-pdf${qs}`;
        })
        .catch(err => alert("❌ Error al conectar con el servidor: " + err));
}

function generarReporteGerenciaExcel() {
    const f = obtenerFiltrosGerencia();
    const params = [];
    if (f.placa)       params.push(`placa=${encodeURIComponent(f.placa)}`);
    if (f.fechaInicio) params.push(`fechaInicio=${f.fechaInicio}`);
    if (f.fechaFin)    params.push(`fechaFin=${f.fechaFin}`);
    const qs = params.length ? '?' + params.join('&') : '';
    fetch(`${API_URL}/verificar-registros-gerencia${qs}`)
        .then(res => res.json())
        .then(data => {
            if (data.error)    { alert("❌ Error del servidor: " + data.error); return; }
            if (Number(data.cantidad) === 0) { alert("⚠️ No hay registros con esos filtros"); return; }
            window.location.href = `${API_URL}/reporte-gerencia-excel${qs}`;
        })
        .catch(err => alert("❌ Error al conectar con el servidor: " + err));
}

function limpiarFiltrosGerencia() {
    ["filtroGerenciaPlaca", "filtroGerenciaFechaInicio", "filtroGerenciaFechaFin"]
        .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
}

function cargarPlacasSelectGerencia() {
    fetch(`${API_URL}/catalogos`)
        .then(res => res.json())
        .then(data => {
            const sel = document.getElementById("filtroGerenciaPlaca");
            if (!sel) return;
            sel.innerHTML = '<option value="">Todas las placas</option>';
            (data.placas || []).forEach(p => {
                sel.innerHTML += `<option value="${p.numero}">${p.numero}</option>`;
            });
        })
        .catch(err => console.error('Error cargando placas filtro gerencia:', err));
}

// ===============================
// REPORTE POR PROYECTO
// ===============================
function obtenerFiltrosProyecto() {
    return {
        placa:       document.getElementById("filtroProyectoPlaca")?.value       || '',
        proyecto_id: document.getElementById("filtroProyecto")?.value            || '',
        fechaInicio: document.getElementById("filtroProyectoFechaInicio")?.value || '',
        fechaFin:    document.getElementById("filtroProyectoFechaFin")?.value    || '',
        diaSemana:   document.getElementById("filtroProyectoDia")?.value         || ''
    };
}

function generarReporteProyectoPDF() {
    const f = obtenerFiltrosProyecto();
    const params = [];
    if (f.placa)       params.push(`placa=${encodeURIComponent(f.placa)}`);
    if (f.proyecto_id) params.push(`proyecto_id=${encodeURIComponent(f.proyecto_id)}`);
    if (f.fechaInicio) params.push(`fechaInicio=${f.fechaInicio}`);
    if (f.fechaFin)    params.push(`fechaFin=${f.fechaFin}`);
    if (f.diaSemana)   params.push(`diaSemana=${f.diaSemana}`);
    const qs = params.length ? '?' + params.join('&') : '';
    window.location.href = `${API_URL}/reporte-proyecto-pdf${qs}`;
}

function generarReporteProyectoExcel() {
    const f = obtenerFiltrosProyecto();
    const params = [];
    if (f.placa)       params.push(`placa=${encodeURIComponent(f.placa)}`);
    if (f.proyecto_id) params.push(`proyecto_id=${encodeURIComponent(f.proyecto_id)}`);
    if (f.fechaInicio) params.push(`fechaInicio=${f.fechaInicio}`);
    if (f.fechaFin)    params.push(`fechaFin=${f.fechaFin}`);
    if (f.diaSemana)   params.push(`diaSemana=${f.diaSemana}`);
    const qs = params.length ? '?' + params.join('&') : '';
    window.location.href = `${API_URL}/reporte-proyecto-excel${qs}`;
}

function limpiarFiltrosProyecto() {
    ["filtroProyectoPlaca", "filtroProyecto", "filtroProyectoFechaInicio", "filtroProyectoFechaFin", "filtroProyectoDia"]
        .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
}

function cargarPlacasSelectProyecto() {
    fetch(`${API_URL}/catalogos`)
        .then(res => res.json())
        .then(data => {
            const sel = document.getElementById("filtroProyectoPlaca");
            if (!sel) return;
            sel.innerHTML = '<option value="">Todas las placas</option>';
            (data.placas || []).forEach(p => {
                sel.innerHTML += `<option value="${p.numero}">${p.numero}</option>`;
            });
        })
        .catch(err => console.error('Error cargando placas filtro proyecto:', err));
}

// ===============================
// CONSUMO SEMANAL — SOLID: solo funciones nuevas, nada modificado
// ===============================

function obtenerFiltrosSemanal() {
    return {
        placa:       document.getElementById('filtroSemanalPlaca')?.value       || '',
        piloto_id:   document.getElementById('filtroSemanalPiloto')?.value      || '',
        fechaInicio: document.getElementById('filtroSemanalFechaInicio')?.value || '',
        fechaFin:    document.getElementById('filtroSemanalFechaFin')?.value    || '',
        diaSemana:   document.getElementById('filtroSemanalDia')?.value         || '',
    };
}

function generarReporteSemanalPDF() {
    const f = obtenerFiltrosSemanal();
    const params = new URLSearchParams();
    if (f.placa)       params.set('placa',       f.placa);
    if (f.piloto_id)   params.set('piloto_id',   f.piloto_id);
    if (f.fechaInicio) params.set('fechaInicio', f.fechaInicio);
    if (f.fechaFin)    params.set('fechaFin',    f.fechaFin);
    if (f.diaSemana)   params.set('diaSemana',   f.diaSemana);
    window.open(`${API_URL}/reporte-semanal-pdf?${params.toString()}`, '_blank');
}

function generarReporteSemanalExcel() {
    const f = obtenerFiltrosSemanal();
    const params = new URLSearchParams();
    if (f.placa)       params.set('placa',       f.placa);
    if (f.piloto_id)   params.set('piloto_id',   f.piloto_id);
    if (f.fechaInicio) params.set('fechaInicio', f.fechaInicio);
    if (f.fechaFin)    params.set('fechaFin',    f.fechaFin);
    if (f.diaSemana)   params.set('diaSemana',   f.diaSemana);
    window.open(`${API_URL}/reporte-semanal-excel?${params.toString()}`, '_blank');
}

function limpiarFiltrosSemanal() {
    ['filtroSemanalPlaca', 'filtroSemanalPiloto', 'filtroSemanalFechaInicio',
     'filtroSemanalFechaFin', 'filtroSemanalDia']
        .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
}

function cargarSelectsSemanal() {
    fetch(`${API_URL}/catalogos`)
        .then(res => res.json())
        .then(data => {
            const selPlaca = document.getElementById('filtroSemanalPlaca');
            if (selPlaca) {
                selPlaca.innerHTML = '<option value="">Todas las placas</option>';
                (data.placas || []).forEach(p => {
                    selPlaca.innerHTML += `<option value="${p.numero}">${p.numero}</option>`;
                });
            }
            const selPiloto = document.getElementById('filtroSemanalPiloto');
            if (selPiloto) {
                selPiloto.innerHTML = '<option value="">Todos los pilotos</option>';
                (data.pilotos || []).forEach(p => {
                    selPiloto.innerHTML += `<option value="${p.id}">${p.nombre}</option>`;
                });
            }
        })
        .catch(err => console.error('Error cargando selects semanal:', err));
}

function cargarProyectosSelectFiltro() {
    fetch(`${API_URL}/proyectos`)
        .then(res => res.json())
        .then(data => {
            const sel = document.getElementById("filtroProyecto");
            if (!sel) return;
            sel.innerHTML = '<option value="">Todos los proyectos</option>';
            data.forEach(p => {
                sel.innerHTML += `<option value="${p.id}">${p.nombre}</option>`;
            });
        })
        .catch(err => console.error('Error cargando proyectos filtro:', err));
}