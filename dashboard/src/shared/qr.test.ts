// The code of a link, against the standard's own numbers, against codes of another program and
// against a reader that is written here from the standard and shares nothing with the encoder.
import { expect, test } from "vitest";
import { checkBytes, dataOf, formatBits, mostVersion, penalty, qrOf, symbolOf, versionBits, type Modules } from "./qr";

const made = (bytes: number) => "https://agents.example.com/#x".padEnd(bytes, "aZ9-_q").slice(0, bytes);
const rows = (modules: Modules) => modules.map(row => row.map(Number).join(""));
// The most bytes at level M, version 1 to 10, from the standard's table of capacities.
const most = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];

// Made by the generator of macOS (Core Image) at level M: a row of modules each, as a number in base 16.
const known: [bytes: number, rows: string][] = [
  [14, `1fd77f 105a41 17475d 175b5d 174a5d 104041 1fd57f 1100 16e84b d36ff 13588b 4002a 105f59 1550 1fda10 1050bd 174916 175522 1753e4
    1044f1 1fd6dc`],
  [122, `1fdb69a5c97f 1042826b4a41 175537c20a5d 17430bccab5d 174d45f5475d 105a051db041 1fd55555557f 84713e000 1466adfd1425 193eac5aaa37
    1d5559780835 f22422e1f30 b5f25a5717a 52ca4faaa9e 16d17e74a165 1d215a9df36a 1ef855639694 1e0018ea8a2d 4e868129833 22ce6a3e35a
    13fb8df715f2 7105f19ab1b 1d5cc95a055f 1915db1d1919 11fedffd71f2 fbfb24aabad bf51aaba8d5 291c3ad3149 a5105e37686 162e9b7a996d
    72ae0269f3 1e8b0c83b24a 79ae675692 48463999863 17dca1a05d7 f2e7fe216c9 135cf5f57bfa 14a31aa31a 1fd70357a15d 104397193b1a
    174ceff575f3 174de2a09a5f 17578c3a6951 104011d36228 1fdebb5794b1`],
  [213, `1fddce55e555e7f 10449968db4ba41 17599eba82c2e5d 17410316ac2ca5d 17490a1fc544a5d 10592d647d7cc41 1fd55555555557f 45b8c61e1000
    146372c7d555625 4acf1662baaa17 c49aa07884b927 e05f8b1dfd3c61 2ed6ecb753505a 141b8f0ea3aba2d 279b46668240b5 1122e1bfe3e31a
    2ed86d73559515 15229e619aaaa2e 16ee1c962488931 690a1ca2d3d33a 5e6de55353650 1a0e8366aabaa85 6fe539bb24247f aa1d24163e377a
    5eb790157d5ab2 1a2623e629a8217 9f326cfca891f7 b17a37c51d3911 1751249d753535a b116e246bab91e bf959d7e7249f5 9a0b787e363da
    85a73183179697 48d31669292bae 77cd2d868a08d0 414bd4fad19148 5dbaa01357623 14b49e64eaaa9a1 11e849127272557 14b63f8dd36368a
    18c01cc5d797a8a 10388922892906b 13fa3c056a0a1cf 13a1b3c5293679 145cdb1ef575682 a299ba6aa2936e 14cd3f9567a48f5 1f21b678b536bea
    4785a7f9797f7 18f5c45192b1d 1fd5e5d560a0951 104037d4612531a 174a4927d3575f3 17431debeaa2a60 175cbe11727a557 104bbf0f9357628
    1fd06684579f8b9`],
];

test("the check bytes are those of the example in the standard", () => {
  // Annex I: 01234567 in version 1 at level M.
  const data = [0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11];
  expect(checkBytes(data, 10)).toEqual([0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55]);
  expect(read(symbolOf(1, data)).data).toEqual(data);
});

test("the bits of the format and of the version are those of the standard", () => {
  // Annex C gives level M with mask 5, and its table the others. Annex D gives version 7.
  expect([0, 1, 2, 3, 4, 5, 6, 7].map(mask => formatBits(mask).toString(2))).toEqual(["101010000010010", "101000100100101", "101111001111100",
    "101101101001011", "100010111111001", "100000011001110", "100111110010111", "100101010100000"]);
  expect([7, 8, 9, 10].map(version => versionBits(version).toString(16))).toEqual(["7c94", "85bc", "9a99", "a4d3"]);
});

