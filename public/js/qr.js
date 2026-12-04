/* ============================================================
   محرك توليد رموز الاستجابة السريعة QR Code SVG (صفر تبعيات)
   متوافق مع معيار ISO/IEC 18004 (الإصدارات 1 إلى 6 - مستوى تصحيح الخطأ M)
   ============================================================ */
(function (root) {
  'use strict';

  const VERSIONS_M = [
    null,
    { size: 21, total: 26, data: 16, blocks: 1, ecPerBlock: 10, align: [] },
    { size: 25, total: 44, data: 28, blocks: 1, ecPerBlock: 16, align: [6, 18] },
    { size: 29, total: 70, data: 44, blocks: 1, ecPerBlock: 26, align: [6, 22] },
    { size: 33, total: 100, data: 64, blocks: 2, ecPerBlock: 18, align: [6, 26] },
    { size: 37, total: 134, data: 86, blocks: 2, ecPerBlock: 24, align: [6, 30] },
    { size: 41, total: 172, data: 108, blocks: 4, ecPerBlock: 16, align: [6, 34] }
  ];

  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(deg) {
    let poly = [1];
    for (let i = 0; i < deg; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGenerator(ecLen);
    const res = new Uint8Array(data.length + ecLen);
    res.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  function encodeDataBytes(text) {
    const bytes = new TextEncoder().encode(String(text || ''));
    let ver = -1;
    for (let v = 1; v < VERSIONS_M.length; v++) {
      if (bytes.length <= VERSIONS_M[v].data - 2) {
        ver = v;
        break;
      }
    }
    if (ver === -1) return null;
    const spec = VERSIONS_M[ver];

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = spec.data * 8;
    const termLen = Math.min(4, maxBits - bits.length);
    pushBits(0, termLen);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b];
      codewords.push(byte);
    }
    const padBytes = [0xec, 0x11];
    let p = 0;
    while (codewords.length < spec.data) {
      codewords.push(padBytes[p++ % 2]);
    }

    // تقسيم الكلمات البرمجية إلى كتل وتوليد تصحيح الخطأ ثم تداخل الكتل
    const blockLen = spec.data / spec.blocks;
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < spec.blocks; b++) {
      const slice = Uint8Array.from(codewords.slice(b * blockLen, (b + 1) * blockLen));
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, spec.ecPerBlock));
    }

    const interleaved = [];
    for (let i = 0; i < blockLen; i++) {
      for (let b = 0; b < spec.blocks; b++) interleaved.push(dataBlocks[b][i]);
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
      for (let b = 0; b < spec.blocks; b++) interleaved.push(ecBlocks[b][i]);
    }

    return { ver, spec, interleaved };
  }

  function buildMatrix(spec, interleaved) {
    const N = spec.size;
    const mat = Array.from({ length: N }, () => new Int8Array(N)); // 0/1 values
    const isFunc = Array.from({ length: N }, () => new Uint8Array(N));

    const setMod = (r, c, val, fn = true) => {
      if (r < 0 || c < 0 || r >= N || c >= N) return;
      mat[r][c] = val ? 1 : 0;
      if (fn) isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || c < 0 || r >= N || c >= N) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setMod(r, c, inBox && (border || center), true);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, N - 7);
    drawFinder(N - 7, 0);

    // Alignment patterns
    if (spec.align.length >= 2) {
      for (const r0 of spec.align) {
        for (const c0 of spec.align) {
          if (isFunc[r0][c0]) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const border = Math.abs(dr) === 2 || Math.abs(dc) === 2;
              const center = dr === 0 && dc === 0;
              setMod(r0 + dr, c0 + dc, border || center, true);
            }
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < N - 8; i++) {
      const bit = i % 2 === 0;
      if (!isFunc[6][i]) setMod(6, i, bit, true);
      if (!isFunc[i][6]) setMod(i, 6, bit, true);
    }

    // Dark module & reserve format area
    setMod(N - 8, 8, 1, true);
    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        isFunc[8][i] = 1;
        isFunc[i][8] = 1;
      }
    }
    for (let i = N - 8; i < N; i++) isFunc[8][i] = 1;
    for (let i = N - 7; i < N; i++) isFunc[i][8] = 1;

    // Place data bits (zigzag)
    let bitIdx = 0;
    const totalBits = interleaved.length * 8;
    const getBit = (idx) => {
      if (idx >= totalBits) return 0;
      return (interleaved[idx >> 3] >> (7 - (idx & 7))) & 1;
    };

    let upward = true;
    for (let right = N - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let i = 0; i < N; i++) {
        const r = upward ? N - 1 - i : i;
        for (let dx = 0; dx < 2; dx++) {
          const c = right - dx;
          if (!isFunc[r][c]) {
            mat[r][c] = getBit(bitIdx++);
          }
        }
      }
      upward = !upward;
    }

    // Format info BCH for Level M (00) + mask 0..7
    const maskFns = [
      (r, c) => (r + c) % 2 === 0,
      (r, c) => r % 2 === 0,
      (r, c) => c % 3 === 0,
      (r, c) => (r + c) % 3 === 0,
      (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
      (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
      (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
      (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
    ];

    function writeFormat(grid, maskId) {
      const data5 = (0b00 << 3) | maskId; // EC Level M = 00
      let rem = data5 << 10;
      for (let i = 14; i >= 10; i--) {
        if ((rem >>> i) & 1) rem ^= 0b10100110111 << (i - 10);
      }
      const fmt = ((data5 << 10) | rem) ^ 0b101010000010010;
      const getF = (k) => (fmt >>> k) & 1;
      for (let i = 0; i <= 5; i++) grid[8][i] = getF(14 - i);
      grid[8][7] = getF(8);
      grid[8][8] = getF(7);
      grid[7][8] = getF(6);
      for (let i = 0; i <= 5; i++) grid[i][8] = getF(i);
      for (let i = 0; i <= 7; i++) grid[8][N - 1 - i] = getF(i);
      for (let i = 0; i <= 6; i++) grid[N - 1 - i][8] = getF(14 - i);
    }

    function penaltyScore(grid) {
      let score = 0;
      // Run lengths
      for (let r = 0; r < N; r++) {
        let run = 1, last = grid[r][0];
        for (let c = 1; c < N; c++) {
          if (grid[r][c] === last) run++;
          else { if (run >= 5) score += 3 + (run - 5); last = grid[r][c]; run = 1; }
        }
        if (run >= 5) score += 3 + (run - 5);
      }
      for (let c = 0; c < N; c++) {
        let run = 1, last = grid[0][c];
        for (let r = 1; r < N; r++) {
          if (grid[r][c] === last) run++;
          else { if (run >= 5) score += 3 + (run - 5); last = grid[r][c]; run = 1; }
        }
        if (run >= 5) score += 3 + (run - 5);
      }
      // 2x2 blocks
      for (let r = 0; r < N - 1; r++) {
        for (let c = 0; c < N - 1; c++) {
          const s = grid[r][c] + grid[r][c + 1] + grid[r + 1][c] + grid[r + 1][c + 1];
          if (s === 0 || s === 4) score += 3;
        }
      }
      return score;
    }

    let bestGrid = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
      const g = mat.map((row) => Int8Array.from(row));
      const fn = maskFns[m];
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          if (!isFunc[r][c] && fn(r, c)) g[r][c] ^= 1;
        }
      }
      writeFormat(g, m);
      const sc = penaltyScore(g);
      if (sc < bestScore) {
        bestScore = sc;
        bestGrid = g;
      }
    }
    return bestGrid;
  }

  function renderQRSVG(text, opts = {}) {
    const encoded = encodeDataBytes(text);
    if (!encoded) return '';
    const grid = buildMatrix(encoded.spec, encoded.interleaved);
    const N = grid.length;
    const quiet = opts.quiet ?? 2;
    const total = N + quiet * 2;
    const size = opts.size || 120;
    const fg = opts.fg || '#0F172A';
    const bg = opts.bg || '#FFFFFF';
    let path = '';
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (grid[r][c]) {
          path += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR Code">${bg !== 'transparent' ? `<rect width="100%" height="100%" rx="2" fill="${bg}"/>` : ''}<path d="${path}" fill="${fg}"/></svg>`;
  }

  root.CSA_QR = { renderSVG: renderQRSVG, _encode: encodeDataBytes, _buildMatrix: buildMatrix };
})(typeof window !== 'undefined' ? window : globalThis);
