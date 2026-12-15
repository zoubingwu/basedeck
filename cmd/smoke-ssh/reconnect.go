package main

import (
	"context"
	"fmt"
	"net"
	"sync"
	"time"

	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
	"golang.org/x/crypto/ssh"
)

type sshFixture struct {
	mu          sync.Mutex
	connections map[net.Conn]struct{}
	accepted    int
}

func (f *sshFixture) serve(raw net.Conn, cfg *ssh.ServerConfig) {
	f.mu.Lock()
	f.connections[raw] = struct{}{}
	f.accepted++
	f.mu.Unlock()
	defer func() {
		f.mu.Lock()
		delete(f.connections, raw)
		f.mu.Unlock()
	}()
	serve(raw, cfg)
}

func (f *sshFixture) drop() int {
	f.mu.Lock()
	connections := []net.Conn{}
	for raw := range f.connections {
		connections = append(connections, raw)
	}
	count := f.accepted
	f.mu.Unlock()
	for _, raw := range connections {
		raw.Close()
	}
	return count
}

func checkReconnect(data *connectors.Service, p model.Connection, fixture *sshFixture) error {
	for attempt := range 3 {
		before := fixture.drop()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		errors := make(chan error, 8)
		var workers sync.WaitGroup
		for range cap(errors) {
			workers.Go(func() { errors <- reconnect(ctx, data, p) })
		}
		workers.Wait()
		close(errors)
		for err := range errors {
			if err != nil {
				cancel()
				return fmt.Errorf("SSH reconnect after drop %d: %w", attempt+1, err)
			}
		}
		cancel()
		fixture.mu.Lock()
		after := fixture.accepted
		fixture.mu.Unlock()
		if after != before+1 {
			return fmt.Errorf("expected one replacement SSH connection, got %d", after-before)
		}
	}
	return nil
}

func reconnect(ctx context.Context, data *connectors.Service, p model.Connection) error {
	ticker := time.NewTicker(10 * time.Millisecond)
	defer ticker.Stop()
	for {
		err := data.Test(ctx, p)
		if err == nil {
			err = readForwarded(ctx, data, p)
		}
		if err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return err
		case <-ticker.C:
		}
	}
}

func readForwarded(ctx context.Context, data *connectors.Service, p model.Connection) error {
	namespace := p.String("dbName")
	if p.Kind == "postgres" {
		namespace = "public"
	}
	page, err := data.Read(ctx, p, connectors.ReadRequest{Entity: model.Entity{Namespace: namespace, Name: "widgets"}, Limit: 2})
	if err != nil {
		return err
	}
	if len(page.Rows) != 2 || page.Rows[0][1] != "alpha" || page.Rows[1][1] != "beta" {
		return fmt.Errorf("SQL forwarding did not recover after SSH drop")
	}
	return nil
}
