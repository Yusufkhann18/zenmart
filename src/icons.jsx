const drawings = {
  search: <><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></>,
  menu: <><path d="M3 5h18M8 12h13M3 19h18"/><path d="M3 12h.01"/></>,
  chevronDown: <path d="m6 9 6 6 6-6"/>,
  chevronRight: <path d="m9 6 6 6-6 6"/>,
  chevronLeft: <path d="m15 6-6 6 6 6"/>,
  heart: <path d="M20.8 4.8a5.6 5.6 0 0 0-7.9 0l-.9.9-.9-.9a5.6 5.6 0 0 0-7.9 7.9l.9.9L12 21.5l7.9-7.9.9-.9a5.6 5.6 0 0 0 0-7.9Z"/>,
  user: <><circle cx="12" cy="7" r="3.5"/><path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2Z"/></>,
  cart: <><path d="M2 3h3l3 12h10l3-8H6"/><circle cx="9" cy="20" r="1.2"/><circle cx="17" cy="20" r="1.2"/></>,
  truck: <><path d="M1.5 5.5H15V17H6m9-8h4l3 4v4h-3m-4 0h-1M1.5 9H8m-7 4h4"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></>,
  returns: <><path d="M3 12a9 9 0 1 1 2.5 6.2M3 12V6m0 6h6m3-5v5l3 2"/><path d="M12 3v1m0 16v1m8-9h1"/></>,
  headset: <><path d="M3 14v-3a9 9 0 0 1 18 0v3m-4 5c0 2.5-3 3-5 3"/><rect x="2.5" y="11.5" width="4.5" height="7" rx="1.5"/><rect x="17" y="11.5" width="4.5" height="7" rx="1.5"/></>,
  credit: <><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 9h20M6 15h4m2 0h2"/></>,
  phone: <path d="M7 3H4a1 1 0 0 0-1 1c0 9.4 7.6 17 17 17a1 1 0 0 0 1-1v-3l-5-2-1.5 2a13 13 0 0 1-7.5-7.5L9 8 7 3Z"/>,
  mail: <><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></>,
  star: <path d="m12 2.5 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9 2.9-5.9Z"/>,
  check: <path d="m5 12 4 4L19 6"/>,
  close: <path d="m5 5 14 14M19 5 5 19"/>,
  filter: <path d="M3 6h18M6 12h12m-9 6h6"/>,
  box: <><path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm-9 5 9 5 9-5m-9 5v10m-4.5-17.5 9 5V14"/></>,
  pin: <><path d="M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.4"/></>,
  external: <path d="M13 4h7v7m0-7-9 9m7 1v6H4V6h6"/>,
};

export function Icon({ name, size = 24, className, filled = false }) {
  return (
    <svg aria-hidden="true" className={className} width={size} height={size}
      viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      {drawings[name]}
    </svg>
  );
}
