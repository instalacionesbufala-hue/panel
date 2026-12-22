// «Reparto» (encargo #71; spec de planificación diaria v1.1, RF-008 a RF-011, RF-026 y RF-027; plan, apartados 5 a 7).
// Tablero de un día: una columna por equipo con su barra de capacidad y las tarjetas de obra, más «Sin asignar y avisos».
// La propuesta la calcula el backend (Reparto.gs) y la publica Supabase.gs (reparto:dias y reparto:<fecha>).
// Aquí solo se enseña y se retoca: al arrastrar una obra, las reglas del día se comprueban en pantalla y lo que se
// pasa queda en rojo, pero se permite (RF-009). Los cambios de equipo se quedan en esta pantalla hasta los botones de
// aceptar (T018). Las correcciones de datos (rpCorregir), el motivo de una diferencia (rpMotivo) y el recálculo
// (rpRecalcular) sí van al backend.
// Enlace directo a un día: ?dia=AAAA-MM-DD#reparto. Con ?ejemplo=1, datos de ejemplo (nunca toca el sistema real).
// v50 (T018 y T023): botones «Aceptar obra / equipo / día» → rpAceptar {fecha, obras:[{num, uuid, equipo, motivo?}]}
// (plan, apartado 6), con el estado en cada tarjeta (propuesta → aceptada → en calendario → en ESBRAIN, o error), y
// botón «Pedir cambios a Claude»: copia el reparto del día en texto y abre el proyecto en claude.ai.
// v51 (T021 y T022): franja «Plantilla del día» con las sugerencias del backend (SUGERENCIA CAMBIO, JSON para el guardado
// de Unidades: cambio puntual con panelGuardarConfig y después rpRecalcular) y botón «Preparar correo a ESMOVE» para las
// obras marcadas RETIRAR (rpBorradorRetirada: deja un borrador en Gmail, nunca lo envía).
// v52: cada tarjeta enseña MOTIVO (por qué la propone el backend, RF-005) y «Registrar una ausencia» abre Ausencias con
// el día ya puesto (?ausencia=AAAA-MM-DD#ausencias).
// v53: un turno con candado en ESBRAIN ocupado por la propia obra (venía de ese equipo) ya no es aviso: se informa
// «✓ asignada en ESBRAIN a este equipo» (César, 11/12).
// v54: recuadro del día en verde claro con todo aceptado (ESMOVE en ESBRAIN; InstantBox y directos en el calendario) y en
// rojo si nos han quitado una obra aceptada (estado QUITADA, #80). Franja roja con el motivo y «Revisada»
// (rpRevisarQuitada, solo si el backend la lista en el ping). Las obras QUITADA… no ocupan turno ni capacidad.
// v55: «faltan N obras» y el día completo cuentan las obras de todos los partners, no solo las de ESMOVE (RF-027, #84).
//      Los turnos con candado en ESBRAIN cuentan como turnos del día (antes, sus obras tapaban huecos libres).
// v56: línea del indicador de la puesta en marcha (coincidencias con la propuesta de comparación, del día y acumulado; #84).
// v57: tras Recalcular, Aceptar o Aceptar sugerencia, la pantalla espera la publicación nueva y se recarga sola.
// v58: el indicador enseña también las aceptadas «sin comparación» (columna nueva del backend, #86).
// v59: una obra «de más» (RETIRAR) se puede arrastrar o elegir equipo en «⋯» y aceptar; el aviso queda para las demás.
// v60: tiempos del Anexo 1 (larga 41-49 m, pesada ≥50 m o planta −2/−3, 41 min entre obras); técnico solo sin pesadas ni larga con otra obra.
import * as api from './api.js?v=60';
import { esc, avisar, preguntar, cajaError } from './ui.js?v=60';

// Reglas de los equipos: las mismas que Reparto.gs (RP_LIM y RP_TIEMPOS). Si el backend las cambia, cambiarlas aquí.
// v60 (César, 16/12/2026): tiempos del Anexo 1 de la Dirección General (instrucción del 16/12/2026), para todos igual.
// Larga = 41 a 49 m (de 31 a 40 m pasan a normales); pesada = 50 m o más, o planta −2 o −3 (la decide el backend en
// `grupo`). Técnico solo: la larga no va con otra obra y la pesada no se le asigna. 41 min de desplazamiento entre obras.
// Los calos extra no están en el Anexo 1: se mantienen 28 min (pareja) y 60 min (solo).
const LIM = { corta: 30, soloObra: 49, parejaMinDia: 60, larga: 41, jornadaSolo: 462, desplazamiento: 41 };
const TIEMPOS = {
  pareja: { ligera: 161, normal: 189, larga: 236, pesada: 269, calo: 28 },
  solo: { ligera: 273, normal: 302, larga: 302, pesada: 302, calo: 60 },  // larga y pesada no se programan a un técnico solo (avisos aparte)
};
const TIPO_POR_NOMBRE = { 'Búfala 1': 'corta', 'Búfala 4': 'corta', 'Búfala 2': 'pareja', 'Búfala 3': 'solo', 'Búfala 5': 'solo' };
const PARTNER = { ESMOVE: 'ESMOVE', INSTANTBOX: 'InstantBox', DIRECTO: 'Directo' };
const DIAS_SEMANA = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
// Proyecto «APLICACIONES BUFALA TECH» en claude.ai (RF-012: sin cuenta ni clave de API nuevas)
const URL_CLAUDE = 'https://claude.ai/project/019de3b0-8883-712c-b6c2-101662ed4249';
const ESTADOS = { ACEPTADA: ['Aceptada', 'sugerido'], 'EN CALENDARIO': ['En calendario', 'sugerido'], 'EN ESBRAIN': ['En ESBRAIN', 'ok'], ERROR: ['Error', 'error'] };

