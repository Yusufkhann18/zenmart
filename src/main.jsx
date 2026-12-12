import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CATALOG_CURRENCY } from '../shared/currency.js';
import Commerce from './Commerce.jsx';
import { Icon } from './icons.jsx';
import { api, money } from './api.js';
import { About, Catalog, Contact, Detail, Home, Saved, categories, shopURL } from './Storefront.jsx';
import { getWishlistProducts } from './wishlist.js';
import './styles.css';

const initialLocation = () => window.location.pathname + window.location.search;
const isAdminPath = (path) => path === '/admin' || path.startsWith('/admin/');
const navigation = [
  ['Home', '/'], ['Shop', '/shop'], ['Orders', '/orders'], ['About', '/about'], ['Contact', '/contact'],
];
const collections = [
  ['Deal of the Day', 'deals'], ['Hot Deals', 'sale'], ['Best Sellers', 'popular'], ['New Arrivals', 'newest'],
];

const cartStorageKey = 'zenmart.cart';

function readStorage(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function useStoredState(key, initial, normalize) {
  const [value, setValue] = useState(() => normalize(readStorage(key, initial)));
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Shopping can continue when browser storage is unavailable.
    }
  }, [key, value]);
  return [value, setValue];
}

function normalizeCart(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([id, quantity]) =>
    /^[a-z\d-]+$/i.test(id) && Number.isInteger(quantity) && quantity > 0 && quantity <= 99));
}

function normalizeSaved(value) {
  return Array.isArray(value) ? [...new Set(value.filter((id) => typeof id === 'string'))] : [];
}

