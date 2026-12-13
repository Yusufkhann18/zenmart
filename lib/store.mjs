import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { CATALOG_CURRENCY, shippingFor, usdCentsToWon } from '../shared/currency.js';
import { initialProducts } from './data.mjs';
import { checkStore, closeStore, initializeStore, readDatabase, StoreError, updateDatabase } from './persistence.mjs';
import { MAX_PRODUCT_IMAGES } from './product-images.mjs';

export { checkStore, closeStore, initializeStore, StoreError };

export async function hasAdministrator() {
  return (await readDatabase()).members.some((member) => member.role === 'ADMIN');
}

const demoProductIds = new Set(initialProducts.map(({ id }) => id));

// How many demo products a customer could buy right now. A real shop should have none.
export async function countSellableDemoProducts() {
  return (await readDatabase()).products.filter(({ id, status }) => status === 'ACTIVE' && demoProductIds.has(id)).length;
}

export const SESSION_AGE = 7 * 24 * 60 * 60;
const ORDER_TRANSITIONS = {
  PAUSE: ['PROCESS', 'DELETE'],
  PROCESS: ['FINISH'],
  FINISH: [],
  DELETE: [],
};
const PRODUCT_STATUSES = ['ACTIVE', 'PAUSED', 'DELETED'];
const MEMBER_STATUSES = ['ACTIVE', 'BLOCK', 'DELETE'];
const MAX_PRICE_WON = usdCentsToWon(100_000_000);
const deriveKey = promisify(scrypt);
const dummySalt = 'c1c16bc86135825d02622d57cff8b184';
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function field(value, label, max, required = true) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) {
    throw new StoreError(400, `Enter a valid ${label.toLowerCase()}.`);
  }
  return value.trim();
}

function emailAddress(value) {
  const email = field(value, 'email address', 254).toLowerCase();
  if (!emailPattern.test(email)) throw new StoreError(400, 'Enter a valid email address.');
  return email;
}

function passwordValue(value, signingUp) {
  if (typeof value !== 'string' || value.length < (signingUp ? 8 : 1) || value.length > 256) {
    const message = signingUp ? 'Use a password with at least 8 characters.' : 'Enter your password.';
    throw new StoreError(400, message);
  }
  return value;
}

async function passwordRecord(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = (await deriveKey(password, salt, 64)).toString('hex');
  return { salt, hash };
}

async function passwordMatches(password, record) {
  const key = await deriveKey(password, record?.salt ?? dummySalt, 64);
  return Boolean(record && timingSafeEqual(key, Buffer.from(record.hash, 'hex')));
}

function configuredAdmin() {
  const email = process.env.ZENMART_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ZENMART_ADMIN_PASSWORD;
  if (email && emailPattern.test(email) && password?.length >= 8 && password.length <= 256) {
    return { email, password };
  }
  return null;
}

function publicMember(member) {
  if (!member) return null;
  const { id, name, email, role, points } = member;
  return { id, name, email, role, points };
}

function memberStatus(member) {
  return member.status ?? 'ACTIVE';
}

function publicAdminUser(member) {
  return { ...publicMember(member), status: memberStatus(member), createdAt: member.createdAt };
}

