// ===============================
// CONFIGURACIÓN
// ===============================
const API_URL = 'http://192.227.100.210:3000';

let editingId = null;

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
// ===============================
// TERMINAR RECORRIDO
// ===============================
function terminarRecorrido() {
    const placaVal   = document.getElementById('placa')?.value;
    const usuarioId  = sessionStorage.getItem('usuarioId');
    if (!placaVal) { alert('❌ Seleccione un vehículo primero.'); return; }

    fetch(`${API_URL}/registros`)
        .then(res => res.json())
        .then(data => {
            const registrosPlaca = data
                .filter(r => r.placa === placaVal)
                .sort((a, b) => b.id - a.id);

            // Analizar estado del ciclo
            let cicloAbierto = false;
            for (const r of registrosPlaca) {
                if (r.tipo_ingreso === 'ultimo_ingreso' || r.tipo_ingreso === 'ingreso_adicional') { cicloAbierto = false; break; }
                if (r.tipo_ingreso === 'primer_ingreso') { cicloAbierto = true; break; }
            }

            if (!cicloAbierto) {
                alert(`⚠️ La placa ${placaVal} no tiene un recorrido abierto.\nDebe hacer un Primer Ingreso antes de terminar.`);
                return;
            }

            // ── Cerrar ciclo automáticamente desde cualquier ingreso ──
            if (cicloAbierto) {
                if (!confirm(`¿Desea terminar el recorrido de la placa ${placaVal}?\nSe cerrará automáticamente con el último km registrado.`)) return;

                // Deshabilitar botón guardar y limpiar formulario ANTES del POST
                // para evitar que el usuario guarde el ingreso intermedio actual por error
                const btnGuardar = document.querySelector('button[onclick="guardar()"]');
                if (btnGuardar) { btnGuardar.disabled = true; btnGuardar.textContent = '⏳ Terminando...'; }
                document.querySelectorAll('#tablaTipoIngreso tr').forEach(f => f.classList.remove('seleccionado'));
                document.querySelectorAll('#tablaTipoIngreso input[type=radio]').forEach(r => { r.checked = false; });
                limpiarTodosLosDatos();

                fetch(`${API_URL}/terminar-recorrido`, {
                    method:  'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body:    JSON.stringify({ placa: placaVal, usuarioId })
                })
                .then(res => res.json())
                .then(result => {
                    if (btnGuardar) { btnGuardar.disabled = false; btnGuardar.textContent = 'Guardar Registro'; }
                    if (result.mensaje && result.mensaje.includes('✅')) {
                        alert(`✅ Recorrido de ${placaVal} terminado correctamente.`);
                        const selectPlaca = document.getElementById('placa');
                        if (selectPlaca) {
                            selectPlaca.value = '';
                            const displayPlaca = document.querySelector('.searchable-display');
                            if (displayPlaca) displayPlaca.textContent = '— Seleccione un vehículo —';
                        }
                        aplicarLogicaCamposPorTipoIngreso(null);
                        cargarRegistros();
                    } else {
                        alert(`❌ ${result.mensaje}`);
                    }
                })
                .catch(() => {
                    if (btnGuardar) { btnGuardar.disabled = false; btnGuardar.textContent = 'Guardar Registro'; }
                    alert('Error al terminar el recorrido.');
                });
                return;
            }

        })
        .catch(() => alert('Error al verificar el estado del recorrido.'));
}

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
                // Ciclo cerrado con 3° Último o 4° Adicional (ambos son cierre válido)
                if (r.tipo_ingreso === 'ultimo_ingreso' || r.tipo_ingreso === 'ingreso_adicional') { tienePrimeroAbierto = false; break; }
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
        `Debe registrar un <strong>3° Último Ingreso</strong> (o un 4° Adicional) antes de iniciar un nuevo ciclo.`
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

        // ── kmInicial: bloqueado igual que kmActual en primer_ingreso ──
        const campoKmInicialP = document.getElementById("kmInicial");
        if (campoKmInicialP) {
            campoKmInicialP.readOnly = true;
            campoKmInicialP.disabled = false;
            campoKmInicialP.classList.add('km-bloqueado');
            campoKmInicialP.style.opacity = '1';
        }

        const campoKmActualP = document.getElementById("kmActual");
        if (campoKmActualP) {
            campoKmActualP.readOnly = true;
            campoKmActualP.disabled = false;
            campoKmActualP.classList.add('km-bloqueado');
            campoKmActualP.style.opacity = '1';
            // Sincronizar valor: leer de kmInicial si ya tiene valor
            const kmInicialVal = document.getElementById("kmInicial")?.value;
            if (kmInicialVal !== undefined && kmInicialVal !== '') {
                campoKmActualP.value = kmInicialVal;
            } else {
                const placaVal = document.getElementById("placa")?.value;
                if (placaVal) {
                    fetch(`${API_URL}/ultimo-km/${placaVal}`)
                        .then(r => r.json())
                        .then(data => {
                            const km = data.km !== null ? data.km : 0;
                            if (campoKmInicialP) {
                                campoKmInicialP.value = km;
                                campoKmInicialP.readOnly = true;
                                campoKmInicialP.classList.add('km-bloqueado');
                            }
                            campoKmActualP.value = km;
                        })
                        .catch(() => {});
                }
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

    } else if (tipo === 'ingreso_intermedio' || tipo === 'ultimo_ingreso' || tipo === 'ingreso_adicional') {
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
            campoKmActual.disabled = false;
            campoKmActual.readOnly = false;
            campoKmActual.classList.remove('km-bloqueado');
            campoKmActual.style.opacity = '1';
        }
        // Desbloquear kmInicial también
        const campoKmInicialX = document.getElementById("kmInicial");
        if (campoKmInicialX) campoKmInicialX.classList.remove('km-bloqueado');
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

            // ── 2. km_actual: tomar del registro más reciente con km válido ──
            const conGalones = registrosPlaca.filter(r =>
                (r.tipo_ingreso === 'primer_ingreso' || r.tipo_ingreso === 'ingreso_intermedio' ||
                 r.tipo_ingreso === 'ultimo_ingreso'  || r.tipo_ingreso === 'ingreso_adicional') &&
                r.galones && Number(r.galones) > 0
            );
            const conKm = registrosPlaca.filter(r => r.km_actual != null);
            const ultimoConKm = conKm.length > 0 ? conKm[0] : null;

            if (ultimoConKm) {
                const campoKmActual = document.getElementById("kmActual");
                if (campoKmActual) {
                    campoKmActual.disabled              = false;
                    campoKmActual.readOnly              = false;
                    campoKmActual.value                 = ultimoConKm.km_actual;
                    campoKmActual.style.backgroundColor = '';
                    campoKmActual.style.opacity         = '1';
                    campoKmActual.style.cursor          = '';
                    campoKmActual.removeAttribute('disabled');
                    campoKmActual.removeAttribute('readonly');
                }
            }

            // Galones y tipo combustible: del último registro que tenga galones
            if (conGalones.length > 0) {
                const ultimo = conGalones[0];
                const campoGalones = document.getElementById("galones");
                if (campoGalones) {
                    campoGalones.disabled              = false;
                    campoGalones.value                 = Number(ultimo.galones).toFixed(2);
                    campoGalones.style.backgroundColor = '';
                    campoGalones.style.opacity         = '1';
                }

                if (ultimo.tipo_combustible_id) {
                    const campoTipoC = document.getElementById("tipoCombustible");
                    if (campoTipoC) {
                        campoTipoC.value                 = ultimo.tipo_combustible_id;
                        campoTipoC.disabled              = false;
                        campoTipoC.style.backgroundColor = '';
                        campoTipoC.style.opacity         = '1';
                    }
                }

                console.log(`✅ km/galones/combustible cargados | km_actual: ${ultimo.km_actual} | galones: ${ultimo.galones} | tipo_combustible_id: ${ultimo.tipo_combustible_id}`);
            }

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
        'ultimo_ingreso':     '3° Ultimo Ingreso',
        'ingreso_adicional':  '4° Ingreso Adicional'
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
    cargarSelectsProyecto();
    testearConexion();

    aplicarLogicaCamposPorTipoIngreso(null);

    document.getElementById("placa").addEventListener("change", function() {
        const tipo = getTipoIngreso();
        cargarDatosVehiculo(this.value);
        verificarPrimerIngresoAbierto(this.value);
        if (tipo === 'ingreso_intermedio' || tipo === 'ultimo_ingreso' || tipo === 'ingreso_adicional') {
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
    fetch(`${API_URL}/pilotos`)
        .then(res => res.json())
        .then(data => {
            const tbody = document.getElementById('tablaPilotos');
            if (!tbody) return;
            tbody.innerHTML = '';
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
            const spanP = document.getElementById('totalPilotos');
            if (spanP) spanP.textContent = data.length;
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
    fetch(`${API_URL}/placas`)
        .then(res => res.json())
        .then(data => {
            const tbody = document.getElementById('tablaPlacas');
            if (!tbody) return;
            tbody.innerHTML = '';
            if (data.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;">No hay placas registradas</td></tr>';
                return;
            }
            data.forEach(placa => {
                const fila = document.createElement('tr');
                fila.innerHTML = `
                    <td>${placa.id}</td>
                    <td>${placa.numero}</td>
                    <td>${placa.descripcion || '—'}</td>
                    <td>${placa.tipo_nombre || 'N/A'}</td>
                    <td>${placa.consumo_estimado != null ? placa.consumo_estimado : '—'}</td>
                    <td>${placa.tonelaje != null ? placa.tonelaje : '—'}</td>
                    <td class="acciones-cell">
                        <button onclick="editarPlaca(${placa.id})" class="btn-edit">✏️ Editar</button>
                        <button onclick="eliminarPlaca(${placa.id})" class="btn-delete">🗑️ Eliminar</button>
                    </td>`;
                tbody.appendChild(fila);
            });
            const spanPl = document.getElementById('totalPlacas');
            if (spanPl) spanPl.textContent = data.length;
        });
}

function guardarPlaca() {
    const numero      = document.getElementById('placaNumero').value.trim();
    const tipo_id     = document.getElementById('placaTipo').value;
    const descripcion = document.getElementById('placaDescripcion').value.trim() || null;
    const consumo     = document.getElementById('placaConsumo').value;
    const tonelaje    = document.getElementById('placaTonelaje').value;
    if (!numero || !tipo_id) { alert('❌ El número de placa y el tipo son requeridos'); return; }
    const url    = editingId ? `${API_URL}/placas/${editingId}` : `${API_URL}/placas`;
    const method = editingId ? 'PUT' : 'POST';
    const body   = { numero, tipo_id: parseInt(tipo_id), descripcion,
                     consumo_estimado: consumo ? parseFloat(consumo) : null,
                     tonelaje: tonelaje ? parseFloat(tonelaje) : null };
    fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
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
            document.getElementById('placaId').value          = placa.id;
            document.getElementById('placaNumero').value      = placa.numero;
            document.getElementById('placaTipo').value        = placa.tipo_id;
            document.getElementById('placaDescripcion').value = placa.descripcion || '';
            document.getElementById('placaConsumo').value     = placa.consumo_estimado != null ? placa.consumo_estimado : '';
            document.getElementById('placaTonelaje').value    = placa.tonelaje != null ? placa.tonelaje : '';
            editingId = id;
            // Scroll al formulario para que el usuario vea los campos cargados
            const form = document.querySelector('#modalPlaca .modal-form');
            if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    document.getElementById('placaId').value          = '';
    document.getElementById('placaNumero').value      = '';
    document.getElementById('placaTipo').value        = '';
    document.getElementById('placaDescripcion').value = '';
    document.getElementById('placaConsumo').value     = '';
    document.getElementById('placaTonelaje').value    = '';
    editingId = null;
}

// ===============================
// PROYECTOS
// ===============================
function cargarProyectos() {
    fetch(`${API_URL}/proyectos`)
        .then(res => res.json())
        .then(data => {
            const tbody = document.getElementById('tablaProyectos');
            if (!tbody) return;
            tbody.innerHTML = '';
            if (data.length === 0) {
                tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">No hay proyectos registrados</td></tr>';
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
            const spanPr = document.getElementById('totalProyectos');
            if (spanPr) spanPr.textContent = data.length;
        });
}

function guardarProyecto() {
    const codigo      = document.getElementById('proyectoCodigo').value.trim();
    const nombre      = document.getElementById('proyectoNombre').value.trim();
    const kilometraje = document.getElementById('proyectoKilometraje').value;
    if (!codigo) { alert('❌ El código del proyecto es requerido'); return; }
    if (!nombre) { alert('❌ El nombre del proyecto es requerido'); return; }
    const url    = editingId ? `${API_URL}/proyectos/${editingId}` : `${API_URL}/proyectos`;
    const method = editingId ? 'PUT' : 'POST';
    const body   = { codigo_proyecto: codigo, nombre,
                     kilometraje: kilometraje ? parseFloat(kilometraje) : null };
    fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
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
            document.getElementById('proyectoId').value          = proyecto.id;
            document.getElementById('proyectoCodigo').value      = proyecto.codigo_proyecto || '';
            document.getElementById('proyectoNombre').value      = proyecto.nombre;
            document.getElementById('proyectoKilometraje').value = proyecto.kilometraje != null ? proyecto.kilometraje : '';
            editingId = id;
            const form = document.querySelector('#modalProyecto .modal-form');
            if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
    document.getElementById('proyectoId').value          = '';
    document.getElementById('proyectoCodigo').value      = '';
    document.getElementById('proyectoKilometraje').value = '';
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
            const kmInicial  = document.getElementById("kmInicial");
            const tipoActual = getTipoIngreso();

            const kmPrevio = data.km; // null = placa nueva, número = km real

            if (tipoActual === 'primer_ingreso') {
                // Bloqueado igual que kmActual — muestra el último km registrado
                kmInicial.value                 = kmPrevio !== null ? kmPrevio : 0;
                kmInicial.readOnly = true;
                kmInicial.disabled = false;
                kmInicial.classList.add('km-bloqueado');
                kmInicial.style.opacity = '1';
            } else if (kmPrevio !== null) {
                // Otros tipos: bloqueado con el último km guardado
                kmInicial.value = kmPrevio;
                kmInicial.readOnly = true;
                kmInicial.disabled = false;
                kmInicial.classList.add('km-bloqueado');
                kmInicial.style.opacity = '1';
            } else {
                // Placa nueva sin registros — editable
                kmInicial.value                 = '';
                kmInicial.readOnly              = false;
                kmInicial.classList.remove('km-bloqueado');
                kmInicial.style.backgroundColor = '';
            }

            // ✅ kmActual en primer_ingreso = mismo valor que kmInicial
            const campoKmActual = document.getElementById("kmActual");
            if (campoKmActual && tipoActual === 'primer_ingreso') {
                campoKmActual.value                 = kmInicial.value;
                campoKmActual.readOnly = true;
                campoKmActual.disabled = false;
                campoKmActual.classList.add('km-bloqueado');
                campoKmActual.style.opacity = '1';
            }

            habilitarCamposVehiculo(true);

            const campoMonto = document.getElementById("montoQuetzales");
            if (campoMonto) {
                campoMonto.disabled             = false;
                campoMonto.value                = '';
                campoMonto.style.backgroundColor = '';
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
    const idsCampos = ["kmActual", "galones", "tipoCombustible"];
    idsCampos.forEach(id => {
        const campo = document.getElementById(id);
        if (campo) {
            campo.disabled = !habilitar;
            if (!habilitar) campo.value = '';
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
    const kmInicial       = document.getElementById("kmInicial").value;
    const kmActual        = document.getElementById("kmActual").value;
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
    if (!kmInicial && kmInicial !== '0') return alert("❌ El kilometraje inicial es requerido");
    if (!kmActual  && kmActual  !== '0') return alert("❌ Por favor ingrese el kilometraje actual");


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
    const kmInicial = document.getElementById("kmInicial").value;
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
            // Guardar todos los registros para el buscador
            window._todosLosRegistros = data || [];
            renderTablaRegistros(window._todosLosRegistros);
        })
        .catch(err => console.error('Error cargando registros:', err));
}

function filtrarTablaRegistros() {
    const busqueda = (document.getElementById('buscadorPlaca')?.value || '').toLowerCase().trim();
    const todos = window._todosLosRegistros || [];
    const filtrados = busqueda
        ? todos.filter(r => (r.placa || '').toLowerCase().includes(busqueda))
        : todos;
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
                const fila     = document.createElement('tr');
                const esInicio = !registro.galones || Number(registro.galones) === 0;
                const estilo = esInicio ? 'style="background-color:#1d4ed8;color:#fff;font-style:italic;"' : 'style="background-color:#2563eb;color:#fff;"';
                const tipoLabel = registro.tipo_ingreso ? formatearTipoIngreso(registro.tipo_ingreso) : '—';
                const destinosConcat = [
                    registro.destino_1, registro.destino_2, registro.destino_3,
                    registro.destino_4, registro.destino_5, registro.destino_6
                ].filter(d => d && d !== '—').join(' / ') || '—';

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
                    <td style="text-align:center;white-space:nowrap;">
                        <button class="btn-edit-registro"
                            onclick='abrirModalEditar(${JSON.stringify(registro).replace(/'/g, "&#39;")})'>
                            ✏️ Editar
                        </button>
                    </td>
                `;
                tabla.appendChild(fila);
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

function aplicarFiltrosYGenerarPDF3() {
    const filtros = obtenerFiltros();
    const params  = [];
    if (filtros.placa)       params.push(`placa=${encodeURIComponent(filtros.placa)}`);
    if (filtros.fechaInicio) params.push(`fechaInicio=${filtros.fechaInicio}`);
    if (filtros.fechaFin)    params.push(`fechaFin=${filtros.fechaFin}`);
    if (filtros.diaSemana)   params.push(`diaSemana=${filtros.diaSemana}`);
    fetch(`${API_URL}/verificar-registros-filtros?${params.join('&')}`)
        .then(res => res.json())
        .then(data => {
            if (data.cantidad === 0) { alert('⚠️ No hay registros con esos filtros'); return; }
            window.open(`${API_URL}/informe-pdf-filtros-v3?${params.join('&')}`, '_blank');
        })
        .catch(() => alert('Error al verificar registros'));
}

function aplicarFiltrosYGenerarPDF2() {
    const filtros = obtenerFiltros();
    const params  = [];
    if (filtros.placa)       params.push(`placa=${encodeURIComponent(filtros.placa)}`);
    if (filtros.fechaInicio) params.push(`fechaInicio=${filtros.fechaInicio}`);
    if (filtros.fechaFin)    params.push(`fechaFin=${filtros.fechaFin}`);
    if (filtros.diaSemana)   params.push(`diaSemana=${filtros.diaSemana}`);
    fetch(`${API_URL}/verificar-registros-filtros?${params.join('&')}`)
        .then(res => res.json())
        .then(data => {
            if (data.cantidad === 0) { alert('⚠️ No hay registros con esos filtros'); return; }
            window.open(`${API_URL}/informe-pdf-filtros-v2?${params.join('&')}`, '_blank');
        })
        .catch(() => alert('Error al verificar registros'));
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

// ===============================
// REPORTE POR PROYECTO
// ===============================
function cargarSelectsProyecto() {
    fetch(`${API_URL}/catalogos`)
        .then(res => res.json())
        .then(data => {
            // Placas
            const selPlaca = document.getElementById('filtroProyectoPlaca');
            if (selPlaca) {
                selPlaca.innerHTML = '<option value="">Todas las placas</option>';
                (data.placas || []).forEach(p => {
                    selPlaca.innerHTML += `<option value="${p.numero}">${p.numero}</option>`;
                });
            }
            // Proyectos
            const selProy = document.getElementById('filtroProyecto');
            if (selProy) {
                selProy.innerHTML = '<option value="">Todos los proyectos</option>';
                (data.proyectos || []).forEach(p => {
                    selProy.innerHTML += `<option value="${p.id}">${p.codigo_proyecto ? p.codigo_proyecto + ' — ' : ''}${p.nombre}</option>`;
                });
            }
        })
        .catch(err => console.error('Error cargando selects proyecto:', err));
}

function generarReporteProyectoPDF() {
    const params = obtenerFiltrosProyecto();
    fetch(`${API_URL}/verificar-registros-filtros?${params}`)
        .then(res => res.json())
        .then(data => {
            if (data.cantidad === 0) { alert('⚠️ No hay registros con esos filtros'); return; }
            window.open(`${API_URL}/reporte-proyecto-pdf?${params}`, '_blank');
        })
        .catch(() => alert('Error al verificar registros'));
}

function generarReporteProyectoExcel() {
    const params = obtenerFiltrosProyecto();
    fetch(`${API_URL}/verificar-registros-filtros?${params}`)
        .then(res => res.json())
        .then(data => {
            if (data.cantidad === 0) { alert('⚠️ No hay registros con esos filtros'); return; }
            window.open(`${API_URL}/reporte-proyecto-excel?${params}`, '_blank');
        })
        .catch(() => alert('Error al verificar registros'));
}

function obtenerFiltrosProyecto() {
    const params = [];
    const placa      = document.getElementById('filtroProyectoPlaca')?.value;
    const proyecto   = document.getElementById('filtroProyecto')?.value;
    const fechaInicio= document.getElementById('filtroProyectoFechaInicio')?.value;
    const fechaFin   = document.getElementById('filtroProyectoFechaFin')?.value;
    const dia        = document.getElementById('filtroProyectoDia')?.value;
    if (placa)       params.push(`placa=${encodeURIComponent(placa)}`);
    if (proyecto)    params.push(`proyecto_id=${encodeURIComponent(proyecto)}`);
    if (fechaInicio) params.push(`fechaInicio=${fechaInicio}`);
    if (fechaFin)    params.push(`fechaFin=${fechaFin}`);
    if (dia)         params.push(`diaSemana=${dia}`);
    return params.join('&');
}

function limpiarFiltrosProyecto() {
    ['filtroProyectoPlaca','filtroProyecto',
     'filtroProyectoFechaInicio','filtroProyectoFechaFin','filtroProyectoDia']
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