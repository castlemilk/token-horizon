import Foundation
import ServiceManagement
import os

private let settingsLog = Logger(subsystem: "com.tokenhorizon.app", category: "settings")

extension Notification.Name {
    static let tokenHorizonWidgetDidChange = Notification.Name("tokenHorizonWidgetDidChange")
    static let tokenHorizonSurfaceDidChange = Notification.Name("tokenHorizonSurfaceDidChange")
    static let tokenHorizonNavigationDidChange = Notification.Name("tokenHorizonNavigationDidChange")
}

/// Which desktop surface Token Horizon shows.
/// auto = notch panel when a notch display is present, otherwise menu bar.
/// notch = floating top-center panel even without a notch display.
/// tray = menu-bar item with CPU/MEM rings + popover, even with a notch.
enum SurfaceMode: String, CaseIterable, Identifiable, Codable {
    case auto = "auto"
    case notch = "notch"
    case tray = "tray"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .auto: return "Auto"
        case .notch: return "Notch"
        case .tray: return "Menu bar"
        }
    }
}

final class SettingsStore {
    static let shared = SettingsStore()
    private let lock = NSLock()
    private let path: String
    private var _alibabaCookie: String = ""
    private var _notifyOnLimitRefresh: Bool = true
    private var _launchAtLogin: Bool = false
    private var _historyPersistenceEnabled: Bool = true
    private var _leaderboardHandle: String = NSUserName()
    private var _leaderboardTeam: String = ""
    private var _leaderboardRemoteURL: String = ""
    private var _leaderboardSheetsURL: String = ""
    private var _leaderboardCloudURL: String = ""
    private var _leaderboardCloudToken: String = ""
    private var _leaderboardClaimTokens: [String: String] = [:]
    private var _leaderboardAutoSync: Bool = false
    private var _leaderboardShareCost: Bool = true
    private var _leaderboardShareHardware: Bool = true
    /// Prompt/session history is private by default: publishing titles can
    /// leak project or client names to the public leaderboard.
    private var _leaderboardSharePrompts: Bool = false
    private var _surfaceMode: String = SurfaceMode.auto.rawValue
    private var _showTrayIcon: Bool = false
    private var _autoUpdateEnabled: Bool = true
    /// Seconds of no inference before an owned engine is stopped (0 = never).
    private var _engineIdleTimeoutSecs: Int = 60
    private var _widgetPreferences = WidgetPreferences()
    private var _navigationPreferences = DashboardNavigationPreferences()

    var navigationPreferences: DashboardNavigationPreferences {
        get { lock.lock(); defer { lock.unlock() }; return _navigationPreferences }
        set {
            let preferences = newValue.normalized
            lock.lock()
            guard preferences != _navigationPreferences else { lock.unlock(); return }
            _navigationPreferences = preferences
            saveLocked()
            lock.unlock()
            NotificationCenter.default.post(name: .tokenHorizonNavigationDidChange, object: self)
        }
    }

    var widgetPreferences: WidgetPreferences {
        get { lock.lock(); defer { lock.unlock() }; return _widgetPreferences }
        set {
            lock.lock()
            _widgetPreferences = newValue.normalized
            saveLocked()
            lock.unlock()
            NotificationCenter.default.post(name: .tokenHorizonWidgetDidChange, object: nil)
        }
    }

    /// Unknown stored values fall back to auto (forward-compat).
    var surfaceMode: SurfaceMode {
        get {
            lock.lock(); defer { lock.unlock() }
            return SurfaceMode(rawValue: _surfaceMode) ?? .auto
        }
        set {
            lock.lock()
            _surfaceMode = newValue.rawValue
            saveLocked()
            lock.unlock()
            NotificationCenter.default.post(name: .tokenHorizonSurfaceDidChange, object: nil)
        }
    }

