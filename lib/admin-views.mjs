import { money } from '../shared/currency.js';

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const dateFormatter = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
const sections = { products: 'Products', orders: 'Orders', users: 'Users', contact: 'Contact' };
const orderStatuses = { PAUSE: 'Pending', PROCESS: 'Processing', FINISH: 'Completed', DELETE: 'Cancelled' };
export const userStatuses = { ACTIVE: 'Active', BLOCK: 'Blocked', DELETE: 'Deleted' };
export const productStatuses = { ACTIVE: 'Active', PAUSED: 'Paused', DELETED: 'Deleted' };
const entriesPerPage = 12;

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => escapes[character]);
}

export function csrfField(csrf) {
  return `<input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">`;
}

export function queryHref(path, parameters) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(parameters)) {
    if (value && !(key === 'page' && value === 1)) query.set(key, value);
  }
  return escapeHtml(query.size ? `${path}?${query}` : path);
}

export function options(values, selected) {
  return Array.from(values, ([value, label]) =>
    `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`,
  ).join('');
}

export function badge(status, labels) {
  const label = Object.hasOwn(labels, status) ? labels[status] : status;
  return `<span class="admin-status" data-status="${escapeHtml(status)}">${escapeHtml(label)}</span>`;
}

export function paginate(records, page) {
  const pages = Math.max(1, Math.ceil(records.length / entriesPerPage));
  const current = Math.min(page, pages);
  const start = (current - 1) * entriesPerPage;
  return { rows: records.slice(start, start + entriesPerPage), current, pages, start, end: Math.min(start + entriesPerPage, records.length) };
}

export function listFooter(result, count, total, noun, path, filters) {
  const summary = count ? `Showing ${result.start + 1}–${result.end} of ${count} ${noun}` : `Showing 0 ${noun}`;
  return `<div class="admin-list-footer">
    <p>${summary}${count !== total ? ` · ${total} total` : ''}</p>
    ${result.pages > 1 ? `<nav class="admin-pagination" aria-label="${escapeHtml(noun)} pages">
      ${result.current > 1 ? `<a class="admin-button admin-secondary" href="${queryHref(path, { ...filters, page: result.current - 1 })}">Previous</a>` : ''}
      <span>${result.current} / ${result.pages}</span>
      ${result.current < result.pages ? `<a class="admin-button admin-secondary" href="${queryHref(path, { ...filters, page: result.current + 1 })}">Next</a>` : ''}
    </nav>` : ''}
  </div>`;
}

export function renderAdminPage({ title, section, member, csrf, content, notice, error, productEditor = false }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} | Zenmart Administration</title>
  <link rel="stylesheet" href="/admin.css">
  ${productEditor ? '<script src="/admin-product-images.js" defer></script>' : ''}
