const paths = {
  overview: 'm3 10 9-7 9 7v9a2 2 0 0 1-2 2h-4v-7H9v7H5a2 2 0 0 1-2-2z',
  wardrobe: 'm8 4-5 3 2 5 3-1v9h8v-9l3 1 2-5-5-3a4 4 0 0 1-8 0Z',
  diet: 'M3 3v5a3 3 0 0 0 6 0V3M6 3v19m15-19c-4 0-6 4-6 7v3h6m0-10v19',
  home: 'M5 11V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v4M5 18v2m14-2v2M5 18a2 2 0 0 1-2-2v-3a2 2 0 0 1 4 0v1h10v-1a2 2 0 1 1 4 0v3a2 2 0 0 1-2 2Z',
  travel: 'm17 3 1 1v4l4 4v3l-4-2v4l2 2v2l-5-2-4 2v-2l2-2v-4l-9 3v-3l9-5V5a2 2 0 0 1 4-2Z',
  spending: 'M6 19v-5m6 5V5m6 14v-9',
  settings: 'M4 8h6m4 0h6M4 16h10m4 0h2M10 5v6m8 2v6',
  search: 'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 4 6 6',
  spark: 'M10 2l2.5 6.5L19 11l-6.5 2.5L10 20l-2.5-6.5L1 11l6.5-2.5L10 2Zm9 12v6m-3-3h6M19 2v4m-2-2h4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3zM15 13a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  clipboard: 'M8 5H5v16h14V5h-3M8 3h8v5H8zm1 10h6m-6 4h6',
  plus: 'M12 5v14M5 12h14',
  more: 'M5 12h.01m6.99 0h.01m6.99 0h.01',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z',
  check: 'm5 12 4 4L19 6',
  refresh: 'M20 7v5h-5m5 0a8 8 0 1 0-1.6 4.8',
  close: 'm6 6 12 12M18 6 6 18',
  calendar: 'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  chevronLeft: 'm15 18-6-6 6-6',
  chevronRight: 'm9 18 6-6-6-6',
  image: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm0 11 5-5 4 4 3-3 5 4M9 9.5a1.5 1.5 0 1 0 0 .01',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z',
  trash: 'M3 6h18m-2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
  dashboard: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  hanger: 'M10 6a2 2 0 1 1 3 1.7 2 2 0 0 0-1 1.8V11m0 0 8 5a2 2 0 0 1-1.1 3.7H5.1A2 2 0 0 1 4 16l8-5Z',
  cup: 'M3 9h14v7a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4zm14 1h2a2 2 0 0 1 0 4h-2M6 3v3m4-3v3m4-3v3',
  house: 'm3 10 9-7 9 7v11H3Zm6 11v-8h6v8',
  compass: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-7-3-2 4-4 2 2-4 4-2Z',
  currency: 'M12 2v20m5-16H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6',
  gear: 'M10 3h4l.6 2.5 2 .9 2.4-.8 2 3.4-1.8 1.8v2.4l1.8 1.8-2 3.4-2.4-.8-2 .9L14 21h-4l-.6-2.5-2-.9-2.4.8-2-3.4 1.8-1.8v-2.4L3 9l2-3.4 2.4.8 2-.9L10 3Zm5 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'm15 14 5-5-5-5m5 5H9.5a5.5 5.5 0 0 0 0 11H13',
  pin: 'M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6a1 1 0 0 1 1-1h1V3H7v2h1a1 1 0 0 1 1 1Z',
  ban: 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm-7.07 2.93 14.14 14.14',
  swap: 'm7 16-4-4 4-4m-4 4h18m-4-8 4 4-4 4',
  heart: 'M12 20.5 4.8 13.6a4.8 4.8 0 0 1 6.8-6.8l.4.4.4-.4a4.8 4.8 0 0 1 6.8 6.8Z',
  layers: 'm12 3 9 4.5-9 4.5-9-4.5L12 3Zm-9 9 9 4.5 9-4.5m-18 4.5L12 21l9-4.5',
};

type IconName = keyof typeof paths;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path d={paths[name]} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