    /// Keep the menu-bar item visible alongside the notch panel (both
    /// surfaces at once). No effect in tray mode, where the item always
    /// shows. Posts the same change notification as surfaceMode.
    var showTrayIcon: Bool {
        get { lock.lock(); defer { lock.unlock() }; return _showTrayIcon }
        set {
            lock.lock()
            _showTrayIcon = newValue
            saveLocked()
            lock.unlock()
            NotificationCenter.default.post(name: .tokenHorizonSurfaceDidChange, object: nil)
        }
    }

    /// Seconds with no inference before an owned engine backend is stopped
    /// (memory released). 0 disables — a "keep loaded" pin. The supervisor
    /// applies it to engines it spawned; adopted servers are never stopped.
    var engineIdleTimeoutSecs: Int {
        get { lock.lock(); defer { lock.unlock() }; return _engineIdleTimeoutSecs }
        set {
            lock.lock()
            _engineIdleTimeoutSecs = max(0, newValue)
            saveLocked()
            lock.unlock()
        }
    }

    /// Self-updater: when on, a newer GitHub release is downloaded, verified,
    /// installed, and relaunched automatically. Off = check + notify only.
    var autoUpdateEnabled: Bool {
        get { lock.lock(); defer { lock.unlock() }; return _autoUpdateEnabled }
        set {
            lock.lock()
            _autoUpdateEnabled = newValue
            saveLocked()
            lock.unlock()
        }
    }

    var leaderboardSheetsURL: String {
        get {
            lock.lock(); defer { lock.unlock() }
            return _leaderboardSheetsURL.isEmpty ? _leaderboardRemoteURL : _leaderboardSheetsURL
        }
        set {
            lock.lock()
            _leaderboardSheetsURL = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            _leaderboardRemoteURL = _leaderboardSheetsURL
            saveLocked()
            lock.unlock()
        }
    }

    /// Cloudflare Worker + R2 backend base URL (e.g. https://token-horizon.dev).
    /// Defaults to https://token-horizon.dev so any user pushes and pulls automatically.
    var leaderboardCloudURL: String {
        get {
            lock.lock(); defer { lock.unlock() }
            return _leaderboardCloudURL.isEmpty ? "https://token-horizon.dev" : _leaderboardCloudURL
        }
        set {
            lock.lock()
            _leaderboardCloudURL = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
                .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            saveLocked()
            lock.unlock()
        }
    }

    /// Alias for Cloudflare Edge Worker + R2 backend URL
    var leaderboardCloudflareURL: String {
        get { leaderboardCloudURL }
        set { leaderboardCloudURL = newValue }
    }

    /// Bearer token for `POST /leaderboard` on the cloud backend (stored with
    /// 0600 permissions alongside the other settings; never logged).
    var leaderboardCloudToken: String {
        get { lock.lock(); defer { lock.unlock() }; return _leaderboardCloudToken }
        set {
            lock.lock()
            _leaderboardCloudToken = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            saveLocked()
            lock.unlock()
        }
    }

    /// Anonymous profile write credentials are scoped to the actual API
    /// endpoint and effective handle. Never include this map in public snapshots.
    func leaderboardClaimToken(endpoint: URL, handle: String) -> String? {
        guard let key = CloudPublishCredentials.storageKey(endpoint: endpoint, handle: handle) else { return nil }
        lock.lock(); defer { lock.unlock() }
        return _leaderboardClaimTokens[key]
    }

    /// Also accepts an original token recovered by the user in a SecureField.
    /// Empty input removes only the credential for this endpoint/profile pair.
    func setLeaderboardClaimToken(_ token: String, endpoint: URL, handle: String) {
        guard let key = CloudPublishCredentials.storageKey(endpoint: endpoint, handle: handle) else { return }
        let value = CloudPublishCredentials.validatedToken(token)
        guard value != nil || token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        lock.lock()
        _leaderboardClaimTokens[key] = value
        saveLocked()
        lock.unlock()
    }

