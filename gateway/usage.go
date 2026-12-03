package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"sort"
	"strconv"
	"strings"
	"time"
)

// JSONObject parses one response body into its constituent objects,
// handling non-streaming JSON, NDJSON (Ollama), and SSE event streams
// (OpenAI/Anthropic data: lines + [DONE] sentinels). Partial tail lines
// that fail to parse are skipped.
func JSONObjects(data []byte) []map[string]any {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) > 0 {
		var root map[string]any
		if json.Unmarshal(trimmed, &root) == nil {
			return []map[string]any{root}
		}
	}
	var out []map[string]any
	for _, line := range bytes.Split(data, []byte{'\n'}) {
		s := strings.TrimSpace(string(line))
		if rest, ok := strings.CutPrefix(s, "data:"); ok {
			s = strings.TrimSpace(rest)
		}
		if s == "" || s == "[DONE]" {
			continue
		}
		var obj map[string]any
		if json.Unmarshal([]byte(s), &obj) == nil {
			out = append(out, obj)
		}
	}
	return out
}

func num(v any) (int, bool) {
	switch n := v.(type) {
	case float64:
		return int(n), true
	case json.Number:
		if i, err := n.Int64(); err == nil {
			return int(i), true
		}
	case string:
		if f, err := strconv.ParseFloat(strings.TrimSpace(n), 64); err == nil {
			return int(f), true
		}
	case bool:
		if n {
			return 1, true
		}
		return 0, true
	}
	return 0, false
}

func strMap(v any) map[string]any {
	m, _ := v.(map[string]any)
	return m
}

// RequestInfo is best-effort model / stream / session extraction.
type RequestInfo struct {
	Model      string
	Stream     bool
	SessionKey string
}

func ParseRequestInfo(provider Provider, path string, headers map[string]string, body []byte) RequestInfo {
	var info RequestInfo
	// Gemini carries the model in the URL path, not the body:
	// /v1beta/models/<model>:streamGenerateContent.
	if i := strings.Index(path, "/models/"); i >= 0 {
		rest := path[i+len("/models/"):]
		if j := strings.IndexAny(rest, ":?/"); j >= 0 {
			rest = rest[:j]
		}
		info.Model = rest
	}
	if strings.Contains(path, ":streamGenerateContent") || strings.Contains(path, "alt=sse") {
		info.Stream = true
	}
	if len(body) > 0 {
		var obj map[string]any
		if json.Unmarshal(body, &obj) == nil {
			if m, _ := obj["model"].(string); m != "" {
				info.Model = m
			}
			if s, ok := obj["stream"].(bool); ok {
				info.Stream = s
			}
			switch provider {
			case ProviderOpenAI:
				if v, _ := obj["previous_response_id"].(string); v != "" {
					info.SessionKey = v
				} else if conv, ok := obj["conversation"].(map[string]any); ok {
					info.SessionKey, _ = conv["id"].(string)
				} else if conv, _ := obj["conversation"].(string); conv != "" {
					info.SessionKey = conv
				} else if meta, ok := obj["metadata"].(map[string]any); ok {
					info.SessionKey, _ = meta["session_id"].(string)
				}
			case ProviderAnthropic:
				if meta, ok := obj["metadata"].(map[string]any); ok {
					info.SessionKey, _ = meta["user_id"].(string)
				}
			}
		}
	}
	// Harness session headers (codex session_id, x-session-*) beat
	// body-derived keys: they group a whole CLI session.
	if h := sessionFromHeaders(headers); h != "" {
		info.SessionKey = h
	}
	return info
}