function Header({ route, query, navigate, member, products, cart, wishlistCount }) {
  const [search, setSearch] = useState(query.get('q') || '');
  const [category, setCategory] = useState(query.get('category') || '');
  const [categoryOpen, setCategoryOpen] = useState(false);
  const locationKey = route + query.toString();
  useEffect(() => {
    setSearch(query.get('q') || '');
    setCategory(query.get('category') || '');
    setCategoryOpen(false);
  }, [locationKey]);

  useEffect(() => {
    if (!categoryOpen) return;
    const dismiss = (event) => {
      if (event.key === 'Escape' || (event.type === 'pointerdown' && !event.target.closest('.category-menu'))) {
        setCategoryOpen(false);
      }
    };
    document.addEventListener('keydown', dismiss);
    document.addEventListener('pointerdown', dismiss);
    return () => {
      document.removeEventListener('keydown', dismiss);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, [categoryOpen]);
  const cartCount = Object.values(cart).reduce((sum, quantity) => sum + quantity, 0);
  const subtotal = products.reduce((sum, product) => sum + product.price * (cart[product.id] || 0), 0);

  return (
    <header className="site-header">
      <div className="container">
        <div className="header-top">
          <a className="brand" href="/" aria-label="Zenmart home"><img src="/design/zenmart-wordmark.svg" alt="Zenmart." /></a>
          <form className="header-search" role="search" onSubmit={(event) => {
            event.preventDefault();
            navigate(shopURL({ category, q: search.trim() }));
          }}>
            <div className="search-select">
              <select aria-label="Search category" value={category} onChange={(event) => setCategory(event.target.value)}>
                <option value="">All Categories</option>
                {categories.map((item) => <option key={item.name} value={item.name}>{item.short}</option>)}
              </select>
              <Icon name="chevronDown" size={15} />
            </div>
            <input type="search" aria-label="Search products" value={search}
              onChange={(event) => setSearch(event.target.value)} placeholder="Search products…" />
            <button aria-label="Search" type="submit"><Icon name="search" size={22} /></button>
          </form>
          <div className="header-actions">
            <a className="header-action" href="/wishlist" aria-label={`Wishlist, ${wishlistCount} saved items`}>
              <div className="action-icon"><Icon name="heart" size={22} /><b aria-hidden="true">{wishlistCount}</b></div>
              <span><small>Wishlist</small><strong>My Items</strong></span>
            </a>
            <a className="header-action" href="/account" aria-label={member ? 'My account' : 'Sign in'}>
              <div className="action-icon"><Icon name="user" size={22} /></div>
              <span><small>{member ? 'Welcome back' : 'Sign In'}</small><strong>Account</strong></span>
            </a>
            <a className="header-action" href="/cart" aria-label={`Cart, ${cartCount} items`}>
              <div className="action-icon"><Icon name="cart" size={23} /><b>{cartCount}</b></div>
              <span><small>{money(subtotal)}</small><strong>Total</strong></span>
            </a>
          </div>
        </div>
        <div className="header-bottom">
          <div className="category-menu">
            <button type="button" aria-expanded={categoryOpen} aria-controls="category-menu"
              onClick={() => setCategoryOpen(!categoryOpen)}><Icon name="menu" size={21} /><span>Browse Categories</span></button>
            {categoryOpen && <div className="category-dropdown" id="category-menu">
              <a href="/shop">All Categories</a>
              {categories.map((item) => <a key={item.name} href={shopURL({ category: item.name })}>{item.label}</a>)}
            </div>}
          </div>
          <nav className="main-nav" aria-label="Main navigation">
            {navigation.map(([name, to]) => <a key={to} href={to}
              aria-current={(route === to || (to === '/shop' && route.startsWith('/product/')) || (to === '/orders' && route.startsWith('/orders/'))) ? 'page' : undefined}>{name}</a>)}
          </nav>
          <nav className="collection-nav" aria-label="Collections">
            {collections.map(([name, collection]) => <a href={shopURL({ collection })} key={collection}>{name}</a>)}
          </nav>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-top">
          <div>
            <h2>Contact Us</h2>
            <a className="footer-contact" href="tel:+11234567890"><Icon name="phone" size={27} />
              <span><strong>Monday-Friday: 08am-9pm</strong><br />+(1) 123 456 7890</span></a>
            <a className="footer-contact" href="mailto:support@zenmart.com"><Icon name="mail" size={27} />
              <span><strong>Need help with your order?</strong><br />support@zenmart.com</span></a>
          </div>
          <div><h2>Customer Support</h2>
            <a href="/contact">Contact Us</a><a href="/contact#faq">Help Centre</a>
            <a href="/contact#returns">Returns &amp; Exchanges</a><a href="/orders">Track Your Order</a>
          </div>
          <div><h2>Shop</h2>
            <a href="/shop">All Products</a><a href={shopURL({ collection: 'sale' })}>Hot Deals</a>
            <a href={shopURL({ collection: 'popular' })}>Best Sellers</a><a href="/about">About Zenmart</a>
          </div>
          <div><h2>My Account</h2>
            <a href="/account">Account Details</a><a href="/orders">Order History</a>
            <a href="/wishlist">Wishlist</a><a href="/cart">Shopping Cart</a>
          </div>
          <div><h2>Payment</h2><p>Pay on delivery</p>
            <a href="/contact#payments">Payment options</a>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} Zenmart. All Rights Reserved.</span>
          <div className="footer-settings"><span>Currency <strong>{CATALOG_CURRENCY}</strong></span><span>Language <strong>English</strong></span></div>
        </div>
      </div>
    </footer>
  );
}

function App() {
  const [location, setLocation] = useState(initialLocation);
  const [cart, setCart] = useStoredState(cartStorageKey, {}, normalizeCart);
  const [saved, setSaved] = useStoredState('zenmart.saved', [], normalizeSaved);
  const [member, setMember] = useState(null);
  const [memberReady, setMemberReady] = useState(false);
  const [products, setProducts] = useState([]);
  const [catalogReady, setCatalogReady] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [notice, setNotice] = useState('');
  const [route, queryString] = location.split('?');
  const previousRoute = useRef(route);
  const latestCatalogRequest = useRef(null);
  const query = new URLSearchParams(queryString);

  function navigate(destination) {
    const url = new URL(destination, window.location.origin);
    if (isAdminPath(url.pathname)) {
      window.location.assign(url.href);
      return;
    }
    const next = url.pathname + url.search;
    if (url.href !== window.location.href) window.history.pushState(null, '', url);
    setLocation(next);
    if (url.hash) {
      requestAnimationFrame(() => {
        const element = document.getElementById(url.hash.slice(1));
        if (element instanceof HTMLDetailsElement) element.open = true;
        element?.scrollIntoView();
        if (element?.id === 'main-content') element.focus({ preventScroll: true });
      });
    } else {
      window.scrollTo(0, 0);
    }
  }

  useEffect(() => {
    const pop = () => setLocation(initialLocation());
    const link = (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target.closest('a[href]');
      if (!anchor || anchor.target || anchor.hasAttribute('download') || anchor.origin !== window.location.origin || isAdminPath(anchor.pathname)) return;
      event.preventDefault();
      navigate(anchor.href);
    };
    window.addEventListener('popstate', pop);
    document.addEventListener('click', link);
    return () => {
      window.removeEventListener('popstate', pop);
      document.removeEventListener('click', link);
    };
  }, []);

  const loadProducts = useCallback(() => {
    const request = api('/api/products').then((result) => {
      if (latestCatalogRequest.current !== request) return latestCatalogRequest.current;
      setProducts(result.products);
      setCatalogError('');
      setCatalogReady(true);
      return true;
    }, (error) => {
      if (latestCatalogRequest.current !== request) return latestCatalogRequest.current;
      setCatalogError(error.message);
      return false;
    });
    latestCatalogRequest.current = request;
    return request;
  }, []);

  useEffect(() => {
    loadProducts();
    api('/api/session').then(({ member: current }) => setMember(current)).catch(() => {})
      .finally(() => setMemberReady(true));
  }, [loadProducts]);

  useEffect(() => {
    if (route === '/wishlist' && previousRoute.current !== route) loadProducts();
    previousRoute.current = route;
  }, [loadProducts, route]);

  useEffect(() => {
    if (!saved.length) return;
    const refreshVisibleCatalog = () => {
      if (!document.hidden) loadProducts();
    };
    document.addEventListener('visibilitychange', refreshVisibleCatalog);
    return () => document.removeEventListener('visibilitychange', refreshVisibleCatalog);
  }, [loadProducts, saved.length]);

  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id) return;
    const element = document.getElementById(id);
    if (element instanceof HTMLDetailsElement) element.open = true;
    element?.scrollIntoView();
  }, [route]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const title = route.startsWith('/product/')
      ? products.find(({ id }) => '/product/' + id === route)?.name
      : { '/shop': 'Shop', '/account': 'Account', '/cart': 'Shopping Cart', '/checkout': 'Checkout',
        '/orders': 'Orders', '/about': 'About Us', '/contact': 'Contact Us', '/wishlist': 'Wishlist',
        '/login': 'Sign In', '/register': 'Create Account' }[route];
    document.title = title ? `${title} | Zenmart` : 'Zenmart | Online Store';
  }, [route, products]);

  const removeItem = (id) => setQuantity(id, 0);
  function setQuantity(id, quantity) {
    const product = products.find((item) => item.id === id);
    const nextQuantity = Math.min(99, product?.stock ?? 99, Math.trunc(Math.max(0, Number(quantity) || 0)));
    setCart((current) => {
      if (nextQuantity > 0) return { ...current, [id]: nextQuantity };
      const remaining = { ...current };
      delete remaining[id];
      return remaining;
    });
  }

  function addToCart(product, quantity = 1) {
    const total = (cart[product.id] || 0) + quantity;
    if (total > Math.min(99, product.stock)) {
      setNotice('The available quantity is already in your cart.');
      return;
    }
    setQuantity(product.id, total);
    setNotice(`${product.name} added to your cart.`);
  }

  function toggleSaved(id) {
    setSaved((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function clearCartAfterOrder() {
    setCart({});
    loadProducts();
    try {
      // Clear persistent cart data before checkout releases its retry key.
      localStorage.setItem(cartStorageKey, '{}');
      return true;
    } catch {
      return false;
    }
  }

  const storeProps = { products, catalogReady, catalogError, loadProducts, saved, addToCart, toggleSaved };
  const wishlistProducts = getWishlistProducts(products, saved);
  let page;
  if (route === '/') page = <Home {...storeProps} />;
  else if (route === '/shop') page = <Catalog {...storeProps} query={query} navigate={navigate} />;
  else if (route.startsWith('/product/')) {
    page = <Detail key={route} {...storeProps} id={route.slice('/product/'.length)} />;
  } else if (route === '/wishlist') page = <Saved {...storeProps} products={wishlistProducts} />;
  else if (route === '/about') page = <About />;
  else if (route === '/contact') page = <Contact />;
  else if (['/cart', '/checkout', '/account', '/login', '/register', '/orders'].includes(route) || route.startsWith('/orders/')) {
    page = <Commerce key={location} route={route} products={products} catalogReady={catalogReady} catalogError={catalogError}
      cart={cart} setQuantity={setQuantity} removeItem={removeItem} clearCart={clearCartAfterOrder}
      member={member} memberReady={memberReady} setMember={setMember} navigate={navigate} refreshProducts={loadProducts} />;
  } else {
    page = <div className="container empty-page"><h1>Page not found</h1><a className="button" href="/shop">Continue shopping</a></div>;
  }

  return <>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <Header route={route} query={query} navigate={navigate} member={member} products={products} cart={cart} wishlistCount={wishlistProducts.length} />
    <main id="main-content" tabIndex={-1}>{page}</main>
    <Footer />
    {notice && <div role="status" className="toast"><Icon name="check" size={20} /><span>{notice}</span><a href="/cart">View cart</a>
      <button type="button" aria-label="Dismiss notification" onClick={() => setNotice('')}><Icon name="close" size={17} /></button>
    </div>}
  </>;
}

createRoot(document.getElementById('root')).render(<App />);
