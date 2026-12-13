package storage

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/egoist/mygo"
	"github.com/zoubingwu/basedeck/internal/model"
)

type Settings struct {
	Version    int             `json:"version"`
	MCPEnabled bool            `json:"mcpEnabled"`
	MCPPort    int             `json:"mcpPort"`
	MCPToken   *model.Envelope `json:"mcpToken,omitempty"`
	Appearance string          `json:"appearance,omitempty"`
}

type Store struct {
	mu       sync.Mutex
	Dir      string
	data     map[string]json.RawMessage
	key      []byte
	backedUp bool
	secrets  Secrets
}

type Secrets interface {
	Get(account string) ([]byte, error)
	Set(account string, value []byte) error
}
type systemSecrets struct{ service string }

func (s systemSecrets) Get(account string) ([]byte, error) { return readSecret(s.service, account) }
func (s systemSecrets) Set(account string, value []byte) error {
	return platformSecretSet(s.service, account, value)
}
func SystemSecrets(service string) Secrets { return systemSecrets{service: service} }

func Open(dir string) (*Store, error) {
	return OpenWithSecrets(dir, SystemSecrets(model.AppID))
}
func OpenWithSecrets(dir string, secrets Secrets) (*Store, error) {
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return nil, err
		}
		dir = filepath.Join(home, ".basedeck")
	}
	s := &Store{Dir: dir, data: map[string]json.RawMessage{}, secrets: secrets}
	b, err := os.ReadFile(filepath.Join(dir, "config.json"))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if len(b) > 0 {
		if err := json.Unmarshal(b, &s.data); err != nil {
			return nil, fmt.Errorf("read existing configuration (left unchanged): %w", err)
		}
	}
	return s, nil
}

// MCPReadSnapshot checks MCP access and resolves connections from the same on-disk revision.
func (s *Store) MCPReadSnapshot() (*Store, error) {
	snapshot, err := OpenWithSecrets(s.Dir, s.secrets)
	if err != nil {
		return nil, err
	}
	var settings Settings
	if err := snapshot.read("native", &settings); err != nil {
		return nil, err
	}
	if !settings.MCPEnabled {
		return nil, errors.New("MCP server is disabled in BaseDeck Preferences")
	}
	return snapshot, nil
}

func (s *Store) read(key string, out any) error {
	if v := s.data[key]; len(v) > 0 {
		return json.Unmarshal(v, out)
	}
	return nil
}
func (s *Store) write(key string, value any) error {
	b, err := json.Marshal(value)
	if err != nil {
		return err
	}
	next := make(map[string]json.RawMessage, len(s.data)+2)
	for k, v := range s.data {
		next[k] = v
	}
	next[key] = b
	next["nativeMigration"] = json.RawMessage("1")
	if err := os.MkdirAll(s.Dir, 0700); err != nil {
		return err
	}
	path := filepath.Join(s.Dir, "config.json")
	if !s.backedUp && len(s.data["nativeMigration"]) == 0 {
		old, err := os.ReadFile(path)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		if len(old) > 0 {
			backup := path + ".pre-native-" + time.Now().UTC().Format("20060102T150405.000000000Z")
			if err := os.WriteFile(backup, old, 0600); err != nil {
				return fmt.Errorf("back up existing configuration: %w", err)
			}
		}
		s.backedUp = true
	}
	all, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(s.Dir, ".config-*")
	if err != nil {
		return err
	}
	name := f.Name()
	defer os.Remove(name)
	if err := f.Chmod(0600); err != nil {
		f.Close()
		return err
	}
	if _, err := f.Write(all); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(name, path); err != nil {
		return err
	}
	s.data = next
	return nil
}
func (s *Store) Connections() ([]model.Connection, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.connections()
}
func (s *Store) connections() ([]model.Connection, error) {
	items := map[string]model.Connection{}
	if err := s.read("connections", &items); err != nil {
		return nil, err
	}
	result := make([]model.Connection, 0, len(items))
	for id, p := range items {
		p.ID = id
		if p.Options == nil {
			p.Options = map[string]any{}
		}
		result = append(result, p)
	}
	slices.SortFunc(result, func(a, b model.Connection) int {
		if a.Label() < b.Label() {
			return -1
		}
		if a.Label() > b.Label() {
			return 1
		}
		return 0
	})
	return result, nil
}
func (s *Store) Connection(id string) (model.Connection, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	list, err := s.connections()
	if err != nil {
		return model.Connection{}, err
	}
	for _, p := range list {
		if p.ID == id {
			for key, env := range p.EncryptedOptions {
				value, err := s.decrypt(env)
				if err != nil {
					return p, fmt.Errorf("unlock %s: %w", p.Label(), err)
				}
				p.Options[key] = value
			}
			return p, nil
		}
	}
	return model.Connection{}, fmt.Errorf("connection not found")
}
func (s *Store) SaveConnection(p model.Connection) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if model.Database(p.Kind).Kind == "" {
		return errors.New("unsupported connection type")
	}
	items := map[string]model.Connection{}
	if err := s.read("connections", &items); err != nil {
		return err
	}
	if p.ID == "" {
		p.ID = randomID(8)
	}
	old := items[p.ID]
	if old.Kind != p.Kind {
		// Never reuse a different provider's saved password or token.
		old = model.Connection{}
		p.EncryptedOptions = nil
	}
	if p.Options == nil {
		p.Options = map[string]any{}
	}
	if p.EncryptedOptions == nil {
		p.EncryptedOptions = map[string]model.Envelope{}
	}
	for _, key := range model.SecretFields {
		value := p.String(key)
		if value == "" {
			if env, ok := old.EncryptedOptions[key]; ok {
				p.EncryptedOptions[key] = env
			} else if old.String(key) != "" {
				value = old.String(key)
			}
		}
		if value != "" {
			env, err := s.encrypt(value)
			if err != nil {
				return err
			}
			p.EncryptedOptions[key] = env
		}
		delete(p.Options, key)
	}
	items[p.ID] = p
	return s.write("connections", items)
}
func (s *Store) DeleteConnection(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	items := map[string]model.Connection{}
	if err := s.read("connections", &items); err != nil {
		return err
	}
	delete(items, id)
	return s.write("connections", items)
}
func (s *Store) Settings() Settings {
	s.mu.Lock()
	defer s.mu.Unlock()
	result := Settings{Version: 1, MCPPort: 46867}
	_ = s.read("native", &result)
	if result.Appearance == "" {
		var old struct {
			Mode string `json:"mode"`
		}
		_ = s.read("appearance", &old)
		switch old.Mode {
		case "dark":
			result.Appearance = "Dark"
		case "light":
			result.Appearance = "Light"
		}
	}
	if result.Appearance != "Light" && result.Appearance != "Dark" {
		result.Appearance = "System"
	}
	return result
}
func (s *Store) SaveSettings(settings Settings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.write("native", settings)
}
func (s *Store) JSON(key string) map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	result := map[string]any{}
	_ = s.read(key, &result)
	return result
}
func (s *Store) SaveJSON(key string, value any) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.write(key, value)
}

