// Bộ icon SVG của Xu (nét 1.8, lưới 24). Dữ liệu vẫn giữ emoji; UI chỉ tra theo id.
const P = {
  // danh mục chi
  food: '<path d="M3 11h18a9 9 0 0 1-18 0z"/><path d="M8 3v4M12 3v4M16 3v4"/>',
  move: '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M9 17h6l1-6-2-5h-3M16 11H9l-3 3"/>',
  shop: '<path d="M5 8h14l-1 13H6z"/><path d="M9 10V6a3 3 0 0 1 6 0v4"/>',
  bill: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.5.4.5 1 .5 2.1h6c0-1.1 0-1.7.5-2.1A6 6 0 0 0 12 3z"/>',
  fun: '<rect x="2" y="7" width="20" height="11" rx="5.5"/><path d="M7 10.5v4M5 12.5h4M16 11h.01M18 14h.01"/>',
  health: '<path d="M12 20s-8-4.6-8-10.5A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.5C20 15.400 12 20 12 20z"/><path d="M7 12.500h3l1.500-2.500 2 4 1-1.500h2.500"/>',
  other: '<rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.500" y="4" width="6.500" height="6.500" rx="2"/><rect x="4" y="13.500" width="6.500" height="6.500" rx="2"/><rect x="13.500" y="13.500" width="6.500" height="6.500" rx="2"/>',
  // danh mục thu
  salary: '<rect x="3" y="7" width="18" height="13" rx="3"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 12.500h18"/>',
  bonus: '<path d="M12 3l2.700 5.600 6.100.8-4.500 4.200 1.100 6-5.400-3-5.400 3 1.100-6-4.500-4.200 6.100-.8z"/>',
  invest: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  side: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8S10.500 3 8 4s0 4 4 4zM12 8s1.500-5 4-4 0 4-4 4z"/>',
  income_other: '<ellipse cx="9" cy="7" rx="6" ry="3"/><path d="M3 7v5c0 1.700 2.700 3 6 3M3 12v4c0 1.700 2.700 3 6 3"/><ellipse cx="15.500" cy="14" rx="5.500" ry="2.800"/><path d="M10 14v4c0 1.500 2.500 2.800 5.500 2.800S21 19.500 21 18v-4"/>',
  transfer: '<path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4"/>',
  // ví
  cash: '<rect x="2" y="6" width="20" height="12" rx="2.500"/><circle cx="12" cy="12" r="2.800"/><path d="M6 10v4M18 10v4"/>',
  bank: '<path d="M3 9l9-6 9 6zM5 9v9M10 9v9M14 9v9M19 9v9M3 21h18"/>',
  card: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20M6 15h4"/>',
  ewallet: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  piggy: '<path d="M5 11a7 6 0 0 1 9-4l4-2v4l2 2v4h-2l-2 2v3h-3v-2h-3v2H7v-3a6 6 0 0 1-2-6z"/><path d="M16 11h.01M5 11H3"/>',
  vault: '<rect x="3" y="3" width="18" height="17" rx="3"/><circle cx="12" cy="11.500" r="3.500"/><path d="M12 8v1.500M12 13.500V15M7 20v2M17 20v2"/>',
  wallet: '<path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11v3"/><path d="M16 13.500h.01"/>',
  // giao diện
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  pencil: '<path d="M4 20l1-4L16.500 4.500a2.100 2.100 0 0 1 3 3L8 19z"/><path d="M14 7l3 3"/>',
  down: '<path d="M7 10l5 5 5-5"/>',
  left: '<path d="M15 6l-6 6 6 6"/>',
  right: '<path d="M9 6l6 6-6 6"/>',
  swap: '<path d="M8 20V4M4 8l4-4 4 4M16 4v16M12 16l4 4 4-4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.500l3 3 5-6"/>',
  warn: '<path d="M12 4L2.500 20h19z"/><path d="M12 10v4M12 17h.01"/>',
  undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 0 12"/>',
  box: '<rect x="3" y="4" width="18" height="5" rx="1.500"/><path d="M5 9v11h14V9M10 13h4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.500-3.500"/>',
  chart: '<path d="M4 20V11M10 20V4M16 20v-7M22 20H2"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12h.01"/>',
  flame: '<path d="M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-2 1-3.500 2-4.500.2 1.500 1 2.500 2 2.500 0-4 0-6 2-9z"/>',
};

export function icon(name, cls = '') {
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.other}</svg>`;
}
