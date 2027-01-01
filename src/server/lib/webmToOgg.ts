/**
 * Voice messages: Chrome records WebM/Opus, WhatsApp wants Ogg/Opus for a voice note.
 * Both hold the same Opus packets, so this only repackages them (no re-encoding, no quality loss):
 * read the packets out of the WebM (Matroska/EBML) file and write them into Ogg pages.
 */

// Matroska elements we step into (their children are read in the same flat scan)
const ENTER = new Set([
  0x18538067, // Segment
  0x1f43b675, // Cluster
  0x1654ae6b, // Tracks
  0xae, // TrackEntry
  0xa0, // BlockGroup
  0xe1, // Audio
]);
const EBML = 0x1a45dfa3;
const TRACK_NUMBER = 0xd7;
const CODEC_ID = 0x86;
const CODEC_PRIVATE = 0x63a2;
const CODEC_DELAY = 0x56aa;
const CHANNELS = 0x9f;
const SIMPLE_BLOCK = 0xa3;
const BLOCK = 0xa1;

interface Vint {
  value: number;
  len: number;
  unknown: boolean;
}

/** EBML variable-size integer. IDs keep their length marker; sizes drop it ("all ones" = unknown size). */
function readVint(d: Uint8Array, p: number, keepMarker: boolean): Vint | null {
  if (p >= d.length) return null;
  const first = d[p];
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && !(first & mask)) {
    len++;
    mask >>= 1;
  }
  if (len > 8 || p + len > d.length) return null;
  let value = keepMarker ? first : first & (mask - 1);
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < len; i++) {
    value = value * 256 + d[p + i];
    if (d[p + i] !== 0xff) allOnes = false;
  }
  return { value, len, unknown: !keepMarker && allOnes };
}

const uint = (b: Uint8Array) => b.reduce((v, x) => v * 256 + x, 0);
const ascii = (b: Uint8Array) => String.fromCharCode(...b);

interface Track {
  number: number;
  codec: string;
  priv: Uint8Array | null;
  channels: number;
  delayNs: number;
}

/** Opus header and packets of the (first) Opus track of a WebM file. */
export function readWebmOpus(d: Uint8Array): { head: Uint8Array; packets: Uint8Array[] } {
  const first = readVint(d, 0, true);
  if (!first || first.value !== EBML) throw new Error('not a WebM file');
  const tracks: Track[] = [];
  const blocks: { track: number; data: Uint8Array }[] = [];
  let p = 0;
  while (p < d.length) {
    const id = readVint(d, p, true);
    if (!id) break;
    const size = readVint(d, p + id.len, false);
    if (!size) break;
    p += id.len + size.len;
    if (ENTER.has(id.value)) {
      if (id.value === 0xae) tracks.push({ number: 0, codec: '', priv: null, channels: 1, delayNs: 0 });
      continue; // read its children next
    }
    if (size.unknown) throw new Error('unsupported WebM layout');
    const end = p + size.value;
    if (end > d.length) break; // cut-off last element: keep what came before
    const body = d.subarray(p, end);
    const track = tracks[tracks.length - 1];
    if (track && id.value === TRACK_NUMBER) track.number = uint(body);
    else if (track && id.value === CODEC_ID) track.codec = ascii(body);
    else if (track && id.value === CODEC_PRIVATE) track.priv = body;
    else if (track && id.value === CHANNELS) track.channels = uint(body);
    else if (track && id.value === CODEC_DELAY) track.delayNs = uint(body);
    else if (id.value === SIMPLE_BLOCK || id.value === BLOCK) {
      const tn = readVint(body, 0, false);
      if (!tn || body.length < tn.len + 3) throw new Error('bad block');
      if (body[tn.len + 2] & 0x06) throw new Error('unsupported WebM layout (laced blocks)');
      blocks.push({ track: tn.value, data: body.subarray(tn.len + 3) });
    }
    p = end;
  }
  const opus = tracks.find((t) => t.codec === 'A_OPUS');
  if (!opus) throw new Error('no Opus audio in the recording');
  const packets = blocks.filter((b) => b.track === opus.number && b.data.length).map((b) => b.data);
  if (!packets.length) throw new Error('empty recording');
  let head = opus.priv && opus.priv.length >= 19 && ascii(opus.priv.subarray(0, 8)) === 'OpusHead' ? opus.priv : null;
  if (!head) head = opusHead(opus.channels, Math.round((opus.delayNs * 48000) / 1e9));
  if (head[9] > 2 || head[18] !== 0) throw new Error('unsupported channel layout');
  return { head, packets };
}

