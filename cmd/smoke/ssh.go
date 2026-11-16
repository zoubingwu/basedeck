package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"fmt"
	"net"
	"os"
	"os/user"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"
)

// checkSSHUsers checks real SSH authentication; SQLite only supplies the local Ping target.
func checkSSHUsers(dbPath string) error {
	current, err := user.Current()
	if err != nil {
		return err
	}
	account := current.Username
	if runtime.GOOS == "windows" {
		account = account[strings.LastIndex(account, `\`)+1:]
	}
	dir, err := os.MkdirTemp("", "basedeck-ssh-user-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	for key, value := range map[string]string{"HOME": dir, "USERPROFILE": dir, "USER": "", "USERNAME": ""} {
		previous, present := os.LookupEnv(key)
		defer func() {
			if present {
				os.Setenv(key, previous)
			} else {
				os.Unsetenv(key)
			}
		}()
		if err := os.Setenv(key, value); err != nil {
			return err
		}
	}
	sshDir := filepath.Join(dir, ".ssh")
	if err := os.MkdirAll(sshDir, 0700); err != nil {
		return err
	}
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return err
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		return err
	}
	for _, scenario := range []struct{ name, profile, config, expected string }{
		{name: "system account without username environment", expected: account},
		{name: "config user", config: "config-user", expected: "config-user"},
		{name: "profile user overrides SSH config", profile: "profile-user", config: "config-user", expected: "profile-user"},
	} {
		cfg := &ssh.ServerConfig{PasswordCallback: func(c ssh.ConnMetadata, password []byte) (*ssh.Permissions, error) {
			if c.User() != scenario.expected || string(password) != "fixture-password" {
				return nil, fmt.Errorf("unexpected SSH username %q", c.User())
			}
			return nil, nil
		}}
		cfg.AddHostKey(signer)
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return err
		}
		address := listener.Addr().String()
		_, port, _ := net.SplitHostPort(address)
		config := "Host username-fixture\n  HostName 127.0.0.1\n  Port " + port + "\n"
		if scenario.config != "" {
			config += "  User " + scenario.config + "\n"
		}
		if err := os.WriteFile(filepath.Join(sshDir, "config"), []byte(config), 0600); err != nil {
			listener.Close()
			return err
		}
		trust := knownhosts.Line([]string{address}, signer.PublicKey()) + "\n"
		if err := os.WriteFile(filepath.Join(sshDir, "known_hosts"), []byte(trust), 0600); err != nil {
			listener.Close()
			return err
		}
		finished := make(chan error, 1)
		go func() {
			raw, err := listener.Accept()
			if err != nil {
				finished <- err
				return
			}
			defer raw.Close()
			raw.SetDeadline(time.Now().Add(10 * time.Second))
			conn, channels, requests, err := ssh.NewServerConn(raw, cfg)
			if err == nil {
				go ssh.DiscardRequests(requests)
				for channel := range channels {
					channel.Reject(ssh.Prohibited, "authentication fixture only")
				}
				conn.Close()
			}
			finished <- err
		}()
		p := model.Connection{Kind: "sqlite", Options: map[string]any{
			"filePath": dbPath, "sshEnabled": true, "sshHost": "username-fixture",
			"sshUser": scenario.profile, "sshPassword": "fixture-password",
		}}
		data := connectors.New()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		err = data.Test(ctx, p)
		cancel()
		data.Close()
		listener.Close()
		serverErr := <-finished
		if err != nil || serverErr != nil {
			return fmt.Errorf("%s: client=%v, server=%v", scenario.name, err, serverErr)
		}
		fmt.Println("PASS: SSH " + scenario.name)
	}
	return nil
}
