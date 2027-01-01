import Foundation

/// A cancellable delayed transition.
///
/// Overlapping events (a repeating volume key, a track change, a device connecting)
/// must not leave the notch in a half-state. Scheduling cancels the pending task, so
/// a body that wakes up superseded returns without touching state.
@MainActor
final class Transition {
    private var task: Task<Void, Never>?

    /// Cancel anything pending without scheduling a replacement.
    func cancel() {
        task?.cancel()
        task = nil
    }

    /// Run `body` after `delay`, unless superseded first.
    func schedule(after delay: Duration, _ body: @escaping @MainActor () -> Void) {
        task?.cancel()
        task = Task { @MainActor in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            body()
        }
    }
}
