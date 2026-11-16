package storage

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"time"

	"github.com/egoist/mygo"
)

const nativeKeychainSuffix = ".native"

func platformSecretGet(service, account string) ([]byte, error) {
	native := mygo.Secrets.Service(service + nativeKeychainSuffix)
	value, err := native.Get(account)
	if !errors.Is(err, mygo.ErrSecretNotFound) {
		return value, err
	}
	value, err = legacySecretGet(service, account)
	if err != nil {
		return nil, err
	}
	// Keep the old item for rollback; the native app owns the new item's access.
	if err := native.Set(account, value); err != nil {
		return nil, fmt.Errorf("migrate system credential: %w", err)
	}
	return value, nil
}

func platformSecretSet(service, account string, value []byte) error {
	return mygo.Secrets.Service(service+nativeKeychainSuffix).Set(account, value)
}

func legacySecretGet(service, account string) ([]byte, error) {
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