function memberRecord(name, email, password, role = 'USER') {
  return { id: randomUUID(), name, email, password, role, status: 'ACTIVE', points: 0, createdAt: new Date().toISOString() };
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function startSession(database, member) {
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  database.sessions = database.sessions.filter(({ expiresAt }) => expiresAt > now);
  database.sessions.push({ token: tokenHash(token), memberId: member.id, expiresAt: now + SESSION_AGE * 1000 });
  return { member: publicMember(member), token };
}

function activeMember(database, token) {
  if (!token) return null;
  const hash = tokenHash(token);
  const session = database.sessions.find((entry) => entry.token === hash && entry.expiresAt > Date.now());
  return session && database.members.find((entry) => entry.id === session.memberId && memberStatus(entry) === 'ACTIVE');
}

function requireMember(database, token, admin = false) {
  const member = activeMember(database, token);
  if (!member) throw new StoreError(401, 'Sign in to continue.');
  if (admin && member.role !== 'ADMIN') throw new StoreError(403, 'Administrator access is required.');
  return member;
}

export async function signup(input, currentToken) {
  const name = field(input?.name, 'name', 100);
  const email = emailAddress(input?.email);
  const password = await passwordRecord(passwordValue(input?.password, true));
  return updateDatabase((database) => {
    if (database.members.some((member) => member.email === email) || configuredAdmin()?.email === email) {
      throw new StoreError(409, 'An account for this email address already exists.');
    }
    const member = memberRecord(name, email, password);
    database.members.push(member);
    replaceSession(database, currentToken);
    return startSession(database, member);
  });
}

export async function login(input, currentToken, adminOnly = false) {
  const email = emailAddress(input?.email);
  const password = passwordValue(input?.password, false);
  const snapshot = await readDatabase();
  const existing = snapshot.members.find((member) => member.email === email);
  const admin = configuredAdmin();
  let bootstrapPassword;
  if (!existing && admin?.email === email) {
    const received = tokenHash(password);
    const configured = tokenHash(admin.password);
    if (timingSafeEqual(Buffer.from(received, 'hex'), Buffer.from(configured, 'hex'))) {
      bootstrapPassword = await passwordRecord(password);
    }
  }
  if (!bootstrapPassword && !(await passwordMatches(password, existing?.password))) {
    throw new StoreError(401, 'Email or password is incorrect.');
  }
  return updateDatabase(async (database) => {
    let member = database.members.find((entry) => entry.email === email);
    if (!member && bootstrapPassword) {
      member = memberRecord('Store Admin', email, bootstrapPassword, 'ADMIN');
      database.members.push(member);
    } else if (member && (member.password?.hash !== existing?.password?.hash ||
        member.password?.salt !== existing?.password?.salt) && !(await passwordMatches(password, member.password))) {
      throw new StoreError(401, 'Email or password is incorrect.');
    }
    if (!member || (bootstrapPassword && member.role !== 'ADMIN')) {
      throw new StoreError(401, 'Email or password is incorrect.');
    }
    if (adminOnly && member.role !== 'ADMIN') throw new StoreError(403, 'Administrator access is required.');
    const status = memberStatus(member);
    if (status === 'BLOCK') throw new StoreError(403, 'This account is blocked.');
    if (status !== 'ACTIVE') throw new StoreError(401, 'Email or password is incorrect.');
    replaceSession(database, currentToken);
    return startSession(database, member);
  });
}

function replaceSession(database, token) {
  if (!token) return;
  const hash = tokenHash(token);
  database.sessions = database.sessions.filter((session) => session.token !== hash);
}

export const ADMIN_PASSWORD_MIN_LENGTH = 12;

// For "npm run admin:password": sets a new password for an existing administrator and signs that account out everywhere.
export async function setAdministratorPassword(emailInput, password) {
  const email = emailAddress(emailInput);
  if (typeof password !== 'string' || password.length < ADMIN_PASSWORD_MIN_LENGTH || password.length > 256) {
    throw new StoreError(400, `Use a password with ${ADMIN_PASSWORD_MIN_LENGTH} to 256 characters.`);
  }
  const record = await passwordRecord(password);
  return updateDatabase((database) => {
    const member = database.members.find((entry) => entry.email === email && entry.role === 'ADMIN');
    if (!member) {
      throw new StoreError(404, 'There is no administrator with this email address. '
        + 'The administrator is created the first time they sign in with ZENMART_ADMIN_EMAIL and ZENMART_ADMIN_PASSWORD.');
    }
    member.password = record;
    database.sessions = database.sessions.filter(({ memberId }) => memberId !== member.id);
    return { id: member.id, email: member.email };
  });
}

export async function logout(token) {
  if (!token) return;
  await updateDatabase((database) => replaceSession(database, token));
}

export async function getSession(token) {
  if (!token) return null;
  return publicMember(activeMember(await readDatabase(), token));
}

export function updateMember(token, input) {
  return updateDatabase((database) => {
    const member = requireMember(database, token);
    if (input?.name !== undefined) member.name = field(input.name, 'name', 100);
    if (input?.email !== undefined) {
      const email = emailAddress(input.email);
      const taken = database.members.some((entry) => entry.id !== member.id && entry.email === email);
      const reserved = member.email !== email && configuredAdmin()?.email === email;
      if (taken || reserved) throw new StoreError(409, 'An account for this email address already exists.');
      member.email = email;
    }
    return publicMember(member);
  });
}

export async function listAdminUsers(token) {
  const database = await readDatabase();
  requireMember(database, token, true);
  return database.members.filter((member) => member.role === 'USER').map(publicAdminUser);
}

export function updateAdminUserStatus(token, id, status) {
  return updateDatabase((database) => {
    requireMember(database, token, true);
    if (!MEMBER_STATUSES.includes(status)) throw new StoreError(400, 'Choose a valid user status.');
    const member = database.members.find((entry) => entry.id === id && entry.role === 'USER');
    if (!member) throw new StoreError(404, 'This user was not found.');
    if (status !== 'ACTIVE' || memberStatus(member) !== 'ACTIVE') {
      database.sessions = database.sessions.filter((session) => session.memberId !== member.id);
    }
    member.status = status;
    return publicAdminUser(member);
  });
}

function publicProduct({ priceWon, originalPriceWon, ...product }) {
  return { ...product, price: priceWon, originalPrice: originalPriceWon ?? null, currency: CATALOG_CURRENCY };
}

function productMatch(product, query) {
  return [product.name, product.brand, product.category, product.description]
    .some((value) => value.toLowerCase().includes(query));
}

const productComparators = {
  featured: (left, right) => Number(right.featured) - Number(left.featured),
  popular: (left, right) => right.reviews - left.reviews,
  rating: (left, right) => right.rating - left.rating,
  newest: (left, right) => right.createdAt.localeCompare(left.createdAt),
  'price-asc': (left, right) => left.priceWon - right.priceWon,
  'price-desc': (left, right) => right.priceWon - left.priceWon,
};

export async function listProducts({ q = '', category, sort } = {}, admin = false, token) {
  const database = await readDatabase();
  if (admin) requireMember(database, token, true);
  const query = q.trim().toLowerCase();
  const products = database.products.filter((product) => {
    const visible = admin || product.status === 'ACTIVE';
    const inCategory = !category || category === 'all' || product.category.toLowerCase() === category.toLowerCase();
    return visible && inCategory && (!query || productMatch(product, query));
  });
  if (Object.hasOwn(productComparators, sort)) products.sort(productComparators[sort]);
  return products.map(publicProduct);
}

export async function getProduct(id) {
  const database = await readDatabase();
  const product = database.products.find((entry) => entry.id === id && entry.status === 'ACTIVE');
  if (!product) throw new StoreError(404, 'This product is unavailable.');
  return publicProduct(product);
}

function integer(value, label, max) {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new StoreError(400, `Enter a valid ${label}.`);
  }
  return value;
}

