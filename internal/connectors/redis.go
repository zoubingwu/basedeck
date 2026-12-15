package connectors

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/zoubingwu/basedeck/internal/model"
)

type redisBackend struct {
	profile model.Connection
	db      string
}

func newRedisBackend(p model.Connection) redisBackend {
	db := p.String("dbName")
	if db == "" {
		db = "0"
	}
	return redisBackend{p, db}
}

func (redisBackend) BrowseMode() string { return "keyValue" }

func (c redisBackend) namespace() string { return "db" + c.db }

func (c redisBackend) OpenCatalog(ctx context.Context) (CatalogPage, error) {
	return c.Browse(ctx, CatalogRequest{})
}

// Preserve arbitrary key bytes through JSON and native labels. Encode literal
// names with the reserved prefix too, so they cannot alias binary keys.
func redisText(s string) string {
	if !utf8.ValidString(s) || strings.ContainsRune(s, 0) || strings.HasPrefix(s, "base64:") {
		return "base64:" + base64.StdEncoding.EncodeToString([]byte(s))
	}
	return s
}

func (c redisBackend) key(e model.Entity) (string, error) {
	if e.Namespace != c.namespace() || e.Name == "" || len(e.Name) > MaxBytes {
		return "", errors.New("invalid Redis key or database")
	}
	if encoded, ok := strings.CutPrefix(e.Name, "base64:"); ok {
		b, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil {
			return "", errors.New("invalid encoded Redis key")
		}
		return string(b), nil
	}
	return e.Name, nil
}

var errRedisCursor = errors.New("invalid Redis cursor")

// SCAN may overshoot COUNT, even returning an entire compact collection.
// Resume within the same fixed-size batch before using the server's next cursor.
type redisScan struct {
	start string
	skip  int
	next  string
	items []redisReply
}

func (s *redisSession) scan(cursor string, args ...string) (redisScan, error) {
	batch := redisScan{start: "0"}
	if cursor != "" {
		start, skip, ok := strings.Cut(cursor, ".")
		_, err := strconv.ParseUint(start, 10, 64)
		n, skipErr := strconv.ParseUint(skip, 10, 31)
		if !ok || err != nil || skipErr != nil {
			return batch, errRedisCursor
		}
		batch.start, batch.skip = start, int(n)
	}
	reply, err := s.do(append(args, batch.start, "COUNT", "100")...)
	if err != nil {
		return batch, err
	}
	if len(reply.items) != 2 || reply.items[1].items == nil {
		return batch, errRedisReply
	}
	batch.items = reply.items[1].items
	next := reply.items[0].text
	if _, err := strconv.ParseUint(next, 10, 64); err != nil {
		return batch, errRedisReply
	}
	if next != "0" {
		batch.next = next + ".0"
	}
	return batch, nil
}

func (b redisScan) continuation(index int) string {
	if index < len(b.items) {
		return b.start + "." + strconv.Itoa(index)
	}
	return b.next
}

func (c redisBackend) Browse(ctx context.Context, r CatalogRequest) (CatalogPage, error) {
	var page CatalogPage
	if r.Offset != 0 {
		return page, errRedisCursor
	}
	namespace := c.namespace()
	if r.Parent == "" {
		if r.Cursor != "" || r.Search != "" {
			return page, errors.New("select a Redis database before searching or paging")
		}
	} else if r.Parent != nodeID(namespace) {
		return page, errors.New("database is outside this connection")
	}
	s, err := c.connect(ctx)
	if err != nil {
		return page, err
	}
	defer s.close()
	if r.Parent == "" {
		if _, err = s.do("PING"); err != nil {
			return page, err
		}
		page.Items = []model.Node{{ID: nodeID(namespace), Label: namespace, Branch: true}}
		return page, nil
	}
	batch, err := s.scan(r.Cursor, "SCAN")
	if err != nil {
		return page, err
	}
	page.Items = []model.Node{}
	size := 0
	i := batch.skip
	for ; i < len(batch.items) && len(page.Items) < CatalogSize; i++ {
		raw := batch.items[i].text
		if !strings.Contains(raw, r.Search) {
			continue
		}
		node := redisKeyNode(namespace, raw)
		encoded, _ := json.Marshal(node)
		size += len(encoded) + 1
		if size > MaxBytes {
			if len(page.Items) == 0 {
				return CatalogPage{}, errRedisSize
			}
			break
		}
		page.Items = append(page.Items, node)
	}
	page.NextCursor = batch.continuation(i)
	page.HasMore = page.NextCursor != ""
	return page, nil
}

