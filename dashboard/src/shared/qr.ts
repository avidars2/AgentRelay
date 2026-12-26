// A QR code for one text, after ISO/IEC 18004: byte mode, error correction level M, versions 1 to
// 10, so at most 213 bytes. It only computes. The text goes nowhere else and is in no error.

// For each version the check bytes of a block, and how many data bytes its blocks have.
const blocksOf: readonly (readonly [check: number, data: readonly number[]])[] = [
  [10, [16]], [16, [28]], [26, [44]], [18, [32, 32]], [24, [43, 43]], [16, [27, 27, 27, 27]], [18, [31, 31, 31, 31]],
  [22, [38, 38, 39, 39]], [22, [36, 36, 36, 37, 37]], [26, [43, 43, 43, 43, 44]]
];
// The middles of the alignment patterns, in rows and in columns.
const middlesOf: readonly (readonly number[])[] = [
  [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]
];
const sum = (numbers: readonly number[]) => numbers.reduce((all, one) => all + one, 0);
export const mostVersion = blocksOf.length;
const dataBytes = (version: number) => sum(blocksOf[version - 1]![1]);

// The field of 256 elements with x^8 + x^4 + x^3 + x^2 + 1.
const power: number[] = [], log: number[] = [];
for (let at = 0, value = 1; at < 255; at++) {
  power[at] = value;
  log[value] = at;
  value = value << 1 ^ (value > 127 ? 0x11d : 0);
}
const times = (a: number, b: number) => a && b ? power[(log[a]! + log[b]!) % 255]! : 0;

// The check bytes: what is left of the data after a division by (x - 1)(x - 2)(x - 4) and so on.
export function checkBytes(data: readonly number[], count: number): number[] {
  let generator = [1];
  for (let root = 0; root < count; root++) {
    generator = [...generator, 0].map((value, at) => value ^ times(generator[at - 1] ?? 0, power[root]!));
  }
  const rest = [...data, ...Array<number>(count).fill(0)];
  for (let at = 0; at < data.length; at++) {
    const lead = rest[at]!;
    generator.forEach((value, more) => { rest[at + more]! ^= times(value, lead); });
  }
  return rest.slice(data.length);
}

// Mode, length, text, and what fills the rest. Null when it does not fit into version 10.
export function dataOf(text: string): { version: number; data: number[] } | null {
  const bytes = [...new TextEncoder().encode(text)];
  const lengthBits = (version: number) => version < 10 ? 8 : 16;
  const version = blocksOf.findIndex((_, at) => 4 + lengthBits(at + 1) + 8 * bytes.length <= 8 * dataBytes(at + 1)) + 1;
  if (!version) return null;
  const bits = `0100${bytes.length.toString(2).padStart(lengthBits(version), "0")}${bytes.map(byte => byte.toString(2).padStart(8, "0")).join("")}0000`;
  const data = bits.match(/.{8}/g)!.map(byte => parseInt(byte, 2));
  for (let fill = 0xec; data.length < dataBytes(version); fill ^= 0xec ^ 0x11) data.push(fill);
  return { version, data };
}

// The first byte of every block, then the second one, and so on. The check bytes follow in the same way.
function woven(version: number, data: readonly number[]): number[] {
  const [check, sizes] = blocksOf[version - 1]!;
  const blocks = sizes.map((size, at) => data.slice(sum(sizes.slice(0, at)), sum(sizes.slice(0, at)) + size));
  const weave = (rows: number[][]) => Array.from({ length: Math.max(...rows.map(row => row.length)) },
    (_, at) => rows.flatMap(row => at < row.length ? [row[at]!] : [])).flat();
  return [...weave(blocks), ...weave(blocks.map(block => checkBytes(block, check)))];
}

// The value and after it what is left of it after a division by the generator, in as many bits as that needs.
function withRest(value: number, generator: number, bits: number): number {
  let rest = value << bits;
  for (let at = 31 - Math.clz32(rest); at >= bits; at--) if (rest >> at & 1) rest ^= generator << at - bits;
  return value << bits | rest;
}
// Level M is 00, so the five bits are the number of the mask.
export const formatBits = (mask: number) => withRest(mask, 0b10100110111, 10) ^ 0b101010000010010;
export const versionBits = (version: number) => withRest(version, 0b1111100100101, 12);

