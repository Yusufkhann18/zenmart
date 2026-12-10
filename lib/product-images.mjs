import { randomUUID } from 'node:crypto';
import { mkdir, open, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { StoreError } from './persistence.mjs';

export const MAX_PRODUCT_IMAGES = 5;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_METADATA_BYTES = 64 * 1024;
const MAX_UPLOAD_BYTES = MAX_PRODUCT_IMAGES * MAX_IMAGE_BYTES + 2 * MAX_METADATA_BYTES;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const vp8Signature = Buffer.from([0x9d, 0x01, 0x2a]);
const imageTypes = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export function uploadDirectory() {
  return resolve(process.env.ZENMART_PRODUCT_UPLOAD_DIR || '.data/uploads/products');
}

function isPng(bytes) {
  if (!bytes.subarray(0, 8).equals(pngSignature) || bytes.length < 45) return false;
  if (bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR' ||
      !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20)) return false;

  let hasData = false;
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    offset += 12 + length;
    if (offset > bytes.length) return false;
    if (type === 'IDAT' && length > 0) hasData = true;
    if (type === 'IEND') return hasData && length === 0 && offset === bytes.length;
  }
  return false;
}

function isJpeg(bytes) {
  if (bytes.length < 20 || bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;

  let hasFrame = false;
  let offset = 2;
  while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    if (offset + 3 > bytes.length) return false;
    const marker = bytes[offset++];
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length - 2) return false;
    if (marker === 0xda) return hasFrame && length >= 8 && offset + length < bytes.length - 2;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      hasFrame = length >= 8 && bytes.readUInt16BE(offset + 3) > 0 && bytes.readUInt16BE(offset + 5) > 0;
    }
    offset += length;
  }
  return false;
}

function hasWebpFrame(bytes, offset, end, allowAnimation) {
  let hasFrame = false;
  while (offset + 8 <= end) {
    const type = bytes.toString('latin1', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + length + (length % 2);
    if (offset > end) return false;
    if (type === 'VP8 ' && length >= 10 && bytes.subarray(start + 3, start + 6).equals(vp8Signature) &&
        (bytes.readUInt16LE(start + 6) & 0x3fff) && (bytes.readUInt16LE(start + 8) & 0x3fff)) {
      hasFrame = true;
    }
    if (type === 'VP8L' && length >= 5 && bytes[start] === 0x2f && !(bytes[start + 4] & 0xe0)) hasFrame = true;
    if (type === 'ANMF' && allowAnimation && length >= 30) {
      if (!hasWebpFrame(bytes, start + 16, start + length, false)) return false;
      hasFrame = true;
    }
  }
  return hasFrame && offset === end;
}

function isWebp(bytes) {
  return bytes.length >= 20 && bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP' && bytes.readUInt32LE(4) + 8 === bytes.length &&
    hasWebpFrame(bytes, 12, bytes.length, true);
}

async function readUploadForm(request) {
  if (Number(request.headers['content-length']) > MAX_UPLOAD_BYTES) {
    request.resume();
    throw new StoreError(413, 'Product image uploads are too large.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_UPLOAD_BYTES) {
      request.resume();
      throw new StoreError(413, 'Product image uploads are too large.');
    }
    chunks.push(chunk);
  }
  try {
    return await new Response(Buffer.concat(chunks, size), {
      headers: { 'Content-Type': request.headers['content-type'] },
    }).formData();
  } catch {
    throw new StoreError(400, 'Send a valid product upload form.');
  }
}

function productMetadata(form) {
  const fields = form.getAll('product');
  const metadata = fields[0];
  if (fields.length !== 1 || typeof metadata !== 'string' || Buffer.byteLength(metadata) > MAX_METADATA_BYTES) {
    throw new StoreError(400, 'Include valid product details in the upload form.');
  }
  try {
    const product = JSON.parse(metadata);
    if (!product || typeof product !== 'object' || Array.isArray(product)) throw new Error();
    return product;
  } catch {
    throw new StoreError(400, 'Include valid product details in the upload form.');
  }
}

async function validatedImages(form) {
  const files = form.getAll('productImages');
  if (files.length > MAX_PRODUCT_IMAGES) {
    throw new StoreError(400, `Upload up to ${MAX_PRODUCT_IMAGES} product images.`);
  }
  const images = [];
  for (const file of files) {
    if (typeof file === 'string' || file.size === 0) throw new StoreError(400, 'Choose a valid image file.');
    if (file.size > MAX_IMAGE_BYTES) throw new StoreError(413, 'Each product image must be 5 MB or smaller.');
    const bytes = Buffer.from(await file.arrayBuffer());
    const extension = isPng(bytes) ? 'png' : isJpeg(bytes) ? 'jpg' : isWebp(bytes) ? 'webp' : null;
    if (!extension) throw new StoreError(400, 'Choose a valid PNG, JPEG or WebP image.');
    images.push({ bytes, filename: `${randomUUID()}.${extension}` });
  }
  return images;
}

function removeNewFiles(paths) {
  return Promise.all(paths.map((path) => unlink(path).catch(() => {})));
}

export async function saveProductUpload(request, save, readProduct = productMetadata) {
  const form = await readUploadForm(request);
  const product = readProduct(form);
  const images = await validatedImages(form);
  const directory = uploadDirectory();
  const writtenPaths = [];
  try {
    if (images.length) await mkdir(directory, { recursive: true });
    for (const { filename, bytes } of images) {
      const path = resolve(directory, filename);
      const file = await open(path, 'wx');
      writtenPaths.push(path);
      try {
        await file.writeFile(bytes);
      } finally {
        await file.close();
      }
    }
  } catch (error) {
    await removeNewFiles(writtenPaths);
    throw error;
  }

  try {
    return await save(product, images.map(({ filename }) => `/api/product-images/${filename}`));
  } catch (error) {
    // A server error may mean the database committed but lost its acknowledgement.
    if (error instanceof StoreError && error.status < 500) await removeNewFiles(writtenPaths);
    throw error;
  }
}

export async function serveProductImage(response, filename, method) {
  const match = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp)$/.exec(filename);
  if (!match) throw new StoreError(404, 'Product image was not found.');
  let file;
  try {
    file = await open(resolve(uploadDirectory(), filename), 'r');
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_IMAGE_BYTES) throw new StoreError(404, 'Product image was not found.');
    response.writeHead(200, {
      'Content-Type': imageTypes[match[1]],
      'Content-Length': info.size,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    });
    if (method === 'HEAD') {
      response.end();
      return;
    }
    const stream = file.createReadStream();
    file = null;
    await pipeline(stream, response).catch(() => {});
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') {
      throw new StoreError(404, 'Product image was not found.');
    }
    throw error;
  } finally {
    await file?.close();
  }
}
