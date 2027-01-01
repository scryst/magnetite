// The product page's promises, read off the files that keep them.
//
// The page is static now: one film of the real app, one small script for its
// two buttons, and the download. So what can break is what it says. A version
// that is not the one the installer pins, a size from the last build, a
// requirement a download button no longer points at, a credit the license asks
// for, a poster that is not the film's size, or a link to a file that moved.
// Each check below names the mistake it catches.
//
//   node site/test/sitecheck.mjs                 # every check
//   node site/test/sitecheck.mjs --only=floor    # one check (sitemutate.mjs uses this)
//   node site/test/sitecheck.mjs --site=DIR      # check a copy of site/ (likewise)
//
// Exits 1 if any check fails.

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const m = a.match(/^--(\w+)=(.*)$/);
  if (!m) { console.error(`unknown argument ${a}`); process.exit(2); }
  return [m[1], m[2]];
}));
const site = resolve(args.site ?? join(here, '..'));
const repo = resolve(args.repo ?? join(site, '..'));

const read = (path) => readFileSync(join(site, path), 'utf8');
const html = read('index.html');
const css = read('css/magnetite.css');
const installer = readFileSync(join(repo, 'install.sh'), 'utf8');
const plist = readFileSync(join(repo, 'Resources/Info.plist'), 'utf8');

const pinned = installer.match(/^PIN_VERSION="([^"]+)"$/m)?.[1];
const pinSha = installer.match(/^PIN_SHA256="([0-9a-f]{64})"$/m)?.[1];
const appVersion = plist.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/)?.[1];
const zipPath = join(site, 'downloads', `Magnetite-${pinned}.zip`);
const releaseZip = `https://github.com/scryst/magnetite-releases/releases/download/v${pinned}/Magnetite-${pinned}.zip`;