// ExtractUsage pulls provider-reported token usage from captured response
// bytes. Absent usage yields TokenAbsent with nil counts — never estimated.
// Routing keys on the wire shape (endpoint), not the provider label: GLM,
// MiniMax, Kimi and OpenCode each expose OpenAI- and/or Anthropic-compatible
// surfaces, and the endpoint tells us which one answered.
func ExtractUsage(provider Provider, endpoint Endpoint, responseBody []byte) Usage {
	if provider == ProviderOllama {
		return ollamaUsage(responseBody)
	}
	objects := JSONObjects(responseBody)
	if len(objects) == 0 {
		return Usage{Source: TokenAbsent}
	}
	switch endpoint {
	case EndpointMessages:
		return anthropicUsage(objects)
	case EndpointResponses:
		return responsesUsage(objects)
	case EndpointGeminiGenerate:
		return geminiUsage(objects)
	case EndpointChatCompletions, EndpointEmbeddings, EndpointModels:
		return chatUsage(objects)
	default:
		if u := chatUsage(objects); u.Source != TokenAbsent {
			return u
		}
		if u := responsesUsage(objects); u.Source != TokenAbsent {
			return u
		}
		if u := anthropicUsage(objects); u.Source != TokenAbsent {
			return u
		}
		return geminiUsage(objects)
	}
}

// chatUsage handles OpenAI Chat Completions usage blocks. In SSE streams the
// usage object rides on the final chunk (stream_options.include_usage).
func chatUsage(objects []map[string]any) Usage {
	for i := len(objects) - 1; i >= 0; i-- {
		obj := objects[i]
		usage := strMap(obj["usage"])
		if usage == nil {
			usage = strMap(strMap(obj["message"])["usage"])
		}
		if usage == nil {
			continue
		}
		prompt, hasPrompt := num(usage["prompt_tokens"])
		completion, hasCompletion := num(usage["completion_tokens"])
		if !hasPrompt && !hasCompletion {
			continue
		}
		u := Usage{Source: TokenReported}
		if hasPrompt {
			u.InputTokens = intPtr(prompt)
		}
		if hasCompletion {
			u.OutputTokens = intPtr(completion)
		}
		if total, ok := num(usage["total_tokens"]); ok {
			u.TotalTokens = intPtr(total)
		}
		if details := strMap(usage["prompt_tokens_details"]); details != nil {
			if cached, ok := num(details["cached_tokens"]); ok {
				u.CachedTokens = intPtr(cached)
			}
		}
		if details := strMap(usage["completion_tokens_details"]); details != nil {
			if reasoning, ok := num(details["reasoning_tokens"]); ok {
				u.ReasoningTokens = intPtr(reasoning)
			}
		}
		return u
	}
	return Usage{Source: TokenAbsent}
}

// responsesUsage handles the OpenAI Responses API usage shape, including
// response.completed stream events.
func responsesUsage(objects []map[string]any) Usage {
	for i := len(objects) - 1; i >= 0; i-- {
		obj := objects[i]
		usage := strMap(obj["usage"])
		if usage == nil {
			usage = strMap(strMap(obj["response"])["usage"])
		}
		if usage == nil {
			continue
		}
		input, hasInput := num(usage["input_tokens"])
		output, hasOutput := num(usage["output_tokens"])
		if !hasInput && !hasOutput {
			continue
		}
		u := Usage{Source: TokenReported}
		if hasInput {
			u.InputTokens = intPtr(input)
		}
		if hasOutput {
			u.OutputTokens = intPtr(output)
		}
		if total, ok := num(usage["total_tokens"]); ok {
			u.TotalTokens = intPtr(total)
		}
		if details := strMap(usage["input_tokens_details"]); details != nil {
			if cached, ok := num(details["cached_tokens"]); ok {
				u.CachedTokens = intPtr(cached)
			}
		}
		if details := strMap(usage["output_tokens_details"]); details != nil {
			if reasoning, ok := num(details["reasoning_tokens"]); ok {
				u.ReasoningTokens = intPtr(reasoning)
			}
		}
		return u
	}
	return Usage{Source: TokenAbsent}
}

