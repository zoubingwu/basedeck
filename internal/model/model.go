package model

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

const AppID = "com.zoubingwu.basedeck"
const Website = "https://basedeck.app"

type Envelope struct {
	Version    int    `json:"version"`
	IV         string `json:"iv"`
	Tag        string `json:"tag"`
	Ciphertext string `json:"ciphertext"`
}

type Connection struct {
	ID               string              `json:"id,omitempty"`
	Name             string              `json:"name,omitempty"`
	Kind             string              `json:"kind"`
	Options          map[string]any      `json:"options"`
	EncryptedOptions map[string]Envelope `json:"encryptedOptions,omitempty"`
	LastUsed         string              `json:"lastUsed,omitempty"`
}

func (p Connection) String(key string) string {
	v := p.Options[key]
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}
func (p Connection) Bool(key string) bool {
	value := p.Options[key]
	if value == nil {
		// Legacy TiDB profiles defaulted to TLS when the option was absent.
		return key == "useTLS" && Database(p.Kind).TLS
	}
	if n, ok := value.(float64); ok {
		return n != 0
	}
	switch strings.ToLower(strings.TrimSpace(p.String(key))) {
	case "1", "t", "true", "yes", "on":
		return true
	default:
		return false
	}
}
func (p Connection) Int(key string, fallback int) int {
	v, err := strconv.Atoi(p.String(key))
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}
func (p Connection) Label() string {
	if p.Name != "" {
		return p.Name
	}
	return p.Kind
}

type Entity struct {
	Namespace string `json:"namespace"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`
}
type Node struct {
	ID     string  `json:"id"`
	Label  string  `json:"label"`
	Branch bool    `json:"branch"`
	Entity *Entity `json:"entity,omitempty"`
}
type Field struct {
	Name        string  `json:"name"`
	Type        string  `json:"type"`
	Nullable    bool    `json:"nullable"`
	Default     *string `json:"default,omitempty"`
	PrimaryKey  bool    `json:"primaryKey"`
	Description string  `json:"description,omitempty"`
}
type Index struct {
	Name    string   `json:"name"`
	Columns []string `json:"columns"`
	Unique  bool     `json:"unique"`
}
type ForeignKey struct {
	Name       string   `json:"name"`
	Columns    []string `json:"columns"`
	Table      string   `json:"table"`
	RefColumns []string `json:"refColumns"`
}

// Embed relational metadata to preserve the flat get_entity_schema response.
type EntityInfo struct {
	*Schema
	Warning    string            `json:"warning,omitempty"`
	Properties map[string]string `json:"properties,omitempty"`
	Entity     Entity            `json:"entity"`
}

func (i EntityInfo) HasMetadata() bool {
	return len(i.Properties) > 0 || (i.Schema != nil && len(i.Fields) > 0)
}

type Schema struct {
	Fields      []Field      `json:"fields,omitzero"`
	Indexes     []Index      `json:"indexes,omitempty"`
	ForeignKeys []ForeignKey `json:"foreignKeys,omitempty"`
}

// Position identifies a page. The zero value starts a new traversal.
type Position struct {
	Offset int    `json:"offset,omitempty"`
	Cursor string `json:"cursor,omitempty"`
}

func (p Position) First() bool { return p == Position{} }

func (p Position) Validate() error {
	if p.Offset < 0 {
		return fmt.Errorf("offset must not be negative")
	}
	if p.Cursor != "" && p.Offset != 0 {
		return fmt.Errorf("use either cursor or offset")
	}
	return nil
}

type Page struct {
	Cursor     string   `json:"-"`
	NextCursor string   `json:"nextCursor,omitempty"`
	Columns    []string `json:"columns"`
	Rows       [][]any  `json:"rows"`
	HasMore    bool     `json:"hasMore"`
	Offset     int      `json:"offset"`
	NextOffset int      `json:"nextOffset"`
	Truncated  bool     `json:"truncated,omitempty"`
}

func (p Page) Position() Position {
	return Position{Offset: p.Offset, Cursor: p.Cursor}
}

func Value(v any) string {
	if v == nil {
		return "NULL"
	}
	if s, ok := v.(string); ok {
		if s == "" {
			return "\"\""
		}
		return s
	}
	b, err := json.Marshal(v)
	if err != nil {
		return fmt.Sprint(v)
	}
	return string(b)
}

var SecretFields = []string{"password", "sshPassword", "sshPassphrase", "serviceAccountJson", "apiToken", "accessKeyId", "secretAccessKey", "sessionToken"}