    /// True when a cloud backend is configured (reads don't need the token).
    var leaderboardCloudConfigured: Bool {
        lock.lock(); defer { lock.unlock() }
        return !_leaderboardCloudURL.isEmpty
    }

    var leaderboardAutoSync: Bool {
        get { lock.lock(); defer { lock.unlock() }; return _leaderboardAutoSync }
        set {
            lock.lock()
            _leaderboardAutoSync = newValue
            saveLocked()
            lock.unlock()
        }
    }

    var leaderboardHandle: String {
        get { lock.lock(); defer { lock.unlock() }; return _leaderboardHandle }
        set {
            lock.lock()
            _leaderboardHandle = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            saveLocked()
            lock.unlock()
        }
    }

    var leaderboardTeam: String {
        get { lock.lock(); defer { lock.unlock() }; return _leaderboardTeam }
        set {
            lock.lock()
            _leaderboardTeam = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            saveLocked()
            lock.unlock()
        }
    }

    var leaderboardRemoteURL: String {
        get { lock.lock(); defer { lock.unlock() }; return _leaderboardRemoteURL }
        set {
            lock.lock()
            _leaderboardRemoteURL = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            saveLocked()
            lock.unlock()
        }
    }

    var leaderboardShareCost: Bool {
        get { lock.lock(); defer { lock.unlock() }; return _leaderboardShareCost }
        set {
            lock.lock()
            _leaderboardShareCost = newValue
            saveLocked()
            lock.unlock()
        }
    }

    var leaderboardShareHardware: Bool {
        get { lock.lock(); defer { lock.unlock() }; return _leaderboardShareHardware }
        set {
            lock.lock()
            _leaderboardShareHardware = newValue
            saveLocked()
            lock.unlock()
        }
    }

    var leaderboardSharePrompts: Bool {
        get { lock.lock(); defer { lock.unlock() }; return _leaderboardSharePrompts }
        set {
            lock.lock()
            _leaderboardSharePrompts = newValue
            saveLocked()
            lock.unlock()
        }
    }

    var historyPersistenceEnabled: Bool {
        get { lock.lock(); defer { lock.unlock() }; return _historyPersistenceEnabled }
        set {
            lock.lock()
            _historyPersistenceEnabled = newValue
            saveLocked()
            lock.unlock()
        }
    }

    var alibabaCookie: String {
        get { lock.lock(); defer { lock.unlock() }; return _alibabaCookie }
        set {
            lock.lock()
            _alibabaCookie = newValue
            saveLocked()
            lock.unlock()
        }
    }

    var notifyOnLimitRefresh: Bool {
        get { lock.lock(); defer { lock.unlock() }; return _notifyOnLimitRefresh }
        set {
            lock.lock()
            _notifyOnLimitRefresh = newValue
            saveLocked()
            lock.unlock()
        }
    }

    var launchAtLogin: Bool {
        get {
            lock.lock()
            if SMAppService.mainApp.status == .enabled { _launchAtLogin = true }
            lock.unlock()
            return _launchAtLogin
        }
        set {
            lock.lock()
            _launchAtLogin = newValue
            lock.unlock()
            applyLaunchAtLogin(newValue)
            saveLocked()
        }
    }

    private func applyLaunchAtLogin(_ enabled: Bool) {
        let mgr = SMAppService.mainApp
        if enabled {
            do {
                if mgr.status == .enabled {
                    try? mgr.unregister()
                }
                try mgr.register()
            } catch {
                settingsLog.error("Failed to register launch at login: \(String(describing: error))")
            }
        } else {
            if mgr.status == .enabled {
                try? mgr.unregister()
            }
        }
    }

