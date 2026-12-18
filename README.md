# Beautiful Lyrics

> Revived self-contained fork of [surfbryce/beautiful-lyrics](https://github.com/surfbryce/beautiful-lyrics) — works directly out of the box with no external backend server required.

![Thumbnail](./Marketing/Marketplace/Thumbnail.gif)

# A New and More Beautiful Spotify Lyrics Experience

## Karaoke Lyrics for EVERYONE
If you don't have Premium, Spotify won't give you any lyrics.

Beautiful Lyrics provides Lyrics to _EVERYONE_ for **FREE**.
Beautiful Lyrics supports **Karaoke** (syllable-level), **Line**, and **Static** synced lyrics with
additional features like **Background Vocals** and **Side Vocals**, fetched client-side via:
1. **LyricsPlus** (Apple Music TTML syllable-level karaoke)
2. **LRCLIB** (word-synced YAML, LRC, and plain lyrics)
3. **Spotify** (`color-lyrics` fallback)

## Fullscreen for EVERYONE
Did you know _Spotify doesn't give its fullscreen mode to non-premium users_?

With Beautiful Lyrics **EVERYBODY** gets an extremely beautiful **Fullscreen Mode** with all the great features that the other views give!

### New Lyric Views
Brand new **Page, Cinema, and Fullscreen Views** that replace Spotify's own
versions and help improve your immersion in the song you are listening to!

### Dynamic Backgrounds
A new Dynamic Background that beautifully blends the Cover-Art colors for the Sidebar, Page, and Cinema/Fullscreen Views.

### Lyric Romanization
If you're a fan of **Chinese, Japanese, or Korean songs** and want to see the lyrics phonetically spelled, toggle the **Romanization** feature! The toggle is *per supported language* so you can **pick and choose which ones are romanized**.

## Installation

### Spicetify CLI (Direct)
1. Download [`Extension/Builds/Release/beautiful-lyrics.mjs`](./Extension/Builds/Release/beautiful-lyrics.mjs) into your Spicetify `Extensions` folder:
   - Linux/macOS: `~/.config/spicetify/Extensions/beautiful-lyrics.mjs`
   - Windows: `%appdata%\spicetify\Extensions\beautiful-lyrics.mjs`
2. Enable and apply the extension:
   ```bash
   spicetify config extensions beautiful-lyrics.mjs
   spicetify apply
   ```

### Building from Source
Requires [Deno](https://deno.land/):
```bash
cd Extension
~/.deno/bin/deno task release
```
This outputs the self-contained bundle to `Extension/Builds/Release/beautiful-lyrics.mjs`.