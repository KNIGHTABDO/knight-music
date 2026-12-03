#if DEBUG
import Foundation
import Darwin

/// Debug builds only: logs the app's CPU use every 10 s so the living background's cost
/// (target: under 3 % on the player) can be checked on a real device from Diagnostics.
enum CPUSampler {
    @MainActor private static var started = false

    @MainActor static func start() {
        guard !started else { return }
        started = true
        Task.detached(priority: .background) {
            while true {
                try? await Task.sleep(for: .seconds(10))
                if let percent = usage() {
                    Log.debug(String(format: "CPU %.1f%%", percent), .ui)
                }
            }
        }
    }

    /// Sum of all threads' CPU use, in percent of one core.
    private static func usage() -> Double? {
        var threads: thread_act_array_t?
        var count: mach_msg_type_number_t = 0
        guard task_threads(mach_task_self_, &threads, &count) == KERN_SUCCESS, let threads else { return nil }
        defer {
            vm_deallocate(mach_task_self_, vm_address_t(UInt(bitPattern: threads)),
                          vm_size_t(Int(count) * MemoryLayout<thread_t>.stride))
        }
        var total = 0.0
        for i in 0..<Int(count) {
            var info = thread_basic_info()
            var size = mach_msg_type_number_t(THREAD_INFO_MAX)
            let result = withUnsafeMutablePointer(to: &info) {
                $0.withMemoryRebound(to: integer_t.self, capacity: Int(size)) {
                    thread_info(threads[i], thread_flavor_t(THREAD_BASIC_INFO), $0, &size)
                }
            }
            guard result == KERN_SUCCESS, info.flags & TH_FLAGS_IDLE == 0 else { continue }
            total += Double(info.cpu_usage) / Double(TH_USAGE_SCALE) * 100
        }
        return total
    }
}
#endif
