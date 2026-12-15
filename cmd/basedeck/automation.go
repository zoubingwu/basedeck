//go:build e2e

package main

import (
	"os"

	_ "github.com/egoist/mygo/plugins/automation"
	"github.com/zoubingwu/basedeck/internal/storage"
)

func init() {
	if os.Getenv("MYGO_AUTOMATION") != "" {
		openDesktopStore = storage.OpenAutomation
	}
}
