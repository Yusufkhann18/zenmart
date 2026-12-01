import { useState } from 'react';
import { categories } from '../shared/catalog-categories.js';
import { FREE_SHIPPING_THRESHOLD, shippingFor, usdCentsToWon } from '../shared/currency.js';
import { Icon } from './icons.jsx';
import { api, money } from './api.js';

const imagePath = (file) => '/design/' + file;
export { categories };

const categoryLabel = (name) => categories.find((item) => item.name === name)?.short || name;
const productURL = (id) => '/product/' + encodeURIComponent(id);
const featuredIds = ['apple-watch-se', 'iphone-11', 'roomba-i3', 'dyson-v7'];

export function shopURL(filters = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  return params.size ? '/shop?' + params : '/shop';
}

function SectionHeading({ title, to, link = 'View All' }) {
  return <div className="section-heading"><h2>{title}</h2>{to && <a className="text-link" href={to}>{link}</a>}</div>;
}

function Breadcrumb({ items = [] }) {
  return <nav className="breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a>
    {items.map(([title, href]) => <span key={title}><Icon name="chevronRight" size={13} />
      {href ? <a href={href}>{title}</a> : <span aria-current="page">{title}</span>}
    </span>)}
  </nav>;
}

function CategoryStrip() {
  return <div className="category-strip"><nav className="container" aria-label="Product categories">
    <a href="/shop">All Products</a>
    {categories.map((item) => <a key={item.name} href={shopURL({ category: item.name })}>{item.short}</a>)}
  </nav></div>;
}

const freeShippingMessage = `Free shipping on orders of ${money(FREE_SHIPPING_THRESHOLD)} or more.`;
const featuredStartingPrice = money(usdCentsToWon(89_900));

const benefits = [
  ['truck', 'Free Shipping', freeShippingMessage],
  ['returns', 'Money Guarantee', 'Help with returns and exchanges.'],
  ['headset', 'Online Support', 'Get help with your order.'],
  ['credit', 'Flexible Payment', 'Pay when your order arrives.'],
];

function Benefits() {
  return <div className="benefits">{benefits.map(([icon, title, text]) => (
    <div className="benefit" key={title}><Icon name={icon} size={37} /><div><strong>{title}</strong><p>{text}</p></div></div>
  ))}</div>;
}

function Hero() {
  return <section className="hero-grid" aria-label="Featured offers">
    <article className="hero-main">
      <img className="hero-tv" src={imagePath('hero-tv.png')} alt="Television with a vivid colorful display" fetchPriority="high" />
      <div className="hero-copy"><span className="hero-badge">Special Offer</span>
        <h1>Immersive<br /><strong>Entertainment</strong></h1>
        <p>Discover our new items. Up to 25% Off!</p>
        <a className="button button-white" href={shopURL({ category: 'televisions' })}>Shop Now</a>
      </div>
    </article>
    <article className="hero-promo">
      <img src={imagePath('hero-monitor.png')} alt="" />
      <div><p>Starting from {featuredStartingPrice}.</p><h2>Health Care<br />Monitor</h2>
        <a className="text-link" href={shopURL({ category: 'wearables' })}>Shop Now</a></div>
    </article>
    <article className="hero-promo">
      <img src={imagePath('hero-headphones.png')} alt="" />
      <div><p>Starting from {featuredStartingPrice}.</p><h2>Handpicked<br />Headphones</h2>
        <a className="text-link" href={shopURL({ category: 'headphones' })}>Shop Now</a></div>
    </article>
  </section>;
}

function CategoryTiles() {
  return <section className="store-section categories-section">
    <SectionHeading title="Shop by Category" to="/shop" link="View All Categories" />
    <div className="category-grid">{categories.filter(({ image }) => image).map((item) => (
      <a className="category-tile" href={shopURL({ category: item.name })} key={item.name}>
        <div><img src={imagePath(item.image)} alt="" loading="lazy" /></div><span>{item.label}</span>
      </a>
    ))}</div>
  </section>;
}

function ProductPhoto({ product, loading = 'lazy' }) {
  const [failed, setFailed] = useState(false);
  return product.image && !failed
    ? <img src={product.image} alt={product.name} loading={loading} onError={() => setFailed(true)} />
    : <Icon name="box" size={46} className="placeholder-icon" />;
}

