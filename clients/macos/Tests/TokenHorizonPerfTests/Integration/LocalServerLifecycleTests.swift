import Darwin
import Network
import XCTest
@testable import TokenHorizon

final class LocalServerLifecycleTests: XCTestCase {
    private func server() -> LocalServer {
        LocalServer(statsProvider: { .empty }, sysProvider: { SystemStats.Snapshot() },
                    historyProvider: { _ in ([], 0) }, trendsProvider: { _ in [] },
                    limitsProvider: { [] }, processesProvider: { ([], [], [], [], []) }, onEvent: { _ in })
    }

    private func listener(on port: NWEndpoint.Port) throws -> NWListener {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: port)
        return try NWListener(using: parameters)
    }

    func testReadyListenerServesItsOwnHTTPAndReleasesPort() throws {
        let api = server()
        let marker = UUID().uuidString
        api.localModelsProvider = { ["marker": marker] }
        api.onBindFailure = { XCTFail("Ephemeral listener failed to bind") }
        let endpoint = try listener(on: .any)
        let ready = expectation(description: "listener ready")
        let cancelled = expectation(description: "listener cancelled")
        api.serve(endpoint, onReady: { ready.fulfill() }, onCancelled: { cancelled.fulfill() })
        defer {
            endpoint.cancel()
            wait(for: [cancelled], timeout: 5)
            withExtendedLifetime(api) {}
        }
        wait(for: [ready], timeout: 5)
        let port = try XCTUnwrap(endpoint.port)
        let received = expectation(description: "received the fixture's HTTP response")
        let url = try XCTUnwrap(URL(string: "http://127.0.0.1:\(port.rawValue)/local"))
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        session.dataTask(with: url) { data, response, error in
            defer { received.fulfill() }
            XCTAssertNil(error)
            XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
            let body = data.flatMap { try? JSONDecoder().decode([String: String].self, from: $0) }
            XCTAssertEqual(body?["marker"], marker)
        }.resume()
        wait(for: [received], timeout: 5)
    }

    func testOccupiedLoopbackPortReportsBindFailure() throws {
        // A BSD socket without address/port reuse holds an OS-assigned port for
        // the entire attempt. The test never probes or contends with the app.
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw POSIXError(.init(rawValue: errno) ?? .EIO) }
        defer { close(fd) }
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        try withUnsafeMutablePointer(to: &address) { pointer in
            try pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) { socketAddress in
                guard Darwin.bind(fd, socketAddress, length) == 0, listen(fd, 1) == 0,
                      getsockname(fd, socketAddress, &length) == 0 else {
                    throw POSIXError(.init(rawValue: errno) ?? .EIO)
                }
            }
        }
        let port = try XCTUnwrap(NWEndpoint.Port(rawValue: UInt16(bigEndian: address.sin_port)))
        let endpoint = try listener(on: port)
        let api = server()
        let failed = expectation(description: "occupied port reported before ready")
        api.onBindFailure = { failed.fulfill() }
        api.serve(endpoint, onReady: { XCTFail("A conflicting listener became ready") })
        defer { endpoint.cancel() }
        wait(for: [failed], timeout: 5)
        withExtendedLifetime(api) {}
    }
}
