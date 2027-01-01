import Foundation

/// A source file with its line comments removed, shared by the suites that scan
/// view code as text: against the raw file, a doc comment naming a call satisfies
/// a lint that asserts the code makes it.
func strippedSource(_ path: String) -> String {
    guard let body = try? String(contentsOfFile: path, encoding: .utf8) else {
        let suite = URL(fileURLWithPath: CommandLine.arguments[0]).lastPathComponent
        print("\(suite): cannot read \(path) — run check.sh from the repo root")
        exit(1)
    }
    return body.split(separator: "\n", omittingEmptySubsequences: false)
        .map { line -> Substring in
            guard let slashes = line.range(of: "//") else { return line }
            return line[line.startIndex..<slashes.lowerBound]
        }
        .joined(separator: "\n")
}
