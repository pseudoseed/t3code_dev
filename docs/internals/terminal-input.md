# Terminal input and selection adapters

Terminal input belongs to the renderer adapter. The server owns the PTY and forwards bytes;
provider adapters are not involved. Full-screen and docked mobile terminals use the same native
surface. Web and desktop use the same Canvas surface, with desktop additionally exposing Electron
Edit and context-menu actions. Local, LAN, relay, and tunnel connections use the same input contract.

## Shared size

Every attached client draws the same PTY, so one of them sets its size: the last one the user opened,
tapped, typed or pasted in. The others draw that grid with smaller text. Sizing to the smallest client
instead left a tall iPad pane mostly empty behind a short desktop drawer.

- Only user actions may take the size. Emulator query replies, layout changes, remounts and reconnects
  must not, or idle clients would keep taking it from the one in use. A client that owned the size
  before a reconnect takes it back.
- Native mobile replies reach JS as ordinary input, so the native view decides what counts as use. It
  signals a claim by reporting its unchanged size again.
- Two clients can have the same size, so dimensions alone cannot tell them who controls the PTY.
  A snapshot or size event tells each capable viewer its role, even when only ownership changed.
  The owner fits locally so opening the keyboard does not shrink the text for a round trip.
- A client that does not send `fitsLargerGrid` clips a larger grid, so its size still caps the PTY.
  A capped owner draws the server's grid until the limit goes away.

## iOS scrolling and selection

Both iOS clients share `TerminalInteraction.swift`; `apps/mobile-nitro` links to the file in
`apps/mobile/modules/t3-terminal/ios`.

A transparent `UIScrollView` over the viewport supplies trackpad, wheel and momentum scrolling. Its
offset maps to Ghostty's scroll row. While a program takes scroll input (mouse tracking, or the
alternate screen), the same scroll view only measures movement, which goes to the PTY as wheel
reports or cursor keys. Those are not keystrokes: they must not clear the selection or jump to the
bottom.

Ghostty owns the selection and moves it with its text, so output must not clear it. Click counts and
word or line drags also come from Ghostty's selection gesture. Selection never depends on the
program's mouse mode.

Direct touches and `.indirectPointer` touches have separate recognizers: a finger drag scrolls, a
pointer drag selects. UIKit delivers pointer touches as `.indirectPointer` only while
`UIApplicationSupportsIndirectInputEvents` is on, the default since the iOS 17 SDK.

The hidden `TerminalInputField` is usually first responder, so Copy and Select All reach it before the
terminal view. Both answer for the terminal's selection.

The simulator cannot send trackpad scrolls or pointer drags through automation. Check those on a
physical iPad.

## Other adapters

Web and desktop use the official libghostty-vt key and paste encoders. Copy selection is staged in
the IME textarea for browser and Electron Edit-menu compatibility; asynchronous clipboard reads
are invalidated when a newer paste wins. Focused coverage is in the Ghostty surface/core tests and
terminal drawer tests.

Android uses libghostty-vt for rendering and selection, with native selection handles and an action
menu. Its current EditText adapter handles backward Delete and Ctrl-letter shortcuts explicitly,
but does not yet route the full hardware keyboard or paste through the libghostty-vt encoders.
Arrow/function-key modes, empty-field IME deletion, and bracketed paste need that adapter work;
iOS fixes cannot correct those Android paths.
