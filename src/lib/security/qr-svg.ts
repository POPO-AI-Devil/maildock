/**
 * Pure local ISO/IEC 18004 QR Code Model 2 (ECC Level M) SVG generator.
 * Zero external HTTP calls or third-party dependencies.
 */

const ALIGNMENT_COORDS: ReadonlyArray<ReadonlyArray<number>> = [
  [],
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
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
  [6, 26, 50, 74],
  [6, 30, 54, 78],
  [6, 30, 56, 82],
  [6, 30, 58, 86],
  [6, 34, 62, 90],
];

// [totalCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] for ECC Level M (Versions 1..20)
const ECC_M_TABLE: ReadonlyArray<readonly [number, number, number, number, number, number] | null> = [
  null,
  [26, 10, 1, 16, 0, 0],
  [44, 16, 1, 28, 0, 0],
  [70, 26, 1, 44, 0, 0],
  [100, 18, 2, 32, 0, 0],
  [134, 24, 2, 43, 0, 0],
  [172, 16, 4, 27, 0, 0],
  [196, 18, 4, 31, 0, 0],
  [242, 22, 2, 38, 2, 39],
  [292, 22, 3, 36, 2, 37],
  [346, 26, 4, 43, 1, 44],
  [404, 30, 1, 50, 4, 51],
  [466, 22, 6, 36, 2, 37],
  [532, 22, 8, 37, 1, 38],
  [581, 24, 4, 40, 5, 41],
  [655, 24, 5, 41, 5, 42],
  [733, 28, 7, 45, 3, 46],
  [815, 28, 10, 46, 1, 47],
  [901, 26, 9, 43, 4, 44],
  [991, 26, 3, 44, 11, 45],
  [1085, 26, 3, 41, 13, 42],
];

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(ecLength: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecLength; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j]! ^= poly[j]!;
      next[j + 1]! ^= gfMul(poly[j]!, factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data: Uint8Array, ecLength: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLength);
  const rem = new Uint8Array(ecLength);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ rem[0]!;
    rem.copyWithin(0, 1);
    rem[ecLength - 1] = 0;
    for (let j = 0; j < ecLength; j++) {
      rem[j]! ^= gfMul(gen[j + 1]!, factor);
    }
  }
  return rem;
}

function pushBits(bits: number[], value: number, len: number): void {
  for (let i = len - 1; i >= 0; i--) {
    bits.push((value >>> i) & 1);
  }
}

function chooseVersionForByteLength(byteLen: number): number {
  for (let v = 1; v <= 20; v++) {
    const spec = ECC_M_TABLE[v]!;
    const totalDataCodewords = spec[2] * spec[3] + spec[4] * spec[5];
    const countBits = v <= 9 ? 8 : 16;
    const requiredBits = 4 + countBits + byteLen * 8;
    if (requiredBits <= totalDataCodewords * 8) {
      return v;
    }
  }
  throw new Error("QR Code 内容过长，超出版本 20 容量上限");
}

function buildDataCodewords(payload: Uint8Array, version: number): Uint8Array {
  const spec = ECC_M_TABLE[version]!;
  const totalDataCodewords = spec[2] * spec[3] + spec[4] * spec[5];
  const capacityBits = totalDataCodewords * 8;
  const countBits = version <= 9 ? 8 : 16;

  const bits: number[] = [];
  pushBits(bits, 0b0100, 4); // Byte mode indicator
  pushBits(bits, payload.length, countBits);
  for (const byte of payload) {
    pushBits(bits, byte, 8);
  }

  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminatorLen; i++) bits.push(0);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  // Pad codewords 0xEC, 0x11 alternating
  let padByteToggle = 0;
  while (bits.length < capacityBits) {
    pushBits(bits, padByteToggle === 0 ? 0xec : 0x11, 8);
    padByteToggle ^= 1;
  }

  const out = new Uint8Array(totalDataCodewords);
  for (let i = 0; i < totalDataCodewords; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | bits[i * 8 + b]!;
    }
    out[i] = val;
  }
  return out;
}