    private func saveLocked() {
        var payload: [String: Any] = [
            "alibabaCookie": _alibabaCookie,
            "notifyOnLimitRefresh": _notifyOnLimitRefresh,
            "launchAtLogin": _launchAtLogin,
            "historyPersistenceEnabled": _historyPersistenceEnabled,
            "leaderboardHandle": _leaderboardHandle,
            "leaderboardTeam": _leaderboardTeam,
            "leaderboardRemoteURL": _leaderboardRemoteURL,
            "leaderboardSheetsURL": _leaderboardSheetsURL,
            "leaderboardCloudURL": _leaderboardCloudURL,
            "leaderboardCloudflareURL": _leaderboardCloudURL,
            "leaderboardCloudToken": _leaderboardCloudToken,
            "leaderboardClaimTokens": _leaderboardClaimTokens,
            "leaderboardAutoSync": _leaderboardAutoSync,
            "leaderboardShareCost": _leaderboardShareCost,
            "leaderboardShareHardware": _leaderboardShareHardware,
            "leaderboardSharePrompts": _leaderboardSharePrompts,
            "surfaceMode": _surfaceMode,
            "showTrayIcon": _showTrayIcon,
            "autoUpdateEnabled": _autoUpdateEnabled,
            "engineIdleTimeoutSecs": _engineIdleTimeoutSecs,
            "navigationPreferences": (try? JSONEncoder().encode(_navigationPreferences)).flatMap {
                try? JSONSerialization.jsonObject(with: $0)
            } ?? [:],
            "widgetPreferences": (try? JSONEncoder().encode(_widgetPreferences)).flatMap {
                try? JSONSerialization.jsonObject(with: $0)
            } ?? [:]
        ]
        // Trace consent belongs to the daemon. Read its latest choices on
        // each save so an unrelated app preference cannot reset them.
        if FileManager.default.fileExists(atPath: path) {
            guard let existing = FileManager.default.contents(atPath: path),
                  let settings = try? JSONSerialization.jsonObject(with: existing) as? [String: Any] else { return }
            for key in ["traceCapture", "traceCaptureBodies"] {
                payload[key] = settings[key]
            }
        }
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            if !FileManager.default.fileExists(atPath: path) {
                FileManager.default.createFile(atPath: path, contents: nil, attributes: [.posixPermissions: 0o600])
            }
            chmod(path, 0o600)
            try? data.write(to: URL(fileURLWithPath: path))
            chmod(path, 0o600)
        }
    }

    private convenience init() {
        let directory = URL(fileURLWithPath: NSString(string: "~/.config/token-horizon").expandingTildeInPath)
        self.init(directory: directory, restoreLaunchAtLogin: true)
    }

    /// An explicit directory keeps settings round-trip tests isolated from the
    /// user's credentials and launchd registration. Shared production settings
    /// restore launch-at-login through the private convenience initializer.
    init(directory: URL, restoreLaunchAtLogin: Bool = false) {
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        path = directory.appendingPathComponent("settings.json").path
        var c = ""
        var notify = true
        var launch = false
        var history = true
        var handle = NSUserName()
        var team = ""
        var remoteURL = ""
        var sheetsURL = ""
        var cloudURL = ""
        var cloudToken = ""
        var autoSync = false
        var shareCost = true
        var shareHardware = true
        var sharePrompts = false
        var surfaceMode = SurfaceMode.auto.rawValue
        var showTrayIcon = false
        var autoUpdate = true
        var engineIdleTimeoutSecs = 60

        if let data = FileManager.default.contents(atPath: path),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let navigation = obj["navigationPreferences"],
               JSONSerialization.isValidJSONObject(navigation),
               let data = try? JSONSerialization.data(withJSONObject: navigation),
               let preferences = try? JSONDecoder().decode(DashboardNavigationPreferences.self, from: data) {
                _navigationPreferences = preferences.normalized
            }
            if let widget = obj["widgetPreferences"],
               let data = try? JSONSerialization.data(withJSONObject: widget),
               let preferences = try? JSONDecoder().decode(WidgetPreferences.self, from: data) {
                _widgetPreferences = preferences.normalized
            }
            c = obj["alibabaCookie"] as? String ?? ""
            if let n = obj["notifyOnLimitRefresh"] as? Bool {
                notify = n
            }
            if let l = obj["launchAtLogin"] as? Bool {
                launch = l
            }
            if let h = obj["historyPersistenceEnabled"] as? Bool {
                history = h
            }
            if let lh = obj["leaderboardHandle"] as? String, !lh.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                handle = lh.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            if let lt = obj["leaderboardTeam"] as? String {
                team = lt.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            if let lr = obj["leaderboardRemoteURL"] as? String {
                remoteURL = lr.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            if let ls = obj["leaderboardSheetsURL"] as? String {
                sheetsURL = ls.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            if let lc = (obj["leaderboardCloudflareURL"] ?? obj["leaderboardCloudURL"]) as? String {
                cloudURL = lc.trimmingCharacters(in: .whitespacesAndNewlines)
                    .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            }
            if let lt = obj["leaderboardCloudToken"] as? String {
                cloudToken = lt.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            if let tokens = obj["leaderboardClaimTokens"] as? [String: String] {
                _leaderboardClaimTokens = tokens.compactMapValues(CloudPublishCredentials.validatedToken)
            }
            if let las = obj["leaderboardAutoSync"] as? Bool {
                autoSync = las
            }
            if let lsc = obj["leaderboardShareCost"] as? Bool {
                shareCost = lsc
            }
            if let lsh = obj["leaderboardShareHardware"] as? Bool {
                shareHardware = lsh
            }
            if let lsp = obj["leaderboardSharePrompts"] as? Bool {
                sharePrompts = lsp
            }
            if let sm = obj["surfaceMode"] as? String,
               SurfaceMode(rawValue: sm.trimmingCharacters(in: .whitespacesAndNewlines)) != nil {
                surfaceMode = sm.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            if let sti = obj["showTrayIcon"] as? Bool {
                showTrayIcon = sti
            }
            if let au = obj["autoUpdateEnabled"] as? Bool {
                autoUpdate = au
            }
            if let e = obj["engineIdleTimeoutSecs"] as? Int, e >= 0 {
                engineIdleTimeoutSecs = e
            }
        }
        if c.isEmpty {
            let fb = directory.appendingPathComponent("alibaba-cookie.txt").path
            c = (try? String(contentsOfFile: fb, encoding: .utf8)) ?? ""
        }
        _alibabaCookie = c.trimmingCharacters(in: .whitespacesAndNewlines)
        _notifyOnLimitRefresh = notify
        _launchAtLogin = launch
        _historyPersistenceEnabled = history
        _leaderboardHandle = handle
        _leaderboardTeam = team
        _leaderboardRemoteURL = remoteURL
        _leaderboardSheetsURL = sheetsURL.isEmpty ? remoteURL : sheetsURL
        // Domain migration: the leaderboard edge moved to token-horizon.dev.
        // Rewrite the legacy host so existing installs cut over automatically.
        if cloudURL.hasPrefix("https://tokens.benebsworth.com") {
            cloudURL = cloudURL.replacingOccurrences(
                of: "https://tokens.benebsworth.com", with: "https://token-horizon.dev")
        }
        if cloudURL.isEmpty {
            cloudURL = "https://token-horizon.dev"
        }
        _leaderboardCloudURL = cloudURL
        _leaderboardCloudToken = cloudToken
        _leaderboardAutoSync = autoSync
        _leaderboardShareCost = shareCost
        _leaderboardShareHardware = shareHardware
        _leaderboardSharePrompts = sharePrompts
        _surfaceMode = surfaceMode
        _showTrayIcon = showTrayIcon
        _autoUpdateEnabled = autoUpdate
        _engineIdleTimeoutSecs = engineIdleTimeoutSecs

        if restoreLaunchAtLogin {
            DispatchQueue.global(qos: .utility).async { [self] in
                if launch { applyLaunchAtLogin(true) }
            }
        }
    }

    func getCookie() -> String { alibabaCookie }

    func setCookie(_ s: String) { alibabaCookie = s }
}