function Rating({ product }) {
  const count = product.reviews;
  return <div className="rating" aria-label={`${product.rating} out of 5 stars, ${count} reviews`}>
    <span>{Array.from({ length: 5 }, (_, index) => <Icon key={index} name="star" size={14}
      filled={index < Math.round(product.rating)} />)}</span><small>{count} reviews</small>
  </div>;
}

function ProductCard({ product, saved, addToCart, toggleSaved }) {
  const isSaved = saved.includes(product.id);
  const hasDiscount = product.originalPrice > product.price;
  return <article className="product-card">
    <div className="product-media">
      {hasDiscount && <span className="product-discount">-{Math.round((1 - product.price / product.originalPrice) * 100)}%</span>}
      <a className="product-image-link" href={productURL(product.id)} aria-label={product.name}>
        <ProductPhoto key={product.image} product={product} />
      </a>
      <button className={isSaved ? 'wish-button is-saved' : 'wish-button'} type="button" aria-pressed={isSaved}
        aria-label={(isSaved ? 'Remove from wishlist: ' : 'Save to wishlist: ') + product.name}
        onClick={() => toggleSaved(product.id)}><Icon name="heart" size={17} filled={isSaved} /></button>
    </div>
    <div className="product-card-body">
      <p className="product-brand">{product.brand || categoryLabel(product.category)}</p>
      <h3><a href={productURL(product.id)}>{product.name}</a></h3>
      <Rating product={product} />
      <div className="price-row"><strong>{money(product.price)}</strong>{hasDiscount && <del>{money(product.originalPrice)}</del>}</div>
      <button className="button button-outline" type="button" disabled={product.stock < 1}
        onClick={() => addToCart(product)}>{product.stock > 0 ? 'Add to Cart' : 'Out of Stock'}</button>
    </div>
  </article>;
}

function ProductGrid({ items, columns = 4, ...actions }) {
  return <div className={`product-grid columns-${columns}`}>{items.map((product) => (
    <ProductCard key={product.id} product={product} {...actions} />
  ))}</div>;
}

function Shelf({ items, title, to, columns = 4, ...actions }) {
  const [page, setPage] = useState(0);
  if (!items.length) return null;
  const count = Math.ceil(items.length / columns);
  const position = Math.min(page, count - 1);
  const start = Math.min(position * columns, Math.max(items.length - columns, 0));
  return <section className="store-section shelf">
    <SectionHeading title={title} to={to} />
    <div className="shelf-content"><ProductGrid items={items.slice(start, start + columns)} columns={columns} {...actions} /></div>
    {count > 1 && <div className="shelf-controls">
      <button type="button" aria-label={`Previous ${title}`} onClick={() => setPage((position + count - 1) % count)}>
        <Icon name="chevronLeft" size={18} />
      </button>
      {Array.from({ length: count }, (_, index) => <button className="shelf-dot" type="button" key={index}
        aria-current={index === position ? 'true' : undefined} aria-label={`${title}, page ${index + 1}`}
        onClick={() => setPage(index)} />)}
      <button type="button" aria-label={`Next ${title}`} onClick={() => setPage((position + 1) % count)}>
        <Icon name="chevronRight" size={18} />
      </button>
    </div>}
  </section>;
}

const audio = [
  ['Over-Ear', 'headphones-over-ear.webp'], ['On-Ear', 'headphones-on-ear.webp'],
  ['Sports & Fitness', 'headphones-sports.webp'], ['Bluetooth Headphones', 'headphones-bluetooth.webp'],
];

function AudioOffers() {
  const to = shopURL({ category: 'headphones' });
  return <section className="store-section"><SectionHeading title="Headphones" to={to} />
    <div className="audio-grid">
      <article className="audio-feature"><img src={imagePath('headphones-buds.webp')} alt="" loading="lazy" />
        <div><p>Now in moon gray</p><h3>Beats<br />Studio Buds</h3>
          <a href="/product/beats-studio-buds" className="text-link">Shop Now</a></div>
      </article>
      {audio.map(([label, image]) => <a className="audio-tile" key={label} href={to}>
        <strong>{label}</strong><img src={imagePath(image)} alt="" loading="lazy" />
      </a>)}
    </div>
  </section>;
}

