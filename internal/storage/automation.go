//go:build e2e

package storage

import (
	"errors"
	"os"
	"path/filepath"
	"sync"

	"github.com/egoist/mygo"
)

type fixtureSecrets struct {
	mu     sync.Mutex
	values map[string][]byte
}

func (s *fixtureSecrets) Get(account string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.values[account]
	if !ok {
		return nil, mygo.ErrSecretNotFound
	}
	return v, nil
}

func (s *fixtureSecrets) Set(account string, value []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.values[account] = value
	return nil
}

// OpenAutomation reads optional synthetic fixtures and redirects all writes to
// a private scratch directory. No system key is read, created or replaced.
func OpenAutomation(source string) (*Store, func(), error) {
	dir, err := os.MkdirTemp("", "basedeck-automation-*")
	if err != nil {
		return nil, nil, err
	}
	cleanup := func() { os.RemoveAll(dir) }
	if source != "" {
		home, err := os.UserHomeDir()
		if err != nil {
			cleanup()
			return nil, nil, err
		}
		real, _ := os.Stat(filepath.Join(home, ".basedeck", "config.json"))
		fixture, _ := os.Stat(filepath.Join(source, "config.json"))
		if real != nil && fixture != nil && os.SameFile(real, fixture) {
			cleanup()
			return nil, nil, errors.New("automation requires a separate fixture directory")
		}
	} else {
		source = dir
	}
	s, err := OpenWithSecrets(source, &fixtureSecrets{values: map[string][]byte{}})
	if err != nil {
		cleanup()
		return nil, nil, err
	}
	profiles, err := s.Connections()
	if err != nil {
		cleanup()
		return nil, nil, err
	}
	for _, p := range profiles {
		if len(p.EncryptedOptions) > 0 {
			cleanup()
			return nil, nil, errors.New("automation requires synthetic connections without encrypted credentials")
		}
	}
	s.Dir = dir
	return s, cleanup, nil
}
