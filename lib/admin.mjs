import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { requireSameOrigin, sessionCookie, sessionToken } from './api.mjs';
import {
  SESSION_AGE, StoreError, getOrder, getSession, listAdminInquiries, listAdminUsers, listOrders, listProducts,
  login, logout, saveProduct, updateAdminUserStatus, updateOrder,
} from './store.mjs';
import { logError } from './log.mjs';
import { saveProductUpload } from './product-images.mjs';
import { consume, normalizedEmail } from './rate-limit.mjs';
import { renderAdminProductEditor, renderAdminProducts } from './admin-products.mjs';
import { renderAdminContact, renderAdminLogin, renderAdminOrders, renderAdminPage, renderAdminUsers } from './admin-views.mjs';

const nonceCookie = 'zenmart_admin_form';
const maxFormBytes = 64 * 1024;
const securityHeaders = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' https: blob:; font-src 'self'; style-src 'self'; script-src 'self'",
  'Referrer-Policy': 'same-origin',
};

function adminFormToken(request, response, token) {
  const entry = request.headers.cookie?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${nonceCookie}=`));
  let nonce = entry?.slice(nonceCookie.length + 1);
  if (!nonce || !/^[0-9a-f]{64}$/.test(nonce)) {
    nonce = randomBytes(32).toString('hex');
    const secure = request.socket.encrypted || process.env.ZENMART_SECURE_COOKIES === '1';
    response.setHeader('Set-Cookie', `${nonceCookie}=${nonce}; Path=/admin; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`);
  }
  return createHmac('sha256', nonce).update(token ?? 'admin-login').digest('hex');
}

function verifyForm(form, expected) {
  const entries = form.getAll('_csrf');
  const submitted = entries[0];
  if (entries.length !== 1 || typeof submitted !== 'string' || !/^[0-9a-f]{64}$/.test(submitted) ||
      !timingSafeEqual(Buffer.from(submitted), Buffer.from(expected))) {
    throw new StoreError(403, 'This form has expired. Reload the page and try again.');
  }
}

function contentType(request) {
  return request.headers['content-type']?.split(';')[0].trim().toLowerCase();
}

async function formBody(request, csrf) {
  if (contentType(request) !== 'application/x-www-form-urlencoded') {
    request.resume();
    throw new StoreError(415, 'Submit this form from the administration page.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxFormBytes) {
      request.resume();
      throw new StoreError(413, 'The form is too large.');
    }
    chunks.push(chunk);
  }
  const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
  verifyForm(form, csrf);
  return form;
}

function inputValue(form, key) {
  const value = form.get(key);
  if (value == null) return '';
  if (typeof value !== 'string') throw new StoreError(400, 'Enter valid product details.');
  return value;
}

function productInput(form, csrf) {
  verifyForm(form, csrf);
  const files = form.getAll('productImages');
  const selected = files.filter((file) => file !== '' && !(typeof file !== 'string' && !file.name && !file.size));
  if (selected.length !== files.length) {
    form.delete('productImages');
    for (const file of selected) form.append('productImages', file);
  }
  const images = form.getAll('images');
  if (!images.every((image) => typeof image === 'string')) throw new StoreError(400, 'Enter valid gallery URLs.');
  const price = inputValue(form, 'price').trim();
  const listPrice = inputValue(form, 'originalPrice').trim();
  const stock = inputValue(form, 'stock').trim();
  const expectedStock = inputValue(form, 'expectedStock').trim();
  return {
    name: inputValue(form, 'name'),
    brand: inputValue(form, 'brand'),
    category: inputValue(form, 'category'),
    description: inputValue(form, 'description'),
    status: inputValue(form, 'status'),
    price: price ? Number(price) : undefined,
    originalPrice: listPrice ? Number(listPrice) : null,
    stock: stock ? Number(stock) : undefined,
    expectedStock: /^\d+$/.test(expectedStock) ? Number(expectedStock) : undefined,
    featured: form.has('featured'),
    image: inputValue(form, 'image'),
    images: images.map((image) => image.trim()).filter(Boolean),
  };
}

function filters(parameters) {
  const page = Number(parameters.get('page'));
  return {
    q: (parameters.get('q') ?? '').trim().slice(0, 200),
    category: (parameters.get('category') ?? '').slice(0, 100),
    status: (parameters.get('status') ?? '').slice(0, 12),
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

function location(path, parameters = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(parameters)) {
    if (value && !(key === 'page' && value === 1)) query.set(key, value);
  }
  return query.size ? `${path}?${query}` : path;
}

function redirect(response, path, cookie) {
  response.writeHead(303, { ...securityHeaders, Location: path, ...(cookie ? { 'Set-Cookie': cookie } : {}) });
  response.end();
}

export async function handleAdmin(request, response, url) {
  const isRead = request.method === 'GET' || request.method === 'HEAD';
  const token = sessionToken(request);
  const csrf = adminFormToken(request, response, token);
  let member;
  function page(status, title, content, details = {}) {
    const document = renderAdminPage({ title, member, csrf, content, ...details });
    response.writeHead(status, {
      ...securityHeaders,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(document),
    });
    response.end(request.method === 'HEAD' ? undefined : document);
  }

  try {
    if (!isRead && request.method !== 'POST') {
      request.resume();
      response.setHeader('Allow', 'GET, HEAD, POST');
      return page(405, 'Method not allowed', '<p><a href="/admin">Go to Administration</a></p>');
    }
    if (!isRead) requireSameOrigin(request);
    const parts = url.pathname.replace(/\/$/, '').split('/').slice(2).map(decodeURIComponent);
    const [section, id, action] = parts;
    const currentMember = await getSession(token);
    member = currentMember?.role === 'ADMIN' ? currentMember : null;

    if (section === 'login' && parts.length === 1) {
      if (isRead) return member ? redirect(response, '/admin') : page(200, 'Admin sign-in', renderAdminLogin({ csrf }));
      const form = await formBody(request, csrf);
      const email = form.get('email');
      try {
        const attempt = consume(request, ['login', normalizedEmail(email)], ['loginClient']);
        const session = await login({ email, password: form.get('password') }, token, true);
        attempt.refund();
        return redirect(response, '/admin', sessionCookie(request, session.token, SESSION_AGE));
      } catch (error) {
        if (!(error instanceof StoreError) || error.status >= 500) throw error;
        if (error.retryAfter) response.setHeader('Retry-After', String(error.retryAfter));
        return page(error.status, 'Admin sign-in', renderAdminLogin({ email, csrf }), { error: error.message });
      }
    }

    if (!member) {
      if (!isRead) request.resume();
      if (!currentMember) return redirect(response, '/admin/login');
      return page(403, 'Administrator access required', '<div class="admin-card"><p><a href="/admin/login">Sign in as an administrator</a></p></div>');
    }

    if (section === 'logout' && parts.length === 1 && !isRead) {
      await formBody(request, csrf);
      await logout(token);
      return redirect(response, '/admin/login', sessionCookie(request, '', 0));
    }

    const currentFilters = filters(url.searchParams);
    const saved = url.searchParams.get('saved');
    if (!parts.length || section === 'products') {
      const options = { section: 'products' };
      if (isRead && parts.length <= 1) {
        const products = await listProducts({ sort: 'newest' }, true, token);
        const content = renderAdminProducts({ products, ...currentFilters, query: currentFilters.q });
        return page(200, 'Product Catalog', content, { ...options,
          notice: saved === 'new' ? 'Product added.' : saved === 'edit' ? 'Product saved.' : undefined });
      }

      const isNew = isRead ? id === 'new' && parts.length === 2 : parts.length === 1 && section === 'products';
      const isEdit = isRead ? action === 'edit' && parts.length === 3 : Boolean(id) && parts.length === 2;
      if (isNew || isEdit) {
        const products = await listProducts({ sort: 'newest' }, true, token);
        const product = isEdit ? products.find((entry) => entry.id === id) : undefined;
        if (isEdit && !product) throw new StoreError(404, 'This product was not found.');
        const title = isEdit ? 'Edit product' : 'Add product';
        const editor = { product, products, csrf, filters: currentFilters };
        if (isRead) return page(200, title, renderAdminProductEditor(editor), { ...options, productEditor: true });
        if (contentType(request) !== 'multipart/form-data') {
          request.resume();
          throw new StoreError(415, 'Submit a valid product upload form.');
        }
        let draft;
        try {
          await saveProductUpload(request,
            ({ fields, expectedStock }, images) => saveProduct(token, fields, product?.id, images, { expectedStock }),
            (form) => {
              draft = productInput(form, csrf);
              const { expectedStock, ...fields } = draft;
              if (!isEdit) return { fields };
              if (!Number.isSafeInteger(expectedStock)) {
                throw new StoreError(409, 'This product form is out of date. Reload the current product details and try again.');
              }
              if (fields.stock !== expectedStock) return { fields, expectedStock };
              delete fields.stock;
              return { fields };
            });
        } catch (error) {
          if (!(error instanceof StoreError) || error.status === 401 || error.status === 403 || error.status >= 500) throw error;
          return page(error.status, title, renderAdminProductEditor({ ...editor, draft, stockConflict: isEdit && error.status === 409 }),
            { ...options, error: error.message, productEditor: true });
        }
        return redirect(response, location('/admin/products', { ...(isEdit ? currentFilters : {}), saved: isEdit ? 'edit' : 'new' }));
      }
    }

    if (section === 'users') {
      if (isRead && (parts.length === 1 || (parts.length === 3 && action === 'edit' && id))) {
        const users = await listAdminUsers(token);
        const editing = id ? users.find((entry) => entry.id === id) : undefined;
        if (id && !editing) throw new StoreError(404, 'This user was not found.');
        const content = renderAdminUsers({ users, editing, csrf, ...currentFilters, query: currentFilters.q });
        return page(200, 'Users', content, { section, notice: saved === '1' ? 'User status saved.' : undefined });
      }
      if (!isRead && parts.length === 3 && action === 'status' && id) {
        const form = await formBody(request, csrf);
        await updateAdminUserStatus(token, id, form.get('status'));
        return redirect(response, location('/admin/users', { ...currentFilters, saved: '1' }));
      }
    }

    if (section === 'orders') {
      if (isRead && parts.length <= 2) {
        const detail = id ? await getOrder(token, id, true) : undefined;
        const orders = detail ? [] : await listOrders(token, null, true);
        const title = detail ? 'Order #' + detail.id.slice(-8).toUpperCase() : 'Orders';
        return page(200, title, renderAdminOrders({ orders, detail, csrf }),
          { section, notice: saved === '1' ? 'Order status saved.' : undefined });
      }
      if (!isRead && parts.length === 3 && action === 'status' && id) {
        const form = await formBody(request, csrf);
        await updateOrder(token, id, form.get('status'), true);
        const path = url.searchParams.get('detail') === '1' ? `/admin/orders/${encodeURIComponent(id)}` : '/admin/orders';
        return redirect(response, location(path, { saved: '1' }));
      }
    }

    if (section === 'contact' && parts.length === 1 && isRead) {
      const inquiries = await listAdminInquiries(token);
      return page(200, 'Contact messages', renderAdminContact(inquiries, currentFilters.page), { section });
    }

    throw new StoreError(404, 'This administration page was not found.');
  } catch (error) {
    request.resume();
    if (error instanceof StoreError && error.status === 401 && member) return redirect(response, '/admin/login');
    const status = error instanceof StoreError ? error.status : error instanceof URIError ? 400 : 500;
    const message = error instanceof StoreError ? error.message : status === 400 ? 'This request path is invalid.' : 'The request could not be completed.';
    if (!(error instanceof StoreError) && status === 500) {
      logError('admin-request-failed', error, { method: request.method, path: url.pathname });
    }
    return page(status, 'Administration', '<p><a href="/admin">Go to Administration</a></p>', { error: message });
  }
}
