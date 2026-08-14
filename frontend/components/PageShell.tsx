import Link from "next/link";
import type {ReactNode} from "react";

export function PageShell({children}: {children: ReactNode}) {
  return (
    <div className="min-h-screen bg-[#f6fbf8] text-[#12342b]">
      <header className="border-b border-[#d8ece2] bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded bg-gradient-to-br from-[#20b486] to-[#76e4bd] text-sm font-semibold text-white shadow-sm shadow-[#20b486]/20">
              A
            </span>
            <span>
              <span className="block text-lg font-semibold tracking-wide text-[#12342b]">AICUT</span>
              <span className="block text-xs text-[#668075]">Template editing workspace</span>
            </span>
          </Link>
          <nav className="flex items-center gap-1 rounded bg-[#e9f8f1] p-1 text-sm text-[#668075]">
            <Link className="rounded px-3 py-1.5 hover:bg-white hover:text-[#20b486]" href="/">
              Analyze
            </Link>
            <Link className="rounded px-3 py-1.5 hover:bg-white hover:text-[#20b486]" href="/result">
              Result
            </Link>
            <Link className="rounded px-3 py-1.5 hover:bg-white hover:text-[#20b486]" href="/upload-assets">
              Render
            </Link>
            <Link className="rounded px-3 py-1.5 hover:bg-white hover:text-[#20b486]" href="/fonts">
              Fonts
            </Link>
          </nav>
        </div>
      </header>
      <div className="mx-auto w-full max-w-7xl px-6 py-8">{children}</div>
    </div>
  );
}
