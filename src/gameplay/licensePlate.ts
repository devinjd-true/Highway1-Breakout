import * as THREE from 'three';

const plateCache = new Map<string, THREE.CanvasTexture>();

/**
 * Generates a crisp high-resolution 512x256 California DMV white license plate texture.
 * Red cursive "California" header, dark navy blue alphanumeric registration,
 * DEC / 26 corner registration decals, mounting bolts, and CA EXEMPT CHP variant.
 */
export function createCaliforniaPlateTexture(
  plateText: string,
  isExempt = false
): THREE.CanvasTexture {
  const key = `${isExempt ? 'EX' : 'STD'}:${plateText.toUpperCase()}`;
  const cached = plateCache.get(key);
  if (cached) return cached;

  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Softer embossed off-white matte aluminum background (prevents sunlight washout)
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#e8ecf2');
  bg.addColorStop(0.52, '#dfe5ed');
  bg.addColorStop(1, '#ced6e0');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Outer stamped aluminum rim + deeper inner navy pinstripe
  ctx.strokeStyle = '#7e8896';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, w - 10, h - 10);
  ctx.strokeStyle = '#142a5c';
  ctx.lineWidth = 5;
  ctx.strokeRect(16, 16, w - 32, h - 32);

  if (!isExempt) {
    // Left orange month sticker (DEC)
    ctx.fillStyle = '#dc5216';
    ctx.fillRect(28, 28, 66, 38);
    ctx.strokeStyle = '#9e3406';
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 28, 66, 38);
    ctx.fillStyle = '#f8f9fc';
    ctx.font = 'bold 20px "Inter", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('DEC', 61, 47);

    // Right blue/gold year sticker (26)
    ctx.fillStyle = '#144496';
    ctx.fillRect(w - 94, 28, 66, 38);
    ctx.strokeStyle = '#0a2962';
    ctx.lineWidth = 2;
    ctx.strokeRect(w - 94, 28, 66, 38);
    ctx.fillStyle = '#ffd24a';
    ctx.font = 'bold 22px "Inter", Arial, sans-serif';
    ctx.fillText('26', w - 61, 47);

    // Bottom subtle DMV URL tagline
    ctx.fillStyle = '#0c1e52';
    ctx.font = 'bold 18px "Inter", Arial, sans-serif';
    ctx.fillText('dmv.ca.gov', w / 2, 229);
  } else {
    // CHP / California Government exempt marking
    ctx.fillStyle = '#0c1e52';
    ctx.font = '900 28px "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('CA EXEMPT', w / 2, 227);
  }

  // Iconic California red cursive header
  ctx.fillStyle = '#b40f1d';
  ctx.font = 'italic bold 66px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('California', w / 2, 60);

  // Subtle embossed drop shadow for alphanumeric characters
  const text = plateText.toUpperCase();
  ctx.fillStyle = 'rgba(10, 22, 56, 0.28)';
  ctx.font = '900 120px "Barlow Condensed", "Arial Narrow", Impact, sans-serif';
  ctx.fillText(text, w / 2 + 2.5, 160 + 3);

  // Bold deep California DMV navy-blue characters
  ctx.fillStyle = '#0c1e52';
  ctx.fillText(text, w / 2, 160);

  // Four metallic mounting bolts with specular highlights
  for (const [bx, by] of [
    [136, 30],
    [w - 136, 30],
    [136, h - 30],
    [w - 136, h - 30],
  ]) {
    ctx.fillStyle = '#5c6573';
    ctx.beginPath();
    ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#9aa3b0';
    ctx.beginPath();
    ctx.arc(bx - 1.5, by - 1.5, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#dde3ec';
    ctx.beginPath();
    ctx.arc(bx - 2.2, by - 2.2, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  plateCache.set(key, tex);
  return tex;
}

const RANDOM_CA_PLATES = [
  '8KLM492',
  '9RJV218',
  '7TXQ804',
  '8BNC517',
  '9WPD663',
  '7HGS341',
  '8ZMR925',
  '9FKA108',
];

export function getTrafficPlate(index: number): string {
  return RANDOM_CA_PLATES[index % RANDOM_CA_PLATES.length];
}
