package connectors

import (
	"bufio"
	"context"
	"crypto/md5"
	"crypto/sha512"
	"crypto/tls"
	"database/sql/driver"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"strings"

	"github.com/jackc/pgx/v5/pgproto3"
	"github.com/vertica/vertica-sql-go/common"
	"github.com/vertica/vertica-sql-go/msgs"
	"github.com/zoubingwu/basedeck/internal/model"
)

// The Vertica database/sql adapter dials without a context and collects the
// entire result. Use its protocol messages on a socket owned by one request.
// Closing the socket also rolls back the read-only transaction on early exit.
type verticaSession struct {
	conn net.Conn
	in   *bufio.Reader
}

func verticaQuery(ctx context.Context, p model.Connection, query string, limit int, args ...any) (model.Page, error) {
	if p.Bool("sshEnabled") {
		return model.Page{}, errors.New("Vertica does not support SSH tunnels")
	}
	if p.String("user") == "" {
		return model.Page{}, errors.New("Vertica user is required")
	}
	for _, key := range []string{"user", "password", "dbName"} {
		if strings.ContainsRune(p.String(key), 0) {
			return model.Page{}, errors.New("invalid Vertica connection settings")
		}
	}
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	var dialer net.Dialer
	raw, err := dialer.DialContext(ctx, "tcp", databaseAddress(p))
	if err != nil {
		return model.Page{}, err
	}
	defer raw.Close()
	stop := context.AfterFunc(ctx, func() { raw.Close() })
	defer stop()
	deadline, _ := ctx.Deadline()
	if err := raw.SetDeadline(deadline); err != nil {
		return model.Page{}, err
	}
	s := verticaSession{conn: raw}
	page := pageBuffer{Page: model.Page{Rows: [][]any{}}, limit: limit}
	if err = s.login(ctx, p); err == nil {
		err = s.beginReadOnly()
	}
	if err == nil {
		err = s.selectRows(query, args, &page)
	}
	if ctx.Err() != nil {
		return model.Page{}, ctx.Err()
	}
	if errors.Is(err, os.ErrDeadlineExceeded) {
		return model.Page{}, context.DeadlineExceeded
	}
	return page.Page, err
}

func (s *verticaSession) send(messages ...msgs.FrontEndMsg) error {
	var packet []byte
	for _, m := range messages {
		body, tag := m.Flatten()
		if tag != 0 {
			packet = append(packet, tag)
		}
		packet = binary.BigEndian.AppendUint32(packet, uint32(len(body)+4))
		packet = append(packet, body...)
	}
	_, err := s.conn.Write(packet)
	return err
}

var errVerticaLargeRow = errors.New("Vertica row exceeds the response limit")

func (s *verticaSession) receive() (byte, []byte, error) {
	var header [5]byte
	for {
		if _, err := io.ReadFull(s.in, header[:]); err != nil {
			return 0, nil, err
		}
		tag := header[0]
		size := int(binary.BigEndian.Uint32(header[1:])) - 4
		// Check the announced size before allocating or reading the payload.
		if tag == 'D' && size > MaxBytes {
			return 0, nil, errVerticaLargeRow
		}
		if size < 0 || size > MaxBytes {
			return 0, nil, errors.New("invalid Vertica message length")
		}
		switch tag {
		case 'K', 'N', 'S', '1', '2', 'm': // Session info, notices and statement acknowledgements.
			if _, err := s.in.Discard(size); err != nil {
				return 0, nil, err
			}
			continue
		}
		body := make([]byte, size)
		if _, err := io.ReadFull(s.in, body); err != nil {
			return 0, nil, err
		}
		if tag == 'E' {
			var e pgproto3.ErrorResponse
			if err := e.Decode(body); err != nil {
				return 0, nil, err
			}
			return 0, nil, fmt.Errorf("Vertica [%s]: %s", e.Code, e.Message)
		}
		return tag, body, nil
	}
}

