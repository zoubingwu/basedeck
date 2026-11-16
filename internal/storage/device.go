package storage

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os/exec"
	"regexp"
	"runtime"
	"strings"

	"github.com/egoist/mygo"
	"github.com/zoubingwu/basedeck/internal/model"
)

func (s *Store) DeviceID() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.deviceID != "" {
		return s.deviceID, nil
	}
	const account = "BaseDeck Device ID"
	b, err := s.secrets.Get(account)
	if err == nil && len(b) > 0 {
		s.deviceID = strings.TrimSpace(string(b))
		return s.deviceID, nil
	}
	if err != nil && !errors.Is(err, mygo.ErrSecretNotFound) {
		return "", err
	}
	id := rand.Text()
	if runtime.GOOS == "darwin" {
		b, err := exec.Command("/usr/sbin/ioreg", "-rd1", "-c", "IOPlatformExpertDevice").Output()
		if err == nil {
			m := regexp.MustCompile(`"IOPlatformUUID"\s*=\s*"([^"]+)"`).FindSubmatch(b)
			if len(m) > 1 {
				sum := sha256.Sum256([]byte(model.AppID + ":" + strings.TrimSpace(string(m[1]))))
				id = hex.EncodeToString(sum[:])
			}
		}
	}
	if err := s.secrets.Set(account, []byte(id)); err != nil {
		return "", err
	}
	s.deviceID = id
	return id, nil
}
