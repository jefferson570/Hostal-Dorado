/**
 * public-site/js/efectos.js
 * ---------------------------------------------------------------
 * Movimiento de la página principal: pantalla de entrada, títulos que
 * aparecen palabra por palabra, foto que se expande al bajar, galería
 * horizontal, tarjetas 3D, cursor dorado y botones «magnéticos».
 * Solo es decoración: si este archivo falla, la página y las reservas
 * siguen funcionando igual. Con «movimiento reducido» casi todo se apaga.
 */
(function(){
  'use strict';
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const MOUSE = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const root = document.documentElement;
  const q = (s, r = document) => r.querySelector(s);
  const qa = (s, r = document) => Array.from(r.querySelectorAll(s));
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  root.classList.add('js-fx');

  /* ---------- Dividir títulos en palabras ---------- */
  function dividir(el, clase){
    let n = 0;
    const recorrer = nodo => {
      Array.from(nodo.childNodes).forEach(hijo => {
        if (hijo.nodeType === 3){
          const frag = document.createDocumentFragment();
          hijo.textContent.split(/(\s+)/).forEach(parte => {
            if (!parte) return;
            if (/^\s+$/.test(parte)){ frag.appendChild(document.createTextNode(parte)); return; }
            if (clase){
              const s = document.createElement('span');
              s.className = clase; s.textContent = parte;
              frag.appendChild(s);
            } else {
              const w = document.createElement('span'); w.className = 'w';
              const s = document.createElement('span'); s.textContent = parte;
              s.style.setProperty('--d', n);
              w.appendChild(s); frag.appendChild(w);
            }
            n++;
          });
          hijo.replaceWith(frag);
        } else if (hijo.nodeType === 1) recorrer(hijo);
      });
    };
    recorrer(el);
  }
  if (!RM) qa('[data-split]').forEach(el => dividir(el));

  /* ---------- Aparecer al entrar en pantalla ---------- */
  const marcar = sel => qa(sel).forEach((el, i) => {
    if (!el.hasAttribute('data-reveal')) el.setAttribute('data-reveal', '');
    el.style.setProperty('--d', i % 6);
  });
  marcar('.section-head > p:not(.eyebrow)');
  marcar('.steps li');
  marcar('.amen-list li');
  marcar('.contact-grid > *');
  marcar('.faq details');
  marcar('.fb-promo');

  const io = new IntersectionObserver(entradas => {
    entradas.forEach(e => { if (e.isIntersecting){ e.target.classList.add('visto'); io.unobserve(e.target); } });
  }, { rootMargin: '0px 0px -10% 0px', threshold: 0.05 });
  const observar = el => { if (RM) el.classList.add('visto'); else io.observe(el); };
  qa('[data-reveal]').forEach(observar);
  qa('[data-split]').forEach(el => { if (el.id !== 'hero-titulo') observar(el); });

  /* ---------- Pantalla de entrada ---------- */
  const intro = q('#intro');
  const mostrarPortada = () => { const h = q('#hero-titulo'); if (h) h.classList.add('visto'); };
  // Sale en cada carga (como la página de referencia), pero corta.
  if (!intro || RM){
    if (intro) intro.classList.add('oculto');
    requestAnimationFrame(mostrarPortada);
  } else {
    document.body.classList.add('cargando');
    const cuenta = q('#intro-count'), barra = q('#intro-bar');
    const DUR = 1300, t0 = performance.now();
    let salido = false;
    const salir = () => {
      if (salido) return; salido = true;
      try { sessionStorage.setItem('intro-vista', '1'); } catch (_) {}
      intro.classList.add('fuera');
      document.body.classList.remove('cargando');
      setTimeout(mostrarPortada, 250);
      setTimeout(() => intro.classList.add('oculto'), 1100);
    };
    const paso = ahora => {
      const p = clamp((ahora - t0) / DUR);
      const e = 1 - Math.pow(1 - p, 3);
      cuenta.textContent = String(Math.round(e * 100)).padStart(3, '0');
      barra.style.width = (e * 100) + '%';
      if (p < 1) requestAnimationFrame(paso); else salir();
    };
    requestAnimationFrame(paso);
    setTimeout(salir, 4000); // por si la pestaña está en segundo plano
  }

  /* ---------- Hora actual en Arequipa ---------- */
  const horaAqp = q('#hora-aqp');
  if (horaAqp){
    const fmt = new Intl.DateTimeFormat('es-PE', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Lima' });
    const tic = () => { horaAqp.textContent = fmt.format(new Date()); };
    tic(); setInterval(tic, 15000);
  }

  /* ---------- Video de portada ---------- */
  const video = q('#hero-video');
  if (video){
    const ahorro = navigator.connection && navigator.connection.saveData;
    if (RM || ahorro){ video.removeAttribute('autoplay'); video.pause(); }
    else {
      const intentar = () => { const p = video.play(); if (p && p.catch) p.catch(() => {}); };
      intentar();
      // se pausa cuando no se ve (ahorra batería en el celular)
      new IntersectionObserver(([e]) => { if (e.isIntersecting) intentar(); else video.pause(); }).observe(video);
    }
  }

  /* ---------- Frase grande: palabras que se encienden ---------- */
  const frase = q('#statement-big');
  const DORADAS = ['doce', 'horas,', 'nada'];
  let palabras = [];
  if (frase){
    dividir(frase, 'sw');
    palabras = qa('.sw', frase);
    palabras.forEach(w => { if (DORADAS.includes(w.textContent.toLowerCase())) w.classList.add('dorada'); });
  }

  /* ---------- Galería horizontal ---------- */
  const pin = q('#gallery-pin'), galeria = q('#gallery');
  const usarPin = () => !RM && MOUSE && innerWidth >= 900;
  let recorrido = 0;
  function medirGaleria(){
    if (!pin || !galeria) return;
    if (!usarPin()){ pin.classList.remove('horizontal'); galeria.style.transform = ''; recorrido = 0; return; }
    pin.classList.add('horizontal');
    recorrido = Math.max(0, galeria.scrollWidth - innerWidth);
    pin.style.setProperty('--pin-h', (innerHeight + recorrido) + 'px');
  }

  /* ---------- Todo lo que depende del scroll ---------- */
  const barraLectura = q('#scroll-progress');
  const heroBg = q('.hero-bg'), heroInner = q('.hero-inner'), hero = q('.hero');
  const media = q('#statement-media'), seccionFrase = q('.statement');
  let pedido = false;
  function alScroll(){
    pedido = false;
    const y = scrollY, H = innerHeight;
    const max = root.scrollHeight - H;
    if (barraLectura) barraLectura.style.transform = `scaleX(${max > 0 ? y / max : 0})`;
    if (RM) return;

    // portada: el fondo baja más lento y el texto se aleja
    if (hero && y < hero.offsetHeight){
      heroBg.style.transform = `translate3d(0,${y * 0.3}px,0)`;
      heroInner.style.transform = `translate3d(0,${y * 0.12}px,0)`;
      heroInner.style.opacity = String(clamp(1 - y / (hero.offsetHeight * 0.85)));
    }

    // frase: la foto crece hasta llenar la pantalla y las palabras se encienden
    if (seccionFrase && media){
      const r = seccionFrase.getBoundingClientRect();
      const p = clamp(-r.top / (r.height - H));
      const ea = 1 - Math.pow(1 - clamp(p / 0.42), 3);
      media.style.setProperty('--ci', lerp(22, 0, ea) + '%');
      media.style.setProperty('--cx', lerp(innerWidth < 700 ? 10 : 30, 0, ea) + '%');
      media.style.setProperty('--cr', lerp(28, 0, ea) + 'px');
      media.style.setProperty('--cs', lerp(1.1, 1, ea));
      media.style.setProperty('--cb', lerp(1, 0.7, clamp((p - 0.2) / 0.3)));
      media.style.setProperty('--co', clamp((p - 0.25) / 0.25).toFixed(3));
      const encendidas = Math.round(clamp((p - 0.38) / 0.5) * palabras.length);
      palabras.forEach((w, i) => w.classList.toggle('on', i < encendidas));
    }

    // galería: avanza de lado mientras se baja
    if (recorrido && pin){
      const r = pin.getBoundingClientRect();
      galeria.style.transform = `translate3d(${-clamp(-r.top / recorrido) * recorrido}px,0,0)`;
    }
  }
  const pedirScroll = () => { if (!pedido){ pedido = true; requestAnimationFrame(alScroll); } };
  addEventListener('scroll', pedirScroll, { passive: true });
  addEventListener('resize', () => { medirGaleria(); pedirScroll(); });
  if (galeria) new MutationObserver(() => { medirGaleria(); pedirScroll(); }).observe(galeria, { childList: true });
  medirGaleria(); alScroll();

  /* ---------- Tarjetas de habitación: aparición y efecto 3D ---------- */
  const cajaHab = q('#room-cards');
  function prepararTarjetas(){
    qa('.room-card-st:not(.skeleton):not([data-fx])', cajaHab).forEach((card, i) => {
      card.dataset.fx = '1';
      card.setAttribute('data-reveal', '');
      card.style.setProperty('--d', i % 3);
      observar(card);
      if (!MOUSE || RM) return;
      const foto = q('.room-photo', card);
      card.addEventListener('mousemove', e => {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width, yy = (e.clientY - r.top) / r.height;
        card.classList.add('inclinada');
        card.style.transform = `rotateX(${(0.5 - yy) * 7}deg) rotateY(${(x - 0.5) * 9}deg) translateY(-6px)`;
        if (foto){
          const rf = foto.getBoundingClientRect();
          foto.style.setProperty('--mx', (e.clientX - rf.left) + 'px');
          foto.style.setProperty('--my', (e.clientY - rf.top) + 'px');
        }
      });
      card.addEventListener('mouseleave', () => { card.classList.remove('inclinada'); card.style.transform = ''; });
    });
  }
  if (cajaHab){ new MutationObserver(prepararTarjetas).observe(cajaHab, { childList: true }); prepararTarjetas(); }

  /* ---------- Botones magnéticos ---------- */
  if (MOUSE && !RM){
    qa('.header-cta, .btn-buscar, .btn-fb, .btn-whatsapp').forEach(b => {
      b.setAttribute('data-magnet', '');
      b.addEventListener('mousemove', e => {
        const r = b.getBoundingClientRect();
        b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.22}px,${(e.clientY - r.top - r.height / 2) * 0.3}px)`;
      });
      b.addEventListener('mouseleave', () => { b.style.transform = ''; });
    });
  }

  /* ---------- Cursor dorado ---------- */
  const cursor = q('#cursor'), etiqueta = q('#cursor-label');
  if (cursor && MOUSE && !RM){
    let mx = -100, my = -100, cx = -100, cy = -100;
    addEventListener('mousemove', e => { mx = e.clientX; my = e.clientY; cursor.classList.add('activo'); }, { passive: true });
    document.addEventListener('mouseleave', () => cursor.classList.remove('activo'));
    const mover = () => {
      cx = lerp(cx, mx, 0.2); cy = lerp(cy, my, 0.2);
      cursor.style.transform = `translate3d(${cx}px,${cy}px,0)`;
      requestAnimationFrame(mover);
    };
    requestAnimationFrame(mover);
    document.addEventListener('mouseover', e => {
      const t = e.target;
      const foto = t.closest('.gallery-item, .room-photo, .statement-media, .fb-feed');
      const enlace = !foto && t.closest('a, button, summary, select, input, label');
      cursor.classList.toggle('grande', !!foto);
      cursor.classList.toggle('enlace', !!enlace);
      etiqueta.textContent = foto ? 'Ver' : '';
    });
  }

  /* ---------- Luz dorada que sigue al mouse en la portada ---------- */
  const luz = q('#hero-luz');
  if (luz && hero && MOUSE && !RM){
    hero.addEventListener('mousemove', e => {
      const r = hero.getBoundingClientRect();
      luz.style.setProperty('--hx', (e.clientX - r.left) + 'px');
      luz.style.setProperty('--hy', (e.clientY - r.top) + 'px');
    });
  }

  /* ---------- Onda al hacer clic en los botones ---------- */
  if (!RM){
    document.addEventListener('pointerdown', e => {
      const b = e.target.closest('.btn-buscar, .btn-reservar, .header-cta, .hora-btn, .btn-fb, .btn-whatsapp, .btn-ok');
      if (!b) return;
      if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
      b.style.overflow = 'hidden';
      const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2.2;
      const o = document.createElement('span');
      o.className = 'onda';
      o.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
      b.appendChild(o);
      setTimeout(() => o.remove(), 700);
    });
  }

  /* ---------- ¿A qué hora llegas? ---------- */
  const rango = q('#hora-rango'), tarjetaHora = q('#hora-card');
  if (rango && tarjetaHora){
    const hh = h => String(h).padStart(2, '0') + ':00';
    const selHora = q('#f-hora');
    const astro = q('#hora-astro');
    const momento = h => (h >= 6 && h < 9) ? 'manana' : (h >= 9 && h < 16) ? 'dia' : (h >= 16 && h < 19) ? 'tarde' : 'noche';
    const pintar = () => {
      const h = Number(rango.value), sale = (h + 12) % 24;
      q('#hora-llega').textContent = hh(h);
      q('#hora-sale').textContent = hh(sale);
      q('#hora-btn-txt').textContent = hh(h);
      q('#hora-dia').textContent = h + 12 >= 24 ? 'del día siguiente' : 'del mismo día';
      tarjetaHora.dataset.momento = momento(h);
      // el sol (6 a 19 h) o la luna (19 a 6 h) recorre un arco en el cielo
      const arco = (h >= 6 && h < 19) ? (h - 6) / 13 : ((h + 24 - 19) % 24) / 11;
      // va por la mitad derecha para no tapar el texto
      astro.style.setProperty('--ax', (54 + arco * 38).toFixed(1));
      astro.style.setProperty('--ay', (12 + Math.pow(arco * 2 - 1, 2) * 20).toFixed(1));
    };
    // empieza con la hora que ya está elegida arriba
    if (selHora && selHora.value !== '') rango.value = selHora.value;
    rango.addEventListener('input', pintar);
    if (selHora) selHora.addEventListener('change', () => { rango.value = selHora.value; pintar(); });
    pintar();
    q('#hora-buscar').addEventListener('click', () => {
      if (selHora) selHora.value = rango.value;
      const form = q('#search-form');
      if (form.requestSubmit) form.requestSubmit(); else q('#btn-buscar').click();
    });
  }

  /* ---------- Visor de la galería ---------- */
  const visor = q('#visor');
  if (visor && galeria && typeof visor.showModal === 'function'){
    const img = q('#visor-img'), txt = q('#visor-txt');
    let actual = 0;
    const items = () => qa('.gallery-item', galeria);
    const mostrar = i => {
      const lista = items(); if (!lista.length) return;
      actual = (i + lista.length) % lista.length;
      const fuente = q('img', lista[actual]), cap = q('figcaption', lista[actual]);
      img.classList.remove('entra'); void img.offsetWidth; img.classList.add('entra');
      img.src = fuente.currentSrc || fuente.src; img.alt = fuente.alt;
      txt.textContent = cap ? cap.lastChild.textContent : '';
    };
    galeria.addEventListener('click', e => {
      const it = e.target.closest('.gallery-item'); if (!it) return;
      mostrar(items().indexOf(it));
      visor.showModal();
      document.documentElement.classList.add('modal-abierto');
    });
    visor.addEventListener('click', e => {
      const a = e.target.closest('[data-visor]');
      if (a){ if (a.dataset.visor === 'cerrar') visor.close(); else mostrar(actual + (a.dataset.visor === 'next' ? 1 : -1)); return; }
      if (e.target === visor) visor.close();
    });
    visor.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') mostrar(actual + 1);
      if (e.key === 'ArrowLeft') mostrar(actual - 1);
    });
    visor.addEventListener('close', () => document.documentElement.classList.remove('modal-abierto'));
    // deslizar con el dedo en el celular
    let x0 = null;
    visor.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
    visor.addEventListener('touchend', e => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 50) mostrar(actual + (dx < 0 ? 1 : -1));
    });
    // las fotos de la galería también se abren con el teclado
    new MutationObserver(() => items().forEach(it => {
      if (it.hasAttribute('tabindex')) return;
      it.setAttribute('tabindex', '0'); it.setAttribute('role', 'button');
      it.setAttribute('aria-label', 'Ampliar foto: ' + (q('img', it).alt || ''));
      it.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); it.click(); } });
    })).observe(galeria, { childList: true });
  }

  /* =================================================================
     ESTILO «TYSHA»: desplazamiento con inercia, fondo que cambia de
     color por sección, textos revueltos, contadores y fotos cortina.
     ================================================================= */

  /* ---------- Desplazamiento suave con inercia (solo rueda del mouse) ---------- */
  if (MOUSE && !RM){
    let objetivo = scrollY, actualY = scrollY, animando = false;
    const maxY = () => root.scrollHeight - innerHeight;
    const bloqueado = t => document.documentElement.classList.contains('modal-abierto') ||
      (t && t.closest && t.closest('dialog, select, .contact-map, [data-scroll-propio]'));
    const correr = () => {
      actualY = lerp(actualY, objetivo, 0.085);
      if (Math.abs(objetivo - actualY) < 0.5){ actualY = objetivo; animando = false; }
      root.style.scrollBehavior = 'auto';
      scrollTo(0, actualY);
      if (animando) requestAnimationFrame(correr);
    };
    addEventListener('wheel', e => {
      if (e.ctrlKey || bloqueado(e.target)) return;
      e.preventDefault();
      if (!animando){ objetivo = actualY = scrollY; }
      const paso = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
      objetivo = clamp(objetivo + paso, 0, maxY());
      if (!animando){ animando = true; requestAnimationFrame(correr); }
    }, { passive: false });
    // si se mueve con teclado, barra o enlaces, sigue desde ahí
    addEventListener('scroll', () => { if (!animando){ objetivo = actualY = scrollY; } }, { passive: true });
    document.addEventListener('click', e => {
      const a = e.target.closest('a[href^="/#"], a[href^="#"]');
      if (!a) return;
      const id = a.getAttribute('href').split('#')[1];
      const destino = id && document.getElementById(id);
      if (!destino) return;
      e.preventDefault();
      if (!animando){ objetivo = actualY = scrollY; }
      objetivo = clamp(destino.getBoundingClientRect().top + scrollY - 70, 0, maxY());
      if (!animando){ animando = true; requestAnimationFrame(correr); }
      history.replaceState(null, '', '#' + id);
    });
  }

  /* ---------- El fondo de la página cambia de color por sección ---------- */
  const tonos = qa('[data-tono]');
  if (tonos.length && 'IntersectionObserver' in window){
    const ioTono = new IntersectionObserver(entradas => {
      entradas.forEach(e => { if (e.isIntersecting) document.body.style.setProperty('--tono', e.target.dataset.tono); });
    }, { rootMargin: '-45% 0px -45% 0px' });
    tonos.forEach(t => ioTono.observe(t));
  }

  /* ---------- Textos que se revuelven antes de aparecer ---------- */
  const SIMBOLOS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789·/—';
  function revolver(el){
    if (RM || el.dataset.revolviendo === '1') return;
    const final = el.dataset.textoFinal || (el.dataset.textoFinal = el.textContent);
    el.dataset.revolviendo = '1';
    const largo = final.length, t0 = performance.now(), DUR = 700;
    const paso = ahora => {
      const p = clamp((ahora - t0) / DUR);
      const fijas = Math.floor(p * largo);
      let s = '';
      for (let i = 0; i < largo; i++){
        const c = final[i];
        s += (i < fijas || c === ' ') ? c : SIMBOLOS[(Math.random() * SIMBOLOS.length) | 0];
      }
      el.textContent = s;
      if (p < 1) requestAnimationFrame(paso); else { el.textContent = final; el.dataset.revolviendo = '0'; }
    };
    requestAnimationFrame(paso);
  }
  const revolvibles = qa('.eyebrow, .hero-eyebrow, .gallery-hint, .hero-foot > span:last-child, .stat small');
  // solo se revuelve el texto, no los íconos que haya dentro
  revolvibles.forEach(el => {
    const nodo = Array.from(el.childNodes).filter(n => n.nodeType === 3 && n.textContent.trim()).pop();
    if (!nodo) return;
    const span = document.createElement('span'); span.textContent = nodo.textContent;
    nodo.replaceWith(span);
    el._rev = span;
  });
  if (!RM){
    const ioRev = new IntersectionObserver(entradas => entradas.forEach(e => {
      if (e.isIntersecting && e.target._rev){ revolver(e.target._rev); ioRev.unobserve(e.target); }
    }), { threshold: 0.6 });
    revolvibles.forEach(el => el._rev && ioRev.observe(el));
    if (MOUSE) qa('.site-nav a:not(.header-cta):not(.nav-fb)').forEach(a => a.addEventListener('mouseenter', () => revolver(a)));
  }

  /* ---------- Contadores ---------- */
  const contadores = qa('[data-count]');
  const contar = el => {
    const fin = Number(el.dataset.count), t0 = performance.now(), DUR = 1600;
    const paso = ahora => {
      const p = clamp((ahora - t0) / DUR), e = 1 - Math.pow(1 - p, 4);
      el.textContent = Math.round(fin * e);
      if (p < 1) requestAnimationFrame(paso);
    };
    requestAnimationFrame(paso);
  };
  if (RM) contadores.forEach(el => { el.textContent = el.dataset.count; });
  else {
    const ioCont = new IntersectionObserver(entradas => entradas.forEach(e => {
      if (e.isIntersecting){ contar(e.target); ioCont.unobserve(e.target); }
    }), { threshold: 0.6 });
    contadores.forEach(el => ioCont.observe(el));
  }

  /* ---------- La galería entra con cortina ---------- */
  if (galeria) observar(galeria);

  /* ---------- Fotos que flotan a distinta velocidad al bajar ---------- */
  if (!RM){
    let flotantes = [];
    const recogerFlotantes = () => { flotantes = qa('.room-photo img, .fb-feed img, .statement-media img'); };
    const flotar = () => {
      const H = innerHeight;
      flotantes.forEach((img, i) => {
        const r = img.parentElement.getBoundingClientRect();
        if (r.bottom < -100 || r.top > H + 100) return;
        const centro = (r.top + r.height / 2 - H / 2) / H; // -1 … 1
        const fuerza = img.closest('.fb-feed') ? 30 + (i % 3) * 18 : 34;
        img.style.translate = `0 ${(-centro * fuerza).toFixed(1)}px`;
      });
    };
    if (cajaHab) new MutationObserver(recogerFlotantes).observe(cajaHab, { childList: true });
    recogerFlotantes();
    addEventListener('scroll', () => requestAnimationFrame(flotar), { passive: true });
    flotar();
  }
})();
