package connectors

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/kevinburke/ssh_config"
	"github.com/zoubingwu/basedeck/internal/model"
	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
	"golang.org/x/crypto/ssh/knownhosts"
)

func expandHome(path string) string {
	if strings.HasPrefix(path, "~/") {
		home, _ := os.UserHomeDir()
		return filepath.Join(home, path[2:])
	}
	return path
}

func tunnel(ctx context.Context, p model.Connection) (string, int, func(), error) {
	fail := func(err error) (string, int, func(), error) { return "", 0, nil, err }
	alias := p.String("sshHost")
	host := alias
	user := p.String("sshUser")
	port := p.Int("sshPort", 0)
	identity := p.String("sshPrivateKeyPath")
	if alias == "" {
		return fail(errors.New("SSH host is required"))
	}
	home, _ := os.UserHomeDir()
	if f, err := os.Open(filepath.Join(home, ".ssh", "config")); err == nil {
		cfg, err := ssh_config.Decode(f)
		f.Close()
		if err != nil {
			return fail(err)
		}
		get := func(key string) string { v, _ := cfg.Get(alias, key); return v }
		if h := get("HostName"); h != "" {
			host = h
		}
		if user == "" {
			user = get("User")
		}
		if port == 0 {
			fmt.Sscan(get("Port"), &port)
		}
		if identity == "" {
			identity = get("IdentityFile")
		}
		if proxy := get("ProxyCommand"); proxy != "" && proxy != "none" {
			return fail(errors.New("SSH ProxyCommand is not supported; configure a directly reachable SSH host"))
		}
		if proxy := get("ProxyJump"); proxy != "" && proxy != "none" {
			return fail(errors.New("SSH ProxyJump is not supported; configure a directly reachable SSH host"))
		}
	}
	if user == "" {
		user = os.Getenv("USER")
	}
	if port == 0 {
		port = 22
	}
	var auth []ssh.AuthMethod
	var agentConn net.Conn
	if password := p.String("sshPassword"); password != "" {
		auth = append(auth, ssh.Password(password))
	}
	if p.Bool("sshUseKey") || identity != "" {
		if identity == "" {
			identity = filepath.Join(home, ".ssh", "id_ed25519")
		}
		identity = strings.ReplaceAll(identity, "%d", home)
		b, err := os.ReadFile(expandHome(identity))
		if err != nil {
			return fail(err)
		}
		var signer ssh.Signer
		if pass := p.String("sshPassphrase"); pass != "" {
			signer, err = ssh.ParsePrivateKeyWithPassphrase(b, []byte(pass))
		} else {
			signer, err = ssh.ParsePrivateKey(b)
		}
		if err != nil {
			return fail(err)
		}
		auth = append(auth, ssh.PublicKeys(signer))
	}
	if sock := os.Getenv("SSH_AUTH_SOCK"); sock != "" {
		if c, err := net.DialTimeout("unix", sock, 3*time.Second); err == nil {
			agentConn = c
			auth = append(auth, ssh.PublicKeysCallback(agent.NewClient(c).Signers))
		}
	}
	cleanupAgent := func() {
		if agentConn != nil {
			agentConn.Close()
		}
	}
	known, err := knownhosts.New(filepath.Join(home, ".ssh", "known_hosts"))
	if err != nil {
		cleanupAgent()
		return fail(fmt.Errorf("SSH needs ~/.ssh/known_hosts: connect once with ssh to trust this host: %w", err))
	}
	address := net.JoinHostPort(host, fmt.Sprint(port))
	raw, err := (&net.Dialer{Timeout: 15 * time.Second}).DialContext(ctx, "tcp", address)
	if err != nil {
		cleanupAgent()
		return fail(err)
	}
	raw.SetDeadline(time.Now().Add(15 * time.Second))
	conn, chans, reqs, err := ssh.NewClientConn(raw, address, &ssh.ClientConfig{User: user, Auth: auth, HostKeyCallback: known, Timeout: 15 * time.Second})
	if err != nil {
		raw.Close()
		cleanupAgent()
		return fail(err)
	}
	raw.SetDeadline(time.Time{})
	client := ssh.NewClient(conn, chans, reqs)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		client.Close()
		cleanupAgent()
		return fail(err)
	}
	target := net.JoinHostPort(p.String("host"), fmt.Sprint(databasePort(p)))
	go func() {
		for {
			local, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				remote, err := client.Dial("tcp", target)
				if err != nil {
					local.Close()
					return
				}
				defer remote.Close()
				defer local.Close()
				go func() { io.Copy(remote, local); remote.Close(); local.Close() }()
				io.Copy(local, remote)
			}()
		}
	}()
	return "127.0.0.1", listener.Addr().(*net.TCPAddr).Port, func() { listener.Close(); client.Close(); cleanupAgent() }, nil
}