const masks: readonly ((row: number, column: number) => boolean)[] = [
  (row, column) => (row + column) % 2 === 0,
  row => row % 2 === 0,
  (_, column) => column % 3 === 0,
  (row, column) => (row + column) % 3 === 0,
  (row, column) => (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0,
  (row, column) => row * column % 2 + row * column % 3 === 0,
  (row, column) => (row * column % 2 + row * column % 3) % 2 === 0,
  (row, column) => ((row + column) % 2 + row * column % 3) % 2 === 0
];

// Rows of modules, true for dark. Without the quiet zone around it.
export type Modules = boolean[][];

// How badly a scanner could take it, by the four rules of the standard.
export function penalty(modules: Modules): number {
  const size = modules.length, lines = [...modules, ...modules.map((_, column) => modules.map(row => row[column]!))]
    .map(line => line.map(Number).join(""));
  let points = 0;
  for (const line of lines) {
    for (const [run] of line.matchAll(/0{5,}|1{5,}/g)) points += run.length - 2;
    points += 40 * [...line.matchAll(/(?=10111010000|00001011101)/g)].length;
  }
  for (let row = 1; row < size; row++) for (let column = 1; column < size; column++) {
    const dark = Number(modules[row]![column]) + Number(modules[row - 1]![column]) + Number(modules[row]![column - 1]) + Number(modules[row - 1]![column - 1]);
    if (dark % 4 === 0) points += 3;
  }
  const dark = modules.flat().filter(Boolean).length;
  return points + 10 * Math.floor(Math.abs(20 * dark / size ** 2 - 10));
}

// All data bytes of a version as a symbol. Without a mask the one with the fewest points is taken, the first of equals.
export function symbolOf(version: number, data: readonly number[], mask?: number): Modules {
  if (mask === undefined) {
    const all = masks.map((_, at) => symbolOf(version, data, at)), points = all.map(penalty);
    return all[points.indexOf(Math.min(...points))]!;
  }
  const size = 17 + 4 * version, middles = middlesOf[version - 1]!, format = formatBits(mask), number = versionBits(version);
  // Undefined where the data goes.
  const drawn: (boolean | undefined)[][] = Array.from({ length: size }, () => Array(size).fill(undefined));
  const put = (row: number, column: number, dark: boolean) => { if (row >= 0 && column >= 0 && row < size && column < size) drawn[row]![column] = dark; };
  // Squares one inside the other, as far as the reach goes.
  const square = (row: number, column: number, reach: number, light: number[]) => {
    for (let down = -reach; down <= reach; down++) for (let right = -reach; right <= reach; right++) {
      put(row + down, column + right, !light.includes(Math.max(Math.abs(down), Math.abs(right))));
    }
  };
  for (let at = 0; at < size; at++) {
    put(6, at, at % 2 === 0);
    put(at, 6, at % 2 === 0);
  }
  const last = middles.length - 1;
  middles.forEach((row, down) => middles.forEach((column, right) => {
    if (!(down === 0 && right === 0 || down === 0 && right === last || down === last && right === 0)) square(row, column, 2, [1]);
  }));
  for (const [row, column] of [[3, 3], [3, size - 4], [size - 4, 3]] as const) square(row, column, 4, [2, 4]);
  // Twice each, the lowest bit first.
  for (let bit = 0; bit < 15; bit++) {
    const dark = (format >> bit & 1) === 1;
    put(bit < 6 ? bit : bit < 8 ? bit + 1 : size - 15 + bit, 8, dark);
    put(8, bit < 8 ? size - 1 - bit : bit === 8 ? 7 : 14 - bit, dark);
  }
  put(size - 8, 8, true);
  if (version > 6) for (let bit = 0; bit < 18; bit++) {
    const dark = (number >> bit & 1) === 1, along = Math.floor(bit / 3), across = size - 11 + bit % 3;
    put(along, across, dark);
    put(across, along, dark);
  }
  // Two columns at a time from the right, up and down in turn. The column of the timing pattern is left out.
  const bits = woven(version, data).flatMap(byte => [7, 6, 5, 4, 3, 2, 1, 0].map(bit => (byte >> bit & 1) === 1));
  const flips = masks[mask]!;
  let next = 0, isUp = true;
  for (let right = size - 1; right > 0; right -= right === 8 ? 3 : 2, isUp = !isUp) {
    for (let step = 0; step < size; step++) for (const column of [right, right - 1]) {
      const row = isUp ? size - 1 - step : step;
      // The few places that are left over at the end are light before the mask.
      if (drawn[row]![column] === undefined) drawn[row]![column] = (bits[next++] ?? false) !== flips(row, column);
    }
  }
  return drawn as Modules;
}

// Null when the text is too long. Nothing is ever cut off.
export function qrOf(text: string): Modules | null {
  const found = dataOf(text);
  return found && symbolOf(found.version, found.data);
}
