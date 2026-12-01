/* Extractor semanal — Seguimiento Vesprini (Deonics Extranet)
   Ejecutar en una pestaña de https://transcontweb.neuralsoft.com (sesión iniciada):
     eval(await fetch('https://martinsrodriguez1976-ctrl.github.io/reporte-seguimiento-vesprini/extract.js?v='+Date.now()).then(r=>r.text()))
   Luego: await window.VESP.run()   -> devuelve resumen de control
   El JSON final queda en window.VESP.json y en un <textarea id="vesp-out">; el botón "COPIAR" lo copia al portapapeles.
*/
(function () {
  const BASE = 'https://martinsrodriguez1976-ctrl.github.io/reporte-seguimiento-vesprini/data.json';
  const DIAS = 90, CONC = 6;
  const pad = n => String(n).padStart(2, '0');
  const iso = (f, h) => { const [d, m, y] = f.split('/'); return y + '-' + m + '-' + d + 'T' + (h || '00:00').slice(0, 5); };
  const tr = s => (typeof s === 'string' ? s.trim() : s);
  const q = (path, params) => path + String.fromCharCode(63) + Object.entries(params).map(([k, v]) => k + String.fromCharCode(61) + encodeURIComponent(v)).join(String.fromCharCode(38));
  const getJSON = async url => { const r = await fetch(url, { credentials: 'include' }); const t = await r.text(); if (t.trim().startsWith('<')) throw new Error('SESION: respuesta HTML (¿login vencido?)'); return JSON.parse(t); };

  function obsFecha(obs, ingISO, entISO) {
    if (!obs) return null;
    const m = obs.match(/(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?/);
    if (!m) return null;
    let y = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : entISO.slice(0, 4);
    const cand = y + '-' + pad(m[2]) + '-' + pad(m[1]);
    if (!m[3] && cand > entISO.slice(0, 10)) y = String(+y - 1);
    const c2 = y + '-' + pad(m[2]) + '-' + pad(m[1]);
    if (c2 >= ingISO.slice(0, 10) && c2 <= entISO.slice(0, 10)) return c2 + 'T12:00';
    return null;
  }

  function procesar(r, traza, det) {
    const asc = traza.slice().reverse();
    const first = mv => asc.find(x => tr(x.movimiento) === mv);
    const ingE = first('INGRESO') || asc[0];
    const hrE = first('HOJA DE RUTA'), dsE = first('DESCARGA DE HOJA DE RUTA'), repE = first('REPARTO'), rendE = first('RENDICION CP');
    const entE = asc.find(x => tr(x.estado) === 'ENTREGADO CONFORME');
    const t = x => x ? iso(x.fecha, x.hora) : null;
    const ing = t(ingE), ent = t(entE);
    const obsAll = traza.map(x => tr(x.observacion) || '').join(' | ').toUpperCase();
    let entReal = ent, entFuente = ent ? 'registro' : null;
    if (entE) { const of = obsFecha(tr(entE.observacion), ing, ent); if (of && of.slice(0, 10) < ent.slice(0, 10)) { entReal = of; entFuente = 'observacion'; } }
    const last = traza[0] || {};
    return {
      f: r.fechacarta, c: r.comprobante, ds: r.destinatario, dir: r.direccion, lo: r.localidad, cd: r.cddestino, re: r.remitente,
      e: r.estacprs, est: r.estadocarta, b: r.bultos, s: r.seguimiento, cb: r.codigobarra,
      k: Math.round(det.reduce((s, x) => s + (x.kilos || 0), 0) * 10) / 10,
      rm: det.map(x => tr(x.remito)).filter(Boolean).join(', '),
      ing, hr: t(hrE), desc: t(dsE), rep: t(repE), ent, entReal, entFuente, rend: t(rendE),
      reprog: traza.some(x => tr(x.movimiento) === 'MODIFICACION') || /TURNO|FECHA DE ENTREGA|FECHA ENTREGA|ENTREGA PROGRAMADA/.test(obsAll),
      svd: /S\s*\/?\s*V\s*\/?\s*D/.test(obsAll),
      anul: traza.filter(x => /^ANUL/.test(tr(x.movimiento))).length,
      ult: { t: t(last), mov: tr(last.movimiento), est: tr(last.estado), obs: tr(last.observacion) || '' },
      tz: asc.map(x => [iso(x.fecha, x.hora), tr(x.movimiento), tr(x.estado), (tr(x.observacion) || '').slice(0, 80)])
    };
  }

  async function run() {
    const t0 = Date.now();
    const cab = (await getJSON(q('/Tracking/CST_CartaPorte', { sFecha: DIAS, sRemito: '', sDesti: '', sEstado: 0, sCodBar: '' })))
      .map(o => { const x = {}; for (const k in o) x[k] = tr(o[k]); return x; });
    const out = new Array(cab.length); let i = 0, errs = [];
    async function worker() {
      while (i < cab.length) {
        const j = i++, r = cab[j];
        for (let a = 0; a < 3; a++) {
          try {
            const traza = await getJSON(q('/Tracking/CST_TrazaTransporte', { iwCPRS: r.seguimiento }));
            const det = await getJSON(q('/Tracking/CST_DetalleTransporte', { iwCPRS: r.seguimiento }));
            out[j] = procesar(r, traza, det); break;
          } catch (e) { if (a === 2) errs.push(r.comprobante + ': ' + e.message); }
        }
      }
    }
    await Promise.all(Array.from({ length: CONC }, worker));
    const nuevos = out.filter(Boolean);
    // Merge con histórico publicado (conserva envíos que ya salieron de la ventana de 90 días)
    let previo = { envios: [] };
    try { previo = await fetch(BASE + String.fromCharCode(63) + 'v' + String.fromCharCode(61) + Date.now()).then(r => r.ok ? r.json() : { envios: [] }); } catch (e) { }
    const set = new Set(nuevos.map(x => x.c));
    const hist = (previo.envios || []).filter(x => !set.has(x.c)).map(x => (x.fueraVentana = true, x));
    const envios = nuevos.concat(hist).sort((a, b) => (b.ing || '').localeCompare(a.ing || ''));
    const now = new Date();
    const corte = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + 'T' + pad(now.getHours()) + ':' + pad(now.getMinutes());
    const data = { meta: { corte, fuente: 'Deonics Extranet — Transporte Vesprini SA', ventanaDias: DIAS, enVentana: nuevos.length, historico: hist.length, errores: errs }, envios };
    const json = JSON.stringify(data);
    window.VESP.data = data; window.VESP.json = json;
    let ta = document.getElementById('vesp-out');
    if (!ta) {
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;top:10px;right:10px;z-index:99999;background:#161d19;color:#eef2ef;padding:12px;border:2px solid #7fae86;border-radius:8px;font:13px monospace;width:320px';
      box.innerHTML = '<div id="vesp-msg"></div><textarea id="vesp-out" style="width:100%;height:60px"></textarea><button id="vesp-copy" style="width:100%;padding:12px;font-size:16px;background:#4f7d5c;color:#fff;border:0;border-radius:6px;cursor:pointer">COPIAR</button>';
      document.body.appendChild(box); ta = document.getElementById('vesp-out');
      document.getElementById('vesp-copy').onclick = () => { ta.select(); const ok = document.execCommand('copy'); document.getElementById('vesp-msg').textContent = ok ? 'Copiado ' + json.length + ' chars' : 'Fallo copia'; window.VESP.copied = ok; };
    }
    ta.value = json;
    const resumen = {
      cabeceras: cab.length, procesados: nuevos.length, errores: errs.length, historico: hist.length, total: envios.length, chars: json.length,
      bultosCab: cab.reduce((s, r) => s + (r.bultos || 0), 0), bultosOut: nuevos.reduce((s, r) => s + (r.b || 0), 0),
      pendientes: nuevos.filter(r => r.e !== 7).length, seg: Math.round((Date.now() - t0) / 1000)
    };
    document.getElementById('vesp-msg').textContent = JSON.stringify(resumen);
    window.VESP.resumen = resumen;
    return resumen;
  }
  window.VESP = { run };
})();
