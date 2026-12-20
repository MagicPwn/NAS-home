package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"nas-home/backend/internal/config"
	"nas-home/backend/internal/docker"
	"nas-home/backend/internal/reconcile"
	"nas-home/backend/internal/store"
)

func TestDashboardEndpoints(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(t.TempDir() + "/dashboard.db")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/containers/json" {
			io.WriteString(w, `[{"Id":"notes"}]`)
			return
		}
		io.WriteString(w, `{"Id":"notes","Name":"/notes","Config":{"Labels":{"com.docker.compose.project":"home","com.docker.compose.service":"notes","nas.home.order":"24"}},"NetworkSettings":{"Ports":{"80/tcp":[{"HostIp":"0.0.0.0","HostPort":"8888"}]}}}`)
	}))
	defer api.Close()
	client, err := docker.NewClient(api.URL, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	r := &reconcile.Reconciler{Config: config.Config{PublicHost: "nas.test"}, Store: db, Docker: client}
	handler := (&Server{Store: db, Reconciler: r}).Handler()
	call := func(method, path, body string, result any) {
		t.Helper()
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(method, "/api/v1/"+path, strings.NewReader(body)))
		if w.Code >= 300 {
			t.Fatalf("%s returned %d: %s", path, w.Code, w.Body.String())
		}
		if result != nil {
			if err := json.Unmarshal(w.Body.Bytes(), result); err != nil {
				t.Fatal(err)
			}
		}
	}
	var list struct{ Services []store.Service }
	call("GET", "services", "", &list)
	if list.Services == nil || len(list.Services) != 0 {
		t.Fatalf("empty list=%+v", list)
	}
	call("PATCH", "settings", `{"tabId":"frontend","mockIp":"localhost"}`, nil)
	call("POST", "reconcile", "", nil)
	const path = "services/home%2Fnotes/override"
	var service store.Service
	call("PATCH", path, `{"group":"文档"}`, &service)
	if service.PrimaryURL != "http://localhost:8888" || service.Order != 24 || service.LinkSource != "published-port" {
		t.Fatalf("automatic=%+v", service)
	}
	call("PATCH", path, `{"url":"https://nas.test/app"}`, &service)
	if service.PrimaryURL != "https://nas.test/app" || service.LinkSource != "manual" {
		t.Fatalf("manual=%+v", service)
	}
	call("PATCH", path, `{"url":""}`, nil)
	call("GET", "services?q=home&reachable=false", "", &list)
	if len(list.Services) != 1 || list.Services[0].Group != "文档" || list.Services[0].PrimaryURL != "http://localhost:8888" {
		t.Fatalf("reset=%+v", list)
	}
	raw, err := db.GetService(ctx, "home/notes")
	if err != nil || raw.PrimaryURL != "http://nas.test:8888" {
		t.Fatalf("stored=%+v err=%v", raw, err)
	}
	var tab store.CustomTab
	call("POST", "custom-tabs", `{"name":"外部"}`, &tab)
	call("POST", "custom-tabs", `{"name":"空白","sortOrder":1}`, nil)
	call("PATCH", "settings", `{"tabId":"`+tab.ID+`","mockIp":"localhost"}`, nil)
	call("POST", "custom-tabs/"+tab.ID+"/links", `{"url":"https://example.com/path"}`, nil)
	var nav struct{ CustomTabs []store.CustomTab }
	call("GET", "navigation", "", &nav)
	if len(nav.CustomTabs) != 2 || len(nav.CustomTabs[1].Links) != 0 || len(nav.CustomTabs[0].Links) != 1 || nav.CustomTabs[0].Links[0].URL != "https://localhost/path" {
		t.Fatalf("navigation=%+v", nav)
	}
}
