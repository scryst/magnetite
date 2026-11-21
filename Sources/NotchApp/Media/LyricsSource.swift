import Foundation
import CryptoKit

/// Synced lyrics from LRCLIB (lrclib.net): free, keyless and answering for Spotify and
/// Music alike by title, artist, album and length, so nobody signs in to anything.
/// Spotify's own lyrics endpoint is private. NetEase Cloud Music, also keyless, is
/// asked only when LRCLIB has no synced record or cannot answer, so a day of LRCLIB
/// outage (502 on every request, 2026-10-31) no longer empties the stage.
///
/// Every answer is kept on disk under Application Support, so a song is asked about
/// once. A definite "none" is kept for a few days, since LRCLIB grows; a failed request
/// is not kept at all.
enum LyricsSource {

    enum Answer: Equatable, Sendable {
        case synced(SyncedLyrics)
        /// Instrumental, unsynced only, or unknown to LRCLIB: no stage either way.
        case none
    }

    private struct Entry: Codable {
        var synced: String?
        var at: Date
    }

    private static let base = URL(string: "https://lrclib.net/api/")!
    private static let netEase = URL(string: "https://music.163.com/api/")!
    /// LRCLIB asks clients to name themselves.
    private static let agent: String = {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"
        return "Magnetite \(v) (https://magnetite.app)"
    }()
    private static let missKeptFor: TimeInterval = 3 * 86_400
    /// A lyrics reply is a few KB; anything bigger is a broken or hostile upstream, so it is refused, not held in memory.
    static let maxBody = 256 * 1024
    /// The cache is rebuildable: a song asked about again after its file is pruned costs one request.
    /// Internal, not private, so `lyricscheck` pins the values.
    static let cacheMaxAge: TimeInterval = 30 * 86_400
    static let cacheMaxFiles = 2_000
    /// No cookies either way. NetEase's first reply sets one (NMTID), and every search
    /// sent with it answers unrelated songs, so only the first track of a session found
    /// its words.
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieAcceptPolicy = .never
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        return URLSession(configuration: config)
    }()

    static var folder: URL {
        URL.applicationSupportDirectory
            .appending(path: "Magnetite", directoryHint: .isDirectory)
            .appending(path: "Lyrics", directoryHint: .isDirectory)
    }

    /// Nil when the question could not be answered (offline, a timeout); the caller
    /// asks again on the next play of the track.
    static func lyrics(title: String, artist: String, album: String,
                       duration: Double) async -> Answer? {
        guard !title.isEmpty, !artist.isEmpty else { return Answer.none }
        let file = cacheFile(title: title, artist: artist, album: album, duration: duration)
        if let data = try? Data(contentsOf: file),
           let entry = try? JSONDecoder().decode(Entry.self, from: data),
           entry.synced != nil || Date().timeIntervalSince(entry.at) < missKeptFor {
            return answer(entry.synced)
        }
        guard let record = await fetch(title: title, artist: artist, album: album,
                                       duration: duration) else { return nil }
        let synced = record.flatMap { $0.instrumental == true ? nil : $0.syncedLyrics }
            .flatMap { $0.isEmpty ? nil : $0 }
        store(Entry(synced: synced, at: Date()), at: file)
        return answer(synced)
    }

    private static func answer(_ synced: String?) -> Answer {
        synced.flatMap(SyncedLyrics.init(lrc:)).map(Answer.synced) ?? Answer.none
    }

    /// `.some(nil)` is a definite miss; `nil` is a failed question.
    private static func fetch(title: String, artist: String, album: String,
                              duration: Double) async -> LyricsRecord?? {
        let first = await lrclib(title: title, artist: artist, album: album, duration: duration)
        if case .some(.some) = first { return first }
        let second = await netEaseLyrics(title: title, artist: artist, album: album, duration: duration)
        return LyricsRecord.either(first, second)
    }

    private static func lrclib(title: String, artist: String, album: String,
                               duration: Double) async -> LyricsRecord?? {
        // The exact lookup first. It answers 404, or 503 when its upstream sources miss,
        // so any failure here falls through to the search, which is the definite answer.
        var items = [URLQueryItem(name: "track_name", value: title),
                     URLQueryItem(name: "artist_name", value: artist)]
        if !album.isEmpty { items.append(URLQueryItem(name: "album_name", value: album)) }
        if duration > 0 { items.append(URLQueryItem(name: "duration", value: String(Int(duration.rounded())))) }
        let exact = await get("get", items)
        if let (data, status) = exact, status == 200,
           let record = try? JSONDecoder().decode(LyricsRecord.self, from: data),
           LyricsRecord.best(of: [record], duration: duration, album: album, title: title) != nil {
            return .some(record)
        }
        // The exact lookup answers 200 or 404. LRCLIB's busy replies (429, and a 503
        // "ServerOverloaded" on about one request in ten) say nothing about the song, so
        // after one of them an empty search is a failed question, not a miss to keep.
        // The same holds when the exact lookup timed out: LRCLIB may still be fetching
        // the song upstream.
        let settled = LyricsRecord.answered(status: exact?.1)
        for name in LyricsRecord.searchTitles(title) {
            let search = [URLQueryItem(name: "track_name", value: name),
                          URLQueryItem(name: "artist_name", value: LyricsRecord.searchArtist(artist))]
            guard let (data, status) = await get("search", search), status == 200,
                  let records = try? JSONDecoder().decode([LyricsRecord].self, from: data)
            else { return nil }
            if let best = LyricsRecord.best(of: records, duration: duration, album: album, title: title) {
                return .some(best)
            }
        }
        return settled ? .some(nil) : nil
    }

    /// NetEase searches free text, so each title is asked with the first artist and the
    /// answers are held to that artist and the track's length before any words are
    /// fetched. Two candidates at most: past those the search is guessing.
    private static func netEaseLyrics(title: String, artist: String, album: String,
                                      duration: Double) async -> LyricsRecord?? {
        for name in LyricsRecord.searchTitles(title) {
            let query = [URLQueryItem(name: "s", value: "\(name) \(LyricsRecord.searchArtist(artist))"),
                         URLQueryItem(name: "type", value: "1"),
                         URLQueryItem(name: "limit", value: "30")]
            guard let (data, status) = await get("search/get", query, from: netEase), status == 200,
                  let songs = NetEaseLyrics.songs(fromSearch: data) else { return nil }
            let picks = NetEaseLyrics.candidates(songs, artist: artist, duration: duration,
                                                 album: album, title: title)
            for song in picks.prefix(2) {
                let ask = [URLQueryItem(name: "id", value: String(song.id)),
                           URLQueryItem(name: "lv", value: "1")]
                guard let (data, status) = await get("song/lyric", ask, from: netEase), status == 200,
                      let words = NetEaseLyrics.lyric(from: data) else { return nil }
                guard words.instrumental || words.synced != nil else { continue }
                var record = song.record
                record.instrumental = words.instrumental
                record.syncedLyrics = words.synced
                return .some(record)
            }
        }
        return .some(nil)
    }

    /// One request, asked again once after a short wait when the server is busy or the
    /// connection dropped (a Mac just off sleep fails its first). A timeout is not
    /// repeated here: the caller asks again later.
    private static func get(_ path: String, _ items: [URLQueryItem],
                            from root: URL = base) async -> (Data, Int)? {
        var components = URLComponents(url: root.appending(path: path), resolvingAgainstBaseURL: false)!
        components.queryItems = items
        guard let url = components.url else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.setValue(agent, forHTTPHeaderField: "User-Agent")
        for attempt in 0..<2 {
            do {
                let (data, response) = try await session.data(for: request)
                guard let http = response as? HTTPURLResponse, data.count <= maxBody else { return nil }
                if attempt == 0, LyricsRecord.isBusy(status: http.statusCode) {
                    try await Task.sleep(for: .seconds(1.5))
                    continue
                }
                return (data, http.statusCode)
            } catch let error as URLError where attempt == 0 && error.code != .timedOut
                                                 && error.code != .cancelled {
                try? await Task.sleep(for: .seconds(1.5))
            } catch { return nil }
        }
        return nil
    }

    private static func cacheFile(title: String, artist: String, album: String,
                                  duration: Double) -> URL {
        // The leading tag changes whenever lookup improves, so misses cached by an
        // older build are asked again instead of waiting out their three days, and a
        // wrong song kept by one (v4 took any title) is not kept for good.
        let key = ["v5", title, artist, album, String(Int(duration.rounded()))]
            .map(LyricsRecord.fold).joined(separator: "\u{1}")
        let digest = SHA256.hash(data: Data(key.utf8)).prefix(16)
            .map { String(format: "%02x", $0) }.joined()
        return folder.appending(path: digest + ".json")
    }

    private static func store(_ entry: Entry, at file: URL) {
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        if let data = try? JSONEncoder().encode(entry) { try? data.write(to: file, options: .atomic) }
        pruneCache(in: folder)
    }

    /// Drops cached answers older than `cacheMaxAge`, then the oldest beyond `cacheMaxFiles`. Runs after each store, so the
    /// folder cannot grow past the cap by more than the files of one lookup. The folder is a parameter so the check can
    /// prune a scratch folder and never the real cache.
    static func pruneCache(in folder: URL, now: Date = Date()) {
        let fm = FileManager.default
        let keys: Set<URLResourceKey> = [.contentModificationDateKey]
        guard let files = try? fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys)) else { return }
        var kept: [(url: URL, made: Date)] = []
        for file in files {
            let made = (try? file.resourceValues(forKeys: keys))?.contentModificationDate ?? now
            if now.timeIntervalSince(made) > cacheMaxAge { try? fm.removeItem(at: file) } else { kept.append((file, made)) }
        }
        guard kept.count > cacheMaxFiles else { return }
        for old in kept.sorted(by: { $0.made < $1.made }).prefix(kept.count - cacheMaxFiles) { try? fm.removeItem(at: old.url) }
    }
}