function imagePath(value) {
  const image = field(value, 'image URL', 2048, false);
  if (!image || /^\/(?!\/)[a-z0-9][\w/.-]*$/i.test(image)) return image;
  try {
    const url = new URL(image);
    if (url.protocol === 'https:' && !url.username && !url.password) return image;
  } catch {
    // The image URL is reported as one field error below.
  }
  throw new StoreError(400, 'Enter an HTTPS URL or local path for the image.');
}

function setProductImages(product, input, uploadedImages) {
  const cover = 'image' in input ? imagePath(input.image) : product.image;
  if (!('images' in input) && !uploadedImages.length && cover === product.image) return;

  let gallery = Array.isArray(product.images) ? product.images : [];
  if ('images' in input) {
    if (!Array.isArray(input.images) || input.images.length > MAX_PRODUCT_IMAGES) {
      throw new StoreError(400, `Keep up to ${MAX_PRODUCT_IMAGES} product images.`);
    }
    gallery = input.images.map(imagePath);
  } else if (cover !== product.image) {
    gallery = gallery.filter((image) => image !== product.image);
  }
  const images = [...new Set([...uploadedImages, cover, ...gallery].filter(Boolean))];
  if (images.length > MAX_PRODUCT_IMAGES) {
    throw new StoreError(400, `Keep up to ${MAX_PRODUCT_IMAGES} product images.`);
  }
  product.image = images[0] ?? '';
  product.images = images;
}

