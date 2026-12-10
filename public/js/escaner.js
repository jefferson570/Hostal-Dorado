/**
 * escaner.js — lector de códigos de barras con la cámara del celular o la laptop.
 * ---------------------------------------------------------------
 *   Escaner.abrir({ titulo }) → Promise<string|null>
 *
 * Abre una pantalla con la cámara trasera, lee códigos EAN-13, EAN-8,
 * UPC-A/E, Code 128 y Code 39, vibra y suena al detectar, y devuelve el
 * código. También acepta el código escrito a mano o desde una pistola
 * lectora USB/Bluetooth (que "escribe" el código y presiona Enter).
 *
 * Usa el detector nativo del navegador cuando existe (Chrome/Android) y,
 * si no, la librería ZXing (/vendor/zxing.min.js, Apache 2.0), que
 * funciona también en iPhone. La cámara solo funciona con HTTPS
 * (o en localhost).
 */
(function () {
  'use strict';

  const css = `
  .esc-capa{position:fixed;inset:0;z-index:2000;background:#0d0906;display:flex;flex-direction:column;color:#fff;font-family:Inter,system-ui,sans-serif}
  .esc-top{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;gap:10px}
  .esc-top b{font-size:16px}
  .esc-x{background:rgba(255,255,255,.12);border:0;color:#fff;border-radius:10px;width:40px;height:40px;font-size:22px;cursor:pointer}
  .esc-vista{position:relative;flex:1;overflow:hidden;background:#000}
  .esc-vista video{width:100%;height:100%;object-fit:cover}
  .esc-marco{position:absolute;left:8%;right:8%;top:35%;height:30%;border:3px solid #E8C766;border-radius:16px;box-shadow:0 0 0 9999px rgba(0,0,0,.45)}
  .esc-linea{position:absolute;left:4%;right:4%;top:50%;height:2px;background:#ff4d4d;box-shadow:0 0 10px #ff4d4d;animation:escL 1.6s ease-in-out infinite}
  @keyframes escL{0%,100%{transform:translateY(-40px)}50%{transform:translateY(40px)}}
  .esc-msg{position:absolute;left:0;right:0;bottom:18px;text-align:center;font-size:15px;font-weight:600;text-shadow:0 1px 4px #000;padding:0 16px}
  .esc-pie{padding:14px 16px 20px;display:flex;gap:8px}
  .esc-pie input{flex:1;padding:13px;border-radius:12px;border:0;font-size:16px}
  .esc-pie button{padding:0 16px;border-radius:12px;border:0;background:#E8C766;color:#241811;font-weight:800;font-size:15px;cursor:pointer}
  .esc-flash{animation:escF .35s}
  @keyframes escF{0%{background:#2f7d4f}100%{background:#000}}`;
  let estiloPuesto = false;

  const FORMATOS_NATIVOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'];

  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = 1450; g.gain.value = 0.12; o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + 0.12); setTimeout(() => ctx.close(), 300);
    } catch (_) { /* sin audio */ }
    try { navigator.vibrate && navigator.vibrate(80); } catch (_) { /* sin vibración */ }
  }

  function abrir({ titulo = 'Escanea el código de barras' } = {}) {
    if (!estiloPuesto) { const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st); estiloPuesto = true; }

    return new Promise(resolve => {
      const capa = document.createElement('div');
      capa.className = 'esc-capa';
      capa.innerHTML = `
        <div class="esc-top"><b></b><button class="esc-x" type="button" aria-label="Cerrar">×</button></div>
        <div class="esc-vista"><video playsinline muted autoplay></video><div class="esc-marco"><div class="esc-linea"></div></div><div class="esc-msg">Abriendo la cámara…</div></div>
        <form class="esc-pie"><input type="text" inputmode="numeric" autocomplete="off" placeholder="…o escribe el código" aria-label="Código de barras"><button type="submit">OK</button></form>`;
      capa.querySelector('b').textContent = titulo;
      document.body.appendChild(capa);

      const video = capa.querySelector('video');
      const msg = capa.querySelector('.esc-msg');
      const vista = capa.querySelector('.esc-vista');
      let stream = null, zxing = null, timer = null, terminado = false;

      function cerrar(codigo) {
        if (terminado) return; terminado = true;
        clearInterval(timer);
        try { zxing && zxing.reset(); } catch (_) { /* */ }
        try { stream && stream.getTracks().forEach(t => t.stop()); } catch (_) { /* */ }
        capa.remove();
        document.removeEventListener('keydown', onEsc);
        resolve(codigo || null);
      }
      function detectado(codigo) {
        codigo = String(codigo || '').trim();
        if (!codigo || terminado) return;
        beep(); vista.classList.add('esc-flash');
        msg.textContent = '✔ ' + codigo;
        setTimeout(() => cerrar(codigo), 250);
      }
      const onEsc = e => { if (e.key === 'Escape') cerrar(null); };
      document.addEventListener('keydown', onEsc);
      capa.querySelector('.esc-x').onclick = () => cerrar(null);
      capa.querySelector('form').onsubmit = e => {
        e.preventDefault();
        const v = capa.querySelector('input').value.replace(/\s+/g, '');
        if (v.length >= 3) detectado(v);
      };

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        msg.textContent = 'Este navegador no permite usar la cámara aquí. Escribe el código abajo.';
        capa.querySelector('input').focus();
        return;
      }

      const camara = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };

      (async () => {
        // 1) Detector nativo (rápido, Chrome/Android)
        if ('BarcodeDetector' in window) {
          try {
            const soportados = await window.BarcodeDetector.getSupportedFormats();
            const formatos = FORMATOS_NATIVOS.filter(f => soportados.includes(f));
            if (formatos.length) {
              const det = new window.BarcodeDetector({ formats: formatos });
              stream = await navigator.mediaDevices.getUserMedia(camara);
              if (terminado) { stream.getTracks().forEach(t => t.stop()); return; }
              video.srcObject = stream; await video.play();
              msg.textContent = 'Apunta al código de barras';
              timer = setInterval(async () => {
                if (terminado || video.readyState < 2) return;
                try { const r = await det.detect(video); if (r && r.length) detectado(r[0].rawValue); } catch (_) { /* sigue */ }
              }, 180);
              return;
            }
          } catch (e) {
            if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return sinPermiso();
            // si falla el nativo, probamos con ZXing
          }
        }
        // 2) ZXing (iPhone, Firefox, PCs)
        if (!window.ZXing) { msg.textContent = 'No se pudo cargar el lector. Escribe el código abajo.'; return; }
        try {
          const Z = window.ZXing;
          const hints = new Map();
          hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
            Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A,
            Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39,
          ]);
          zxing = new Z.BrowserMultiFormatReader(hints, 200);
          msg.textContent = 'Apunta al código de barras';
          await zxing.decodeFromConstraints(camara, video, (res) => { if (res) detectado(res.getText()); });
          stream = video.srcObject;
        } catch (e) {
          if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) return sinPermiso();
          msg.textContent = 'No se pudo abrir la cámara. Escribe el código abajo.';
        }
      })();

      function sinPermiso() {
        msg.textContent = 'Sin permiso para la cámara. Actívalo en el candado de la barra de direcciones, o escribe el código abajo.';
      }
    });
  }

  window.Escaner = { abrir };
})();
