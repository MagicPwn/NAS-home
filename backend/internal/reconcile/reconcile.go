package reconcile

import (
	"context"
	"encoding/json"
	"net"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"nas-home/backend/internal/config"
	dockerclient "nas-home/backend/internal/docker"
	"nas-home/backend/internal/links"
	"nas-home/backend/internal/probe"
	"nas-home/backend/internal/store"
)

type probeKey struct{ url, target string }

type Reconciler struct {
	Config      config.Config
	Docker      *dockerclient.Client
	Store       *store.Store
	Prober      *probe.Prober
	mu          sync.Mutex
	statusMu    sync.RWMutex
	probeCache  map[probeKey]store.ProbeRecord
	probeMu     sync.Mutex
	probeSem    chan struct{}
	LastSuccess time.Time
	LastError   string
}

type discoverResult struct {
	service store.Service
	ok      bool
}

func (r *Reconciler) Run(ctx context.Context) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	timeout := r.Config.ReconcileTimeout
	if timeout <= 0 {
		timeout = 8 * time.Second
	}
	runCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	containers, err := r.Docker.ListContainers(runCtx)
	if err != nil {
		r.setStatus(err.Error(), false)
		_ = r.Store.MarkStale(ctx, "Docker API unavailable")
		return err
	}
	if r.Prober == nil {
		r.Prober = probe.New(r.Config.ProbeTimeout)
	}
	if r.probeCache == nil {
		r.probeCache = make(map[probeKey]store.ProbeRecord)
	}
	if r.probeSem == nil {
		r.probeSem = make(chan struct{}, 8)
	}
	for key, record := range r.probeCache {
		if time.Since(record.At) >= 30*time.Second {
			delete(r.probeCache, key)
		}
	}
	inspectSem := make(chan struct{}, 8)
	results := make(chan discoverResult, len(containers))
	for _, summary := range containers {
		go func(id string) {
			service, ok := r.discoverContainer(runCtx, id, inspectSem)
			results <- discoverResult{service: service, ok: ok}
		}(summary.ID)
	}
	services := make([]store.Service, 0, len(containers))
	complete := true
	for range containers {
		result := <-results
		if result.ok {
			services = append(services, result.service)
		} else {
			complete = false
		}
	}
	sort.Slice(services, func(i, j int) bool {
		if services[i].Group != services[j].Group {
			return services[i].Group < services[j].Group
		}
		if services[i].Order != services[j].Order {
			return services[i].Order < services[j].Order
		}
		return services[i].Name < services[j].Name
	})
	if err := r.Store.UpsertServices(ctx, services); err != nil {
		r.setStatus(err.Error(), false)
		return err
	}
	seen := make(map[string]bool, len(services))
	for _, service := range services {
		seen[service.ServiceKey] = true
	}
	if complete {
		if err := r.Store.PruneServices(ctx, keysOf(services)); err != nil {
			r.setStatus(err.Error(), false)
			return err
		}
		r.setStatus("", true)
	} else {
		r.setStatus("one or more container inspections failed", true)
		_ = r.Store.MarkUnseenStale(ctx, seen, "container inspection unavailable")
	}

	return nil
}

func nonNilPorts(ports []dockerclient.PublishedPort) []dockerclient.PublishedPort {
	if ports == nil {
		return []dockerclient.PublishedPort{}
	}
	return ports
}
func keysOf(services []store.Service) []string {
	keys := make([]string, len(services))
	for i := range services {
		keys[i] = services[i].ServiceKey
	}
	return keys
}

