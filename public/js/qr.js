/**
 * qr.js — generador de códigos QR sin librerías externas.
 * ---------------------------------------------------------------
 * Codifica un texto (modo byte, UTF-8) con corrección de errores
 * nivel M (~15 %), versiones 1 a 10 (hasta ~210 caracteres: de sobra
 * para un enlace). Sigue el estándar ISO/IEC 18004 (misma estructura
 * que la librería libre "qrcodegen" de Nayuki).
 *
 * Uso:  QR.svg('https://…', { size: 260 })  → texto SVG
 */
(function (global) {
  'use strict';

  // Tablas para nivel M, índice = versión (1..10).
  const ECC_POR_BLOQUE = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  const NUM_BLOQUES    = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  const ECL_FORMATO = 0; // bits de formato del nivel M

  const bit = (x, i) => ((x >>> i) & 1) !== 0;

  function modulosDatos(ver) {
    let r = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const n = Math.floor(ver / 7) + 2;
      r -= (25 * n - 10) * n - 55;
      if (ver >= 7) r -= 36;
    }
    return r;
  }
  const codewordsDatos = ver => Math.floor(modulosDatos(ver) / 8) - ECC_POR_BLOQUE[ver] * NUM_BLOQUES[ver];

  /* ---------- Reed-Solomon en GF(256) ---------- */
  function mul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }
  function divisor(grado) {
    const r = new Array(grado).fill(0);
    r[grado - 1] = 1;
    let raiz = 1;
    for (let i = 0; i < grado; i++) {
      for (let j = 0; j < r.length; j++) {
        r[j] = mul(r[j], raiz);
        if (j + 1 < r.length) r[j] ^= r[j + 1];
      }
      raiz = mul(raiz, 0x02);
    }
    return r;
  }
  function residuo(datos, div) {
    const r = div.map(() => 0);
    for (const b of datos) {
      const f = b ^ r.shift();
      r.push(0);
      div.forEach((c, i) => { r[i] ^= mul(c, f); });
    }
    return r;
  }

  function codificar(texto) {
    const bytes = Array.from(new TextEncoder().encode(texto));
    let ver = 1;
    for (; ver <= 10; ver++) {
      const bitsCuenta = ver <= 9 ? 8 : 16;
      if (4 + bitsCuenta + bytes.length * 8 <= codewordsDatos(ver) * 8) break;
    }
    if (ver > 10) throw new Error('Texto demasiado largo para el QR.');

    /* ---------- Bits de datos ---------- */
    const bits = [];
    const poner = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    poner(0x4, 4);                       // modo byte
    poner(bytes.length, ver <= 9 ? 8 : 16);
    bytes.forEach(b => poner(b, 8));
    const capacidad = codewordsDatos(ver) * 8;
    poner(0, Math.min(4, capacidad - bits.length)); // terminador
    poner(0, (8 - bits.length % 8) % 8);
    for (let p = 0xEC; bits.length < capacidad; p ^= 0xEC ^ 0x11) poner(p, 8);
    const datos = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      datos.push(b);
    }

    /* ---------- Bloques + corrección + intercalado ---------- */
    const nb = NUM_BLOQUES[ver];
    const eccLen = ECC_POR_BLOQUE[ver];
    const total = Math.floor(modulosDatos(ver) / 8);
    const cortos = nb - total % nb;
    const largoCorto = Math.floor(total / nb);
    const div = divisor(eccLen);
    const bloques = [];
    for (let i = 0, k = 0; i < nb; i++) {
      const dat = datos.slice(k, k + largoCorto - eccLen + (i < cortos ? 0 : 1));
      k += dat.length;
      const ecc = residuo(dat, div);
      if (i < cortos) dat.push(0);
      bloques.push(dat.concat(ecc));
    }
    const final = [];
    for (let i = 0; i < bloques[0].length; i++) {
      bloques.forEach((b, j) => {
        if (i !== largoCorto - eccLen || j >= cortos) final.push(b[i]);
      });
    }

    /* ---------- Matriz ---------- */
    const n = ver * 4 + 17;
    const m = Array.from({ length: n }, () => new Array(n).fill(false));
    const fija = Array.from({ length: n }, () => new Array(n).fill(false));
    const set = (x, y, v) => { m[y][x] = v; fija[y][x] = true; };

    for (let i = 0; i < n; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    const buscador = (x, y) => {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && xx < n && yy >= 0 && yy < n) set(xx, yy, d !== 2 && d !== 4);
      }
    };
    buscador(3, 3); buscador(n - 4, 3); buscador(3, n - 4);

    if (ver > 1) {
      const na = Math.floor(ver / 7) + 2;
      const paso = Math.ceil((ver * 4 + 4) / (na * 2 - 2)) * 2;
      const pos = [6];
      for (let p = n - 7; pos.length < na; p -= paso) pos.splice(1, 0, p);
      for (let i = 0; i < na; i++) for (let j = 0; j < na; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === na - 1) || (i === na - 1 && j === 0)) continue;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          set(pos[i] + dx, pos[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }

    const formato = mask => {
      const d = (ECL_FORMATO << 3) | mask;
      let r = d;
      for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const b = ((d << 10) | r) ^ 0x5412;
      for (let i = 0; i <= 5; i++) set(8, i, bit(b, i));
      set(8, 7, bit(b, 6)); set(8, 8, bit(b, 7)); set(7, 8, bit(b, 8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(b, i));
      for (let i = 0; i < 8; i++) set(n - 1 - i, 8, bit(b, i));
      for (let i = 8; i < 15; i++) set(8, n - 15 + i, bit(b, i));
      set(8, n - 8, true);
    };
    formato(0); // reserva las zonas de formato

    if (ver >= 7) {
      let r = ver;
      for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
      const b = (ver << 12) | r;
      for (let i = 0; i < 18; i++) {
        const a = n - 11 + i % 3, c = Math.floor(i / 3);
        set(a, c, bit(b, i)); set(c, a, bit(b, i));
      }
    }

    // Colocación en zigzag de los codewords.
    let k = 0;
    for (let der = n - 1; der >= 1; der -= 2) {
      if (der === 6) der = 5;
      for (let v = 0; v < n; v++) for (let j = 0; j < 2; j++) {
        const x = der - j;
        const arriba = ((der + 1) & 2) === 0;
        const y = arriba ? n - 1 - v : v;
        if (!fija[y][x] && k < final.length * 8) {
          m[y][x] = bit(final[k >>> 3], 7 - (k & 7));
          k++;
        }
      }
    }

    const mascaras = [
      (x, y) => (x + y) % 2 === 0,
      (x, y) => y % 2 === 0,
      (x) => x % 3 === 0,
      (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
      (x, y) => x * y % 2 + x * y % 3 === 0,
      (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
      (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0,
    ];
    const aplicar = i => {
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        if (!fija[y][x] && mascaras[i](x, y)) m[y][x] = !m[y][x];
      }
    };
    // Penalización simplificada (rachas, bloques 2x2 y balance claro/oscuro).
    const penalidad = () => {
      let p = 0, oscuros = 0;
      for (let y = 0; y < n; y++) {
        let rx = 1, ry = 1;
        for (let x = 0; x < n; x++) {
          if (m[y][x]) oscuros++;
          if (x > 0) {
            if (m[y][x] === m[y][x - 1]) { rx++; if (rx === 5) p += 3; else if (rx > 5) p++; } else rx = 1;
            if (m[x][y] === m[x - 1][y]) { ry++; if (ry === 5) p += 3; else if (ry > 5) p++; } else ry = 1;
          }
          if (x > 0 && y > 0 && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x] && m[y][x] === m[y - 1][x - 1]) p += 3;
        }
      }
      return p + Math.floor(Math.abs(oscuros * 20 - n * n * 10) / (n * n)) * 10;
    };
    let mejor = 0, mejorP = Infinity;
    for (let i = 0; i < 8; i++) {
      aplicar(i); formato(i);
      const p = penalidad();
      if (p < mejorP) { mejorP = p; mejor = i; }
      aplicar(i); // deshace (XOR)
    }
    aplicar(mejor); formato(mejor);
    return m;
  }

  function svg(texto, { size = 256, margen = 4, color = '#000', fondo = '#fff' } = {}) {
    const m = codificar(texto);
    const n = m.length + margen * 2;
    let d = '';
    m.forEach((fila, y) => fila.forEach((v, x) => { if (v) d += `M${x + margen},${y + margen}h1v1h-1z`; }));
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="Código QR"><rect width="${n}" height="${n}" fill="${fondo}"/><path d="${d}" fill="${color}"/></svg>`;
  }

  global.QR = { svg, matriz: codificar };
})(typeof window !== 'undefined' ? window : globalThis);
