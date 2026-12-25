// Line icons, the same set as ARZU v17 (24×24, drawn with the current text colour).
const PATHS = {
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4 M12 17h.01',
  pen: 'M4 20h4L20 8l-4-4L4 16v4 M14 6l4 4',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  check: 'M12 2l9 4v6c0 6-9 10-9 10S3 18 3 12V6l9-4z M8 12l3 3 5-6',
  calendar: 'M8 2v4 M16 2v4 M3 10h18 M3 4h18v17H3z',
  file: 'M14 2H5v20h14V7l-5-5z M14 2v6h5 M8 12h8 M8 16h6',
  wallet: 'M20 8V5H4a2 2 0 0 0 0 4h16v11H4a2 2 0 0 1-2-2V7 M16 12h6v5h-6z',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4V7 M3 7l9 4 9-4 M12 11v10 M8 5l9 4',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 4a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.87',
  settings: 'M4 7h16 M4 17h16 M8 4v6 M16 14v6',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  close: 'M6 6l12 12 M6 18L18 6',
  logout: 'M9 4H4v16h5 M10 12h11 M17 8l4 4-4 4',
  moon: 'M20.8 13a9 9 0 1 1-9.8-9.8 7 7 0 0 0 9.8 9.8z',
  sun: 'M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5L19 19 M5 19l1.5-1.5 M17.5 6.5L19 5 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 16v5h16v-5',
  key: 'M15 7a4 4 0 1 1-3.9 4.9L3 20v-3h3v-3h3l2.1-2.1A4 4 0 0 1 15 7z M16 9h.01',
  expand: 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5',
  camera: 'M3 7h4l2-3h6l2 3h4v14H3V7 M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  copy: 'M8 8h12v12H8z M16 8V4H4v12h4',
  minus: 'M5 12h14',
  plus: 'M12 5v14 M5 12h14',
  chevron: 'M6 9l6 6 6-6',
  trash: 'M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3',
  search: 'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14z M21 21l-5-5',
  inbox: 'M3 13h5l2 3h4l2-3h5 M5 5h14l2 8v6H3v-6l2-8z',
  home: 'M3 11l9-8 9 8 M5 10v10h14V10 M10 20v-6h4v6',
  factory: 'M3 21V10l6 4v-4l6 4V6l6 4v11z M3 21h18 M8 17h2 M14 17h2',
  cart: 'M3 4h2l2.4 11h11.2L21 8H6.2 M9 20h.01 M18 20h.01',
  book: 'M4 4h11a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3V4z M4 17a3 3 0 0 1 3-3h11',
  tag: 'M3 12V4h8l10 10-8 8L3 12z M7.5 8.5h.01',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  done: 'M5 12l5 5L19 7',
  send: 'M4 12l16-8-6 16-3-7-7-1z',
  comment: 'M4 5h16v11H9l-5 4V5z',
  warn: 'M12 3l10 18H2z M12 10v5 M12 18h.01',
  undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
  list: 'M9 6h12 M9 12h12 M9 18h12 M4 6h.01 M4 12h.01 M4 18h.01',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = 'icon' }: { name: IconName; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