</head>
<body>
  <a class="admin-skip" href="#main-content">Skip to content</a>
  <header class="admin-header"><div class="admin-shell admin-header-inner">
    <a class="admin-brand" href="/admin">Zenmart<span>Administration</span></a>
    <div class="admin-header-actions">
      <a href="/shop">View Shop</a>
      ${member ? `<span class="admin-identity">${escapeHtml(member.name)}</span><form action="/admin/logout" method="post">${csrfField(csrf)}<button class="admin-logout" type="submit">Sign out</button></form>` : ''}
    </div>
  </div></header>
  <main class="admin-shell ${member ? 'admin-main' : 'admin-main admin-guest'}" id="main-content" tabindex="-1">
    ${member ? `<nav class="admin-nav" aria-label="Administration">${Object.entries(sections).map(([key, label]) => `<a href="/admin/${key}"${key === section ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>` : ''}
    <h1>${escapeHtml(title)}</h1>
    ${notice ? `<p class="admin-notice" role="status">${escapeHtml(notice)}</p>` : ''}
    ${error ? `<p class="admin-notice admin-error" role="alert">${escapeHtml(error)}</p>` : ''}
    ${content}
  </main>
</body>
</html>`;
}

export function renderAdminLogin({ email, csrf }) {
  return `<form class="admin-card admin-form" action="/admin/login" method="post">
    ${csrfField(csrf)}
    <label>Email address<input name="email" type="email" value="${escapeHtml(email)}" autocomplete="username" maxlength="254" required></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" maxlength="256" required></label>
    <button class="admin-button" type="submit">Sign In</button>
  </form>`;
}

function displayDate(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? escapeHtml(dateFormatter.format(date)) : '—';
}

export function renderAdminUsers({ users, query, status, page, editing, csrf }) {
  const filters = { q: query, status };
  const term = query.toLowerCase();
  const matching = users.filter((user) => (!status || user.status === status) &&
    [user.name, user.email].some((value) => value?.toLowerCase().includes(term)));
  const result = paginate(matching, page);
  const statusOptions = Object.entries(userStatuses);
  return `${editing ? `<section class="admin-card admin-editor" aria-labelledby="user-status-title">
    <h2 id="user-status-title">Edit user status</h2>
    <p><strong>${escapeHtml(editing.name)}</strong><br>${escapeHtml(editing.email)}</p>
    <form class="admin-form" method="post" action="${queryHref(`/admin/users/${encodeURIComponent(editing.id)}/status`, { ...filters, page })}">
      ${csrfField(csrf)}
      <label>Account status<select name="status" required aria-describedby="status-help">${options(statusOptions, editing.status)}</select></label>
      <p class="admin-hint" id="status-help">Blocked and deleted users cannot sign in. Set the status to Active to restore access.</p>
      <div class="admin-actions"><button class="admin-button" type="submit">Save Status</button><a class="admin-button admin-secondary" href="${queryHref('/admin/users', { ...filters, page })}">Cancel</a></div>
    </form>
  </section>` : ''}
  <section class="admin-card admin-list" aria-label="User management">
    <form class="admin-toolbar" method="get" action="/admin/users" aria-label="User filters">
      <label>Search users<input type="search" name="q" value="${escapeHtml(query)}" placeholder="Name or email" maxlength="200"></label>
      <label>Status<select name="status"><option value="">All statuses</option>${options(statusOptions, status)}</select></label>
      <div class="admin-actions"><button class="admin-button admin-secondary" type="submit">Apply filters</button>${query || status ? '<a href="/admin/users">Clear filters</a>' : ''}</div>
    </form>
    ${result.rows.length ? `<div class="admin-table-scroll"><table class="admin-table" aria-label="Users">
      <thead><tr><th scope="col">User</th><th scope="col">Joined</th><th scope="col">Points</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
      <tbody>${result.rows.map((user) => `<tr>
        <th scope="row">${escapeHtml(user.name)}<small>${escapeHtml(user.email)}</small></th>
        <td>${displayDate(user.createdAt)}</td><td>${escapeHtml(user.points)}</td><td>${badge(user.status, userStatuses)}</td>
        <td><a href="${queryHref(`/admin/users/${encodeURIComponent(user.id)}/edit`, { ...filters, page: result.current })}" aria-label="Edit status for ${escapeHtml(user.name)}">Edit status</a></td>
      </tr>`).join('')}</tbody>
    </table></div>` : `<p class="admin-empty">${users.length ? 'No users match your filters.' : 'No users yet.'}</p>`}
    ${listFooter(result, matching.length, users.length, 'users', '/admin/users', filters)}
  </section>`;
}

function orderNumber(order) {
  return '#' + order.id.slice(-8).toUpperCase();
}

function orderActions(order, csrf, detail = false) {
  const actions = order.status === 'PAUSE' ? [['PROCESS', 'Confirm order'], ['DELETE', 'Cancel order']]
    : order.status === 'PROCESS' ? [['FINISH', 'Complete order']] : [];
  if (!actions.length) return '—';
  return `<div class="admin-actions">${actions.map(([status, label]) => `<form action="/admin/orders/${encodeURIComponent(order.id)}/status${detail ? '?detail=1' : ''}" method="post">
    ${csrfField(csrf)}<input type="hidden" name="status" value="${status}">
    <button class="admin-button admin-secondary" type="submit">${label}</button>
  </form>`).join('')}</div>`;
}

function renderOrderDetail(order, csrf) {
  const shipping = order.shipping;
  const currency = order.currency ?? 'USD';
  return `<p class="admin-back"><a href="/admin/orders">Back to Orders</a></p>
  <section class="admin-card admin-editor">
    <div class="admin-detail-heading">${badge(order.status, orderStatuses)}${orderActions(order, csrf, true)}</div>
    <div class="admin-order-detail">
      <div>
        <h2>Products</h2>
        <div class="admin-table-scroll"><table class="admin-table">
          <thead><tr><th scope="col">Product</th><th scope="col">Qty</th><th scope="col">Unit price</th><th scope="col">Total</th></tr></thead>
          <tbody>${order.items.map((item) => `<tr><th scope="row">${escapeHtml(item.name)}</th><td>${escapeHtml(item.quantity)}</td><td>${money(item.price, currency)}</td><td>${money(item.total, currency)}</td></tr>`).join('')}</tbody>
        </table></div>
        <dl class="admin-totals">
          <div><dt>Subtotal</dt><dd>${money(order.subtotal, currency)}</dd></div>
          <div><dt>Shipping</dt><dd>${order.delivery ? money(order.delivery, currency) : 'Free'}</dd></div>
          <div><dt>Total</dt><dd><strong>${money(order.total, currency)}</strong></dd></div>
          <div><dt>Payment</dt><dd>Cash on delivery</dd></div>
        </dl>
      </div>
      <div>
        <h2>Shipping details</h2>
        <address><strong>${escapeHtml(shipping.name)}</strong><br>${escapeHtml(shipping.address)}<br>${escapeHtml(shipping.city)}, ${escapeHtml(shipping.postalCode)}${shipping.country ? `<br>${escapeHtml(shipping.country)}` : ''}</address>
        <dl class="admin-order-contact">
          <div><dt>Email</dt><dd>${escapeHtml(shipping.email)}</dd></div>
          ${shipping.phone ? `<div><dt>Phone</dt><dd>${escapeHtml(shipping.phone)}</dd></div>` : ''}
          ${shipping.notes ? `<div><dt>Order notes</dt><dd>${escapeHtml(shipping.notes)}</dd></div>` : ''}
        </dl>
      </div>
    </div>
  </section>`;
}

export function renderAdminOrders({ orders, detail, csrf }) {
  if (detail) return renderOrderDetail(detail, csrf);
  if (!orders.length) return '<p class="admin-card admin-empty">No orders yet.</p>';
  return `<section class="admin-card admin-list"><div class="admin-table-scroll"><table class="admin-table" aria-label="Orders">
    <thead><tr><th scope="col">Order</th><th scope="col">Customer</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col">Total</th><th scope="col">Actions</th></tr></thead>
    <tbody>${orders.map((order) => `<tr>
      <th scope="row">${escapeHtml(orderNumber(order))}<small><a href="/admin/orders/${encodeURIComponent(order.id)}" aria-label="View details for order ${escapeHtml(orderNumber(order))}">View details</a></small></th>
      <td>${escapeHtml(order.member?.name ?? order.shipping.name)}</td>
      <td>${displayDate(order.createdAt)}</td>
      <td>${badge(order.status, orderStatuses)}</td>
      <td>${money(order.total, order.currency ?? 'USD')}</td><td>${orderActions(order, csrf)}</td>
    </tr>`).join('')}</tbody>
  </table></div></section>`;
}

export function renderAdminContact(inquiries, page) {
  const result = paginate(inquiries, page);
  if (!result.rows.length) return '<p class="admin-card admin-empty">No contact messages yet.</p>';
  return `<section class="admin-card admin-list" aria-label="Received messages">
    ${result.rows.map((inquiry) => `<article class="admin-contact-entry">
      <h2>${escapeHtml(inquiry.subject)}</h2>
      <p class="admin-contact-sender"><strong>${escapeHtml(inquiry.name)}</strong> &lt;${escapeHtml(inquiry.email)}&gt; · ${displayDate(inquiry.createdAt)}</p>
      <p class="admin-contact-message">${escapeHtml(inquiry.message)}</p>
    </article>`).join('')}
    ${listFooter(result, inquiries.length, inquiries.length, 'messages', '/admin/contact', {})}
  </section>`;
}
