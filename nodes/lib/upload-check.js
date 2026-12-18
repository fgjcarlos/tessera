'use strict';
// File input (#288, #345): the content checks that need the end of the file or all of it, run by upload.js on the completed
// temp file before it is placed (the head and the UTF-8 rule are checked while it arrives). `valid(file, ext, size)` resolves
// true or false; read errors are thrown. Memory is bounded: the tail, the zip central directory (at most CD_MAX) or, for JSON
// only, the whole file, which the node's size limit bounds and one JSON at a time. Nothing is unpacked.

const fs = require('fs');

const IEND = Buffer.from('0000000049454e44ae426082', 'hex'); // the empty IEND chunk with its CRC
const TAIL = 1024; // where %%EOF must be, and the most zero padding a JPEG may carry after FFD9
const CD_MAX = 8 * 1024 * 1024; // a zip central directory bigger than this is not an office file
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const MARKUP = /<[A-Za-z/!?]/; // an opening tag, a closing tag, a comment or declaration, a processing instruction

async function readAt(fh, pos, len) {
  const buf = Buffer.alloc(len);
  let got = 0;
  while (got < len) {
    const { bytesRead } = await fh.read(buf, got, len - got, pos + got);
    if (!bytesRead) break;
    got += bytesRead;
  }
  return buf.subarray(0, got);
}

// CSV and TSV are data: any markup in them is refused, whole file, a chunk at a time (a tag may straddle two chunks).
async function plainData(fh, size) {
  let carry = '';
  for (let pos = 0; pos < size; pos += 65536) {
    const text = (await readAt(fh, pos, Math.min(65536, size - pos))).toString('latin1'); // `<` and what follows are ASCII
    if (MARKUP.test(carry + text)) return false;
    carry = text.slice(-1);
  }
  return true;
}

// The zip end-of-central-directory record: the last 22 + comment bytes. Found from the tail, and only where its comment
// length reaches exactly the end of the file. { entries, cdSize, cdOffset } or null.
async function endRecord(fh, size) {
  const tail = await readAt(fh, Math.max(0, size - 22 - 0xffff), Math.min(size, 22 + 0xffff));
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD && i + 22 + tail.readUInt16LE(i + 20) === tail.length)
      return {
        entries: tail.readUInt16LE(i + 10),
        cdSize: tail.readUInt32LE(i + 12),
        cdOffset: tail.readUInt32LE(i + 16),
      };
  }
  return null;
}

// An office file lists `[Content_Types].xml` in its central directory (read, never unpacked). A zip64 end record (an offset
// of 0xFFFFFFFF) points past the file and is refused: an office file under the 1 GB limit does not need it.
async function hasContentTypes(fh, size) {
  const end = await endRecord(fh, size);
  if (!end || end.cdSize > CD_MAX || end.cdOffset + end.cdSize > size) return false;
  const cd = await readAt(fh, end.cdOffset, end.cdSize);
  if (cd.length < end.cdSize) return false;
  for (let p = 0; p + 46 <= cd.length;) {
    if (cd.readUInt32LE(p) !== CENTRAL) return false;
    const name = p + 46 + cd.readUInt16LE(p + 28);
    if (name > cd.length) return false;
    if (cd.toString('utf8', p + 46, name) === '[Content_Types].xml') return true;
    p = name + cd.readUInt16LE(p + 30) + cd.readUInt16LE(p + 32);
  }
  return false;
}

// JSON is parsed one file at a time: up to 16 uploads run at once, each up to the node's size limit, and only this check
// holds a whole file in memory
let jsonQueue = Promise.resolve();
function oneJson(fn) {
  const run = jsonQueue.then(fn);
  jsonQueue = run.catch(() => {});
  return run;
}

async function tailOf(fh, size, len) {
  return readAt(fh, Math.max(0, size - len), Math.min(size, len));
}

/** Does the completed file at `file` (`size` bytes, extension `ext`) have the end and the content its type needs? */
async function valid(file, ext, size) {
  const fh = await fs.promises.open(file, 'r');
  try {
    switch (ext) {
      case 'json':
        return await oneJson(async () => {
          try {
            JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readAt(fh, 0, size))); // a BOM is dropped
            return true;
          } catch {
            return false; // not JSON (or nested past the parser's stack, or too long for a string)
          }
        });
      case 'csv':
      case 'tsv':
        return await plainData(fh, size);
      case 'png':
        return (await tailOf(fh, size, IEND.length)).equals(IEND);
      case 'jpg':
      case 'jpeg': {
        // FFD9, then at most 1 KB of zero padding (some cameras and scanners add it)
        const tail = await tailOf(fh, size, TAIL);
        let n = tail.length;
        while (n > 0 && tail[n - 1] === 0) n--;
        return n >= 2 && tail[n - 2] === 0xff && tail[n - 1] === 0xd9;
      }
      case 'gif':
        return (await tailOf(fh, size, 1))[0] === 0x3b;
      case 'webp': // the RIFF size is the file without its first 8 bytes
        return size >= 12 && (await readAt(fh, 4, 4)).readUInt32LE(0) + 8 === size;
      case 'pdf':
        return (await tailOf(fh, size, TAIL)).includes('%%EOF');
      case 'zip':
        return (await endRecord(fh, size)) !== null;
      case 'xlsx':
      case 'docx':
        return await hasContentTypes(fh, size);
      default:
        return true; // txt, log: the UTF-8 rule is checked while the file arrives
    }
  } finally {
    await fh.close();
  }
}

module.exports = { valid };
