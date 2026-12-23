// iGo's own icon: favicon, Home Screen icon and the logo inside the app.
// The default comes from assets/icons; a picture you choose in Settings replaces it.
export const DEFAULT_ICON = 'assets/icons/apple-touch-icon.png?v=2';
export const brand = { icon: DEFAULT_ICON };

export const validIcon = u => typeof u === 'string' && /^(https:\/\/|data:image\/)/.test(u);

export function applyBrand(url) {
  const custom = validIcon(url) ? url : '';
  brand.icon = custom || DEFAULT_ICON;
  const set = (rel, href) => { const l = document.querySelector(`link[rel="${rel}"]`); if (l && l.getAttribute('href') !== href) l.setAttribute('href', href); };
  set('icon', custom || 'assets/icons/favicon.png');
  set('apple-touch-icon', brand.icon); // Safari reads this when you tap Add to Home Screen
  document.querySelectorAll('img[data-brand]').forEach(i => { i.src = brand.icon; });
}

// Any picture → a full square without see-through parts (iPhone icons can't be transparent; iOS rounds the corners itself)
export async function squareIcon(file, size = 1024) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That file is not a picture this browser can open.')); i.src = url; });
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d', { willReadFrequently: true });
    const s = Math.min(img.naturalWidth, img.naturalHeight) || size;
    const paint = () => x.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    paint();
    // see-through corners take the colour found just inside the left edge
    const [r, g, b, a] = x.getImageData(Math.round(size * 0.04), Math.round(size / 2), 1, 1).data;
    x.globalCompositeOperation = 'destination-over';
    x.fillStyle = a > 200 ? `rgb(${r},${g},${b})` : '#000';
    x.fillRect(0, 0, size, size);
    return await new Promise((res, rej) => c.toBlob(v => (v ? res(v) : rej(new Error('Could not prepare the picture.'))), 'image/jpeg', 0.92));
  } finally {
    URL.revokeObjectURL(url);
  }
}