// Every start tag with its attributes, so a check can ask "the element with X".
const tags = [...html.matchAll(/<([a-z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>/g)].map((m) => ({
  name: m[1],
  at: m.index,
  attrs: Object.fromEntries([...m[2].matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? ''])),
}));
const byId = (id) => tags.find((t) => t.attrs.id === id);
// aria-describedby is a list of ids; a description counts only if every one is on the page.
const described = (tag) => {
  const ids = (tag.attrs['aria-describedby'] ?? '').split(/\s+/).filter(Boolean);
  return ids.length > 0 && ids.every((id) => byId(id));
};
// The text of the element whose start tag is `tag`, up to its matching close.
const textOf = (tag) => {
  const close = html.indexOf(`</${tag.name}>`, tag.at);
  return html.slice(tag.at, close).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
};

// Every page a visitor or a crawler can open, read off the folder, so a new page
// is held to these checks with no list to forget. A guide marks itself with
// data-guide on its <main>.
const pageFiles = () => readdirSync(site).filter((f) => f.endsWith('.html')).sort();
const pageText = (f) => read(f);
const guideFiles = () => pageFiles().filter((f) => pageText(f).includes('<main class="legal" data-guide>'));
// The pages a search engine may index: every page but the noindex 404.
const indexable = () => pageFiles().filter((f) => !/<meta name="robots" content="noindex"/.test(pageText(f)));
const canonicalOf = (text) => text.match(/<link rel="canonical" href="([^"]*)"/)?.[1];
// A <meta> by its property or its name.
const meta = (text, key) => text.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`))?.[1];
const attrsOf = (str) => Object.fromEntries([...str.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? '']));
const ldBlocks = (text) => [...text.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

const CHECKS = {
  // The page, the app and the installer name one release. 0.1.10 shipped with
  // the page still offering 0.1.9 for a day.
  floor() {
    const out = [];
    if (!pinned || !pinSha) out.push('install.sh has no PIN_VERSION/PIN_SHA256');
    if (appVersion !== pinned) out.push(`Info.plist says ${appVersion}, install.sh pins ${pinned}`);
    // Every page, not only the product page: a guide that names an old release is the same lie.
    for (const f of pageFiles()) {
      for (const v of new Set([...pageText(f).matchAll(/\bv?(\d+\.\d+\.\d+)\b/g)].map((m) => m[1]))) {
        if (v !== pinned) out.push(`${f} mentions ${v}, install.sh pins ${pinned}`);
      }
    }
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    if (ld.softwareVersion !== pinned) out.push(`structured data says ${ld.softwareVersion}`);
    if (ld.downloadUrl !== releaseZip) out.push(`structured data downloads ${ld.downloadUrl}`);
    const llms = read('llms.txt');
    for (const m of llms.matchAll(/\bv?(\d+\.\d+\.\d+)\b/g)) if (m[1] !== pinned) out.push(`llms.txt mentions ${m[1]}`);
    return out;
  },

  // Every Download is the pinned zip on GitHub, and the zip beside the site is
  // the one the pin hashes, at the size the page prints (as Finder shows it).
  download() {
    const out = [];
    const buttons = tags.filter((t) => 'data-download' in t.attrs);
    if (buttons.length < 2) out.push(`expected the hero and the download section to each have a download button, found ${buttons.length}`);
    for (const b of buttons) if (b.attrs.href !== releaseZip) out.push(`a download button links ${b.attrs.href}`);
    if (!existsSync(zipPath)) return [...out, `missing ${zipPath}`];
    const bytes = readFileSync(zipPath);
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== pinSha) out.push(`Magnetite-${pinned}.zip hashes to ${sha}, install.sh pins ${pinSha}`);
    const sidecar = read(`downloads/Magnetite-${pinned}.sha256`).trim();
    if (sidecar !== `${pinSha}  Magnetite-${pinned}.zip`) out.push(`the .sha256 file says "${sidecar}"`);
    const kb = `${Math.round(bytes.length / 1000)} KB`;
    for (const f of [...pageFiles(), 'llms.txt']) {
      for (const m of pageText(f).matchAll(/(\d+(?:\.\d+)?) ?([KM]B)\b/g)) {
        if (`${m[1]} ${m[2]}` !== kb) out.push(`${f} says ${m[1]} ${m[2]}, the zip is ${kb}`);
      }
    }
    if (!html.includes(kb)) out.push(`the page never states the download size (${kb})`);
    return out;
  },

  // Each Download names what it runs on, through aria-describedby, so a screen
  // reader hears the requirement with the button and nobody downloads a Mac app
  // for an Intel Mac or macOS 15 without having been told.
  requires() {
    const out = [];
    for (const b of tags.filter((t) => 'data-download' in t.attrs)) {
      const target = byId(b.attrs['aria-describedby'] ?? '');
      if (!target) { out.push(`download button ${b.attrs.href} describes no element`); continue; }
      if (!('data-requires' in target.attrs)) out.push(`#${target.attrs.id} is not marked data-requires`);
      const text = textOf(target);
      for (const need of ['macOS 26', 'Apple silicon']) if (!text.includes(need)) out.push(`#${target.attrs.id} does not say ${need}`);
    }
    return out;
  },

  // Search engines and share sheets get a real picture and a parseable record.
  crawlable() {
    const out = [];
    let ld;
    try { ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]); }
    catch (e) { return [`structured data does not parse: ${e.message}`]; }
    for (const key of ['image', 'screenshot']) {
      const local = ld[key]?.replace('https://magnetite.app/', '');
      if (!local || !existsSync(join(site, local))) out.push(`structured data ${key} ${ld[key]} is not a file in site/`);
    }
    for (const prop of ['og:image', 'twitter:image']) {
      const url = html.match(new RegExp(`(?:property|name)="${prop}" content="([^"]+)"`))?.[1];
      if (!url?.startsWith('https://')) out.push(`${prop} is not an absolute URL`);
      else if (!existsSync(join(site, url.replace('https://magnetite.app/', '')))) out.push(`${prop} ${url} is not a file`);
    }
    const og = readFileSync(join(site, 'og.png'));
    const [w, h] = [og.readUInt32BE(16), og.readUInt32BE(20)];
    if (w !== 1200 || h !== 630) out.push(`og.png is ${w}×${h}, its meta says 1200×630`);
    if (!/<link rel="canonical" href="https:\/\/magnetite\.app\/">/.test(html)) out.push('no canonical link');
    if (!/<h1\b/.test(html)) out.push('no h1');
    return out;
  },

  // Privacy and Terms exist and sit in the footer, where every page keeps them;
  // a link in one FAQ answer is not one people find.
  policies() {
    const out = [];
    const foot = html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));
    for (const page of ['privacy.html', 'terms.html']) {
      if (!existsSync(join(site, page))) out.push(`missing ${page}`);
      if (!foot.includes(`href="${page}"`)) out.push(`the footer does not link ${page}`);
    }
    return out;
  },

  // Every guide in the sitemap is linked from the home page. For their first ten
  // days the four guides were reachable only through the sitemap and each other, and
  // Google left all four "Discovered - currently not indexed" with 0 impressions.
  homelinks() {
    const out = [];
    const sitemap = readFileSync(join(site, 'sitemap.xml'), 'utf8');
    const pages = [...sitemap.matchAll(/<loc>https:\/\/magnetite\.app\/([a-z-]+\.html)<\/loc>/g)].map((m) => m[1]);
    if (pages.length < 6) out.push(`the sitemap lists only ${pages.length} pages`);
    for (const page of pages) {
      if (!html.includes(`href="${page}"`)) out.push(`the home page does not link ${page}`);
    }
    return out;
  },

  // One typeface, self-hosted, with its license. Gloock was the last look and
  // must not come back by a stray font-family.
  type() {
    const out = [];
    const typeCss = read('css/type.css');
    const font = typeCss.match(/url\('\.\.\/(fonts\/[^']+\.woff2)'\)/)?.[1];
    if (!font || !existsSync(join(site, font))) out.push(`type.css loads ${font}, which is not a file`);
    if (!html.includes(`href="${font}" as="font"`)) out.push(`index.html does not preload ${font}`);
    const license = typeCss.match(/OFL: (fonts\/OFL-[\w-]+\.txt)/)?.[1];
    if (!license || !existsSync(join(site, license))) out.push(`type.css names no font license file that ships (${license})`);
    for (const [name, text] of [['index.html', html], ['magnetite.css', css], ['legal.css', read('css/legal.css')]]) {
      if (/gloock/i.test(text)) out.push(`${name} still names Gloock`);
    }
    const display = css.match(/--display:\s*'([^']+)'/)?.[1];
    if (display !== 'Geist') out.push(`the display face is ${display}, not Geist`);
    if (!/\bvar\(--display\)/.test(css.match(/\.hero__title\s*\{[^}]*\}/)?.[0] ?? '')) out.push('the headline is not set in the display face');
    return out;
  },

  // The zip is not notarised, so macOS blocks the first launch. The steps past
  // that must stay on the page, and say Open Anyway, or the download is a dead end.
  firstlaunch() {
    const out = [];
    const box = tags.find((t) => 'data-firstlaunch' in t.attrs);
    if (!box) return ['no [data-firstlaunch]'];
    const text = textOf(box);
    for (const need of ['Applications', 'Privacy & Security', 'Open Anyway']) if (!text.includes(need)) out.push(`first-launch steps do not say ${need}`);
    if (box.attrs.id !== 'first-launch') out.push('first-launch steps lost their #first-launch anchor');
    return out;
  },

  // Every song heard in the film is named on the page (in the footer, so the
  // film's stage holds only the film), title and artist, linked to the track.
  // A credit is never split mid-name.
  credit() {
    const out = [];
    const tag = tags.find((t) => /\bdemo__credit\b/.test(t.attrs.class ?? ''));
    if (!tag) return ['no .demo__credit'];
    const block = html.slice(tag.at, html.indexOf('</p>', tag.at));
    for (const [track, words] of [
      ['1mre3HoVD50XwY02NvxKZZ', '“Pop” by ILLIT'],
      ['0yuAWlxq59xT3agQ965OxE', '“Sunsetz” by Cigarettes After Sex'],
      ['5jqNQZBwbZWQXPWfo0ygZF', '“Art Deco” by Lana Del Rey'],
      ['4zXZ5Mq2L6jnsOsTssgRh8', '“Hush” by The Marías'],
    ]) {
      if (!block.includes(`href="https://open.spotify.com/track/${track}" rel="external">${words}</a>`)) out.push(`.demo__credit does not link ${words}`);
    }
    if (/freemusicarchive|Beat Mekanik|Encryption/.test(html)) out.push('the old Encryption credit is still on the page');
    const nowrap = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/([^{}]*)\{\s*white-space:\s*nowrap;\s*\}/g) ?? [];
    for (const sel of ['.demo__credit a']) {
      if (!nowrap.some((rule) => rule.split('{')[0].split(',').map((s) => s.trim()).includes(sel))) out.push(`${sel} can wrap`);
    }
    return out;
  },

  // The bar's mark, the favicon and the menu-bar icon are one glyph, derived
  // from the icon master by gen-mark.mjs. Re-derive it and hold each consumer
  // to the result, so a hand edit to any of them fails here.
  async mark() {
    const out = [];
    const gen = await import(pathToFileURL(join(site, 'test/gen-mark.mjs')).href);
    const mark = gen.deriveMark();
    if (read('favicon.svg') !== gen.faviconSVG(mark)) out.push('favicon.svg is not what gen-mark.mjs derives');
    if (html.match(gen.GLYPH_IN_PAGE)?.[0] !== gen.inlineGlyph(mark)) out.push('the #mark symbol in index.html is not what gen-mark.mjs derives');
    if (!html.includes('<use href="#mark"')) out.push('nothing uses #mark');
    const swift = readFileSync(join(repo, 'Sources/NotchApp/App/MagnetiteMark.swift'), 'utf8');
    if (swift !== gen.markSwift(mark)) out.push('MagnetiteMark.swift is not what gen-mark.mjs derives');
    if (out.length > 1) out.push('rerun node site/test/gen-mark.mjs');
    // The symbol sheet is an inline <svg>, 300×150 by default: without a zero-size
    // rule it pushes the whole page down on a phone (2026-10-29, a 157 px gap).
    const sheet = html.match(/<svg class="([\w-]+)"[^>]*>\s*<symbol/)?.[1];
    const sized = sheet && css.match(new RegExp(`\\.${sheet}\\s*\\{[^}]*\\}`))?.[0];
    if (!sized || !/width:\s*0[;\s]/.test(sized) || !/height:\s*0[;\s]/.test(sized)) out.push(`the #mark symbol sheet (.${sheet}) has no zero width and height in magnetite.css, so it takes 150 px of the page`);
    return out;
  },

  // The film is the app's own panel, and its poster and box are its size, so
  // nothing jumps when it loads and the poster is not a stale frame from another cut.
  demo() {
    const out = [];
    const video = tags.find((t) => t.name === 'video');
    if (!video) return ['no video'];
    const source = tags.find((t) => t.name === 'source' && t.at > video.at);
    const film = join(site, source?.attrs.src ?? '');
    if (!source || !existsSync(film)) return [`video source ${source?.attrs.src} is not a file`];
    const [codec, fw, fh] = mp4Video(readFileSync(film));
    if (codec !== 'h264') out.push(`the film is ${codec}; Safari and every browser play h264`);
    if (`${fw}×${fh}` !== `${video.attrs.width}×${video.attrs.height}`) out.push(`the film is ${fw}×${fh}, the video tag says ${video.attrs.width}×${video.attrs.height}`);
    const poster = readFileSync(join(site, video.attrs.poster ?? ''));
    const [pw, ph] = webpSize(poster);
    if (`${pw}×${ph}` !== `${fw}×${fh}`) out.push(`the poster is ${pw}×${ph}, the film ${fw}×${fh}`);
    if (statSync(film).size > 6e6) out.push(`the film is ${(statSync(film).size / 1e6).toFixed(1)} MB; keep it under 6`);
    for (const attr of ['muted', 'playsinline', 'loop']) if (!(attr in video.attrs)) out.push(`the video is not ${attr}`);
    if (!described(video)) out.push('the video has no description');
    for (const hook of ['data-demo-play', 'data-demo-sound']) if (!tags.some((t) => t.name === 'button' && hook in t.attrs)) out.push(`no button[${hook}]`);
    return out;
  },

  // The clips under the film are cut from it (test/bake-glow.py): h264, the box
  // and poster their own size, silent, and played by site.js only on screen.
  clips() {
    const out = [];
    const clips = tags.filter((t) => t.name === 'video' && 'data-clip' in t.attrs);
    if (clips.length < 2) out.push(`${clips.length} clips under the film`);
    for (const clip of clips) {
      const src = clip.attrs.src ?? '';
      if (!existsSync(join(site, src))) { out.push(`clip ${src} is not a file`); continue; }
      const [codec, fw, fh] = mp4Video(readFileSync(join(site, src)));
      if (codec !== 'h264') out.push(`${src} is ${codec}, not h264`);
      if (`${fw}×${fh}` !== `${clip.attrs.width}×${clip.attrs.height}`) out.push(`${src} is ${fw}×${fh}, its tag says ${clip.attrs.width}×${clip.attrs.height}`);
      // The notch's clips are drawn small; 800 px sources read soft on a Retina
      // screen (11-02 refilm at 2x and 3x).
      if (/^media\/(lyrics|closed)\.mp4$/.test(src) && fw < 1440) out.push(`${src} is ${fw} px wide, under 1440`);
      const [pw, ph] = webpSize(readFileSync(join(site, clip.attrs.poster ?? '')));
      if (`${pw}×${ph}` !== `${fw}×${fh}`) out.push(`${src}'s poster is ${pw}×${ph}`);
      if (statSync(join(site, src)).size > 1e6) out.push(`${src} is over 1 MB`);
      for (const attr of ['muted', 'playsinline', 'loop']) if (!(attr in clip.attrs)) out.push(`${src} is not ${attr}`);
      if ('autoplay' in clip.attrs) out.push(`${src} autoplays; site.js plays it on screen and not under Reduce Motion`);
      if (!described(clip)) out.push(`${src} has no description`);
    }
    return out;
  },

  // The gestures' loops on the journey's screen: one per named gesture, h264 in
  // the film's own box, silent and small, played by site.js with the film (never
  // autoplay), hidden from screen readers since the list names each gesture.
  loops() {
    const out = [];
    const moves = tags.filter((t) => t.name === 'video' && 'data-move' in t.attrs);
    if (moves.length !== 3) out.push(`${moves.length} gesture loops, not 3`);
    for (const move of moves) {
      const src = move.attrs.src ?? '';
      if (!existsSync(join(site, src))) { out.push(`loop ${src} is not a file`); continue; }
      const [codec, fw, fh] = mp4Video(readFileSync(join(site, src)));
      if (codec !== 'h264') out.push(`${src} is ${codec}, not h264`);
      if (`${fw}×${fh}` !== `${move.attrs.width}×${move.attrs.height}`) out.push(`${src} is ${fw}×${fh}, its tag says ${move.attrs.width}×${move.attrs.height}`);
      if (statSync(join(site, src)).size > 4e5) out.push(`${src} is over 400 KB`);
      for (const attr of ['muted', 'playsinline', 'loop']) if (!(attr in move.attrs)) out.push(`${src} is not ${attr}`);
      if ('autoplay' in move.attrs) out.push(`${src} autoplays; site.js plays it with the film`);
      if (move.attrs['aria-hidden'] !== 'true') out.push(`${src} is not aria-hidden; the list already names the gesture`);
    }
    // Started once, then re-armed from each frame: a callback fires only once.
    if ((read('js/site.js').match(/requestVideoFrameCallback\??\.?\(touch\)/g) ?? []).length < 2) out.push('the trackpad no longer follows the swipe loop');
    // 11-05: the fingers swiped left (the film skips forward, a swipe to
    // the right) and snapped back at the loop's start. Sample the curve over the
    // loop and across its seam at 60 fps: the stroke goes right, and a finger
    // you can see never moves more than a smooth step in one frame.
    const src = read('js/site.js').match(/const swipeAt = (\(t\) => \{[\s\S]*?\n\};)/)?.[1];
    if (!src) return [...out, 'site.js has no swipeAt(t) curve for the trackpad fingers'];
    const swipeAt = new Function(`return ${src.slice(0, -1)}`)();
    const loop = 149 / 60, at = (i) => swipeAt((i / 60) % loop);
    const swiped = swipeAt(1.3).x - swipeAt(0.9).x;
    if (!(swiped > 8)) out.push(`the trackpad's fingers move ${swiped.toFixed(1)} across the skip; they swipe right, as the film skips forward`);
    let worst = 0;
    for (let i = 0; i < 2 * 149; i++) {
      const a = at(i), b = at(i + 1);
      if (Math.min(a.o, b.o) > 0.05) worst = Math.max(worst, Math.abs(b.x - a.x));
    }
    if (worst > 2) out.push(`a visible finger jumps ${worst.toFixed(1)} in one frame; it moves back only while lifted`);
    return out;
  },

  // No simulations. The page runs one module, site.js, which drives the film's
  // two buttons; the old canvas sims cost a fan spin and a second of main thread.
  // It draws only the light and the desktop, from 160 px stills (10-31): 8 KB
  // holds that, not a sim.
  script() {
    const out = [];
    const scripts = tags.filter((t) => t.name === 'script' && t.attrs.type !== 'application/ld+json');
    if (scripts.length !== 1 || scripts[0].attrs.src !== 'js/site.js') out.push(`scripts: ${scripts.map((s) => s.attrs.src ?? 'inline').join(', ')}`);
    const js = readdirSync(join(site, 'js'));
    if (js.join() !== 'site.js') out.push(`site/js holds ${js.join(', ')}`);
    const code = read('js/site.js');
    if (/AudioContext|Worklet|getContext\('webgl/i.test(code)) out.push('site.js simulates or listens to audio again');
    if (statSync(join(site, 'js/site.js')).size > 8000) out.push('site.js grew past 8 KB');
    return out;
  },

  // US spelling in everything a visitor or crawler reads. The British forms of
  // "license", "notarized" and "visualizer" shipped until a review caught them (2026-10-29).
  spelling() {
    const out = [];
    const uk = /\b(licence|colour\w*|favourite\w*|notaris\w*|organis\w*|visualis\w*|authoris\w*|normalis\w*|programme|centre[sd]?|behaviour\w*|catalogue|grey)\b/gi; // us-spelling: ok
    for (const page of [...pageFiles(), 'llms.txt']) {
      const text = read(page).replace(/https?:\/\/\S+/g, '');
      for (const m of text.matchAll(uk)) out.push(`${page} says "${m[0]}"; write US English`);
    }
    return out;
  },

  // The page has no color of its own: every color in its stylesheets is a
  // neutral, so the recording is the only color on screen. A pink full stop
  // was added as flair and read as random (2026-10-29).
  accent() {
    const out = [];
    for (const name of ['css/type.css', 'css/magnetite.css', 'css/legal.css']) {
      const text = read(name).replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of text.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/gi)) {
        const hex = m[1] && (m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]);
        const rgb = hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) : [m[2], m[3], m[4]].map(Number);
        if (Math.max(...rgb) - Math.min(...rgb) > 12) out.push(`${name} uses ${m[0]}, a color; the page keeps to neutrals`);
      }
    }
    return out;
  },

  // Close up, the recording is the one color in the window too: the screen's
  // song field drains to gray as the camera arrives, and is gray before the
  // first gesture is named. Behind the player the field read as a brown
  // gradient; the gray makes the player pop (2026-10-29).
  gray() {
    const wall = css.match(/\.mac__wall \{\s*animation: (\w+) [^}]*animation-timeline: --journey;\s*animation-range: contain ([\d.]+)% contain ([\d.]+)%/);
    if (!wall) return ['.mac__wall has no animation on the journey'];
    const out = [];
    // From grayscale(0), not none: a filter that comes on partway down the journey
    // rebuilds the layer, and a phone redraws the screen mid-scroll (10-30, mobile).
    if (!new RegExp(`@keyframes ${wall[1]} \\{\\s*from \\{ filter: grayscale\\(0\\); \\}\\s*to \\{ filter: grayscale\\(1\\); \\}`).test(css)) out.push(`@keyframes ${wall[1]} has to run from filter: grayscale(0) to grayscale(1)`);
    const first = css.match(/\.moves li:nth-child\(1\) \{[^}]*animation-range: contain ([\d.]+)%/);
    if (!first) out.push('no range for the first gesture');
    else if (Number(wall[3]) > Number(first[1])) out.push(`the screen is gray only at ${wall[3]}%, after the first gesture comes at ${first[1]}%`);
    return out;
  },

  // The MacBook is drawn to Apple's measurements, not by eye. These are read
  // off Apple's top-down store photo of the 14-inch (mbp14-spaceblack-gallery2,
  // the body 1298 px wide) in hundredths of the body's width. The grilles were
  // drawn at half their width until a review caught it (2026-10-29).
  // Song changes. As the page's layers (four lights, four desktops, each
  // desktop's two turning copies wider than the screen) the songs held some
  // 500-700 MB on a phone (412 wide), past what Android Chrome keeps drawn, and
  // it dropped their tiles mid-scroll: blocks of the light and the screen
  // blinking out, the "spazzing" seen three passes running (10-30). Now
  // each is one canvas at its stills' size, drawn while on screen. The song
  // going stays whole under the one coming in, so the light never dims
  // mid-change. Every glow is opaque color under glow-mask.webp: the tour's lost
  // its falloff to it once and drew flat blocks of color around the clips.
  songs() {
    const out = [];
    const js = read('js/site.js');
    if (!html.includes('<canvas data-glow width="120" height="80">')) out.push('the light is not one canvas the size of its stills');
    if (!html.includes('<canvas data-wall width="160" height="104">')) out.push('the desktop is not one canvas the size of its stills');
    if (/data-for=/.test(html) || /\.mac__wall \[data-for\]|\.glow i\b|@keyframes turn/.test(css)) out.push('the songs are drawn as page layers again');
    if (!js.includes('const layers = k < 1 ? [[went, 1], [shown, k]] : [[shown, 1]];')) out.push('the song going does not stay whole until it is covered');
    if (!/drawing = requestAnimationFrame\(draw\)/.test(js) || !js.includes('if (onScreen && (lightDue || !still.matches))')) out.push('the desktop is drawn while off screen');
    if (!js.includes("glow.globalCompositeOperation = 'destination-in'; glow.globalAlpha = 1; glow.drawImage(art.mask")) out.push('the light has no glow-mask.webp; it is a flat block without it');
    const body = css.match(/(?:^|\n)\.shot__media::before \{([^}]*)\}/)?.[1] ?? '';
    if (!/(?:^|\s)mask: url\(\.\.\/media\/glow-mask\.webp\)/.test(body)) out.push('.shot__media::before has no glow-mask.webp; the glows are flat blocks without it');
    return out;
  },
  deck() {
    const out = [];
    const text = read('css/magnetite.css');
    const rule = (sel) => text.match(new RegExp(`^${sel.replace(/[.:]/g, '\\$&')} \\{([^}]*)\\}`, 'm'))?.[1] ?? '';
    const num = (decls, prop) => decls.match(new RegExp(`(?:^|[\\s;])${prop}:\\s*([\\d.]+)cqw`))?.[1];
    const near = (what, got, want) => {
      if (got === undefined || Number.isNaN(Number(got))) out.push(`${what} is not set in cqw`);
      else if (Math.abs(Number(got) - want) > 0.3) out.push(`${what} is ${got}cqw; Apple's photo measures ${want}`);
    };
    const deck = rule('.mac__deck');
    const cols = deck.match(/grid-template-columns:\s*([\d.]+)cqw\s+([\d.]+)cqw\s+([\d.]+)cqw/);
    const gap = num(deck, 'column-gap');
    if (!cols) out.push('.mac__deck has no three-column grid in cqw');
    else {
      near('the grille width', cols[1], 4.4);
      near('the keyboard well width', cols[2], 89.4);
      near('the grille inset from the side', (100 - Number(cols[1]) * 2 - Number(cols[2]) - Number(gap) * 2) / 2, 0.6);
    }
    near('the well top', num(deck, 'padding-top'), 5.55);
    near('the grille height', num(rule('.mac__grille'), 'height'), 33.9);
    const pad = rule('.mac__pad');
    near('the trackpad width', num(pad, 'width'), 41.4);
    near('the trackpad height', num(pad, 'height'), 25.9);
    const scoop = rule('.mac__front::before');
    near('the front scoop width', num(scoop, 'width'), 17);
    near('the front scoop left', num(scoop, 'left'), 41.5);
    return out;
  },

  // Chrome sorts the faces of the 3D MacBook itself, and two faces in one plane
  // are ordered by rounding noise: at some scroll positions half the screen went
  // behind the lid's black for one frame (tools/flickercheck.mjs, 2026-10-29), so
  // the screen sits a pixel above the lid. The deck's halftone is finer than the
  // pixels it lands on once the camera lays it edge-on and is sampled without
  // mipmaps, so it crawls as moire unless it is blurred as the camera arrives;
  // 3px, started by 6% of the journey, was the least that held at 1280 wide.
  flicker() {
    const out = [];
    const rule = (sel) => css.match(new RegExp(`(?:^|\\s)${sel.replace(/[.>*]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? '';
    const lift = rule('.mac__screen').match(/(?:^|[\s;])transform:\s*translateZ\(\s*([\d.]+)px\s*\)/)?.[1];
    if (!lift || Number(lift) < 0.5) out.push(".mac__screen sits in the lid's plane; keep it translateZ(1px) above, so the two never swap places");
    const base = css.match(/\.mac__base > \* \{\s*animation: ([^;]+);\s*animation-timeline: ([^;]+);\s*animation-range: ([^;]+);/);
    if (!base) return [...out, '.mac__base > * has no animation on the journey'];
    const at = base[1].split(',').map((a) => a.trim().split(/\s+/)[0]).indexOf('soften');
    if (at < 0) return [...out, 'the deck is not softened as the camera lays it edge-on'];
    const range = base[3].split(',')[at]?.match(/contain ([\d.]+)% contain ([\d.]+)%/);
    if (!range || Number(range[1]) > 6) out.push(`the softening starts at ${range?.[1] ?? '?'}% of the journey; it has to start by 6%`);
    const blur = css.match(/@keyframes soften \{\s*from \{ filter: blur\(0\); \}\s*to \{ filter: blur\(([\d.]+)px\); \}/)?.[1];
    if (!blur || Number(blur) < 3) out.push(`the deck is blurred from blur(0) to ${blur ?? '?'}px; 2px left the moire at 1280 wide, 3px held`);
    // Blur is applied before projection, so near the hinge the deck's print
    // still crawled in the margin strip (2026-11-04, real Chrome GPU at
    // 1280x800@1: 12 hotspots with the fade starting at 21%, 8 at 18%, 0 at 17%).
    const fadeAt = base[1].split(',').map((a) => a.trim().split(/\s+/)[0]).indexOf('fade');
    const fade = base[3].split(',')[fadeAt]?.match(/contain ([\d.]+)% contain ([\d.]+)%/);
    if (fadeAt < 0 || !fade || Number(fade[1]) > 17) out.push(`the deck starts fading at ${fade?.[1] ?? '?'}% of the journey; it has to start by 17%, or its print crawls near the hinge`);
    return out;
  },

  // A phone's compositor moves opacity, transform and filter in step with the
  // scroll; any other property in a keyframe sends that whole animation to the
  // page's thread, which on a phone ran a range behind the camera: the headline
  // showed over a zoomed-in MacBook and the MacBook jumped (2026-10-30). So a
  // keyframe that moves something animates only those, and what has to hide
  // does it in a visibility-only keyframe of its own.
  compositor() {
    const out = [];
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const moving = new Set(['opacity', 'transform', 'filter', 'rotate', 'scale', 'translate']);
    for (const m of bare.matchAll(/@keyframes ([\w-]+) \{((?:[^{}]*\{[^}]*\})*)\s*\}/g)) {
      const props = [...new Set([...m[2].matchAll(/([a-z-]+)\s*:/g)].map((x) => x[1]))];
      if (props.length === 1 && props[0] === 'visibility') continue;
      const off = props.filter((x) => !moving.has(x));
      if (off.length) out.push(`@keyframes ${m[1]} animates ${off.join(', ')}, which a phone can't composite`);
    }
    if (/\.journey__pin \{[^}]*perspective/.test(bare)) out.push('the pin has its own perspective; keep the eye in the MacBook\'s transform');
    // Two animations on one element that move the same property can't be
    // composited together: the headline's fade and its return ran on the
    // page's thread and it trailed the camera.
    const moves = {};
    for (const m of bare.matchAll(/@keyframes ([\w-]+) \{((?:[^{}]*\{[^}]*\})*)\s*\}/g)) {
      moves[m[1]] = [...m[2].matchAll(/([a-z-]+)\s*:/g)].map((x) => x[1]).filter((x) => moving.has(x));
    }
    for (const m of bare.matchAll(/([^{}]+)\{[^}]*?(?:^|[\s;])animation:\s*([^;}]+)/g)) {
      const names = m[2].split(',').map((a) => a.trim().split(/\s+/)[0]);
      const seen = new Map();
      for (const n of names) for (const p of moves[n] ?? []) {
        if (seen.has(p) && seen.get(p) !== n) out.push(`${m[1].trim()} moves ${p} in both ${seen.get(p)} and ${n}; one animation per property, or neither is composited`);
        seen.set(p, n);
      }
    }
    return out;
  },

  // The film sits on the drawn screen at the size it was filmed, so its notch is
  // the drawn notch. 0.1.13 placed a 400-point take as if it were 800 points wide,
  // and the notch on the MacBook read twice its real size.
  scale() {
    const out = [];
    const take = readFileSync(join(repo, 'tools/notchtake.swift'), 'utf8')
      .match(/let film = \(x: ([\d.]+), y: [\d.]+, w: ([\d.]+), h: [\d.]+/);
    if (!take) return ['tools/notchtake.swift no longer names the film rect'];
    const [x, w] = [Number(take[1]), Number(take[2])];
    const film = css.match(/^\.mac__film \{[^}]*\}/m)?.[0] ?? '';
    const pct = (prop) => Number(film.match(new RegExp(`[\\s;{]${prop}:\\s*([\\d.]+)%`))?.[1]);
    if (Math.abs(pct('left') - (x / 1512) * 100) > 0.05) out.push(`.mac__film left is ${pct('left')}%; the take starts at ${x} of 1512 points`);
    if (Math.abs(pct('width') - (w / 1512) * 100) > 0.05) out.push(`.mac__film width is ${pct('width')}%; the take is ${w} of 1512 points`);
    // Pushed in, the film fills --fw, so the lid is (1512 / w) films of screen
    // and the 312.6 mm lid holds the 302.5 mm screen.
    // The camera's last push (--zoom) counts toward it.
    const macw = Number(css.match(/--macw: calc\(var\(--fw\) \* ([\d.]+)\)/)?.[1]);
    const zoom = Number(css.match(/--zoom: ([\d.]+);/)?.[1] ?? 1);
    if (!/@keyframes push \{[^@]*translateZ\(calc\(var\(--p\) \* \(1 - 1 \/ var\(--zoom\)\)\)\)/.test(css)) out.push('the push no longer ends at --zoom');
    const want = (1512 / w) * (312.6 / 302.5);
    if (Math.abs(macw * zoom - want) > 0.01) out.push(`the lid ends ${(macw * zoom).toFixed(4)} films wide; a ${w}-point take needs ${want.toFixed(4)}`);
    return out;
  },

  // The gestures under the film take turns: each line has gone before the next
  // comes, so no scroll position shows two on top of each other. Overlapping
  // ranges put "Drag" over "Swipe" mid-scroll (2026-10-29).
  moves() {
    const ranges = [...css.matchAll(/\.moves li:nth-child\((\d)\) \{[^}]*animation-range: contain ([\d.]+)% contain ([\d.]+)%/g)].map((m) => m.slice(1).map(Number));
    if (ranges.length !== 3) return [`found ${ranges.length} gesture ranges, expected 3`];
    const out = [];
    for (let i = 1; i < ranges.length; i++) {
      if (ranges[i][1] < ranges[i - 1][2]) out.push(`gesture ${ranges[i][0]} comes at ${ranges[i][1]}%, before gesture ${ranges[i - 1][0]} has gone at ${ranges[i - 1][2]}%`);
    }
    return out;
  },

  // The product's name is on screen from the first frame and on the dock that
  // follows the reader; the page had it only in the footer.
  name() {
    const out = [];
    const main = html.indexOf('<main');
    const brand = tags.find((t) => t.name === 'a' && /\bbrand\b/.test(t.attrs.class ?? ''));
    if (!brand || brand.at > main) out.push('no .brand link before <main>');
    else if (!/^Magnetite$/.test(textOf(brand))) out.push(`the brand link reads "${textOf(brand)}", not Magnetite`);
    const dock = tags.find((t) => 'data-dock' in t.attrs);
    if (!dock || !/Magnetite/.test(textOf(dock))) out.push('the dock does not name Magnetite');
    for (const page of pageFiles().filter((f) => f !== 'index.html')) {
      if (!/class="legal__home"[^>]*>(?:<img[^>]*>)?Magnetite</.test(read(page))) out.push(`${page} has no Magnetite link home`);
    }
    return out;
  },

  // The dock counts only a Download button that can be seen. The hero's stays
  // inside the window while the film holds it, faded out, and an
  // IntersectionObserver counted it: no way to the download for the whole
  // journey (2026-10-29).
  dock() {
    const code = read('js/site.js');
    if (/checkVisibility\?\.\(\{[^}]*opacityProperty: true[^}]*visibilityProperty: true/.test(code)) return [];
    return ['site.js does not ask checkVisibility whether a Download button is faded or hidden'];
  },

  // Every local href and src on every page is a file that ships. deploy.sh drops
  // test/ and downloads/, so a link into either is a 404 in production.
  links() {
    const out = [];
    for (const page of pageFiles()) {
      const text = read(page);
      for (const m of text.matchAll(/\b(?:href|src|poster)="([^"#:]+?)(?:#[^"]*)?"/g)) {
        const path = m[1];
        if (/^(test|downloads)\//.test(path)) out.push(`${page} links ${path}, which deploy.sh does not publish`);
        else if (!existsSync(join(site, path))) out.push(`${page} links ${path}, which is not a file`);
      }
      for (const m of text.matchAll(/href="#([^"]+)"/g)) {
        if (!text.includes(`id="${m[1]}"`)) out.push(`${page} links #${m[1]}, which no element carries`);
      }
    }
    for (const file of readdirSync(join(site, 'media'))) {
      // site.js names the songs' stills by template: media/field-${song}.webp.
      const js = read('js/site.js'), [, kind, song] = file.match(/^(field|glow)-(\w+)\.webp$/) ?? [];
      const used = [html, read('llms.txt'), css, js].some((t) => t.includes(`media/${file}`))
        || (kind && js.includes(`media/${kind}-\${song}.webp`) && js.includes(`'${song}']`));
      if (!used) out.push(`media/${file} ships but nothing uses it`);
    }
    return out;
  },

  // Every page a search result can open names its own address: a canonical, the
  // same address in og:url, and a share card, so a link pasted anywhere shows the
  // page it points to. The noindex 404 is the one page left out.
  share() {
    const out = [];
    for (const f of indexable()) {
      const text = pageText(f);
      const canon = canonicalOf(text);
      const want = f === 'index.html' ? 'https://magnetite.app/' : `https://magnetite.app/${f}`;
      if (canon !== want) out.push(`${f} canonical is ${canon}, want ${want}`);
      for (const key of ['og:title', 'og:description', 'og:url', 'og:image', 'og:image:alt', 'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image']) {
        if (meta(text, key) === undefined) out.push(`${f} has no ${key}`);
      }
      if (meta(text, 'og:url') !== canon) out.push(`${f} og:url is not its canonical`);
      const image = meta(text, 'og:image')?.replace('https://magnetite.app/', '');
      if (!image || !existsSync(join(site, image))) out.push(`${f} og:image ${image} is not a file`);
    }
    return out;
  },

  // A guide answers its query in its first paragraph, with the requirement and the
  // download, so a search click lands on the answer and on the way to the app. It is
  // a page of its own: a title that names the product, a description of search length,
  // and an entry in the sitemap and llms.txt. Its clips wait for a press (a guide has
  // no script to hold a clip to the screen), and every picture is described and sized.
  guides() {
    const out = [];
    const sitemap = read('sitemap.xml');
    const llms = read('llms.txt');
    for (const f of guideFiles()) {
      const text = pageText(f);
      const url = `https://magnetite.app/${f}`;
      if (canonicalOf(text) !== url) out.push(`${f} canonical is ${canonicalOf(text)}, want ${url}`);
      if (!sitemap.includes(`<loc>${url}</loc>`)) out.push(`${f} is not in sitemap.xml`);
      if (!llms.includes(`(${url})`)) out.push(`${f} is not in llms.txt`);
      if (meta(text, 'robots') !== 'index, follow') out.push(`${f} is not marked index, follow`);
      const title = text.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
      if (!/ \| Magnetite$/.test(title) || title.length > 70) out.push(`${f} title "${title}" must end "| Magnetite" and stay under 70 characters`);
      const desc = meta(text, 'description') ?? '';
      if (desc.length < 60 || desc.length > 165) out.push(`${f} description is ${desc.length} characters, want 60 to 165`);
      if ((text.match(/<h1\b/g) ?? []).length !== 1) out.push(`${f} needs exactly one h1`);
      const lede = text.match(/<p class="legal__lede">([\s\S]*?)<\/p>/);
      if (!lede) out.push(`${f} has no answer paragraph (p.legal__lede)`);
      else {
        if (lede.index > text.indexOf('<h2')) out.push(`${f}'s answer comes after its first heading`);
        if (!lede[1].includes(releaseZip)) out.push(`${f}'s answer does not link the pinned release ZIP`);
        for (const need of ['macOS 26', 'Apple silicon']) if (!lede[1].includes(need)) out.push(`${f}'s answer does not say ${need}`);
      }
      const clips = [...text.matchAll(/<video\b([^>]*)>\s*<source src="([^"]+)"/g)];
      if (clips.length !== (text.match(/<video\b/g) ?? []).length) out.push(`${f} has a video with no source line this check reads`);
      for (const [, tagAttrs, src] of clips) {
        const a = attrsOf(tagAttrs);
        if ('autoplay' in a) out.push(`${f}'s ${src} autoplays; a guide has no script to hold it to the screen`);
        if (a.preload !== 'none') out.push(`${f}'s ${src} preloads (${a.preload ?? 'default'}); want none`);
        if (!('controls' in a)) out.push(`${f}'s ${src} has no controls to press`);
        for (const id of (a['aria-describedby'] ?? '').split(/\s+/).filter(Boolean)) {
          if (!text.includes(`id="${id}"`)) out.push(`${f}'s ${src} is described by #${id}, which is not on the page`);
        }
        if (!existsSync(join(site, src))) { out.push(`${f}'s ${src} is not a file`); continue; }
        const [codec, fw, fh] = mp4Video(readFileSync(join(site, src)));
        if (codec !== 'h264') out.push(`${src} is ${codec}, not h264`);
        if (`${fw}×${fh}` !== `${a.width}×${a.height}`) out.push(`${src} is ${fw}×${fh}, its tag says ${a.width}×${a.height}`);
        const [pw, ph] = webpSize(readFileSync(join(site, a.poster ?? '')));
        if (`${pw}×${ph}` !== `${fw}×${fh}`) out.push(`${src}'s poster is ${pw}×${ph}, the film ${fw}×${fh}`);
      }
      for (const m of text.matchAll(/<img\b([^>]*)>/g)) {
        const a = attrsOf(m[1]);
        if (!('alt' in a)) out.push(`${f} has an image with no alt`);
        if (a.src === 'favicon.svg') continue; // the 22 px mark beside the name is decoration
        if (!a.alt) out.push(`${f}'s ${a.src} has an empty alt; describe the picture`);
        if (a.loading !== 'lazy') out.push(`${f}'s ${a.src} is not loading="lazy"`);
        if (!existsSync(join(site, a.src ?? ''))) { out.push(`${f} shows ${a.src}, which is not a file`); continue; }
        const [w, h] = webpSize(readFileSync(join(site, a.src)));
        if (`${w}×${h}` !== `${a.width}×${a.height}`) out.push(`${a.src} is ${w}×${h}, its tag says ${a.width}×${a.height}`);
      }
      const page = ldBlocks(text).find((b) => b['@type'] === 'WebPage');
      if (!page || page.url !== url) out.push(`${f} has no WebPage structured data for its own address`);
    }
    return out;
  },

  // The product's publisher is a named organization the structured data can point
  // to, with a logo that is a file on the site: the poured-M icon, not a stock image.
  organization() {
    const out = [];
    const blocks = ldBlocks(html);
    const org = blocks.find((b) => b['@type'] === 'Organization');
    const app = blocks.find((b) => b['@type'] === 'SoftwareApplication');
    if (!org) return ['index.html has no Organization structured data'];
    if (!org.name) out.push('the Organization has no name');
    const logo = org.logo?.replace('https://magnetite.app/', '');
    if (!logo || !existsSync(join(site, logo))) out.push(`the Organization logo ${org.logo} is not a file`);
    if (!org['@id'] || app?.publisher?.['@id'] !== org['@id']) out.push('the SoftwareApplication does not name the Organization as its publisher');
    return out;
  },

  // The sitemap lists every page a search engine may index and nothing else: each
  // entry is a file that ships, and each indexable file is listed. No <lastmod>:
  // hand-kept dates sat at 10-31 while six pages changed through 11-06, and a
  // crawler that finds lastmod wrong stops trusting it.
  sitemap() {
    const out = [];
    const xml = read('sitemap.xml');
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    if (xml.includes('<lastmod>')) out.push('sitemap.xml carries a hand-kept <lastmod>; drop it');
    const want = indexable().map((f) => (f === 'index.html' ? 'https://magnetite.app/' : `https://magnetite.app/${f}`));
    for (const w of want) if (!locs.includes(w)) out.push(`${w} is not in sitemap.xml`);
    for (const l of locs) {
      const file = l.replace('https://magnetite.app/', '') || 'index.html';
      if (!existsSync(join(site, file))) out.push(`sitemap.xml lists ${l}, which is not a file`);
      else if (!want.includes(l)) out.push(`sitemap.xml lists ${l}, which is noindex`);
    }
    return out;
  },

  // Crawlers are told where the sitemap is, and no rule keeps them from a page that
  // should be found.
  robots() {
    const out = [];
    const txt = read('robots.txt');
    if (!/^Sitemap: https:\/\/magnetite\.app\/sitemap\.xml$/m.test(txt)) out.push('robots.txt does not name the sitemap');
    const disallow = [...txt.matchAll(/^Disallow: (\S+)$/gm)].map((m) => m[1]);
    for (const f of indexable()) for (const d of disallow) if (`/${f}`.startsWith(d)) out.push(`robots.txt disallows /${f} (${d})`);
    return out;
  },

  // No ruled hairlines: the full-width rules are a standing rejection. Sections are
  // set apart by space, so no stylesheet draws a border and no page has an <hr>.
  hairline() {
    const out = [];
    for (const name of ['css/magnetite.css', 'css/legal.css']) {
      const bare = read(name).replace(/\/\*[\s\S]*?\*\//g, '');
      if (/border-(top|bottom|block)\b/.test(bare)) out.push(`${name} draws a border-top, border-bottom or border-block rule`);
    }
    for (const f of pageFiles()) if (/<hr\b/.test(pageText(f))) out.push(`${f} has an <hr>, a ruled line`);
    return out;
  },

  // Pictures and clips load when they are needed. Every picture bigger than the 22 px
  // mark is lazy, and every clip waits for a press or for the page's script to see it.
  // The one exception is the hero film, which is the first picture and is checked by demo().
  lazy() {
    const out = [];
    for (const f of pageFiles()) {
      const text = pageText(f);
      for (const m of text.matchAll(/<img\b([^>]*)>/g)) {
        const a = attrsOf(m[1]);
        if (Number(a.width ?? 0) > 32 && a.loading !== 'lazy') out.push(`${f}'s ${a.src} is ${a.width} px and not loading="lazy"`);
      }
      for (const m of text.matchAll(/<video\b([^>]*)>/g)) {
        const a = attrsOf(m[1]);
        if ('data-demo' in a) continue;
        if ('autoplay' in a) out.push(`${f} has a clip (${a.poster}) that autoplays`);
        if (a.preload !== 'none') out.push(`${f} has a clip (${a.poster}) with preload ${a.preload ?? 'default'}; want none`);
      }
    }
    return out;
  },
};

// The first video sample entry in the film's sample table: its codec and size.
// Read from the bytes rather than ffprobe, which check-runtime's PATH does not carry.
function mp4Video(buf) {
  const stsd = buf.indexOf('stsd');
  if (stsd < 0) return ['none', 0, 0];
  const entry = stsd + 4 + 8; // version and flags, entry count
  const type = buf.toString('ascii', entry + 4, entry + 8);
  const codec = { avc1: 'h264', avc3: 'h264', hvc1: 'hevc', hev1: 'hevc', av01: 'av1' }[type] ?? type;
  return [codec, buf.readUInt16BE(entry + 8 + 24), buf.readUInt16BE(entry + 8 + 26)];
}

function webpSize(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') return [0, 0];
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') return [1 + buf.readUIntLE(24, 3), 1 + buf.readUIntLE(27, 3)];
  if (chunk === 'VP8L') {
    const b = buf.readUInt32LE(21);
    return [1 + (b & 0x3fff), 1 + ((b >> 14) & 0x3fff)];
  }
  return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
}

const names = args.only ? [args.only] : Object.keys(CHECKS);
let failed = 0;
for (const name of names) {
  if (!CHECKS[name]) { console.error(`no check named ${name}`); process.exit(2); }
  let problems;
  try { problems = await CHECKS[name](); } catch (e) { problems = [`threw: ${e.message}`]; }
  if (problems.length) {
    failed++;
    console.log(`FAIL ${name}`);
    for (const p of problems) console.log(`     ${p}`);
  } else {
    console.log(`ok   ${name}`);
  }
}
process.exit(failed ? 1 : 0);
