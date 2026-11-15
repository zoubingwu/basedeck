package storage

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"github.com/egoist/mygo"
)

func platformSecretGet(service, account string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/security", "find-generic-password", "-s", service, "-a", account, "-w")
	value, err := cmd.Output()
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) && exit.ExitCode() == 44 {
			return nil, mygo.ErrSecretNotFound
		}
		if ctx.Err() != nil {
			return nil, errors.New("system Keychain access timed out; unlock the login keychain and allow access, then retry")
		}
		return nil, errors.New("system Keychain access was denied or cancelled")
	}
	return bytes.TrimSuffix(value, []byte("\n")), nil
}

func platformSecretSet(service, account string, value []byte) error {
	for _, v := range []string{service, account, string(value)} {
		if strings.ContainsAny(v, "\r\n\x00") {
			return errors.New("invalid system credential value")
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	// The secret goes through stdin, never through process arguments or logs.
	input := fmt.Sprintf("add-generic-password -U -s %s -a %s -w %s\n", strconv.Quote(service), strconv.Quote(account), strconv.Quote(string(value)))
	cmd := exec.CommandContext(ctx, "/usr/bin/security", "-i")
	cmd.Stdin = strings.NewReader(input)
	if err := cmd.Run(); err != nil {
		return errors.New("could not save the system credential")
	}
	stored, err := platformSecretGet(service, account)
	if err != nil {
		return err
	}
	if !bytes.Equal(stored, value) {
		return errors.New("system credential write could not be verified")
	}
	return nil
}
