#!/bin/bash
# Every check, headless. Runs without a display, which matters: the failures
# these cover were all found by measuring, not by looking.
set -e
cd "$(dirname "$0")"
mkdir -p .build/checks

# Every command below gets </dev/null. Several suites run inside a script read
# from check.sh's own stdin (the heredoc further down), and a child that reads
# stdin would swallow the rest of that script and report success for a gate
# that never ran.

# The shell scripts that ship and release the app are code too: syntax-check
# them, lint the plists, and run the installer against a sandbox with a fake
# release. installcheck.sh touches no real Applications folder, network or app.
echo "==> scripts"
# The repository is public: no person, private machine, AI tool or task ID in a
# tracked file or an unpushed commit, and the self-test proves each part still bites.
./tools/tracecheck.sh --self-test </dev/null
./tools/tracecheck.sh </dev/null
# Fixes in wiring no suite can drive (the coordinator needs a display; a Spotify disconnect deletes the real token).
/usr/bin/python3 -I tools/wiringcheck.py --self-test </dev/null
/usr/bin/python3 -I tools/wiringcheck.py </dev/null
sh -n install.sh </dev/null
sh -n tools/pin-installer.sh </dev/null
for script in build.sh deploy.sh check.sh tools/installcheck.sh tools/tracecheck.sh; do
  bash -n "$script" </dev/null