function productFields(input, current, uploadedImages) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new StoreError(400, 'Enter the product details.');
  }
  const defaultValues = { brand: '', image: '', description: '', rating: 0, reviews: 0, featured: false, status: 'ACTIVE' };
  const product = { ...defaultValues, ...current };
  if (!current || 'name' in input) product.name = field(input.name, 'name', 200);
  if (!current || 'category' in input) product.category = field(input.category, 'category', 100).toLowerCase();
  if (!current || 'price' in input) product.priceWon = integer(input.price, 'price in won', MAX_PRICE_WON);
  if (!current || 'stock' in input) product.stock = integer(input.stock, 'stock quantity', 1000000);
  if ('brand' in input) product.brand = field(input.brand, 'brand', 100, false);
  if ('description' in input) product.description = field(input.description, 'description', 5000, false);
  setProductImages(product, input, uploadedImages);
  if ('originalPrice' in input) {
    product.originalPriceWon = input.originalPrice == null
      ? null
      : integer(input.originalPrice, 'original price in won', MAX_PRICE_WON);
  }
  if (product.originalPriceWon != null && product.originalPriceWon < product.priceWon) {
    throw new StoreError(400, 'Original price must be at least the sale price.');
  }
  if ('reviews' in input) product.reviews = integer(input.reviews, 'review count', 1000000);
  if ('rating' in input) {
    if (!Number.isFinite(input.rating) || input.rating < 0 || input.rating > 5) {
      throw new StoreError(400, 'Rating must be between 0 and 5.');
    }
    product.rating = input.rating;
  }
  if ('featured' in input) {
    if (typeof input.featured !== 'boolean') throw new StoreError(400, 'Enter a valid featured status.');
    product.featured = input.featured;
  }
  if ('status' in input) {
    if (!PRODUCT_STATUSES.includes(input.status)) throw new StoreError(400, 'Choose a valid product status.');
    product.status = input.status;
  }
  return product;
}

export function saveProduct(token, input, id, uploadedImages = [], { expectedStock } = {}) {
  return updateDatabase((database) => {
    requireMember(database, token, true);
    const index = id ? database.products.findIndex((product) => product.id === id) : -1;
    if (id && index < 0) throw new StoreError(404, 'This product was not found.');
    const current = database.products[index];
    if (current && expectedStock !== undefined && current.stock !== expectedStock) {
      throw new StoreError(409, 'Stock changed while this form was open. Reload the current product details before editing stock.');
    }
    const product = productFields(input, current, uploadedImages);
    if (id) {
      database.products[index] = product;
    } else {
      product.id = randomUUID();
      product.createdAt = new Date().toISOString();
      database.products.push(product);
    }
    return publicProduct(product);
  });
}

function quotedCart(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
    throw new StoreError(400, 'Add products to your cart before checking out.');
  }
  const lines = new Map();
  for (const item of items) {
    if (typeof item?.id !== 'string' || item.id.length > 100 || !Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      throw new StoreError(400, 'A cart item has an invalid quantity.');
    }
    const expectedUnitPrice = integer(item.expectedUnitPrice, 'checkout unit price', MAX_PRICE_WON);
    const line = lines.get(item.id);
    if (line && line.expectedUnitPrice !== expectedUnitPrice) {
      throw new StoreError(400, 'A cart item has conflicting checkout prices.');
    }
    const quantity = (line?.quantity ?? 0) + item.quantity;
    if (quantity > 1000) throw new StoreError(400, 'Choose up to 1,000 units per item.');
    lines.set(item.id, { quantity, expectedUnitPrice });
  }
  return lines;
}

function priceChanged() {
  return new StoreError(409, 'Prices or shipping changed. Review the updated total before placing your order.', 'PRICE_CHANGED');
}

function shippingFields(input) {
  return {
    name: field(input?.name, 'full name', 100),
    email: emailAddress(input?.email),
    address: field(input?.address, 'street address', 300),
    city: field(input?.city, 'city', 100),
    postalCode: field(input?.postalCode, 'postal code', 30),
    country: field(input?.country, 'country', 100, false),
    phone: field(input?.phone, 'phone number', 40, false),
    notes: field(input?.notes, 'order notes', 1000, false),
  };
}

function publicOrder(order, member) {
  const {
    currency: storedCurrency, subtotalCents, deliveryCents, subtotalWon, deliveryWon, items, memberId, requestKey, ...details
  } = order;
  const currency = storedCurrency ?? 'USD';
  const inWon = currency === CATALOG_CURRENCY;
  const divisor = inWon ? 1 : 100;
  const subtotal = inWon ? subtotalWon : subtotalCents;
  const delivery = inWon ? deliveryWon : deliveryCents;
  return {
    ...details,
    currency,
    subtotal: subtotal / divisor,
    delivery: delivery / divisor,
    total: (subtotal + delivery) / divisor,
    items: items.map(({ priceCents, priceWon, quantity, ...item }) => {
      const amount = inWon ? priceWon : priceCents;
      return { ...item, quantity, price: amount / divisor, total: amount * quantity / divisor };
    }),
    ...(member ? { member: publicMember(member) } : {}),
  };
}

