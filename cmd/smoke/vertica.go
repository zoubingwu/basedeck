package main

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"time"

	"github.com/jackc/pgx/v5/pgproto3"
	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

const verticaSelect = "SELECT id FROM public.orders"

// Stall a real TCP session at each boundary. The client must close its socket
// even when the peer never sends another byte or a completion message.
func checkVertica(dbPath, stage string) {
	listener, err := net.ListenTCP("tcp", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	must(err)
	defer listener.Close()
	must(listener.SetDeadline(time.Now().Add(5 * time.Second)))
	p := model.Connection{Kind: "vertica", Options: map[string]any{
		"host": "127.0.0.1", "port": listener.Addr().(*net.TCPAddr).Port, "user": "reader", "useTLS": stage == "TLS",
	}}
	s := connectors.New()
	defer s.Close()
	timeout := 5 * time.Second
	if stage == "TLS" {
		timeout = time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	done := make(chan error, 1)
	var result connectors.QueryResult
	go func() {
		if stage == "TLS" {
			done <- s.Test(ctx, p)
			return
		}
		var err error
		result, err = s.Query(ctx, p, verticaSelect, "", 1)
		done <- err
	}()
	peer := acceptVerticaStartup(listener)
	defer peer.Close()
	var want error
	switch stage {
	case "TLS":
		_, err = peer.Write([]byte("S"))
		must(err)
		want = context.DeadlineExceeded
	case "login":
		checkConcurrentSQLite(ctx, s, dbPath)
		cancel()
		want = context.Canceled
	case "rows", "bytes":
		serveVerticaRows(peer, stage)
	}
	select {
	case err := <-done:
		check(errors.Is(err, want), fmt.Sprintf("Vertica %s returned %v, want %v", stage, err, want))
	case <-time.After(3 * time.Second):
		panic("Vertica did not stop during " + stage)
	}
	if stage == "rows" {
		check(result.Truncated && len(result.Rows) == 1 && result.Rows[0][0] == "1", "Vertica row limit failed")
	} else if stage == "bytes" {
		check(result.Truncated && len(result.Rows) == 0, "Vertica read an oversized row")
	}
	_, err = io.Copy(io.Discard, peer)
	must(err)
}

func acceptVerticaStartup(listener *net.TCPListener) net.Conn {
	peer, err := listener.AcceptTCP()
	must(err)
	must(peer.SetDeadline(time.Now().Add(4 * time.Second)))
	var size uint32
	must(binary.Read(peer, binary.BigEndian, &size))
	_, err = io.CopyN(io.Discard, peer, int64(size)-4)
	must(err)
	return peer
}

func checkConcurrentSQLite(ctx context.Context, s *connectors.Service, dbPath string) {
	ready := make(chan error, 1)
	go func() {
		_, err := s.Browse(ctx, model.Connection{Kind: "sqlite", Options: map[string]any{"filePath": dbPath}}, connectors.CatalogRequest{})
		ready <- err
	}()
	select {
	case err := <-ready:
		must(err)
	case <-ctx.Done():
		panic("Vertica login blocked an unrelated connection")
	}
}

func serveVerticaRows(peer net.Conn, stage string) {
	db := pgproto3.NewBackend(peer, peer)
	receive := func() pgproto3.FrontendMessage {
		m, err := db.Receive()
		must(err)
		return m
	}
	db.Send(&pgproto3.AuthenticationOk{})
	db.Send(&pgproto3.ReadyForQuery{TxStatus: 'I'})
	must(db.Flush())
	check(receive().(*pgproto3.Query).String == "START TRANSACTION READ ONLY", "Vertica transaction is writable")
	db.Send(&pgproto3.CommandComplete{CommandTag: []byte("START TRANSACTION")})
	db.Send(&pgproto3.ReadyForQuery{TxStatus: 'T'})
	must(db.Flush())
	check(receive().(*pgproto3.Parse).Query == verticaSelect, "Vertica SQL changed")
	receive() // Describe
	receive() // Flush
	db.Send(&pgproto3.ParseComplete{})
	db.Send(&pgproto3.ParameterDescription{})
	must(db.Flush())
	// Vertica extends RowDescription with a type table and a 64-bit table ID.
	// One INT column named id, no custom types or source table.
	desc := []byte{0, 1, 0, 0, 0, 0, 'i', 'd', 0}
	desc = binary.BigEndian.AppendUint64(desc, 0)
	desc = append(desc, 0, 1, 0)                            // Attribute number 1, built-in type.
	desc = binary.BigEndian.AppendUint32(desc, 6)           // INT
	desc = append(desc, 0, 8, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0) // Size, nullability, identity, modifier, format.
	header := binary.BigEndian.AppendUint32([]byte{'T'}, uint32(len(desc)+4))
	_, err := peer.Write(append(header, desc...))
	must(err)
	receive() // Bind
	check(receive().(*pgproto3.Execute).MaxRows == 2, "Vertica portal limit missing")
	receive() // Flush
	db.Send(&pgproto3.BindComplete{})
	if stage == "rows" {
		db.Send(&pgproto3.DataRow{Values: [][]byte{[]byte("1")}})
		db.Send(&pgproto3.DataRow{Values: [][]byte{[]byte("2")}})
	}
	must(db.Flush())
	if stage == "bytes" {
		// Only announce the oversized row. Waiting for its payload would hang.
		_, err = peer.Write(binary.BigEndian.AppendUint32([]byte{'D'}, connectors.MaxBytes+5))
		must(err)
	}
}
