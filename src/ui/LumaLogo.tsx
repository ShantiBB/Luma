export function LumaLogo({ size = 31 }: { size?: number }) {
  return (
    <svg viewBox="0 0 36 36" width={size} height={size} aria-hidden="true">
      <defs>
        <linearGradient id="lumaPurple" x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#C9ABFF" />
          <stop offset="1" stopColor="#7C3AED" />
        </linearGradient>
      </defs>
      <path d="M4 8Q4 2 9.5 5L29.5 15.1Q35 18 29.5 21L9.5 31.3Q4 34 4 28Z" fill="#6d37db" />
      <path d="M4 8Q4 2 9.5 5L29.5 15.1Q35 18 29.5 21L21.5 25.2L4 15.8Z" fill="url(#lumaPurple)" />
      <path d="M4 21.3L16.3 14.8Q18 14 19.8 15L25 17.9L4 28.7Z" fill="#E0CBFF" />
    </svg>
  )
}
