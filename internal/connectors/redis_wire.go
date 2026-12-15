package connectors

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"strings"
	"time"
)

// Each operation owns a short-lived RESP2 connection. Bound bulk lengths and
// array counts before allocation, including replies to COUNT hints.
type redisSession struct {
	conn      net.Conn
	reader    *bufio.Reader
	remaining int
	budget    *io.LimitedReader
	close     func()
}

func (c redisBackend) connect(ctx context.Context) (*redisSession, error) {
	p := c.profile
	if _, err := strconv.ParseUint(c.db, 10, 31); err != nil {
		return nil, errors.New("Redis database must be a non-negative integer")
	}
	host := p.String("host")
	if host == "" {
		return nil, errors.New("Redis host is required")
	}
	if port := p.String("port"); port != "" {
		n, err := strconv.ParseUint(port, 10, 16)
		if err != nil || n == 0 {
			return nil, errors.New("invalid Redis port")
		}
	}
	addr := databaseAddress(p)
	cleanup := func() {}
	if p.Bool("sshEnabled") {
		t, err := tunnel(ctx, p)
		if err != nil {
			return nil, errors.New("could not open Redis SSH tunnel")
		}
		cleanup = t.close
		addr = net.JoinHostPort("127.0.0.1", strconv.Itoa(t.port))
	}
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	var conn net.Conn
	var err error
	if p.Bool("useTLS") {
		d := tls.Dialer{NetDialer: dialer, Config: &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}}
		conn, err = d.DialContext(ctx, "tcp", addr)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", addr)
	}
	if err != nil {
		cleanup()
		return nil, errors.New("could not connect to Redis, check host, port and TLS")
	}
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	conn.SetDeadline(time.Now().Add(15 * time.Second))
	budget := &io.LimitedReader{R: conn, N: 4 * MaxBytes}
	s := &redisSession{conn: conn, remaining: 65536, budget: budget, reader: bufio.NewReader(budget), close: func() { stop(); conn.Close(); cleanup() }}
	if user, password := p.String("user"), p.String("password"); user != "" || password != "" {
		args := []string{"AUTH"}
		if user != "" {
			args = append(args, user)
		}
		if _, err = s.do(append(args, password)...); err != nil {
			s.close()
			return nil, errors.New("Redis authentication failed")
		}
	}
	if c.db != "0" {
		if _, err = s.do("SELECT", c.db); err != nil {
			s.close()
			return nil, errors.New("could not select the configured Redis database")
		}
	}
	return s, nil
}

type redisReply struct {
	text  string
	items []redisReply
}

var errRedisSize = errors.New("Redis reply exceeds the preview budget")
var errRedisReply = errors.New("invalid or incomplete Redis response")

func (s *redisSession) do(args ...string) (redisReply, error) {
	var b bytes.Buffer
	fmt.Fprintf(&b, "*%d\r\n", len(args))
	for _, arg := range args {
		fmt.Fprintf(&b, "$%d\r\n%s\r\n", len(arg), arg)
	}
	if _, err := b.WriteTo(s.conn); err != nil {
		return redisReply{}, errors.New("could not send Redis request")
	}
	return s.read(0)
}

func (s *redisSession) read(depth int) (redisReply, error) {
	var out redisReply
	line, err := s.reader.ReadSlice('\n')
	if err != nil || len(line) < 3 || line[len(line)-2] != '\r' || depth > 3 {
		return out, errRedisReply
	}
	value := string(line[1 : len(line)-2])
	switch line[0] {
	case '-':
		switch strings.SplitN(value, " ", 2)[0] {
		case "NOAUTH", "WRONGPASS":
			return out, errors.New("Redis authentication required")
		case "NOPERM":
			return out, errors.New("Redis user lacks permission for this operation")
		case "WRONGTYPE":
			return out, errors.New("key type changed, refresh the preview")
		case "MOVED", "ASK":
			return out, errors.New("Redis Cluster is not supported")
		}
		return out, errors.New("Redis rejected the operation")
	case '+', ':':
		out.text = value
	case '*', '$':
		n, err := strconv.Atoi(value)
		if err != nil || n < 0 {
			return out, errRedisReply
		}
		if int64(n) > s.budget.N+int64(s.reader.Buffered()) {
			return out, errRedisSize
		}
		if line[0] == '$' {
			buf := make([]byte, n+2)
			if _, err := io.ReadFull(s.reader, buf); err != nil || buf[n] != '\r' || buf[n+1] != '\n' {
				return out, errRedisReply
			}
			out.text = string(buf[:n])
		} else {
			if n > s.remaining {
				return out, errRedisSize
			}
			s.remaining -= n
			out.items = make([]redisReply, n)
			for i := range out.items {
				out.items[i], err = s.read(depth + 1)
				if err != nil {
					return redisReply{}, err
				}
			}
		}
	default:
		return out, errRedisReply
	}
	return out, nil
}
