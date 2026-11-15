//go:build !windows

package storage

import "github.com/egoist/mygo"

func legacySecret(service, account string) ([]byte, error) { return nil, mygo.ErrSecretNotFound }