func (s *verticaSession) login(ctx context.Context, p model.Connection) error {
	if p.Bool("useTLS") {
		if err := s.send(&msgs.FESSLMsg{}); err != nil {
			return err
		}
		var reply [1]byte
		if _, err := io.ReadFull(s.conn, reply[:]); err != nil {
			return err
		}
		if reply[0] != 'S' {
			return errors.New("Vertica server did not accept TLS")
		}
		conn := tls.Client(s.conn, &tls.Config{ServerName: p.String("host"), MinVersion: tls.VersionTLS12})
		if err := conn.HandshakeContext(ctx); err != nil {
			return err
		}
		s.conn = conn
	}
	s.in = bufio.NewReader(s.conn)
	if err := s.send(&msgs.FEStartupMsg{
		ProtocolVersion: 0x0003000F, DriverName: "BaseDeck", SessionID: "BaseDeck",
		Username: p.String("user"), Database: p.String("dbName"), ClientPID: os.Getpid(), Autocommit: "off",
	}); err != nil {
		return err
	}
	for {
		tag, body, err := s.receive()
		if err != nil {
			return err
		}
		switch tag {
		case 'R':
			if err := s.authenticate(p, body); err != nil {
				return err
			}
		case 'Z':
			return nil
		default:
			return fmt.Errorf("unexpected Vertica login response %q", tag)
		}
	}
}

func (s *verticaSession) authenticate(p model.Connection, body []byte) error {
	if len(body) < 4 {
		return errors.New("invalid Vertica authentication message")
	}
	method, salt := int32(binary.BigEndian.Uint32(body)), body[4:]
	password := p.String("password")
	switch {
	case method == common.AuthenticationOK:
		return nil
	case method == common.AuthenticationCleartextPassword:
		// The server requested the password unchanged.
	case method == common.AuthenticationMD5Password && len(salt) >= 4:
		digest := fmt.Sprintf("%x", md5.Sum([]byte(password+p.String("user"))))
		password = fmt.Sprintf("md5%x", md5.Sum(append([]byte(digest), salt[:4]...)))
	case method == common.AuthenticationSHA512Password && len(salt) >= 8:
		digest := fmt.Sprintf("%x", sha512.Sum512(append([]byte(password), salt[8:]...)))
		password = fmt.Sprintf("sha512%x", sha512.Sum512(append([]byte(digest), salt[:4]...)))
	default:
		return fmt.Errorf("unsupported Vertica authentication method %d", method)
	}
	return s.send(&msgs.FEPasswordMsg{PasswordData: password})
}

func (s *verticaSession) beginReadOnly() error {
	if err := s.send(&msgs.FEQueryMsg{Query: "START TRANSACTION READ ONLY"}); err != nil {
		return err
	}
	for {
		tag, body, err := s.receive()
		if err != nil {
			return err
		}
		if tag == 'Z' && len(body) == 1 && body[0] == 'T' {
			return nil
		}
		if tag != 'C' {
			return errors.New("Vertica did not start a read-only transaction")
		}
	}
}

// Bind metadata parameters separately. The validated analytical SQL is sent
// verbatim, including any LIMIT or OFFSET supplied by the caller.
func (s *verticaSession) selectRows(query string, args []any, page *pageBuffer) error {
	const name = "basedeck"
	if err := s.send(&msgs.FEParseMsg{PreparedName: name, Command: query},
		&msgs.FEDescribeMsg{TargetType: msgs.CmdTargetTypeStatement, TargetName: name}, &msgs.FEFlushMsg{}); err != nil {
		return err
	}
	bind := msgs.FEBindMsg{Statement: name}
	for i, arg := range args {
		bind.NamedArgs = append(bind.NamedArgs, driver.NamedValue{Ordinal: i + 1, Value: arg})
	}
	for {
		tag, body, err := s.receive()
		if err != nil {
			return err
		}
		desc, err := verticaDescription(tag, body)
		if err != nil {
			return err
		}
		switch msg := desc.(type) {
		case *msgs.BEParameterDescMsg:
			if len(msg.ParameterTypes) != len(args) || len(bind.OIDTypes) != 0 {
				return errVerticaDescription
			}
			for _, param := range msg.ParameterTypes {
				bind.OIDTypes = append(bind.OIDTypes, int32(param.TypeOID))
			}
		case *msgs.BERowDescMsg:
			if len(bind.OIDTypes) != len(args) {
				return errors.New("unexpected Vertica parameter count")
			}
			if err := s.send(&bind, &msgs.FEExecuteMsg{RowLimit: uint32(page.limit + 1)}, &msgs.FEFlushMsg{}); err != nil {
				return err
			}
			return s.readRows(msg, page)
		}
	}
}