function CatalogNotice({ catalogReady, catalogError, loadProducts }) {
  if (catalogError) return <div className="catalog-notice" role="alert"><p>{catalogError}</p>
    <button type="button" className="button button-outline" onClick={loadProducts}>Try Again</button></div>;
  if (!catalogReady) return <p className="catalog-notice" role="status">Loading products…</p>;
  return null;
}

export function Home({ products, ...actions }) {
  const best = featuredIds.map((id) => products.find((product) => product.id === id)).filter(Boolean);
  const top = [...best, ...products.filter(({ id }) => !featuredIds.includes(id))].slice(0, 8);
  const televisions = products.filter((product) => product.category === 'televisions');
  const deals = ['chromebook', 'ps5', 'apple-watch-3', 'canon-camera']
    .map((id) => products.find((product) => product.id === id)).filter(Boolean);
  return <>
    <div className="container homepage">
      <Hero />
      <Benefits />
      <CategoryTiles />
      <CatalogNotice {...actions} />
      <Shelf title="Top Selling Products" items={top} to={shopURL({ collection: 'popular' })} {...actions} />
    </div>
    <div className="info-bar"><div className="container">
      <span>{freeShippingMessage}</span>
      <a className="text-link" href="/shop">Shop Now</a>
    </div></div>
    <div className="container homepage">
      <AudioOffers />
      <Shelf title="TV & Home Theatre" items={televisions} columns={5}
        to={shopURL({ category: 'televisions' })} {...actions} />
    </div>
    {!!deals.length && <section className="deals-section">
      <div className="container deals-inner">
        <div><h2>Top Deals Of The Day</h2><p>Save on some of our most popular products.</p>
          <a className="button button-white" href={shopURL({ collection: 'deals' })}>View All Deals</a></div>
        <ProductGrid items={deals} {...actions} />
      </div>
    </section>}
  </>;
}

const collectionTitles = { deals: 'Deal of the Day', sale: 'Hot Deals', popular: 'Best Sellers', newest: 'New Arrivals' };
const sorts = [
  ['featured', 'Featured'], ['popular', 'Most Popular'], ['newest', 'Newest Arrivals'],
  ['price-asc', 'Price: Low to High'], ['price-desc', 'Price: High to Low'], ['name', 'Product Name'],
];
const ordering = {
  popular: (a, b) => Number(b.featured) - Number(a.featured) || b.reviews - a.reviews,
  newest: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)),
  'price-asc': (a, b) => a.price - b.price,
  'price-desc': (a, b) => b.price - a.price,
  name: (a, b) => a.name.localeCompare(b.name),
  featured: (a, b) => Number(b.featured) - Number(a.featured),
};

function CatalogBanner() {
  return <section className="catalog-banner">
    <img src={imagePath('shop-banner.webp')} alt="" fetchPriority="high" />
    <div><h1>Save up to {money(usdCentsToWon(13_000))} on select laptops.</h1>
      <p>All kinds of products in one place. Explore offers on computers and accessories.</p>
      <a href={shopURL({ category: 'computers' })} className="button">Shop Deals</a></div>
  </section>;
}

