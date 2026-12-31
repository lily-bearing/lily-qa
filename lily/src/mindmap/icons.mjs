// Self-contained local SVG vector icon paths (24x24 viewBox, zero external dependencies)
export const ICON_PATHS = Object.freeze({
  target: 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 4a6 6 0 1 0 6 6 6 6 0 0 0-6-6Zm0 4a2 2 0 1 0 2 2 2 2 0 0 0-2-2Z',
  shield: 'M12 2 4 5v6c0 5.5 3.4 9.7 8 11 4.6-1.3 8-5.5 8-11V5l-8-3Z',
  warning: 'M12 3 2 20h20L12 3Zm0 5v5m0 3h.01',
  'check-circle': 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm-1.5 13.5-3.5-3.5 1.4-1.4 2.1 2.1 4.8-4.8 1.4 1.4-6.2 6.2Z',
  filter: 'M3 5h18l-7 8v6l-4-2v-4L3 5Z',
  gauge: 'M12 4a9 9 0 0 0-9 9c0 2.4.9 4.5 2.5 6h13c1.6-1.5 2.5-3.6 2.5-6a9 9 0 0 0-9-9Zm0 9 4-4',
  activity: 'M2 12h4l3-7 4 14 3-7h6',
  'git-branch': 'M6 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm0 12a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm12-8a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM6 8v8m12-4c0 3-4 4-12 4',
  lock: 'M7 11V7a5 5 0 0 1 10 0v4M5 11h14v10H5V11Z',
  code: 'M8 7 3 12l5 5M16 7l5 5-5 5M14 5l-4 14',
  layers: 'M12 3 2 8l10 5 10-5-10-5ZM2 13l10 5 10-5M2 17l10 5 10-5',
  zap: 'M13 2 4 14h7l-1 8 9-12h-7l1-8Z',
  bug: 'M9 9h6v7a3 3 0 0 1-6 0V9Zm1-4h4v4h-4V5ZM4 11h5m6 0h5M5 15h4m6 0h4',
  globe: 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 0c-3 3-3 17 0 20m0-20c3 3 3 17 0 20M2 12h20',
  image: 'M4 5h16v14H4V5Zm3 11 3.5-4 2.5 3 2-2.5 3 3.5H7Z',
  search: 'M11 4a7 7 0 1 0 4.9 12l4.1 4.1 1.4-1.4-4.1-4.1A7 7 0 0 0 11 4Z',
  database: 'M12 3c-4.4 0-8 1.3-8 3v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6c0-1.7-3.6-3-8-3Zm0 6c-4.4 0-8-1.3-8-3m16 6c0 1.7-3.6 3-8 3s-8-1.3-8-3',
  cpu: 'M7 7h10v10H7V7Zm2-5v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  sparkles: 'M12 2l1.8 5.2L19 9l-5.2 1.8L12 16l-1.8-5.2L5 9l5.2-1.8L12 2Zm6 13 .9 2.6L21.5 18.5l-2.6.9L18 22l-.9-2.6-2.6-.9 2.6-.9.9-2.6Z',
  clipboard: 'M8 4h8v3H8V4ZM5 6h3v1h8V6h3v15H5V6Z',
  compass: 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm3.5 6.5-2 5.5-5.5 2 2-5.5 5.5-2Z',
  flame: 'M12 2c2 4 6 6 6 11a6 6 0 0 1-12 0c0-3 1.8-5.5 3.2-7.2.4 1.6 1.5 2.4 2.8 2.2-.8-1.8-.9-3.9 0-6Z',
  clock: 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm0 5v5l3.5 2',
  key: 'M7 14a4 4 0 1 1 3.9-5H21v3h-2v2h-2v-2h-6.1A4 4 0 0 1 7 14Z',
});

export function isKnownIcon(name) {
  return Object.prototype.hasOwnProperty.call(ICON_PATHS, String(name || '').toLowerCase());
}

export function getIconPath(name) {
  return ICON_PATHS[String(name || '').toLowerCase()] || null;
}
