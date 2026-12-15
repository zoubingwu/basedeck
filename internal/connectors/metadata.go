package connectors

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"sync"
	"time"

	"github.com/zoubingwu/basedeck/internal/model"
)

const (
	metadataBudget  = 8 << 20
	metadataEntries = 128
)

type metadataKey struct {
	connection string
	digest     [sha256.Size]byte
}

type metadataFlight[T any] struct {
	done    chan struct{}
	cancel  context.CancelFunc
	waiters int
	result  T
	data    []byte
	err     error
}

type metadataEntry struct {
	data []byte
	used uint64
}

// Keep encoded snapshots so callers own their slices and the byte budget is exact.
type metadataCache[T any] struct {
	mu      sync.Mutex
	clock   uint64
	entries map[metadataKey]metadataEntry
	size    int
	flights map[metadataKey]*metadataFlight[T]
}

func (c *metadataCache[T]) clear(id string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for k, v := range c.entries {
		if k.connection == id {
			c.size -= len(v.data)
			delete(c.entries, k)
		}
	}
	for k := range c.flights {
		if k.connection == id {
			delete(c.flights, k)
		}
	}
}

func (s *Service) ClearMetadata(id string) {
	s.catalogs.clear(id)
	s.schemas.clear(id)
}

func (s *Service) ClearSchemas(id string) {
	s.schemas.clear(id)
}

func (c *metadataCache[T]) lookup(key metadataKey) ([]byte, bool) {
	entry, ok := c.entries[key]
	if ok {
		c.clock++
		entry.used = c.clock
		c.entries[key] = entry
	}
	return entry.data, ok
}

func (c *metadataCache[T]) get(ctx context.Context, p model.Connection, request any, load func(context.Context) (T, error)) (T, error) {
	var result T
	if err := ctx.Err(); err != nil {
		return result, err
	}
	// Include effective credentials and scope, excluding volatile display fields.
	raw, err := json.Marshal([]any{p.Kind, p.Options, request})
	if err != nil {
		return load(ctx)
	}
	key := metadataKey{p.ID, sha256.Sum256(raw)}
	c.mu.Lock()
	if data, ok := c.lookup(key); ok {
		c.mu.Unlock()
		err = json.Unmarshal(data, &result)
		return result, err
	}
	f := c.flights[key]
	joined := f != nil
	if !joined {
		if c.flights == nil {
			c.flights = make(map[metadataKey]*metadataFlight[T])
		}
		// The first caller may leave while another caller still needs this query.
		shared, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		f = &metadataFlight[T]{done: make(chan struct{}), cancel: cancel}
		c.flights[key] = f
		go c.run(shared, key, f, load)
	}
	f.waiters++
	c.mu.Unlock()
	select {
	case <-f.done:
		if joined && len(f.data) > 0 {
			err = json.Unmarshal(f.data, &result)
			return result, err
		}
		return f.result, f.err
	case <-ctx.Done():
		c.mu.Lock()
		f.waiters--
		if f.waiters == 0 {
			if c.flights[key] == f {
				delete(c.flights, key)
			}
			f.cancel()
		}
		c.mu.Unlock()
		return result, ctx.Err()
	}
}

func (c *metadataCache[T]) run(ctx context.Context, key metadataKey, f *metadataFlight[T], load func(context.Context) (T, error)) {
	defer f.cancel()
	f.result, f.err = load(ctx)
	schema, isSchema := any(f.result).(model.EntityInfo)
	if f.err == nil && ctx.Err() == nil {
		f.data, _ = json.Marshal(f.result)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	// Refresh or last-waiter cancellation can detach this flight.
	if c.flights[key] == f {
		delete(c.flights, key)
		if len(f.data) > 0 && len(f.data) <= metadataBudget && (!isSchema || schema.Warning == "") {
			c.put(key, f.data)
		}
	}
	close(f.done)
}

func (c *metadataCache[T]) put(key metadataKey, data []byte) {
	if c.entries == nil {
		c.entries = make(map[metadataKey]metadataEntry)
	}
	c.size -= len(c.entries[key].data)
	delete(c.entries, key)
	for len(c.entries) >= metadataEntries || c.size+len(data) > metadataBudget {
		var oldest metadataKey
		var oldestUse uint64
		for k, v := range c.entries {
			if oldestUse == 0 || v.used < oldestUse {
				oldest, oldestUse = k, v.used
			}
		}
		c.size -= len(c.entries[oldest].data)
		delete(c.entries, oldest)
	}
	c.clock++
	c.entries[key] = metadataEntry{data, c.clock}
	c.size += len(data)
}
