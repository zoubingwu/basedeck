// Command smoke-ssh exercises SSH authentication and forwarding to a disposable SQL database.
package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"encoding/pem"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

func main() {
	file := flag.String("connection", "", "Disposable MySQL/PostgreSQL/TiDB connection JSON with the SSH widgets fixture")
	flag.Parse()
	if err := run(*file); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run(file string) error {
	b, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	var p model.Connection
	if err := json.Unmarshal(b, &p); err != nil {
		return err
	}
	dir, err := os.MkdirTemp("", "basedeck-ssh-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	// Only this fixture process uses the temporary home and host trust database.
	if err := os.Setenv("HOME", dir); err != nil {
		return err
	}
	sshDir := filepath.Join(dir, ".ssh")
	if err := os.MkdirAll(sshDir, 0700); err != nil {
		return err
	}
	_, hostKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	hostSigner, err := ssh.NewSignerFromKey(hostKey)
	if err != nil {
		return err
	}
	_, userKey, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	userSigner, err := ssh.NewSignerFromKey(userKey)
	if err != nil {
		return err
	}
	block, err := ssh.MarshalPrivateKeyWithPassphrase(userKey, "fixture", []byte("fixture-passphrase"))
	if err != nil {
		return err
	}
	keyPath := filepath.Join(sshDir, "fixture-key")
	if err := os.WriteFile(keyPath, pem.EncodeToMemory(block), 0600); err != nil {
		return err
	}
	cfg := &ssh.ServerConfig{
		PasswordCallback: func(c ssh.ConnMetadata, password []byte) (*ssh.Permissions, error) {
			if c.User() == "fixture" && string(password) == "fixture-password" {
				return nil, nil
			}
			return nil, errors.New("incorrect fixture password")
		},
		PublicKeyCallback: func(c ssh.ConnMetadata, key ssh.PublicKey) (*ssh.Permissions, error) {
			if c.User() == "fixture" && string(key.Marshal()) == string(userSigner.PublicKey().Marshal()) {
				return nil, nil
			}
			return nil, errors.New("incorrect fixture key")
		},
	}
	cfg.AddHostKey(hostSigner)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer listener.Close()
	address := listener.Addr().String()
	_, port, _ := net.SplitHostPort(address)
	trust := knownhosts.Line([]string{address}, hostSigner.PublicKey()) + "\n"
	if err := os.WriteFile(filepath.Join(sshDir, "known_hosts"), []byte(trust), 0600); err != nil {
		return err
	}
	config := "Host basedeck-fixture\n  HostName 127.0.0.1\n  Port " + port + "\n  User fixture\n"
	if err := os.WriteFile(filepath.Join(sshDir, "config"), []byte(config), 0600); err != nil {
		return err
	}
	fixture := &sshFixture{connections: map[net.Conn]struct{}{}}
	go func() {
		for {
			raw, err := listener.Accept()
			if err != nil {
				return
			}
			go fixture.serve(raw, cfg)
		}
	}()
	p.Options["sshEnabled"] = true
	p.Options["sshHost"] = "basedeck-fixture"
	for _, method := range []string{"password", "encrypted private key"} {
		p.Options["sshPassword"] = ""
		if method == "password" {
			p.Options["sshPassword"] = "fixture-password"
		} else {
			p.Options["sshUseKey"] = true
			p.Options["sshPrivateKeyPath"] = keyPath
			p.Options["sshPassphrase"] = "fixture-passphrase"
		}
		data := connectors.New()
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		err := data.Test(ctx, p)
		cancel()
		if err == nil {
			err = checkReconnect(data, p, fixture)
		}
		data.Close()
		if err != nil {
			return err
		}
		fmt.Println("PASS: SSH config alias, known host, " + method + " and real SQL forwarding after three drops with eight concurrent reconnects each")
	}
	_, other, _ := ed25519.GenerateKey(rand.Reader)
	otherSigner, _ := ssh.NewSignerFromKey(other)
	if err := os.WriteFile(filepath.Join(sshDir, "known_hosts"), []byte(knownhosts.Line([]string{address}, otherSigner.PublicKey())+"\n"), 0600); err != nil {
		return err
	}
	data := connectors.New()
	defer data.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if data.Test(ctx, p) == nil {
		return errors.New("SSH accepted a changed host key")
	}
	fmt.Println("PASS: changed SSH host key rejected")
	return nil
}
func serve(raw net.Conn, cfg *ssh.ServerConfig) {
	defer raw.Close()
	conn, channels, requests, err := ssh.NewServerConn(raw, cfg)
	if err != nil {
		return
	}
	defer conn.Close()
	go ssh.DiscardRequests(requests)
	for incoming := range channels {
		var target struct {
			Host       string
			Port       uint32
			Origin     string
			OriginPort uint32
		}
		if incoming.ChannelType() != "direct-tcpip" || ssh.Unmarshal(incoming.ExtraData(), &target) != nil {
			incoming.Reject(ssh.UnknownChannelType, "only forwarding is supported")
			continue
		}
		remote, err := net.DialTimeout("tcp", net.JoinHostPort(target.Host, strconv.Itoa(int(target.Port))), 10*time.Second)
		if err != nil {
			incoming.Reject(ssh.ConnectionFailed, "fixture target unavailable")
			continue
		}
		channel, requests, err := incoming.Accept()
		if err != nil {
			remote.Close()
			continue
		}
		go ssh.DiscardRequests(requests)
		go func() { defer remote.Close(); defer channel.Close(); io.Copy(remote, channel) }()
		go func() { defer remote.Close(); defer channel.Close(); io.Copy(channel, remote) }()
	}
}
