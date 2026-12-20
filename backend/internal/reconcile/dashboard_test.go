package reconcile

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"nas-home/backend/internal/config"
	"nas-home/backend/internal/docker"
	"nas-home/backend/internal/probe"
	"nas-home/backend/internal/store"
)

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestDiscoveryAndReprobe(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(t.TempDir() + "/test.db")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/containers/json" {
			io.WriteString(w, `[{"Id":"web"}]`)
			return
		}
		io.WriteString(w, `{"Id":"web","Name":"/web","NetworkSettings":{"Ports":{"80/tcp":[{"HostIp":"0.0.0.0","HostPort":"8443"}]}}}`)
	}))
	defer api.Close()
	client, err := docker.NewClient(api.URL, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	calls := 0
	prober := probe.New(time.Second)
	prober.Client.Transport = transportFunc(func(req *http.Request) (*http.Response, error) {
		calls++
		if req.URL.Host != "host.docker.internal:8443" {
			t.Errorf("unexpected probe destination %s", req.URL)
		}
		if req.URL.Scheme == "http" {
			return nil, errors.New("requires TLS")
		}
		return &http.Response{StatusCode: 401, Status: "401 Unauthorized", Body: io.NopCloser(strings.NewReader("<title>Dashboard</title>"))}, nil
	})
	r := &Reconciler{Config: config.Config{PublicHost: "nas.test", PublicScheme: "http"}, Store: db, Docker: client, Prober: prober}
	for i := 0; i < 2; i++ {
		if err := r.Run(ctx); err != nil {
			t.Fatal(err)
		}
	}
	s, err := db.GetService(ctx, "web")
	if err != nil {
		t.Fatal(err)
	}
	if calls != 3 || s.PrimaryURL != "https://nas.test:8443" || s.Reachability != "responding-authenticated" || s.PageTitle != "Dashboard" || len(s.ProbeHistory) != 1 || s.ProbeHistory[0].URL != s.PrimaryURL {
		t.Fatalf("calls=%d service=%+v", calls, s)
	}
	if err := db.MarkStale(ctx, "offline"); err != nil {
		t.Fatal(err)
	}
	s, err = r.ProbeService(ctx, "web")
	if err != nil {
		t.Fatal(err)
	}
	if calls != 6 || !s.Stale || len(s.ProbeHistory) != 2 || s.PrimaryURL != "https://nas.test:8443" {
		t.Fatalf("reprobe calls=%d service=%+v", calls, s)
	}
	manual := "https://external.test/app"
	if err := db.SaveOverride(ctx, "web", store.Override{URL: &manual}); err != nil {
		t.Fatal(err)
	}
	if err := r.Run(ctx); err != nil {
		t.Fatal(err)
	}
	s, err = db.GetService(ctx, "web")
	if err != nil {
		t.Fatal(err)
	}
	if calls != 6 || s.PrimaryURL != manual || s.LastProbeAt != nil || s.IconURL != "" || s.Stale {
		t.Fatalf("manual service=%+v", s)
	}
}

func TestPrimaryStatusAndMultiportHistory(t *testing.T) {
	s := store.Service{PrimaryURL: "http://nas:80"}
	records := []store.ProbeRecord{{URL: s.PrimaryURL, Status: "200 OK", At: time.Unix(1, 0)}, {URL: "http://nas:81", At: time.Unix(2, 0)}, {URL: "http://nas:82", At: time.Unix(3, 0)}, {URL: "http://nas:83", Error: "probe failed", At: time.Unix(4, 0)}}
	applyProbeRecords(&s, records)
	applyProbeRecords(&s, records)
	if s.LastProbeStatus != "200 OK" || s.LastError == "" || len(s.ProbeHistory) != 3 || s.ProbeHistory[0].URL != records[1].URL {
		t.Fatalf("unexpected result: %+v", s)
	}
}
