// PNG files are already compressed. Use ZIP's store mode so the browser
// can append one encoded page at a time without recompressing the images.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})
function checksum(bytes: Uint8Array) {
  let sum = 0xffffffff
  for (const b of bytes) sum = table[(sum ^ b) & 255] ^ (sum >>> 8)
  return (sum ^ 0xffffffff) >>> 0
}
function header(size: number, signature: number) {
  const data = new DataView(new ArrayBuffer(size))
  data.setUint32(0, signature, true)
  return data
}
export function pageZip() {
  const blobs: BlobPart[] = [],
    records: BlobPart[] = []
  let offset = 0,
    central = 0,
    count = 0
  async function add(png: Blob) {
    const name = new TextEncoder().encode('page-' + String(++count).padStart(2, '0') + '.png')
    const crc = checksum(new Uint8Array(await png.arrayBuffer()))
    const local = header(30, 0x04034b50),
      index = header(46, 0x02014b50)
    local.setUint16(4, 20, true)
    local.setUint16(12, 0x21, true)
    local.setUint32(14, crc, true)
    local.setUint32(18, png.size, true)
    local.setUint32(22, png.size, true)
    local.setUint16(26, name.length, true)
    index.setUint16(4, 20, true)
    new Uint8Array(index.buffer).set(new Uint8Array(local.buffer, 4), 6)
    index.setUint32(42, offset, true)
    blobs.push(local.buffer, name, png)
    records.push(index.buffer, name)
    offset += 30 + name.length + png.size
    central += 46 + name.length
    if (offset + central > 0xffffffff) throw new Error('文件过大，请逐页下载。')
  }
  function finish() {
    const end = header(22, 0x06054b50)
    end.setUint16(8, count, true)
    end.setUint16(10, count, true)
    end.setUint32(12, central, true)
    end.setUint32(16, offset, true)
    return new Blob([...blobs, ...records, end.buffer], { type: 'application/zip' })
  }
  return { add, finish }
}
