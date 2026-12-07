const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const DATA_DESCRIPTOR_SIG = 0x08074b50;
export const METADATA_NAME = "metadata";

const utf8 = new TextDecoder("utf-8");
const encoder = new TextEncoder();

function u16(view, offset) { return view.getUint16(offset, true); }
function u32(view, offset) { return view.getUint32(offset, true); }
function put16(view, offset, value) { view.setUint16(offset, value, true); }
function put32(view, offset, value) { view.setUint32(offset, value >>> 0, true); }
function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}
function concatBytes(parts) {
  const size = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
function decodeName(raw, flags) {
  if (flags & 0x0800) return utf8.decode(raw);
  // 3CX paths are ASCII-compatible. This fallback also handles 7-Zip archives
  // where the UTF-8 flag may be cleared for ASCII-only filenames.
  let text = "";
  for (const byte of raw) text += String.fromCharCode(byte);
  return text;
}
function findEocd(bytes) {
  const min = Math.max(0, bytes.length - (22 + 65535));
  for (let p = bytes.length - 22; p >= min; p -= 1) {
    if (bytes[p] === 0x50 && bytes[p + 1] === 0x4b && bytes[p + 2] === 0x05 && bytes[p + 3] === 0x06) return p;
  }
  throw new Error("Classic ZIP end-of-central-directory record was not found.");
}

export function parseZipEntries(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocd(bytes);
  if (u32(view, eocdOffset) !== EOCD_SIG) throw new Error("Invalid ZIP end record.");
  const diskNo = u16(view, eocdOffset + 4);
  const cdDisk = u16(view, eocdOffset + 6);
  const diskEntries = u16(view, eocdOffset + 8);
  const totalEntries = u16(view, eocdOffset + 10);
  const cdSize = u32(view, eocdOffset + 12);
  const cdOffset = u32(view, eocdOffset + 16);
  const commentLength = u16(view, eocdOffset + 20);
  if (diskNo !== 0 || cdDisk !== 0 || diskEntries !== totalEntries) throw new Error("Multi-disk ZIP backups are not supported.");
  if (diskEntries === 0xffff || totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error("ZIP64 backups are not supported by this test utility.");
  if (cdOffset + cdSize !== eocdOffset) throw new Error("Unexpected data exists between the central directory and ZIP end record.");
  const archiveComment = bytes.slice(eocdOffset + 22, eocdOffset + 22 + commentLength);

  const central = [];
  let p = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (p + 46 > eocdOffset || u32(view, p) !== CENTRAL_SIG) throw new Error(`Invalid central directory record at byte ${p}.`);
    const flags = u16(view, p + 8);
    const method = u16(view, p + 10);
    const crc = u32(view, p + 16);
    const csize = u32(view, p + 20);
    const usize = u32(view, p + 24);
    const fnlen = u16(view, p + 28);
    const exlen = u16(view, p + 30);
    const comlen = u16(view, p + 32);
    const localOffset = u32(view, p + 42);
    const end = p + 46 + fnlen + exlen + comlen;
    const rawName = bytes.slice(p + 46, p + 46 + fnlen);
    const name = decodeName(rawName, flags);
    central.push({ name, rawName, centralRaw: bytes.slice(p, end), localOffset, flags, method, crc, csize, usize });
    p = end;
  }
  if (p !== eocdOffset) throw new Error("ZIP central-directory size/count mismatch.");

  const sorted = central.map((item, index) => ({ index, offset: item.localOffset })).sort((a, b) => a.offset - b.offset);
  const nextOffsets = new Map();
  sorted.forEach((item, idx) => nextOffsets.set(item.index, idx + 1 < sorted.length ? sorted[idx + 1].offset : cdOffset));

  const entries = central.map((item, index) => {
    const loff = item.localOffset;
    if (loff + 30 > cdOffset || u32(view, loff) !== LOCAL_SIG) throw new Error(`Invalid local ZIP header for ${item.name}.`);
    const localFlags = u16(view, loff + 6);
    const localMethod = u16(view, loff + 8);
    const lfnlen = u16(view, loff + 26);
    const lexlen = u16(view, loff + 28);
    const localName = bytes.slice(loff + 30, loff + 30 + lfnlen);
    if (!bytesEqual(localName, item.rawName)) throw new Error(`Local/central filename mismatch for ${item.name}.`);
    if (localFlags !== item.flags || localMethod !== item.method) throw new Error(`Local/central ZIP flags mismatch for ${item.name}.`);
    const headerEnd = loff + 30 + lfnlen + lexlen;
    const localEnd = nextOffsets.get(index);
    const dataEnd = headerEnd + item.csize;
    if (dataEnd > localEnd) throw new Error(`Compressed data overruns local ZIP entry for ${item.name}.`);

    const tail = bytes.slice(dataEnd, localEnd);
    let dataDescriptorRaw = new Uint8Array();
    let dataDescriptorHasSignature = false;
    let dataDescriptorLength = 0;
    if (item.flags & 0x0008) {
      const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
      const signedDescriptor =
        tail.length >= 16 &&
        u32(tailView, 0) === DATA_DESCRIPTOR_SIG &&
        u32(tailView, 4) === item.crc &&
        u32(tailView, 8) === item.csize &&
        u32(tailView, 12) === item.usize;
      const unsignedDescriptor =
        tail.length >= 12 &&
        u32(tailView, 0) === item.crc &&
        u32(tailView, 4) === item.csize &&
        u32(tailView, 8) === item.usize;

      if (signedDescriptor) {
        dataDescriptorHasSignature = true;
        dataDescriptorLength = 16;
      } else if (unsignedDescriptor) {
        dataDescriptorLength = 12;
      } else {
        throw new Error(`Unsupported or inconsistent ZIP data descriptor for ${item.name}.`);
      }
      dataDescriptorRaw = tail.slice(0, dataDescriptorLength);
    }

    return {
      ...item,
      localHeaderRaw: bytes.slice(loff, headerEnd),
      localRaw: bytes.slice(loff, localEnd),
      localDataStart: headerEnd,
      localDataEnd: dataEnd,
      localExtra: bytes.slice(loff + 30 + lfnlen, headerEnd),
      dataDescriptorRaw,
      dataDescriptorHasSignature,
      postDataRaw: tail.slice(dataDescriptorLength),
    };
  });

  return { bytes, entries, archiveComment, cdOffset, cdSize, eocdOffset };
}

export function findDatabaseName(names) {
  const hits = names.filter(name => name.endsWith("Db.xml") && !name.includes("/"));
  if (hits.length !== 1) throw new Error(`Backup must contain exactly one root-level *Db.xml; found ${hits.length}.`);
  return hits[0];
}

export function isMetadataPhysicallyFirst(parsed) {
  const physical = [...parsed.entries].sort((a, b) => a.localOffset - b.localOffset);
  return physical.length > 0 && physical[0].name === METADATA_NAME && physical[0].localOffset === 0;
}

export function maskLicenseKey(value) {
  const key = String(value || "").trim();
  const groups = key.split("-");
  if (groups.length >= 2) return `${groups[0]}-${groups.slice(1, -1).map(() => "••••").join("-")}-${groups.at(-1)}`;
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 4)}-••••-${key.slice(-4)}`;
}

export function normalizeLicenseKey(value) {
  let key = String(value || "").trim().toUpperCase().replace(/\s+/g, "");
  if (/^[A-Z0-9]{16}$/.test(key)) key = key.match(/.{4}/g).join("-");
  if (!/^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3}$/.test(key)) throw new Error("Licence key must use the standard XXXX-XXXX-XXXX-XXXX format.");
  return key;
}

function decodeXmlBytes(payload) {
  const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return { text: utf8.decode(hasBom ? bytes.slice(3) : bytes), hasBom };
}

export function inspectDatabaseXml(payload) {
  const { text } = decodeXmlBytes(payload);
  const licenseMatches = [...text.matchAll(/<licensekey>([\s\S]*?)<\/licensekey>/gi)];
  if (licenseMatches.length !== 1) throw new Error(`Expected exactly one <licensekey> element; found ${licenseMatches.length}.`);
  const version = text.match(/<header>[\s\S]*?<version>([\s\S]*?)<\/version>[\s\S]*?<\/header>/i)?.[1]?.trim()
    || text.match(/<version>([\s\S]*?)<\/version>/i)?.[1]?.trim()
    || "Unknown";
  return { licenseKey: licenseMatches[0][1].trim(), version };
}

export function replaceLicenseKey(payload, newLicenseKey) {
  const key = normalizeLicenseKey(newLicenseKey);
  const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
  const { text, hasBom } = decodeXmlBytes(bytes);
  const matches = [...text.matchAll(/<licensekey>([\s\S]*?)<\/licensekey>/gi)];
  if (matches.length !== 1) throw new Error(`Expected exactly one <licensekey> element; found ${matches.length}.`);
  const oldKey = matches[0][1].trim();
  if (oldKey.toUpperCase() === key) throw new Error("The replacement licence key is the same as the current key.");
  const changed = text.replace(/(<licensekey>)([\s\S]*?)(<\/licensekey>)/i, `$1${key}$3`);
  const encoded = encoder.encode(changed);
  const output = hasBom ? concatBytes([new Uint8Array([0xef, 0xbb, 0xbf]), encoded]) : encoded;
  const check = inspectDatabaseXml(output);
  if (check.licenseKey !== key) throw new Error("Licence-key replacement verification failed.");
  return { payload: output, oldKey, newKey: key };
}

let crcTable;
function getCrcTable() {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  return crcTable;
}
export function crc32(bytes) {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (const byte of bytes) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function buildDataDescriptor(withSignature, crc, csize, usize) {
  const raw = new Uint8Array(withSignature ? 16 : 12);
  const view = new DataView(raw.buffer);
  let offset = 0;
  if (withSignature) {
    put32(view, 0, DATA_DESCRIPTOR_SIG);
    offset = 4;
  }
  put32(view, offset, crc);
  put32(view, offset + 4, csize);
  put32(view, offset + 8, usize);
  return raw;
}

function replacementLocal(entry, payload, compressed) {
  if (entry.method !== 0 && entry.method !== 8) throw new Error(`Unsupported ZIP compression method ${entry.method} for ${entry.name}.`);
  const header = entry.localHeaderRaw.slice();
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const crc = crc32(payload);
  const csize = compressed.length;
  const usize = payload.length;
  const usesDescriptor = Boolean(entry.flags & 0x0008);
  const headerCarriesSizes =
    !usesDescriptor ||
    u32(view, 14) !== 0 ||
    u32(view, 18) !== 0 ||
    u32(view, 22) !== 0;

  if (headerCarriesSizes) {
    put32(view, 14, crc);
    put32(view, 18, csize);
    put32(view, 22, usize);
  }

  const descriptor = usesDescriptor
    ? buildDataDescriptor(entry.dataDescriptorHasSignature, crc, csize, usize)
    : new Uint8Array();
  return {
    localRaw: concatBytes([header, compressed, descriptor, entry.postDataRaw || new Uint8Array()]),
    crc,
    csize,
    usize,
  };
}

function patchCentral(entry, newOffset, crc, csize, usize) {
  const raw = entry.centralRaw.slice();
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  put32(view, 16, crc); put32(view, 20, csize); put32(view, 24, usize); put32(view, 42, newOffset);
  return raw;
}

export async function repackBackup(originalInput, replacements, compressor) {
  const parsed = parseZipEntries(originalInput);
  const names = parsed.entries.map(entry => entry.name);
  if (!names.includes(METADATA_NAME)) throw new Error("Backup does not contain the required metadata member.");
  const metaCount = names.filter(name => name === METADATA_NAME).length;
  if (metaCount !== 1) throw new Error(`Backup contains ${metaCount} metadata members; expected exactly one.`);
  const replacementMap = replacements instanceof Map ? replacements : new Map(Object.entries(replacements));
  for (const name of replacementMap.keys()) if (!names.includes(name)) throw new Error(`Replacement target does not exist in carrier: ${name}`);

  const metadata = parsed.entries.find(entry => entry.name === METADATA_NAME);
  const ordered = [metadata, ...parsed.entries.filter(entry => entry.name !== METADATA_NAME)];
  const localParts = [];
  const states = [];
  let offset = 0;
  for (const entry of ordered) {
    let localRaw = entry.localRaw;
    let crc = entry.crc, csize = entry.csize, usize = entry.usize;
    if (replacementMap.has(entry.name)) {
      const payload = replacementMap.get(entry.name);
      const compressed = await compressor(payload, entry.method);
      ({ localRaw, crc, csize, usize } = replacementLocal(entry, payload, compressed));
    }
    localParts.push(localRaw);
    states.push({ entry, offset, crc, csize, usize, changed: replacementMap.has(entry.name) });
    offset += localRaw.length;
  }
  if (ordered.length > 0xffff || offset > 0xffffffff) throw new Error("Output requires ZIP64 and is not supported by this test utility.");
  const centralParts = states.map(state => patchCentral(state.entry, state.offset, state.crc, state.csize, state.usize));
  const central = concatBytes(centralParts);
  if (central.length > 0xffffffff) throw new Error("Output central directory requires ZIP64.");
  const eocd = new Uint8Array(22);
  const eview = new DataView(eocd.buffer);
  put32(eview, 0, EOCD_SIG);
  put16(eview, 4, 0); put16(eview, 6, 0);
  put16(eview, 8, ordered.length); put16(eview, 10, ordered.length);
  put32(eview, 12, central.length); put32(eview, 16, offset);
  put16(eview, 20, parsed.archiveComment.length);
  const output = concatBytes([...localParts, central, eocd, parsed.archiveComment]);

  const check = parseZipEntries(output);
  if (!isMetadataPhysicallyFirst(check)) throw new Error("Output metadata member is not physically first at byte offset 0.");
  const byName = new Map(check.entries.map(entry => [entry.name, entry]));
  for (const original of parsed.entries) {
    if (replacementMap.has(original.name)) continue;
    const rebuilt = byName.get(original.name);
    if (!rebuilt || !bytesEqual(original.localRaw, rebuilt.localRaw)) throw new Error(`Untouched ZIP member changed unexpectedly: ${original.name}`);
  }
  return output;
}

export function outputNameFor(inputName) {
  const base = String(inputName || "3cx-backup.zip").replace(/\.zip$/i, "");
  return `${base}-license-swapped.zip`;
}
