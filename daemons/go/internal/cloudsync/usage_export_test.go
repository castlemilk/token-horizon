package cloudsync

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"testing"

	"github.com/castlemilk/token-horizon/daemons/go/internal/store"
	"github.com/castlemilk/token-horizon/daemons/go/internal/usage"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// A retry after an unacknowledged push must re-read the corrected event,
// keep the same event ID and stop sending it once acknowledged.
func TestUsageExportReadsCorrectionOnRetry(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("TH_CONFIG_DIR", dir)
	st, err := store.OpenStore(filepath.Join(dir, "usage.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	id, computed := "req-1", "computed"
	e := usage.Event{ID: "event-1", Vendor: "kimi", RequestID: &id, Cost: 4, CostSource: &computed}
	if _, err = st.InsertMetered([]usage.Event{e}); err != nil {
		t.Fatal(err)
	}
	s := NewSyncer()
	s.BaseURL = "https://sync.invalid"
	var attempts int
	s.httpc = &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		var body struct {
			Rows []struct {
				ID     string
				Cost   *float64
				Source string `json:"cost_source"`
			}
		}
		if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
			return nil, err
		}
		if len(body.Rows) != 1 || body.Rows[0].ID != e.ID || body.Rows[0].Cost == nil {
			t.Fatalf("unexpected export: %+v", body)
		}
		attempts++
		row := body.Rows[0]
		if attempts == 1 {
			if *row.Cost != 4 || row.Source != "computed" {
				t.Fatalf("initial export: %+v", row)
			}
			return &http.Response{StatusCode: 503, Body: http.NoBody}, nil
		}
		if *row.Cost != 0 || row.Source != "reported" {
			t.Fatalf("corrected export: %+v", row)
		}
		return &http.Response{StatusCode: 200, Body: http.NoBody}, nil
	})}
	if _, err := s.drainUsage(st); err == nil {
		t.Fatal("expected unacknowledged push to fail")
	}
	zero := 0.0
	if err := st.Annotate([]usage.FileAnnotation{{Vendor: e.Vendor, RequestID: id, Cost: &zero}}); err != nil {
		t.Fatal(err)
	}
	for _, want := range []int{1, 0} {
		if n, err := s.drainUsage(st); err != nil || n != want {
			t.Fatalf("exported %d, want %d: %v", n, want, err)
		}
	}
	if attempts != 2 {
		t.Fatalf("got %d POST attempts, want 2", attempts)
	}
}