// Messages input, cache creation and cache reads are disjoint categories.
// Output on message_delta is cumulative. Later frames can omit earlier fields.
type messageUsage struct {
	Input   *int           `json:"input_tokens,omitempty"`
	Read    *int           `json:"cache_read_input_tokens,omitempty"`
	Write   *int           `json:"cache_creation_input_tokens,omitempty"`
	Output  *int           `json:"output_tokens,omitempty"`
	Details map[string]int `json:"output_tokens_details,omitempty"`
}

func (m *messageUsage) observe(fields map[string]any) {
	read := func(key string, into **int) {
		if count, ok := fields[key].(float64); ok && count >= 0 {
			*into = intPtr(int(count))
		}
	}
	read("input_tokens", &m.Input)
	read("cache_read_input_tokens", &m.Read)
	read("cache_creation_input_tokens", &m.Write)
	read("output_tokens", &m.Output)
	details := strMap(fields["output_tokens_details"])
	for _, key := range []string{"thinking_tokens", "reasoning_tokens"} {
		if count, ok := details[key].(float64); ok && count >= 0 {
			m.Details = map[string]int{"thinking_tokens": int(count)}
			break
		}
	}
}

func anthropicUsage(objects []map[string]any) Usage {
	var counts messageUsage
	for _, obj := range objects {
		counts.observe(strMap(strMap(obj["message"])["usage"]))
		counts.observe(strMap(obj["usage"]))
	}
	if counts.Input == nil && counts.Output == nil && counts.Read == nil && counts.Write == nil && counts.Details == nil {
		return Usage{Source: TokenAbsent}
	}
	u := Usage{Source: TokenAccumulated, UncachedInputTokens: counts.Input, OutputTokens: counts.Output,
		CachedTokens: counts.Read, CacheWriteTokens: counts.Write}
	if reasoning, ok := counts.Details["thinking_tokens"]; ok {
		u.ReasoningTokens = intPtr(reasoning)
	}
	if counts.Input != nil {
		input := *counts.Input
		if counts.Read != nil {
			input += *counts.Read
		}
		if counts.Write != nil {
			input += *counts.Write
		}
		u.InputTokens = intPtr(input)
		if counts.Output != nil {
			u.TotalTokens = intPtr(input + *counts.Output)
		}
	}
	return u
}

// ollamaUsage reads eval counts from native Ollama completion metadata.
func ollamaUsage(responseBody []byte) Usage {
	for _, obj := range JSONObjects(responseBody) {
		model, _ := obj["model"].(string)
		if model == "" {
			continue
		}
		if done, _ := obj["done"].(bool); done {
			eval, hasEval := num(obj["eval_count"])
			evalDur, hasDur := num(obj["eval_duration"])
			if hasEval && hasDur && evalDur > 0 {
				u := Usage{Source: TokenReported, OutputTokens: intPtr(eval)}
				if prompt, ok := num(obj["prompt_eval_count"]); ok {
					u.InputTokens = intPtr(prompt)
					u.TotalTokens = intPtr(prompt + eval)
				} else {
					u.TotalTokens = intPtr(eval)
				}
				return u
			}
		}
		if usage := strMap(obj["usage"]); usage != nil {
			if completion, ok := num(usage["completion_tokens"]); ok {
				u := Usage{Source: TokenReported, OutputTokens: intPtr(completion)}
				if prompt, ok := num(usage["prompt_tokens"]); ok {
					u.InputTokens = intPtr(prompt)
					u.TotalTokens = intPtr(prompt + completion)
				}
				return u
			}
		}
	}
	return Usage{Source: TokenAbsent}
}

