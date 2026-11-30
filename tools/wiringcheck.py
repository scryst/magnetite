#!/usr/bin/python3 -I
"""Source checks for fixes that live in wiring no headless suite can drive: the notch coordinator needs a
display, and a Spotify disconnect would delete the real refresh token. Each rule reads a function body and
asserts what must be in it; --self-test removes each required line from a copy and demands the rule then fail."""
import re, sys

RULES = [
    # (file, function header, required text, why)
    ("Sources/NotchApp/Notch/NotchCoordinator.swift", "controller.onExpansionChange = {", "self.syncInteractivity()",
     "a hover or auto-retract changes the panel with no mouse move; without this it stays click-through (or catches clicks closed)"),
    ("Sources/NotchApp/Notch/NotchCoordinator.swift", "controller.onExpansionChange = {", "self.syncExpandedPolling()",
     "the seeker's poll must follow every open and close, not just the menu and click paths"),
    ("Sources/NotchApp/Media/SpotifyWeb.swift", "func disconnect() {", "accountLoaded = false",
     "a Free account's answer must not outlive a reconnect with a Premium one"),
    ("Sources/NotchApp/Media/SpotifyWeb.swift", "func disconnect() {", "canControlPlayback = false",
     "a Free account's answer must not outlive a reconnect with a Premium one"),
    ("Sources/NotchApp/Media/SpotifyWeb.swift", "func loadAccount() async {", "epoch == authEpoch",
     "a reply for the dropped account must not describe the one connected after it"),
    ("Sources/NotchApp/Media/SpotifyWeb.swift", "private func token() async -> String? {", "if refreshTask == task { refreshTask = nil }",
     "a refresh that unwinds after a disconnect and reconnect must not clear the newer refresh"),
]


def body(text, header):
    start = text.find(header)
    if start < 0:
        return None
    i = text.index("{", start + len(header) - 1)
    depth = 0
    for j in range(i, len(text)):
        depth += {"{": 1, "}": -1}.get(text[j], 0)
        if depth == 0:
            return text[i:j + 1]
    return None


def failures(texts):
    bad = []
    for path, header, needle, why in RULES:
        b = body(texts[path], header)
        if b is None:
            bad.append(f"{path}: cannot find `{header}`; if it was renamed, re-read this rule before re-pointing it")
        elif needle not in b:
            bad.append(f"{path}: `{header}` no longer has `{needle}`: {why}")
    return bad


def main():
    texts = {p: open(p, encoding="utf-8").read() for p in {r[0] for r in RULES}}
    if "--self-test" in sys.argv:
        for path, header, needle, why in RULES:
            mutated = dict(texts)
            mutated[path] = texts[path].replace(needle, "/* removed */")
            if mutated[path] == texts[path] or not any(needle in f for f in failures(mutated)):
                sys.exit(f"wiringcheck: removing `{needle}` from `{header}` did not fail the rule")
        print("wiringcheck: every rule fails when its line is removed")
        return
    bad = failures(texts)
    if bad:
        sys.exit("wiringcheck: FAILED\n" + "\n".join(bad))
    print(f"wiringcheck: {len(RULES)} wiring rules hold")


main()
