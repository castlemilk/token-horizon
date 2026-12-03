package meter

// Anthropic Messages wire format (AnthropicMeter port) — covers Claude Code
// and anthropic-compatible endpoints (e.g. Kimi for Coding).
//
// Streaming SSE anatomy:
//
//	message_start → data.message.usage { input_tokens, cache_read_input_tokens,
//	                cache_creation_input_tokens }  (context fill at send time)
//	message_delta → data.usage { output_tokens }   (final output count)
//
// Non-streaming: plain JSON response with the same usage object.

import (
	"github.com/castlemilk/token-horizon/daemons/go/internal/usage"
	"strconv"
	"strings"
	"time"
)

type anthropicFormat struct{}

func (anthropicFormat) ShouldMeter(method, path string) bool {
	// Anthropic-compatible bases carry prefixes: kimi is /coding/v1/messages,
	// zhipu is /api/anthropic/v1/messages — match the SUFFIX, not a prefix.
	p := strings.SplitN(path, "?", 2)[0]
	return method == "POST" && (strings.HasSuffix(p, "/v1/messages") || strings.HasPrefix(p, "/messages"))
}

// Anthropic's `request-id` response header == the `requestId` field Claude
// Code transcripts persist — the strong cross-channel dedup key.
func (anthropicFormat) RequestID(x *Exchange) string {
	return x.ResponseHeaders["request-id"]
}

// The body id (msg_...) is the SECOND Anthropic id: pi-style harnesses
// persist it as `responseId`, so file annotations from those tools join on
// this value.
func (anthropicFormat) RequestIDAlt(x *Exchange) string {
	var obj map[string]any
	if jsonUnmarshal(x.ResponseBody.Bytes(), &obj) == nil {
		if id, ok := obj["id"].(string); ok {
			return id
		}
	}
	text := x.ResponseBody.String()
	if !strings.HasPrefix(text, "event:") && !strings.HasPrefix(text, "data:") {
		return ""
	}
	for _, o := range sseObjects(text) {
		if o["type"] == "message_start" {
			if msg, ok := o["message"].(map[string]any); ok {
				if id, ok := msg["id"].(string); ok {
					return id
				}
			}
		}
	}
	return ""
}

func (anthropicFormat) Model(x *Exchange) string {
	var obj map[string]any
	if jsonUnmarshal(x.RequestBody, &obj) == nil {
		if m, ok := obj["model"].(string); ok {
			return m
		}
	}
	return ""
}

// Anthropic semantics: input_tokens EXCLUDE cache read/creation — the full
// context occupancy is the sum.
func (anthropicFormat) ContextOccupancy(t *usage.TokenBreakdown) int64 {
	return t.Input + t.CacheRead + t.CacheWrite
}

func (f anthropicFormat) Usage(x *Exchange) *usage.TokenBreakdown {
	text := x.ResponseBody.String()
	if strings.HasPrefix(text, "event:") || strings.HasPrefix(text, "data:") {
		return f.usageFromSSE(text)
	}
	var obj map[string]any
	if jsonUnmarshal(x.ResponseBody.Bytes(), &obj) == nil {
		if u, ok := obj["usage"].(map[string]any); ok {
			latest := make(map[string]any)
			mergeAnthropicUsage(latest, u)
			return anthropicReportedUsage(latest)
		}
	}
	return nil
}

func (f anthropicFormat) usageFromSSE(text string) *usage.TokenBreakdown {
	latest := make(map[string]any)
	for _, obj := range sseObjects(text) {
		var fields map[string]any
		switch obj["type"] {
		case "message_start":
			msg, _ := obj["message"].(map[string]any)
			fields, _ = msg["usage"].(map[string]any)
		case "message_delta":
			fields, _ = obj["usage"].(map[string]any)
		}
		mergeAnthropicUsage(latest, fields)
	}
	return anthropicReportedUsage(latest)
}

func mergeAnthropicUsage(latest, fields map[string]any) {
	for _, key := range []string{"input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"} {
		if n, ok := fields[key].(float64); ok {
			latest[key] = n
		}
	}
	if details, ok := fields["output_tokens_details"].(map[string]any); ok {
		if n, ok := details["thinking_tokens"].(float64); ok {
			latest["output_tokens_details"] = map[string]any{"thinking_tokens": n}
		}
	}
}

func anthropicReportedUsage(fields map[string]any) *usage.TokenBreakdown {
	if len(fields) == 0 {
		return nil
	}
	b := usage.AnthropicUsageBreakdown(fields)
	return &b
}

// Anthropic: `thinking: {"type": "enabled", "budget_tokens": N}` — the
// level is a token BUDGET, so we band it (off/low/medium/high; 0 = adaptive
// on this wire).
func (anthropicFormat) Thinking(x *Exchange) (string, string, bool) {
	var obj map[string]any
	if jsonUnmarshal(x.RequestBody, &obj) != nil {
		return "", "", false
	}
	thinking, ok := obj["thinking"].(map[string]any)
	if !ok {
		return "", "", false
	}
	typ, ok := thinking["type"].(string)
	if !ok {
		return "", "", false
	}
	if typ != "enabled" {
		return "off", "type:" + typ, true
	}
	budget := int(num(thinking, "budget_tokens"))
	return thinkingLevelForBudget(budget, false), "budget_tokens:" + strconv.Itoa(budget), true
}

func (anthropicFormat) Rates(x *Exchange, t *usage.TokenBreakdown) (prompt, generation *float64) {
	return defaultRates(x, t)
}

// Anthropic rate limits ride every response as
// `anthropic-ratelimit-{requests,tokens}-{limit,remaining,reset}`; reset is
// an RFC3339 timestamp (not a duration like OpenAI).
func (anthropicFormat) LimitSnapshots(x *Exchange, vendor, machineID, accountID string) []usage.LimitSnapshot {
	var out []usage.LimitSnapshot
	for _, kind := range []string{"requests", "tokens"} {
		limit, lok := headerFloat(x.ResponseHeaders, "anthropic-ratelimit-"+kind+"-limit")
		remaining, rok := headerFloat(x.ResponseHeaders, "anthropic-ratelimit-"+kind+"-remaining")
		if !lok || !rok || limit <= 0 {
			continue
		}
		used := (1 - remaining/limit) * 100
		if used < 0 {
			used = 0
		}
		if used > 100 {
			used = 100
		}
		sn := usage.LimitSnapshot{
			RecordedAt:  x.CompletedAt.Unix(),
			MachineID:   machineID,
			Provider:    vendor,
			AccountID:   accountID,
			Label:       kind + " (wire)",
			UsedPercent: used,
		}
		sn.Detail = strconv.FormatInt(int64(remaining), 10) + "/" + strconv.FormatInt(int64(limit), 10) + " remaining"
		if raw := x.ResponseHeaders["anthropic-ratelimit-"+kind+"-reset"]; raw != "" {
			if t, err := time.Parse(time.RFC3339, strings.TrimSpace(raw)); err == nil {
				at := t.Unix()
				sn.ResetsAt = &at
			}
		}
		out = append(out, sn)
	}
	return out
}