done
plutil -lint Resources/Info.plist Resources/*.entitlements </dev/null
./tools/installcheck.sh </dev/null
echo "==> installer mutations (each broken copy of install.sh must fail its case)"
./tools/installcheck.sh --mutations </dev/null

# Build the module first, because the suites below cannot stand in for it.
#
# Each suite compiles an explicit file list, so a source file no suite happens to
# list is never compiled by check.sh at all — and thirteen of them were not,
# including every window, view and delegate the app draws itself with. That is
# not theoretical: a94fea4 records mediacheck going green while missing a file
# MediaManager had come to depend on, and NotchGestures.swift went its whole life
# uncompiled here, so a change to the recogniser's call site could only be caught
# by running swift build by hand. Building first means nothing reaches a suite
# without having compiled.
echo "==> swift build"
swift build </dev/null

swiftc -O -parse-as-library tools/fluidcheck.swift \
  Sources/NotchApp/Audio/FerrofluidSim.swift \
  Sources/NotchApp/Audio/AudioLevels.swift \
  Sources/NotchApp/Audio/AudioTap.swift \
  Sources/NotchApp/Support/Diagnostics.swift \
  -o .build/checks/fluidcheck </dev/null
swiftc -O -parse-as-library tools/geometrycheck.swift tools/stripped-source.swift \
  Sources/NotchApp/UI/FerrofluidView.swift \
  Sources/NotchApp/Notch/NotchShape.swift \
  Sources/NotchApp/Audio/FerrofluidSim.swift \
  Sources/NotchApp/Audio/AudioLevels.swift \
  Sources/NotchApp/Audio/AudioTap.swift \
  Sources/NotchApp/Support/Diagnostics.swift \
  -o .build/checks/geometrycheck </dev/null
swiftc -O -parse-as-library tools/gesturecheck.swift \
  Sources/NotchApp/Notch/SwipeRecogniser.swift \
  Sources/NotchApp/Support/ChromeRules.swift \
  -o .build/checks/gesturecheck </dev/null
swiftc -O -parse-as-library tools/mediacheck.swift \
  Sources/NotchApp/Media/MediaManager.swift \
  Sources/NotchApp/Media/MediaBridge.swift \
  Sources/NotchApp/Media/ArtistCredit.swift \
  Sources/NotchApp/Media/SpotifyWeb.swift \
  Sources/NotchApp/Media/ScriptingBridgeProtocols.swift \
  Sources/NotchApp/Media/ArtworkPalette.swift \
  Sources/NotchApp/Media/Lyrics.swift \
  Sources/NotchApp/Media/LyricsSource.swift \
  Sources/NotchApp/Support/Settings.swift \
  Sources/NotchApp/Notch/NotchShape.swift \
  Sources/NotchApp/Support/Diagnostics.swift \
  -o .build/checks/mediacheck </dev/null
swiftc -O -parse-as-library tools/librarycheck.swift tools/librarycheck-doubles.swift \
  Sources/NotchApp/Media/MediaManager.swift \
  Sources/NotchApp/Media/MediaBridge.swift \
  Sources/NotchApp/Media/ArtistCredit.swift \
  Sources/NotchApp/Media/ScriptingBridgeProtocols.swift \
  Sources/NotchApp/Media/ArtworkPalette.swift \
  Sources/NotchApp/Media/Lyrics.swift \
  Sources/NotchApp/Media/LyricsSource.swift \
  Sources/NotchApp/Notch/NotchShape.swift \
  Sources/NotchApp/Support/Diagnostics.swift \
  -o .build/checks/librarycheck </dev/null
swiftc -O -parse-as-library tools/chromecheck.swift tools/stripped-source.swift \
  Sources/NotchApp/Support/ChromeRules.swift \
  -o .build/checks/chromecheck </dev/null
swiftc -O -parse-as-library tools/controllercheck.swift \
  Sources/NotchApp/Notch/NotchController.swift \
  Sources/NotchApp/Notch/NotchPanel.swift \
  Sources/NotchApp/Notch/ScreenMetrics.swift \
  Sources/NotchApp/Notch/NotchShape.swift \
  Sources/NotchApp/Notch/SwipeRecogniser.swift \
  Sources/NotchApp/Support/ChromeRules.swift \
  Sources/NotchApp/Support/Settings.swift \
  Sources/NotchApp/Support/Transition.swift \
  -o .build/checks/controllercheck </dev/null
swiftc -O -parse-as-library tools/lyricscheck.swift \
  Sources/NotchApp/Media/Lyrics.swift \
  Sources/NotchApp/Media/LyricsSource.swift \
  -o .build/checks/lyricscheck </dev/null
swiftc -O -parse-as-library tools/diagnosticscheck.swift \
  Sources/NotchApp/Support/Diagnostics.swift \
  -o .build/checks/diagnosticscheck </dev/null
swiftc -O -parse-as-library tools/palettecheck.swift \
  Sources/NotchApp/Media/ArtworkPalette.swift \
  -o .build/checks/palettecheck </dev/null
# The real open panel and its hit region, clicked every 4 pt in a window nobody sees.
/usr/bin/python3 -I tools/clickcheck --build </dev/null

# Compilation uses the normal trusted toolchain. Execute every suite inside the
# same native boundary, including child processes and temporary mutation copies.
./tools/check-runtime /bin/bash <<'CHECK_RUNTIME'
set -e
/usr/bin/python3 -I tools/runtimecheck.py </dev/null
# The one protocol both players answer, held to both players' real dictionaries.
/usr/bin/python3 -I tools/bridgecheck.py </dev/null
.build/checks/gesturecheck </dev/null
.build/checks/geometrycheck </dev/null
.build/checks/fluidcheck </dev/null
.build/checks/mediacheck </dev/null
.build/checks/librarycheck </dev/null
.build/checks/chromecheck </dev/null
.build/checks/controllercheck </dev/null
.build/checks/palettecheck </dev/null
.build/checks/diagnosticscheck </dev/null
.build/checks/lyricscheck </dev/null
.build/checks/clickcheck </dev/null

# The product page's promises: the pinned release, its size and requirements,
# the music credit, the film's dimensions, and links that ship. Unconditional on
# purpose — a missing node must fail here, not quietly skip.
echo "==> site"
node site/test/sitecheck.mjs </dev/null

# Prove the site's checks still reject their named regressions. The harness
# changes temporary copies only; stale mutation targets must fail this gate too.
echo "==> site mutations"
node site/test/sitemutate.mjs </dev/null
CHECK_RUNTIME

# Every film the site ships, frame by frame (filmcheck decodes with ffmpeg, so it
# runs outside the check runtime). Then the film that taught it: 0.1.13's demo,
# from git, must still fail, or filmcheck has stopped seeing jumps.
echo "==> films"
for film in site/media/*.mp4; do
  node tools/filmcheck.mjs "$film" --out=.build/checks/film >/dev/null </dev/null
done
git show 8b8774d:site/media/demo.mp4 > .build/checks/film-0.1.13.mp4
if node tools/filmcheck.mjs .build/checks/film-0.1.13.mp4 --out=.build/checks/film >/dev/null </dev/null; then
  echo "filmcheck passed 0.1.13's jumping demo film" >&2
  exit 1
fi