test("the whole code is the one that another program makes, mask and all", () => {
  for (const [bytes, wanted] of known) {
    const modules = qrOf(made(bytes))!;
    expect(rows(modules), String(bytes)).toEqual(wanted.split(/\s+/).map(row => BigInt("0x" + row).toString(2).padStart(modules.length, "0")));
  }
});

// Multiplied bit by bit, without the encoder's tables.
function times(a: number, b: number) {
  let all = 0;
  for (let bit = 7; bit >= 0; bit--) all = (all << 1 ^ (all & 0x80 ? 0x11d : 0)) ^ (b >> bit & 1 ? a : 0);
  return all;
}
// Level M of the standard: check bytes for each block, then the sizes of the blocks.
const blocks = [[10, 16], [16, 28], [26, 44], [18, 32, 32], [24, 43, 43], [16, 27, 27, 27, 27], [18, 31, 31, 31, 31],
  [22, 38, 38, 39, 39], [22, 36, 36, 36, 37, 37], [26, 43, 43, 43, 43, 44]];
const alignment = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const flip = (mask: number, i: number, j: number) => [(i + j) % 2, i % 2, j % 3, (i + j) % 3, ((i >> 1) + Math.floor(j / 3)) % 2,
  i * j % 2 + i * j % 3, (i * j % 2 + i * j % 3) % 2, ((i + j) % 2 + i * j % 3) % 2][mask] === 0;

// What a scanner does, with a complaint about everything that is not as it has to be.
function read(modules: Modules) {
  const size = modules.length, version = (size - 17) / 4, at = (row: number, column: number) => Number(modules[row]![column]);
  const [check, ...sizes] = blocks[version - 1]! as [number, ...number[]], middles = alignment[version - 1]!;
  const finder = ["1111111", "1000001", "1011101", "1011101", "1011101", "1000001", "1111111"];
  for (const [top, left] of [[0, 0], [0, size - 7], [size - 7, 0]] as const) {
    for (let row = -1; row < 8; row++) for (let column = -1; column < 8; column++) {
      if (modules[top + row]?.[left + column] === undefined) continue;
      expect(at(top + row, left + column), "finder " + [top + row, left + column]).toBe(Number(finder[row]?.[column] ?? 0));
    }
  }
  for (let along = 8; along < size - 8; along++) expect([at(6, along), at(along, 6)], "timing").toEqual([1 - along % 2, 1 - along % 2]);
  const centres = middles.flatMap(row => middles.map(column => [row, column] as const))
    .filter(([row, column]) => !(row === 6 && column === 6 || row === 6 && column === size - 7 || row === size - 7 && column === 6));
  for (const [row, column] of centres) {
    expect([-2, -1, 0, 1, 2].map(down => [-2, -1, 0, 1, 2].map(right => at(row + down, column + right)).join("")), "alignment")
      .toEqual(["11111", "10001", "10101", "10001", "11111"]);
  }
  // The highest bit first, once around the first finder and once beside the two others.
  const first = [...[0, 1, 2, 3, 4, 5, 7, 8].map(column => at(8, column)), ...[7, 5, 4, 3, 2, 1, 0].map(row => at(row, 8))].join("");
  const second = [...[1, 2, 3, 4, 5, 6, 7].map(up => at(size - up, 8)), ...[8, 7, 6, 5, 4, 3, 2, 1].map(back => at(8, size - back))].join("");
  expect(second, "format").toBe(first);
  expect(at(size - 8, 8), "the module that is always dark").toBe(1);
  const five = (parseInt(first, 2) ^ 0b101010000010010) >> 10;
  expect(five >> 3, "level M").toBe(0);
  const mask = five & 7;
  if (version > 6) {
    const bits = (get: (along: number, across: number) => number) => parseInt([5, 4, 3, 2, 1, 0].flatMap(along => [2, 1, 0].map(across => get(along, across))).join(""), 2);
    expect([bits((a, b) => at(a, size - 11 + b)) >> 12, bits((a, b) => at(size - 11 + b, a)) >> 12], "version").toEqual([version, version]);
  }
  const isPattern = (row: number, column: number) => row < 9 && column < 9 || row < 9 && column > size - 9 || row > size - 9 && column < 9 || row === 6 || column === 6 ||
    version > 6 && (row < 6 && column > size - 12 || column < 6 && row > size - 12) ||
    centres.some(([down, right]) => Math.abs(row - down) < 3 && Math.abs(column - right) < 3);
  let bits = "", isUp = true;
  for (const right of Array.from({ length: (size - 1) / 2 }, (_, pair) => size - 1 - 2 * pair).map(column => column > 6 ? column : column - 1)) {
    for (let step = 0; step < size; step++) for (const column of [right, right - 1]) {
      const row = isUp ? size - 1 - step : step;
      if (!isPattern(row, column)) bits += String(at(row, column) ^ Number(flip(mask, row, column)));
    }
    isUp = !isUp;
  }
  const all = bits.match(/.{8}/g)!.map(byte => parseInt(byte, 2)), parts: number[][] = sizes.map(() => []);
  expect(all.length, "bytes").toBe(sizes.reduce((sum, one) => sum + one + check, 0));
  let next = 0;
  for (let place = 0; place < Math.max(...sizes); place++) sizes.forEach((one, block) => { if (place < one) parts[block]!.push(all[next++]!); });
  for (let place = 0; place < check; place++) for (const part of parts) part.push(all[next++]!);
  // A block without a mistake is zero at each root of the generator.
  for (const part of parts) for (let root = 0, x = 1; root < check; root++, x = times(x, 2)) {
    expect(part.reduce((value, byte) => times(value, x) ^ byte, 0), "check bytes").toBe(0);
  }
  return { version, mask, data: parts.flatMap((part, block) => part.slice(0, sizes[block]!)) };
}
// Byte mode only.
function textOf(modules: Modules) {
  const { version, data } = read(modules), bits = data.map(byte => byte.toString(2).padStart(8, "0")).join(""), wide = version > 9 ? 16 : 8;
  expect(bits.slice(0, 4)).toBe("0100");
  const length = parseInt(bits.slice(4, 4 + wide), 2), start = 4 + wide;
  expect(bits.slice(start + 8 * length, start + 8 * length + 4)).toBe("0000");
  const rest = data.slice((start + 8 * length + 4) / 8);
  expect(rest).toEqual(rest.map((_, at) => at % 2 ? 0x11 : 0xec));
  return new TextDecoder().decode(Uint8Array.from(bits.slice(start, start + 8 * length).match(/.{8}/g)!.map(byte => parseInt(byte, 2))));
}

