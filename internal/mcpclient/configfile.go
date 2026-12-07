package mcpclient

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/tailscale/hujson"
)

// Insert one member into the deepest existing object. Offsets from the JSONC
// parser let us retain unrelated settings, comments and whitespace verbatim.
func (c Client) mergeConfig(data []byte, conn Connection) ([]byte, error) {
	keys, entry := serverKeys(c.Name), conn.entry(c.Name)
	if data == nil {
		b, err := json.MarshalIndent(configObject(keys, entry), "", "  ")
		return append(b, '\n'), err
	}
	root, err := hujson.Parse(data)
	if err != nil {
		return nil, fmt.Errorf("%s configuration contains invalid JSON", c.Name)
	}
	if c.Name == "OpenCode" && root.Find("/mcp/basedeck") != nil {
		return nil, errors.New("OpenCode already has a legacy basedeck entry. Rename or remove it before adding BaseDeck.")
	}
	parent := &root
	pointer := ""
	for depth, key := range keys {
		obj, ok := parent.Value.(*hujson.Object)
		if !ok {
			return nil, fmt.Errorf("%s configuration requires an object at %q", c.Name, pointer)
		}
		pointer += "/" + key
		next := root.Find(pointer)
		if next == nil {
			return insertMember(data, parent.StartOffset+1, len(obj.Members) > 0, depth, configObject(keys[depth:], entry))
		}
		parent = next
	}
	patch, err := json.Marshal([]map[string]any{{"op": "test", "path": pointer, "value": entry}})
	if err != nil {
		return nil, err
	}
	if root.Patch(patch) == nil {
		return data, nil
	}
	return nil, fmt.Errorf("%s already has a different basedeck entry. Rename or remove it before adding BaseDeck.", c.Name)
}

func insertMember(data []byte, pos int, hasMembers bool, depth int, member map[string]any) ([]byte, error) {
	indent := strings.Repeat("  ", depth)
	obj, err := json.MarshalIndent(member, indent, "  ")
	if err != nil {
		return nil, err
	}
	// Skip the outer braces and their closing indentation.
	body := bytes.TrimSuffix(obj[1:len(obj)-1], []byte("\n"+indent))
	out := append(bytes.Clone(data[:pos]), body...)
	if hasMembers {
		out = append(out, ',')
	}
	if data[pos] != '\n' && data[pos] != '\r' {
		out = append(out, '\n')
		out = append(out, indent...)
	}
	return append(out, data[pos:]...), nil
}

func (c Client) installFile(conn Connection) error {
	path := c.configFile
	if _, err := os.Lstat(path); err == nil {
		path, err = filepath.EvalSymlinks(path)
		if err != nil {
			return err
		}
		if !regularFile(path) {
			return errors.New("MCP configuration is not a regular file")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}

	old, err := os.ReadFile(path)
	newFile := errors.Is(err, os.ErrNotExist)
	if err != nil && !newFile {
		return err
	}
	data, err := c.mergeConfig(old, conn)
	if err != nil || bytes.Equal(old, data) {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".basedeck-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err := errors.Join(err, tmp.Close()); err != nil {
		return err
	}

	if newFile {
		return os.Link(tmp.Name(), path)
	}
	current, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if !bytes.Equal(old, current) {
		return errors.New("The client configuration changed. Try adding BaseDeck again.")
	}
	return os.Rename(tmp.Name(), path)
}
