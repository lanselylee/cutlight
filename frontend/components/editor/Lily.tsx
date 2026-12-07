/** AICUT's mark: a water lily on its pad, in the editor's Monet palette. */
export function LilyMark({size = 26}: {size?: number}) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <defs>
        <radialGradient id="lily-water" cx="50%" cy="40%" r="70%">
          <stop offset="0%" stopColor="#3f6f7e" />
          <stop offset="100%" stopColor="#1b3640" />
        </radialGradient>
        <linearGradient id="lily-petal" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fbe3ea" />
          <stop offset="100%" stopColor="#e39aae" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#lily-water)" />
      {/* the pad, with its notch */}
      <path d="M16 19 L27.5 21.4 A11.5 5.2 0 1 1 25.6 18.6 Z" fill="#86ad7c" opacity="0.9" />
      {/* petals */}
      <g fill="url(#lily-petal)">
        <ellipse cx="16" cy="15" rx="2.6" ry="6.2" />
        <ellipse cx="16" cy="15" rx="2.4" ry="5.8" transform="rotate(-38 16 19)" />
        <ellipse cx="16" cy="15" rx="2.4" ry="5.8" transform="rotate(38 16 19)" />
        <ellipse cx="16" cy="16" rx="2.2" ry="5" transform="rotate(-72 16 19)" opacity="0.85" />
        <ellipse cx="16" cy="16" rx="2.2" ry="5" transform="rotate(72 16 19)" opacity="0.85" />
      </g>
      <circle cx="16" cy="17.6" r="1.6" fill="#e6c278" />
    </svg>
  );
}
