/** Per version, error correction level L: [data codewords, correction codewords] per block, number of blocks. */
const VERSIONS = [[19, 7, 1], [34, 10, 1], [55, 15, 1], [80, 20, 1], [108, 26, 1], [68, 18, 2]] as const;
const SVG = "http://www.w3.org/2000/svg";
const QUIET = 4;

function multiply(a: number, b: number): number {
  let product = 0;
  for (; b; b >>= 1) {
    if (b & 1) product ^= a;
    a = (a << 1) ^ (a & 0x80 ? 0x11d : 0);
  }
  return product;
}

function correction(data: number[], degree: number): number[] {
  let generator = [1];
  for (let i = 0, root = 1; i < degree; i++, root = multiply(root, 2)) {
    generator = [...generator, 0].map((value, j) => value ^ multiply(generator[j - 1] ?? 0, root));
  }
  const rest = [...data, ...Array<number>(degree).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const factor = rest[i]!;
    generator.forEach((value, j) => { rest[i + j]! ^= multiply(value, factor); });
  }
  return rest.slice(data.length);
}

function codewords(bytes: Uint8Array, [size, degree, count]: (typeof VERSIONS)[number]): number[] {
  const binary = (value: number, width: number) => value.toString(2).padStart(width, "0");
  const bits = [binary(0b0100, 4), binary(bytes.length, 8), ...[...bytes].map((byte) => binary(byte, 8)), "0000"].join("");
  const data = bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2));
  for (let pad = 0xec; data.length < size * count; pad ^= 0xec ^ 0x11) data.push(pad);
  const blocks = Array.from({ length: count }, (_, i) => data.slice(i * size, (i + 1) * size));
  const interleave = (lists: number[][]) => lists[0]!.flatMap((_, i) => lists.map((list) => list[i]!));
  return [...interleave(blocks), ...interleave(blocks.map((block) => correction(block, degree)))];
}

/** Rows of dark modules, or undefined if the text exceeds version 6 (134 bytes). */
export function qrMatrix(text: string): boolean[][] | undefined {
  const bytes = new TextEncoder().encode(text);
  const index = VERSIONS.findIndex(([size, , count]) => bytes.length + 2 <= size * count);
  const version = VERSIONS[index];
  if (!version) return;

  const size = 21 + index * 4;
  const grid = Array.from({ length: size }, () => Array<boolean | undefined>(size).fill(undefined));
  const set = (x: number, y: number, dark: boolean) => { if (x >= 0 && y >= 0 && x < size && y < size) grid[y]![x] = dark; };
  const square = (cx: number, cy: number, radius: number, light: number[]) => {
    for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) {
      set(cx + x, cy + y, !light.includes(Math.max(Math.abs(x), Math.abs(y))));
    }
  };

  for (let i = 0; i < size; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) square(x, y, 4, [2, 4]);
  if (index > 0) square(size - 7, size - 7, 2, [1]);

  // Fixed mask 0; score all 8 masks if any camera struggles to scan dense URLs.
  const level = 0b01000;
  let rest = level;
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ (rest >> 9 ? 0x537 : 0);
  const format = ((level << 10) | rest) ^ 0x5412;
  for (let i = 0; i < 15; i++) {
    const dark = Boolean((format >> i) & 1);
    if (i < 8) {
      set(8, i < 6 ? i : i + 1, dark);
      set(size - 1 - i, 8, dark);
    } else {
      set(i === 8 ? 7 : 14 - i, 8, dark);
      set(8, size - 15 + i, dark);
    }
  }
  set(8, size - 8, true);

  const data = codewords(bytes, version);
  let bit = 0;
  for (let right = size - 1, up = true; right > 0; right -= right === 8 ? 3 : 2, up = !up) {
    for (let step = 0; step < size; step++) for (const x of [right, right - 1]) {
      const y = up ? size - 1 - step : step;
      if (grid[y]![x] !== undefined) continue;
      const dark = ((data[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1;
      grid[y]![x] = Boolean(dark) !== ((x + y) % 2 === 0);
      bit++;
    }
  }
  return grid as boolean[][];
}

export function qrSvg(text: string, label = `QR code for ${text}`): SVGSVGElement | undefined {
  const matrix = qrMatrix(text);
  if (!matrix) return;
  const side = matrix.length + QUIET * 2;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `${-QUIET} ${-QUIET} ${side} ${side}`);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", label);
  const path = (d: string, fill: string) => {
    const node = document.createElementNS(SVG, "path");
    node.setAttribute("d", d);
    node.setAttribute("fill", fill);
    svg.append(node);
  };
  path(`M${-QUIET} ${-QUIET}h${side}v${side}h${-side}z`, "#fff");
  path(matrix.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))).join(""), "#000");
  return svg;
}
