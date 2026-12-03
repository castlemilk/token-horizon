import XCTest
@testable import TokenHorizon

final class SettingsStoreTests: XCTestCase {

    func testSharedTraceConsentSurvivesUnrelatedPreferenceWrites() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let store = SettingsStore(directory: directory)
        defer { try? FileManager.default.removeItem(at: directory) }
        let url = directory.appendingPathComponent("settings.json")
        for choice in [["traceCapture": false], ["traceCapture": true, "traceCaptureBodies": false],
                       ["traceCaptureBodies": true], [:]] {
            let data = try JSONSerialization.data(withJSONObject: choice)
            try data.write(to: url)
            store.notifyOnLimitRefresh.toggle()
            let saved = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
            for key in ["traceCapture", "traceCaptureBodies"] {
                XCTAssertEqual(saved[key] as? Bool, choice[key])
            }
        }
    }

    func testSettingsStore_cookieAndNotificationGetSet() {
        let store = SettingsStore.shared
        let originalCookie = store.alibabaCookie
        let originalNotify = store.notifyOnLimitRefresh

        let testCookie = "cna=test-token-horizon-cookie-12345"
        store.setCookie(testCookie)
        XCTAssertEqual(store.getCookie(), testCookie)
        XCTAssertEqual(store.alibabaCookie, testCookie)

        store.notifyOnLimitRefresh = false
        XCTAssertFalse(store.notifyOnLimitRefresh)

        // Restore original
        store.setCookie(originalCookie)
        store.notifyOnLimitRefresh = originalNotify
    }
}
