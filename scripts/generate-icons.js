"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
  return Buffer.concat([len, typeBuf, data, crc]);
}

function writePng(file, size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      const i = row + 1 + x * 4;
      let r = 5;
      let g = 7;
      let b = 13;
      const ring = Math.abs(d - size * 0.32);
      if (ring < size * 0.018) {
        r = 60;
        g = 240;
        b = 255;
      }
      const dome = d < size * 0.2 && dy < size * 0.04;
      if (dome) {
        r = 80;
        g = 180;
        b = 255;
      }
      if (Math.abs(dx) < size * 0.035 && dy > size * 0.02 && dy < size * 0.12) {
        r = 255;
        g = 93;
        b = 108;
      }
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
      raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
}

function pngBuffer(size) {
  const tmp = path.join(__dirname, "..", "build", `.icon-${size}.png`);
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  writePng(tmp, size);
  const buf = fs.readFileSync(tmp);
  fs.unlinkSync(tmp);
  return buf;
}

function writeIco(file, sizes) {
  const images = sizes.map((size) => ({ size, png: pngBuffer(size) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + images.length * 16;
  for (const image of images) {
    const entry = Buffer.alloc(16);
    entry[0] = image.size >= 256 ? 0 : image.size;
    entry[1] = image.size >= 256 ? 0 : image.size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += image.png.length;
  }
  fs.writeFileSync(file, Buffer.concat([header, ...entries, ...images.map((image) => image.png)]));
}

const dir = path.join(__dirname, "..", "public", "icons");
const buildDir = path.join(__dirname, "..", "build");
fs.mkdirSync(dir, { recursive: true });
fs.mkdirSync(buildDir, { recursive: true });
writePng(path.join(dir, "icon-192.png"), 192);
writePng(path.join(dir, "icon-512.png"), 512);
writePng(path.join(buildDir, "icon.png"), 512);
writePng(path.join(buildDir, "icon-256.png"), 256);
writeIco(path.join(buildDir, "icon.ico"), [16, 32, 48, 64, 128, 256]);
console.log("Wrote PWA and desktop icons");