func (r *Reconciler) discoverContainer(ctx context.Context, id string, inspectSem chan struct{}) (store.Service, bool) {
	inspectSem <- struct{}{}
	inspect, err := r.Docker.InspectContainer(ctx, id)
	<-inspectSem
	if err != nil {
		return store.Service{}, false
	}
	labels := inspect.Config.Labels
	metadata := dockerclient.ContainerMetadata{ID: inspect.ID, Name: inspect.Name, Labels: labels}
	ports, err := dockerclient.ParsePublishedPorts(inspect.NetworkSettings.Ports)
	if err != nil {
		return store.Service{}, false
	}
	published := make([]links.PublishedPort, len(ports))
	for i, p := range ports {
		published[i] = links.PublishedPort{HostIP: p.HostIP, HostPort: p.HostPort, ContainerPort: p.ContainerPort, Protocol: p.Protocol}
	}

	probeRecords := make([]store.ProbeRecord, 0)
	serviceType := defaultServiceType(ports)
	serviceKey := dockerclient.StableServiceKey(metadata)
	override, err := r.Store.GetOverride(ctx, serviceKey)
	if err != nil && !store.IsNotFound(err) {
		return store.Service{}, false
	}
	labelURL := labels["nas.home.url"]
	if override.URL != nil {
		labelURL = ""
	}
	resolved := links.Resolve(links.ResolveInput{PublicHost: r.Config.PublicHost, PublicScheme: r.Config.PublicScheme, PublishedPorts: published, LabelURL: labelURL})
	if override.URL != nil || resolved.InvalidReason != "" {
		resolved.Links = nil
	}
	if override.ServiceType != nil {
		if *override.ServiceType == "backend" {
			serviceType = "backend"
		} else {
			serviceType = "frontend"
		}
	}
	skipProbe := r.tabSkipsProbe(ctx, serviceType)
	for i := range resolved.Links {
		if resolved.Links[i].Source != links.SourcePublishedPort || resolved.Links[i].URL == "" || resolved.Links[i].LocalOnly {
			continue
		}
		record := r.probeResolved(ctx, &resolved.Links[i], skipProbe)
		resolved.Links[i].PageTitle = record.Title
		resolved.Links[i].IconURL = record.IconURL
		probeRecords = append(probeRecords, record)
	}
	choosePrimary(&resolved)
	if resolved.Primary != nil {
		resolved.Reachability = resolved.Primary.Reachability
	}
	linksJSON, _ := json.Marshal(resolved.Links)
	portsJSON, _ := json.Marshal(nonNilPorts(ports))
	name := strings.TrimSpace(labels["nas.home.name"])
	if name == "" {
		name = dockerclient.CleanContainerName(inspect.Name)
	}
	order, _ := strconv.Atoi(strings.TrimSpace(labels["nas.home.order"]))
	service := store.Service{
		ServiceKey:     serviceKey,
		Name:           name,
		PageTitle:      primaryPageTitle(resolved.Primary),
		ServiceType:    serviceType,
		ContainerName:  dockerclient.CleanContainerName(inspect.Name),
		Image:          inspect.Config.Image,
		ComposeProject: labels["com.docker.compose.project"],
		ComposeService: labels["com.docker.compose.service"],
		ContainerState: normalizedState(inspect.State.Status, inspect.State.Restarting),
		Running:        inspect.State.Running,
		Paused:         inspect.State.Paused,
		Hidden:         !dockerclient.IsEnabled(labels),
		Group:          labels["nas.home.group"],
		Description:    labels["nas.home.description"],
		Icon:           labels["nas.home.icon"],
		Order:          order,
		PrimaryURL:     primaryURL(resolved.Primary),
		PrimaryLink:    primaryPayload(resolved.Primary),
		Links:          linksJSON,
		PublishedPorts: portsJSON,
		LinkSource:     primarySource(resolved.Primary),
		Reachability:   string(resolved.Reachability),
		LocalOnly:      resolved.Primary != nil && resolved.Primary.LocalOnly,
		LastSeenAt:     time.Now().UTC(),
		Stale:          false,
	}
	if previous, err := r.Store.GetService(ctx, serviceKey); err == nil {
		service.ProbeHistory = append(service.ProbeHistory, previous.ProbeHistory...)
	}
	applyProbeRecords(&service, probeRecords)
	if resolved.Primary != nil {
		service.IconURL = resolved.Primary.IconURL
	}
	if resolved.InvalidReason != "" {
		service.LastError = resolved.InvalidReason
	}
	return r.applyOverride(service, override), true
}

// A failed secondary port should not replace the primary HTTP status on a card.
func applyProbeRecords(service *store.Service, records []store.ProbeRecord) {
	if len(records) == 0 {
		return
	}
	service.LastError = ""
	summary := records[0]
	for _, record := range records {
		if record.URL == service.PrimaryURL || (service.PrimaryURL == "" && record.At.After(summary.At)) {
			summary = record
		}
		if record.Error != "" {
			service.LastError = record.Error
		}
		service.ProbeHistory = appendProbe(service.ProbeHistory, record)
	}
	service.LastProbeAt = &summary.At
	service.LastProbeStatus = summary.Status
}

func appendProbe(history []store.ProbeRecord, record store.ProbeRecord) []store.ProbeRecord {
	for _, prior := range history {
		if prior.URL == record.URL && prior.At.Equal(record.At) {
			return history
		}
	}
	history = append(history, record)
	sort.SliceStable(history, func(i, j int) bool { return history[i].At.Before(history[j].At) })
	if len(history) > 3 {
		history = history[len(history)-3:]
	}
	return history
}