// geminiUsage reads usageMetadata from Gemini native generateContent
// responses (GenerateContentResponse). In SSE streams the totals ride the
// final chunk, so the last non-empty block wins.
func geminiUsage(objects []map[string]any) Usage {
	for i := len(objects) - 1; i >= 0; i-- {
		usage := strMap(objects[i]["usageMetadata"])
		if usage == nil {
			continue
		}
		prompt, hasPrompt := num(usage["promptTokenCount"])
		candidates, hasCandidates := num(usage["candidatesTokenCount"])
		if !hasPrompt && !hasCandidates {
			continue
		}
		u := Usage{Source: TokenReported}
		if hasPrompt {
			u.InputTokens = intPtr(prompt)
		}
		if hasCandidates {
			u.OutputTokens = intPtr(candidates)
		}
		if total, ok := num(usage["totalTokenCount"]); ok {
			u.TotalTokens = intPtr(total)
		}
		if cached, ok := num(usage["cachedContentTokenCount"]); ok {
			u.CachedTokens = intPtr(cached)
		}
		if reasoning, ok := num(usage["thoughtsTokenCount"]); ok {
			u.ReasoningTokens = intPtr(reasoning)
		}
		return u
	}
	return Usage{Source: TokenAbsent}
}

// ExtractToolCalls returns model-requested tool invocations plus terminal
// finish/stop reasons. Streamed duplicates (same call id across deltas)
// collapse to one entry.
func ExtractToolCalls(provider Provider, endpoint Endpoint, responseBody []byte) ([]ToolCall, []string) {
	// Resolve the wire shape once: endpoints classify the protocol family,
	// and providers serving several surfaces (GLM, MiniMax, OpenCode) parse
	// by shape rather than label. EndpointOther falls back to the provider's
	// canonical shape.
	shape := endpoint
	if shape == EndpointOther {
		switch provider {
		case ProviderAnthropic:
			shape = EndpointMessages
		case ProviderGemini:
			shape = EndpointGeminiGenerate
		default:
			shape = EndpointChatCompletions
		}
	}
	var calls []ToolCall
	reasons := map[string]struct{}{}
	for _, obj := range JSONObjects(responseBody) {
		switch shape {
		case EndpointGeminiGenerate:
			cands, _ := obj["candidates"].([]any)
			for _, c := range cands {
				cm, _ := c.(map[string]any)
				if reason, _ := cm["finishReason"].(string); reason != "" {
					reasons[reason] = struct{}{}
				}
				parts, _ := strMap(cm["content"])["parts"].([]any)
				for _, p := range parts {
					fc := strMap(p.(map[string]any)["functionCall"])
					if fc == nil {
						continue
					}
					name, _ := fc["name"].(string)
					if name == "" {
						name = "unknown"
					}
					id, _ := fc["id"].(string)
					var idPtr *string
					if id != "" {
						idPtr = stringPtr(id)
					}
					calls = append(calls, ToolCall{Name: name, CallID: idPtr})
				}
			}
		case EndpointResponses:
			var outputs []any
			if out, ok := obj["output"].([]any); ok {
				outputs = out
			} else if resp, ok := obj["response"].(map[string]any); ok {
				outputs, _ = resp["output"].([]any)
			}
			for _, item := range outputs {
				m, _ := item.(map[string]any)
				if m["type"] == "function_call" {
					name, _ := m["name"].(string)
					if name == "" {
						name = "unknown"
					}
					callID, _ := m["call_id"].(string)
					if callID == "" {
						callID, _ = m["id"].(string)
					}
					var idPtr *string
					if callID != "" {
						idPtr = stringPtr(callID)
					}
					calls = append(calls, ToolCall{Name: name, CallID: idPtr})
				}
			}
			if status, _ := obj["status"].(string); status == "completed" {
				reasons[status] = struct{}{}
			}
			if errObj, ok := obj["error"].(map[string]any); ok {
				if code, _ := errObj["code"].(string); code != "" {
					reasons[code] = struct{}{}
				}
			}
		case EndpointMessages:
			if stop, _ := obj["stop_reason"].(string); stop != "" {
				reasons[stop] = struct{}{}
			}
			if delta := strMap(obj["delta"]); delta != nil {
				if stop, _ := delta["stop_reason"].(string); stop != "" {
					reasons[stop] = struct{}{}
				}
			}
			var blocks []any
			if content, ok := obj["content"].([]any); ok {
				blocks = content
			} else if message, ok := obj["message"].(map[string]any); ok {
				blocks, _ = message["content"].([]any)
			}
			for _, block := range blocks {
				bm, _ := block.(map[string]any)
				if bm["type"] == "tool_use" {
					name, _ := bm["name"].(string)
					if name == "" {
						name = "unknown"
					}
					id, _ := bm["id"].(string)
					var idPtr *string
					if id != "" {
						idPtr = stringPtr(id)
					}
					calls = append(calls, ToolCall{Name: name, CallID: idPtr})
				}
			}
			if block := strMap(obj["content_block"]); block != nil && block["type"] == "tool_use" {
				name, _ := block["name"].(string)
				if name == "" {
					name = "unknown"
				}
				id, _ := block["id"].(string)
				var idPtr *string
				if id != "" {
					idPtr = stringPtr(id)
				}
				calls = append(calls, ToolCall{Name: name, CallID: idPtr})
			}
		case EndpointOllamaChat, EndpointOllamaGenerate:
			// Ollama NDJSON carries no per-request tool taxonomy worth tracing.
		default:
			choices, _ := obj["choices"].([]any)
			for _, choice := range choices {
				m, _ := choice.(map[string]any)
				if reason, _ := m["finish_reason"].(string); reason != "" {
					reasons[reason] = struct{}{}
				}
				msg := strMap(m["message"])
				if msg == nil {
					msg = strMap(m["delta"])
				}
				if msg == nil {
					continue
				}
				tcs, _ := msg["tool_calls"].([]any)
				for _, tc := range tcs {
					tm, _ := tc.(map[string]any)
					fn := strMap(tm["function"])
					name, _ := fn["name"].(string)
					if name == "" {
						name = "unknown"
					}
					id, _ := tm["id"].(string)
					var idPtr *string
					if id != "" {
						idPtr = stringPtr(id)
					}
					calls = append(calls, ToolCall{Name: name, CallID: idPtr})
				}
			}
		}
	}
	// Dedupe by call id; anonymous calls keep order with synthetic ids.
	seen := map[string]struct{}{}
	deduped := []ToolCall{}
	unnamed := 0
	for _, call := range calls {
		if call.CallID != nil && *call.CallID != "" {
			if _, ok := seen[*call.CallID]; ok {
				continue
			}
			seen[*call.CallID] = struct{}{}
			deduped = append(deduped, call)
		} else {
			unnamed++
			deduped = append(deduped, ToolCall{Name: call.Name, CallID: stringPtr("__anon_" + strconv.Itoa(unnamed))})
		}
	}
	if deduped == nil {
		deduped = []ToolCall{}
	}
	reasonList := make([]string, 0, len(reasons))
	for r := range reasons {
		reasonList = append(reasonList, r)
	}
	sort.Strings(reasonList)
	return deduped, reasonList
}

