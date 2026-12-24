import { expect, test } from 'bun:test';
import { gpsRanges, withoutLocation } from '../src/gps';

/** A JPEG with an Exif record: rotation 6, and a latitude of 43° 39' 12". */
function photo(little: boolean, gpsOffset = 38) {
  const tiff = new Uint8Array(100);
  const v = new DataView(tiff.buffer);
  v.setUint32(0, little ? 0x49492a00 : 0x4d4d002a);
  v.setUint32(4, 8, little);
  v.setUint16(8, 2, little);
  const entry = (at: number, tag: number, type: number, count: number) => {
    v.setUint16(at, tag, little);
    v.setUint16(at + 2, type, little);
    v.setUint32(at + 4, count, little);
  };
  entry(10, 0x0112, 3, 1);
  v.setUint16(18, 6, little);
  entry(22, 0x8825, 4, 1);
  v.setUint32(30, gpsOffset, little);
  v.setUint16(38, 2, little);
  entry(40, 1, 2, 2);
  v.setUint8(48, 'N'.charCodeAt(0));
  entry(52, 2, 5, 3);
  v.setUint32(60, 70, little);
  [43, 1, 39, 1, 12, 1].forEach((n, i) => v.setUint32(70 + i * 4, n, little));
  const head = [0xff, 0xd8, 0xff, 0xe1, 0, 108, ...new TextEncoder().encode('Exif\0\0')];
  return new Uint8Array([...head, ...tiff, 0x45, 0xff, 0xd9]);
}

const strip = async (bytes: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await (await withoutLocation(new File([bytes], 'a.jpg', { type: 'image/jpeg' }))).arrayBuffer());

test.each([true, false])('removes the location and nothing else (little endian: %p)', async (little) => {
  const before = photo(little);
  const after = await strip(before);
  const [from, to] = [12 + 38, 12 + 94];
  expect(after.slice(from, to).every((b) => b === 0)).toBe(true);
  expect(after.slice(0, from)).toEqual(before.slice(0, from));
  expect(after.slice(to)).toEqual(before.slice(to));
  expect(gpsRanges(after)).toEqual([]);
});

// A pointer into other data once made this overwrite the picture itself.
test.each([0, 8, 60, 90, 200, 5000, 0xfffffff0])('leaves a photo with a stale pointer alone (%p)', async (offset) => {
  const picture = crypto.getRandomValues(new Uint8Array(50_000));
  const damaged = new Uint8Array([...photo(true, offset), ...picture]);
  expect(await strip(damaged)).toEqual(damaged);
});

test('leaves other data alone', () => {
  expect(gpsRanges(new TextEncoder().encode('Exif'))).toEqual([]);
  expect(gpsRanges(new Uint8Array())).toEqual([]);
});
