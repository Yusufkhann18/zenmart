import { categories } from '../shared/catalog-categories.js';
import { CATALOG_CURRENCY, money } from '../shared/currency.js';
import { MAX_PRODUCT_IMAGES } from './product-images.mjs';
import { badge, csrfField, escapeHtml, listFooter, options, paginate, productStatuses, queryHref } from './admin-views.mjs';

function categoryEntries(products) {
  const labels = new Map(categories.map(({ name, short }) => [name, short]));
  for (const { category } of products) if (!labels.has(category)) labels.set(category, category);
  return [...labels].sort(([, left], [, right]) => left.localeCompare(right));
}

export function renderAdminProducts({ products, query, category, status, page }) {
  const filters = { q: query, category, status };
  const labels = new Map(categoryEntries(products));
  const search = query.toLowerCase();
  const matching = products.filter((product) => (!category || product.category === category) &&
    (!status || product.status === status) &&
    [product.name, product.brand].some((value) => value?.toLowerCase().includes(search)));
  const result = paginate(matching, page);
  return `<div class="admin-section-actions"><a class="admin-button" href="/admin/products/new">Add Product</a></div>
  <section class="admin-card admin-list" aria-label="Product catalog">
    <form class="admin-toolbar" action="/admin/products" method="get" aria-label="Product filters">
      <label>Search products<input type="search" name="q" value="${escapeHtml(query)}" placeholder="Product name or brand" maxlength="200"></label>
      <label>Category<select name="category"><option value="">All categories</option>${options(labels, category)}</select></label>
      <label>Status<select name="status"><option value="">All statuses</option>${options(Object.entries(productStatuses), status)}</select></label>
      <div class="admin-actions"><button class="admin-button admin-secondary" type="submit">Apply filters</button>${query || category || status ? '<a href="/admin/products">Clear filters</a>' : ''}</div>
    </form>
    ${result.rows.length ? `<div class="admin-table-scroll"><table class="admin-table" aria-label="Product catalog">
      <thead><tr><th scope="col">Product</th><th scope="col">Category</th><th scope="col">Price</th><th scope="col">Stock</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
      <tbody>${result.rows.map((product) => `<tr>
        <th scope="row"><div class="admin-product">
          <span class="admin-product-thumb">${product.image ? `<img src="${escapeHtml(product.image)}" alt="" loading="lazy">` : ''}</span>
          <span>${escapeHtml(product.name)}${product.brand ? `<small>${escapeHtml(product.brand)}</small>` : ''}</span>
        </div></th>
        <td>${escapeHtml(labels.get(product.category))}</td><td>${money(product.price, product.currency)}</td>
        <td>${escapeHtml(product.stock)}</td><td>${badge(product.status, productStatuses)}</td>
        <td><a href="${queryHref(`/admin/products/${encodeURIComponent(product.id)}/edit`, { ...filters, page: result.current })}" aria-label="Edit ${escapeHtml(product.name)}">Edit</a></td>
      </tr>`).join('')}</tbody>
    </table></div>` : `<p class="admin-empty">${products.length ? 'No products match your filters.' : 'No products yet.'}</p>`}
    ${listFooter(result, matching.length, products.length, 'products', '/admin/products', filters)}
  </section>`;
}

function field(label, name, value, attributes = '') {
  return `<label>${label}<input name="${name}" value="${escapeHtml(value)}" ${attributes}></label>`;
}

function galleryFields(persisted, fields) {
  const remaining = (fields.images ?? []).filter((image) => image !== fields.image);
  const savedImages = new Set([persisted?.image, ...(persisted?.images ?? [])]);
  return Array.from({ length: MAX_PRODUCT_IMAGES - 1 }, (_, index) => {
    const value = remaining[index] ?? '';
    return `<div class="admin-gallery-field">
      ${savedImages.has(value) && value ? `<img src="${escapeHtml(value)}" alt="" loading="lazy">` : ''}
      ${field(`Gallery image ${index + 1} URL`, 'images', value, 'maxlength="2048"')}
    </div>`;
  }).join('');
}

export function renderAdminProductEditor({ product, draft, products, csrf, filters, stockConflict }) {
  const values = draft ?? product ?? {};
  const section = product ? `/admin/products/${encodeURIComponent(product.id)}` : '/admin/products';
  const optionList = categoryEntries(products);
  const expectedStock = draft ? draft.expectedStock : product?.stock;
  return `<p class="admin-back"><a href="${queryHref('/admin/products', filters)}">Back to Products</a></p>
  ${stockConflict ? `<p><a href="${queryHref(`${section}/edit`, filters)}">Reload current product details</a></p>` : ''}
  <form class="admin-card admin-editor admin-form" action="${queryHref(section, filters)}" method="post" enctype="multipart/form-data">
    ${csrfField(csrf)}
    ${product ? `<input type="hidden" name="expectedStock" value="${escapeHtml(expectedStock)}">` : ''}
    <div class="admin-fields">
      ${field('Product name', 'name', values.name, 'maxlength="160" required')}
      ${field('Brand', 'brand', values.brand, 'maxlength="80"')}
      ${field('Category', 'category', values.category, 'list="admin-category-list" maxlength="80" required')}
      <datalist id="admin-category-list">${options(optionList)}</datalist>
      <label>Status<select name="status">${options(Object.entries(productStatuses), values.status ?? 'ACTIVE')}</select></label>
      ${field(`Price (${CATALOG_CURRENCY})`, 'price', values.price, 'type="number" min="0" step="1" required')}
      ${field(`Original price (${CATALOG_CURRENCY})`, 'originalPrice', values.originalPrice, 'type="number" min="0" step="1"')}
      ${field('Stock', 'stock', values.stock ?? 0, 'type="number" min="0" step="1" required')}
    </div>
    <fieldset class="admin-gallery">
      <legend>Product images</legend>
      <p class="admin-hint" id="admin-gallery-help">PNG, JPEG, or WebP. Up to 5 images, 5 MB each. The first new upload becomes the cover. Clear a URL to remove that image.</p>
      <label>Upload images<input type="file" name="productImages" multiple accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" data-limit="${MAX_PRODUCT_IMAGES}" aria-describedby="admin-gallery-help"></label>
      <p class="admin-upload-message" role="status" hidden></p>
      <ul class="admin-upload-previews" aria-label="Selected product images" hidden></ul>
      <div class="admin-fields admin-gallery-fields">
        <div class="admin-gallery-field">
          ${values.image && product?.image === values.image ? `<img src="${escapeHtml(values.image)}" alt="" loading="lazy">` : ''}
          ${field('Cover image URL', 'image', values.image, 'maxlength="2048" placeholder="https://… or /design/…"')}
        </div>
        ${galleryFields(product, values)}
      </div>
    </fieldset>
    <label>Description<textarea name="description" rows="4" maxlength="1200">${escapeHtml(values.description)}</textarea></label>
    <label class="admin-checkbox"><input name="featured" type="checkbox"${values.featured ? ' checked' : ''}>Featured product</label>
    <div class="admin-actions"><button class="admin-button" type="submit">Save Product</button><a class="admin-button admin-secondary" href="${queryHref('/admin/products', filters)}">Cancel</a></div>
  </form>`;
}
