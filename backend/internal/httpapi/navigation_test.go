package httpapi

import (
	"testing"

	"nas-home/backend/internal/config"
	"nas-home/backend/internal/reconcile"
	"nas-home/backend/internal/store"
)

func TestReplacePublicHostOnlyRewritesConfiguredFrontendHost(t *testing.T) {
	if got := replacePublicHost("http://nas-host.example.invalid:4318/path", "nas-host.example.invalid", "192.168.1.50"); got != "http://192.168.1.50:4318/path" {
		t.Fatalf("rewritten URL = %q", got)
	}
	if got := replacePublicHost("http://nas-host.example.invalid:4318/path", "nas-host.example.invalid", "localhost"); got != "http://localhost:4318/path" {
		t.Fatalf("localhost URL = %q", got)
	}
	if got := replacePublicHost("http://other-host:4318", "nas-host.example.invalid", "192.168.1.50"); got != "http://other-host:4318" {
		t.Fatalf("unexpected rewrite = %q", got)
	}
}

func TestReplaceLinkHostRewritesCustomTabURL(t *testing.T) {
	cases := []struct {
		raw  string
		host string
		want string
	}{
		{raw: "http://192.168.1.12:8648/path", host: "localhost", want: "http://localhost:8648/path"},
		{raw: "https://example.com/app", host: "192.168.1.50", want: "https://192.168.1.50/app"},
	}
	for _, tc := range cases {
		if got := replaceLinkHost(tc.raw, tc.host); got != tc.want {
			t.Fatalf("replaceLinkHost(%q, %q) = %q, want %q", tc.raw, tc.host, got, tc.want)
		}
	}
}

func TestNormalizeMockHostAllowsLocalhostAndRejectsArbitraryHostname(t *testing.T) {
	if got, err := normalizeMockHost("LOCALHOST"); err != nil || got != "localhost" {
		t.Fatalf("localhost = %q, err=%v", got, err)
	}
	if got, err := normalizeMockHost("192.168.1.20"); err != nil || got != "192.168.1.20" {
		t.Fatalf("ip = %q, err=%v", got, err)
	}
	if _, err := normalizeMockHost("example.com"); err == nil {
		t.Fatal("arbitrary hostname accepted as mock host")
	}
}

func TestMockIPOnlyAffectsPublishedPorts(t *testing.T) {
	server := Server{Reconciler: &reconcile.Reconciler{Config: config.Config{PublicHost: "nas.test"}}}
	for _, source := range []string{"manual", "label", "published-port"} {
		original := "http://nas.test:8080"
		s := server.withMockIP(store.Service{LinkSource: source, PrimaryURL: original, Reachability: "reachable", PrimaryLink: map[string]any{"url": original}}, "localhost")
		want, status := original, "reachable"
		if source == "published-port" {
			want, status = "http://localhost:8080", "not-checked"
		}
		if s.PrimaryURL != want || s.PrimaryLink["url"] != want || s.Reachability != status {
			t.Fatalf("%s: %+v", source, s)
		}
	}
}
func TestClearManualURLPreservesOtherFields(t *testing.T) {
	url, name, empty := "https://nas.test", "Media", ""
	o := store.Override{URL: &url, Name: &name}
	mergeOverride(&o, store.Override{URL: &empty})
	if o.URL != nil || *o.Name != name {
		t.Fatalf("override=%+v", o)
	}
}

func TestNavigationUsesTabHost(t *testing.T) {
	original := "https://example.com/docs?q=1"
	link := customLinkWithHost(store.CustomLink{URL: original}, "2001:db8::1")
	if link.URL != "https://[2001:db8::1]/docs?q=1" || link.OriginalURL != original {
		t.Fatalf("link=%+v", link)
	}
}