export function createOrder(token, input, requestKey) {
  return updateDatabase((database) => {
    const member = requireMember(database, token);
    const key = field(requestKey, 'order request key', 180, false);
    if (key) {
      const existing = database.orders.find((order) => order.memberId === member.id && order.requestKey === key);
      if (existing) return publicOrder(existing);
    }
    const lines = quotedCart(input?.items);
    const expectedTotal = integer(input.expectedTotal, 'checkout total', Number.MAX_SAFE_INTEGER);
    const shipping = shippingFields(input.shipping);
    const paymentMethod = input.paymentMethod ?? 'delivery';
    if (paymentMethod !== 'delivery') throw new StoreError(400, 'Choose payment on delivery.');
    const catalog = new Map(database.products.map((product) => [product.id, product]));
    const items = [];
    for (const [id, { quantity, expectedUnitPrice }] of lines) {
      const product = catalog.get(id);
      if (product?.status !== 'ACTIVE') throw new StoreError(409, 'An item in your cart is unavailable.');
      if (quantity > product.stock) throw new StoreError(409, `Only ${product.stock} of ${product.name} are available.`);
      const { name, image, priceWon } = product;
      if (priceWon !== expectedUnitPrice) throw priceChanged();
      items.push({ id, name, image, priceWon, quantity });
    }
    const subtotalWon = items.reduce((sum, item) => sum + item.priceWon * item.quantity, 0);
    const deliveryWon = shippingFor(subtotalWon);
    if (subtotalWon + deliveryWon !== expectedTotal) throw priceChanged();
    for (const { id, quantity } of items) catalog.get(id).stock -= quantity;
    const now = new Date().toISOString();
    const order = {
      id: randomUUID(),
      memberId: member.id,
      status: 'PAUSE',
      currency: CATALOG_CURRENCY,
      items,
      subtotalWon,
      deliveryWon,
      shipping,
      paymentMethod,
      createdAt: now,
      updatedAt: now,
      requestKey: key,
    };
    database.orders.unshift(order);
    return publicOrder(order);
  });
}

export async function listOrders(token, status, admin = false) {
  const database = await readDatabase();
  const member = requireMember(database, token, admin);
  if (status && !Object.hasOwn(ORDER_TRANSITIONS, status)) {
    throw new StoreError(400, 'Choose a valid order status.');
  }
  return database.orders
    .filter((order) => (admin || order.memberId === member.id) && (!status || order.status === status))
    .map((order) => publicOrder(order, admin && database.members.find((entry) => entry.id === order.memberId)));
}

export async function getOrder(token, id, admin = false) {
  const database = await readDatabase();
  const member = requireMember(database, token, admin);
  const order = database.orders.find((entry) => entry.id === id && (admin || entry.memberId === member.id));
  if (!order) throw new StoreError(404, 'This order was not found.');
  return publicOrder(order, admin && database.members.find((entry) => entry.id === order.memberId));
}

export function updateOrder(token, id, status, admin = false) {
  return updateDatabase((database) => {
    const actor = requireMember(database, token, admin);
    const order = database.orders.find((entry) => entry.id === id && (admin || entry.memberId === actor.id));
    if (!order) throw new StoreError(404, 'This order was not found.');
    const member = database.members.find((entry) => entry.id === order.memberId);
    if (order.status === status) return publicOrder(order, admin && member);
    if (!ORDER_TRANSITIONS[order.status].includes(status)) {
      throw new StoreError(409, 'This order cannot move to the requested status.');
    }
    if (status === 'PROCESS') member.points += 1;
    if (status === 'DELETE') {
      const catalog = new Map(database.products.map((product) => [product.id, product]));
      for (const item of order.items) catalog.get(item.id).stock += item.quantity;
    }
    order.status = status;
    order.updatedAt = new Date().toISOString();
    return publicOrder(order, admin && member);
  });
}

export async function listAdminInquiries(token) {
  const database = await readDatabase();
  requireMember(database, token, true);
  // Inquiry writes append to the list, so the most recent submission wins a timestamp tie.
  return (database.inquiries ?? []).toReversed().sort((left, right) =>
    (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0));
}

export function createInquiry(input) {
  const inquiry = {
    id: randomUUID(),
    name: field(input?.name, 'name', 100),
    email: emailAddress(input?.email),
    subject: field(input?.subject, 'subject', 200),
    message: field(input?.message, 'message', 5000),
    createdAt: new Date().toISOString(),
  };
  return updateDatabase((database) => {
    database.inquiries ??= [];
    database.inquiries.push(inquiry);
    return { id: inquiry.id };
  });
}
