/** Tiny PNG pictures for the sample data (a placeholder photo and a pretend signature), made without any image library. */
import { deflateSync } from 'node:zlib';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Encodes RGB pixels (3 bytes each, row by row) as a PNG. */
function encodePng(width: number, height: number, rgb: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A soft sky-to-colour picture standing in for a real photo of the building. */
export function solidPhotoPng(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const px = new Uint8Array(width * height * 3);
  const horizon = Math.round(height * 0.55);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      if (y < horizon) {
        const t = y / horizon;
        px[i] = Math.round(182 + (235 - 182) * t);
        px[i + 1] = Math.round(214 + (240 - 214) * t);
        px[i + 2] = Math.round(240 + (245 - 240) * t);
      } else {
        // A simple building block with a row of windows.
        const inBuilding = x > width * 0.15 && x < width * 0.85 && y < height * 0.9;
        const window = inBuilding && y > horizon + 25 && y < horizon + 70 && Math.floor((x - width * 0.15) / 40) % 2 === 1;
        const shade = inBuilding ? (window ? 0.45 : 1) : 0.75;
        px[i] = Math.round(r * shade + (inBuilding ? 60 : 0));
        px[i + 1] = Math.round(g * shade + (inBuilding ? 40 : 30));
        px[i + 2] = Math.round(b * shade + (inBuilding ? 30 : 0));
      }
    }
  }
  return encodePng(width, height, px);
}

/** A dark-blue scribble on white, standing in for a hand-drawn signature. */
export function signaturePng(): Buffer {
  const width = 400;
  const height = 140;
  const px = new Uint8Array(width * height * 3).fill(255);
  const dot = (cx: number, cy: number) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = Math.round(cx + dx);
        const y = Math.round(cy + dy);
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const i = (y * width + x) * 3;
        px[i] = 20;
        px[i + 1] = 40;
        px[i + 2] = 110;
      }
    }
  };
  for (let t = 0; t <= 1; t += 0.0004) {
    const x = 30 + t * 340;
    const y = 75 + Math.sin(t * 22) * 28 * (1 - t * 0.6) + Math.sin(t * 61) * 8;
    dot(x, y);
  }
  return encodePng(width, height, px);
}