test("each version is read back whole, with every mask, and is the smallest one that fits", () => {
  expect(mostVersion).toBe(most.length);
  most.forEach((bytes, at) => {
    for (const length of [bytes, at ? most[at - 1]! + 1 : 1]) {
      const modules = qrOf(made(length))!;
      expect(modules.length, String(length)).toBe(17 + 4 * (at + 1));
      expect(textOf(modules)).toBe(made(length));
    }
    const { data } = dataOf(made(bytes))!;
    for (let mask = 0; mask < 8; mask++) expect(read(symbolOf(at + 1, data, mask))).toEqual({ version: at + 1, mask, data });
  });
  expect(textOf(qrOf("ü€")!)).toBe("ü€");
});

test("one byte more than the largest version has is refused, and nothing is cut off", () => {
  expect(qrOf(made(213))).not.toBeNull();
  expect(qrOf(made(214))).toBeNull();
  expect(qrOf(made(5000))).toBeNull();
  // Counted in bytes: 107 letters of two bytes.
  expect(qrOf("ü".repeat(107))).toBeNull();
});

test("the four rules for a mask, each by a drawing that was counted by hand", () => {
  const drawing = (...lines: string[]) => lines.map(line => [...line].map(sign => sign === "1"));
  const chess = Array.from({ length: 12 }, (_, row) => Array.from({ length: 12 }, (_, column) => String((row + column) % 2)).join(""));
  expect(penalty(drawing(...chess))).toBe(0);
  // The first row is a finder with four light ones beside it, and then the same with one of the four dark.
  const finder = (row: string) => [row, ...chess.slice(1)];
  expect(penalty(drawing(...finder("101110100001"))) - penalty(drawing(...finder("101110100101")))).toBe(40);
  // All dark: 12 rows and 12 columns of 12 with 10 points each, 121 squares with 3, and 50 of 100 too many, so 10 times 10.
  expect(penalty(drawing(...Array<string>(12).fill("1".repeat(12))))).toBe(240 + 363 + 100);
  // One row of five and nothing else.
  expect(penalty(drawing("111110101010", ...chess.slice(1)))).toBe(3);
});

test("the mask with the fewest points is taken", () => {
  for (const bytes of most) {
    const { version, data } = dataOf(made(bytes))!, all = [0, 1, 2, 3, 4, 5, 6, 7].map(mask => penalty(symbolOf(version, data, mask)));
    expect(all[read(qrOf(made(bytes))!).mask], String(bytes)).toBe(Math.min(...all));
    expect(new Set(all).size).toBeGreaterThan(1);
  }
});