function interleaveBlocks(dataCodewords: Uint8Array, version: number): number[] {
  const [, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] = ECC_M_TABLE[version]!;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  let offset = 0;
  for (let b = 0; b < g1Blocks; b++) {
    const slice = dataCodewords.subarray(offset, offset + g1Data);
    offset += g1Data;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, ecPerBlock));
  }
  for (let b = 0; b < g2Blocks; b++) {
    const slice = dataCodewords.subarray(offset, offset + g2Data);
    offset += g2Data;
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, ecPerBlock));
  }

  const result: number[] = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) result.push(block[i]!);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      result.push(ec[i]!);
    }
  }

  const bitStream: number[] = [];
  for (const cw of result) {
    for (let b = 7; b >= 0; b--) {
      bitStream.push((cw >>> b) & 1);
    }
  }
  return bitStream;
}

function createFunctionGrid(version: number): {
  size: number;
  modules: boolean[][];
  isFunction: boolean[][];
} {
  const size = 17 + 4 * version;
  const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));

  const setFn = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    modules[r]![c] = dark;
    isFunction[r]![c] = true;
  };

  // Finder patterns + separators
  const drawFinder = (topR: number, leftC: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const inInnerWhite = dr >= 1 && dr <= 5 && dc >= 1 && dc <= 5;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const dark = inOuter && (!inInnerWhite || inCenter);
        setFn(topR + dr, leftC + dc, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  const coords = ALIGNMENT_COORDS[version]!;
  for (const r of coords) {
    for (const c of coords) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFn(r + dr, c + dc, dist === 0 || dist === 2);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    if (!isFunction[6]![i]) setFn(6, i, dark);
    if (!isFunction[i]![6]) setFn(i, 6, dark);
  }

  // Dark module
  setFn(size - 8, 8, true);

  // Reserve format info zones
  for (let i = 0; i < 9; i++) {
    if (!isFunction[8]![i]) isFunction[8]![i] = true;
    if (!isFunction[i]![8]) isFunction[i]![8] = true;
  }
  for (let i = 0; i < 8; i++) {
    isFunction[8]![size - 1 - i] = true;
    isFunction[size - 1 - i]![8] = true;
  }

  // Version info (versions >= 7)
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const versionBits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((versionBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, dark);
      setFn(b, a, dark);
    }
  }

  return { size, modules, isFunction };
}

function drawFormatInfo(modules: boolean[][], size: number, mask: number): void {
  // ECC Level M indicator bits = 00
  const data = (0b00 << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  for (let i = 0; i < 15; i++) {
    const dark = ((bits >>> i) & 1) === 1;
    // First copy around top-left finder (modules[row][col])
    if (i < 6) {
      modules[i]![8] = dark;
    } else if (i < 8) {
      modules[i + 1]![8] = dark;
    } else if (i === 8) {
      modules[8]![7] = dark;
    } else {
      modules[8]![14 - i] = dark;
    }

    // Second copy around top-right (row 8) and bottom-left (col 8), leaving dark module at (size-8, 8)
    if (i < 8) {
      modules[8]![size - 1 - i] = dark;
    } else {
      modules[size - 15 + i]![8] = dark;
    }
  }
}

function placeDataBits(
  modules: boolean[][],
  isFunction: boolean[][],
  size: number,
  bitStream: number[]
): void {
  let bitIdx = 0;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5; // Skip vertical timing column
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = rightCol - dc;
        if (!isFunction[r]![c]) {
          const bit = bitIdx < bitStream.length ? bitStream[bitIdx++]! === 1 : false;
          modules[r]![c] = bit;
        }
      }
    }
    upward = !upward;
  }
}

