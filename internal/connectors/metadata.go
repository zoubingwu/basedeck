package connectors

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"sync"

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

type metadataEntry struct {
	data []byte
	used uint64
}

// Keep encoded snapshots so callers own their slices and the byte budget is exact.
type metadataCache[T any] struct {
	mu         sync.Mutex
	clock      uint64
	entries    map[metadataKey]metadataEntry
	size       int
	generation uint64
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
	c.generation++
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
	data, ok := c.lookup(key)
	generation := c.generation
	c.mu.Unlock()
	if ok {
		err = json.Unmarshal(data, &result)
		return result, err
	}
	result, err = load(ctx)
	if err == nil && ctx.Err() == nil {
		if schema, ok := any(result).(model.Schema); !ok || schema.Warning == "" {
			c.put(key, generation, result)
		}
	}
	return result, err
}

func (c *metadataCache[T]) put(key metadataKey, generation uint64, result T) {
	data, err := json.Marshal(result)
	if err != nil || len(data) > metadataBudget {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if generation != c.generation {
		return
	}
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