// ClassifyError maps a completed (or failed) exchange to an error class.
// 2xx with an error payload still classifies (SSE error objects).
func ClassifyError(statusCode int, responseBody []byte, networkError string) (ErrorClass, *string) {
	if networkError != "" {
		lower := strings.ToLower(networkError)
		if strings.Contains(lower, "cancelled") || strings.Contains(lower, "canceled") {
			return ErrCancelled, stringPtr(networkError)
		}
		return ErrNetwork, stringPtr(networkError)
	}
	var probe map[string]any
	if json.Unmarshal(bytes.TrimSpace(responseBody), &probe) != nil {
		probe = nil
	}
	if probe == nil {
		for _, obj := range JSONObjects(responseBody) {
			if obj["error"] != nil {
				probe = obj
				break
			}
		}
	}
	code := ""
	var message *string
	switch errVal := probe["error"].(type) {
	case map[string]any:
		if c, _ := errVal["code"].(string); c != "" {
			code = strings.ToLower(c)
		} else if t, _ := errVal["type"].(string); t != "" {
			code = strings.ToLower(t)
		}
		if m, _ := errVal["message"].(string); m != "" {
			message = stringPtr(m)
		} else if code != "" {
			message = stringPtr(code)
		}
	case string:
		code = strings.ToLower(errVal)
		message = stringPtr(errVal)
	}
	msgLower := ""
	if message != nil {
		msgLower = strings.ToLower(*message)
	}
	if statusCode < 200 || statusCode >= 300 {
		switch {
		case statusCode == 401 || statusCode == 403:
			if message == nil {
				message = stringPtr("authentication failed")
			}
			return ErrAuth, message
		case statusCode == 404:
			if message == nil {
				message = stringPtr("not found")
			}
			return ErrBadRequest, message
		case statusCode == 408 || statusCode == 409:
			return ErrBadRequest, message
		case statusCode == 429:
			if message == nil {
				message = stringPtr("rate limited")
			}
			return ErrRateLimited, message
		case statusCode == 529:
			if message == nil {
				message = stringPtr("model overloaded")
			}
			return ErrOverloaded, message
		case statusCode >= 500:
			if strings.Contains(code, "overloaded") {
				return ErrOverloaded, message
			}
			if message == nil {
				message = stringPtr("upstream server error")
			}
			return ErrServerError, message
		}
	} else if code == "" {
		return ErrNone, nil
	}
	switch {
	case strings.Contains(code, "context_length") || strings.Contains(code, "context-length") ||
		strings.Contains(code, "max_tokens") || strings.Contains(code, "too_many_tokens") ||
		strings.Contains(msgLower, "context length"):
		return ErrContextLength, message
	case strings.Contains(code, "rate_limit") || strings.Contains(code, "rate-limited") ||
		strings.Contains(code, "429"):
		return ErrRateLimited, message
	case strings.Contains(code, "overloaded") || strings.Contains(code, "529") ||
		strings.Contains(code, "capacity"):
		return ErrOverloaded, message
	case strings.Contains(code, "invalid_api_key") || strings.Contains(code, "authentication") ||
		strings.Contains(code, "unauthorized") || strings.Contains(code, "permission"):
		return ErrAuth, message
	}
	if code == "" {
		if statusCode == 0 {
			return ErrUnknown, nil
		}
		return ErrUnknown, message
	}
	if statusCode >= 400 {
		return ErrBadRequest, message
	}
	return ErrUnknown, message
}