func redisKeyNode(namespace, raw string) model.Node {
	name := redisText(raw)
	if name == "" || strings.ContainsAny(raw, "\r\n") {
		name = "base64:" + base64.StdEncoding.EncodeToString([]byte(raw))
	}
	return model.Node{ID: "key/" + nodeID(raw), Label: name, Entity: &model.Entity{Kind: "key", Name: name, Namespace: namespace}}
}

// Lookup resolves a displayed key name without scanning the keyspace.
func (c redisBackend) Lookup(ctx context.Context, parent, name string) (CatalogPage, error) {
	page := CatalogPage{Items: []model.Node{}}
	if parent != nodeID(c.namespace()) {
		return page, errors.New("database is outside this connection")
	}
	key, err := c.key(model.Entity{Namespace: c.namespace(), Name: name})
	if err != nil {
		return page, err
	}
	node := redisKeyNode(c.namespace(), key)
	encoded, _ := json.Marshal(node)
	if len(encoded)+1 > MaxBytes {
		return page, errRedisSize
	}
	found, err := c.exists(ctx, key)
	if found {
		page.Items = append(page.Items, node)
	}
	return page, err
}

func (c redisBackend) exists(ctx context.Context, key string) (bool, error) {
	session, err := c.connect(ctx)
	if err != nil {
		return false, err
	}
	defer session.close()
	reply, err := session.do("TYPE", key)
	return err == nil && reply.text != "none", err
}

// LookupRedisKey checks a displayed key name without walking the keyspace.
func (s *Service) LookupRedisKey(ctx context.Context, p model.Connection, name string) (model.Entity, bool, error) {
	if p.Driver() != "redis" {
		return model.Entity{}, false, errUnsupported
	}
	c := newRedisBackend(p)
	e := model.Entity{Kind: "key", Namespace: c.namespace(), Name: name}
	key, err := c.key(e)
	if err != nil {
		return e, false, nil
	}
	found, err := c.exists(ctx, key)
	return e, found, err
}

func (s *redisSession) keyType(key string) (string, error) {
	reply, err := s.do("TYPE", key)
	if err != nil {
		return "", err
	}
	if reply.text == "none" {
		return "", errors.New("key has expired or no longer exists")
	}
	return reply.text, nil
}

var redisLengths = map[string]string{"string": "STRLEN", "hash": "HLEN", "list": "LLEN", "set": "SCARD", "zset": "ZCARD", "stream": "XLEN"}

func (c redisBackend) Inspect(ctx context.Context, e model.Entity) (model.EntityInfo, error) {
	info := model.EntityInfo{Entity: e}
	key, err := c.key(e)
	if err != nil {
		return info, err
	}
	s, err := c.connect(ctx)
	if err != nil {
		return info, err
	}
	defer s.close()
	kind, err := s.keyType(key)
	if err != nil {
		return info, err
	}
	info.Properties = map[string]string{"Type": kind}
	if command := redisLengths[kind]; command != "" {
		length, err := s.do(command, key)
		if err != nil {
			return info, err
		}
		label := "Length"
		if kind == "string" {
			label = "Bytes"
		}
		info.Properties[label] = length.text
	}
	ttl, err := s.do("PTTL", key)
	if err != nil {
		return info, err
	}
	switch ttl.text {
	case "-2":
		return info, errors.New("key has expired or no longer exists")
	case "-1":
		info.Properties["TTL"] = "No expiry"
	default:
		info.Properties["TTL"] = ttl.text + " ms"
	}
	return info, nil
}

func (c redisBackend) Read(ctx context.Context, r ReadRequest) (model.Page, error) {
	key, err := c.key(r.Entity)
	if err != nil {
		return model.Page{}, err
	}
	s, err := c.connect(ctx)
	if err != nil {
		return model.Page{}, err
	}
	defer s.close()
	kind, err := s.keyType(key)
	if err != nil {
		return model.Page{}, err
	}
	b := pageBuffer{limit: r.Limit, Page: model.Page{Rows: [][]any{}, Offset: r.Offset}}
	switch kind {
	case "hash", "set":
		err = s.readScan(&b, kind, key, r)
	case "stream":
		err = s.readStream(&b, key, r)
	case "string", "list", "zset":
		err = s.readRange(&b, kind, key, r)
	default:
		return model.Page{}, errors.New("unsupported Redis data type")
	}
	return b.Page, err
}

