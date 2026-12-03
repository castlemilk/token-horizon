import XCTest
@testable import TokenHorizon

/// Table-driven tests for the JSONL line parsers — the most
/// correctness-critical code in the app (every token count flows through
/// here). Cases mirror real provider line shapes; add a row, not a function,
/// when a new shape appears.
final class JsonlParserTests: XCTestCase {

    private func eng() -> UsageEngine { UsageEngine() }
    private func data(_ s: String) -> Data { Data(s.utf8) }
    private func hour(of epochSeconds: Double) -> Int { Int(epochSeconds / 3600) * 3600 }

    func testSharedAccountingFixture() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "token-accounting", withExtension: "json", subdirectory: "Fixtures"))
        let fixture = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let engine = eng()
        let codex = try XCTUnwrap(fixture["codex"] as? [String: Any])
        let watermark = try XCTUnwrap(engine.parseCodexObject(codex)?.totals)
        XCTAssertEqual(watermark.displayTokens, fixture["codexTotal"] as? Int)
        let missing = try XCTUnwrap(fixture["codexUnreported"] as? [String: Any])
        XCTAssertNil(engine.parseCodexObject(missing)?.totals)
        var state = UsageEngine.CodexFileState()
        var total = 0
        for event in [codex, missing, codex] {
            if let parsed = engine.parseCodexObject(event), let cur = parsed.totals {
                total += engine.codexAccept(cur, last: parsed.last ?? cur, state: &state)
            }
        }
        XCTAssertEqual(total, fixture["codexTotal"] as? Int)
        var chat = try XCTUnwrap(fixture["chat"] as? [String: Any])
        chat["token_usage"] = chat["usage"]
        let parsed = try XCTUnwrap(engine.parseAdditiveObject(chat))
        XCTAssertEqual(parsed.inputTokens + parsed.cacheReadTokens + parsed.outputTokens, fixture["codexTotal"] as? Int)
        XCTAssertEqual(parsed.cacheReadTokens, watermark.cached)
    }

    // MARK: - parseAdditiveLine

    func testAdditive_claudeAssistantBlock() {
        let line = """
        {"message":{"id":"msg_1","usage":{"input_tokens":10,"output_tokens":20,"cache_creation_input_tokens":5,"cache_read_input_tokens":100}},"timestamp":1725000000.0}
        """
        let p = eng().parseAdditiveLine(data(line))
        XCTAssertNotNil(p)
        XCTAssertEqual(p?.messageId, "msg_1")
        XCTAssertEqual(p?.inputTokens, 10)
        XCTAssertEqual(p?.outputTokens, 20)
        XCTAssertEqual(p?.cacheWriteTokens, 5)
        XCTAssertEqual(p?.cacheReadTokens, 100)
        XCTAssertEqual(p?.hour, hour(of: 1725000000))
    }

    func testAdditive_openAIShapeAndModelFallbacks() {
        struct Case {
            let line: String
            let wantIn: Int
            let wantOut: Int
            let wantModel: String
        }
        let cases: [Case] = [
            Case(line: #"{"usage":{"prompt_tokens":30,"completion_tokens":40},"model":"gpt-4o"}"#,
                 wantIn: 30, wantOut: 40, wantModel: "gpt-4o"),
            Case(line: #"{"token_usage":{"prompt_tokens":3,"completion_tokens":4},"model_name":"qwen"}"#,
                 wantIn: 3, wantOut: 4, wantModel: "qwen"),
            Case(line: #"{"usage_metadata":{"input_tokens":5,"output_tokens":6},"modelId":"deepseek"}"#,
                 wantIn: 5, wantOut: 6, wantModel: "deepseek"),
        ]
        for (i, tc) in cases.enumerated() {
            let p = eng().parseAdditiveLine(data(tc.line))
            XCTAssertNotNil(p, "case \(i)")
            XCTAssertEqual(p?.inputTokens, tc.wantIn, "case \(i) in")
            XCTAssertEqual(p?.outputTokens, tc.wantOut, "case \(i) out")
            XCTAssertEqual(p?.model, tc.wantModel, "case \(i) model")
        }
    }

    func testAdditive_geminiCamelCaseAndCacheDetails() {
        let line = """
        {"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":9,"cachedContentTokenCount":3},"timestamp":1725000000.0}
        """
        let p = eng().parseAdditiveLine(data(line))
        XCTAssertEqual(p?.inputTokens, 4)
        XCTAssertEqual(p?.outputTokens, 9)
        XCTAssertEqual(p?.cacheReadTokens, 3)
    }

    func testAdditive_openAICachedTokensDetail() {
        let line = #"{"usage":{"prompt_tokens":100,"completion_tokens":10,"prompt_tokens_details":{"cached_tokens":60}}}"#
        let p = eng().parseAdditiveLine(data(line))
        XCTAssertEqual(p?.inputTokens, 40)
        XCTAssertEqual(p?.cacheReadTokens, 60)
    }

    func testAdditive_costBlocks() {
        let costUSD = #"{"message":{"usage":{"input_tokens":1,"output_tokens":1}},"costUSD":0.5}"#
        XCTAssertEqual(eng().parseAdditiveLine(data(costUSD))?.explicitCost ?? -1, 0.5, accuracy: 1e-9)
        let costBlock = #"{"message":{"usage":{"input_tokens":1,"output_tokens":1}},"cost":{"total":1.25}}"#
        XCTAssertEqual(eng().parseAdditiveLine(data(costBlock))?.explicitCost ?? -1, 1.25, accuracy: 1e-9)
    }

    func testAdditive_requiresReportedUsageOrCost() {
        XCTAssertNil(eng().parseAdditiveLine(data(#"{"content":"abcdefgh","type":"HUMAN"}"#)))
        XCTAssertNil(eng().parseAdditiveLine(data(#"{"usage":{"prompt_tokens":null},"content":"abcdefgh"}"#)))
        XCTAssertEqual(eng().parseAdditiveLine(data(#"{"usage":{"prompt_tokens":0},"content":"abcdefgh"}"#))?.inputTokens, 0)
    }

    func testAdditive_messageIdFallbackAndMillisTimestamp() {
        let line = #"{"id":"abc","usage":{"input_tokens":5,"output_tokens":5},"timestamp":1725000000000.0}"#
        let p = eng().parseAdditiveLine(data(line))
        XCTAssertEqual(p?.messageId, "abc")
        XCTAssertEqual(p?.hour, Int(1725000000 / 3600) * 3600)
    }

    func testAdditive_garbageReturnsNil() {
        for line in ["not json", "{}", #"{"foo":1}"#, "[]", ""] {
            XCTAssertNil(eng().parseAdditiveLine(data(line)), line)
        }
    }

    // MARK: - parseKimiLine

    func testKimi_snakeAndCamelAliases() {
        let ts = 1725000000.0
        let snake = """
        {"message":{"payload":{"token_usage":{"input_other":3,"output":7,"input_cache_read":11,"input_cache_creation":13}}},"timestamp":\(ts)}
        """
        let camel = """
        {"message":{"payload":{"token_usage":{"inputOther":3,"output":7,"inputCacheRead":11,"inputCacheCreation":13}}},"timestamp":\(ts)}
        """
        for line in [snake, camel] {
            let p = eng().parseKimiLine(data(line))
            XCTAssertEqual(p?.tokens, 34, line)
            XCTAssertEqual(p?.hour, hour(of: ts), line)
        }
    }

    func testKimi_zeroOrMissingReturnsNil() {
        let zero = #"{"message":{"payload":{"token_usage":{"input_other":0,"output":0}}}}"#
        XCTAssertNil(eng().parseKimiLine(data(zero)))
        XCTAssertNil(eng().parseKimiLine(data(#"{"message":{}}"#)))
        XCTAssertNil(eng().parseKimiLine(data("garbage")))
    }

    func testKimi_modernUsageRecord() {
        // Current kimi-code wire.jsonl shape: flat event, camelCase usage,
        // millisecond `time`, namespaced model.
        let line = #"{"type":"usage.record","agentId":"main","model":"kimi-code/k3-256k","usage":{"inputOther":53424,"output":818,"inputCacheRead":512,"inputCacheCreation":64},"usageScope":"turn","time":1789443200125}"#
        let p = eng().parseKimiLine(data(line))
        XCTAssertNotNil(p)
        XCTAssertEqual(p?.tokens, 54818)
        XCTAssertEqual(p?.inputTokens, 53424)
        XCTAssertEqual(p?.outputTokens, 818)
        XCTAssertEqual(p?.cacheReadTokens, 512)
        XCTAssertEqual(p?.cacheWriteTokens, 64)
        XCTAssertEqual(p?.model, "k3-256k")
        XCTAssertEqual(p?.hour, hour(of: 1789443200125.0 / 1000))
    }

    func testKimi_modernRecordSnakeCaseAndSecondsTime() {
        let line = #"{"type":"usage.record","model":"kimi-code/k2","usage":{"input_other":3,"output":7},"usageScope":"turn","time":1725000000}"#
        let p = eng().parseKimiLine(data(line))
        XCTAssertEqual(p?.tokens, 10)
        XCTAssertEqual(p?.model, "k2")
        XCTAssertEqual(p?.hour, hour(of: 1725000000))
    }

    func testKimi_sessionScopeAndNonUsageEventsSkipped() {
        // "session"-scope records are cumulative summaries — counting them
        // alongside "turn" records would double-count the whole session.
        let session = #"{"type":"usage.record","model":"kimi-code/k3-256k","usage":{"inputOther":191390,"output":1844},"usageScope":"session","time":1789443200125}"#
        XCTAssertNil(eng().parseKimiLine(data(session)))
        let noScope = #"{"type":"usage.record","usage":{"inputOther":5,"output":5},"time":1789443200125}"#
        XCTAssertNil(eng().parseKimiLine(data(noScope)))
        let measured = #"{"type":"token_counting.measured","agentId":"main","tokens":54242,"time":1789443200127}"#
        XCTAssertNil(eng().parseKimiLine(data(measured)))
        let request = #"{"type":"llm.request","agentId":"main","time":1789443200100}"#
        XCTAssertNil(eng().parseKimiLine(data(request)))
    }

    // MARK: - parseCodexLine

    func testCodex_fullLine() {
        // Codex lines carry STRING timestamps (epoch doubles fall back to
        // the current hour by design).
        let line = """
        {"timestamp":"2024-08-30T12:34:56Z","payload":{"model":"gpt-5",\
        "info":{"total_token_usage":{"input_tokens":100,"output_tokens":50,\
        "cached_input_tokens":20,"cache_read_input_tokens":25,\
        "reasoning_output_tokens":10},\
        "last_token_usage":{"input_tokens":90,"output_tokens":40,\
        "cached_input_tokens":15,"reasoning_output_tokens":8}},\
        "rate_limits":{"primary":{"used_percent":12.5,"window_minutes":300,\
        "resets_at":1725003600}}}}
        """
        let p = eng().parseCodexLine(data(line))
        XCTAssertNotNil(p)
        XCTAssertEqual(p?.totals?.input, 100)
        XCTAssertEqual(p?.totals?.output, 50)
        // cached = max(cached_input_tokens, cache_read_input_tokens)
        XCTAssertEqual(p?.totals?.cached, 25)
        XCTAssertEqual(p?.totals?.reasoning, 10)
        XCTAssertEqual(p?.last?.input, 90)
        XCTAssertEqual(p?.model, "gpt-5")
        XCTAssertEqual(p?.rate?.usedPercent ?? -1, 12.5, accuracy: 1e-9)
        XCTAssertEqual(p?.rate?.windowMinutes, 300)
        XCTAssertEqual(p?.rate?.resetsAt, 1725003600)
        let expectedDay = ISO8601DateFormatter().date(from: "2024-08-30T12:34:56Z").map {
            Int($0.timeIntervalSince1970 / 3600) * 3600
        }
        XCTAssertEqual(p?.hour, expectedDay)
    }

    func testCodex_modelFallbackChain() {
        // parseCodexLine (unlike parseAdditiveLine) returns model-only lines:
        // its nil-guard requires only one of totals/rate/model.
        let cases: [(line: String, want: String)] = [
            (#"{"payload":{"turn_context":{"model":"tc-model"}}}"#, "tc-model"),
            (#"{"payload":{"managed_instructions":{"model":"mi-model"}}}"#, "mi-model"),
            (#"{"payload":{"personality":{"model":"p-model"}}}"#, "p-model"),
            (#"{"model":"top-model"}"#, "top-model"),
        ]
        for (i, tc) in cases.enumerated() {
            XCTAssertEqual(eng().parseCodexLine(data(tc.line))?.model, tc.want, "case \(i)")
        }
    }

    func testCodex_tokenUsageRecord() {
        // Newer sessions emit per-response records alongside token_count.
        let line = """
        {"timestamp":"2024-08-30T12:34:56Z","type":"token_usage_record",\
        "payload":{"thread_id":"t1","turn_id":"u1",\
        "usage":{"input_tokens":62816,"output_tokens":1900,\
        "cached_input_tokens":4000,"cache_write_input_tokens":0,\
        "reasoning_output_tokens":220}}}
        """
        let p = eng().parseCodexLine(data(line))
        XCTAssertNil(p?.totals)
        XCTAssertEqual(p?.record?.input, 62816)
        XCTAssertEqual(p?.record?.output, 1900)
        XCTAssertEqual(p?.record?.cached, 4000)
        XCTAssertEqual(p?.record?.reasoning, 220)
    }

    func testCodex_emptyReturnsNil() {
        XCTAssertNil(eng().parseCodexLine(data("{}")))
        XCTAssertNil(eng().parseCodexLine(data("nope")))
    }

    // MARK: - codexAccept

    func testCodexAccept_monotonicDelta() {
        let e = eng()
        var st = UsageEngine.CodexFileState()
        let got = e.codexAccept(UsageEngine.CodexWatermark(input: 100, output: 50, cached: 10, reasoning: 5),
                                last: UsageEngine.CodexWatermark(input: 100, output: 50, cached: 10, reasoning: 5),
                                state: &st)
        XCTAssertEqual(got, 150)
        XCTAssertEqual(st.watermark.input, 100)
    }

    func testCodexAccept_staleSnapshotCountsZero() {
        let e = eng()
        // Watermark at 10k; regression to 9,990 (>=98%) = stale re-emit.
        var st = UsageEngine.CodexFileState()
        st.watermark = UsageEngine.CodexWatermark(input: 10000, output: 0, cached: 0, reasoning: 0)
        st.last = UsageEngine.CodexWatermark(input: 9990, output: 0, cached: 0, reasoning: 0)
        let got = e.codexAccept(UsageEngine.CodexWatermark(input: 9990, output: 0, cached: 0, reasoning: 0),
                                last: UsageEngine.CodexWatermark(input: 9990, output: 0, cached: 0, reasoning: 0),
                                state: &st)
        XCTAssertEqual(got, 0)
    }

    func testCodexAccept_hardResetCountsLast() {
        let e = eng()
        var st = UsageEngine.CodexFileState()
        st.watermark = UsageEngine.CodexWatermark(input: 1000, output: 500, cached: 0, reasoning: 0)
        st.last = UsageEngine.CodexWatermark(input: 5, output: 5, cached: 0, reasoning: 0)
        // cur total 15: 15*100=1500 < 1500*98 and 15+10*2=35 < 1500 → reset.
        let got = e.codexAccept(UsageEngine.CodexWatermark(input: 10, output: 5, cached: 0, reasoning: 0),
                                last: UsageEngine.CodexWatermark(input: 5, output: 5, cached: 0, reasoning: 0),
                                state: &st)
        XCTAssertEqual(got, 10)
    }
}