function opusHead(channels: number, preSkip: number): Uint8Array {
  const h = new Uint8Array(19);
  h.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, channels]); // "OpusHead", version 1
  const v = new DataView(h.buffer);
  v.setUint16(10, preSkip, true);
  v.setUint32(12, 48000, true);
  return h;
}

/** Duration of an Opus packet in 48 kHz samples, from its TOC byte (RFC 6716 §3.1). */
export function opusPacketSamples(pkt: Uint8Array): number {
  if (!pkt.length) return 0;
  const toc = pkt[0];
  const config = toc >> 3;
  const frame = config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? (config & 1 ? 960 : 480) : [120, 240, 480, 960][config & 3];
  const code = toc & 3;
  const count = code === 0 ? 1 : code < 3 ? 2 : pkt.length > 1 ? pkt[1] & 0x3f : 0;
  return frame * count;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

/** Ogg page checksum: CRC-32, polynomial 0x04c11db7, start 0, no bit reflection, no final xor. */
export function oggCrc(data: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < data.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ data[i]) & 0xff]) >>> 0;
  return crc;
}

const SERIAL = 0x4c464c46;
const BOS = 2;
const EOS = 4;

function lacing(pkt: Uint8Array): number[] {
  const out: number[] = [];
  let n = pkt.length;
  while (n >= 255) {
    out.push(255);
    n -= 255;
  }
  out.push(n);
  return out;
}

function oggPage(packets: Uint8Array[], granule: number, seq: number, flags: number): Uint8Array {
  const segs = packets.flatMap(lacing);
  const bodyLen = packets.reduce((s, x) => s + x.length, 0);
  const out = new Uint8Array(27 + segs.length + bodyLen);
  const v = new DataView(out.buffer);
  out.set([0x4f, 0x67, 0x67, 0x53], 0); // "OggS", version 0
  out[5] = flags;
  v.setUint32(6, granule % 2 ** 32, true);
  v.setUint32(10, Math.floor(granule / 2 ** 32), true);
  v.setUint32(14, SERIAL, true);
  v.setUint32(18, seq, true);
  out[26] = segs.length;
  out.set(segs, 27);
  let o = 27 + segs.length;
  for (const pk of packets) {
    out.set(pk, o);
    o += pk.length;
  }
  v.setUint32(22, oggCrc(out), true);
  return out;
}

function opusTags(): Uint8Array {
  const vendor = new TextEncoder().encode('LeadFlow');
  const t = new Uint8Array(8 + 4 + vendor.length + 4);
  t.set(new TextEncoder().encode('OpusTags'), 0);
  new DataView(t.buffer).setUint32(8, vendor.length, true);
  t.set(vendor, 12);
  return t; // 0 user comments
}

/** Ogg/Opus file (RFC 7845) from an Opus header and its packets. Pages hold about 1 s of audio. */
export function writeOggOpus(head: Uint8Array, packets: Uint8Array[]): Uint8Array {
  const pages: Uint8Array[] = [oggPage([head], 0, 0, BOS), oggPage([opusTags()], 0, 1, 0)];
  let seq = 2;
  let granule = 0;
  let cur: Uint8Array[] = [];
  let segs = 0;
  let pageSamples = 0;
  const flush = (last: boolean) => {
    pages.push(oggPage(cur, granule, seq++, last ? EOS : 0));
    cur = [];
    segs = 0;
    pageSamples = 0;
  };
  packets.forEach((pk, i) => {
    const n = lacing(pk).length;
    if (n > 255) throw new Error('audio packet too large');
    if (cur.length && (segs + n > 255 || pageSamples >= 48000)) flush(false);
    cur.push(pk);
    segs += n;
    const s = opusPacketSamples(pk);
    granule += s;
    pageSamples += s;
    if (i === packets.length - 1) flush(true);
  });
  const total = pages.reduce((s, x) => s + x.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const pg of pages) {
    out.set(pg, o);
    o += pg.length;
  }
  return out;
}

export function webmToOgg(webm: Uint8Array): Uint8Array {
  const { head, packets } = readWebmOpus(webm);
  return writeOggOpus(head, packets);
}