function maskCondition(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function computePenaltyScore(modules: boolean[][], size: number): number {
  let score = 0;

  // Rule 1: 5+ consecutive same-color modules in rows and columns
  const evalRun = (getter: (i: number) => boolean) => {
    let runColor = getter(0);
    let runLen = 1;
    for (let i = 1; i < size; i++) {
      const cur = getter(i);
      if (cur === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = cur;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  };

  for (let r = 0; r < size; r++) evalRun((c) => modules[r]![c]!);
  for (let c = 0; c < size; c++) evalRun((r) => modules[r]![c]!);

  // Rule 2: 2x2 same-color blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r]![c]!;
      if (
        modules[r]![c + 1] === color &&
        modules[r + 1]![c] === color &&
        modules[r + 1]![c + 1] === color
      ) {
        score += 3;
      }
    }
  }

  // Rule 3: 1:1:3:1:1 pattern with 4 light modules on either side
  const hasFinderLikePattern = (seq: boolean[]) => {
    for (let i = 0; i <= seq.length - 11; i++) {
      const p1 =
        !seq[i] && !seq[i + 1] && !seq[i + 2] && !seq[i + 3] &&
        seq[i + 4] && !seq[i + 5] && seq[i + 6] && seq[i + 7] && seq[i + 8] && !seq[i + 9] && seq[i + 10];
      const p2 =
        seq[i] && !seq[i + 1] && seq[i + 2] && seq[i + 3] && seq[i + 4] && !seq[i + 5] && seq[i + 6] &&
        !seq[i + 7] && !seq[i + 8] && !seq[i + 9] && !seq[i + 10];
      if (p1 || p2) score += 40;
    }
  };
  for (let r = 0; r < size; r++) hasFinderLikePattern(modules[r]!);
  for (let c = 0; c < size; c++) {
    const col: boolean[] = [];
    for (let r = 0; r < size; r++) col.push(modules[r]![c]!);
    hasFinderLikePattern(col);
  }

  // Rule 4: Dark proportion deviation from 50%
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r]![c]) darkCount++;
    }
  }
  const pct = (darkCount * 100) / (size * size);
  const prevMultiple = Math.floor(pct / 5) * 5;
  const nextMultiple = Math.ceil(pct / 5) * 5;
  score += Math.min(Math.abs(prevMultiple - 50) / 5, Math.abs(nextMultiple - 50) / 5) * 10;

  return score;
}

export interface QrMatrixResult {
  version: number;
  mask: number;
  size: number;
  modules: boolean[][];
}

export function generateQrMatrix(text: string): QrMatrixResult {
  const payload = Buffer.from(text, "utf8");
  const version = chooseVersionForByteLength(payload.length);
  const dataCodewords = buildDataCodewords(payload, version);
  const bitStream = interleaveBlocks(dataCodewords, version);

  const { size, modules: baseModules, isFunction } = createFunctionGrid(version);
  placeDataBits(baseModules, isFunction, size, bitStream);

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = baseModules;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.map((row, r) =>
      row.map((val, c) => (isFunction[r]![c] ? val : maskCondition(mask, r, c) ? !val : val))
    );
    drawFormatInfo(candidate, size, mask);
    const score = computePenaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  return {
    version,
    mask: bestMask,
    size,
    modules: bestModules,
  };
}

const STRICT_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function assertValidHexColor(color: string, label: string): string {
  const trimmed = color.trim();
  if (!STRICT_HEX_COLOR_RE.test(trimmed)) {
    throw new Error(`${label} 颜色参数无效：必须为标准十六进制色值（如 #111111）。`);
  }
  return trimmed;
}

export function generateQrSvg(
  text: string,
  options: {
    size?: number;
    margin?: number;
    darkColor?: string;
    lightColor?: string;
  } = {}
): string {
  const margin = options.margin ?? 4;
  const pxSize = options.size ?? 220;
  if (!Number.isInteger(margin) || margin < 0 || margin > 16) {
    throw new Error("QR SVG 边距参数无效（必须为 0-16 的整数）。");
  }
  if (!Number.isInteger(pxSize) || pxSize < 64 || pxSize > 2048) {
    throw new Error("QR SVG 尺寸参数无效（必须为 64-2048 的整数）。");
  }
  const darkColor = assertValidHexColor(options.darkColor ?? "#111111", "darkColor");
  const lightColor = assertValidHexColor(options.lightColor ?? "#ffffff", "lightColor");
  const { size, modules } = generateQrMatrix(text);
  const viewBoxSize = size + margin * 2;

  const pathParts: string[] = [];
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (!modules[r]![c]) {
        c++;
        continue;
      }
      const startC = c;
      while (c < size && modules[r]![c]) {
        c++;
      }
      const runLen = c - startC;
      pathParts.push(`M${startC + margin},${r + margin}h${runLen}v1h-${runLen}z`);
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" width="${pxSize}" height="${pxSize}" shape-rendering="crispEdges" role="img" aria-label="TOTP QR Code">`,
    `<rect width="${viewBoxSize}" height="${viewBoxSize}" fill="${lightColor}"/>`,
    `<path d="${pathParts.join("")}" fill="${darkColor}"/>`,
    `</svg>`,
  ].join("");
}
