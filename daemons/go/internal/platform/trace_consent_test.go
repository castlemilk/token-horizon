package platform

import (
	"encoding/json"
	"testing"
)

func TestTraceMode(t *testing.T) {
	for _, tc := range []struct {
		settings, override string
		want               TraceMode
	}{
		{`{}`, "", TraceMetadata},
		{`{"traceCapture":true}`, "", TraceContent},
		{`{"traceCapture":false,"traceCaptureBodies":true}`, "", TraceOff},
		{`{"traceCapture":true,"traceCaptureBodies":false}`, "", TraceMetadata},
		{`{"traceCaptureBodies":true}`, "", TraceContent},
		{`{"traceCapture":false}`, "1", TraceContent},
		{`{"traceCaptureBodies":false}`, "1", TraceMetadata},
		{`{"traceCaptureBodies":true}`, "0", TraceOff},
		{`{"traceCaptureBodies":true}`, "invalid", TraceOff},
	} {
		t.Setenv("TH_TRACES", tc.override)
		var settings Settings
		if err := json.Unmarshal([]byte(tc.settings), &settings); err != nil {
			t.Fatal(err)
		}
		if got := settings.TraceMode(); got != tc.want {
			t.Errorf("%s override %q: got %s, want %s", tc.settings, tc.override, got, tc.want)
		}
	}
}
