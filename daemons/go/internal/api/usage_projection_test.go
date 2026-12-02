package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/castlemilk/token-horizon/daemons/go/internal/store"
	"github.com/castlemilk/token-horizon/daemons/go/internal/usage"
)

func TestEffectiveUsageProjection(t *testing.T) {
	s := testStore(t)
	id, product, computed := "req-shared", "studio", "computed"
	a := meteredEvent("A", "anthropic", "model", 100, 100, 0, 0, 0)
	a.RequestIDAlt, a.Cost, a.CostSource = &id, 4, &computed
	rate, zero := 10.0, 0.0
	a.GenerationTokPerSec = &rate
	b := meteredEvent("B", "claude", "model", 100, 100, 0, 0, 0)
	b.Product, b.Cost, b.PromptTokPerSec = &product, 2, &zero
	// The same request ID is also valid at an unrelated provider.
	c := meteredEvent("C", "openai", "model", 50, 0, 0, 0, 0)
	c.RequestID = &id
	events := []usage.Event{a, b, c}
	for i, want := range []int{3, 0} {
		if n, err := s.InsertMetered(events); err != nil || n != want {
			t.Fatalf("insert %d: n=%d err=%v", i, n, err)
		}
	}
	annotations := []usage.FileAnnotation{
		{Vendor: "openai", RequestID: id, Product: "other", Cost: &rate},
		{Vendor: "claude", RequestID: id, Product: product, Cost: &zero},
	}
	for range 2 {
		if err := s.Annotate(annotations); err != nil {
			t.Fatal(err)
		}
	}
	mux := (&apiServer{store: s}).mux()
	read := func(t *testing.T, path string, result any) {
		t.Helper()
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path+"?product=studio", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("%s returned %d: %s", path, rec.Code, rec.Body.String())
		}
		if err := json.Unmarshal(rec.Body.Bytes(), result); err != nil {
			t.Fatal(err)
		}
	}
	t.Run("detail", func(t *testing.T) {
		var result struct{ Events []usage.Event }
		read(t, "/analytics/events", &result)
		page := result.Events
		if len(page) != 2 || page[1].ID != "A" {
			t.Fatalf("filtered events: %+v", page)
		}
		e := page[1]
		if e.Cost != 0 || e.CostRaw != 4 || e.CostSource == nil || *e.CostSource != "reported" {
			t.Fatalf("annotated event: %+v", e)
		}
	})
	t.Run("export", func(t *testing.T) {
		page, cursor, err := s.EventsAfter(0, 1)
		if err != nil || len(page) != 1 || page[0].ID != "A" || page[0].Cost != 0 ||
			page[0].CostSource == nil || *page[0].CostSource != "reported" || page[0].Product == nil || *page[0].Product != product {
			t.Fatalf("first export page: %+v err=%v", page, err)
		}
		page, _, err = s.EventsAfter(cursor, 5)
		if err != nil || len(page) != 2 || page[0].ID != "B" || page[1].Cost != 10 {
			t.Fatalf("second export page: %+v err=%v", page, err)
		}
	})
	t.Run("buckets", func(t *testing.T) {
		var result struct{ Buckets []store.Bucket }
		read(t, "/analytics/buckets", &result)
		buckets := result.Buckets
		if len(buckets) != 1 || buckets[0].Requests != 2 || buckets[0].Cost != 2 {
			t.Fatalf("filtered buckets: %+v", buckets)
		}
	})
	t.Run("summary", func(t *testing.T) {
		var result struct{ Providers []store.ProviderSummary }
		read(t, "/analytics/summary", &result)
		providers := result.Providers
		if len(providers) != 1 || providers[0].Cost != 2 || len(providers[0].Models) != 1 {
			t.Fatalf("filtered providers: %+v", providers)
		}
		m := providers[0].Models[0]
		if m.GenerationRateSamples != 1 || m.PromptRateSamples != 1 || m.ContextOccupancySamples != 0 ||
			m.Requests != 2 || m.Cost != 2 || m.AvgGenerationTokPerSec == nil || *m.AvgGenerationTokPerSec != 10 ||
			m.AvgPromptTokPerSec == nil || *m.AvgPromptTokPerSec != 0 || m.AvgContextOccupancy != nil {
			t.Fatalf("filtered model: %+v", m)
		}
	})
}

func TestAmbiguousRequestAnnotation(t *testing.T) {
	s := testStore(t)
	id, alice, bob := "req-reused", "account-A", "account-B"
	first := meteredEvent("try-1", "kimi", "model", 1, 1, 0, 0, 0)
	retry := meteredEvent("try-2", "kimi", "model", 2, 2, 0, 0, 0)
	first.AccountID, first.RequestID = &alice, &id
	retry.AccountID, retry.RequestIDAlt = &bob, &id
	if _, err := s.InsertMetered([]usage.Event{first, retry}); err != nil {
		t.Fatal(err)
	}
	if err := s.Annotate([]usage.FileAnnotation{{Vendor: "kimi", RequestID: id, Product: "ambiguous"}}); err != nil {
		t.Fatal(err)
	}
	events, _, err := s.EventsPage(store.Filter{}, 0, 5)
	if err != nil || len(events) != 2 || events[0].FileProduct != nil || events[1].FileProduct != nil {
		t.Fatalf("distinct attempts with ambiguous annotation: %+v err=%v", events, err)
	}
}