func (r *Reconciler) probeResolved(ctx context.Context, link *links.Link, skip bool) store.ProbeRecord {
	record := store.ProbeRecord{URL: link.URL, At: time.Now().UTC(), Reachability: string(links.ReachabilityUnconfirmed)}
	if skip {
		link.Reachability = links.ReachabilityNotChecked
		record.Reachability = string(link.Reachability)
		record.Status = "skipped (localhost)"
		return record
	}
	key := probeKey{link.URL, probeHostForLink(link)}
	r.probeMu.Lock()
	cached, ok := r.probeCache[key]
	r.probeMu.Unlock()
	if ok && time.Since(cached.At) < 30*time.Second {
		link.Reachability = links.Reachability(cached.Reachability)
		link.URL = cached.URL
		return cached
	}
	r.probeSem <- struct{}{}
	defer func() { <-r.probeSem }()
	parsed, err := url.Parse(link.URL)
	if err != nil || parsed.Port() == "" {
		record.Error = "invalid probe URL"
		return record
	}
	probeURL := *parsed
	probeURL.Host = net.JoinHostPort(probeHostForLink(link), parsed.Port())
	result := r.Prober.Probe(ctx, probeURL.String())
	if result.Err != nil && parsed.Scheme == "http" {
		probeURL.Scheme = "https"
		result = r.Prober.Probe(ctx, probeURL.String())
	}
	if result.Reachable && probeURL.Scheme != parsed.Scheme {
		parsed.Scheme = probeURL.Scheme
		link.URL = parsed.String()
		record.URL = link.URL
	}
	result.IconURL = rebaseIconURL(result.IconURL, probeURL.String(), link.URL)
	if result.Reachable {
		switch {
		case result.StatusCode == 401 || result.StatusCode == 403:
			link.Reachability = links.ReachabilityRespondingAuthenticated
		case result.StatusCode >= 400:
			link.Reachability = links.ReachabilityRespondingError
		default:
			link.Reachability = links.ReachabilityReachable
		}
		record.Reachability = string(link.Reachability)
		record.Status = result.Status
		record.Title = result.Title
		record.IconURL = result.IconURL
	} else {
		record.Error = "probe failed"
		record.Status = "unconfirmed"
	}
	r.probeMu.Lock()
	record.At = time.Now().UTC()
	if ctx.Err() == nil {
		r.probeCache[key] = record
	}
	r.probeMu.Unlock()
	return record
}

func rebaseIconURL(iconURL, probeURL, publicURL string) string {
	if iconURL == "" {
		return ""
	}
	icon, iconErr := url.Parse(iconURL)
	probe, probeErr := url.Parse(probeURL)
	public, publicErr := url.Parse(publicURL)
	if iconErr != nil || probeErr != nil || publicErr != nil || icon.Hostname() == "" || probe.Hostname() == "" || public.Host == "" {
		return iconURL
	}
	if !strings.EqualFold(icon.Hostname(), probe.Hostname()) {
		return iconURL
	}
	icon.Scheme = public.Scheme
	icon.Host = public.Host
	return icon.String()
}

func (r *Reconciler) ProbeService(ctx context.Context, key string) (store.Service, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.Prober == nil {
		r.Prober = probe.New(r.Config.ProbeTimeout)
	}
	if r.probeCache == nil {
		r.probeCache = make(map[probeKey]store.ProbeRecord)
	}
	if r.probeSem == nil {
		r.probeSem = make(chan struct{}, 8)
	}
	service, err := r.Store.GetService(ctx, key)
	if err != nil {
		return service, err
	}
	var serviceLinks []links.Link
	if len(service.Links) > 0 && string(service.Links) != "null" {
		if err := json.Unmarshal(service.Links, &serviceLinks); err != nil {
			return service, err
		}
	}
	var records []store.ProbeRecord
	skipProbe := r.tabSkipsProbe(ctx, service.ServiceType)
	for i := range serviceLinks {
		if serviceLinks[i].Source != links.SourcePublishedPort || serviceLinks[i].URL == "" || serviceLinks[i].LocalOnly {
			continue
		}

		r.probeMu.Lock()
		// Retry from the configured scheme even after an HTTPS fallback.
		serviceLinks[i].URL = links.MakePublishedURL(r.Config.PublicScheme, r.Config.PublicHost, serviceLinks[i].HostPort)
		delete(r.probeCache, probeKey{serviceLinks[i].URL, probeHostForLink(&serviceLinks[i])})
		r.probeMu.Unlock()
		record := r.probeResolved(ctx, &serviceLinks[i], skipProbe)
		serviceLinks[i].PageTitle = record.Title
		serviceLinks[i].IconURL = record.IconURL
		records = append(records, record)
	}
	if len(records) == 0 {
		return service, nil
	}
	service.Links, _ = json.Marshal(serviceLinks)
	if service.LinkSource == string(links.SourcePublishedPort) || service.LinkSource == "" {
		resolved := links.ResolveResult{Links: serviceLinks}
		choosePrimary(&resolved)
		service.PrimaryLink = primaryPayload(resolved.Primary)
		service.PrimaryURL = primaryURL(resolved.Primary)
		service.PageTitle = primaryPageTitle(resolved.Primary)
		service.LinkSource = primarySource(resolved.Primary)
		service.Reachability = string(resolved.Reachability)
		service.IconURL = ""
		if resolved.Primary != nil {
			service.IconURL = resolved.Primary.IconURL
		}
	}

	applyProbeRecords(&service, records)
	if err := r.Store.UpsertServices(ctx, []store.Service{service}); err != nil {
		return service, err
	}
	return service, nil
}