export function Catalog({ products, query, navigate, ...actions }) {
  const category = query.get('category') || '';
  const collection = query.get('collection') || '';
  const text = query.get('q') || '';
  const brand = query.get('brand') || '';
  const sort = query.get('sort') || (ordering[collection] ? collection : 'featured');
  const filtered = Boolean(category || collection || text || brand);
  const base = { category, collection, q: text, brand, sort: query.get('sort') };
  const productsInScope = products.filter((product) => {
    const term = text.toLowerCase();
    return (!category || product.category === category)
      && (collection !== 'deals' || product.deal)
      && (collection !== 'sale' || product.originalPrice > product.price)
      && (!text || [product.name, product.brand, categoryLabel(product.category)]
        .some((value) => value?.toLowerCase().includes(term)));
  });
  const brands = [...new Set(productsInScope.map((product) => product.brand).filter(Boolean))].sort();
  const results = productsInScope.filter((product) => !brand || product.brand === brand).sort(ordering[sort] || ordering.featured);
  const perPage = 15;
  const pageCount = Math.max(1, Math.ceil(results.length / perPage));
  const page = Math.max(1, Math.min(pageCount, Number.parseInt(query.get('page'), 10) || 1));
  const title = text ? `Results for “${text}”` : categoryLabel(category) || collectionTitles[collection] || 'All Products';
  return <>
    <CategoryStrip />
    <div className="container shop-page">
      <Breadcrumb items={[[filtered ? 'Shop' : title, filtered ? '/shop' : null], ...(filtered ? [[title]] : [])]} />
      {!filtered && <>
        <CatalogBanner />
        <CategoryTiles />
        <section className="store-section"><SectionHeading title="Shop by Brand" />
          <div className="brand-chips">{brands.filter((name) => ['Apple', 'Samsung', 'Sony', 'LG', 'ASUS', 'Lenovo', 'Dell', 'HP'].includes(name))
            .map((name) => <a href={shopURL({ brand: name })} key={name}>{name}</a>)}</div>
        </section>
        <Shelf title="Top Selling Products" columns={6}
          items={['acer-aspire-i5', 'acer-nitro', 'surface-laptop', 'acer-aspire-i7', 'asus-vivobook', 'asus-rog']
            .map((id) => products.find((product) => product.id === id)).filter(Boolean)}
          to={shopURL({ collection: 'popular' })} {...actions} />
      </>}
      <section className="catalog-results">
        {filtered ? <h1>{title}</h1> : <h2>{title}</h2>}
        <div className="catalog-toolbar">
          <span>{actions.catalogReady ? `${results.length} product${results.length === 1 ? '' : 's'}` : 'Products'}</span>
          <div>
            <label>Category<select value={category} onChange={(event) => navigate(shopURL({ ...base, category: event.target.value, brand: '' }))}>
              <option value="">All Categories</option>
              {categories.map((item) => <option key={item.name} value={item.name}>{item.short}</option>)}
            </select></label>
            <label>Brand<select value={brand} onChange={(event) => navigate(shopURL({ ...base, brand: event.target.value }))}>
              <option value="">All Brands</option>
              {brands.map((name) => <option key={name}>{name}</option>)}
            </select></label>
            <label>Sort by<select value={sort} onChange={(event) => navigate(shopURL({ ...base, sort: event.target.value }))}>
              {sorts.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select></label>
          </div>
        </div>
        <CatalogNotice {...actions} />
        {actions.catalogReady && (results.length
          ? <ProductGrid items={results.slice((page - 1) * perPage, page * perPage)} columns={5} {...actions} />
          : <div className="empty-state"><Icon name="search" size={45} /><h2>No products found</h2>
            <p>Try another search or browse the full catalog.</p><a className="button" href="/shop">See All Products</a></div>)}
        {pageCount > 1 && <nav className="pagination" aria-label="Catalog pages">
          {Array.from({ length: pageCount }, (_, index) => <a aria-current={page === index + 1 ? 'page' : undefined}
            href={shopURL({ ...base, page: index ? index + 1 : '' })} key={index}>{index + 1}</a>)}
        </nav>}
      </section>
    </div>
  </>;
}

export function Detail({ id, products, ...actions }) {
  const [image, setImage] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [tab, setTab] = useState('description');
  const product = products.find((item) => item.id === id);
  if (!product) return <div className="container empty-page"><Breadcrumb items={[[ 'Shop', '/shop' ], [ 'Product' ]]} />
    <CatalogNotice {...actions} />
    {actions.catalogReady && <div className="empty-state"><h1>Product not found</h1><a href="/shop" className="button">Browse Shop</a></div>}
  </div>;
  const images = [...new Set([product.image, ...(product.images || [])].filter(Boolean))];
  const related = products.filter((item) => item.id !== id && item.category === product.category).slice(0, 5);
  const alsoLike = products.filter((item) => item.category !== product.category && item.featured).slice(0, 4);
  const stock = Math.min(99, product.stock);
  const isSaved = actions.saved.includes(id);
  return <>
    <CategoryStrip />
    <div className="container detail-page">
      <Breadcrumb items={[[ 'Shop', '/shop' ], [categoryLabel(product.category), shopURL({ category: product.category })], [product.name]]} />
      <section className="detail-top">
        <div className="detail-gallery">
          <div className="detail-main-image"><ProductPhoto key={image || product.image}
            product={{ ...product, image: image || product.image }} loading="eager" /></div>
          {images.length > 1 && <div className="detail-thumbs">
            {images.map((url, index) => <button key={url} type="button" aria-label={`View product image ${index + 1}`}
              aria-pressed={(image || product.image) === url} onClick={() => setImage(url)}><img src={url} alt="" /></button>)}
          </div>}
        </div>
        <div className="detail-info">
          <p className="product-brand">{product.brand}</p><h1>{product.name}</h1><Rating product={product} />
          <div className="detail-purchase">
            <div className="price-row"><strong>{money(product.price)}</strong>
              {product.originalPrice > product.price && <del>{money(product.originalPrice)}</del>}</div>
            <p>{product.description}</p>
            <div className={stock ? 'availability' : 'availability unavailable'}>{stock ? <><Icon name="check" size={17} /> In Stock</> : 'Out of Stock'}</div>
            <div className="detail-cta">
              {stock > 0 && <div className="quantity-stepper">
                <button type="button" aria-label="Decrease quantity" disabled={quantity <= 1}
                  onClick={() => setQuantity((current) => current - 1)}>−</button>
                <output aria-live="polite">{Math.min(quantity, stock)}</output>
                <button type="button" aria-label="Increase quantity" disabled={quantity >= stock}
                  onClick={() => setQuantity((current) => current + 1)}>+</button>
              </div>}
              <button className="button" type="button" disabled={!stock}
                onClick={() => actions.addToCart(product, Math.min(quantity, stock))}>Add to Cart</button>
              <button className={isSaved ? 'detail-wish is-saved' : 'detail-wish'} type="button" aria-pressed={isSaved}
                aria-label={isSaved ? 'Remove from wishlist' : 'Save to wishlist'} onClick={() => actions.toggleSaved(id)}>
                <Icon name="heart" size={20} filled={isSaved} /></button>
            </div>
            <p>Category <a href={shopURL({ category: product.category })}>{categoryLabel(product.category)}</a></p>
          </div>
          <div className="detail-benefits"><Icon name="truck" size={24} /><span>{freeShippingMessage}</span></div>
        </div>
      </section>
      <section className="detail-tabs">
        <div role="tablist" aria-label="Product information">{[['description', 'Description'], ['specs', 'Specifications'], ['reviews', 'Reviews']].map(([name, label]) => (
          <button key={name} type="button" id={`tab-${name}`} role="tab" aria-selected={tab === name}
            aria-controls="product-panel" onClick={() => setTab(name)}>{label}</button>
        ))}</div>
        <div id="product-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="tab-panel">
          {tab === 'description' && <p>{product.description}</p>}
          {tab === 'specs' && <dl><div><dt>Brand</dt><dd>{product.brand || 'Zenmart'}</dd></div>
            <div><dt>Category</dt><dd>{categoryLabel(product.category)}</dd></div>
            <div><dt>SKU</dt><dd>{product.sku || id}</dd></div>
            {Object.entries(product.specs || {}).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
          {tab === 'reviews' && <Rating product={product} />}
        </div>
      </section>
      <Shelf title="Related Products" items={related} columns={5} to={shopURL({ category: product.category })} {...actions} />
      <Shelf title="You May Also Like" items={alsoLike} to="/shop" {...actions} />
    </div>
  </>;
}

export function Saved({ products, ...actions }) {
  const available = products.filter((item) => actions.saved.includes(item.id));
  return <div className="container saved-page"><Breadcrumb items={[[ 'Wishlist' ]]} /><h1>My Wishlist</h1>
    <CatalogNotice {...actions} />
    {actions.catalogReady && (available.length
      ? <ProductGrid items={available} {...actions} />
      : <div className="empty-state"><Icon name="heart" size={44} /><h2>Your wishlist is empty</h2>
        <a href="/shop" className="button">Browse Shop</a></div>)}
  </div>;
}

const aboutColumns = [
  ['about-vr.webp'], ['about-cleaning.webp', 'about-gamer.webp'], ['about-laptop.webp'], ['about-tv.webp', 'about-vacuum.webp'],
];

export function About() {
  return <div className="container about-page">
    <Breadcrumb items={[[ 'About Us' ]]} />
    <div className="about-collage">{aboutColumns.map((column) => <div key={column[0]}>
      {column.map((image) => <img key={image} src={imagePath(image)} alt="" />)}
    </div>)}</div>
    <div className="about-content">
      <section><h1>About Our Store</h1><p className="about-lead">Zenmart brings together everyday technology for your home, work, and entertainment.</p>
        <p>Explore computers, phones, audio, home theater, gaming, and smart home products in one place. Browse by category, save products to your wishlist, and follow your orders from your account.</p>
        <div className="about-mission"><div><h2>Our Mission</h2><p>Make it easier to find the right technology for the way you live.</p></div>
          <div><h2>Our Vision</h2><p>Offer a simple shopping experience from the first search through delivery.</p></div></div>
      </section>
      <section className="about-team"><h2>Meet Our Leaders</h2><div>
        {[[ 'annette', 'Annette Black' ], [ 'theresa', 'Theresa Webb' ], [ 'eleanor', 'Eleanor Pena' ], [ 'jane', 'Jane Cooper' ]]
          .map(([key, name]) => <figure key={key}><img src={imagePath(`about-${key}.webp`)} alt="" loading="lazy" /><figcaption>{name}</figcaption></figure>)}
      </div></section>
      <section><h2>Why Should You Choose Us</h2><Benefits /></section>
    </div>
  </div>;
}

const help = [
  ['shipping', 'How much does shipping cost?', `Standard shipping is ${money(shippingFor(0))}. ${freeShippingMessage}`],
  ['payments', 'Which payment methods are available?', 'You can pay when your order is delivered.'],
  ['orders-help', 'Where can I see the status of my order?', 'Sign in and open Orders to see the latest status and your receipt.'],
  ['returns', 'How do I request a return or exchange?', 'Use the contact form and include your order number so we can look up the order.'],
];

export function Contact() {
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState(null);
  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setSending(true);
    setFeedback(null);
    try {
      await api('/api/contact', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
      form.reset();
      setFeedback({ message: 'Your message has been received.' });
    } catch (error) {
      setFeedback({ error: true, message: error.message });
    } finally {
      setSending(false);
    }
  }
  return <div className="contact-page">
    <div className="contact-map"><img src={imagePath('contact-map.webp')} alt="Map shown in the Zenmart contact design" /></div>
    <div className="container">
      <section className="contact-columns">
        <div><h1>Get in touch with us today</h1><p>Questions about a product or an order? We can help.</p>
          <a className="footer-contact" href="tel:+11234567890"><Icon name="phone" size={30} />
            <span><strong>Monday-Friday: 08am-9pm</strong><br />+(1) 123 456 7890</span></a>
          <a className="footer-contact" href="mailto:support@zenmart.com"><Icon name="mail" size={30} />
            <span><strong>Need help with your order?</strong><br />support@zenmart.com</span></a>
        </div>
        <form className="contact-form" onSubmit={submit}>
          <h2>Send us a message</h2>
          <div><label>Name<input name="name" required maxLength={100} autoComplete="name" /></label>
            <label>Email<input name="email" type="email" required maxLength={254} autoComplete="email" /></label></div>
          <label>Subject<input name="subject" required maxLength={140} /></label>
          <label>Message<textarea name="message" rows={6} required maxLength={2000} /></label>
          {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'form-error' : 'form-success'}>{feedback.message}</p>}
          <button className="button" type="submit" disabled={sending}>{sending ? 'Sending…' : 'Send Message'}</button>
        </form>
      </section>
      <section id="faq" className="faq"><h2>Frequently Asked Questions</h2>
        {help.map(([key, question, answer]) => <details key={key} id={key}><summary>{question}</summary><p>{answer}</p></details>)}
      </section>
    </div>
  </div>;
}
