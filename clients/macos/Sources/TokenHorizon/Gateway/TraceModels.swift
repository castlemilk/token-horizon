import Foundation

// Codable mirror of the gateway sidecar's trace JSON (gateway/trace.go).
// The gateway owns capture and storage; these types are read models for the
// :8889 pass-through endpoints. Fields are additive-safe: unknown keys are
// ignored and absent keys decode as nil/zero.

struct GatewayUsage: Codable, Equatable {
    var uncachedInputTokens: Int?
    var cacheWriteTokens: Int?
    var inputTokens: Int?
    var outputTokens: Int?
    var totalTokens: Int?
    var cachedTokens: Int?
    var reasoningTokens: Int?
    var source: String // reported | accumulated | absent
}

struct GatewayToolCall: Codable, Equatable, Identifiable {
    var name: String
    var callId: String?
    var id: String { callId ?? name }
}

struct GatewayTrace: Codable, Equatable, Identifiable {
    var id: String
    var provider: String
    var endpoint: String
    var path: String
    var model: String
    var startedAt: Double
    var ttftMs: Double?
    var durationMs: Double
    var stream: Bool
    var statusCode: Int
    var usage: GatewayUsage
    var toolCalls: [GatewayToolCall]
    var finishReasons: [String]
    var errorClass: String
    var errorMessage: String?
    var requestBody: String?
    var responseBody: String?
    var requestTruncated: Bool
    var responseTruncated: Bool
    var requestBytes: Int
    var responseBytes: Int
    var sessionKey: String?
    var requestHash: String
    var retrySuspect: Bool
    var source: String?
    var client: String?
    var requestedModel: String?
    var providerResponseId: String?
    var completionState: String?
    var usageCoverage: String?
    var usageVersion: Int?
    var captureMode: String?
    var providerRequestId: String?
    var estCostUSD: Double?

    var startedDate: Date { Date(timeIntervalSince1970: startedAt) }
    var isError: Bool { errorClass != "none" }

    func tokenCount(_ count: Int?) -> GatewayTokenCount {
        let legacyMessages = endpoint == "messages" && (usageVersion ?? 0) == 0
        let incomplete = legacyMessages || usageCoverage == "partial" || (completionState.map { $0 != "complete" } ?? false)
        return GatewayTokenCount(observation: count, partial: incomplete)
    }

    /// Generation throughput: output tokens per active second post-TTFT.
    var tokPerSec: Double? {
        guard let out = usage.outputTokens, out > 0, durationMs > 0 else { return nil }
        let active = durationMs - (ttftMs ?? 0)
        guard active > 1 else { return nil }
        return Double(out) / (active / 1000)
    }
}

enum GatewayTokenCount: Equatable {
    case unreported, partial(Int), reported(Int)

    init(observation: Int?, partial: Bool) {
        guard let observation else { self = .unreported; return }
        self = partial ? .partial(observation) : .reported(observation)
    }

    init(total: Int, reports: Int?, expected: Int, nonfinal: Int?) {
        guard let reports, let nonfinal else {
            // Older aggregates have sums but no field-presence information.
            self = total > 0 ? .partial(total) : .unreported
            return
        }
        if expected > 0 && reports == 0 {
            self = .unreported
        } else {
            self = reports == expected && nonfinal == 0 ? .reported(total) : .partial(total)
        }
    }

    func formatted(_ format: (Int) -> String) -> String {
        switch self {
        case .unreported: return "–"
        case .partial(let count): return format(count) + "*"
        case .reported(let count): return format(count)
        }
    }
}

struct GatewayTokenCoverage: Codable, Equatable {
    var inputReports: Int
    var outputReports: Int
    var cachedReports: Int
    var nonfinalRequests: Int
}

protocol GatewayTokenRollup {
    var requests: Int { get }
    var inputTokens: Int { get }
    var outputTokens: Int { get }
    var tokenCoverage: GatewayTokenCoverage? { get }
}

extension GatewayTokenRollup {
    var hasCompleteIO: Bool {
        guard let tokenCoverage else { return false }
        return tokenCoverage.inputReports == requests && tokenCoverage.outputReports == requests
            && tokenCoverage.nonfinalRequests == 0
    }

    var inputCount: GatewayTokenCount {
        GatewayTokenCount(total: inputTokens, reports: tokenCoverage?.inputReports,
                          expected: requests, nonfinal: tokenCoverage?.nonfinalRequests)
    }

    var outputCount: GatewayTokenCount {
        GatewayTokenCount(total: outputTokens, reports: tokenCoverage?.outputReports,
                          expected: requests, nonfinal: tokenCoverage?.nonfinalRequests)
    }
}

