// Smallest files that pass the server's own signature checks.
export const webp = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
export const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

// A multipart body like the one the administration page sends: a JSON `product` field plus image files.
export function uploadForm(product, files = []) {
  const form = new FormData();
  form.set('product', JSON.stringify(product));
  for (const { bytes, type, name } of files) form.append('productImages', new Blob([bytes], { type }), name);
  return form;
}