func (s *redisSession) readScan(b *pageBuffer, kind, key string, r ReadRequest) error {
	if r.Offset != 0 {
		return errRedisCursor
	}
	command, width := "SSCAN", 1
	b.Columns = []string{"Member"}
	if kind == "hash" {
		command, width = "HSCAN", 2
		b.Columns = []string{"Field", "Value"}
	}
	batch, err := s.scan(r.Cursor, command, key)
	if err != nil {
		return err
	}
	if len(batch.items)%width != 0 || batch.skip%width != 0 {
		return errRedisCursor
	}
	i := batch.skip
	for ; i < len(batch.items); i += width {
		row := []any{redisText(batch.items[i].text)}
		if width == 2 {
			row = append(row, redisText(batch.items[i+1].text))
		}
		if !b.addRow(row) {
			if len(b.Rows) == 0 {
				i += width
			}
			break
		}
	}
	b.NextCursor = batch.continuation(i)
	b.HasMore = b.NextCursor != ""
	b.NextOffset = 0
	return nil
}

func (s *redisSession) readRange(b *pageBuffer, kind, key string, r ReadRequest) error {
	if r.Cursor != "" || r.Offset > 1<<31-1 {
		return errRedisCursor
	}
	start := strconv.Itoa(r.Offset)
	if kind == "string" {
		const chunk = 256 << 10
		reply, err := s.do("GETRANGE", key, start, strconv.FormatInt(int64(r.Offset)+chunk, 10))
		if err != nil {
			return err
		}
		b.Columns = []string{"Value"}
		n := min(len(reply.text), chunk)
		b.addRow([]any{redisText(reply.text[:n])})
		b.NextOffset = r.Offset + n
		b.HasMore = n < len(reply.text)
		return nil
	}
	end := strconv.FormatInt(int64(r.Offset)+int64(r.Limit), 10)
	args := []string{"LRANGE", key, start, end}
	b.Columns = []string{"Index", "Value"}
	if kind == "zset" {
		args = []string{"ZRANGE", key, start, end, "WITHSCORES"}
		b.Columns = []string{"Member", "Score"}
	}
	reply, err := s.do(args...)
	if err != nil {
		return err
	}
	for i := 0; i < len(reply.items); i++ {
		value := redisText(reply.items[i].text)
		row := []any{r.Offset + i, value}
		if kind == "zset" {
			i++
			if i >= len(reply.items) {
				return errRedisReply
			}
			row = []any{value, reply.items[i].text}
		}
		if !b.addRow(row) {
			break
		}
	}
	b.NextOffset += r.Offset
	return nil
}

func (s *redisSession) readStream(b *pageBuffer, key string, r ReadRequest) error {
	if r.Offset != 0 {
		return errRedisCursor
	}
	start := "-"
	if r.Cursor != "" {
		a, z, ok := strings.Cut(r.Cursor, "-")
		_, e1 := strconv.ParseUint(a, 10, 64)
		_, e2 := strconv.ParseUint(z, 10, 64)
		if !ok || e1 != nil || e2 != nil {
			return errRedisCursor
		}
		start = r.Cursor
	}
	reply, err := s.do("XRANGE", key, start, "+", "COUNT", strconv.Itoa(r.Limit+1))
	if err != nil {
		return err
	}
	b.Columns = []string{"ID", "Fields"}
	for i, entry := range reply.items {
		if len(entry.items) != 2 || len(entry.items[1].items)%2 != 0 {
			return errRedisReply
		}
		fields := entry.items[1].items
		pairs := make([][2]string, 0, len(fields)/2)
		for j := 0; j < len(fields); j += 2 {
			pairs = append(pairs, [2]string{redisText(fields[j].text), redisText(fields[j+1].text)})
		}
		if !b.addRow([]any{entry.items[0].text, pairs}) {
			if len(b.Rows) == 0 {
				i++
			}
			if i < len(reply.items) {
				if len(reply.items[i].items) != 2 {
					return errRedisReply
				}
				b.NextCursor = reply.items[i].items[0].text
			}
			break
		}
	}
	b.HasMore = b.NextCursor != ""
	b.NextOffset = 0
	return nil
}