struct GatewayModelStats: GatewayTokenRollup, Codable, Equatable, Identifiable {
    var tokenCoverage: GatewayTokenCoverage?
    var provider: String
    var model: String
    var requests: Int
    var errorCount: Int
    var inputTokens: Int
    var outputTokens: Int
    var costBreakdownIncomplete: Bool?
    var cachedTokens: Int
    var avgTtftMs: Double?
    var avgTokPerSec: Double?
    var cacheHitRate: Double?
    var toolCallRate: Double
    var retrySuspectCount: Int
    var estCostUSD: Double
    var id: String { provider + "/" + model }
}

struct GatewayProviderStats: Codable, Equatable, Identifiable {
    var tokenCoverage: GatewayTokenCoverage?
    var provider: String
    var requests: Int
    var errorCount: Int
    var inputTokens: Int
    var outputTokens: Int
    var avgTtftMs: Double?
    var estCostUSD: Double
    var id: String { provider }
}

struct GatewayClientStats: Codable, Equatable, Identifiable {
    var client: String
    var requests: Int
    var errorCount: Int
    var id: String { client }
}

struct GatewayErrorStat: Codable, Equatable, Identifiable {
    var `class`: String
    var count: Int
    var id: String { `class` }
}

struct GatewaySessionStats: GatewayTokenRollup, Codable, Equatable, Identifiable {
    var tokenCoverage: GatewayTokenCoverage?
    var sessionKey: String
    var requests: Int
    var errorCount: Int
    var providers: [String]
    var models: [String]
    var clients: [String]
    var inputTokens: Int
    var outputTokens: Int
    var toolCallCount: Int
    var firstAt: Double
    var lastAt: Double
    var spanMs: Double
    var id: String { sessionKey }
    var combinedCount: GatewayTokenCount {
        let reports = tokenCoverage.map { $0.inputReports + $0.outputReports }
        return GatewayTokenCount(total: inputTokens + outputTokens, reports: reports,
                                 expected: requests * 2, nonfinal: tokenCoverage?.nonfinalRequests)
    }
    var lastDate: Date { Date(timeIntervalSince1970: lastAt) }
}

struct GatewayStats: GatewayTokenRollup, Codable, Equatable {
    var tokenCoverage: GatewayTokenCoverage?
    var windowHours: Int
    var since: Double
    var requests: Int
    var errorCount: Int
    var inputTokens: Int
    var outputTokens: Int
    var cachedTokens: Int
    var retrySuspectCount: Int
    var toolCallCount: Int
    var estCostUSD: Double
    var errorRate: Double
    var toolCallRate: Double
    var cacheHitRate: Double?
    var avgTtftMs: Double?
    var p50DurationMs: Double?
    var p95DurationMs: Double?
    var p50TtftMs: Double?
    var p95TtftMs: Double?
    var byModel: [GatewayModelStats]
    var byProvider: [GatewayProviderStats]
    var byClient: [GatewayClientStats]
    var byError: [GatewayErrorStat]

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tokenCoverage = try c.decodeIfPresent(GatewayTokenCoverage.self, forKey: .tokenCoverage)
        windowHours = try c.decode(Int.self, forKey: .windowHours)
        since = try c.decode(Double.self, forKey: .since)
        requests = try c.decode(Int.self, forKey: .requests)
        errorCount = try c.decode(Int.self, forKey: .errorCount)
        inputTokens = try c.decode(Int.self, forKey: .inputTokens)
        outputTokens = try c.decode(Int.self, forKey: .outputTokens)
        cachedTokens = try c.decode(Int.self, forKey: .cachedTokens)
        retrySuspectCount = try c.decode(Int.self, forKey: .retrySuspectCount)
        toolCallCount = try c.decode(Int.self, forKey: .toolCallCount)
        estCostUSD = try c.decode(Double.self, forKey: .estCostUSD)
        errorRate = try c.decode(Double.self, forKey: .errorRate)
        toolCallRate = try c.decode(Double.self, forKey: .toolCallRate)
        cacheHitRate = try c.decodeIfPresent(Double.self, forKey: .cacheHitRate)
        avgTtftMs = try c.decodeIfPresent(Double.self, forKey: .avgTtftMs)
        // Newer gateway builds emit the aggregation cuts; older sidecars
        // (and byte-frozen day files) may not — degrade to empty.
        p50DurationMs = try c.decodeIfPresent(Double.self, forKey: .p50DurationMs)
        p95DurationMs = try c.decodeIfPresent(Double.self, forKey: .p95DurationMs)
        p50TtftMs = try c.decodeIfPresent(Double.self, forKey: .p50TtftMs)
        p95TtftMs = try c.decodeIfPresent(Double.self, forKey: .p95TtftMs)
        byModel = try c.decodeIfPresent([GatewayModelStats].self, forKey: .byModel) ?? []
        byProvider = try c.decodeIfPresent([GatewayProviderStats].self, forKey: .byProvider) ?? []
        byClient = try c.decodeIfPresent([GatewayClientStats].self, forKey: .byClient) ?? []
        byError = try c.decodeIfPresent([GatewayErrorStat].self, forKey: .byError) ?? []
    }
}
