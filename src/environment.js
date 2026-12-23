const BROWSER_PATTERNS = [
  ['Edge', /\bEdg(?:e|A|iOS)?\/(\d+)/],
  ['Opera', /\bOPR\/(\d+)/],
  ['Samsung Internet', /\bSamsungBrowser\/(\d+)/],
  ['Firefox', /\b(?:Firefox|FxiOS)\/(\d+)/],
  ['Chrome iOS', /\bCriOS\/(\d+)/],
  ['Chromium', /\bChrome\/(\d+).*\bElectron\//],
  ['Chrome', /\bChrome\/(\d+)/],
  ['Safari', /\bVersion\/(\d+).*\bSafari\//],
];

export function parseBrowser(nav) {
  for (const [name, pattern] of BROWSER_PATTERNS) {
    const match = pattern.exec(nav.userAgent || '');
    if (match) return { name: name === 'Chrome' && nav.brave ? 'Brave' : name, major: Number(match[1]) };
  }
  return { name: 'Unknown', major: 0 };
}

export async function readPowerState(nav) {
  try {
    const battery = await nav.getBattery();
    return { source: battery.charging ? 'external' : 'battery', pct: Math.round(battery.level * 100) };
  } catch {
    return { source: 'unknown', pct: null };
  }
}

const REAL_GPU = /nvidia|geforce|quadro|rtx|gtx|radeon|amd|intel|arc|iris|uhd|hd graphics|adreno|mali|immortalis|apple|powervr|xclipse|tegra|virgl|llvmpipe/i;

/** Turns a raw WebGL renderer string into a short chip name, whichever browser wrote it. */
export function cleanGpuName(raw, vendor = '') {
  if (!raw) return { name: 'GPU Masked (Privacy Shield)', isMasked: true };
  if (/swiftshader/i.test(raw)) return { name: 'SwiftShader Software GPU', isMasked: false };

  // Firefox reports a common GPU of the same family instead of the real one, and says so.
  const similar = /,\s*or similar\s*$/i;
  let s = raw.trim().replace(similar, '');
  const angle = s.match(/^ANGLE\s*\([^,]+,\s*(.+)\)$/i);
  if (angle) s = angle[1].replace(/,\s*(?:OpenGL|Direct3D|Vulkan|Metal|D3D|Unspecified)[^,]*$/i, '');
  s = s
    .replace(/^ANGLE Metal Renderer:\s*/i, '')
    .replace(/Direct3D\d+.*$/i, '')
    .replace(/\(0x[0-9A-Fa-f]+\)/g, '')
    .replace(/\((?:TM|R|C)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const isReal = REAL_GPU.test(`${s} ${vendor}`);
  if (/\bbrave\b/i.test(raw) && !isReal) return { name: 'GPU Masked (Brave Shields)', isMasked: true };
  if (!isReal && /^(mozilla|webkit|webkit webgl|webgl|generic|unknown)$/i.test(s)) {
    return { name: 'GPU Masked (Privacy Shield)', isMasked: true };
  }
  const name = s.slice(0, 44) || 'WebGL 2.0 GPU';
  return { name: similar.test(raw) ? `${name} or similar` : name, isMasked: false };
}
