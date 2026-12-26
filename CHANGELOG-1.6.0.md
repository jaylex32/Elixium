# Elixium 1.6.0

Log in to Deezer from inside the app, a watchlist that works with every
service, and a phone interface that stops opening things you did not mean to
tap.

## New

**Log in to Deezer without hunting for a cookie.** The desktop and Android apps
have a **Log in to Deezer** button in Settings → Authentication. It opens
Deezer's own login page; sign in there and Elixium picks up the ARL for you.
Your password goes to Deezer and Elixium never sees it. In a plain browser,
including the server version, you still paste an ARL.

**Elixium tells you when a login has expired.** A banner appears for Deezer or
Qobuz and takes you to the fix, instead of leaving you to work it out from
thirty-second songs.

**Downloads show what you really got.** A finished download reads `FLAC 24/88.2`
or `MP3 320k` from the file itself, and says so when some tracks came in a lower
quality than you asked for.

**A 128 MP3 can be replaced by a 320.** Download the song again at 320 to the
same folder and the better copy takes its place. The old file stays until the
new one is finished and checked. This is only in the interface; the command
line still leaves existing files alone.

**Watched playlists can be removed**, with Undo.

## Phones and tablets

- **Three-dot menus instead of links.** Artist and album names were tiny links
  in the middle of rows you scroll and tap. They are plain text on touch
  screens now, and the way to them is a menu. Computers keep the links.
- **No more invisible buttons.** Covers had Play and Download buttons you could
  not see but could still press. They are gone from touch screens.
- **Back closes one thing at a time**: the menu, the queue, the player, the
  album, then the page. It leaves the app only when nothing is open.
- Long album and artist lists do much less work while music plays.

## Fixed

**The watchlist works with Deezer and YouTube Music.** It only really worked
with Qobuz: YouTube Music artists were saved as Qobuz ones, Deezer playlists
failed every scan, and Spotify and Tidal playlists always went through Qobuz,
even with Qobuz switched off. Each service now uses its own catalogue, and
Spotify and Tidal playlists convert to the service you were using when you
added them. Scanning covers playlists as well as artists.

**Falling back to a lower quality keeps your settings.** The second attempt at
a track could ignore Cancel, your tag choices, and the setting that refuses a
lower quality.

## Notes

- Installs over 1.5.1. Your settings, logins and library stay where they are.
- If an artist or playlist you added to the watchlist before this version still
  looks in the wrong service, remove it and add it again.
- "Continue with Google" may be refused inside the Deezer login window. Use
  your email and password there, or paste an ARL.
- **macOS** builds are unsigned; Apple Silicon requires a first-run bypass.