// Números como los deja Sheets: 26, «26», «18,4». null si no hay dato.
const numero = v => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const si = v => /^(s[ií]|true)$/i.test(String(v ?? '').trim());
const fmt = n => n === null ? '?' : String(Math.round(n * 10) / 10).replace('.', ',');
const horas = min => `${Math.floor(min / 60)} h${min % 60 ? ' ' + String(Math.round(min % 60)).padStart(2, '0') : ''}`;
function diaCorto(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  return `${DIAS_SEMANA[new Date(a, m - 1, d).getDay()]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}
const fechaHora = iso => { const f = iso ? new Date(iso) : null; return f && !isNaN(f) ? f.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; };

function tipoEquipo(e) {
  const c = String(e.capacidad || '').toLowerCase();
  if (c.startsWith('minutos')) return 'solo';
  if (c.includes('mín')) return 'pareja';
  if (c.startsWith('metros')) return 'corta';
  return TIPO_POR_NOMBRE[e.equipo] || 'solo';
}
// «mañana, tarde 🔒» → { M: abierto, T: abierto, candado: {M, T} }
function turnos(e) {
  const t = String(e.turnos_abiertos || '').toLowerCase(), r = { M: false, T: false, candado: { M: false, T: false } };
  t.split(',').map(x => x.trim()).filter(Boolean).forEach(x => {
    const k = x.startsWith('mañana') ? 'M' : x.startsWith('tarde') ? 'T' : null;
    if (!k) return;
    if (x.includes('🔒')) r.candado[k] = true; else r[k] = true;
  });
  return r;
}
const turnoDe = o => String(o.turno || '').toUpperCase().startsWith('T') ? 'T' : 'M';
const fijadaCandado = o => /^(MANUAL|ESBRAIN|ACEPTADA)$/i.test(String(o.fijada || ''));
const reprogramada = o => /^REPROGRAMADA$/i.test(String(o.fijada || ''));
const retirar = o => /RETIRAR/i.test(String(o.estado || ''));
const estadoDe = o => String(o.estado || '').trim().toUpperCase();
const yaAceptada = o => /^(ACEPTADA|EN CALENDARIO|EN ESBRAIN)$/.test(estadoDe(o));
// Obra que teníamos aceptada y ESMOVE ha cancelado, retirado o pasado a otro día (#80, backend). Se aparta del día:
// no ocupa turno ni capacidad. QUITADA pone el día en rojo hasta que César la marca como revisada.
const quitada = o => estadoDe(o) === 'QUITADA';
const apartada = o => /^QUITADA/.test(estadoDe(o));
// Del todo asignada: ESMOVE ya en ESBRAIN; InstantBox y directos, en el calendario de la brigada.
const asignadaDelTodo = o => o.partner === 'ESMOVE' ? estadoDe(o) === 'EN ESBRAIN' : /^(EN CALENDARIO|EN ESBRAIN)$/.test(estadoDe(o));
// Separa las obras apartadas del resto: todo lo demás de la pantalla trabaja solo con `obras`.
const separar = d => d && Array.isArray(d.obras) ? { ...d, obras: d.obras.filter(o => !apartada(o)), quitadas: d.obras.filter(apartada) } : d;
// Un equipo sin técnicos (ausencias) o sin nadie que conduzca no sale: sus turnos no cuentan como huecos
const sale = e => !!String(e.tecnicos || '').trim() && !/^no$/i.test(String(e.conductor || ''));

export function montar(el) {
  const url = new URLSearchParams(location.search);
  const ejemplo = url.get('ejemplo') === '1';
  let indice = null, porDia = {}, fecha = url.get('dia') || null;
  let cargando = true, errorCarga = null, vivo = true, ocupado = false, revisarActivo = false, esperando = null;
  const movidas = new Map();     // `${fecha}|${num}` → { equipo, motivo }
  // v59: una obra que el backend marca RETIRAR («de más») deja de serlo en pantalla si César la lleva a mano a un equipo.
  // El aviso sigue para las que no se han movido; asignarla nunca está bloqueado (César, 14/12).
  const deMas = o => retirar(o) && !movidas.has(`${o.fecha}|${o.num}`);
  let arrastrando = null;

  async function recargar() {
    cargando = true; errorCarga = null; pintar();
    try {
      indice = await api.leerRepartoDias(ejemplo);
      porDia = {};
      const fechas = (indice?.dias || []).map(d => d.fecha);
      // Lecturas de `vistas`: no pasan por la cola, se piden todas a la vez
      const leidos = await Promise.all(fechas.map(f => api.leerRepartoDia(f, ejemplo).catch(() => null)));
      fechas.forEach((f, i) => { if (leidos[i]) porDia[f] = separar(leidos[i]); });
      // «Revisada» solo sale si el backend ya admite rpRevisarQuitada (o con datos de ejemplo)
      revisarActivo = ejemplo || !!indice?.demo || (await api.accionesEnProduccion().catch(() => new Set())).has('rpRevisarQuitada');
      if (!fecha || !fechas.includes(fecha)) fecha = fechas[0] || null;
    } catch (e) { errorCarga = e; }
    cargando = false;
    if (vivo) pintar();
  }
  // v57: después de Recalcular, Aceptar o una sugerencia, mira cada 20 s si el backend ha publicado algo nuevo
  // (hora de publicación de cada día en reparto:dias) y, en cuanto cambia, recarga todo sin pulsar nada. Hasta 8 min.
  // Una sola espera a la vez; lo movido a mano y el día elegido se conservan.
  const huellaIndice = ix => JSON.stringify((ix?.dias || []).map(d => [d.fecha, d.publicado]));
  function esperarPublicacion(motivo) {
    if (ejemplo || indice?.demo) { recargar(); return; }
    const antes = huellaIndice(indice), t0 = Date.now();
    if (esperando) clearTimeout(esperando.t);
    esperando = { motivo, t: null };
    pintar();
    const mirar = async () => {
      if (!vivo || !esperando) return;
      let ix = null; try { ix = await api.leerRepartoDias(false); } catch (e) { /* se reintenta */ }
      if (ix && huellaIndice(ix) !== antes) { esperando = null; await recargar(); avisar('Propuesta actualizada.', 'ok'); return; }
      if (Date.now() - t0 > 8 * 60000) {
        esperando = null; pintar();
        avisar('El backend no ha publicado cambios en 8 minutos: puede que el resultado sea el mismo. Recarga la página si esperabas cambios.', 'aviso', 12000);
        return;
      }
      esperando.t = setTimeout(mirar, 20000);
    };
    esperando.t = setTimeout(mirar, 20000);
  }

  async function recargarDia(f) {
    try { const d = await api.leerRepartoDia(f, ejemplo); if (d) porDia[f] = separar(d); } catch (e) { avisar(e.message, 'error'); }
    if (vivo) pintar();
  }

  // ── Estado de un día con lo movido a mano ──
  const equipoDe = o => {
    const m = movidas.get(`${o.fecha}|${o.num}`);
    if (m) return m.equipo;
    return o.equipo_final || o.equipo_propuesto || '';
  };
  const equipoOriginal = o => o.equipo_final || o.equipo_propuesto || '';

  // Reglas del día (spec, apartado 3; Reparto.gs): devuelve { porObra: num → [{nivel, texto}], porEquipo: nombre → [...] }
  function evaluar(dia) {
    const porObra = {}, porEquipo = {};
    const poner = (m, k, nivel, texto) => (m[k] ||= []).push({ nivel, texto });
    const equipos = dia.equipos || [], obras = (dia.obras || []).filter(o => !deMas(o));
    const parejasCompletas = equipos.filter(e => tipoEquipo(e) === 'pareja' && String(e.tecnicos || '').includes('+') && !/^no$/i.test(e.conductor || ''));
    for (const e of equipos) {
      const tipo = tipoEquipo(e), lst = obras.filter(o => equipoDe(o) === e.equipo), tu = turnos(e);
      if (!lst.length) continue;
      if (!String(e.tecnicos || '').trim()) poner(porEquipo, e.equipo, 'error', 'sin técnicos ese día');
      else if (/^no$/i.test(e.conductor || '')) poner(porEquipo, e.equipo, 'error', 'nadie conduce: no puede salir');
      const met = lst.reduce((s, o) => s + (numero(o.metros) || 0), 0);
      for (const t of ['M', 'T']) {
        const en = lst.filter(o => turnoDe(o) === t);
        if (en.length > 1) en.forEach(o => poner(porObra, o.num, 'error', `dos obras en el turno de ${t === 'M' ? 'mañana' : 'tarde'}`));
        en.forEach(o => {
          if (tipo === 'corta' && t === 'T') poner(porObra, o.num, 'error', 'este equipo solo trabaja de mañana');
          else if (o.partner === 'ESMOVE' && !tu[t]) {
            const turno = t === 'M' ? 'mañana' : 'tarde';
            // Candado = ESBRAIN ya tiene una obra asignada a este equipo en ese turno. Si es esta obra (venía de este
            // equipo), es lo correcto: se informa, no se avisa (César, 11/12).
            if (tu.candado[t] && (equipoOriginal(o) === e.equipo || /^EN ESBRAIN$/i.test(String(o.estado || ''))))
              poner(porObra, o.num, 'ok', 'asignada en ESBRAIN a este equipo');
            else if (tu.candado[t]) poner(porObra, o.num, 'aviso', `el turno de ${turno} ya tiene otra obra asignada en ESBRAIN a este equipo`);
            else poner(porObra, o.num, 'aviso', `turno de ${turno} no abierto en ESBRAIN`);
          }
        });
      }
      for (const o of lst) {
        const m = numero(o.metros);
        if (tipo === 'corta' && m !== null && m > LIM.corta) poner(porObra, o.num, 'error', `pasa de ${LIM.corta} m`);
        if (tipo === 'solo' && m !== null && m > LIM.soloObra) poner(porObra, o.num, 'error', `un técnico solo: hasta ${LIM.soloObra} m`);
        if (tipo !== 'pareja' && si(o.andamio)) poner(porObra, o.num, 'error', 'andamio: solo con un equipo de 2');
        // Anexo 1: a un técnico solo no se le asigna una pesada, y una larga no va con otra obra
        const g = String(o.grupo || '').toLowerCase();
        if (tipo === 'solo' && g === 'pesada') poner(porObra, o.num, 'error', 'obra pesada: no se asigna a un técnico solo');
        if (tipo === 'solo' && g === 'larga' && lst.length > 1) poner(porObra, o.num, 'error', 'obra larga: con un técnico solo no va con otra obra');
        if (tipo !== 'pareja' && m !== null && m >= LIM.larga && parejasCompletas.length)
          poner(porObra, o.num, 'aviso', `obra larga: le corresponde antes a ${parejasCompletas.map(x => x.equipo).join(' o ')}`);
      }
      if (tipo === 'corta' && met > LIM.corta) poner(porEquipo, e.equipo, 'error', `${fmt(met)} de ${LIM.corta} m`);
      if (tipo === 'pareja' && lst.length >= 2 && met < LIM.parejaMinDia) poner(porEquipo, e.equipo, 'aviso', `las obras suman ${fmt(met)} m (menos de ${LIM.parejaMinDia})`);
      if (tipo === 'solo') {
        const min = lst.reduce((s, o) => s + tiempo(o, tipo), 0) + Math.max(0, lst.length - 1) * LIM.desplazamiento;
        if (min > LIM.jornadaSolo) poner(porEquipo, e.equipo, 'error', `no cabe en la jornada: ${horas(min)} de ${horas(LIM.jornadaSolo)}`);
      }
    }
    for (const o of obras) if (equipoDe(o) && !equipos.some(e => e.equipo === equipoDe(o))) poner(porObra, o.num, 'error', `${equipoDe(o)} no trabaja ese día`);
    return { porObra, porEquipo };
  }
  function tiempo(o, tipo) {
    const T = tipo === 'pareja' ? TIEMPOS.pareja : TIEMPOS.solo;
    const base = T[String(o.grupo || '').toLowerCase()];
    if (base === undefined) return numero(o.tiempo_ref_min) || 0;
    return base + (numero(o.calos_extra) || 0) * T.calo;
  }
  // Huecos: turnos abiertos sin obra, solo de los equipos que salen ese día (un equipo sin técnicos o sin conductor no
  // cuenta, aunque su turno siga abierto en ESBRAIN). Cuentan las obras de todos los partners: ESMOVE, InstantBox y
  // directos (RF-027, especificación v1.2, #84). Las quitadas ya están fuera. Con el día leído, manda sobre `completo`.
  function faltan(dia) {
    // Un turno con candado en ESBRAIN ya tiene una obra asignada: es un turno del día (ocupado), y su obra cuenta abajo.
    // Sin contarlo, los huecos libres quedaban tapados por las obras con candado y el día salía «completo».
    const abiertos = (dia.equipos || []).filter(sale).reduce((s, e) => { const t = turnos(e);
      return s + (t.M || t.candado.M ? 1 : 0) + (t.T || t.candado.T ? 1 : 0); }, 0);
    const obras = (dia.obras || []).length;
    return { abiertos, faltan: Math.max(0, abiertos - obras) };
  }
  // Color del recuadro del día (César, 11/12): rojo si nos han quitado alguna obra aceptada y no está revisada; verde
  // claro si todos los turnos abiertos tienen obra y todas las obras están del todo asignadas (y no hay obras de más).
  function colorDia(dia) {
    const nQuitadas = (dia.quitadas || []).filter(quitada).length;
    if (nQuitadas) return { clase: 'rojo', texto: `${nQuitadas} obra${nQuitadas === 1 ? '' : 's'} quitada${nQuitadas === 1 ? '' : 's'}` };
    const obras = dia.obras || [];
    if (faltan(dia).faltan === 0 && obras.length && obras.every(o => !deMas(o) && equipoDe(o) && asignadaDelTodo(o)))
      return { clase: 'verde', texto: 'todo aceptado' };
    return null;
  }

  // ── Pintado ──
  function pintar() {
    if (!vivo) return;
    if (cargando && !indice) { el.innerHTML = '<p class="cargando">Cargando la propuesta de reparto…</p>'; return; }
    if (errorCarga) { el.innerHTML = cabecera() + cajaError(errorCarga, 'No se ha podido leer la propuesta'); enlazar(); return; }
    if (!indice || !(indice.dias || []).length) {
      el.innerHTML = cabecera() + `<div class="tarjeta rp-vacio"><h2>Aún no hay propuesta publicada</h2>
        <p class="tenue">El backend calcula el reparto de los días sin asignar cada hora, de 7 a 21 h, y lo publica aquí.
        ${indice?.faltanPestanas?.length ? 'Todavía no existen las pestañas de la propuesta.' : ''}</p>
        <p><a class="boton secundario" href="?ejemplo=1#reparto">Ver con datos de ejemplo</a></p></div>`;
      enlazar(); return;
    }
    const dia = porDia[fecha];
    el.innerHTML = cabecera() + selectorDias() + (dia ? tablero(dia) : '<p class="tenue">Este día no se ha podido leer. Prueba a recargar.</p>');
    enlazar();
  }

  function cabecera() {
    const cambios = [...movidas.keys()].filter(k => k.startsWith(fecha + '|')).length;
    return `<div class="rp-cabecera">
      <div><h1>Reparto</h1>
        <p class="tenue">Propuesta del backend para los días sin asignar. Arrastra una obra a otro equipo: las reglas se comprueban al momento.</p></div>
      <div class="rp-acciones">
        ${cambios ? `<button type="button" class="boton secundario" data-accion="deshacer">Deshacer ${cambios} cambio${cambios === 1 ? '' : 's'}</button>` : ''}
        <button type="button" class="boton secundario" data-accion="recalcular" ${ocupado || !indice?.dias?.length ? 'disabled' : ''}>Recalcular</button>
        <button type="button" class="boton secundario" data-accion="claude" ${!porDia[fecha] ? 'disabled' : ''}>Pedir cambios a Claude</button>
        <button type="button" class="boton" data-accion="aceptar-dia" ${ocupado || !porDia[fecha] ? 'disabled' : ''}>Aceptar día</button>
      </div></div>
      ${ejemplo || indice?.demo ? '<div class="franja-demo rp-franja" role="note"><strong>Datos de ejemplo.</strong> Nada de esta pantalla viene del sistema real ni se guarda en él.</div>' : ''}
      ${cambios ? '<p class="rp-nota">Los cambios de equipo se quedan en esta pantalla hasta que aceptes la obra, el equipo o el día. Si recargas antes, se pierden.</p>' : ''}`;
  }

  function selectorDias() {
    return `<div class="rp-dias" role="tablist" aria-label="Días">${indice.dias.map(d => {
      const dia = porDia[d.fecha];
      const f = dia ? faltan(dia) : null;
      const completo = f ? f.faltan === 0 : d.completo, color = dia ? colorDia(dia) : null;
      const estado = color ? color.texto : completo ? 'completo' : f && f.faltan ? `faltan ${f.faltan} obra${f.faltan === 1 ? '' : 's'}` : d.sinAsignar ? `${d.sinAsignar} sin asignar` : 'incompleto';
      return `<button type="button" role="tab" class="rp-dia ${d.fecha === fecha ? 'actual' : ''} ${completo ? 'completo' : ''} ${color ? color.clase : ''}" data-dia="${esc(d.fecha)}"
        aria-selected="${d.fecha === fecha}"><strong>${esc(diaCorto(d.fecha))}</strong><span>${esc(estado)}</span>
        ${d.avisos ? `<span class="rp-dia-avisos" title="Avisos del cálculo">${d.avisos} ⚠</span>` : ''}</button>`;
    }).join('')}</div>`;
  }

  function tablero(dia) {
    const ev = evaluar(dia), obras = dia.obras || [], equipos = dia.equipos || [];
    const activas = obras.filter(o => !deMas(o)), asignadas = activas.filter(o => equipoDe(o));
    const km = asignadas.reduce((s, o) => s + (numero(o.km_ida) || 0), 0);
    const metros = activas.reduce((s, o) => s + (numero(o.metros) || 0), 0);
    const { abiertos, faltan: hueco } = faltan(dia);
    const nAvisos = Object.values(ev.porObra).flat().filter(p => p.nivel !== 'ok').length + Object.values(ev.porEquipo).flat().length
      + obras.filter(o => o.avisos).length + equipos.filter(e => e.avisos).length;
    const pub = indice.dias.find(d => d.fecha === fecha)?.publicado;
    const sinEquipo = obras.filter(o => !equipoDe(o) || deMas(o));
    return `<div class="rp-resumen">
        <div class="kpi"><span>Obras del día</span><strong>${activas.length} / ${abiertos} turnos</strong>${hueco ? `<small>faltan ${hueco}</small>` : ''}</div>
        <div class="kpi"><span>Km de ida</span><strong>${fmt(km)} km</strong></div>
        <div class="kpi"><span>Metros</span><strong>${fmt(metros)} m</strong></div>
        <div class="kpi ${nAvisos ? 'aviso' : ''}"><span>Avisos</span><strong>${nAvisos}</strong></div>
      </div>
      ${pub ? `<p class="tenue rp-publicado">Propuesta publicada el ${esc(fechaHora(pub))}${hueco === 0 ? ' · día completo' : ''}</p>` : ''}
      ${esperando ? `<p class="rp-esperando" role="status">⏳ Esperando la propuesta nueva del backend: la pantalla se actualiza sola.</p>` : ''}
      ${lineaIndicador()}
      ${franjaQuitadas(dia)}
      ${franjaPlantilla(dia)}
      ${obras.some(o => deMas(o) && o.partner === 'ESMOVE') ? `<div class="rp-retirar"><span><strong>${obras.filter(o => deMas(o) && o.partner === 'ESMOVE').length} obra(s) de más:</strong> conviene pedir a ESMOVE que las retire de este día.</span>
        <button type="button" class="boton secundario" data-accion="retirada" ${ocupado ? 'disabled' : ''}>Preparar correo a ESMOVE</button></div>` : ''}
      <div class="rp-tablero" style="--columnas:${equipos.length + 1}">
        ${equipos.map(e => columnaEquipo(e, dia, ev)).join('')}
        <section class="rp-columna rp-sin" data-equipo="" aria-label="Sin asignar y avisos">
          <h2>Sin asignar y avisos</h2>
          ${sinEquipo.length ? sinEquipo.map(o => tarjeta(o, ev, null)).join('') : '<p class="rp-hueco">Todas las obras tienen equipo</p>'}
          ${listaAvisos(dia)}
        </section>
      </div>`;
  }

  // Indicador de la puesta en marcha (RF-019, CE-1; #84 punto 9): cuántas obras aceptadas tienen el mismo equipo que la
  // propuesta de comparación, y cuántas diferencias tienen motivo. Del día elegido y acumulado (Supabase.gs v1.6.0).
  function lineaIndicador() {
    const ind = indice?.indicador;
    if (!ind || (!ind.total && !(ind.dias || []).length)) return '';
    const n = v => numero(v) || 0;
    // sin_comparacion (backend, #86): aceptadas sin propuesta de comparación guardada; no cuentan en el porcentaje.
    const parte = (r, titulo) => {
      if (!r) return '';
      const sc = n(r.sin_comparacion), sinTxt = sc ? `${sc} aceptada${sc === 1 ? '' : 's'} sin comparación` : '';
      if (!n(r.obras_aceptadas)) return sc ? `<span><strong>${titulo}:</strong> ${sinTxt}</span>` : '';
      const pc = Math.round(100 * n(r.coinciden) / n(r.obras_aceptadas));
      return `<span><strong>${titulo}:</strong> ${n(r.coinciden)} de ${n(r.obras_aceptadas)} aceptadas con el mismo equipo que la propuesta (${pc} %)`
        + (n(r.diferencias) ? ` · ${n(r.diferencias)} diferencia${n(r.diferencias) === 1 ? '' : 's'}, ${n(r.con_motivo)} con motivo` : '')
        + (sc ? ` · ${sinTxt}` : '') + '</span>';
    };
    const hoy = parte((ind.dias || []).find(d => d.fecha === fecha), 'Este día'), total = parte(ind.total, 'Acumulado');
    if (!hoy && !total) return '';
    return `<p class="rp-indicador" title="Puesta en marcha: comparación entre el equipo final y el de la propuesta de comparación">${hoy}${hoy && total ? ' · ' : ''}${total}</p>`;
  }

  // Obras que nos han quitado (QUITADA / QUITADA REVISADA): arriba, en rojo, con su motivo y «Revisada».
  function franjaQuitadas(dia) {
    const l = dia.quitadas || [];
    if (!l.length) return '';
    const pend = l.filter(quitada).length;
    return `<div class="rp-quitadas ${pend ? '' : 'revisadas'}" role="${pend ? 'alert' : 'note'}">
      <strong>${pend ? `Nos han quitado ${pend} obra${pend === 1 ? '' : 's'} que estaba${pend === 1 ? '' : 'n'} aceptada${pend === 1 ? '' : 's'}. Revisa qué ha pasado.` : 'Obras quitadas ya revisadas'}</strong>
      <ul>${l.map(o => `<li class="${quitada(o) ? '' : 'tenue'}"><span><strong>${esc(o.num)}</strong> · ${esc(o.equipo_final || o.equipo_propuesto || 'sin equipo')} · ${esc(o.poblacion || '?')}
        · ${esc(String(o.avisos || 'sin motivo').split(' · ')[0])}${quitada(o) ? '' : ' · revisada'}
        ${o.enlace ? ` · <a href="${esc(o.enlace)}" target="_blank" rel="noopener">ver en ESBRAIN</a>` : ''}</span>
        ${quitada(o) && revisarActivo ? `<button type="button" class="boton secundario mini" data-revisar="${esc(o.num)}" ${ocupado ? 'disabled' : ''}>Revisada</button>` : ''}</li>`).join('')}</ul>
    </div>`;
  }
  async function revisarQuitada(num) {
    if (ocupado) return;
    ocupado = true; pintar();
    try {
      const r = await api.accionReparto('rpRevisarQuitada', { fecha, num }, ejemplo || !!indice?.demo);
      if (!r || r.ok === false) throw new Error(r?.motivo || r?.error || 'El backend no la ha marcado.');
      avisar(`${num} marcada como revisada.`, 'ok');
    } catch (e) { avisar(e.message, 'error'); }
    ocupado = false;
    await recargarDia(fecha);
  }

  function columnaEquipo(e, dia, ev) {
    const tipo = tipoEquipo(e), lst = (dia.obras || []).filter(o => !deMas(o) && equipoDe(o) === e.equipo);
    const met = lst.reduce((s, o) => s + (numero(o.metros) || 0), 0);
    const tu = turnos(e);
    let pct = 0, texto = '', clase = 'ok';
    if (tipo === 'corta') { pct = met / LIM.corta; texto = `${fmt(met)} / ${LIM.corta} m`; if (met > LIM.corta) clase = 'error'; }
    else if (tipo === 'pareja') {
      pct = Math.min(1, lst.length / 2); texto = `${lst.length} obra${lst.length === 1 ? '' : 's'} · ${fmt(met)} m`;
      if (lst.length >= 2 && met < LIM.parejaMinDia) clase = 'aviso';
    } else {
      const min = lst.reduce((s, o) => s + tiempo(o, tipo), 0) + Math.max(0, lst.length - 1) * LIM.desplazamiento;
      pct = min / LIM.jornadaSolo; texto = `${horas(min)} / ${horas(LIM.jornadaSolo)}`; if (min > LIM.jornadaSolo) clase = 'error';
    }
    const problemas = ev.porEquipo[e.equipo] || [];
    if (problemas.some(p => p.nivel === 'error')) clase = 'error';
    const turnosTxt = [tu.M ? 'mañana' : tu.candado.M ? 'mañana 🔒' : '', tu.T ? 'tarde' : tu.candado.T ? 'tarde 🔒' : ''].filter(Boolean).join(' · ') || 'sin turnos abiertos';
    const huecos = sale(e) ? ['M', 'T'].filter(t => tu[t] && !lst.some(o => turnoDe(o) === t)) : [];
    return `<section class="rp-columna" data-equipo="${esc(e.equipo)}" aria-label="${esc(e.equipo)}">
      <div class="rp-col-cab"><h2>${esc(e.equipo)}</h2>${lst.some(o => !yaAceptada(o)) ? `<button type="button" class="boton secundario mini" data-aceptar-equipo="${esc(e.equipo)}" ${ocupado ? 'disabled' : ''}>Aceptar equipo</button>` : ''}</div>
      <p class="rp-tecnicos">${esc(e.tecnicos || 'Sin técnicos')}${String(e.tecnicos || '').trim() && /^no$/i.test(e.conductor || '') ? ' <span class="insignia error">sin conductor</span>' : ''}</p>
      <p class="rp-horario">${esc(e.horario || '')} · ${esc(turnosTxt)}</p>
      ${e.ausencias ? `<p class="rp-ausencia">Ausente: ${esc(e.ausencias)}</p>` : ''}
      <div class="rp-barra ${clase}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(Math.min(pct, 1) * 100)}"
        aria-label="Capacidad usada"><span style="width:${Math.round(Math.min(pct, 1) * 100)}%"></span></div>
      <p class="rp-capacidad ${clase}">${esc(texto)}</p>
      ${problemas.map(p => `<p class="rp-regla ${p.nivel}">${esc(p.texto)}</p>`).join('')}
      ${lst.sort((a, b) => turnoDe(a).localeCompare(turnoDe(b))).map(o => tarjeta(o, ev, tipo)).join('')}
      ${huecos.map(t => `<div class="rp-hueco">Turno de ${t === 'M' ? 'mañana' : 'tarde'} sin obra</div>`).join('')}
      ${!sale(e) ? `<div class="rp-hueco">No sale ese día (${String(e.tecnicos || '').trim() ? 'nadie conduce' : 'sin técnicos'}): sus turnos no cuentan</div>` : ''}
      ${sale(e) && !lst.length && !huecos.length ? '<div class="rp-hueco">Sin obra</div>' : ''}
    </section>`;
  }

  function tarjeta(o, ev, tipo) {
    const k = `${o.fecha}|${o.num}`, movida = movidas.get(k), notas = ev.porObra[o.num] || [], problemas = notas.filter(p => p.nivel !== 'ok');
    const error = problemas.some(p => p.nivel === 'error');
    const t = tipo ? tiempo(o, tipo) : numero(o.tiempo_ref_min);
    const partner = PARTNER[o.partner] || o.partner || '';
    const est = o.partner === 'INSTANTBOX' ? ' (estimados)' : '';
    const comp = o.equipo_comparacion || '';
    const difiere = comp && equipoDe(o) && comp !== equipoDe(o);
    const insignias = [
      o.partner && o.partner !== 'ESMOVE' ? `<span class="insignia ${o.partner === 'INSTANTBOX' ? 'sugerido' : 'rosa'}">${esc(partner)} · hora fija</span>` : '',
      fijadaCandado(o) ? `<span class="insignia" title="Fijada (${esc(o.fijada)}): moverla pide confirmación">🔒 ${o.fijada === 'MANUAL' ? 'fijada a mano' : esc(String(o.fijada).toLowerCase())}</span>` : '',
      reprogramada(o) ? '<span class="insignia aviso" title="Moverla a otro equipo pide un motivo">reprogramada</span>' : '',
      movida ? `<span class="insignia sugerido" title="${esc(movida.motivo || '')}">movida a mano${equipoOriginal(o) ? ' · era ' + esc(equipoOriginal(o)) : ''}</span>` : '',
      /^manual$/i.test(o.origen_datos || '') ? '<span class="insignia" title="Datos corregidos a mano">✎ datos corregidos</span>' : '',
      deMas(o) ? '<span class="insignia error">pedir a ESMOVE que la retire</span>' : '',
      ESTADOS[estadoDe(o)] ? `<span class="insignia ${ESTADOS[estadoDe(o)][1]}" title="${esc(o.aceptado || '')}">${ESTADOS[estadoDe(o)][0]}</span>` : '',
      si(o.andamio) ? '<span class="insignia aviso">andamio</span>' : '',
      si(o.preinstalacion) ? '<span class="insignia">bandeja</span>' : '',
      numero(o.calos_extra) ? `<span class="insignia">${numero(o.calos_extra)} calo${numero(o.calos_extra) === 1 ? '' : 's'} extra</span>` : '',
    ].filter(Boolean).join('');
    return `<article class="rp-obra ${error ? 'error' : problemas.length ? 'aviso' : ''} ${o.enlace ? 'con-enlace' : ''}" draggable="true"
      data-num="${esc(o.num)}" tabindex="0" aria-label="Obra ${esc(o.num)}">
      <div class="rp-obra-cab"><strong>${esc(o.num)}</strong><span class="rp-turno">${turnoDe(o) === 'M' ? 'Mañana' : 'Tarde'}</span>
        <button type="button" class="rp-mas" data-mas="${esc(o.num)}" aria-label="Opciones de ${esc(o.num)}">⋯</button></div>
      <div>${esc(o.poblacion || '—')} · <strong>${fmt(numero(o.metros))} m</strong>${est}</div>
      <div class="tenue">Planta ${esc(o.planta ?? '?')} · ${numero(o.km_ida) === null ? '? km' : fmt(numero(o.km_ida)) + ' km'}</div>
      <div class="rp-grupo ${esc(String(o.grupo || '').toLowerCase())}">${esc(o.grupo || '—')}${t ? ' · ' + horas(t) : ''}</div>
      ${insignias ? `<div class="rp-insignias">${insignias}</div>` : ''}
      ${o.motivo && !movida ? `<p class="rp-motivo" title="Por qué la propone el backend">${esc(o.motivo)}</p>` : ''}
      ${notas.map(p => `<p class="rp-regla ${p.nivel}">${p.nivel === 'ok' ? '✓ ' : ''}${esc(p.texto)}</p>`).join('')}
      ${difiere ? `<p class="rp-comparacion">Comparación: ${esc(comp)}${o.motivo_diferencia ? ' · ' + esc(o.motivo_diferencia) : ''}</p>` : ''}
      ${estadoDe(o) === 'ERROR' && o.avisos ? `<p class="rp-regla error">${esc(o.avisos)}</p>` : ''}
      ${tipo && !deMas(o) && !yaAceptada(o) ? `<button type="button" class="boton secundario mini rp-aceptar" data-aceptar="${esc(o.num)}" ${ocupado ? 'disabled' : ''}>${estadoDe(o) === 'ERROR' ? 'Reintentar' : 'Aceptar obra'}</button>` : ''}
    </article>`;
  }

  // ── T021 · Plantilla del día (H6): técnicos por equipo, quién conduce, ausencias y sugerencias de recombinación ──
  const sugerencias = e => {
    try { const l = JSON.parse(e.sugerencia_cambio || '[]'); return Array.isArray(l) ? l.filter(x => x && x.idTec && x.idUnidad && x.desde) : []; }
    catch { return []; }
  };
  function franjaPlantilla(dia) {
    const eq = dia.equipos || [];
    if (!eq.length) return '';
    const chips = eq.map(e => `<span class="rp-plantilla-eq ${sale(e) ? '' : 'no-sale'}"><strong>${esc(e.equipo)}</strong> ${esc(e.tecnicos || 'sin técnicos')}${String(e.tecnicos || '').trim() && /^no$/i.test(e.conductor || '') ? ' · <em>nadie conduce</em>' : ''}${e.ausencias ? ` · <em>ausente: ${esc(e.ausencias)}</em>` : ''}</span>`).join('');
    const sug = eq.filter(e => e.sugerencia_plantilla || sugerencias(e).length).map(e => {
      const l = sugerencias(e);
      return `<li><strong>${esc(e.equipo)}:</strong> ${esc(e.sugerencia_plantilla || l.map(x => `${x.nombre || x.idTec} → ${x.idUnidad}`).join(', '))}
        ${l.length ? `<button type="button" class="boton secundario mini" data-sugerencia="${esc(e.equipo)}" ${ocupado ? 'disabled' : ''}>Aceptar sugerencia</button>` : ''}</li>`;
    });
    return `<section class="rp-plantilla" aria-label="Plantilla del día"><div class="rp-plantilla-cab"><h2>Plantilla del día</h2>
        <a class="boton secundario mini" href="?ausencia=${esc(fecha)}#ausencias">Registrar una ausencia</a></div>
      <div class="rp-plantilla-lista">${chips}</div>
      ${sug.length ? `<ul class="rp-sugerencias">${sug.join('')}</ul>` : ''}</section>`;
  }
  // Acepta la sugerencia: cambio puntual con el guardado de Unidades (como hacerlo a mano en Unidades) y recálculo del día
  async function aceptarSugerencia(nombreEq) {
    const e = (porDia[fecha]?.equipos || []).find(x => x.equipo === nombreEq), l = e ? sugerencias(e) : [];
    if (!l.length) return;
    const lineas = l.map(x => `<li><strong>${esc(x.nombre || x.idTec)}</strong> pasa a <strong>${esc(x.idUnidad)}</strong> ${x.hasta ? `del ${esc(diaCorto(x.desde))} al ${esc(diaCorto(x.hasta))} (puntual: después vuelve solo a su equipo)` : `desde el ${esc(diaCorto(x.desde))} (definitivo)`}</li>`).join('');
    const form = await preguntar('Aceptar la sugerencia', `<p>Se graba en Unidades como un cambio de técnico, igual que si lo hicieras a mano:</p><ul class="rp-lista">${lineas}</ul>
      <p class="tenue">Después se recalcula la propuesta del día (1-2 minutos).</p>`, { aceptar: 'Grabar el cambio' });
    if (!form) return;
    const asignaciones = l.map(x => ({ idTec: x.idTec, idUnidad: x.idUnidad, desde: x.desde, ...(x.hasta ? { hasta: x.hasta } : {}) }));
    ocupado = true; pintar();
    try {
      if (ejemplo || indice?.demo) {
        avisar('Datos de ejemplo: no se ha grabado nada en Unidades.', 'info');
      } else {
        const r = await api.guardarConfig({ asignaciones });
        (r.avisos || []).forEach(t => avisar(String(t), 'aviso', 15000));
        await api.accionReparto('rpRecalcular', { fecha }, false);
        avisar('Cambio grabado en Unidades. La propuesta se actualiza sola en cuanto el backend la publique.', 'info', 9000);
        esperarPublicacion('sugerencia');
      }
    } catch (err) {
      avisar(err.message || String(err), 'error');
    } finally { ocupado = false; pintar(); }
  }

  // ── T022 · Obras de más (H7): borrador en Gmail para ESMOVE pidiendo retirarlas. Nunca se envía solo. ──
  async function prepararRetirada() {
    const l = (porDia[fecha]?.obras || []).filter(o => deMas(o) && o.partner === 'ESMOVE');
    if (!l.length) return;
    const form = await preguntar('Preparar correo a ESMOVE', `<p>Se deja un <strong>borrador</strong> en Gmail (no se envía) pidiendo a ESMOVE que retire del ${esc(diaCorto(fecha))}:</p>
      <ul class="rp-lista">${l.map(o => `<li>${esc(o.num)} · ${esc(o.poblacion || '')} · ${fmt(numero(o.metros))} m · ${turnoDe(o) === 'M' ? 'mañana' : 'tarde'}</li>`).join('')}</ul>
      <p class="tenue">Lo revisas y lo envías tú desde Gmail.</p>`, { aceptar: 'Crear el borrador' });
    if (!form) return;
    ocupado = true; pintar();
    try {
      const r = await api.accionReparto('rpBorradorRetirada', { fecha, nums: l.map(o => o.num) }, ejemplo || !!indice?.demo);
      const para = [].concat(r.para || []).join(', ');
      avisar(`Borrador creado en Gmail${para ? ' para ' + para : ''}${r.asunto ? ': «' + r.asunto + '»' : ''}. Revísalo y envíalo tú.`, 'info', 12000);
    } catch (err) {
      avisar(err.message || String(err), 'error');
    } finally { ocupado = false; pintar(); }
  }

  function listaAvisos(dia) {
    const l = [];
    (dia.equipos || []).forEach(e => {
      if (e.avisos) l.push(`<li><strong>${esc(e.equipo)}:</strong> ${esc(e.avisos)}</li>`);
      if (e.sugerencia_plantilla) l.push(`<li class="sugerencia"><strong>${esc(e.equipo)}:</strong> ${esc(e.sugerencia_plantilla)}</li>`);
    });
    (dia.obras || []).forEach(o => { if (o.avisos) l.push(`<li><strong>${esc(o.num)}:</strong> ${esc(o.avisos)}</li>`); });
    return l.length ? `<h3>Avisos del cálculo</h3><ul class="rp-avisos">${l.join('')}</ul>` : '';
  }

  // ── Acciones ──
  function enlazar() {
    el.querySelectorAll('[data-dia]').forEach(b => b.onclick = () => cambiarDia(b.dataset.dia));
    el.querySelector('[data-accion="deshacer"]')?.addEventListener('click', () => {
      [...movidas.keys()].filter(k => k.startsWith(fecha + '|')).forEach(k => movidas.delete(k));
      pintar();
    });
    el.querySelector('[data-accion="recalcular"]')?.addEventListener('click', recalcular);
    el.querySelector('[data-accion="claude"]')?.addEventListener('click', pedirClaude);
    el.querySelector('[data-accion="retirada"]')?.addEventListener('click', prepararRetirada);
    el.querySelectorAll('[data-revisar]').forEach(b => b.onclick = () => revisarQuitada(b.dataset.revisar));
    el.querySelectorAll('[data-sugerencia]').forEach(b => b.onclick = () => aceptarSugerencia(b.dataset.sugerencia));
    el.querySelector('[data-accion="aceptar-dia"]')?.addEventListener('click', () => aceptar(o => true, 'el día ' + diaCorto(fecha)));
    el.querySelectorAll('[data-aceptar-equipo]').forEach(b => b.onclick = () => aceptar(o => equipoDe(o) === b.dataset.aceptarEquipo, b.dataset.aceptarEquipo));
    el.querySelectorAll('[data-aceptar]').forEach(b => b.onclick = ev => { ev.stopPropagation(); aceptar(o => o.num === b.dataset.aceptar, b.dataset.aceptar); });
    el.querySelectorAll('.rp-obra').forEach(c => {
      c.addEventListener('dragstart', ev => { arrastrando = c.dataset.num; ev.dataTransfer.setData('text/plain', arrastrando); ev.dataTransfer.effectAllowed = 'move'; c.classList.add('arrastrando'); });
      c.addEventListener('dragend', () => { arrastrando = null; c.classList.remove('arrastrando'); el.querySelectorAll('.rp-columna.encima').forEach(x => x.classList.remove('encima')); });
      c.addEventListener('click', ev => { if (ev.target.closest('[data-mas], [data-aceptar]')) return; abrirObra(c.dataset.num); });
      c.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target === c) abrirObra(c.dataset.num); });
    });
    el.querySelectorAll('[data-mas]').forEach(b => b.onclick = ev => { ev.stopPropagation(); opciones(b.dataset.mas); });
    el.querySelectorAll('.rp-columna').forEach(col => {
      col.addEventListener('dragover', ev => { if (!arrastrando) return; ev.preventDefault(); col.classList.add('encima'); });
      col.addEventListener('dragleave', ev => { if (!col.contains(ev.relatedTarget)) col.classList.remove('encima'); });
      col.addEventListener('drop', ev => { ev.preventDefault(); col.classList.remove('encima'); const n = ev.dataTransfer.getData('text/plain') || arrastrando; if (n) mover(n, col.dataset.equipo); });
    });
  }

  function cambiarDia(f) {
    fecha = f;
    const u = new URLSearchParams(location.search);
    u.set('dia', f);
    history.replaceState(null, '', `${location.pathname}?${u}${location.hash || '#reparto'}`);
    pintar();
  }
  const obraDe = num => (porDia[fecha]?.obras || []).find(o => o.num === num);

  // RF-026: la tarjeta abre la obra en su sistema (ESBRAIN o el panel de InstantBox); las directas no tienen enlace
  function abrirObra(num) {
    const o = obraDe(num);
    if (!o) return;
    if (o.enlace && /^https:\/\//.test(o.enlace)) window.open(o.enlace, '_blank', 'noopener');
    else opciones(num);
  }

  // RF-009 y RF-010: se permite todo; fijada → confirmación; reprogramada → motivo obligatorio
  async function mover(num, destino) {
    const o = obraDe(num);
    if (!o || equipoDe(o) === destino) return;
    let motivo = '';
    if (retirar(o) && destino && !movidas.has(`${fecha}|${num}`)) {
      const form = await preguntar(`Asignar ${o.num}`, `<p>El cálculo marcó esta obra como <strong>de más</strong> (pedir a ESMOVE que la retire).
        ¿Asignarla a <strong>${esc(destino)}</strong>? Al aceptarla deja de estar para retirar.</p>`, { aceptar: 'Asignar' });
      if (!form) return;
    } else if (reprogramada(o)) {
      const form = await preguntar(`Mover ${o.num}, reprogramada`, `<p>Esta obra está reprogramada y venía con <strong>${esc(equipoOriginal(o) || 'sin equipo')}</strong>.
        Para llevarla a <strong>${esc(destino || 'Sin asignar')}</strong> hace falta un motivo, que irá con la aceptación.</p>
        <label>Motivo<textarea name="motivo" rows="3" maxlength="300" required></textarea></label>`, { aceptar: 'Mover' });
      if (!form) return;
      motivo = String(new FormData(form).get('motivo') || '').trim();
      if (!motivo) { avisar('Sin motivo no se mueve una obra reprogramada.', 'aviso'); return; }
    } else if (fijadaCandado(o)) {
      const form = await preguntar(`Mover ${o.num}, fijada`, `<p>Esta obra está fijada (${esc(String(o.fijada).toLowerCase())}) en <strong>${esc(equipoOriginal(o))}</strong>.
        ¿Llevarla a <strong>${esc(destino || 'Sin asignar')}</strong>?</p>`, { aceptar: 'Mover' });
      if (!form) return;
    }
    const k = `${fecha}|${num}`;
    if (destino === equipoOriginal(o)) movidas.delete(k); else movidas.set(k, { equipo: destino, motivo });
    pintar();
  }

  async function opciones(num) {
    const o = obraDe(num);
    if (!o) return;
    const equipos = (porDia[fecha]?.equipos || []).map(e => e.equipo);
    const form = await preguntar(`Obra ${o.num}`, `<p class="tenue">${esc(o.cliente || '')} · ${esc(o.poblacion || '')} · ${esc(PARTNER[o.partner] || o.partner || '')}</p>
      ${o.enlace ? `<p><a href="${esc(o.enlace)}" target="_blank" rel="noopener noreferrer">Abrir la obra (vídeos)</a></p>` : '<p class="tenue">Cliente directo: sin enlace.</p>'}
      ${`<label>Equipo<select name="equipo">
        <option value="">Sin asignar</option>${equipos.map(e => `<option ${equipoDe(o) === e ? 'selected' : ''}>${esc(e)}</option>`).join('')}</select></label>`}
      <fieldset class="rp-corregir"><legend>Corregir datos (tras ver los vídeos)</legend>
        <label>Metros reales<input name="metros" inputmode="decimal" value="${esc(o.metros ?? '')}"></label>
        <label>Calos extra<input name="calosExtra" inputmode="numeric" value="${esc(o.calos_extra ?? '')}"></label>
        <label>Bandeja (preinstalación)<select name="preinstalacion"><option value="">—</option>
          <option value="SÍ" ${si(o.preinstalacion) ? 'selected' : ''}>Sí</option><option value="NO" ${/^no$/i.test(o.preinstalacion || '') ? 'selected' : ''}>No</option></select></label>
        <label>Andamio<select name="andamio"><option value="NO">No</option><option value="SÍ" ${si(o.andamio) ? 'selected' : ''}>Sí</option></select></label>
        <label>Motivo de la corrección (opcional)<input name="motivoCorr" maxlength="200"></label>
      </fieldset>
      ${o.equipo_comparacion ? `<label>Por qué difiere de la propuesta de comparación (${esc(o.equipo_comparacion)})
        <input name="motivoDif" maxlength="300" value="${esc(o.motivo_diferencia || '')}"></label>` : ''}`, { aceptar: 'Guardar' });
    if (!form) return;
    const d = new FormData(form);
    // 1. Equipo (solo en pantalla)
    if (d.has('equipo') && d.get('equipo') !== equipoDe(o)) await mover(o.num, d.get('equipo'));
    // 2. Corrección de datos: solo lo que cambia
    const c = {};
    const met = String(d.get('metros') || '').trim(), calos = String(d.get('calosExtra') || '').trim();
    if (met !== String(o.metros ?? '').trim()) c.metros = met;
    if (calos !== String(o.calos_extra ?? '').trim()) c.calosExtra = calos;
    const pre = String(d.get('preinstalacion') || '');
    if (pre && pre !== (si(o.preinstalacion) ? 'SÍ' : /^no$/i.test(o.preinstalacion || '') ? 'NO' : '')) c.preinstalacion = pre === 'SÍ';
    const and = d.get('andamio') === 'SÍ';
    if (and !== si(o.andamio)) c.andamio = and;
    for (const [campo, v] of Object.entries({ metros: c.metros, calosExtra: c.calosExtra })) {
      if (v !== undefined && v !== '' && !(numero(v) >= 0)) { avisar(`Valor no válido en ${campo === 'metros' ? 'metros' : 'calos extra'}: ${v}`, 'error'); return; }
    }
    if (Object.keys(c).length) await guardar('rpCorregir', { num: o.num, fecha, ...c, motivo: String(d.get('motivoCorr') || '').trim() },
      'Corrección guardada. La propuesta se recalcula en 1-2 minutos.');
    // 3. Motivo de la diferencia con la propuesta de comparación (RF-019)
    const mot = String(d.get('motivoDif') ?? '').trim();
    if (d.has('motivoDif') && mot !== String(o.motivo_diferencia || '').trim()) await guardar('rpMotivo', { num: o.num, fecha, motivo: mot }, 'Motivo guardado.');
  }

  async function guardar(accion, cuerpo, mensaje) {
    ocupado = true; pintar();
    try {
      const r = await api.accionReparto(accion, cuerpo, ejemplo || !!indice?.demo);
      avisar(r.recalculo === 'ya pendiente' ? mensaje.replace('La propuesta se recalcula', 'Ya había un recálculo pendiente; la propuesta se actualiza') : mensaje, 'info');
      await recargarDia(fecha);
    } catch (e) {
      avisar(e.message || String(e), 'error');
    } finally { ocupado = false; pintar(); }
  }

  // ── T018 · Aceptar (RF-014 y RF-017). Manda al backend el equipo que se ve en pantalla (con lo movido a mano y su
  // motivo). Se saltan las obras sin equipo, las que hay que retirar y las ya aceptadas. Lo que incumple una regla se
  // avisa y se pide confirmación, pero se permite (RF-009).
  async function aceptar(filtro, que) {
    const dia = porDia[fecha];
    if (!dia) return;
    const ev = evaluar(dia), equipos = new Set((dia.equipos || []).map(e => e.equipo));
    const todas = (dia.obras || []).filter(filtro);
    const van = todas.filter(o => !deMas(o) && !yaAceptada(o) && equipoDe(o) && equipos.has(equipoDe(o)));
    const fuera = todas.filter(o => !van.includes(o) && !yaAceptada(o));
    if (!van.length) { avisar(fuera.length ? 'No hay obras que aceptar: las que quedan no tienen equipo o hay que retirarlas.' : 'Ya está todo aceptado.', 'aviso'); return; }
    const errores = van.flatMap(o => (ev.porObra[o.num] || []).filter(p => p.nivel === 'error').map(p => `${o.num}: ${p.texto}`))
      .concat([...new Set(van.map(equipoDe))].flatMap(e => (ev.porEquipo[e] || []).filter(p => p.nivel === 'error').map(p => `${e}: ${p.texto}`)));
    const porEquipo = {};
    van.forEach(o => (porEquipo[equipoDe(o)] ||= []).push(o));
    const form = await preguntar(`Aceptar ${que}`, `<p>Se manda al backend: el evento pasa al calendario de su brigada y, en las de ESMOVE, el equipo se asigna en ESBRAIN (puede tardar hasta 20 minutos).</p>
      <ul class="rp-lista">${Object.entries(porEquipo).map(([e, l]) => `<li><strong>${esc(e)}:</strong> ${l.map(o => esc(o.num) + (movidas.has(`${fecha}|${o.num}`) ? ' (movida a mano)' : '')).join(', ')}</li>`).join('')}</ul>
      ${fuera.length ? `<p class="tenue">No van ${fuera.length}: ${fuera.map(o => esc(o.num)).join(', ')} (sin equipo o para retirar).</p>` : ''}
      ${errores.length ? `<p class="rp-regla error">No cumplen las reglas:</p><ul class="rp-lista error">${errores.map(t => `<li>${esc(t)}</li>`).join('')}</ul><p>¿Aceptar igualmente?</p>` : ''}`,
      { aceptar: `Aceptar ${van.length} obra${van.length === 1 ? '' : 's'}`, peligro: errores.length > 0 });
    if (!form) return;
    const obras = van.map(o => {
      const m = movidas.get(`${fecha}|${o.num}`);
      const x = { num: o.num, uuid: o.uuid || '', equipo: equipoDe(o) };
      if (m && m.motivo) x.motivo = m.motivo;
      return x;
    });
    ocupado = true; pintar();
    try {
      await api.accionReparto('rpAceptar', { fecha, obras }, ejemplo || !!indice?.demo);
      van.forEach(o => { o.estado = 'ACEPTADA'; o.equipo_final = equipoDe(o); movidas.delete(`${fecha}|${o.num}`); });
      avisar(`${obras.length} obra${obras.length === 1 ? '' : 's'} aceptada${obras.length === 1 ? '' : 's'}. El estado de cada tarjeta se actualiza solo cuando el backend lo publica.`, 'info', 9000);
      esperarPublicacion('aceptar');
    } catch (e) {
      avisar(e.message || String(e), 'error');
    } finally { ocupado = false; pintar(); }
  }

  // ── T023 · Pedir cambios a Claude (RF-012): el reparto del día en texto al portapapeles y el proyecto en claude.ai ──
  function textoDia() {
    const dia = porDia[fecha], ev = evaluar(dia), L = [];
    L.push(`Reparto del ${diaCorto(fecha)} (${fecha}), propuesta del panel${ejemplo || indice?.demo ? ' (DATOS DE EJEMPLO)' : ''}.`);
    for (const e of dia.equipos || []) {
      const lst = (dia.obras || []).filter(o => !deMas(o) && equipoDe(o) === e.equipo);
      L.push('', `${e.equipo} · ${e.tecnicos || 'sin técnicos'} · ${e.horario || ''} · turnos: ${e.turnos_abiertos || 'ninguno'}${sale(e) ? '' : ' · NO SALE'}`);
      lst.forEach(o => L.push(`- ${o.num} · ${turnoDe(o) === 'M' ? 'mañana' : 'tarde'} · ${o.poblacion || '?'} · ${fmt(numero(o.metros))} m · planta ${o.planta ?? '?'} · ${fmt(numero(o.km_ida))} km · ${o.grupo || '?'}`
        + (movidas.has(`${fecha}|${o.num}`) ? ' · movida a mano' : '') + (o.fijada ? ` · fijada (${String(o.fijada).toLowerCase()})` : '') + (ESTADOS[estadoDe(o)] ? ` · ${ESTADOS[estadoDe(o)][0].toLowerCase()}` : '')
        + (ev.porObra[o.num] || []).map(p => p.nivel === 'ok' ? ` · ${p.texto}` : ` · ⚠ ${p.texto}`).join('')));
      (ev.porEquipo[e.equipo] || []).forEach(p => L.push(`  ⚠ ${p.texto}`));
      if (e.avisos) L.push(`  Avisos: ${e.avisos}`);
    }
    const sin = (dia.obras || []).filter(o => !equipoDe(o) || deMas(o));
    if (sin.length) { L.push('', 'Sin asignar o para retirar:'); sin.forEach(o => L.push(`- ${o.num} · ${o.poblacion || '?'} · ${fmt(numero(o.metros))} m${deMas(o) ? ' · RETIRAR' : ''}${o.avisos ? ' · ' + o.avisos : ''}`)); }
    L.push('', 'Lo que quiero cambiar: ');
    return L.join('\n');
  }
  async function pedirClaude() {
    if (!porDia[fecha]) return;
    const texto = textoDia();
    let copiado = false;
    try { await navigator.clipboard.writeText(texto); copiado = true; } catch { /* sin permiso de portapapeles */ }
    if (copiado) {
      window.open(URL_CLAUDE, '_blank', 'noopener');
      avisar('Reparto del día copiado. Pégalo en una conversación del proyecto en claude.ai y escribe qué quieres cambiar.', 'info', 9000);
      return;
    }
    const form = await preguntar('Copia el reparto del día', `<p>El navegador no ha dejado copiar solo. Selecciona el texto, cópialo y pulsa «Abrir claude.ai».</p>
      <textarea rows="14" readonly class="rp-texto">${esc(texto)}</textarea>`, { aceptar: 'Abrir claude.ai' });
    if (form) window.open(URL_CLAUDE, '_blank', 'noopener');
  }

  async function recalcular() {
    ocupado = true; pintar();
    try {
      const r = await api.accionReparto('rpRecalcular', { fecha }, ejemplo || !!indice?.demo);
      avisar(r.recalculo === 'ya pendiente' ? 'Ya había un recálculo pendiente: la pantalla se actualiza sola cuando termine.'
        : 'Recálculo programado: la pantalla se actualiza sola cuando termine (1-3 minutos).', 'info');
      esperarPublicacion('recalcular');
    } catch (e) { avisar(e.message || String(e), 'error'); }
    finally { ocupado = false; pintar(); }
  }

  recargar();
  return {
    recargar,
    pendiente: () => movidas.size > 0,
    desmontar: () => { vivo = false; if (esperando) clearTimeout(esperando.t); esperando = null; },
  };
}
