import XCTest
@testable import TokenHorizon

final class ScopeCountsCachingTests: XCTestCase {
    private func usage(_ name: String, tokens: Int) -> ModelUsage {
        ModelUsage(provider: "openai", model: name, tokensAll: tokens, tokensToday: tokens,
                   cost: 0, messages: 0, free: false)
    }

    private func result(_ models: [ModelUsage], search: String = "") -> ModelsPipeline.Result {
        let local = ModelUsage(provider: "ollama", model: "qwen:7b", tokensAll: 0,
                               tokensToday: 0, cost: 0, messages: 0, free: true, isLocal: true)
        return ModelsPipeline.compute(search: search, scope: .all, sortColumn: .model, sortAscending: true,
                                      catalog: [], syntheticModels: [local], usageModels: models)
    }

    func testCachePublishesPipelineCountsAndReusesUnchangedInput() throws {
        let rows = [usage("alpha", tokens: 10), usage("beta", tokens: 0)]
        let key = ModelsPipeline.usageContentFingerprint(usageModels: rows, syntheticModels: [])
        var cache = ModelsPipeline.DashboardCache()
        let first = try XCTUnwrap(cache.begin(key: key))
        XCTAssertNil(cache.begin(key: key), "An identical in-flight computation must be reused")
        cache.publish(result(rows), for: first)
        XCTAssertNil(cache.begin(key: key), "Reading the mounted table must reuse the published result")
        let expected: [ModelFilterScope: Int] = [.all: 3, .cloud: 2, .local: 1, .freeOpen: 1, .benchmarked: 0, .active: 1]
        for scope in ModelFilterScope.allCases {
            XCTAssertEqual(cache.result?.scopeCounts[scope], expected[scope])
            XCTAssertEqual(cache.count(for: scope), expected[scope])
        }
        let redistributed = [usage("alpha", tokens: 5), usage("beta", tokens: 5)]
        let nextKey = ModelsPipeline.usageContentFingerprint(usageModels: redistributed, syntheticModels: [])
        let next = try XCTUnwrap(cache.begin(key: nextKey))
        cache.publish(result(redistributed), for: next)
        XCTAssertEqual(cache.count(for: .all), 3)
        XCTAssertEqual(cache.count(for: .active), 2)
    }

    func testCacheRetainsLatestResultAndReusesEmptySearches() throws {
        var cache = ModelsPipeline.DashboardCache()
        let initial = try XCTUnwrap(cache.begin(key: "A"))
        let intermediate = try XCTUnwrap(cache.begin(key: "B"))
        let latest = try XCTUnwrap(cache.begin(key: "A"))
        let forced = try XCTUnwrap(cache.begin(key: "A", force: true))
        let empty = result([], search: "no such model")
        let populated = result([usage("alpha", tokens: 2)])
        cache.publish(empty, for: forced)
        for superseded in [latest, intermediate, initial] { cache.publish(populated, for: superseded) }
        XCTAssertEqual(cache.result?.filtered.count, 0)
        XCTAssertEqual(cache.count(for: .all), empty.base.count)
        XCTAssertEqual(cache.count(for: .active), 0)
        XCTAssertNil(cache.begin(key: "A"), "A completed empty search is a valid cache hit")
    }
}
