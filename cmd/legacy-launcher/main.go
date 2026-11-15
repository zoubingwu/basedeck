// Command legacy-launcher preserves shortcuts installed by Electrobun on Windows.
package main

import (
	"os"
	"os/exec"
	"path/filepath"
)

func main() {
	exe, err := os.Executable()
	if err != nil {
		os.Exit(1)
	}
	command := exec.Command(filepath.Join(filepath.Dir(exe), "BaseDeck.exe"), os.Args[1:]...)
	command.Dir = filepath.Dir(exe)
	if err := command.Start(); err != nil {
		os.Exit(1)
	}
}
