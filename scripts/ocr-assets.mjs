// Copy the unmodified PP-OCRv5 mobile models and their license. The hosted
// build uses the same files from versioned URLs with integrity checks.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
const version = JSON.parse(readFileSync('package.json')).dependencies
const model = 'pdfmarkdown-ppocrv5-models'
const runtime = 'onnxruntime-web'
const dir = 'public/ocr'
mkdirSync(dir, { recursive: true })
const assets = {}
for (const [local, dep, remote] of [
  ['ocr.wasm', runtime, 'dist/ort-wasm-simd-threaded.wasm'],
  ['det.ort', model, 'detection/PP-OCRv5_mobile_det_infer.ort'],
  ['rec.onnx', model, 'recognition/PP-OCRv5_mobile_rec_infer.onnx'],
  ['dict.txt', model, 'recognition/ppocrv5_dict.txt'],
]) {
  const data = readFileSync('node_modules/' + dep + '/' + remote)
  writeFileSync(dir + '/' + local, data)
  assets[local] = {
    url: 'https://cdn.jsdelivr.net/npm/' + dep + '@' + version[dep] + '/' + remote,
    integrity: 'sha256-' + createHash('sha256').update(data).digest('base64'),
  }
}
for (const file of ['LICENSE', 'README.md'])
  copyFileSync('node_modules/' + model + '/' + file, dir + '/' + file)
writeFileSync('src/ocr-assets.json', JSON.stringify(assets, null, 2) + '\n')
