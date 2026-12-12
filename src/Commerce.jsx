import { useEffect, useRef, useState } from 'react';
import { FREE_SHIPPING_THRESHOLD, shippingFor } from '../shared/currency.js';
import { api, money } from './api.js';
import { beginCheckoutAttempt, forgetCheckoutAttempt, readCheckoutAttempt } from './checkout-attempt.js';
import './commerce.css';

const orderStatuses = {
  PAUSE: 'Pending',
  PROCESS: 'Processing',
  FINISH: 'Completed',
  DELETE: 'Cancelled',
};

const orderActions = {
  PAUSE: [{ status: 'PROCESS', label: 'Confirm order' }, { status: 'DELETE', label: 'Cancel order' }],
  PROCESS: [{ status: 'FINISH', label: 'Mark as received' }],
};

const dateFormatter = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });

const icons = {
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  bag: 'M5 8h14l1 13H4L5 8Zm4 2V6a3 3 0 0 1 6 0v4',
  check: 'm5 12 4 4L19 6',
  close: 'm6 6 12 12M18 6 6 18',
  lock: 'M6 11h12v10H6zM9 11V7a3 3 0 1 1 6 0v4',
};

function SymbolIcon({ name, size = 18 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

function Link({ href, navigate, children, ...props }) {
  function follow(event) {
    if (!event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      navigate(href);
    }
  }
  return <a href={href} onClick={follow} {...props}>{children}</a>;
}

function Page({ title, navigate, className = '', hideTitle = false, children }) {
  return (
    <div className={`commerce ${className}`}>
      <nav className="commerce-crumbs" aria-label="Breadcrumb">
        <Link href="/" navigate={navigate}>Home</Link><span aria-hidden="true">/</span><span aria-current="page">{title}</span>
      </nav>
      {!hideTitle && <h1 className="commerce-title">{title}</h1>}
      {children}
    </div>
  );
}

function Notice({ children, error = false }) {
  return children && <p className={`commerce-notice${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>{children}</p>;
}

function Empty({ title, message, navigate }) {
  return (
    <section className="commerce-empty">
      <span className="commerce-empty-icon"><SymbolIcon name="bag" size={29} /></span>
      <h2>{title}</h2>
      {message && <p>{message}</p>}
      <Link href="/shop" className="commerce-button" navigate={navigate}>Continue shopping <SymbolIcon name="arrow" /></Link>
    </section>
  );
}

function Totals({ subtotal, hasItems, children }) {
  const shipping = hasItems ? shippingFor(subtotal) : 0;
  return (
    <aside className="commerce-box commerce-totals">
      <h2>Cart Total</h2>
      <dl>
        <div><dt>Product subtotal</dt><dd>{money(subtotal)}</dd></div>
        <div><dt>Shipping</dt><dd>{shipping ? money(shipping) : 'Free'}</dd></div>
        <div className="commerce-grand-total"><dt>Total</dt><dd>{money(subtotal + shipping)}</dd></div>
      </dl>
      {children}
    </aside>
  );
}

function Cart({ cart, products, setQuantity, removeItem, clearCart, navigate }) {
  const [items, unavailable] = resolveCart(cart, products);
  const subtotal = sumItems(items);
  const stockIssue = items.some(({ quantity, product }) => quantity > product.stock);
  const canCheckout = items.length > 0 && unavailable.length === 0 && !stockIssue;

  return (
    <Page title="Shopping Cart" navigate={navigate} className="commerce-purchase">
      {items.length === 0 && unavailable.length === 0 ? (
        <Empty title="Your cart is empty" message="Add a product to get started." navigate={navigate} />
      ) : (
        <>
        {items.length > 0 && <div className="commerce-shipping-meter">
          <p>{subtotal >= FREE_SHIPPING_THRESHOLD ? 'Your order qualifies for free shipping' : `Buy ${money(FREE_SHIPPING_THRESHOLD - subtotal)} more to enjoy free shipping`}</p>
          <progress max={FREE_SHIPPING_THRESHOLD} value={Math.min(FREE_SHIPPING_THRESHOLD, subtotal)} aria-label="Progress toward free shipping" />
        </div>}
        <div className="commerce-columns">
          <div>
            <div className="commerce-table-wrapper">
              <table className="commerce-table commerce-cart-table">
                <thead><tr><th scope="col">Product</th><th scope="col">Price</th><th scope="col">Quantity</th><th scope="col">Total</th><th scope="col">Remove</th></tr></thead>
                <tbody>
                  {items.map(({ product, quantity }) => (
                    <tr key={product.id}>
                      <td><Link className="commerce-cart-product" href={`/product/${product.id}`} navigate={navigate}><img src={product.image} alt="" /><span>{product.name}</span></Link></td>
                      <td>{money(product.price)}</td>
                      <td>
                        <div className="commerce-stepper">
                          <button type="button" aria-label={`Decrease ${product.name} quantity`} disabled={quantity <= 1} onClick={() => setQuantity(product.id, quantity - 1)}>−</button>
                          <output aria-label={`${product.name} quantity`}>{quantity}</output>
                          <button type="button" aria-label={`Increase ${product.name} quantity`} disabled={quantity >= Math.min(99, product.stock)} onClick={() => setQuantity(product.id, quantity + 1)}>+</button>
                        </div>
                      </td>
                      <td><strong>{money(product.price * quantity)}</strong></td>
                      <td><button type="button" className="commerce-remove" aria-label={`Remove ${product.name}`} onClick={() => removeItem(product.id)}><SymbolIcon name="close" size={15} /></button></td>
                    </tr>
                  ))}
                  {unavailable.map((id) => (
                    <tr key={id}><td colSpan={4}>Product unavailable</td><td><button type="button" className="commerce-remove" aria-label="Remove unavailable product" onClick={() => removeItem(id)}><SymbolIcon name="close" size={15} /></button></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Notice error>{stockIssue && 'Adjust cart quantities to match current stock.'}</Notice>
            <Notice error>{unavailable.length > 0 && 'Remove unavailable products to continue.'}</Notice>
            <div className="commerce-row-actions">
              <Link className="commerce-button commerce-button-outline" href="/shop" navigate={navigate}>Continue Shopping</Link>
              <button className="commerce-text-button" type="button" onClick={clearCart}>Clear cart</button>
            </div>
          </div>
          <Totals subtotal={subtotal} hasItems={items.length > 0}>
            {canCheckout ? <Link href="/checkout" navigate={navigate} className="commerce-button">Proceed to Checkout</Link> : <button className="commerce-button" type="button" disabled>Proceed to Checkout</button>}
          </Totals>
        </div>
        </>
      )}
    </Page>
  );
}

function resolveCart(cart, products) {
  const byId = new Map(products.map((product) => [product.id, product]));
  const items = [];
  const unavailable = [];
  for (const [id, quantity] of Object.entries(cart)) {
    const product = byId.get(id);
    if (product) items.push({ product, quantity });
    else unavailable.push(id);
  }
  return [items, unavailable];
}

function sumItems(items) {
  return items.reduce((total, { product, quantity }) => total + product.price * quantity, 0);
}

function Field({ title, multiline, space, ...props }) {
  return <label className={`commerce-field${space ? ' commerce-field-wide' : ''}`}><span>{title}{props.required && <span aria-hidden="true"> *</span>}</span>{multiline ? <textarea {...props} /> : <input {...props} />}</label>;
}

function AuthForm({ setMember, onSuccess, initialMode = 'login', page = false, allowRegistration = true }) {
  const [mode, setMode] = useState(initialMode);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const register = allowRegistration && mode === 'register';
  const Heading = page ? 'h1' : 'h2';

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const details = Object.fromEntries(new FormData(event.currentTarget));
    setError('');
    if (register && details.password !== details.confirmPassword) {
      setError('Passwords must match.');
      return;
    }
    delete details.confirmPassword;
    setBusy(true);
    try {
      const result = await api(register ? '/api/signup' : '/api/login', { method: 'POST', body: details });
      setMember(result.member);
      onSuccess?.();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function toggleMode() {
    setError('');
    setMode(register ? 'login' : 'register');
  }

  return (
    <section className="commerce-box commerce-auth">
      <Heading>{register ? 'Create your account' : 'Sign-In'}</Heading>
      <form key={mode} className="commerce-form" onSubmit={submit}>
        {register && <Field title="Full name" name="name" autoComplete="name" maxLength={80} required />}
        <Field title="Email address" name="email" type="email" autoComplete="email" maxLength={254} required />
        <Field title="Password" name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} minLength={register ? 8 : undefined} maxLength={128} required />
        {register && <Field title="Confirm password" name="confirmPassword" type="password" autoComplete="new-password" minLength={8} maxLength={128} required />}
        <Notice error>{error}</Notice>
        <button className="commerce-button" type="submit" disabled={busy}>{busy ? 'Please wait…' : register ? 'Register' : 'Sign In'}</button>
      </form>
      {allowRegistration && <p className="commerce-auth-switch">{register ? 'Already have an account?' : "Don't have an account?"} <button className="commerce-text-button" type="button" onClick={toggleMode} disabled={busy}>{register ? 'Sign in' : 'Create account'}</button></p>}
    </section>
  );
}

function Checkout({ cart, products, catalogReady, catalogError, member, setMember, clearCart, navigate, refreshProducts }) {
  const [items, unavailable] = resolveCart(cart, products);
  const subtotal = sumItems(items);
  const shipping = shippingFor(subtotal);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsPriceRefresh, setNeedsPriceRefresh] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(() => readCheckoutAttempt(member?.id));
  const [previousShipping, setPreviousShipping] = useState(() => retryAttempt?.body.shipping);
  const pending = useRef(false);
  const canOrder = items.length > 0 && unavailable.length === 0 && items.every(({ quantity, product }) => quantity <= product.stock);

  async function refreshPrices() {
    setNeedsPriceRefresh(true);
    if (await refreshProducts()) setNeedsPriceRefresh(false);
  }

  async function sendAttempt(attempt) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const { order } = await api('/api/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': attempt.key },
        body: attempt.body,
      });
      if (clearCart()) forgetCheckoutAttempt(member.id);
      navigate(`/orders/${order.id}`);
    } catch (failure) {
      if ([400, 409, 413, 415].includes(failure.status)) {
        forgetCheckoutAttempt(member.id);
        setRetryAttempt(null);
        setPreviousShipping(attempt.body.shipping);
        setError(failure.message);
        if (failure.code === 'PRICE_CHANGED') await refreshPrices();
        else if (failure.status === 409) await refreshProducts();
      } else if (failure.status === 401 || failure.status === 403) {
        setMember(null);
      } else {
        setRetryAttempt(attempt);
        setError('We could not confirm the order. Retry the same order below.');
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (pending.current || !canOrder || needsPriceRefresh) return;
    const { firstName, lastName, ...address } = Object.fromEntries(new FormData(event.currentTarget));
    const body = {
      items: items.map(({ product, quantity }) => ({ id: product.id, quantity, expectedUnitPrice: product.price })),
      expectedTotal: subtotal + shipping,
      shipping: { name: `${firstName} ${lastName}`.trim(), ...address },
      paymentMethod: 'delivery',
    };
    let attempt;
    try {
      attempt = beginCheckoutAttempt(member.id, body);
    } catch {
      setError('Enable browser storage to place this order safely.');
      return;
    }
    sendAttempt(attempt);
  }

  let contents;
  if (retryAttempt) {
    contents = <section className="commerce-box commerce-form">
      <h2>Confirm your previous order</h2>
      <p>Check whether your order for {money(retryAttempt.body.expectedTotal)} went through. Retrying uses the same order attempt.</p>
      <Notice error>{error}</Notice>
      <button type="button" className="commerce-button" disabled={busy} onClick={() => sendAttempt(retryAttempt)}>{busy ? 'Checking order…' : 'Retry same order'}</button>
    </section>;
  } else if (!catalogReady) contents = catalogError ? <LoadError message={catalogError} retry={refreshProducts} /> : <Notice>Loading your cart…</Notice>;
  else if (items.length === 0 && unavailable.length === 0) contents = <Empty title="Your cart is empty" message="Add a product before checking out." navigate={navigate} />;
  else if (!canOrder) contents = <div><Notice error>{error || 'Some items are unavailable. Update your cart before checking out.'}</Notice><Link className="commerce-button" href="/cart" navigate={navigate}>Back to cart</Link></div>;
  else if (!member) contents = <><p className="commerce-auth-intro">Sign in to complete your order.</p><AuthForm setMember={setMember} /></>;
  else {
    const fullName = (previousShipping?.name ?? member.name ?? '').trim().split(/\s+/);
    contents = (
      <div className="commerce-columns">
        <section className="commerce-billing">
          <h2>Billing details</h2>
          <form id="commerce-checkout" className="commerce-form commerce-form-grid" onSubmit={submit}>
            <Field name="firstName" title="First name" defaultValue={fullName[0]} autoComplete="given-name" maxLength={49} required />
            <Field name="lastName" title="Last name" defaultValue={fullName.slice(1).join(' ')} autoComplete="family-name" maxLength={50} />
            <Field name="country" title="Country / Region" defaultValue={previousShipping?.country} autoComplete="country-name" maxLength={80} required space />
            <Field name="address" title="Street address" defaultValue={previousShipping?.address} autoComplete="street-address" maxLength={180} required space />
            <Field name="city" title="Town / City" defaultValue={previousShipping?.city} autoComplete="address-level2" maxLength={80} required space />
            <Field name="postalCode" title="ZIP code" defaultValue={previousShipping?.postalCode} autoComplete="postal-code" maxLength={16} required space />
            <Field name="phone" title="Phone" type="tel" defaultValue={previousShipping?.phone} autoComplete="tel" maxLength={32} required />
            <Field name="email" title="Email address" type="email" defaultValue={previousShipping?.email ?? member.email} autoComplete="email" maxLength={254} required />
            <h2 className="commerce-shipping-title commerce-field-wide">Shipping Details</h2>
            <Field name="notes" title="Order notes" defaultValue={previousShipping?.notes} placeholder="Notes about your order, e.g. delivery instructions" maxLength={400} rows={4} multiline space />
          </form>
        </section>
        <aside className="commerce-box commerce-totals">
          <h2>Your order</h2>
          <ul className="commerce-checkout-items">
            {items.map(({ product, quantity }) => <li key={product.id}><span>{product.name} <small>× {quantity}</small></span><strong>{money(product.price * quantity)}</strong></li>)}
          </ul>
          <dl>
            <div><dt>Subtotal</dt><dd>{money(subtotal)}</dd></div>
            <div><dt>Shipping</dt><dd>{shipping ? money(shipping) : 'Free'}</dd></div>
            <div className="commerce-grand-total"><dt>Total</dt><dd>{money(subtotal + shipping)}</dd></div>
          </dl>
          <p className="commerce-payment"><SymbolIcon name="lock" /> Pay on delivery</p>
          <Notice error>{error}</Notice>
          {needsPriceRefresh && !busy
            ? <button type="button" className="commerce-button" onClick={async () => { setBusy(true); await refreshPrices(); setBusy(false); }}>Refresh prices</button>
            : <button type="submit" form="commerce-checkout" className="commerce-button" disabled={busy || needsPriceRefresh}>{busy ? 'Checking order…' : 'Place Order'}</button>}
        </aside>
      </div>
    );
  }

  return <Page title="Checkout" navigate={navigate} className="commerce-purchase">{contents}</Page>;
}

function AccountMenu({ member, setMember, navigate, current }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const initials = member.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

  async function logout() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api('/api/logout', { method: 'POST' });
      setMember(null);
      navigate('/account');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="commerce-account-menu">
      <div className="commerce-account-user"><span aria-hidden="true">{initials}</span><strong>{member.name}</strong></div>
      <nav aria-label="Account menu">
        <Link navigate={navigate} href="/account" aria-current={current === 'account' ? 'page' : undefined}>Account Details</Link>
        <Link navigate={navigate} href="/orders" aria-current={current === 'orders' ? 'page' : undefined}>Orders</Link>
        <Link navigate={navigate} href="/wishlist">Wishlist</Link>
        {member.role === 'ADMIN' && <a href="/admin">Administration</a>}
        <button type="button" className="commerce-text-button" disabled={busy} onClick={logout}>{busy ? 'Signing out…' : 'Logout'}</button>
      </nav>
      <Notice error>{error}</Notice>
    </aside>
  );
}

function Account({ member, setMember, navigate, route }) {
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const details = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setNotice(null);
    try {
      const response = await api('/api/session', { method: 'PATCH', body: details });
      setMember(response.member);
      setNotice({ message: 'Account details saved.' });
    } catch (failure) {
      if (failure.status === 401) setMember(null);
      else setNotice({ message: failure.message, error: true });
    } finally {
      setBusy(false);
    }
  }

  if (!member) {
    const initialMode = route === '/register' || new URLSearchParams(window.location.search).get('mode') === 'register' ? 'register' : 'login';
    return <div className="commerce-auth-backdrop"><div className="commerce commerce-auth-page"><AuthForm key={initialMode} setMember={setMember} initialMode={initialMode} onSuccess={() => navigate('/account')} page /></div></div>;
  }

  return (
    <Page title="Account Details" navigate={navigate}>
      <div className="commerce-account-layout">
        <AccountMenu current="account" member={member} setMember={setMember} navigate={navigate} />
        <section className="commerce-profile">
          <h2>Profile details</h2>
          <form key={`${member.id}:${member.name}:${member.email}`} className="commerce-form commerce-form-grid" onSubmit={save}>
            <Field title="Full name" name="name" autoComplete="name" defaultValue={member.name} maxLength={80} required />
            <Field title="Email address" name="email" type="email" autoComplete="email" defaultValue={member.email} maxLength={254} required />
            <button type="submit" className="commerce-button" disabled={busy}>{busy ? 'Saving…' : 'Save Changes'}</button>
            <Notice error={notice?.error}>{notice?.message}</Notice>
          </form>
          <dl className="commerce-account-points"><dt>Reward points</dt><dd>{member.points ?? 0}</dd></dl>
        </section>
      </div>
    </Page>
  );
}

function useResource(path, key, member, setMember) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const memberId = member?.id;

  useEffect(() => {
    if (!memberId) return undefined;
    const request = new AbortController();
    api(path, { signal: request.signal }).then((result) => {
      if (!request.signal.aborted) setData(result[key]);
    }, (failure) => {
      if (request.signal.aborted) return;
      if (failure.status === 401) setMember(null);
      else setError(failure.message);
    });
    return () => request.abort();
  }, [path, key, memberId, setMember, attempt]);

  function retry() {
    setError('');
    setAttempt((previous) => previous + 1);
  }

  return { data, setData, error, retry };
}

function LoadError({ message, retry }) {
  return <><Notice error>{message}</Notice><button type="button" className="commerce-button commerce-button-outline" onClick={retry}>Try again</button></>;
}

function OrderStatus({ status }) {
  return <span className={`commerce-status commerce-status-${status.toLowerCase()}`}>{orderStatuses[status]}</span>;
}

function OrderButtons({ order, update, busy }) {
  const actions = orderActions[order.status] ?? [];
  return actions.length > 0 && (
    <div className="commerce-order-actions">
      {actions.map(({ status, label }) => (
        <button className="commerce-button commerce-button-outline commerce-button-small" type="button" key={status} disabled={busy} onClick={() => update(order, status)}>{label}</button>
      ))}
    </div>
  );
}

function OrderReceipt({ order, navigate, update, busy }) {
  const { currency = 'USD', shipping } = order;
  return (
    <div className="commerce-receipt">
      <div className="commerce-receipt-heading">
        {order.status !== 'DELETE' && <span className="commerce-receipt-check"><SymbolIcon name="check" size={32} /></span>}
        <h1>{order.status === 'DELETE' ? 'This order was cancelled' : 'Your order has been received!'}</h1>
        <OrderStatus status={order.status} />
      </div>
      <dl className="commerce-receipt-summary">
        <div><dt>Order number</dt><dd>#{order.id.slice(-8).toUpperCase()}</dd></div>
        <div><dt>Date</dt><dd>{dateFormatter.format(new Date(order.createdAt))}</dd></div>
        <div><dt>Total</dt><dd>{money(order.total, currency)}</dd></div>
        <div><dt>Payment method</dt><dd>Pay on delivery</dd></div>
      </dl>
      <div>
        <section className="commerce-box commerce-receipt-items">
          <h2>Order details</h2>
          <ul className="commerce-checkout-items">
            {order.items.map((item) => <li key={item.id}><span>{item.name} <small>× {item.quantity}</small></span><strong>{money(item.total, currency)}</strong></li>)}
          </ul>
          <dl>
            <div><dt>Subtotal</dt><dd>{money(order.subtotal, currency)}</dd></div>
            <div><dt>Shipping</dt><dd>{order.delivery ? money(order.delivery, currency) : 'Free'}</dd></div>
            <div><dt>Shipping address</dt><dd><address>{shipping.address}, {shipping.city}, {shipping.postalCode}{shipping.country && `, ${shipping.country}`}</address></dd></div>
            <div className="commerce-grand-total"><dt>Total</dt><dd>{money(order.total, currency)}</dd></div>
          </dl>
          <OrderButtons order={order} update={update} busy={busy} />
        </section>
      </div>
      <div className="commerce-row-actions">
        <Link className="commerce-button commerce-button-outline" href="/orders" navigate={navigate}>View All Orders</Link>
        <Link className="commerce-button" href="/shop" navigate={navigate}>Continue Shopping</Link>
      </div>
    </div>
  );
}

function Orders({ member, setMember, navigate, id, refreshProducts }) {
  const [filter, setFilter] = useState('all');
  const [pending, setPending] = useState('');
  const [actionError, setActionError] = useState('');
  const orderPath = id ? `/api/orders/${encodeURIComponent(id)}` : '/api/orders';
  const { data, setData, error, retry } = useResource(orderPath, id ? 'order' : 'orders', member, setMember);
  const orders = id ? null : data;
  const filteredOrders = filter === 'all' ? orders : orders?.filter((order) => order.status === filter);

  async function update(order, status) {
    if (pending) return;
    setActionError('');
    setPending(order.id);
    try {
      const response = await api(`/api/orders/${order.id}`, { method: 'PATCH', body: { status } });
      setData((current) => id ? response.order : current.map((entry) => entry.id === order.id ? response.order : entry));
      if (status === 'DELETE') refreshProducts?.();
      if (status === 'PROCESS') {
        const updatedSession = await api('/api/session').catch(() => null);
        if (updatedSession?.member) setMember(updatedSession.member);
      }
    } catch (failure) {
      if (failure.status === 401) setMember(null);
      else setActionError(failure.message);
    } finally {
      setPending('');
    }
  }

  let contents;
  if (!member) contents = <><p className="commerce-auth-intro">Sign in to see your orders.</p><AuthForm setMember={setMember} /></>;
  else if (error) contents = <LoadError message={error} retry={retry} />;
  else if (!data) contents = <Notice>Loading orders…</Notice>;
  else if (id) contents = <OrderReceipt order={data} navigate={navigate} update={update} busy={Boolean(pending)} />;
  else {
    contents = (
      <div className="commerce-account-layout">
        <AccountMenu current="orders" member={member} setMember={setMember} navigate={navigate} />
        <section className="commerce-order-history">
          {orders.length === 0 ? <Empty title="No orders yet" message="Your orders will appear here once you check out." navigate={navigate} /> : <>
            <div className="commerce-filters" role="group" aria-label="Filter orders">
              <button type="button" onClick={() => setFilter('all')} aria-pressed={filter === 'all'}>All orders</button>
              {Object.entries(orderStatuses).map(([status, label]) => <button type="button" key={status} onClick={() => setFilter(status)} aria-pressed={filter === status}>{label}</button>)}
            </div>
            <Notice error>{actionError}</Notice>
            {filteredOrders.length === 0 ? <Notice>No orders with this status.</Notice> : (
              <div className="commerce-table-wrapper">
                <table className="commerce-table commerce-orders-table">
                  <thead><tr><th scope="col">Order</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col">Total</th><th scope="col">Actions</th></tr></thead>
                  <tbody>
                    {filteredOrders.map((order) => (
                      <tr key={order.id}>
                        <td><Link href={`/orders/${order.id}`} navigate={navigate} className="commerce-text-button">#{order.id.slice(-8).toUpperCase()}</Link></td>
                        <td>{dateFormatter.format(new Date(order.createdAt))}</td>
                        <td><OrderStatus status={order.status} /></td>
                        <td>{money(order.total, order.currency ?? 'USD')}</td>
                        <td><OrderButtons order={order} update={update} busy={Boolean(pending)} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>}
        </section>
      </div>
    );
  }

  return <Page title={id ? 'Order Received' : 'Orders'} navigate={navigate} className={id ? 'commerce-purchase' : ''} hideTitle={Boolean(id && data && !error)}>{id && <Notice error>{actionError}</Notice>}{contents}</Page>;
}

export default function Commerce({ route, catalogReady = true, catalogError, memberReady = true, ...props }) {
  const { navigate, member, refreshProducts } = props;
  if (route === '/cart' && !catalogReady) {
    return <Page title="Shopping Cart" navigate={navigate} className="commerce-purchase">{catalogError ? <LoadError message={catalogError} retry={refreshProducts} /> : <Notice>Loading your cart…</Notice>}</Page>;
  }
  if (route !== '/cart' && !memberReady) {
    return <div className="commerce"><Notice>Loading your account…</Notice></div>;
  }
  const pageKey = `${route}:${member?.id ?? 'guest'}`;
  if (route === '/cart') return <Cart {...props} />;
  if (route === '/checkout') return <Checkout key={pageKey} catalogReady={catalogReady} catalogError={catalogError} {...props} />;
  if (route === '/orders' || route.startsWith('/orders/')) return <Orders key={pageKey} id={route.split('/')[2]} {...props} />;
  return <Account key={pageKey} route={route} {...props} />;
}
