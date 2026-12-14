/**
 * 零依赖纯前端 ISO/IEC 18004 二维码 SVG 生成器（Byte 模式，ECC 纠错级别 M，支持 Version 1–10，最大 213 UTF-8 字节）。
 * 专供动态分享海报卡片内联清晰矢量二维码使用，免去任何第三方库或服务端渲染依赖。
 */

// [group1Blocks, group1DataCodewords, group2Blocks, group2DataCodewords, ecCodewordsPerBlock]
const RS_BLOCKS_M = [
  null,
  [1, 16, 0, 0, 10],
  [1, 28, 0, 0, 16],
  [1, 44, 0, 0, 26],
  [2, 32, 0, 0, 18],
  [2, 43, 0, 0, 24],
  [4, 27, 0, 0, 16],
  [4, 31, 0, 0, 18],
  [2, 38, 2, 39, 22],
  [3, 36, 2, 37, 22],
  [4, 43, 1, 44, 26],
];

const ALIGN_POSITIONS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >> 7) * 0x11d);
    if ((y >> i) & 1) z ^= x;
  }
  return z;
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
    root = gfMul(root, 2);
  }
  return poly.slice(1);
}

function rsRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Array(ecLen).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift();
    rem.push(0);
    for (let i = 0; i < ecLen; i += 1) {
      rem[i] ^= gfMul(gen[i], factor);
    }
  }
  return rem;
}

/**
 * 将文本编码为 QR 矩阵（0 = 浅色，1 = 深色）。
 * @param {string} text
 * @returns {{ size: number, matrix: number[][] }}
 */
export function encodeQrMatrix(text) {
  const bytes = [...new TextEncoder().encode(String(text ?? ''))];
  let version = 1;
  for (; version <= 10; version += 1) {
    const [g1b, g1d, g2b, g2d] = RS_BLOCKS_M[version];
    const capBits = (g1b * g1d + g2b * g2d) * 8;
    const countBits = version < 10 ? 8 : 16;
    if (4 + countBits + bytes.length * 8 <= capBits) break;
  }
  if (version > 10) {
    throw new RangeError(`QR payload exceeds Version 10-M capacity (${bytes.length} bytes)`);
  }

  const [g1b, g1d, g2b, g2d, ecLen] = RS_BLOCKS_M[version];
  const totalDataBytes = g1b * g1d + g2b * g2d;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) pushBits(byte, 8);

  const capBits = totalDataBytes * 8;
  pushBits(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  for (let i = 0; bits.length < capBits; i += 1) {
    pushBits(i % 2 === 0 ? 0xec : 0x11, 8);
  }

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j += 1) val = (val << 1) | bits[i + j];
    dataBytes.push(val);
  }

  const blocks = [];
  let offset = 0;
  for (let i = 0; i < g1b; i += 1) {
    const data = dataBytes.slice(offset, offset + g1d);
    offset += g1d;
    blocks.push({ data, ec: rsRemainder(data, ecLen) });
  }
  for (let i = 0; i < g2b; i += 1) {
    const data = dataBytes.slice(offset, offset + g2d);
    offset += g2d;
    blocks.push({ data, ec: rsRemainder(data, ecLen) });
  }

  const codewords = [];
  const maxData = Math.max(g1d, g2d);
  for (let i = 0; i < maxData; i += 1) {
    for (const block of blocks) {
      if (i < block.data.length) codewords.push(block.data[i]);
    }
  }
  for (let i = 0; i < ecLen; i += 1) {
    for (const block of blocks) codewords.push(block.ec[i]);
  }

  const size = version * 4 + 17;
  const matrix = Array.from({ length: size }, () => new Array(size).fill(0));
  const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));
  const setFunc = (r, c, dark) => {
    matrix[r][c] = dark ? 1 : 0;
    isFunc[r][c] = true;
  };

  for (let i = 0; i < size; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  const drawFinder = (cr, cc) => {
    for (let dr = -4; dr <= 4; dr += 1) {
      for (let dc = -4; dc <= 4; dc += 1) {
        const r = cr + dr;
        const c = cc + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dist = Math.max(Math.abs(dr), Math.abs(dc));
        setFunc(r, c, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(3, size - 4);
  drawFinder(size - 4, 3);

  const positions = ALIGN_POSITIONS[version];
  for (let i = 0; i < positions.length; i += 1) {
    for (let j = 0; j < positions.length; j += 1) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === positions.length - 1) ||
        (i === positions.length - 1 && j === 0)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          setFunc(positions[i] + dr, positions[j] + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Reserve format info & dark module
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  setFunc(size - 8, 8, true);

  // Version info for Version >= 7
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) {
      rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
    }
    const vbits = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const dark = Boolean((vbits >> i) & 1);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, dark);
      setFunc(b, a, dark);
    }
  }

  // Zigzag codeword placement
  let bitIdx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        const r = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!isFunc[r][c]) {
          const dark =
            bitIdx < codewords.length * 8
              ? Boolean((codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1)
              : false;
          matrix[r][c] = dark ? 1 : 0;
          bitIdx += 1;
        }
      }
    }
  }

  // Mask pattern 0: (r + c) % 2 === 0
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (!isFunc[r][c] && (r + c) % 2 === 0) matrix[r][c] ^= 1;
    }
  }

  // Format bits for ECC Level M (00) + Mask 0 (000) -> BCH(0) ^ 0x5412 = 0x5412
  const fmtBits = 0x5412;
  for (let i = 0; i <= 5; i += 1) matrix[8][i] = (fmtBits >> (14 - i)) & 1;
  matrix[8][7] = (fmtBits >> 8) & 1;
  matrix[8][8] = (fmtBits >> 7) & 1;
  matrix[7][8] = (fmtBits >> 6) & 1;
  for (let i = 9; i < 15; i += 1) matrix[14 - i][8] = (fmtBits >> (14 - i)) & 1;
  for (let i = 0; i < 8; i += 1) matrix[size - 1 - i][8] = (fmtBits >> (14 - i)) & 1;
  for (let i = 8; i < 15; i += 1) matrix[8][size - 15 + i] = (fmtBits >> (14 - i)) & 1;

  return { size, matrix };
}

/**
 * 生成干净内联 SVG 字符串（可直接插入 Poster DOM 或 SVG foreignObject）。
 * @param {string} text
 * @param {{ fg?: string, bg?: string, quietZone?: number }} [options]
 */
export function createQrSvg(text, { fg = '#1c2733', bg = '#ffffff', quietZone = 2 } = {}) {
  const { size, matrix } = encodeQrMatrix(text);
  const pad = Math.max(0, Number(quietZone) || 0);
  const viewBoxSize = size + pad * 2;
  const parts = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (matrix[r][c]) parts.push(`M${c + pad},${r + pad}h1v1h-1z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" shape-rendering="crispEdges"><rect width="${viewBoxSize}" height="${viewBoxSize}" fill="${bg}"/><path fill="${fg}" d="${parts.join('')}"/></svg>`;
}
