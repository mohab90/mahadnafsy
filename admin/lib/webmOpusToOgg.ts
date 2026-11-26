/**
 * A voice note recorded by Chrome or Edge (WebM holding Opus) repacked as Ogg holding the same Opus — what WhatsApp plays as a voice message
 * (26 Nov 2026). The sound is not re-encoded: the Opus packets are lifted out of the WebM blocks and written into Ogg pages, so no converter
 * has to exist on the server. Returns null when the file is not a plain WebM/Opus recording (then the server tries to convert it).
 */

// ── WebM (EBML) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SEGMENT = 0x18538067;
const CLUSTER = 0x1f43b675;
const TRACKS = 0x1654ae6b;
const TRACK_ENTRY = 0xae;
const BLOCK_GROUP = 0xa0;
const CODEC_ID = 0x86;
const CODEC_PRIVATE = 0x63a2;
const CHANNELS = 0x9f;
const AUDIO = 0xe1;
const SIMPLE_BLOCK = 0xa3;
const BLOCK = 0xa1;
const MASTERS = new Set([SEGMENT, CLUSTER, TRACKS, TRACK_ENTRY, BLOCK_GROUP, AUDIO]);

/** An EBML variable-length number at `at`: its value (marker kept for ids, dropped for sizes) and its length; null past the end. */
function vint(bytes: Uint8Array, at: number, keepMarker: boolean): { value: number; length: number; unknown: boolean } | null {
  const first = bytes[at];
  if (first === undefined || first === 0) return null;
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length += 1;
  if (length > 8 || at + length > bytes.length) return null;
  let value = keepMarker ? first : first & (0xff >> length);
  let allOnes = value === (0xff >> length);
  for (let i = 1; i < length; i += 1) {
    value = value * 256 + bytes[at + i];
    if (bytes[at + i] !== 0xff) allOnes = false;
  }
  return { value, length, unknown: !keepMarker && allOnes };
}

type Parsed = { packets: Uint8Array[]; codecPrivate: Uint8Array | null; channels: number; opus: boolean };

function parseWebm(bytes: Uint8Array): Parsed | null {
  const out: Parsed = { packets: [], codecPrivate: null, channels: 1, opus: false };
  let at = 0;
  while (at < bytes.length) {
    const id = vint(bytes, at, true);
    if (!id) break;
    const size = vint(bytes, at + id.length, false);
    if (!size) break;
    const start = at + id.length + size.length;
    if (MASTERS.has(id.value)) { at = start; continue; } // descend (a recording's Segment and Clusters have unknown sizes)
    if (size.unknown) return null;
    const end = start + size.value;
    if (end > bytes.length) break;
    const body = bytes.subarray(start, end);
    if (id.value === CODEC_ID) out.opus = new TextDecoder().decode(body) === 'A_OPUS';
    else if (id.value === CODEC_PRIVATE) out.codecPrivate = body.slice();
    else if (id.value === CHANNELS) out.channels = body[0] || 1;
    else if (id.value === SIMPLE_BLOCK || id.value === BLOCK) {
      const track = vint(body, 0, false);
      if (!track) return null;
      const flags = body[track.length + 2];
      if (flags & 0x06) return null; // laced frames: not what a recorder writes; leave it to the server
      out.packets.push(body.slice(track.length + 3));
    }
    at = end;
  }
  return out.opus && out.packets.length ? out : null;
}

// ── Ogg ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let r = i << 24;
    for (let j = 0; j < 8; j += 1) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
    table[i] = r >>> 0;
  }
  return table;
})();
function crc(bytes: Uint8Array): number {
  let value = 0;
  for (const byte of bytes) value = ((value << 8) ^ CRC_TABLE[((value >>> 24) & 0xff) ^ byte]) >>> 0;
  return value >>> 0;
}

/** One Ogg page holding one packet. */
function page(packet: Uint8Array, granule: number, serial: number, sequence: number, flags: number): Uint8Array {
  const lacing: number[] = [];
  let left = packet.length;
  while (left >= 255) { lacing.push(255); left -= 255; }
  lacing.push(left);
  const header = new Uint8Array(27 + lacing.length);
  const view = new DataView(header.buffer);
  header.set([0x4f, 0x67, 0x67, 0x53, 0, flags]);
  view.setUint32(6, granule % 0x100000000, true);
  view.setUint32(10, Math.floor(granule / 0x100000000), true);
  view.setUint32(14, serial, true);
  view.setUint32(18, sequence, true);
  header[26] = lacing.length;
  header.set(lacing, 27);
  const whole = new Uint8Array(header.length + packet.length);
  whole.set(header);
  whole.set(packet, header.length);
  new DataView(whole.buffer).setUint32(22, crc(whole), true);
  return whole;
}

/** Samples (at 48 kHz) an Opus packet holds, from its TOC byte. */
function samplesOf(packet: Uint8Array): number {
  const toc = packet[0] ?? 0;
  const config = toc >> 3;
  const frameMs = config < 12 ? [10, 20, 40, 60][config % 4] : config < 16 ? [10, 20][config % 2] : [2.5, 5, 10, 20][config % 4];
  const code = toc & 3;
  const frames = code === 0 ? 1 : code === 3 ? (packet[1] ?? 0) & 0x3f : 2;
  return Math.round(frames * frameMs * 48);
}

function opusHead(channels: number): Uint8Array {
  const head = new Uint8Array(19);
  const view = new DataView(head.buffer);
  head.set(new TextEncoder().encode('OpusHead'));
  head[8] = 1;
  head[9] = channels;
  view.setUint16(10, 312, true);
  view.setUint32(12, 48000, true);
  return head;
}

function opusTags(): Uint8Array {
  const vendor = new TextEncoder().encode('mahad');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(new TextEncoder().encode('OpusTags'));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  return tags;
}

export function webmOpusToOgg(webm: Uint8Array): Uint8Array | null {
  const parsed = parseWebm(webm);
  if (!parsed) return null;
  const head = parsed.codecPrivate && new TextDecoder().decode(parsed.codecPrivate.subarray(0, 8)) === 'OpusHead' ? parsed.codecPrivate : opusHead(parsed.channels);
  const serial = (Math.random() * 0xffffffff) >>> 0;
  const pages = [page(head, 0, serial, 0, 0x02), page(opusTags(), 0, serial, 1, 0)];
  let granule = 0;
  parsed.packets.forEach((packet, index) => {
    granule += samplesOf(packet);
    pages.push(page(packet, granule, serial, index + 2, index === parsed.packets.length - 1 ? 0x04 : 0));
  });
  const total = pages.reduce((sum, item) => sum + item.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const item of pages) { out.set(item, at); at += item.length; }
  return out;
}
