#!/usr/bin/env python3
"""Static server for the site, with caching turned off.

`python3 -m http.server` sends no cache directives at all, which leaves the
browser free to heuristically cache — and it does, aggressively, for ES modules.
The failure that costs real time is not a slow reload: it is a reload that
silently serves the PREVIOUS module and hands you a screenshot of code you have
already changed. Every byte here is answered `no-store`, so what is on screen is
what is on disk.

    python3 site/serve.py [port]
"""

import os
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, fmt, *args):
        # Only failures are printed. `log_error` also lands here, sometimes with one
        # argument, so check the length before reading the status.
        if len(args) <= 1 or str(args[1]).startswith(("4", "5")):
            super().log_message(fmt, *args)


class Server(ThreadingHTTPServer):
    # The stdlib listen backlog is 5. The page asks for a dozen modules, its
    # fonts, the film and the soundtrack at once, and past five macOS resets
    # the rest: one reset module fails the whole graph, and the page loads
    # dead one time in three with nothing but a network error to show for it.
    request_queue_size = 128


def main() -> None:
    # argv wins; PORT is what preview harnesses hand out when several sessions
    # each need their own instance of this server.
    port = int(sys.argv[1]) if len(sys.argv) > 1 else int(os.environ.get("PORT", "4173"))
    root = Path(__file__).resolve().parent
    handler = partial(NoCacheHandler, directory=str(root))
    with Server(("127.0.0.1", port), handler) as httpd:
        print(f"site: http://localhost:{port}/  (no-store, serving {root})", flush=True)
        httpd.serve_forever()


if __name__ == "__main__":
    main()