func (s *Store) UpdateJSON(key string, update func(map[string]any) bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	value := map[string]any{}
	if err := s.read(key, &value); err != nil {
		return err
	}
	if value == nil {
		value = map[string]any{}
	}
	if !update(value) {
		return nil
	}
	return s.write(key, value)
}

func (s *Store) LegacyMCPToken() (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var settings Settings
	if err := s.read("native", &settings); err != nil {
		return "", err
	}
	if settings.MCPToken == nil {
		return "", nil
	}
	return s.decrypt(*settings.MCPToken)
}

func randomID(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func readSecret(service, account string) ([]byte, error) {
	value, err := platformSecretGet(service, account)
	if errors.Is(err, mygo.ErrSecretNotFound) {
		if old, oldErr := legacySecret(service, account); oldErr == nil {
			return old, nil
		} else if !errors.Is(oldErr, mygo.ErrSecretNotFound) {
			return nil, oldErr
		}
	}
	return value, err
}
func (s *Store) masterKey() ([]byte, error) {
	if s.key != nil {
		return s.key, nil
	}
	b, err := s.secrets.Get("BaseDeck")
	if errors.Is(err, mygo.ErrSecretNotFound) {
		list, loadErr := s.connections()
		if loadErr != nil {
			return nil, loadErr
		}
		for _, p := range list {
			if len(p.EncryptedOptions) > 0 {
				return nil, errors.New("existing encrypted connections need their original system key; no replacement key was created")
			}
		}
		var settings Settings
		_ = s.read("native", &settings)
		if settings.MCPToken != nil {
			return nil, errors.New("original MCP encryption key is unavailable")
		}
		key := make([]byte, 32)
		if _, err := rand.Read(key); err != nil {
			return nil, err
		}
		b = []byte(base64.StdEncoding.EncodeToString(key))
		err = s.secrets.Set("BaseDeck", b)
	}
	if err != nil {
		return nil, err
	}
	key, err := base64.StdEncoding.DecodeString(string(b))
	if err != nil || len(key) != 32 {
		return nil, errors.New("invalid existing encryption key")
	}
	s.key = key
	return key, nil
}
func (s *Store) encrypt(value string) (model.Envelope, error) {
	key, err := s.masterKey()
	if err != nil {
		return model.Envelope{}, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return model.Envelope{}, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return model.Envelope{}, err
	}
	iv := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(iv); err != nil {
		return model.Envelope{}, err
	}
	data := gcm.Seal(nil, iv, []byte(value), nil)
	cut := len(data) - gcm.Overhead()
	return model.Envelope{Version: 1, IV: base64.StdEncoding.EncodeToString(iv), Tag: base64.StdEncoding.EncodeToString(data[cut:]), Ciphertext: base64.StdEncoding.EncodeToString(data[:cut])}, nil
}
func (s *Store) decrypt(env model.Envelope) (string, error) {
	if env.Version != 1 {
		return "", errors.New("unsupported credential format")
	}
	key, err := s.masterKey()
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	iv, err := base64.StdEncoding.DecodeString(env.IV)
	if err != nil || len(iv) != gcm.NonceSize() {
		return "", errors.New("invalid credential nonce")
	}
	tag, err := base64.StdEncoding.DecodeString(env.Tag)
	if err != nil || len(tag) != gcm.Overhead() {
		return "", errors.New("invalid credential tag")
	}
	data, err := base64.StdEncoding.DecodeString(env.Ciphertext)
	if err != nil {
		return "", err
	}
	plain, err := gcm.Open(nil, iv, append(data, tag...), nil)
	return string(plain), err
}
