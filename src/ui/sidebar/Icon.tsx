const paths = {
  speaker: 'M3 9h4l5-4v14l-5-4H3ZM16 9a4 4 0 0 1 0 6M19 5.5a9 9 0 0 1 0 13',
  stop: 'M6 6h12v12H6z',
  panel:
    'M5.5 4h13a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3h-13a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM14 4v16M17.5 9h1M17.5 12h1M17.5 15h1',
  close: 'M6 6l12 12M6 18 18 6',
  book: 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14M6 9h2m8 0h2m-2 4h2',
  known: 'M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9ZM8 12l2.7 2.7L16.5 9',
  new: 'M9.5 4.5c1 6 2 7 8 8-6 1-7 2-8 8-1-6-2-7-8-8 6-1 7-2 8-8ZM18.5 2v6m-3-3h6M19 16v4m-2-2h4',
  rank: 'M3 19V9h6v10M9 19V4h6v15m0-7h6v7H3',
  count: 'M9 4 6 20M18 4l-3 16M4 9h17M3 15h17',
  library: 'M4 4v16M8 4v16m4-16v16m3-15 3-1 4 15-3 1Z',
  settings:
    'M10 3h4l.7 2.2 2 .9 2.2-.8 2 3.4-1.6 1.8v3l1.6 1.8-2 3.4-2.2-.8-2 .9L14 21h-4l-.7-2.2-2-.9-2.2.8-2-3.4 1.6-1.8v-3L3.1 8.7l2-3.4 2.2.8 2-.9ZM15.2 12a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 1 1 6.4 0Z',
  star: 'M12 2.4 15 8.6 22 9.6 17 14.5 18.2 21.5 12 18.2 5.8 21.5 7 14.5 2 9.6 9 8.6Z',
  follow: 'M3 5h18M3 19h18M12 9h9M12 15h6M3 9l4 3-4 3Z',
  arrow: 'm9 6 6 6-6 6',
  delete: 'M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15m-8 4v7m4-7v7',
}

export function Icon({ name, filled = false }: { name: keyof typeof paths | 'play'; filled?: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      aria-hidden="true"
    >
      {name === 'play' ? (
        <>
          <circle cx="12" cy="12" r="11" fill="currentColor" />
          <path d="M10 7.5 16.5 12 10 16.5Z" fill="#14111d" />
        </>
      ) : (
        <path
          d={paths[name]}
          stroke="currentColor"
          strokeWidth="1.85"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  )
}