func (r *Reconciler) applyOverride(service store.Service, override store.Override) store.Service {
	if override.URL != nil {
		if parsed, err := links.ValidateExplicitURL(*override.URL); err == nil {
			service = r.Store.ApplyOverride(service, override)
			manual := links.Link{URL: parsed.String(), Label: "打开服务", Source: links.SourceManual, Reachability: links.ReachabilityReachable}
			service.Links, _ = json.Marshal([]links.Link{manual})
			service.PrimaryLink = primaryPayload(&manual)
			service.PrimaryURL = parsed.String()
			service.LinkSource = string(manual.Source)
			service.Reachability = string(manual.Reachability)
			service.LocalOnly = false
			service.PageTitle = ""
			service.IconURL = ""
		} else {
			service.Reachability = string(links.ReachabilityInvalid)
			service.LastError = "invalid manual URL"
		}
		return service
	}
	return r.Store.ApplyOverride(service, override)
}

func choosePrimary(result *links.ResolveResult) {
	if result.InvalidReason != "" {
		return
	}
	if result.Primary != nil && result.Primary.Source != links.SourcePublishedPort {
		return
	}
	var best *links.Link
	for i := range result.Links {
		candidate := &result.Links[i]
		if candidate.Source != links.SourcePublishedPort || candidate.LocalOnly || !isResponsive(candidate.Reachability) {
			continue
		}
		if best == nil || candidate.HostPort < best.HostPort {
			best = candidate
		}
	}
	if best != nil {
		result.Primary = best
		result.Reachability = best.Reachability
		return
	}
	result.Primary = nil
	if len(result.Links) == 0 {
		result.Reachability = links.ReachabilityNotPublished
		return
	}
	allLocal := true
	for _, candidate := range result.Links {
		if !candidate.LocalOnly {
			allLocal = false
			break
		}
	}
	if allLocal {
		result.Reachability = links.ReachabilityLocalOnly
	} else {
		result.Reachability = links.ReachabilityUnconfirmed
	}
}

func isResponsive(value links.Reachability) bool {
	return value == links.ReachabilityReachable || value == links.ReachabilityRespondingAuthenticated || value == links.ReachabilityRespondingError || value == links.ReachabilityNotChecked
}

func probeHostForLink(link *links.Link) string {
	if link != nil && links.ClassifyBindAddress(link.HostIP) == links.BindExplicit {
		return strings.TrimSpace(link.HostIP)
	}
	return "host.docker.internal"
}

func (r *Reconciler) tabSkipsProbe(ctx context.Context, tabID string) bool {
	mockIP, err := r.Store.GetTabMockIP(ctx, tabID)
	return err == nil && strings.EqualFold(strings.TrimSpace(mockIP), "localhost")
}

func defaultServiceType(ports []dockerclient.PublishedPort) string {
	if len(ports) == 0 {
		return "backend"
	}
	return "frontend"
}

func primaryPageTitle(link *links.Link) string {
	if link == nil {
		return ""
	}
	return link.PageTitle
}

func normalizedState(state string, restarting bool) string {
	if restarting {
		return "restarting"
	}
	if state == "" {
		return "unknown"
	}
	return state
}
func primaryURL(l *links.Link) string {
	if l == nil {
		return ""
	}
	return l.URL
}
func primarySource(l *links.Link) string {
	if l == nil {
		return ""
	}
	return string(l.Source)
}
func primaryPayload(l *links.Link) map[string]any {
	if l == nil {
		return nil
	}
	return map[string]any{"url": l.URL, "label": l.Label, "pageTitle": l.PageTitle, "iconUrl": l.IconURL, "source": l.Source, "reachability": l.Reachability, "localOnly": l.LocalOnly}
}
func (r *Reconciler) Loop(ctx context.Context) {
	ticker := time.NewTicker(r.Config.PollInterval)
	defer ticker.Stop()
	_ = r.Run(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_ = r.Run(ctx)
		}
	}
}
func (r *Reconciler) Status() (time.Time, string) {
	r.statusMu.RLock()
	defer r.statusMu.RUnlock()
	return r.LastSuccess, r.LastError
}

func (r *Reconciler) setStatus(message string, success bool) {
	r.statusMu.Lock()
	defer r.statusMu.Unlock()
	r.LastError = message
	if success {
		r.LastSuccess = time.Now().UTC()
	}
}