// RequestFingerprint is a stable identity for retry-loop detection: the
// body minus volatile transport fields, hashed. Identical logical requests
// hash identically whether or not they were streamed.
func RequestFingerprint(provider Provider, endpoint Endpoint, model string, body []byte) string {
	var normalized any = map[string]any{}
	if len(body) > 0 {
		var obj map[string]any
		if json.Unmarshal(body, &obj) == nil {
			delete(obj, "stream")
			delete(obj, "stream_options")
			normalized = obj
		}
	}
	envelope := map[string]any{"p": string(provider), "e": string(endpoint), "m": model, "b": normalized}
	data, err := json.Marshal(envelope) // encoding/json sorts map keys
	if err != nil {
		return "unhashable"
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])[:16]
}

// percentile returns the p-th percentile of vals (sorted copy), nil when empty.
func percentile(vals []float64, p float64) *float64 {
	if len(vals) == 0 {
		return nil
	}
	sorted := append([]float64(nil), vals...)
	sort.Float64s(sorted)
	idx := int((p / 100) * float64(len(sorted)-1))
	return floatPtr(sorted[idx])
}

// Rollup aggregates traces into window + per-model efficiency stats.
func Rollup(traces []Trace, windowHours int, since time.Time) Stats {
	empty := func() Stats {
		return Stats{WindowHours: windowHours, Since: UnixTime(since), ByModel: []ModelStats{},
			ByProvider: []ProviderStats{}, ByClient: []ClientStats{}, ByError: []ErrorStat{}}
	}
	if len(traces) == 0 {
		return empty()
	}
	var errorCount, inputTotal, outputTotal, cachedTotal, retryCount, toolCallTraces int
	var costTotal float64
	var coverage TokenCoverage
	var ttfts []float64
	var durations []float64
	byProviderAcc := map[string]*ProviderStats{}
	providerTTFT := map[string][]float64{}
	byClientAcc := map[string]*ClientStats{}
	byErrorAcc := map[string]int{}
	type group struct {
		provider string
		model    string
		traces   []Trace
	}
	byKey := map[string]*group{}
	order := []string{}
	for _, t := range traces {
		coverage.observe(t)
		if t.ErrorClass != ErrNone {
			errorCount++
		}
		if t.Usage.InputTokens != nil {
			inputTotal += *t.Usage.InputTokens
		}
		if t.Usage.OutputTokens != nil {
			outputTotal += *t.Usage.OutputTokens
		}
		if t.Usage.CachedTokens != nil {
			cachedTotal += *t.Usage.CachedTokens
		}
		if t.RetrySuspect {
			retryCount++
		}
		if len(t.ToolCalls) > 0 {
			toolCallTraces++
		}
		if t.EstCostUSD != nil {
			costTotal += *t.EstCostUSD
		}
		if t.TTFTMs != nil {
			ttfts = append(ttfts, *t.TTFTMs)
		}
		durations = append(durations, t.DurationMs)
		p := string(t.Provider)
		ps := byProviderAcc[p]
		if ps == nil {
			ps = &ProviderStats{Provider: p}
			byProviderAcc[p] = ps
		}
		ps.Requests++
		ps.TokenCoverage.observe(t)
		if t.ErrorClass != ErrNone {
			ps.ErrorCount++
			byErrorAcc[string(t.ErrorClass)]++
		}
		if t.Usage.InputTokens != nil {
			ps.InputTokens += *t.Usage.InputTokens
		}
		if t.Usage.OutputTokens != nil {
			ps.OutputTokens += *t.Usage.OutputTokens
		}
		if t.TTFTMs != nil {
			providerTTFT[p] = append(providerTTFT[p], *t.TTFTMs)
		}
		if t.EstCostUSD != nil {
			ps.EstCostUSD += *t.EstCostUSD
		}
		if t.Client != "" {
			cs := byClientAcc[t.Client]
			if cs == nil {
				cs = &ClientStats{Client: t.Client}
				byClientAcc[t.Client] = cs
			}
			cs.Requests++
			if t.ErrorClass != ErrNone {
				cs.ErrorCount++
			}
		}
		key := string(t.Provider) + "\x00" + t.Model
		g, ok := byKey[key]
		if !ok {
			g = &group{provider: string(t.Provider), model: t.Model}
			byKey[key] = g
			order = append(order, key)
		}
		g.traces = append(g.traces, t)
	}
	avgTokPerSec := func(list []Trace) *float64 {
		out := 0
		activeMs := 0.0
		for _, t := range list {
			if t.Usage.OutputTokens == nil || *t.Usage.OutputTokens <= 0 {
				continue
			}
			active := t.DurationMs
			if t.TTFTMs != nil {
				active -= *t.TTFTMs
			}
			if active <= 1 {
				continue
			}
			out += *t.Usage.OutputTokens
			activeMs += active
		}
		if out <= 0 || activeMs <= 0 {
			return nil
		}
		return floatPtr(float64(out) / (activeMs / 1000))
	}
	avg := func(vals []float64) *float64 {
		if len(vals) == 0 {
			return nil
		}
		sum := 0.0
		for _, v := range vals {
			sum += v
		}
		return floatPtr(sum / float64(len(vals)))
	}
	hitRate := func(cached, input int) *float64 {
		if input <= 0 {
			return nil
		}
		v := float64(cached) / float64(input)
		if v < 0 {
			v = 0
		}
		if v > 1 {
			v = 1
		}
		return floatPtr(v)
	}
	byModel := []ModelStats{}
	for _, key := range order {
		g := byKey[key]
		list := g.traces
		errs, ins, outs, cached := 0, 0, 0, 0
		var tts []float64
		tools, retries := 0, 0
		cost := 0.0
		var modelCoverage TokenCoverage
		costBreakdownIncomplete := false
		for _, t := range list {
			modelCoverage.observe(t)
			// The catalog has no cache-write tariff. Pre-v1 Messages traces
			// also lack the information needed to price inclusive inputs.
			if (t.Endpoint == EndpointMessages && t.UsageVersion == 0) || (t.Usage.CacheWriteTokens != nil && *t.Usage.CacheWriteTokens > 0) {
				costBreakdownIncomplete = true
			}
			if t.ErrorClass != ErrNone {
				errs++
			}
			if t.Usage.InputTokens != nil {
				ins += *t.Usage.InputTokens
			}
			if t.Usage.OutputTokens != nil {
				outs += *t.Usage.OutputTokens
			}
			if t.Usage.CachedTokens != nil {
				cached += *t.Usage.CachedTokens
			}
			if t.TTFTMs != nil {
				tts = append(tts, *t.TTFTMs)
			}
			if len(t.ToolCalls) > 0 {
				tools++
			}
			if t.RetrySuspect {
				retries++
			}
			if t.EstCostUSD != nil {
				cost += *t.EstCostUSD
			}
		}
		rate := 0.0
		if len(list) > 0 {
			rate = float64(tools) / float64(len(list))
		}
		byModel = append(byModel, ModelStats{
			Provider: g.provider, Model: g.model, TokenCoverage: modelCoverage, CostBreakdownIncomplete: costBreakdownIncomplete,
			Requests: len(list), ErrorCount: errs,
			InputTokens: ins, OutputTokens: outs, CachedTokens: cached,
			AvgTTFTMs: avg(tts), AvgTokPerSec: avgTokPerSec(list),
			CacheHitRate: hitRate(cached, ins), ToolCallRate: rate,
			RetrySuspectCount: retries, EstCostUSD: cost,
		})
	}
	sort.SliceStable(byModel, func(a, b int) bool { return byModel[a].Requests > byModel[b].Requests })
	byProvider := make([]ProviderStats, 0, len(byProviderAcc))
	for p, ps := range byProviderAcc {
		ps.AvgTTFTMs = avg(providerTTFT[p])
		byProvider = append(byProvider, *ps)
	}
	sort.SliceStable(byProvider, func(i, j int) bool { return byProvider[i].Requests > byProvider[j].Requests })
	byClient := make([]ClientStats, 0, len(byClientAcc))
	for _, cs := range byClientAcc {
		byClient = append(byClient, *cs)
	}
	sort.SliceStable(byClient, func(i, j int) bool { return byClient[i].Requests > byClient[j].Requests })
	byError := make([]ErrorStat, 0, len(byErrorAcc))
	for class, count := range byErrorAcc {
		byError = append(byError, ErrorStat{Class: class, Count: count})
	}
	sort.SliceStable(byError, func(i, j int) bool { return byError[i].Count > byError[j].Count })
	n := float64(len(traces))
	return Stats{
		WindowHours: windowHours, Since: UnixTime(since),
		Requests: len(traces), ErrorCount: errorCount, TokenCoverage: coverage,
		InputTokens: inputTotal, OutputTokens: outputTotal, CachedTokens: cachedTotal,
		RetrySuspectCount: retryCount, ToolCallCount: toolCallTraces,
		EstCostUSD: costTotal,
		ErrorRate:  float64(errorCount) / n, ToolCallRate: float64(toolCallTraces) / n,
		CacheHitRate: hitRate(cachedTotal, inputTotal), AvgTTFTMs: avg(ttfts),
		P50DurationMs: percentile(durations, 50), P95DurationMs: percentile(durations, 95),
		P50TTFTMs: percentile(ttfts, 50), P95TTFTMs: percentile(ttfts, 95),
		ByModel: byModel, ByProvider: byProvider, ByClient: byClient, ByError: byError,
	}
}
