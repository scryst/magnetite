# Media

The README's loops are animated WebP, because GitHub does not play a video in a
README on its own. `tools/readme-loops` rebuilds all of them from the site's films
in `site/media/`: `ink` is a stretch of `demo.mp4` over a held lyric
whose last 0.4 s crossfade into its first frames; `hover`, `swipe`, `drag`,
`lyrics` and `closed` are the site's own loops, cropped and scaled, every one 560 px wide.
`swipe` opens on Pop's settled frame, with the real cover and a lyric, before the skip. The black
around the player is made transparent so it sits on either GitHub theme. Each frame is encoded on its own with
`cwebp` (auto deblocking, sharp YUV) after a light denoise, which keeps the films'
grain from turning into blocks.

The banner above the name is a print of the same film. `tools/readme-banner` pulls
the first 26 s of `demo.mp4` through a 3 px line screen in GitHub's blues, three
inks and one accent on bare paper, so the page shows through wherever there is no
ink and the print sits on either theme. Each theme has a wide file and a phone
crop (`banner-dark`, `banner-light`, `banner-phone-dark`, `banner-phone-light`),
lossless, 8 frames a second. The loop opens in Sunsetz on its first sung line and wraps
on a skip, Art Deco into Pop. On the light page the cover prints as a picture, its
darks in navy and its lights in thin lines, so a pale sleeve keeps its edge on white.

The films are screen recordings of the shipping app playing a "Magnetite film"
Spotify playlist: "Pop" by ILLIT, "Sunsetz" by Cigarettes After Sex, "Art Deco" by
Lana Del Rey and "Hush" by The Marías. Every one has synced lyrics on LRCLIB, so the
panel shows its lyrics stage throughout. `tools/notchtake` hovers the notch open,
swipes two fingers to skip, drags the seek edge into a sung part of each song, and
lets the panel fold and reopen, with real pointer and trackpad events. Meanwhile
`tools/notchrec` films only Magnetite's windows (400 by 256 points at two pixels a
point, 800 by 512 pixels) and records Spotify's own sound, before the system
volume, into the same file. `site/media/demo-poster.webp` is its first frame.

The page credits each song by title and artist, linked to the track.

The Download button above the first loop is `download-light.svg` and `download-dark.svg`,
drawn by `tools/readme-button` (needs fontTools and brotli): the banner's blue and Geist semibold
set as outlines.
