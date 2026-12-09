/*
  qr-code.js — dependency-free QR Code encoder (ISO/IEC 18004).
  Byte mode (UTF-8), versions 1-40, error correction levels L / M / Q / H, automatic mask selection.

  API (window.QrCode):
  - encode(text, { ecc = 'M' })      -> { version, size, modules }  (modules[y][x] === true for dark)
  - toSvgElement(text, { ecc, border = 4 })  -> <svg> element (path in .qr-code__modules, quiet zone included)
  - byteCapacity(version, ecc)       -> max UTF-8 bytes for that version / level
*/
(() => {
  'use strict';

  const ECC_LEVELS = {
    L: { ordinal: 0, formatBits: 1 },
    M: { ordinal: 1, formatBits: 0 },
    Q: { ordinal: 2, formatBits: 3 },
    H: { ordinal: 3, formatBits: 2 },
  };

  // Indexed [ecc ordinal][version]; index 0 is unused.
  const ECC_CODEWORDS_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  ];

  const ERROR_CORRECTION_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
  ];

  const MIN_VERSION = 1;
  const MAX_VERSION = 40;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const getBit = (value, index) => ((value >>> index) & 1) !== 0;
  const sizeOf = (version) => version * 4 + 17;

  /** Number of data + error correction bits that fit, after removing all function patterns. */
  const rawDataModules = (version) => {
    let result = (16 * version + 128) * version + 64;
    if (version >= 2) {
      const alignCount = Math.floor(version / 7) + 2;
      result -= (25 * alignCount - 10) * alignCount - 55;
      if (version >= 7) result -= 36;
    }
    return result;
  };

  const dataCodewords = (version, ecc) =>
    Math.floor(rawDataModules(version) / 8) -
    ECC_CODEWORDS_PER_BLOCK[ecc.ordinal][version] * ERROR_CORRECTION_BLOCKS[ecc.ordinal][version];

  const countBits = (version) => (version <= 9 ? 8 : 16);

  const byteCapacity = (version, eccName) => {
    const ecc = ECC_LEVELS[eccName];
    return Math.max(0, Math.floor((dataCodewords(version, ecc) * 8 - 4 - countBits(version)) / 8));
  };

  /* ---------------------------------------------------------------- Reed-Solomon over GF(2^8 / 0x11D) */
  const gfMultiply = (x, y) => {
    let z = 0;
    for (let i = 7; i >= 0; i -= 1) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  };

  const reedSolomonDivisor = (degree) => {
    const result = new Array(degree).fill(0);
    result[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i += 1) {
      for (let j = 0; j < degree; j += 1) {
        result[j] = gfMultiply(result[j], root);
        if (j + 1 < degree) result[j] ^= result[j + 1];
      }
      root = gfMultiply(root, 2);
    }
    return result;
  };

  const reedSolomonRemainder = (data, divisor) => {
    const result = new Array(divisor.length).fill(0);
    data.forEach((byte) => {
      const factor = byte ^ result.shift();
      result.push(0);
      divisor.forEach((coefficient, i) => {
        result[i] ^= gfMultiply(coefficient, factor);
      });
    });
    return result;
  };

  /* ---------------------------------------------------------------- Codewords */
  const utf8Bytes = (text) => Array.from(new TextEncoder().encode(text));

  const buildDataCodewords = (bytes, version, ecc) => {
    const capacityBits = dataCodewords(version, ecc) * 8;
    const bits = [];
    const append = (value, length) => {
      for (let i = length - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
    };

    append(0b0100, 4); // byte mode
    append(bytes.length, countBits(version));
    bytes.forEach((byte) => append(byte, 8));
    append(0, Math.min(4, capacityBits - bits.length)); // terminator
    append(0, (8 - (bits.length % 8)) % 8); // byte align

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      codewords.push(bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
    }
    for (let pad = 0xec; codewords.length < capacityBits / 8; pad ^= 0xec ^ 0x11) codewords.push(pad);
    return codewords;
  };

  /** Splits data into blocks, appends Reed-Solomon codewords, and interleaves everything. */
  const addErrorCorrectionAndInterleave = (data, version, ecc) => {
    const blockCount = ERROR_CORRECTION_BLOCKS[ecc.ordinal][version];
    const eccLength = ECC_CODEWORDS_PER_BLOCK[ecc.ordinal][version];
    const rawCodewords = Math.floor(rawDataModules(version) / 8);
    const shortBlockCount = blockCount - (rawCodewords % blockCount);
    const shortBlockLength = Math.floor(rawCodewords / blockCount);

    const divisor = reedSolomonDivisor(eccLength);
    const blocks = [];
    for (let i = 0, offset = 0; i < blockCount; i += 1) {
      const block = data.slice(offset, offset + shortBlockLength - eccLength + (i < shortBlockCount ? 0 : 1));
      offset += block.length;
      const parity = reedSolomonRemainder(block, divisor);
      if (i < shortBlockCount) block.push(0); // placeholder so all blocks have equal length
      blocks.push(block.concat(parity));
    }

    const result = [];
    for (let i = 0; i < blocks[0].length; i += 1) {
      blocks.forEach((block, j) => {
        // Skip the placeholder byte of short blocks.
        if (i !== shortBlockLength - eccLength || j >= shortBlockCount) result.push(block[i]);
      });
    }
    return result;
  };

  /* ---------------------------------------------------------------- Matrix */
  const alignmentPositions = (version) => {
    if (version === 1) return [];
    const count = Math.floor(version / 7) + 2;
    const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
    const positions = [6];
    for (let position = sizeOf(version) - 7; positions.length < count; position -= step) positions.splice(1, 0, position);
    return positions;
  };

  const createMatrix = (version, ecc, codewords) => {
    const size = sizeOf(version);
    const modules = Array.from({ length: size }, () => new Array(size).fill(false));
    const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

    const setFunction = (x, y, dark) => {
      modules[y][x] = dark;
      reserved[y][x] = true;
    };

    const drawFinder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy += 1) {
        for (let dx = -4; dx <= 4; dx += 1) {
          const distance = Math.max(Math.abs(dx), Math.abs(dy));
          const x = cx + dx;
          const y = cy + dy;
          if (x >= 0 && x < size && y >= 0 && y < size) setFunction(x, y, distance !== 2 && distance !== 4);
        }
      }
    };

    const drawAlignment = (cx, cy) => {
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    };

    const drawFormatBits = (mask) => {
      const data = (ecc.formatBits << 3) | mask;
      let remainder = data;
      for (let i = 0; i < 10; i += 1) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
      const bits = ((data << 10) | remainder) ^ 0x5412;

      for (let i = 0; i <= 5; i += 1) setFunction(8, i, getBit(bits, i));
      setFunction(8, 7, getBit(bits, 6));
      setFunction(8, 8, getBit(bits, 7));
      setFunction(7, 8, getBit(bits, 8));
      for (let i = 9; i < 15; i += 1) setFunction(14 - i, 8, getBit(bits, i));

      for (let i = 0; i < 8; i += 1) setFunction(size - 1 - i, 8, getBit(bits, i));
      for (let i = 8; i < 15; i += 1) setFunction(8, size - 15 + i, getBit(bits, i));
      setFunction(8, size - 8, true); // always-dark module
    };

    const drawVersion = () => {
      if (version < 7) return;
      let remainder = version;
      for (let i = 0; i < 12; i += 1) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
      const bits = (version << 12) | remainder;
      for (let i = 0; i < 18; i += 1) {
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunction(a, b, getBit(bits, i));
        setFunction(b, a, getBit(bits, i));
      }
    };

    // Function patterns.
    for (let i = 0; i < size; i += 1) {
      setFunction(6, i, i % 2 === 0);
      setFunction(i, 6, i % 2 === 0);
    }
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);
    const positions = alignmentPositions(version);
    positions.forEach((px, i) => {
      positions.forEach((py, j) => {
        const overlapsFinder =
          (i === 0 && j === 0) || (i === 0 && j === positions.length - 1) || (i === positions.length - 1 && j === 0);
        if (!overlapsFinder) drawAlignment(px, py);
      });
    });
    drawFormatBits(0); // placeholder, only reserves the area
    drawVersion();

    // Zigzag placement of the codeword bits.
    let bitIndex = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vertical = 0; vertical < size; vertical += 1) {
        for (let j = 0; j < 2; j += 1) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vertical : vertical;
          if (!reserved[y][x] && bitIndex < codewords.length * 8) {
            modules[y][x] = getBit(codewords[bitIndex >>> 3], 7 - (bitIndex & 7));
            bitIndex += 1;
          }
        }
      }
    }

    const maskFunctions = [
      (x, y) => (x + y) % 2 === 0,
      (x, y) => y % 2 === 0,
      (x) => x % 3 === 0,
      (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
      (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
      (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
      (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
    ];

    const applyMask = (mask) => {
      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
          if (!reserved[y][x] && maskFunctions[mask](x, y)) modules[y][x] = !modules[y][x];
        }
      }
    };

    /** Penalty score from the four rules of the specification (lower is better). */
    const penalty = () => {
      let score = 0;

      const lineScore = (cell) => {
        let line = 0;
        let run = 1;
        for (let i = 1; i < size; i += 1) {
          if (cell(i) === cell(i - 1)) {
            run += 1;
            if (run === 5) line += 3;
            else if (run > 5) line += 1;
          } else {
            run = 1;
          }
        }
        // Finder-like 1:1:3:1:1 pattern with four light modules on either side.
        const finderLike = [1, 0, 1, 1, 1, 0, 1];
        for (let start = 0; start + 11 <= size; start += 1) {
          const window = Array.from({ length: 11 }, (_, k) => (cell(start + k) ? 1 : 0));
          const core = (offset) => finderLike.every((value, k) => window[offset + k] === value);
          const light = (from, to) => window.slice(from, to).every((value) => value === 0);
          if ((core(0) && light(7, 11)) || (core(4) && light(0, 4))) line += 40;
        }
        return line;
      };

      for (let i = 0; i < size; i += 1) {
        score += lineScore((k) => modules[i][k]);
        score += lineScore((k) => modules[k][i]);
      }

      for (let y = 0; y < size - 1; y += 1) {
        for (let x = 0; x < size - 1; x += 1) {
          const color = modules[y][x];
          if (color === modules[y][x + 1] && color === modules[y + 1][x] && color === modules[y + 1][x + 1]) score += 3;
        }
      }

      const dark = modules.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
      const total = size * size;
      score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
      return score;
    };

    let bestMask = 0;
    let bestPenalty = Infinity;
    for (let mask = 0; mask < 8; mask += 1) {
      applyMask(mask);
      drawFormatBits(mask);
      const score = penalty();
      if (score < bestPenalty) {
        bestPenalty = score;
        bestMask = mask;
      }
      applyMask(mask); // undo (XOR)
    }
    applyMask(bestMask);
    drawFormatBits(bestMask);

    return modules;
  };

  /* ---------------------------------------------------------------- Public API */
  const encode = (text, { ecc = 'M' } = {}) => {
    const level = ECC_LEVELS[ecc];
    if (!level) throw new RangeError(`Unknown error correction level: ${ecc}`);

    const bytes = utf8Bytes(String(text));
    let version = MIN_VERSION;
    while (version <= MAX_VERSION && bytes.length > byteCapacity(version, ecc)) version += 1;
    if (version > MAX_VERSION) throw new RangeError('Data is too long for a QR code');

    const codewords = addErrorCorrectionAndInterleave(buildDataCodewords(bytes, version, level), version, level);
    return { version, size: sizeOf(version), modules: createMatrix(version, level, codewords) };
  };

  /** Builds an <svg> (one <path>, shape-rendering: crispEdges) including the quiet zone. */
  const toSvgElement = (text, { ecc = 'M', border = 4 } = {}) => {
    const { size, modules } = encode(text, { ecc });
    const commands = [];
    modules.forEach((row, y) => {
      for (let x = 0; x < size; x += 1) {
        if (!row[x]) continue;
        let run = 1;
        while (x + run < size && row[x + run]) run += 1;
        commands.push(`M${x + border} ${y + border}h${run}v1h-${run}z`);
        x += run - 1;
      }
    });

    const total = size + border * 2;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'qr-code');
    svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('focusable', 'false');

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', 'qr-code__modules');
    path.setAttribute('d', commands.join(''));
    svg.append(path);
    return svg;
  };

  const api = { encode, toSvgElement, byteCapacity };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.QrCode = api;
})();
